"""Goldmix Financeiro - boletos do e-mail do financeiro -> sistema (fase 1).

Lê os e-mails NÃO LIDOS da caixa de entrada que têm PDF anexo, procura a linha digitável (confere os dígitos
verificadores), tira valor e vencimento, guarda o PDF na pasta privada "boletos" do Supabase e grava na tabela
boletos. Depois chama boletos_casar() no banco, que liga cada boleto ao título do Volpe (unidade, valor e vencimento).
O e-mail com boleto é marcado como lido e ganha o marcador "Boletos-Sistema". E-mail com PDF que não é boleto
(nota fiscal, contrato...) fica como estava.

Credenciais no .env (mesma pasta): GMAIL_USUARIO e GMAIL_SENHA_APP (senha de app do Google, não a senha do e-mail).
Uso manual (teste):  python boletos.py          -> processa agora
                     python boletos.py --teste ARQUIVO.pdf  -> só mostra o que leria do PDF (não grava nada)
"""
import os, re, io, sys, json, imaplib, email, hashlib, datetime, urllib.request, urllib.error, urllib.parse
from email.header import decode_header, make_header
from email.utils import parsedate_to_datetime, parseaddr
import logging, warnings
logging.getLogger("pypdf").setLevel(logging.ERROR)
warnings.filterwarnings("ignore", module="pypdf")

PASTA = os.path.dirname(os.path.abspath(__file__))
MARCADOR = 'Boletos-Sistema'
DIAS_BUSCA = 20          # só olha e-mails dos últimos 20 dias
ESTADO = os.path.join(PASTA, '.boletos_vistos.json')   # e-mails já olhados que não tinham boleto (não baixa de novo)
RELIDOS = os.path.join(PASTA, '.boletos_relidos.json')  # pendentes já relidos com esta versão do leitor
VERSAO_LEITOR = 4
RAIZES_GRUPO = ('28917988', '37683492', '39472793')   # CNPJs da Goldmix (pagador, nunca o beneficiário)
# Senhas dos PDFs de fornecedores (início do CNPJ da Goldmix): Enel = 5 primeiros dígitos, Satisloh = 3 primeiros.
# Para acrescentar outras sem mexer no código: BOLETO_SENHAS=senha1,senha2 no .env
SENHAS_PDF = ['28917', '289']


def _env():
    try:
        from dotenv import dotenv_values
        return dotenv_values(os.path.join(PASTA, '.env'))
    except Exception:
        return {}


# ---------------- dígitos verificadores ----------------
def mod10(s):
    t, p = 0, 2
    for c in reversed(s):
        x = int(c) * p; t += x // 10 + x % 10; p = 1 if p == 2 else 2
    return (10 - t % 10) % 10

def mod11_banco(s):
    t, p = 0, 2
    for c in reversed(s):
        t += int(c) * p; p = 2 if p == 9 else p + 1
    r = 11 - t % 11
    return 1 if r in (0, 10, 11) else r

def mod11_arrec(s):
    t, p = 0, 2
    for c in reversed(s):
        t += int(c) * p; p = 2 if p == 9 else p + 1
    r = t % 11
    return 0 if r in (0, 1) else (1 if r == 10 else 11 - r)

def linha_valida(l):
    if len(l) == 47:
        if mod10(l[0:9]) != int(l[9]) or mod10(l[10:20]) != int(l[20]) or mod10(l[21:31]) != int(l[31]): return False
        barras = l[0:4] + l[33:47] + l[4:9] + l[10:20] + l[21:31]
        return mod11_banco(barras) == int(l[32])
    if len(l) == 48 and l[0] == '8':
        f = mod10 if l[2] in '67' else mod11_arrec
        return all(f(l[i * 12:i * 12 + 11]) == int(l[i * 12 + 11]) for i in range(4))
    return False

