"""Goldmix Financeiro - copia dados do Volpe (SQL Server, só leitura) para o Supabase.

Uso:
  python sincronizar.py              -> uma sincronização completa (títulos, caixas, vendas de 60 dias, laboratório)
  python sincronizar.py --tudo       -> idem + a carga diária pesada (histórico de vendas desde 2025, DRE, itens do laboratório)
  python sincronizar.py --continuo   -> fica rodando (seg a sáb, 7h-19h) e só grava o que mudou. Frequências pensadas para NÃO pesar
                                        no Volpe (dez/2026: o TI apontou lentidão no ERP):
                                          · fila fiscal (emissão de NF e cupom): 3 min · contas a receber (títulos): 30 min; clientes: 2 h
                                          · títulos em aberto, baixas dos últimos 3 dias, caixas internos, vendas de hoje e laboratório (30 dias): 30 min
                                          · botão "Atualizar agora" das páginas: o servidor confere os pedidos a cada volta (~1 min)
                                          · a cada 2 h: títulos pagos completos, vendas dos últimos 60 dias, laboratório 180 dias,
                                            apuração fiscal (mês anterior + atual), compras nacionais (planilha de XML) e atividades do financeiro
                                          · conciliação bancária (contas da tabela conc_contas, últimos 120 dias): 30 min
                                          · uma vez por dia, a partir das 18h: histórico de vendas desde 2025, DRE completa, itens do laboratório,
                                            percentual dos clientes, histórico da apuração fiscal (as consultas mais pesadas, fora do horário de uso do ERP)
Lê as credenciais do arquivo .env desta pasta."""
import os, re, sys, json, time, hashlib, datetime, urllib.request, urllib.error, urllib.parse, pymssql
try: import boletos   # leitura dos boletos do e-mail (opcional: só roda com GMAIL_* no .env)
except Exception: boletos = None
try: import cobranca_email   # lembretes de cobrança por e-mail (Contas a receber)
except Exception: cobranca_email = None
from dotenv import dotenv_values

PASTA = os.path.dirname(os.path.abspath(__file__))
E = dotenv_values(os.path.join(PASTA, '.env'))
URL, KEY = E['SUPABASE_URL'].strip(), E['SUPABASE_SERVICE_KEY'].strip()
EMP = {'1': 'FOR', '3': 'BEL', '5': 'NAT', '7': 'LAB'}
CAIXA = {'CXIF': 'FOR', 'CXIB': 'BEL', 'CXIN': 'NAT'}
INTERVALO = 60            # segundos entre verificações
COMPLETA_A_CADA = 7200    # segundos entre recargas "completas" (2 h)
A_CADA = 1800             # títulos, baixas, caixas, vendas de hoje e laboratório: a cada 30 min (o botão "Atualizar agora" traz na hora)
NOITE = (18, 22)          # janela da carga diária pesada (lojas já fechadas; roda no servidor, não depende de nenhum computador ligado)
HORARIO = (7, 19)         # das 7h às 19h
DIAS = {0, 1, 2, 3, 4, 5} # segunda a sábado
ESTADO = os.path.join(PASTA, '.estado.json')

def vez(st, chave, seg):
    """True se já passou `seg` segundos desde a última vez (e marca agora). Evita consultar o Volpe mais que o necessário."""
    if time.time() - st.get(chave, 0) < seg: return False
    st[chave] = time.time(); return True
def agora(): return datetime.datetime.now(datetime.timezone.utc).isoformat()
def ler_sql(nome): return open(os.path.join(PASTA, 'consultas', nome), encoding='utf-8').read()
def cl(s): return ' '.join(str(s or '').split()) or None
def num(v):
    """Número inteiro ou None (o Volpe às vezes tem número de pedido em branco)."""
    try: return int(str(v).strip())
    except (TypeError, ValueError): return None
def hsh(obj): return hashlib.sha1(json.dumps(obj, sort_keys=True, default=str).encode()).hexdigest()

def volpe(sql):
    c = pymssql.connect(server=E['DB_HOST'], port=int(E['DB_PORT']), user=E['DB_USER'], password=E['DB_PASS'],
                        database='VolpeLabGoldMix', login_timeout=20, timeout=300)
    try:
        cur = c.cursor(as_dict=True); cur.execute(sql); return cur.fetchall()
    finally: c.close()

def api(method, path, body=None, prefer=None):
    h = {'apikey': KEY, 'Authorization': 'Bearer ' + KEY, 'Content-Type': 'application/json'}
    if prefer: h['Prefer'] = prefer
    req = urllib.request.Request(URL + '/rest/v1/' + path, method=method, headers=h,
                                 data=json.dumps(body, default=str).encode() if body is not None else None)
    try:
        with urllib.request.urlopen(req, timeout=120) as r: return r.read()
    except urllib.error.HTTPError as ex:
        raise RuntimeError(f'{method} {path}: {ex.code} {ex.read().decode()[:400]}')

def log(tabela, linhas, ok, msg=''):
    try: api('POST', 'sincronizacoes', [{'tabela': tabela, 'linhas': linhas, 'ok': ok, 'mensagem': msg[:500]}])
    except Exception as ex: print('log falhou', ex)

def registrar_local(txt):
    arq = os.path.join(PASTA, 'sincronizacao.log')
    linhas = open(arq, encoding='utf-8').read().splitlines()[-2000:] if os.path.exists(arq) else []
    linhas.append(datetime.datetime.now().strftime('%d/%m/%Y %H:%M:%S') + '  ' + txt)
    open(arq, 'w', encoding='utf-8').write('\n'.join(linhas) + '\n')

def carregar_estado():
    try: return json.load(open(ESTADO))
    except Exception: return {}
def salvar_estado(st):
    try: json.dump(st, open(ESTADO, 'w'))
    except Exception: pass

# ---------- coletas (devolvem as linhas prontas para o Supabase) ----------
def coleta_titulos():
    return [{'volpe_id': r['id'], 'vencimento': r['venc'], 'emissao': r.get('emis'), 'empresa': EMP[str(r['emp']).strip()],
             'seg_pai': cl(r['seg_pai']), 'segmento': cl(r['seg']), 'seg_cod': cl(r.get('seg_cod')), 'tipo_doc': cl(r['doc']), 'documento': cl(r.get('nrodoc')),
             'fornecedor': cl(r['fornecedor']), 'referencia': cl(r['ref']), 'centro_custo': cl(r['cc']),
             'valor': round(float(r['valor']), 2), 'moeda': cl(r['moeda']), 'valor_moeda': round(float(r['valor_moeda'] or 0), 2),
             'observacao': cl(r['obs'])}
            for r in volpe(ler_sql('pagamentos_em_aberto.sql')) if str(r['emp']).strip() in EMP]

