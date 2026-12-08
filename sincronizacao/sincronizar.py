"""Goldmix Financeiro - copia dados do Volpe (SQL Server, só leitura) para o Supabase.
Uso: python sincronizar.py   (lê as credenciais do arquivo .env desta pasta)"""
import os, json, datetime, urllib.request, urllib.error, pymssql
from dotenv import dotenv_values
PASTA = os.path.dirname(os.path.abspath(__file__))
E = dotenv_values(os.path.join(PASTA, '.env'))
URL, KEY = E['SUPABASE_URL'].strip(), E['SUPABASE_SERVICE_KEY'].strip()
EMP = {'1': 'FOR', '3': 'BEL', '5': 'NAT', '7': 'LAB'}
CAIXA = {'CXIF': 'FOR', 'CXIB': 'BEL', 'CXIN': 'NAT'}

def volpe(sql):
    c = pymssql.connect(server=E['DB_HOST'], port=int(E['DB_PORT']), user=E['DB_USER'], password=E['DB_PASS'],
                        database='VolpeLabGoldMix', login_timeout=20, timeout=300)
    cur = c.cursor(as_dict=True); cur.execute(sql); r = cur.fetchall(); c.close(); return r

def api(method, path, body=None, prefer=None):
    h = {'apikey': KEY, 'Authorization': 'Bearer ' + KEY, 'Content-Type': 'application/json'}
    if prefer: h['Prefer'] = prefer
    req = urllib.request.Request(URL + '/rest/v1/' + path, method=method, headers=h,
                                 data=json.dumps(body, default=str).encode() if body is not None else None)
    try:
        with urllib.request.urlopen(req, timeout=120) as r: return r.status
    except urllib.error.HTTPError as ex:
        raise RuntimeError(f'{method} {path}: {ex.code} {ex.read().decode()[:400]}')

def log(tabela, linhas, ok, msg=''):
    try: api('POST', 'sincronizacoes', [{'tabela': tabela, 'linhas': linhas, 'ok': ok, 'mensagem': msg[:500]}])
    except Exception as ex: print('log falhou', ex)

def cl(s): return ' '.join(str(s or '').split()) or None

def titulos():
    sql = open(os.path.join(PASTA, 'consultas', 'pagamentos_em_aberto.sql'), encoding='utf-8').read()
    rows = [{'volpe_id': r['id'], 'vencimento': r['venc'], 'empresa': EMP[str(r['emp']).strip()],
             'seg_pai': cl(r['seg_pai']), 'segmento': cl(r['seg']), 'tipo_doc': cl(r['doc']),
             'fornecedor': cl(r['fornecedor']), 'referencia': cl(r['ref']), 'centro_custo': cl(r['cc']),
             'valor': round(float(r['valor']), 2), 'moeda': cl(r['moeda']), 'valor_moeda': round(float(r['valor_moeda'] or 0), 2),
             'observacao': cl(r['obs'])}
            for r in volpe(sql) if str(r['emp']).strip() in EMP]
    api('DELETE', 'titulos_pagar?id=gt.0')
    for i in range(0, len(rows), 500): api('POST', 'titulos_pagar', rows[i:i+500])
    log('titulos_pagar', len(rows), True); return len(rows)

def caixas():
    sql = open(os.path.join(PASTA, 'consultas', 'saldo_caixas_internos.sql'), encoding='utf-8').read()
    agora = datetime.datetime.now(datetime.timezone.utc).isoformat()
    rows = [{'empresa': CAIXA[r['conta']], 'conta': r['conta'], 'saldo': float(r['saldo']),
             'ultimo_movimento': r['ult_mov'], 'sincronizado_em': agora} for r in volpe(sql) if r['conta'] in CAIXA]
    rows.append({'empresa': 'LAB', 'conta': None, 'saldo': 0, 'ultimo_movimento': None, 'sincronizado_em': agora})
    api('POST', 'caixas_internos?on_conflict=empresa', rows, 'resolution=merge-duplicates')
    log('caixas_internos', len(rows), True); return len(rows)

def vendas():
    sql = open(os.path.join(PASTA, 'consultas', 'vendas_diarias.sql'), encoding='utf-8').read()
    agora = datetime.datetime.now(datetime.timezone.utc).isoformat()
    rows = [{'data': r['d'], 'empresa': EMP[str(r['e']).strip()], 'valor': round(float(r['v'] or 0), 2), 'sincronizado_em': agora}
            for r in volpe(sql) if str(r['e']).strip() in EMP]
    for i in range(0, len(rows), 500): api('POST', 'vendas_diarias?on_conflict=data,empresa', rows[i:i+500], 'resolution=merge-duplicates')
    log('vendas_diarias', len(rows), True); return len(rows)

def registrar_local(txt):
    # guarda um histórico simples em sincronizacao.log (mantém as últimas ~2000 linhas)
    arq = os.path.join(PASTA, 'sincronizacao.log')
    linhas = open(arq, encoding='utf-8').read().splitlines()[-2000:] if os.path.exists(arq) else []
    linhas.append(datetime.datetime.now().strftime('%d/%m/%Y %H:%M:%S') + '  ' + txt)
    open(arq, 'w', encoding='utf-8').write('\n'.join(linhas) + '\n')

if __name__ == '__main__':
    for nome, f in [('titulos_pagar', titulos), ('caixas_internos', caixas), ('vendas_diarias', vendas)]:
        try: r = f(); print(nome, r, 'linhas'); registrar_local(f'{nome}: {r} linhas')
        except Exception as ex:
            print(nome, 'ERRO', ex); registrar_local(f'{nome}: ERRO {ex}')
            try: log(nome, 0, False, str(ex))
            except Exception: pass