def dados_da_linha(l):
    """valor e vencimento que vêm dentro da própria linha digitável."""
    if len(l) == 47:
        fator, valor = int(l[33:37]), int(l[37:47]) / 100
        venc = None
        if fator >= 1000:
            hoje = datetime.date.today()
            velho = datetime.date(1997, 10, 7) + datetime.timedelta(days=fator)
            novo = datetime.date(2025, 2, 22) + datetime.timedelta(days=fator - 1000)   # fator reiniciou em 22/02/2025
            venc = novo if abs((novo - hoje).days) < abs((velho - hoje).days) else velho
        return valor or None, venc, l[0:3]
    if len(l) == 48:
        barras = l[0:11] + l[12:23] + l[24:35] + l[36:47]
        valor = int(barras[4:15]) / 100 if l[2] in '68' else None
        return valor or None, None, None
    return None, None, None


# ---------------- leitura do PDF ----------------
BANCOS = {'001': 'Banco do Brasil', '033': 'Santander', '104': 'Caixa', '237': 'Bradesco', '341': 'Itaú', '077': 'Inter',
          '748': 'Sicredi', '756': 'Sicoob', '004': 'BNB', '260': 'Nubank', '422': 'Safra', '208': 'BTG', '336': 'C6', '323': 'Mercado Pago'}
RE_TRECHO = re.compile(r'[0-9][0-9 .\-]{44,90}[0-9]')

def _senhas():
    extra = [x.strip() for x in (_env().get('BOLETO_SENHAS') or '').split(',') if x.strip()]
    return [''] + extra + [x for x in SENHAS_PDF if x not in extra]

def texto_pdf(dados):
    r = abrir_pdf(dados)
    return '\n'.join((p.extract_text() or '') for p in r.pages[:6])

def achar_linha(texto):
    vistos = []
    for linha in texto.splitlines():                       # 1º: linha a linha
        d = re.sub(r'\D', '', linha)
        for n in (47, 48):
            for i in range(0, max(0, len(d) - n) + 1):
                if linha_valida(d[i:i + n]): return d[i:i + n]
    for m in RE_TRECHO.finditer(texto.replace('\n', ' ')):  # 2º: trechos só de números/pontos/espaços
        d = re.sub(r'\D', '', m.group())
        for n in (47, 48):
            for i in range(0, max(0, len(d) - n) + 1):
                if linha_valida(d[i:i + n]): return d[i:i + n]
    return None

def achar_linhas(texto):
    """Todas as linhas digitáveis válidas e diferentes do texto (carnê / várias parcelas)."""
    achadas = []
    def junta(d):
        for n in (47, 48):
            i = 0
            while i <= len(d) - n:
                if linha_valida(d[i:i + n]):
                    if d[i:i + n] not in achadas: achadas.append(d[i:i + n])
                    i += n
                else: i += 1
    for linha in texto.splitlines(): junta(re.sub(r'\D', '', linha))
    for m in RE_TRECHO.finditer(texto.replace('\n', ' ')): junta(re.sub(r'\D', '', m.group()))
    return achadas

def abrir_pdf(dados):
    from pypdf import PdfReader
    r = PdfReader(io.BytesIO(dados))
    if r.is_encrypted:
        aberto = False
        for senha in _senhas():
            try:
                if r.decrypt(senha): aberto = True; break
            except Exception: pass
        if not aberto: raise ValueError('PDF protegido por senha')
    return r

def separar_parcelas(dados):
    """PDF com várias parcelas (linhas digitáveis diferentes) → [(pdf_da_parcela, linha)], uma por parcela.
    Página com uma parcela vira um PDF só dela; página com várias (carnê) é usada por cada uma.
    PDF com uma parcela só (ou que não abre) → [(dados, None)]: segue como sempre."""
    try:
        from pypdf import PdfWriter
        r = abrir_pdf(dados)
        paginas = []
        for k, pg in enumerate(r.pages[:24]):
            paginas.append((k, achar_linhas(pg.extract_text() or '')))
        todas = []
        for _, ls in paginas:
            for l in ls:
                if l not in todas: todas.append(l)
        if len(todas) <= 1: return [(dados, None)]
        saida, usadas = [], set()
        for k, ls in paginas:
            if not ls: continue
            w = PdfWriter(); w.add_page(r.pages[k]); buf = io.BytesIO(); w.write(buf)
            for l in ls:
                if l in usadas: continue
                usadas.add(l); saida.append((buf.getvalue(), l))
        return saida or [(dados, None)]
    except Exception:
        return [(dados, None)]