def coleta_caixas():
    rows = [{'empresa': CAIXA[r['conta']], 'conta': r['conta'], 'saldo': round(float(r['saldo']), 2), 'ultimo_movimento': r['ult_mov']}
            for r in volpe(ler_sql('saldo_caixas_internos.sql')) if r['conta'] in CAIXA]
    rows.append({'empresa': 'LAB', 'conta': None, 'saldo': 0, 'ultimo_movimento': None})
    return sorted(rows, key=lambda r: r['empresa'])

def coleta_vendas(dias):
    sql = ler_sql('vendas_diarias.sql').replace('-500', f'-{int(dias)}')
    return sorted([{'data': r['d'], 'empresa': EMP[str(r['e']).strip()], 'valor': round(float(r['v'] or 0), 2)}
                   for r in volpe(sql) if str(r['e']).strip() in EMP], key=lambda r: (r['data'], r['empresa']))

def coleta_vendas_dre(ini='2025-01-01', ini_custo='2025-01-01'):
    sql = ler_sql('vendas_dre.sql').replace('{INI_CUSTO}', ini_custo).replace('{INI}', ini)
    return sorted([{'data': r['d'], 'empresa': EMP[str(r['e']).strip()], 'garantia': bool(r['g']), 'valor': round(float(r['v'] or 0), 2),
                    'cmv': round(float(r['cmv'] or 0), 2), 'cmv_estimado': bool(r['est'])}
                   for r in volpe(sql) if str(r['e']).strip() in EMP], key=lambda r: (r['data'], r['empresa'], r['garantia']))

def coleta_pagos(recentes):
    filtro = "and m.DT_PAGAMENTO >= dateadd(day,-3,cast(getdate() as date))" if recentes else ""
    return sorted([{'rateio_id': r['rateio_id'], 'volpe_id': r['id'], 'vencimento': r['venc'], 'emissao': r.get('emis'), 'pagamento': r['pag'],
             'empresa': EMP[str(r['emp']).strip()], 'seg_pai': cl(r['seg_pai']), 'segmento': cl(r['seg']), 'seg_cod': cl(r.get('seg_cod')), 'tipo_doc': cl(r['doc']), 'documento': cl(r.get('nrodoc')),
             'fornecedor': cl(r['fornecedor']), 'referencia': cl(r['ref']), 'centro_custo': cl(r['cc']),
             'valor': round(float(r['valor']), 2), 'valor_pago': round(float(r['valor_pago'] or 0), 2)}
            for r in volpe(ler_sql('titulos_pagos.sql').replace('{FILTRO}', filtro)) if str(r['emp']).strip() in EMP],
            key=lambda r: r['rateio_id'])

def gravar_pagos(rows, completa):
    ts = agora()
    rows = [dict(r, sincronizado_em=ts) for r in rows]
    for i in range(0, len(rows), 1000): api('POST', 'titulos_pagos?on_conflict=rateio_id', rows[i:i+1000], 'resolution=merge-duplicates')
    if completa:  # remove o que deixou de estar pago (ex.: estorno de baixa)
        api('DELETE', 'titulos_pagos?sincronizado_em=lt.' + urllib.parse.quote(ts))

# ---------- gravação só do que mudou ----------
LAB_EMP = {'5': 'NAT', '7': 'LAB'}
def coleta_lab(dias):
    out = []
    for r in volpe(ler_sql('lab_pedidos.sql').replace('{DIAS}', str(dias))):
        e = LAB_EMP.get(str(r['emp']).strip())
        if not e or num(r['nr']) is None: continue  # pedido sem número no Volpe: ignora só ele
        out.append({'nr': num(r['nr']), 'empresa': e, 'tipo': r['tipo'], 'cliente': r['cli'], 'otica': cl(r['otica']), 'os_otica': cl(r['os_otica']),
                    'paciente': cl(r['paciente']), 'medico': cl(r['medico']), 'dt_pedido': r['dt_pedido'], 'entrada': cl(r['entrada']), 'prazo': cl(r['prazo']),
                    'caixa': cl(r['caixa']), 'cor_caixa': cl(r['cor_caixa']), 'valor': round(float(r['valor'] or 0), 2), 'pgto': r['pgto'], 'etapa': cl(r['etapa']),
                    'local': r['local'], 'status': r['status'], 'entregue_em': cl(r['entregue_em']), 'sit_prazo': r['sit_prazo'], 'etapa_op': cl(r['etapa_op']),
                    'atend': bool(r['atend']), 'cobr': bool(r['cobr'])})
    return out

def gravar_lab(rows, st, completa):
    """Grava só os pedidos que mudaram (hash por pedido); na carga completa apaga os que saíram da janela."""
    hs = st.setdefault('lab_h', {}); ts = agora(); mud = []
    for r in rows:
        h = hsh(r)[:12]
        if completa or hs.get(str(r['nr'])) != h: mud.append(dict(r, sincronizado_em=ts)); hs[str(r['nr'])] = h
    for i in range(0, len(mud), 500): api('POST', 'pedidos_lab?on_conflict=nr', mud[i:i+500], 'resolution=merge-duplicates')
    if completa:
        api('DELETE', 'pedidos_lab?sincronizado_em=lt.' + urllib.parse.quote(ts))
        vivos = {str(r['nr']) for r in rows}
        for k in [k for k in hs if k not in vivos]: del hs[k]
    return len(mud)

def coleta_lab_itens(nrs):
    """Itens dos pedidos da lista (consulta por número de pedido, 500 por vez, usando o índice)."""
    nrs = sorted({int(n) for n in nrs if n}); out = []
    for i in range(0, len(nrs), 500):
        sql = ler_sql('lab_itens.sql').replace('{NRS}', ','.join(str(n) for n in nrs[i:i+500]))
        out += [{'item': num(r['item']), 'nr': num(r['nr']), 'produto': cl(r['produto']), 'qtd': float(r['qtd'] or 0),
                 'unit': round(float(r['unit'] or 0), 4), 'total': round(float(r['total'] or 0), 2)}
                for r in volpe(sql) if num(r['nr']) is not None and num(r['item']) is not None]
    return out

