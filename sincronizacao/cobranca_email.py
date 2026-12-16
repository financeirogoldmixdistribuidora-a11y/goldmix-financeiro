"""Lembretes de cobrança por e-mail (Contas a receber, SQL 46).

Uma vez por dia (a partir das 7h30, segunda a sábado) prepara os lembretes conforme as regras da página
(receber_email_config): N dias antes do vencimento, no dia e N dias depois. Um e-mail por cliente e por regra,
com todos os boletos daquela regra. Cliente sem e-mail ou marcado no Volpe para não receber cobrança fica de fora.
• automático ligado  → entra como "enviar" e sai na hora;
• automático desligado → entra como "aguardando" e alguém aprova na página (Contas a receber → Lembretes).
A cada volta do serviço envia o que estiver "enviar" (inclusive os e-mails feitos à mão na página).

Conta que envia (no /opt/goldmix-sync/.env, nunca no chat). Sem as linhas COBRANCA_SMTP_*, usa o Gmail do financeiro
(GMAIL_USUARIO / GMAIL_SENHA_APP, já usados nos boletos) e as respostas vão para cobranca@goldmixlentes.com.br.
Para enviar pela própria conta de cobrança:
  COBRANCA_SMTP_USUARIO=cobranca@goldmixlentes.com.br     (conta que envia)
  COBRANCA_SMTP_SENHA=xxxxxxxxxxxxxxxx                     (senha de app do Google, 16 letras)
  COBRANCA_REMETENTE=cobranca@goldmixlentes.com.br         (opcional; padrão = o usuário)
  COBRANCA_SMTP_HOST=smtp.gmail.com  COBRANCA_SMTP_PORTA=587 (opcionais; 465 = SSL; outro provedor: o servidor SMTP dele)
  COBRANCA_RESPONDER_PARA=...   (opcional; para onde vão as respostas)
"""
import json, datetime, smtplib, ssl, time, html, re, urllib.parse
from email.message import EmailMessage
from email.utils import formataddr, make_msgid

UNID = {'1': 'Fortaleza', '2': 'Fortaleza', '3': 'Belém', '4': 'Belém', '5': 'Natal', '6': 'Fortaleza', '7': 'NextLab'}
MAX_POR_VOLTA = 60
_estado = {'preparado': None, 'aviso_cred': False}

def _brl(v): return 'R$ ' + f'{float(v or 0):,.2f}'.replace(',', 'X').replace('.', ',').replace('X', '.')
def _dmy(s): return f'{s[8:10]}/{s[5:7]}/{s[0:4]}' if s else '-'
def _linha(l):
    d = re.sub(r'\D', '', l or '')
    return f'{d[0:5]}.{d[5:10]} {d[10:15]}.{d[15:21]} {d[21:26]}.{d[26:32]} {d[32]} {d[33:]}' if len(d) == 47 else (l or '')
def _emails(txt):
    return [e for e in re.split(r'[\s,;]+', txt or '') if re.match(r'^[^@\s]+@[^@\s]+\.[^@\s]+$', e)]

def _todos(api, tab, sel, filtro=''):
    out, i = [], 0
    while True:
        lote = json.loads(api('GET', f'{tab}?select={sel}{filtro}&order=id&offset={i}&limit=1000') or b'[]')
        out += lote; i += 1000
        if len(lote) < 1000: return out