def parece_boleto(texto):
    t = texto.lower()
    return any(k in t for k in ('linha digit', 'código de barras', 'codigo de barras', 'beneficiári', 'beneficiari', 'boleto', 'cedente', 'ficha de compensação', 'autenticação mecânica', 'pagável em', 'pagavel em'))

def achar_vencimento(texto):
    m = re.search(r'vencimento[^0-9]{0,40}(\d{2})/(\d{2})/(\d{4})', texto, re.I)
    if m:
        try: return datetime.date(int(m.group(3)), int(m.group(2)), int(m.group(1)))
        except ValueError: return None
    return None

NAO_NOME = re.compile(r'sacador|avalista|pagador|comprovante|entrega|recibo|autentica|assinatura|data|nosso n|ag[eê]ncia|c[oó]digo', re.I)

RE_ENDERECO = re.compile(r'\s(?:Rua|R\.|Av\.?|Avenida|Rod\.?|Rodovia|Travessa|Tv\.?|Alameda|Estrada|Pra[çc]a|CEP)\b.*$|,.*$|\s\d.*$', re.I)

def limpa_nome(n):
    """Tira endereço/CEP que vêm grudados no nome do beneficiário."""
    n = RE_ENDERECO.sub('', ' '.join((n or '').split())).strip(' -–/')
    return n[:120] if len(re.sub(r'[^A-Za-zÀ-ú]', '', n)) >= 3 else None

def achar_beneficiario(texto):
    n = _achar_beneficiario(texto)
    return limpa_nome(n) if n else None

def _achar_beneficiario(texto):
    for i, ln in enumerate(texto.splitlines()):
        if re.search(r'benefici[aá]rio|cedente', ln, re.I):
            resto = re.split(r'benefici[aá]rio( final)?|cedente', ln, flags=re.I)[-1]
            resto = re.sub(r'[:\-–]+', ' ', resto)
            resto = re.sub(r'(CNPJ|CPF)[^A-Za-z]*[\d./\-]+', '', resto, flags=re.I).strip()
            if len(re.sub(r'[^A-Za-zÀ-ú]', '', resto)) >= 4 and not NAO_NOME.search(resto): return ' '.join(resto.split())[:120]
            linhas = texto.splitlines()
            if i + 1 < len(linhas) and len(re.sub(r'[^A-Za-zÀ-ú]', '', linhas[i + 1])) >= 4 and not NAO_NOME.search(linhas[i + 1]) and not re.search(r'benefici|cedente', linhas[i + 1], re.I):
                return ' '.join(re.sub(r'(CNPJ|CPF)[^A-Za-z]*[\d./\-]+', '', linhas[i + 1], flags=re.I).split())[:120]
    return None

def cnpj_valido(c):
    if len(c) != 14 or len(set(c)) == 1: return False
    def dv(base, pesos):
        r = sum(int(a) * b for a, b in zip(base, pesos)) % 11
        return '0' if r < 2 else str(11 - r)
    p1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
    return dv(c[:12], p1) == c[12] and dv(c[:13], [6] + p1) == c[13]

def achar_cnpjs(texto):
    """Todos os CNPJs do boleto (pagador e beneficiário): formatados ou logo depois de 'CNPJ', com dígito conferido."""
    achados = [re.sub(r'\D', '', m) for m in re.findall(r'\d{2}\.\d{3}\.\d{3}/\d{4}-\d{2}', texto)]
    achados += re.findall(r'CNPJ[^\d]{0,12}(\d{14})(?!\d)', texto, flags=re.I)
    vistos = []
    for c in achados:
        if cnpj_valido(c) and c not in vistos: vistos.append(c)
    return vistos