def rodar_lab(completa, st, mudou):
    """Pedidos do laboratório: a cada 30 min os últimos 30 dias; a cada 2 h, 180 dias. Itens: dos pedidos novos (junto)
    (só os pedidos dos últimos 3 dias) e de todos, uma vez por dia à noite (rodar_diaria)."""
    if not completa and not vez(st, 'lab_ts', A_CADA): return
    try:
        rows = coleta_lab(180 if completa else 30)
        n = gravar_lab(rows, st, completa)
        if n: mudou.append(f'pedidos_lab: {n} alterados')
        if completa: log('pedidos_lab', n, True)
        if vez(st, 'lab_itens_rapido', 600):
            lim = (datetime.date.today() - datetime.timedelta(days=3)).isoformat()
            it = coleta_lab_itens([r['nr'] for r in rows if (r['dt_pedido'] or '') >= lim]); ts = agora()
            for i in range(0, len(it), 1000): api('POST', 'pedidos_lab_itens?on_conflict=item', [dict(r, sincronizado_em=ts) for r in it[i:i+1000]], 'resolution=merge-duplicates')
    except Exception as ex:  # não derruba o resto da sincronização
        log('pedidos_lab', 0, False, str(ex)); registrar_local(f'ERRO pedidos_lab {ex}')

# ---------- fila fiscal (página Fiscal): pedidos do mês atual a cada minuto ----------
def coleta_fiscal():
    out, vistos = [], set()
    for r in volpe(ler_sql('fila_fiscal.sql')):
        e = EMP.get(str(r['emp']).strip())
        if not e or r['pk'] in vistos or num(r['nr']) is None: continue  # um pedido pode vir repetido pela visão de etapas
        vistos.add(r['pk'])
        out.append({'pk': int(r['pk']), 'nr': num(r['nr']), 'dt_pedido': r['dt_pedido'], 'tipo': r['tipo'], 'empresa': e,
                    'cliente': r['cli'], 'cliente_nome': cl(r['cliente']), 'razao': cl(r['razao']), 'cnpj': cl(r['cnpj']), 'ie': cl(r['ie']),
                    'valor': round(float(r['valor'] or 0), 2), 'recebido': bool(r['recebido']), 'dh_recebido': cl(r['dh_recebido']),
                    'formas': cl(r['formas']), 'dinheiro': bool(r['dinheiro']), 'lab_ok': bool(r['lab_ok']), 'etapa': cl(r['etapa']),
                    'nr_fiscal': num(r['nr_fiscal']) or None, 'cupom': bool(r['cupom']), 'dh_faturamento': cl(r['dh_faturamento'])})
    return out

def rodar_fiscal(completa, st, mudou):
    """Grava só os pedidos que mudaram; na carga completa (ou na virada do mês) apaga os que saíram do mês."""
    if not completa and not vez(st, 'fiscal_ts', 180): return
    try:
        rows = coleta_fiscal(); hs = st.setdefault('fiscal_h', {}); ts = agora()
        mes = datetime.date.today().strftime('%Y-%m')
        limpar = completa or st.get('fiscal_mes') != mes
        mud = []
        for r in rows:
            h = hsh(r)[:12]
            if limpar or hs.get(str(r['pk'])) != h: mud.append(dict(r, sincronizado_em=ts)); hs[str(r['pk'])] = h
        for i in range(0, len(mud), 500): api('POST', 'fiscal_fila?on_conflict=pk', mud[i:i+500], 'resolution=merge-duplicates')
        if limpar:
            api('DELETE', 'fiscal_fila?sincronizado_em=lt.' + urllib.parse.quote(ts))
            vivos = {str(r['pk']) for r in rows}
            for k in [k for k in hs if k not in vivos]: del hs[k]
            st['fiscal_mes'] = mes
            log('fiscal_fila', len(rows), True)
        if mud: mudou.append(f'fiscal_fila: {len(mud)} alterados')
    except Exception as ex:  # não derruba o resto da sincronização
        log('fiscal_fila', 0, False, str(ex)); registrar_local(f'ERRO fiscal_fila {ex}')

def rodar_percentual(completa, st, mudou):
    """Percentual de faturamento dos clientes (cadastro comercial): uma vez por dia (rodar_diaria)."""
    try:
        rows = [{'cliente': int(r['cli']), 'nome': cl(r['nome']), 'razao': cl(r['razao']), 'cnpj': cl(r['cnpj']), 'ie': cl(r['ie']),
                 'perc_cadastrado': float(r['perc_cad']) if r['perc_cad'] is not None else None, 'perc': float(r['perc'] or 0),
                 'alterado_em': cl(r['alterado']), 'ultimo_pedido': cl(r['ultimo_pedido'])} for r in volpe(ler_sql('clientes_percentual.sql'))]
        h = hsh(rows)
        if st.get('percentual') == h: return
        ts = agora(); rows = [dict(r, sincronizado_em=ts) for r in rows]
        for i in range(0, len(rows), 1000): api('POST', 'fiscal_percentual?on_conflict=cliente', rows[i:i+1000], 'resolution=merge-duplicates')
        api('DELETE', 'fiscal_percentual?sincronizado_em=lt.' + urllib.parse.quote(ts))
        st['percentual'] = h; mudou.append(f'fiscal_percentual: {len(rows)} clientes'); log('fiscal_percentual', len(rows), True)
    except Exception as ex:
        log('fiscal_percentual', 0, False, str(ex)); registrar_local(f'ERRO fiscal_percentual {ex}')

# ---------- apuração fiscal (página Fiscal · Apuração): regras da página FISCAL do BI Alfa ----------
# Empresa do documento → empresa de permissão do sistema (GOLDFOR e Galpão com Fortaleza; GOLDBEL com Belém)
EMP_FIS = {'1': 'FOR', '2': 'FOR', '3': 'BEL', '4': 'BEL', '5': 'NAT', '6': 'FOR', '7': 'LAB'}
# CNPJ do destinatário das compras → código da empresa no Volpe (mesma tabela dEmpresa do Alfa)
CNPJ_LOJA = {'28917988000177': '1', '35795513000110': '2', '37683492000177': '3', '43262382000134': '4',
             '39472793000187': '5', '28917988000258': '7'}

