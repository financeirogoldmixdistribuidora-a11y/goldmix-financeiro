"""Goldmix Financeiro - copia dados do Volpe (SQL Server, só leitura) para o Supabase.

Uso:
  python sincronizar.py              -> uma sincronização completa (títulos, caixas, vendas de 60 dias, laboratório)
  python sincronizar.py --tudo       -> idem + a carga diária pesada (histórico de vendas desde 2025, DRE, itens do laboratório)
  python sincronizar.py --continuo   -> fica rodando (seg a sáb, 7h-19h) e só grava o que mudou. Frequências pensadas para NÃO pesar
                                        no Volpe (dez/2026: o TI apontou lentidão no ERP):
                                          · títulos em aberto: a cada 1 min · baixas dos últimos 3 dias: 3 min · caixas internos e vendas de hoje: 5 min
                                          · laboratório (30 dias) e fila fiscal: 3 min · itens dos pedidos novos: 10 min
                                          · a cada 2 h: títulos pagos completos, vendas dos últimos 60 dias, laboratório 180 dias
                                          · uma vez por dia, a partir das 18h: histórico de vendas desde 2025, DRE completa, itens do laboratório,
                                            percentual dos clientes (as consultas mais pesadas, fora do horário de uso do ERP)
Lê as credenciais do arquivo .env desta pasta."""
import os, sys, json, time, hashlib, datetime, urllib.request, urllib.error, urllib.parse, pymssql
try: import boletos   # leitura dos boletos do e-mail (opcional: só roda com GMAIL_* no .env)
except Exception: boletos = None
from dotenv import dotenv_values

PASTA = os.path.dirname(os.path.abspath(__file__))
E = dotenv_values(os.path.join(PASTA, '.env'))
URL, KEY = E['SUPABASE_URL'].strip(), E['SUPABASE_SERVICE_KEY'].strip()
EMP = {'1': 'FOR', '3': 'BEL', '5': 'NAT', '7': 'LAB'}
CAIXA = {'CXIF': 'FOR', 'CXIB': 'BEL', 'CXIN': 'NAT'}
INTERVALO = 60            # segundos entre verificações
COMPLETA_A_CADA = 7200    # segundos entre recargas "completas" (2 h)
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
    """Pedidos do laboratório: a cada 3 min os últimos 30 dias; a cada 2 h, 180 dias. Itens: dos pedidos novos a cada 10 min
    (só os pedidos dos últimos 3 dias) e de todos, uma vez por dia à noite (rodar_diaria)."""
    if not completa and not vez(st, 'lab_ts', 180): return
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

def rodar(completa, st):
    mudou = []
    rodar_fiscal(completa, st, mudou)
    t = coleta_titulos(); h = hsh(t)
    if completa or st.get('titulos') != h:
        n = json.loads(api('POST', 'rpc/substituir_titulos', {'p': t}) or b'0')
        st['titulos'] = h; mudou.append(f'titulos_pagar: {n} linhas')
        log('titulos_pagar', len(t), True)
    c = coleta_caixas() if completa or vez(st, 'caixas_ts', 300) else None; h = hsh(c) if c else st.get('caixas')
    if c and (completa or st.get('caixas') != h):
        ts = agora()
        api('POST', 'caixas_internos?on_conflict=empresa', [dict(r, sincronizado_em=ts) for r in c], 'resolution=merge-duplicates')
        st['caixas'] = h; mudou.append(f'caixas_internos: {len(c)} linhas')
        log('caixas_internos', len(c), True)
    v = coleta_vendas(60 if completa else 1) if completa or vez(st, 'vendas_ts', 300) else None  # histórico desde 2025: só à noite (rodar_diaria)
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
    pg = coleta_pagos(recentes=not completa) if completa or vez(st, 'pagos_ts', 180) else None; h = hsh(pg) if pg is not None else None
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
    st['diaria'] = datetime.date.today().isoformat(); salvar_estado(st)
    return mudou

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