def ler_boleto(dados, linha=None):
    """{'linha','tipo','valor','vencimento','banco','beneficiario','cnpj','eh_boleto'} a partir do PDF."""
    texto = texto_pdf(dados)
    linha = linha or achar_linha(texto)
    out = {'eh_boleto': bool(linha) or parece_boleto(texto), 'linha': linha, 'tipo': None, 'valor': None, 'vencimento': None,
           'banco': None, 'beneficiario': achar_beneficiario(texto), 'cnpj': None, 'sem_texto': len(texto.strip()) < 30}
    out['cnpjs'] = achar_cnpjs(texto)
    m = re.search(r'\d{2}\.\d{3}\.\d{3}/\d{4}-\d{2}', texto)   # só CNPJ formatado (evita pegar pedaço da linha digitável)
    if m: out['cnpj'] = re.sub(r'\D', '', m.group())
    outros = [c for c in out['cnpjs'] if c[:8] not in RAIZES_GRUPO]
    out['cnpj'] = outros[0] if outros else (out['cnpj'] if out['cnpj'] and out['cnpj'][:8] not in RAIZES_GRUPO else None)
    if linha:
        out['tipo'] = 'bancario' if len(linha) == 47 else 'arrecadacao'
        valor, venc, banco = dados_da_linha(linha)
        out['valor'], out['vencimento'], out['banco'] = valor, venc, BANCOS.get(banco or '', banco)
    if not out['vencimento']: out['vencimento'] = achar_vencimento(texto)
    if out['sem_texto']: out['eh_boleto'] = True   # PDF escaneado (imagem): vai para pendência para digitar a linha
    return out


# ---------------- Supabase ----------------
def _req(method, url, key, body=None, ctype='application/json', extra=None):
    h = {'apikey': key, 'Authorization': 'Bearer ' + key, 'Content-Type': ctype}
    if extra: h.update(extra)
    data = body if isinstance(body, (bytes, bytearray)) else (json.dumps(body, default=str).encode() if body is not None else None)
    req = urllib.request.Request(url, method=method, headers=h, data=data)
    try:
        with urllib.request.urlopen(req, timeout=120) as r: return r.read()
    except urllib.error.HTTPError as ex:
        raise RuntimeError(f'{method} {url.split("/v1/")[-1][:60]}: {ex.code} {ex.read().decode()[:300]}')


def _decod(v):
    try: return str(make_header(decode_header(v or '')))
    except Exception: return v or ''


def _contas(E):
    """Caixas de e-mail lidas: GMAIL_USUARIO/GMAIL_SENHA_APP e, se houver, _2, _3… (GMAIL_IMAP_n troca o servidor)."""
    contas = []
    for suf in [''] + [f'_{n}' for n in range(2, 6)]:
        u = (E.get('GMAIL_USUARIO' + suf) or '').strip()
        p = (E.get('GMAIL_SENHA_APP' + suf) or '').replace(' ', '').strip()
        if u and p: contas.append(((E.get('GMAIL_IMAP' + suf) or 'imap.gmail.com').strip(), u, p))
    return contas


def rodar(E=None, registrar=print):
    """Processa as caixas de entrada. Devolve uma frase de resumo (ou None se não há nada configurado)."""
    E = E or _env()
    contas = _contas(E)
    if not contas: return None
    URL, KEY = E['SUPABASE_URL'].strip(), E['SUPABASE_SERVICE_KEY'].strip()
    try: vistos = set(json.load(open(ESTADO)))
    except Exception: vistos = set()
    novos = lidos = 0
    try:
        for host, usuario, senha in contas:
            try:
                n, l = _caixa(host, usuario, senha, URL, KEY, vistos, registrar)
                novos += n; lidos += l
            except Exception as ex:
                registrar(f'boletos: e-mail {usuario} falhou ({ex})')
    finally:
        try: json.dump(sorted(vistos)[-5000:], open(ESTADO, 'w'))
        except Exception: pass
    relidos = 0
    try: relidos = reler_pendentes(URL, KEY, registrar)
    except Exception as ex: registrar(f'boletos: reler pendentes falhou ({ex})')
    ligados = 0
    try: ligados = int(_req('POST', f'{URL}/rest/v1/rpc/boletos_casar', KEY, {}).decode() or 0)   # também liga boletos antigos a títulos lançados depois
    except Exception as ex: registrar(f'boletos: casar falhou ({ex})')
    if novos or ligados or relidos: return f'boletos: {novos} lido(s) de {lidos} e-mail(s), {relidos} relido(s), {ligados} ligado(s) a títulos'
    return None