def coleta_fiscal_apuracao(ini_doc, ini_venda):
    sql = ler_sql('fiscal_apuracao.sql').replace('{INI_DOC}', ini_doc).replace('{INI_VENDA}', ini_venda)
    out = []
    for r in volpe(sql):
        lj = str(r['e'] or '').strip()
        if lj not in EMP_FIS or not r['m']: continue
        out.append({'mes': r['m'] + '-01', 'loja': lj, 'empresa': EMP_FIS[lj],
                    'vendas': round(float(r['vendas'] or 0), 2), 'vendas_transf': round(float(r['transf'] or 0), 2),
                    'fat_nf': round(float(r['fat_nf'] or 0), 2), 'fat_cupom': round(float(r['fat_cupom'] or 0), 2),
                    'qt_nf': int(r['qt_nf'] or 0), 'qt_cupom': int(r['qt_cupom'] or 0),
                    'debito_icms': round(float(r['debito'] or 0), 2), 'credito_importacao': round(float(r['cred_imp'] or 0), 2)})
    return sorted(out, key=lambda r: (r['mes'], r['loja']))

def gravar_fiscal_apuracao(rows, ini, mudou):
    ts = agora(); rows = [dict(r, sincronizado_em=ts) for r in rows]
    for i in range(0, len(rows), 500): api('POST', 'fiscal_apuracao?on_conflict=mes,loja', rows[i:i+500], 'resolution=merge-duplicates')
    api('DELETE', 'fiscal_apuracao?mes=gte.' + ini + '&sincronizado_em=lt.' + urllib.parse.quote(ts))
    mudou.append(f'fiscal_apuracao: {len(rows)} linhas desde {ini}'); log('fiscal_apuracao', len(rows), True)

def _num_br(s):
    s = str(s or '').replace('R$', '').replace('\xa0', '').replace(' ', '').strip()
    if not s: return None
    if ',' in s: s = s.replace('.', '').replace(',', '.')
    try: return float(s)
    except ValueError: return None

def _data_txt(s):
    s = str(s or '').strip()
    if len(s) >= 10 and s[4] == '-' and s[7] == '-': return s[:10]
    if len(s) >= 10 and s[2] == '/' and s[5] == '/': return f'{s[6:10]}-{s[3:5]}-{s[0:2]}'
    return None

def _csv(url):
    import csv, io
    req = urllib.request.Request(url, headers={'User-Agent': 'goldmix-sync'})
    with urllib.request.urlopen(req, timeout=120) as r: txt = r.read().decode('utf-8-sig', 'replace')
    return list(csv.reader(io.StringIO(txt)))

def coleta_compras_nac():
    """Compras nacionais de lentes (crédito de ICMS): planilha do Google publicada em CSV (abas cabeçalhos e itens das NF-e),
    a mesma das tabelas fComprasNacionaisCabecalhos/fComprasNacionaisItens do Alfa. Os endereços ficam na tabela fiscal_config."""
    cfg = {c['chave']: c['valor'] for c in json.loads(api('GET', 'fiscal_config?select=chave,valor') or b'[]')}
    u_cab, u_it = cfg.get('compras_cabecalhos_csv'), cfg.get('compras_itens_csv')
    if not u_cab or not u_it: return None
    cab_l = _csv(u_cab); h = [c.strip().upper() for c in cab_l[0]]; cab = {}
    for row in cab_l[1:]:
        d = dict(zip(h, row)); ch = (d.get('CHAVE_NFE') or '').strip()
        if ch and ch not in cab: cab[ch] = d   # um cabeçalho por chave (igual ao Alfa)
    notas = {}
    for row in _csv(u_it)[1:]:   # itens: colunas pela posição (aba NFE_ITENS), como no Alfa
        if len(row) < 15: continue
        ch, nr, ncm, vprod, vbase, vicms = row[0].strip(), row[1].strip(), row[5], row[9], row[12], row[14]
        if not ch or ''.join(c for c in ncm if c.isdigit()) != '90015000': continue  # só lentes
        c = cab.get(ch, {}); cnpj = ''.join(x for x in (c.get('CNPJ_DESTINATARIO') or '') if x.isdigit())
        n = notas.setdefault(ch, {'chave': ch, 'numero': nr or cl(c.get('NUMERO_NF')), 'emissao': _data_txt(c.get('DATA_EMISSAO')),
            'cnpj_emitente': cl(c.get('CNPJ_EMITENTE')), 'emitente': cl(c.get('EMITENTE')), 'cnpj_destinatario': cnpj or None,
            'loja': CNPJ_LOJA.get(cnpj), 'empresa': EMP_FIS.get(CNPJ_LOJA.get(cnpj)),
            'valor_lentes': 0.0, 'base_icms': 0.0, 'credito_icms': 0.0, 'itens': 0, 'itens_sem_icms': 0})
        v = _num_br(vicms)
        n['itens'] += 1; n['valor_lentes'] += _num_br(vprod) or 0; n['base_icms'] += _num_br(vbase) or 0
        if v is None: n['itens_sem_icms'] += 1
        else: n['credito_icms'] += v
    for n in notas.values():
        for k in ('valor_lentes', 'base_icms', 'credito_icms'): n[k] = round(n[k], 2)
    return list(notas.values())

def rodar_compras_nac(mudou, st):
    try:
        rows = coleta_compras_nac()
        if not rows: return   # sem endereço configurado ou planilha vazia: não apaga o que já existe
        h = hsh(rows)
        if st.get('compras_nac') == h: return
        ts = agora(); rows = [dict(r, sincronizado_em=ts) for r in rows]
        for i in range(0, len(rows), 500): api('POST', 'fiscal_compras_nf?on_conflict=chave', rows[i:i+500], 'resolution=merge-duplicates')
        api('DELETE', 'fiscal_compras_nf?sincronizado_em=lt.' + urllib.parse.quote(ts))
        st['compras_nac'] = h; mudou.append(f'fiscal_compras_nf: {len(rows)} notas'); log('fiscal_compras_nf', len(rows), True)
    except Exception as ex:
        log('fiscal_compras_nf', 0, False, str(ex)); registrar_local(f'ERRO fiscal_compras_nf {ex}')

def rodar_fiscal_apuracao(completa, st, mudou):
    """Durante o dia, na carga completa (a cada 2 h, como as 6 atualizações do Alfa): mês anterior + mês atual.
    O histórico inteiro (saldo credor de ICMS) roda na carga noturna (rodar_diaria)."""
    if not completa: return
    try:
        d = datetime.date.today().replace(day=1); ini = (d - datetime.timedelta(days=1)).replace(day=1).isoformat()
        gravar_fiscal_apuracao(coleta_fiscal_apuracao(ini, ini), ini, mudou)
    except Exception as ex:
        log('fiscal_apuracao', 0, False, str(ex)); registrar_local(f'ERRO fiscal_apuracao {ex}')
    rodar_compras_nac(mudou, st)