def texto(tipo, dias, nome, titulos, cfg):
    varios = len(titulos) > 1
    if tipo == 'antes': abre = f'Passando para lembrar que {"os boletos abaixo vencem" if varios else "o boleto abaixo vence"} em {dias} dia{"s" if dias > 1 else ""}.'
    elif tipo == 'no_dia': abre = f'{"Os boletos abaixo vencem" if varios else "O boleto abaixo vence"} hoje.'
    else: abre = f'Não identificamos o pagamento {"dos boletos abaixo" if varios else "do boleto abaixo"}, vencido{"s" if varios else ""} há {dias} dia{"s" if dias > 1 else ""}.'
    linhas = []
    for t in titulos:
        linhas.append('\n'.join([f'Unidade: {UNID.get(str(t["loja"]), t["loja"])}', f'Referência: {t.get("referencia") or "-"}', f'Número: {t.get("nrodoc") or "-"}',
                                 f'Vencimento: {_dmy(t["vencimento"])}', f'Valor: {_brl(t["valor"])}'] + ([f'Linha digitável: {_linha(t["linha"])}'] if t.get('linha') else [])))
    total = f'\n\nTotal: {_brl(sum(float(t["valor"]) for t in titulos))}' if varios else ''
    fim = ('Se o pagamento já foi feito, por favor desconsidere este aviso ou responda com o comprovante para conferirmos a baixa.'
           if tipo == 'depois' else 'Se o pagamento já foi programado, por favor desconsidere este aviso.')
    contato = f'\nWhatsApp da cobrança: {cfg["telefone"]}' if cfg.get('telefone') else ''
    return f'Olá, {nome}!\n\n{abre}\n\n' + '\n\n'.join(linhas) + total + f'\n\n{fim}\nPrecisando do boleto, é só responder este e-mail.\n\nAtenciosamente,\n{cfg.get("assinatura") or "Cobrança Goldmix"}{contato}'

def assunto(tipo, dias, titulos):
    n = len(titulos)
    if tipo == 'antes': return f'Lembrete: {"boletos vencem" if n > 1 else "boleto vence"} em {dias} dia{"s" if dias > 1 else ""} – Goldmix'
    if tipo == 'no_dia': return f'{"Seus boletos vencem" if n > 1 else "Seu boleto vence"} hoje – Goldmix'
    return f'{"Boletos" if n > 1 else "Boleto"} em aberto – Goldmix'

def preparar(api, log, hoje=None):
    """Monta os lembretes do dia (não repete: o mesmo cliente + regra + boletos só uma vez)."""
    hoje = hoje or datetime.date.today()
    cfg = (json.loads(api('GET', 'receber_email_config?select=*&id=eq.1') or b'[]') or [{}])[0]
    if not cfg: return 0
    tits = _todos(api, 'receber_titulos', 'id,loja,cliente,doc,nrodoc,referencia,vencimento,pagamento,valor,linha', '&doc=eq.BO&pagamento=is.null')
    clis = {c['id']: c for c in _todos(api, 'receber_clientes', 'id,nome,razao,email,nao_envia_cobranca')}
    desde = (hoje - datetime.timedelta(days=60)).isoformat()
    feitos = {(e['cliente'], e['tipo'], e['dias'], tuple(sorted(e['titulos']))) for e in _todos(api, 'receber_emails', 'id,cliente,tipo,dias,titulos', f'&criado_em=gte.{desde}&tipo=neq.manual')}
    regras = [('antes', d) for d in (cfg.get('dias_antes') or [])] + ([('no_dia', 0)] if cfg.get('no_dia') else []) + [('depois', d) for d in (cfg.get('dias_depois') or [])]
    grupos = {}
    for t in tits:
        dv = (datetime.date.fromisoformat(t['vencimento']) - hoje).days
        for tipo, d in regras:
            if (tipo == 'antes' and dv == d) or (tipo == 'no_dia' and dv == 0) or (tipo == 'depois' and -dv == d):
                grupos.setdefault((t['cliente'], tipo, d), []).append(t)
    novos = []
    for (cli, tipo, d), L in grupos.items():
        c = clis.get(cli) or {}
        para = ', '.join(_emails(c.get('email')))
        if not para or c.get('nao_envia_cobranca'): continue
        chave = (cli, tipo, d, tuple(sorted(t['id'] for t in L)))
        if chave in feitos: continue
        L.sort(key=lambda t: t['vencimento'])
        novos.append({'cliente': cli, 'titulos': list(chave[3]), 'tipo': tipo, 'dias': d, 'para': para, 'assunto': assunto(tipo, d, L),
                      'corpo': texto(tipo, d, c.get('nome') or c.get('razao') or 'cliente', L, cfg), 'status': 'enviar' if cfg.get('automatico') else 'aguardando'})
    for i in range(0, len(novos), 200): api('POST', 'receber_emails', novos[i:i+200])
    return len(novos)

