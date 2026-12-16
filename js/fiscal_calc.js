/* Cálculos da apuração fiscal — as mesmas medidas da página FISCAL do BI Alfa ("Medidas Fiscal"), mês a mês.
   Sem dependências (testado fora do navegador).
   • Total Faturado = NF + cupom (CFOP de venda) · % Faturamento = faturado ÷ vendas
   • Crédito ICMS = importação (notas de entrada do Volpe) + compras nacionais (planilha de XML)
   • Saldo credor = sobra de crédito que passa para o mês seguinte (nunca negativo)
   • ICMS a pagar = máx(débito − crédito − saldo credor do mês anterior; 0)
   • Base PIS/COFINS = máx(vendas + ajuste − débito ICMS; 0) · PIS/COFINS = base × alíquota vigente no fim do mês */

export const mesesEntre = (a, b) => { // "2026-01" .. "2026-12"
  const out = []; let [y, m] = a.split("-").map(Number); const [yb, mb] = b.split("-").map(Number);
  while (y < yb || (y === yb && m <= mb)) { out.push(`${y}-${String(m).padStart(2, "0")}`); if (++m > 12) { m = 1; y++; } }
  return out;
};
const fimMes = (m) => { const [y, mo] = m.split("-").map(Number); return `${m}-${String(new Date(y, mo, 0).getDate()).padStart(2, "0")}`; };

// parâmetro vigente na data (o de início mais recente)
export function parametro(params, item, data) {
  let best = null;
  for (const p of params) if (p.item === item && p.inicio <= data && (!p.fim || p.fim >= data) && (!best || p.inicio > best.inicio)) best = p;
  return best ? +best.valor : 0;
}

/* rows: fiscal_apuracao · compras: fiscal_compras_nf · lojas: Set de códigos · comTransf: soma a transferência entre unidades nas vendas
   ate: último mês ("AAAA-MM") */
export function apurar(rows, compras, params, lojas, comTransf, ate) {
  const A = {};
  const z = () => ({ vendas: 0, transf: 0, nf: 0, cup: 0, qnf: 0, qcup: 0, deb: 0, cimp: 0, cnac: 0, nfSem: 0, notas: 0 });
  let ini = null;
  for (const r of rows) {
    if (!lojas.has(r.loja)) continue;
    const m = r.mes.slice(0, 7), a = (A[m] = A[m] || z());
    a.vendas += +r.vendas || 0; a.transf += +r.vendas_transf || 0; a.nf += +r.fat_nf || 0; a.cup += +r.fat_cupom || 0;
    a.qnf += +r.qt_nf || 0; a.qcup += +r.qt_cupom || 0; a.deb += +r.debito_icms || 0; a.cimp += +r.credito_importacao || 0;
    if (!ini || m < ini) ini = m;
  }
  for (const c of compras) {
    if (!c.emissao || !lojas.has(c.loja)) continue; // sem data ou sem destinatário conhecido: o Alfa também deixava de fora
    const m = c.emissao.slice(0, 7), a = (A[m] = A[m] || z());
    a.cnac += +c.credito_icms || 0; a.notas++; if (c.itens_sem_icms > 0) a.nfSem++;
    if (!ini || m < ini) ini = m;
  }
  const out = {};
  if (!ini) return out;
  let saldo = 0;
  for (const m of mesesEntre(ini, ate)) {
    const a = A[m] || z(), ref = fimMes(m);
    const cred = a.cimp + a.cnac, saldoAnt = saldo;
    saldo = Math.max(saldoAnt + cred - a.deb, 0);
    const icms = Math.max(a.deb - cred - saldoAnt, 0);
    const vend = a.vendas + (comTransf ? a.transf : 0), fat = a.nf + a.cup;
    const aPis = parametro(params, "PIS", ref), aCof = parametro(params, "COFINS", ref), aj = parametro(params, "AJUSTE_BASE", ref);
    const base = Math.max(vend + aj - a.deb, 0), pis = base * aPis / 100, cofins = base * aCof / 100;
    out[m] = { ...a, vend, fat, cred, saldoAnt, saldo, icms, base, aPis, aCof, aj, pis, cofins, imp: icms + pis + cofins };
  }
  return out;
}

// soma de vários meses (cards de "ano inteiro"): saldo anterior = o do 1º mês, saldo = o do último
export function somar(lista) {
  if (!lista.length) return null;
  const s = { ...lista[0] };
  for (const k of ["vendas", "transf", "nf", "cup", "qnf", "qcup", "deb", "cimp", "cnac", "nfSem", "notas", "vend", "fat", "cred", "icms", "base", "pis", "cofins", "imp"])
    s[k] = lista.reduce((a, x) => a + (x[k] || 0), 0);
  s.saldo = lista[lista.length - 1].saldo; s.aPis = lista[lista.length - 1].aPis; s.aCof = lista[lista.length - 1].aCof;
  return s;
}