def rodar(completa, st):
    mudou = []
    rodar_fiscal(completa, st, mudou)
    rodar_fiscal_apuracao(completa, st, mudou)
    rodar_receber(completa, st, mudou)
    rodar_atividades(completa, st, mudou)
    rodar_conciliacao(completa, st, mudou)
    t = coleta_titulos() if completa or vez(st, 'titulos_ts', A_CADA) else None; h = hsh(t) if t is not None else None
    if t is not None and (completa or st.get('titulos') != h):
        n = json.loads(api('POST', 'rpc/substituir_titulos', {'p': t}) or b'0')
        st['titulos'] = h; mudou.append(f'titulos_pagar: {n} linhas')
        log('titulos_pagar', len(t), True)
    c = coleta_caixas() if completa or vez(st, 'caixas_ts', A_CADA) else None; h = hsh(c) if c else st.get('caixas')
    if c and (completa or st.get('caixas') != h):
        ts = agora()
        api('POST', 'caixas_internos?on_conflict=empresa', [dict(r, sincronizado_em=ts) for r in c], 'resolution=merge-duplicates')
        st['caixas'] = h; mudou.append(f'caixas_internos: {len(c)} linhas')
        log('caixas_internos', len(c), True)
    v = coleta_vendas(60 if completa else 1) if completa or vez(st, 'vendas_ts', A_CADA) else None  # histórico desde 2025: só à noite (rodar_diaria)
    h = hsh(v) if v is not None else None
    chave = 'vendas_60' if completa else 'vendas_hoje'
    if v is not None and (completa or st.get(chave) != h):
        ts = agora()
        rows = [dict(r, sincronizado_em=ts) for r in v]
        for i in range(0, len(rows), 500): api('POST', 'vendas_diarias?on_conflict=data,empresa', rows[i:i+500], 'resolution=merge-duplicates')
        st[chave] = h; mudou.append(f'vendas_diarias: {len(v)} linhas')
        if completa: log('vendas_diarias', len(v), True)
    # vendas da DRE (VW_CMV com custo): consulta pesada mesmo para poucos dias (~25 s) — só na carga noturna (rodar_diaria)
    rodar_lab(completa, st, mudou)
    pg = coleta_pagos(recentes=not completa) if completa or vez(st, 'pagos_ts', A_CADA) else None; h = hsh(pg) if pg is not None else None
    chave = 'pagos_full' if completa else 'pagos_rec'
    if pg is not None and (completa or st.get(chave) != h):
        gravar_pagos(pg, completa)
        st[chave] = h; mudou.append(f'titulos_pagos: {len(pg)} linhas')
        if completa: log('titulos_pagos', len(pg), True)
    status = {'id': 1, 'verificado_em': agora()}
    if mudou: status['alterado_em'] = status['verificado_em']
    api('POST', 'sincronizacao_status?on_conflict=id', [status], 'resolution=merge-duplicates')
    salvar_estado(st)
    return mudou

def gravar_vendas_dre(vd, ini, st, mudou):
    """Grava as vendas da DRE a partir de `ini` e apaga, só nesse período, o que não veio mais."""
    ts = agora(); rows = [dict(r, sincronizado_em=ts) for r in vd]
    for i in range(0, len(rows), 500): api('POST', 'vendas_dre?on_conflict=data,empresa,garantia', rows[i:i+500], 'resolution=merge-duplicates')
    api('DELETE', 'vendas_dre?data=gte.' + ini + '&sincronizado_em=lt.' + urllib.parse.quote(ts))
    mudou.append(f'vendas_dre: {len(vd)} linhas desde {ini}'); log('vendas_dre', len(vd), True)

def rodar_diaria(st):
    """Carga pesada, uma vez por dia depois do expediente: histórico de vendas, DRE completa, itens do laboratório, percentual."""
    mudou = []
    try:
        v = coleta_vendas((datetime.date.today() - datetime.date(2025, 1, 1)).days + 1); ts = agora()
        rows = [dict(r, sincronizado_em=ts) for r in v]
        for i in range(0, len(rows), 500): api('POST', 'vendas_diarias?on_conflict=data,empresa', rows[i:i+500], 'resolution=merge-duplicates')
        mudou.append(f'vendas_diarias: {len(v)} linhas (histórico)'); log('vendas_diarias', len(v), True)
    except Exception as ex: log('vendas_diarias', 0, False, str(ex)); registrar_local(f'ERRO vendas_diarias {ex}')
    try: gravar_vendas_dre(coleta_vendas_dre(), '2025-01-01', st, mudou)
    except Exception as ex: log('vendas_dre', 0, False, str(ex)); registrar_local(f'ERRO vendas_dre {ex}')
    try:
        nrs = [int(k) for k in st.get('lab_h', {})] or [r['nr'] for r in coleta_lab(180)]
        it = coleta_lab_itens(nrs); ts = agora(); rows = [dict(r, sincronizado_em=ts) for r in it]
        for i in range(0, len(rows), 1000): api('POST', 'pedidos_lab_itens?on_conflict=item', rows[i:i+1000], 'resolution=merge-duplicates')
        if rows: api('DELETE', 'pedidos_lab_itens?sincronizado_em=lt.' + urllib.parse.quote(ts))
        mudou.append(f'pedidos_lab_itens: {len(it)} linhas')
    except Exception as ex: log('pedidos_lab', 0, False, str(ex)); registrar_local(f'ERRO pedidos_lab_itens {ex}')
    rodar_percentual(True, st, mudou)
    try: gravar_fiscal_apuracao(coleta_fiscal_apuracao('2017-01-01', '2024-01-01'), '2017-01-01', mudou)  # histórico (saldo credor de ICMS)
    except Exception as ex: log('fiscal_apuracao', 0, False, str(ex)); registrar_local(f'ERRO fiscal_apuracao {ex}')
    rodar_compras_nac(mudou, st)
    st['diaria'] = datetime.date.today().isoformat(); salvar_estado(st)
    return mudou