def _html(corpo):
    h = html.escape(corpo).replace('\n', '<br>')
    h = re.sub(r'(Unidade|Referência|Número|Vencimento|Valor|Linha digitável|Total):', r'<b>\1:</b>', h)
    return f'<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#111">{h}</div>'

def _conta(E):
    """Conta que envia: a de cobrança (COBRANCA_SMTP_*) ou, se não houver, o Gmail do financeiro que o servidor já usa para ler
    os boletos (GMAIL_USUARIO / GMAIL_SENHA_APP). Nesse caso as respostas do cliente vão para o e-mail de cobrança (Reply-To)."""
    usr, pwd = (E.get('COBRANCA_SMTP_USUARIO') or '').strip(), (E.get('COBRANCA_SMTP_SENHA') or '').replace(' ', '').strip()
    responder = (E.get('COBRANCA_RESPONDER_PARA') or 'cobranca@goldmixlentes.com.br').strip()
    if usr and pwd: return usr, pwd, (E.get('COBRANCA_REMETENTE') or usr).strip(), responder if E.get('COBRANCA_RESPONDER_PARA') else (E.get('COBRANCA_REMETENTE') or usr).strip()
    g, gp = (E.get('GMAIL_USUARIO') or '').strip(), (E.get('GMAIL_SENHA_APP') or '').replace(' ', '').strip()
    if g and gp: return g, gp, g, responder
    return None, None, None, None

def enviar(api, log, E):
    fila = json.loads(api('GET', f'receber_emails?select=id,para,assunto,corpo&status=eq.enviar&order=id&limit={MAX_POR_VOLTA}') or b'[]')
    if not fila: return 0
    usr, pwd, rem, responder = _conta(E)
    if not usr:
        if not _estado['aviso_cred']: log('ERRO cobrança por e-mail: sem conta de envio no .env (COBRANCA_SMTP_* ou GMAIL_*)'); _estado['aviso_cred'] = True
        return 0
    cfg = (json.loads(api('GET', 'receber_email_config?select=copia&id=eq.1') or b'[]') or [{}])[0]
    cco = _emails(cfg.get('copia'))
    n = 0
    host = (E.get('COBRANCA_SMTP_HOST') or 'smtp.gmail.com').strip() if E.get('COBRANCA_SMTP_USUARIO') else 'smtp.gmail.com'
    porta = int(E.get('COBRANCA_SMTP_PORTA') or 587) if E.get('COBRANCA_SMTP_USUARIO') else 587
    conexao = smtplib.SMTP_SSL(host, porta, timeout=60, context=ssl.create_default_context()) if porta == 465 else smtplib.SMTP(host, porta, timeout=60)
    with conexao as s:
        if porta != 465: s.starttls(context=ssl.create_default_context())
        s.login(usr, pwd)
        for m in fila:
            try:
                msg = EmailMessage()
                msg['From'] = formataddr(('Cobrança Goldmix', rem)); msg['To'] = m['para']; msg['Subject'] = m['assunto']
                msg['Reply-To'] = responder or rem; msg['Message-ID'] = make_msgid(domain=rem.split('@')[-1])
                msg.set_content(m['corpo']); msg.add_alternative(_html(m['corpo']), subtype='html')
                s.send_message(msg, to_addrs=_emails(m['para']) + cco)
                api('PATCH', f'receber_emails?id=eq.{m["id"]}', {'status': 'enviado', 'enviado_em': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'erro': None})
                n += 1; time.sleep(1)
            except Exception as ex:
                api('PATCH', f'receber_emails?id=eq.{m["id"]}', {'status': 'erro', 'erro': str(ex)[:500]})
    return n

def rodar(api, log, E):
    """Chamado a cada volta do serviço contínuo."""
    agora = datetime.datetime.now()
    try:
        if agora.weekday() <= 5 and (agora.hour, agora.minute) >= (7, 30) and _estado['preparado'] != agora.date():
            n = preparar(api, log); _estado['preparado'] = agora.date()
            if n: log(f'cobrança por e-mail: {n} lembretes preparados')
        n = enviar(api, log, E)
        if n: log(f'cobrança por e-mail: {n} enviados')
    except Exception as ex:
        log(f'ERRO cobrança por e-mail {ex}')