def _caixa(host, usuario, senha, URL, KEY, vistos, registrar):
    im = imaplib.IMAP4_SSL(host, 993, timeout=60)
    novos = lidos = 0
    try:
        im.login(usuario, senha)
        im.select('INBOX')
        desde = (datetime.date.today() - datetime.timedelta(days=DIAS_BUSCA)).strftime('%d-%b-%Y')
        typ, d = im.uid('search', None, 'UNSEEN', 'SINCE', desde)
        uids = (d[0] or b'').split() if typ == 'OK' else []
        for uid in uids[-80:]:                               # no máximo 80 por volta
            uid_s = uid.decode()
            typ, msgd = im.uid('fetch', uid, '(BODY.PEEK[HEADER.FIELDS (MESSAGE-ID)])')
            mid = ''
            if typ == 'OK' and msgd and msgd[0]: mid = email.message_from_bytes(msgd[0][1]).get('Message-ID', '') or ''
            chave_msg = (mid or f'{usuario}:{uid_s}').strip()
            if chave_msg in vistos: continue
            typ, msgd = im.uid('fetch', uid, '(BODY.PEEK[])')   # PEEK: não marca como lido
            if typ != 'OK' or not msgd or not msgd[0]: continue
            msg = email.message_from_bytes(msgd[0][1])
            pdfs = []
            for part in msg.walk():
                nome = _decod(part.get_filename() or '')
                if part.get_content_type() == 'application/pdf' or nome.lower().endswith('.pdf'):
                    dados = part.get_payload(decode=True)
                    if dados: pdfs.append((nome or 'boleto.pdf', dados))
            if not pdfs: vistos.add(chave_msg); continue
            remet = parseaddr(_decod(msg.get('From', '')))
            remetente = (remet[0] or remet[1] or '')[:120]
            assunto = _decod(msg.get('Subject', ''))[:200]
            try: recebido = parsedate_to_datetime(msg.get('Date')).isoformat()
            except Exception: recebido = datetime.datetime.now(datetime.timezone.utc).isoformat()
            achou = False
            for i, (nome, dados_pdf) in enumerate(pdfs):
                partes = separar_parcelas(dados_pdf)        # boleto parcelado num PDF só → um por parcela
                for k, (dados, linha_p) in enumerate(partes):
                    try: info = ler_boleto(dados, linha_p)
                    except Exception as ex: info = {'eh_boleto': True, 'linha': None, 'erro': str(ex)}
                    if not info.get('eh_boleto'): continue
                    achou = True
                    origem = hashlib.sha1((f'{chave_msg}|{i}|{nome}' + (f'|p{k}' if len(partes) > 1 else '')).encode()).hexdigest()
                    caminho = f"{recebido[:7].replace('-', '/')}/{origem[:16]}.pdf"
                    try:
                        _req('POST', f'{URL}/storage/v1/object/boletos/{caminho}', KEY, dados, 'application/pdf', {'x-upsert': 'true'})
                    except Exception as ex:
                        registrar(f'boletos: falhou ao guardar PDF ({ex})'); caminho = None
                    linha_ok = bool(info.get('linha'))
                    motivo = None if linha_ok else ('PDF protegido por senha (senha desconhecida)' if 'protegido' in str(info.get('erro', '')) else
                                                    'PDF escaneado (imagem): digite a linha' if info.get('sem_texto') else 'Não encontrei a linha digitável neste PDF')
                    nome_p = nome if len(partes) == 1 else f'{nome} (parcela {k + 1} de {len(partes)})'
                    row = {'origem': origem, 'recebido_em': recebido, 'remetente': remetente, 'assunto': assunto, 'arquivo': caminho,
                           'arquivo_nome': nome_p[:200], 'linha': info.get('linha'), 'tipo': info.get('tipo'), 'linha_ok': linha_ok,
                           'valor': info.get('valor'), 'vencimento': info.get('vencimento'), 'banco': info.get('banco'),
                           'beneficiario': info.get('beneficiario'), 'cnpj_benef': info.get('cnpj'), 'cnpjs': info.get('cnpjs') or None,
                           'status': 'pendente', 'motivo': motivo}
                    _req('POST', f'{URL}/rest/v1/boletos?on_conflict=origem', KEY, [row], extra={'Prefer': 'resolution=ignore-duplicates,return=minimal'})
                    novos += 1
            if achou:   # e-mail com boleto: marca como lido + marcador (marcador só existe no Gmail)
                im.uid('store', uid, '+FLAGS', '(\\Seen)')
                try: im.uid('store', uid, '+X-GM-LABELS', f'("{MARCADOR}")')
                except Exception: pass
                lidos += 1
            else:
                vistos.add(chave_msg)
    finally:
        try: im.logout()
        except Exception: pass
    return novos, lidos