# ---------- contas a receber / cobrança (SQL 45) ----------
def _d(v): return str(v)[:10] if v else None
def coleta_receber_titulos():
    out = []
    for r in volpe(ler_sql('receber_titulos.sql')):
        lj = str(r['e'] or '').strip()
        if lj not in EMP_FIS: continue
        out.append({'id': r['id'], 'empresa': EMP_FIS[lj], 'loja': lj, 'cliente': r['cli'], 'doc': cl(r['doc']), 'nrodoc': cl(r['nro']),
                    'referencia': cl(r['ref']), 'emissao': _d(r['emis']), 'venc_original': _d(r['vorig']), 'vencimento': _d(r['venc']),
                    'pagamento': _d(r['pag']), 'valor': round(float(r['valor'] or 0), 2),
                    'valor_pago': round(float(r['vpago']), 2) if r['vpago'] is not None and r['pag'] else None,
                    'conta': cl(r['conta']), 'parcob': cl(r['parcob']), 'nosso_numero': cl(r['nn']), 'linha': cl(r['linha']), 'codbarras': cl(r['cb']),
                    'incluido_em': cl(r['incl']), 'incluido_por': r['owner']})
    return out

def coleta_receber_clientes():
    out = []
    for r in volpe(ler_sql('receber_clientes.sql')):
        out.append({'id': r['id'], 'nome': cl(r['nome']), 'razao': cl(r['razao']), 'cnpj': cl(r['cnpj']), 'ie': cl(r['ie']), 'cidade': cl(r['cidade']),
                    'uf': cl(r['uf']), 'endereco': cl(r['endereco']), 'bairro': cl(r['bairro']), 'cep': cl(r['cep']), 'fone': cl(r['fone']),
                    'fone_cob': cl(r['fone_cob']), 'email': cl(r['email']), 'contato_cob': cl(r['contato_cob']), 'limite': round(float(r['limite'] or 0), 2),
                    'forma_cod': r['forma_cod'], 'forma': cl(r['forma']), 'tabela': (cl(r['tabela_cod']) + ' – ' + cl(r['tabela'])) if cl(r['tabela']) and cl(r['tabela_cod']) else cl(r['tabela']),
                    'bloqueado': bool(r['bloq']), 'motivo_bloqueio': cl(r['motivo']), 'grupo': r.get('grupo'), 'vendedor_ext': cl(r['vend_ext']), 'nao_envia_cobranca': bool(r['nao_envia'])})
    return out

def coleta_receber_vouchers():
    out = []
    for r in volpe(ler_sql('receber_vouchers.sql')):
        lj = str(r['e'] or '').strip()
        if lj not in EMP_FIS: continue
        out.append({'id': r['id'], 'cliente': r['cli'], 'empresa': EMP_FIS[lj], 'loja': lj, 'valor': round(float(r['valor'] or 0), 2), 'data': _d(r['data']),
                    'pedido': r['pedido'], 'obs': cl(r['obs']), 'origem': cl(r['origem']), 'incluido_em': cl(r['incl']), 'incluido_por': r['owner']})
    return out

def coleta_receber_parcob():
    return [{'codigo': cl(r['cod']), 'nome': cl(r['nome']), 'cedente': cl(r['cedente']), 'cnpj': cl(r['cnpj']), 'banco': cl(r['banco']), 'digito_banco': cl(r['dig']),
             'agencia': cl(r['agencia']), 'conta': cl(r['conta']), 'digito_conta': cl(r['digconta']), 'carteira': cl(r['carteira']),
             'juros_dia': float(r['juros'] or 0), 'multa': float(r['multa'] or 0), 'protesto_dias': int(r['protesto'] or 0),
             'local_pagto': cl(r['localpag']), 'instrucao': (str(r['obs'] or '').strip() or None)} for r in volpe(ler_sql('receber_parcob.sql'))]

def _substituir(tab, conflito, rows):
    ts = agora(); rows = [dict(r, sincronizado_em=ts) for r in rows]
    for i in range(0, len(rows), 500): api('POST', f'{tab}?on_conflict={conflito}', rows[i:i+500], 'resolution=merge-duplicates')
    if rows: api('DELETE', f'{tab}?sincronizado_em=lt.' + urllib.parse.quote(ts))   # o que saiu do Volpe (baixa estornada, título excluído)

def rodar_receber(completa, st, mudou, forcar=False):
    """Títulos a receber a cada 30 min (e no botão); clientes e dados do banco na carga completa (2 h)."""
    try:
        if forcar or completa or vez(st, 'receber_ts', A_CADA):
            t = coleta_receber_titulos(); h = hsh(t)
            if forcar or completa or st.get('receber') != h:
                _substituir('receber_titulos', 'id', t); st['receber'] = h; mudou.append(f'receber_titulos: {len(t)} linhas')
            try:
                v = coleta_receber_vouchers(); h = hsh(v)
                if forcar or completa or st.get('receber_vou') != h:
                    ts = agora(); rows = [dict(r, sincronizado_em=ts) for r in v]
                    for i in range(0, len(rows), 500): api('POST', 'receber_vouchers?on_conflict=id', rows[i:i+500], 'resolution=merge-duplicates')
                    api('DELETE', 'receber_vouchers?sincronizado_em=lt.' + urllib.parse.quote(ts))   # voucher usado (baixado) sai da lista
                    st['receber_vou'] = h; mudou.append(f'receber_vouchers: {len(v)} linhas')
            except Exception as ex:   # sem o SQL 47 ainda: não atrapalha os títulos
                registrar_local(f'ERRO receber_vouchers {ex}')
        if forcar or completa:
            c = coleta_receber_clientes(); h = hsh(c)
            if forcar or st.get('receber_cli') != h:
                _substituir('receber_clientes', 'id', c); st['receber_cli'] = h; mudou.append(f'receber_clientes: {len(c)} linhas')
            _substituir('receber_parcob', 'codigo', coleta_receber_parcob())
    except Exception as ex:
        log('receber', 0, False, str(ex)); registrar_local(f'ERRO receber {ex}')
        if forcar: raise

# ---------- conciliação bancária (SQL 56) ----------
CONC_DIAS = 120   # janela de movimentos e saldos diários trazidos do Volpe
def _conc_contas():
    cs = [r['codigo'] for r in json.loads(api('GET', 'conc_contas?select=codigo&ativa=eq.true') or b'[]')]
    cs = [c for c in cs if re.fullmatch(r'[A-Za-z0-9]{1,4}', c or '')]   # vai dentro da consulta: só códigos simples
    return cs, ','.join("'" + c + "'" for c in cs)

def rodar_conciliacao(completa, st, mudou, forcar=False):
    """Lançamentos das contas da conciliação (últimos CONC_DIAS dias + todos os pendentes) e saldo CONCILIADO do Volpe ao fim de cada dia: a cada 30 min e no botão."""
    if not (forcar or completa or vez(st, 'conc_ts', A_CADA)): return
    try:
        cs, lista = _conc_contas()
        if not cs: return
        ini = (datetime.date.today() - datetime.timedelta(days=CONC_DIAS)).isoformat()
        rows = []
        for r in volpe(ler_sql('conc_volpe.sql').replace('{CONTAS}', lista).replace('{INI}', ini)):
            rows.append({'id': r['id'], 'conta': cl(r['conta']), 'empresa': EMP_FIS.get(str(r['e'] or '').strip()), 'data': _d(r['data']),
                         'movto': r['movto'], 'valor': round(float(r['valor'] or 0), 2), 'cliente': r['cli'], 'cliente_nome': cl(r['nome']),
                         'razao': cl(r['razao']), 'cnpj': cl(r['cnpj']), 'documento': cl(r['doc']), 'nrodoc': cl(r['nro']), 'referencia': cl(r['ref']),
                         'tipo': cl(r['tipo']), 'origem': cl(r['origem']), 'incluido_em': cl(r['incl']), 'incluido_por': r['owner'],
                         'dconc': _d(r['dconc']), 'conciliacao': r['fkconc'], 'nropag': cl(r['nropag']),
                         'autorizacao': (cl(r['aut']) or '').lstrip('0') or None, 'pdv_id': r['pdv'],
                         'pdv_valor': round(float(r['pdvval']), 2) if r['pdvval'] is not None else None,
                         'pdv_parcelas': r['pdvparc'], 'pdv_data': _d(r['pdvdata']), 'txid': cl(r['txid'])})
        h = hsh(rows)
        if not (forcar or completa or st.get('conc') != h): return
        ts = agora(); env = [dict(r, sincronizado_em=ts) for r in rows]
        for i in range(0, len(env), 500): api('POST', 'conc_volpe?on_conflict=id', env[i:i+500], 'resolution=merge-duplicates')
        if rows: api('DELETE', 'conc_volpe?sincronizado_em=lt.' + urllib.parse.quote(ts))   # baixa cancelada, data alterada ou conciliado antes da janela
        # saldo CONCILIADO ao fim de cada dia (como o Volpe) = saldo conciliado antes da janela + conciliados no dia (DT_CONCILIACAO)
        saldo = {c: 0.0 for c in cs}
        for r in volpe(ler_sql('conc_saldo_ini.sql').replace('{CONTAS}', lista).replace('{INI}', ini)): saldo[cl(r['conta'])] = float(r['saldo'] or 0)
        mov = {}
        for r in rows:
            if r['dconc'] and r['dconc'] >= ini: mov[(r['conta'], r['dconc'])] = mov.get((r['conta'], r['dconc']), 0.0) + (r['valor'] if r['movto'] == 'C' else -r['valor'])
        d, fim, sal = datetime.date.fromisoformat(ini), datetime.date.today(), []
        while d <= fim:
            for c in cs:
                saldo[c] += mov.get((c, d.isoformat()), 0.0)
                sal.append({'conta': c, 'data': d.isoformat(), 'saldo': round(saldo[c], 2), 'sincronizado_em': ts})
            d += datetime.timedelta(days=1)
        for i in range(0, len(sal), 500): api('POST', 'conc_volpe_saldo?on_conflict=conta,data', sal[i:i+500], 'resolution=merge-duplicates')
        st['conc'] = h; mudou.append(f'conc_volpe: {len(rows)} linhas')
    except Exception as ex:
        if '404' in str(ex) or 'conc_' in str(ex) and 'exist' in str(ex):
            if not st.get('aviso_conc'): registrar_local('conciliação: falta rodar o SQL 56/60 no Supabase'); st['aviso_conc'] = True
        else: log('conciliacao', 0, False, str(ex)); registrar_local(f'ERRO conciliacao {ex}')
        if forcar: raise

# ---------- atividades do financeiro (SQL 50) ----------
def coleta_atividades(ini='2025-01-01'):
    ag = {}
    for r in volpe(ler_sql('atividades_volpe.sql').replace('{INI}', ini)):
        emp = EMP_FIS.get(str(r['loja'] or '').strip(), '')
        k = (r['mes'] + '-01', int(r['usuario']), r['metrica'], emp)
        q, v = ag.get(k, (0, 0.0)); ag[k] = (q + int(r['qtd'] or 0), v + float(r['valor'] or 0))
    return [{'mes': k[0], 'usuario': k[1], 'metrica': k[2], 'empresa': k[3], 'qtd': q, 'valor': round(v, 2)} for k, (q, v) in ag.items()]

def rodar_atividades(completa, st, mudou, forcar=False):
    """Contagem mensal de lançamentos e baixas por usuário do Volpe: na carga completa (2 h) e no botão."""
    if not (forcar or completa): return
    try:
        a = coleta_atividades(); h = hsh(a)
        if forcar or st.get('atividades') != h:
            _substituir('atividades_volpe', 'mes,usuario,metrica,empresa', a); st['atividades'] = h; mudou.append(f'atividades_volpe: {len(a)} linhas')
            u = [{'id': r['id'], 'login': cl(r['login']), 'nome': cl(r['nome'])} for r in volpe(ler_sql('atividades_usuarios.sql'))]
            ts = agora(); api('POST', 'atividades_usuarios?on_conflict=id', [dict(r, sincronizado_em=ts) for r in u], 'resolution=merge-duplicates')
    except Exception as ex:
        if '404' in str(ex) or 'atividades_volpe' in str(ex) and 'exist' in str(ex):
            if not st.get('aviso_ativ'): registrar_local('atividades: falta rodar o SQL 50 no Supabase'); st['aviso_ativ'] = True
        else: log('atividades', 0, False, str(ex)); registrar_local(f'ERRO atividades {ex}')
        if forcar: raise

# ---------- botão "Atualizar agora" das páginas (tabela atualizar_pedidos, SQL 44) ----------
def _ini_mes_anterior():
    d = datetime.date.today().replace(day=1); return (d - datetime.timedelta(days=1)).replace(day=1).isoformat()

def _at_pagos(mudou):
    gravar_pagos(coleta_pagos(recentes=False), True); mudou.append('titulos_pagos (pedido da página)')