def reler_pendentes(URL, KEY, registrar=print):
    """Relê os PDFs pendentes quando o leitor melhora (senha, CNPJs, beneficiário). Cada um só uma vez por versão."""
    try: feitos = json.load(open(RELIDOS))
    except Exception: feitos = {}
    q = 'select=id,arquivo,linha_ok&status=eq.pendente&arquivo=not.is.null&order=id.desc&limit=200'
    rows = json.loads(_req('GET', f'{URL}/rest/v1/boletos?{q}', KEY).decode() or '[]')
    n = 0
    for r in [x for x in rows if feitos.get(str(x['id'])) != VERSAO_LEITOR][:30]:
        feitos[str(r['id'])] = VERSAO_LEITOR
        try:
            info = ler_boleto(_req('GET', f'{URL}/storage/v1/object/boletos/{r["arquivo"]}', KEY))
        except Exception as ex:
            info = {'linha': None, 'erro': str(ex)}
        if info.get('cnpjs') is not None:     # leu o PDF: atualiza CNPJs e beneficiário (mesmo nos já lidos)
            _req('PATCH', f'{URL}/rest/v1/boletos?id=eq.{r["id"]}', KEY,
                 {'cnpjs': info['cnpjs'] or [], 'cnpj_benef': info.get('cnpj'), 'beneficiario': info.get('beneficiario')}, extra={'Prefer': 'return=minimal'})
        if r.get('linha_ok') and not info.get('linha'): continue      # linha já digitada à mão: só completa os CNPJs
        if not info.get('linha'):
            if 'protegido' in str(info.get('erro', '')):
                _req('PATCH', f'{URL}/rest/v1/boletos?id=eq.{r["id"]}', KEY, {'motivo': 'PDF protegido por senha (senha desconhecida)'}, extra={'Prefer': 'return=minimal'})
            continue
        upd = {'linha': info['linha'], 'tipo': info['tipo'], 'linha_ok': True, 'valor': info['valor'], 'vencimento': info['vencimento'],
               'banco': info['banco'], 'motivo': None}
        if info.get('beneficiario'): upd['beneficiario'] = info['beneficiario']
        if info.get('cnpj'): upd['cnpj_benef'] = info['cnpj']
        _req('PATCH', f'{URL}/rest/v1/boletos?id=eq.{r["id"]}', KEY, upd, extra={'Prefer': 'return=minimal'})
        n += 1
    try: json.dump(feitos, open(RELIDOS, 'w'))
    except Exception: pass
    return n


if __name__ == '__main__':
    if len(sys.argv) > 2 and sys.argv[1] == '--teste':
        info = ler_boleto(open(sys.argv[2], 'rb').read())
        print(json.dumps(info, indent=2, default=str, ensure_ascii=False))
        if info.get('linha'): print('linha válida:', linha_valida(info['linha']))
    else:
        print(rodar() or 'nada novo (ou GMAIL_USUARIO / GMAIL_SENHA_APP não configurados)')