def _at_vendas(mudou):
    v = coleta_vendas(60); ts = agora(); rows = [dict(r, sincronizado_em=ts) for r in v]
    for i in range(0, len(rows), 500): api('POST', 'vendas_diarias?on_conflict=data,empresa', rows[i:i+500], 'resolution=merge-duplicates')
    mudou.append(f'vendas_diarias: {len(v)} linhas (pedido da página)')

def _at_dre(mudou):
    ini = _ini_mes_anterior(); gravar_vendas_dre(coleta_vendas_dre(ini, ini), ini, {}, mudou)

def _at_fiscal(mudou):
    ini = _ini_mes_anterior(); gravar_fiscal_apuracao(coleta_fiscal_apuracao(ini, ini), ini, mudou)
    rodar_compras_nac(mudou, {})   # estado vazio: regrava as compras mesmo sem mudança

def _at_titulos(mudou):
    t = coleta_titulos(); n = json.loads(api('POST', 'rpc/substituir_titulos', {'p': t}) or b'0'); mudou.append(f'titulos_pagar: {n} linhas (pedido da página)')
    c = coleta_caixas(); ts = agora()
    api('POST', 'caixas_internos?on_conflict=empresa', [dict(r, sincronizado_em=ts) for r in c], 'resolution=merge-duplicates')
    v = coleta_vendas(1); ts = agora()
    if v: api('POST', 'vendas_diarias?on_conflict=data,empresa', [dict(r, sincronizado_em=ts) for r in v], 'resolution=merge-duplicates')

def _at_lab(mudou):
    st = carregar_estado(); n = gravar_lab(coleta_lab(30), st, False); salvar_estado(st); mudou.append(f'pedidos_lab: {n} alterados (pedido da página)')

def _at_receber(mudou):
    st = carregar_estado(); rodar_receber(False, st, mudou, forcar=True); salvar_estado(st)

def _at_conciliacao(mudou):
    st = carregar_estado(); rodar_conciliacao(False, st, mudou, forcar=True); salvar_estado(st)

def _at_atividades(mudou):
    st = carregar_estado(); rodar_atividades(False, st, mudou, forcar=True); salvar_estado(st)

ATUALIZAR = {'conciliacao': _at_conciliacao, 'atividades': _at_atividades, 'receber': _at_receber, 'titulos': _at_titulos, 'lab': _at_lab, 'pagos': _at_pagos, 'vendas': _at_vendas, 'dre': _at_dre, 'fiscal_apuracao': _at_fiscal}

_aviso_pedidos = False

def processar_pedidos():
    """Roda os pedidos do botão "Atualizar agora" (um por alvo, mesmo que várias pessoas tenham clicado)."""
    try:
        velho = urllib.parse.quote((datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(minutes=10)).isoformat())
        ped = json.loads(api('GET', f'atualizar_pedidos?select=id,alvo&or=(status.eq.pendente,and(status.eq.rodando,iniciado_em.lt.{velho}))&order=id') or b'[]')
    except Exception as ex:   # ex.: SQL 44 ainda não rodado — avisa uma vez só
        global _aviso_pedidos
        if not _aviso_pedidos: registrar_local(f'ERRO atualizar_pedidos {ex}'); _aviso_pedidos = True
        return
    por_alvo = {}
    for p in ped: por_alvo.setdefault(p['alvo'], []).append(p['id'])
    for alvo, ids in por_alvo.items():
        filtro = 'atualizar_pedidos?id=in.(' + ','.join(map(str, ids)) + ')'
        api('PATCH', filtro, {'status': 'rodando', 'iniciado_em': agora()})
        mudou = []
        try:
            if alvo not in ATUALIZAR: raise ValueError('alvo desconhecido')
            ATUALIZAR[alvo](mudou)
            api('PATCH', filtro, {'status': 'feito', 'terminado_em': agora(), 'mensagem': '; '.join(mudou)[:500]})
            registrar_local(f'atualizar agora: {alvo} ok')
        except Exception as ex:
            api('PATCH', filtro, {'status': 'erro', 'terminado_em': agora(), 'mensagem': str(ex)[:500]})
            registrar_local(f'ERRO atualizar agora {alvo} {ex}')

def uma_vez(completa=True):
    rodar_boletos()
    st = carregar_estado()
    try:
        for m in (rodar(completa, st) + (rodar_diaria(st) if '--tudo' in sys.argv else [])) or ['nada mudou']: print(m); registrar_local(m)
    except Exception as ex:
        print('ERRO', ex); registrar_local(f'ERRO {ex}'); log('sincronizacao', 0, False, str(ex))

BOLETOS_A_CADA = 600      # segundos entre leituras do e-mail de boletos (todos os dias, qualquer hora)
_ult_bol = [0.0]
def rodar_boletos():
    if not boletos or time.time() - _ult_bol[0] < BOLETOS_A_CADA: return
    _ult_bol[0] = time.time()
    try:
        m = boletos.rodar(E, registrar_local)
        if m: registrar_local(m); log('boletos', 0, True, m)
    except Exception as ex:
        registrar_local(f'ERRO boletos {ex}')

def continuo():
    registrar_local('modo contínuo iniciado')
    ultima_completa, erros = 0.0, 0
    while True:
        rodar_boletos()
        processar_pedidos()
        if cobranca_email: cobranca_email.rodar(api, registrar_local, E)
        n = datetime.datetime.now()
        if n.weekday() in DIAS and NOITE[0] <= n.hour < NOITE[1]:  # carga diária pesada, uma vez por dia
            st = carregar_estado()
            if st.get('diaria') != n.date().isoformat():
                try:
                    for m in rodar_diaria(st): registrar_local(m)
                except Exception as ex: registrar_local(f'ERRO carga diária {ex}')
        if n.weekday() in DIAS and HORARIO[0] <= n.hour < HORARIO[1]:
            completa = time.time() - ultima_completa >= COMPLETA_A_CADA
            st = carregar_estado()
            try:
                mudou = rodar(completa, st)
                if completa: ultima_completa = time.time()
                for m in mudou: registrar_local(m)
                erros = 0
            except Exception as ex:
                erros += 1
                registrar_local(f'ERRO {ex}')
                if erros in (1, 10, 100): log('sincronizacao', 0, False, str(ex))  # não lota o histórico
            time.sleep(INTERVALO if erros < 3 else 120)
        else:
            time.sleep(60)

if __name__ == '__main__':
    if '--continuo' in sys.argv: continuo()
    else: uma_vez(completa=True)
