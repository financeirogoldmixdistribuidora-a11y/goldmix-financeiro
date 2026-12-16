import { sb, empresasVisiveis } from "./app.js?v=20261216135223";
import { cmtChave, carregarAbertos } from "./comentarios.js?v=20261216135223";
import { $, esc, fmt, ymd, dmy, short, ehIntercompany } from "./util.js?v=20261216135223";

/* DRE gerencial — mesma estrutura da DRE do BI "2.0 Relatório Financeiro" (tabela Metricas), agora direto do Volpe.
   Regime de caixa: despesas pela DATA DE PAGAMENTO (valor pago rateado por segmento); receita = vendas (VW_CMV sem
   transferência entre unidades). Sem intercompany (QUIT DIV / DIV ENTRE UND). */

const MES3 = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const pct = (v) => (isFinite(v) ? (v * 100).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + "%" : "");
const n0 = (v) => (Math.abs(v) < 0.5 ? "–" : (v < 0 ? "−" : "") + Math.round(Math.abs(v)).toLocaleString("pt-BR"));

// [código, nome] — grupos e itens da DRE (iguais ao BI)
const G = (cod, nome, itens) => ({ cod, nome, itens: itens.map(([c, n]) => ({ cod: c, nome: n })) });
const IMPOSTOS = G("213", "Impostos", [["213001", "Impostos estaduais"], ["213002", "Impostos federais"], ["213003", "Impostos municipais"]]);
const CMV = G("223", "CMV (custo das vendas)", []);
const DESPESAS = [
  G("208", "Despesas ADM", [["208001", "Kit uniforme"], ["208002", "Manutenções"], ["208003", "Predial"], ["208004", "Seguros"], ["208005", "Serviços tomados"], ["208006", "Uso e consumo"]]),
  G("209", "Despesas com logística", [["209001", "Combustível"], ["209002", "Estacionamento"], ["209003", "Frete reposição"], ["209004", "Manutenção de veículo"], ["209005", "Viagens ADM"]]),
  G("210", "Despesa com pessoal", [["210001", "Benefícios"], ["210002", "Encargos rescisórios"], ["210003", "Salários"]]),
  G("211", "Despesas com vendas", [["211001", "Brindes"], ["211002", "Frete clientes"], ["211003", "Marketing"], ["211004", "Viagens comerciais"], ["211005", "Despesa direta de venda"]]),
  G("212", "Despesas financeiras", [["212001", "Empréstimo contratado"], ["212002", "Juros"], ["212003", "Parcelamento de impostos"], ["212004", "Tarifas"], ["212006", "Tarifas FINIMP / câmbio"]]),
  G("214", "Investimento financeiro", [["214001", "CDB"], ["214002", "Consórcio"], ["214003", "Título de capitalização"]]),
  G("215", "Melhorias", [["215001", "Melhorias"]]),
  G("218", "Retirada diretoria", [["218001", "Pró-labore"], ["218002", "DL"], ["218003", "Aquisição de cotas"], ["218004", "ADL"]]),
  G("219", "Imobilizado", [["219001", "Edificações"], ["219002", "Máquinas e equipamentos"], ["219003", "Móveis e utensílios"], ["219004", "Veículo"]]),
  G("220", "Intangível", [["220001", "Software"]]),
];
const IRCS = G("221", "IR e contribuição sobre o lucro", [["221001", "Contribuição sobre o lucro"], ["221002", "Imposto de renda PJ"]]);
const TODOS = [IMPOSTOS, CMV, ...DESPESAS, IRCS];
// Regras da DRE do BI (medida "Total Conta"): estes segmentos não entram na DRE (principal de empréstimo, investimentos,
// melhorias, compras de mercadoria/insumos – o CMV vem do custo das vendas –, DL/ADL e imobilizado)
const EXCLUIDOS = new Set(["212001", "212005", "214001", "214002", "214003", "215001", "216001", "216002", "216003", "216004", "216005", "216006", "218002", "218004", "219001", "219002", "219003", "219004"]);
const EXCL_PAIS = new Set(["101", "102", "214", "215", "216", "219"]); // receitas lançadas no contas a pagar e grupos excluídos
// código do segmento pai pelo nome, quando a sincronização ainda não trouxe o código
const PAI_NOME = { "DESPESAS ADM": "208", "DESPESAS COM LOGISTICA": "209", "DESPESA COM PESSOAL": "210", "DESPESAS COM VENDAS": "211", "DESPESAS FINANCEIRAS": "212", "INVEST FINANCEIRO": "214", "INVESTIMENTO FINANCEIRO": "214", "MELHORIAS": "215", "PRODUTOS REVENDA": "216", "PROVISAO ESPECIAL": "217", "RET DIRETORIA": "218", "RETIRADA DIRETORIA": "218", "IMOBILIZADO": "219", "INTANGIVEL": "220", "DESPESAS TRIBUTARIAS": "213", "IMPOSTO SOBRE LUCRO": "221" };
const semAc = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
const ITEM_NOME = {}; // nome do segmento (como no Volpe) -> código
for (const g of TODOS) for (const i of g.itens) ITEM_NOME[semAc(i.nome)] = i.cod;
Object.assign(ITEM_NOME, { "MANUTENCOES": "208002", "SERV TOMADOS": "208005", "USO CONSUMO": "208006", "MANUT VEICULO": "209004", "DESP DIRETA VENDA": "211005", "EMPRESTIMO CONTRATADO": "212001", "PARC IMPOSTOS": "212003", "TARIFAS": "212004", "FINIMP/CAMBIO": "212005", "TARIFAS FINIMP/CAMBIO": "212006", "TITULO CAPITALIZACAO": "214003", "MAO DE OBRA IND": "216004", "DESP ASSES IMPORT": "216001", "PRO LABORE": "218001", "AQ COTAS": "218003", "MAQ E EQUIPAM": "219002", "MOVEIS E UTENSILIOS": "219003", "CONTRIB SOB LUCRO": "221001", "IMP RENDA PJ": "221002" });
const GRUPO_DO_ITEM = {}; for (const g of TODOS) for (const i of g.itens) GRUPO_DO_ITEM[i.cod] = g.cod;

// em qual grupo / item da DRE o título entra
function classificar(t) {
  let cod = /^\d{6}$/.test(t.sc) ? t.sc : "";
  const pai = cod ? cod.slice(0, 3) : PAI_NOME[semAc(t.s)] || "";
  if (!cod || !GRUPO_DO_ITEM[cod]) { const c2 = ITEM_NOME[semAc(t.sg)]; if (c2 && (!pai || c2.startsWith(pai))) cod = c2; }
  if (cod === "217001" || pai === "217") return { g: "217", i: "217001" };
  if (cod && GRUPO_DO_ITEM[cod]) return { g: GRUPO_DO_ITEM[cod], i: cod };
  const g = pai === "216" ? "216" : TODOS.some((x) => x.cod === pai) ? pai : "999";
  return { g, i: g + ":" + (semAc(t.sg) || "OUTROS") }; // segmento que não está na estrutura: aparece pelo nome dentro do grupo
}

// Regras da DRE para um título (pago ou em aberto): devolve {g, i} do grupo/item, ou null se o título não entra na DRE
// (compras de mercadoria/insumos, principal de empréstimo, investimentos, imobilizado, DL/ADL, receitas no contas a pagar…)
export function regraDre(r) {
  const t = { s: r.seg_pai || "", sg: r.segmento || "", sc: String(r.seg_cod || "").trim() };
  const c = classificar(t);
  const paiT = /^\d{6}$/.test(t.sc) ? t.sc.slice(0, 3) : PAI_NOME[semAc(t.s)] || (/^RECEITA|ESTORNO/.test(semAc(t.sg)) ? "101" : "");
  if (EXCLUIDOS.has(c.i) || EXCLUIDOS.has(t.sc) || EXCLUIDOS.has(ITEM_NOME[semAc(t.sg)]) || EXCL_PAIS.has(paiT) || ["216", "223"].includes(c.g)) return null;
  const em = r.emissao || r.vencimento || r.pagamento;
  if (semAc(r.fornecedor).includes("ANDERSON MELO") && em >= "2025-10-01") return null; // regra do BI
  if (c.i === "217001" || c.g === "217") return em < "2026-10-01" ? { g: "218", i: "218001" } : null; // provisão especial
  return c;
}
// o que é cada pagamento que fica fora da DRE (para a ponte caixa × DRE do Fechamento)
export function foraDaDre(r) {
  const cod = String(r.seg_cod || "").trim(), pai = /^\d{6}$/.test(cod) ? cod.slice(0, 3) : PAI_NOME[semAc(r.seg_pai)] || "";
  if (pai === "216") return "Compras de mercadoria e insumos";
  if (cod === "212001") return "Principal de empréstimos";
  if (cod === "212005" || semAc(r.segmento) === "FINIMP/CAMBIO") return "FINIMP / câmbio";
  if (["214", "215", "219"].includes(pai)) return "Investimentos, melhorias e imobilizado";
  if (["218002", "218004"].includes(cod) || pai === "217") return "Retiradas (DL/ADL) e provisão especial";
  if (["101", "102"].includes(pai)) return "Estornos e receitas no contas a pagar";
  return "Outros fora da DRE";
}

// unidade da despesa = CENTRO DE CUSTO do rateio (como no BI: LAB e L-* = LAB); sem centro de custo, a empresa que lançou
export function unidadeCC(cc, emp) {
  const c = String(cc || "").trim().toUpperCase();
  if (c === "LAB" || c.startsWith("L-")) return "LAB";
  if (["FOR", "BEL", "NAT"].includes(c)) return c;
  return emp;
}

export async function telaDre(main) {
  const EMPV = empresasVisiveis("dre");
  const hoje = ymd(new Date()), anoAtual = +hoje.slice(0, 4), mesAtual = hoje.slice(0, 7);
  let ano = anoAtual, sel = new Set(EMPV.map((e) => e[0])), modo = "v", abertos = new Set(), DADOS = null, DANT = null, perMeta = "ano", carregado = {};

  main.innerHTML = `
<header class="band hero" style="padding-bottom:18px"><div class="wrap">
  <div class="top"><div><h1>DRE</h1><div class="mute" id="rSub">Demonstração do resultado · competência (mês de emissão)</div></div>
    <div class="filters noprint">
      <label class="mute">Ano<br><select id="rAno">${[anoAtual, anoAtual - 1].map((a) => `<option value="${a}">${a}</option>`).join("")}</select></label>
      <div><div class="mute">Unidades</div><div class="unids" id="rEmp" role="group" aria-label="Unidades">${EMPV.map((e) => `<label class="chip chk3"><input type="checkbox" value="${e[0]}" checked> ${esc(short(e[0]))}</label>`).join("")}</div></div>
      <div><div class="mute">Mostrar</div><div class="seg3" role="group" aria-label="O que mostrar" id="rModo"><button data-m="v" aria-pressed="true">Valores</button><button data-m="av" aria-pressed="false">% da receita</button><button data-m="ah" aria-pressed="false">Var. mês anterior</button><button data-m="aa" aria-pressed="false">Var. ano anterior</button></div></div>
      <div><div class="mute">&nbsp;</div><button id="rAbrir" type="button">Abrir todos os grupos</button></div>
      <div><div class="mute">&nbsp;</div><button id="rPrint" type="button">Imprimir / PDF</button></div>
    </div></div>
  <div class="kpis">
    <div class="card kpi"><div class="mute">Receita com vendas</div><div class="num" id="kRec">–</div><div class="mute" id="kRecS"></div></div>
    <div class="card kpi"><div class="mute">Lucro bruto</div><div class="num" id="kLb">–</div><div class="mute" id="kLbS"></div></div>
    <div class="card kpi"><div class="mute">Resultado operacional</div><div class="num" id="kOp">–</div><div class="mute" id="kOpS"></div></div>
    <div class="card kpi"><div class="mute">Resultado líquido</div><div class="num" id="kLiq">–</div><div class="mute" id="kLiqS"></div></div>
  </div>
  <div class="mute" id="rBase" style="margin-top:10px">Carregando…</div>
</div></header>
<section class="band" style="padding-bottom:0"><div class="wrap card">
  <div class="ahead"><h2>Metas sobre as vendas</h2><label class="mute">Período <select id="rPer"></select></label></div>
  <div class="mute" style="font-size:13px">Parâmetros definidos pela Diretoria (% sobre a receita bruta). <span class="tag ok">meta atingida</span><span class="tag mp">muito próximo da meta</span><span class="tag warn">faixa de atenção</span><span class="tag hot">fora do limite</span></div>
  <div class="scroll" style="margin-top:8px"><table id="rMetas" class="nosort"></table></div>
</div></section>
<section class="band"><div class="wrap card">
  <div class="mute noprint" style="margin-bottom:8px">Clique num grupo para abrir os segmentos e num segmento (🔍) para ver fornecedores e títulos. <b>Clique num valor para comentar</b> — células com comentário ficam marcadas (laranja = em aberto). Valores em R$; despesas com sinal negativo.</div>
  <div class="scroll"><table id="rTab" class="dre nosort"></table></div>
</div></section>`;

  async function pagina(tab, cols, filtro) {
    const out = [];
    for (let i = 0; ; i += 1000) {
      let q = sb.from(tab).select(cols); if (filtro) q = filtro(q);
      const { data, error } = await q.range(i, i + 999); if (error) throw error;
      out.push(...data); if (data.length < 1000) break;
    }
    return out;
  }
  async function carregar(a) {
    if (carregado[a]) return carregado[a];
    const ini = `${a - 1}-12-01`, fim = `${a}-12-31`; // dezembro anterior para a variação de janeiro
    const COLS = "volpe_id,vencimento,emissao,empresa,centro_custo,seg_pai,segmento,seg_cod,referencia,fornecedor,documento,valor";
    // competência = mês de EMISSÃO do título (pago ou em aberto). Até a sincronização trazer a emissão, usa o pagamento.
    const { count: comEmissao } = await sb.from("titulos_pagos").select("rateio_id", { count: "exact", head: true }).not("emissao", "is", null);
    const competencia = (comEmissao || 0) > 0;
    const [p, ab, vd] = await Promise.all([
      competencia
        ? pagina("titulos_pagos", "rateio_id,pagamento," + COLS, (q) => q.gte("emissao", ini).lte("emissao", fim).order("rateio_id"))
        : pagina("titulos_pagos", "rateio_id,pagamento,valor_pago," + COLS, (q) => q.gte("pagamento", ini).lte("pagamento", fim).order("rateio_id")),
      competencia ? pagina("titulos_pagar", "id," + COLS, (q) => q.gte("emissao", ini).lte("emissao", fim).order("id")) : Promise.resolve([]),
      pagina("vendas_dre", "data,empresa,garantia,valor,cmv,cmv_estimado", (q) => q.gte("data", ini).lte("data", fim).order("data")),
    ]);
    let V, temCmv = vd.length > 0;
    if (temCmv) V = vd.map((r) => ({ m: r.data.slice(0, 7), e: r.empresa, g: r.garantia, x: +r.valor, c: +r.cmv, est: r.cmv_estimado }));
    else V = (await pagina("vendas_diarias", "data,empresa,valor", (q) => q.gte("data", ini).lte("data", fim).order("data"))).map((r) => ({ m: r.data.slice(0, 7), e: r.empresa, g: false, x: +r.valor, c: 0 }));
    const T = [];
    let fora = 0;
    for (const r of [...p.map((x) => ({ ...x, pago: true })), ...ab]) {
      if (ehIntercompany(r.referencia)) continue;
      const ref = competencia ? r.emissao : r.pagamento;
      const t = { m: ref.slice(0, 7), e: unidadeCC(r.centro_custo, r.empresa), s: r.seg_pai || "", sg: r.segmento || "", sc: String(r.seg_cod || "").trim(), x: +((competencia ? r.valor : r.valor_pago) || 0), aberto: !r.pago };
      const c = regraDre(r); if (!c) { fora += t.x; continue; }
      Object.assign(t, c); t.nomeSeg = r.segmento || "Sem segmento";
      Object.assign(t, { id: r.volpe_id, f: r.fornecedor || "(sem fornecedor)", r: r.referencia || "", d: r.documento || "", em: r.emissao || ref, pg: r.pagamento || null, vc: r.vencimento, cc: r.centro_custo || "" });
      T.push(t);
    }
    const emAberto = T.filter((t) => t.aberto).reduce((s, t) => s + t.x, 0);
    return (carregado[a] = { T, V, competencia, temCmv, emAberto, cmvEst: V.some((r) => r.est && r.c) });
  }

  // monta a matriz: linha -> mês -> valor
  function matriz(D, E, meses) {
    const M = {}; const add = (k, m, x) => { (M[k] = M[k] || {})[m] = (M[k][m] || 0) + x; };
    const extras = {}; // itens fora da estrutura, por grupo
    for (const r of D.V) if (E.includes(r.e)) { if (r.g) add("GAR", r.m, r.c); else { add("REC", r.m, r.x); add("CMVV", r.m, r.c); } }
    for (const t of D.T) {
      if (!E.includes(t.e)) continue;
      add("G" + t.g, t.m, t.x); add("I" + t.i, t.m, t.x);
      if (t.i.includes(":")) (extras[t.g] = extras[t.g] || {})[t.i] = t.nomeSeg;
    }
    const v = (k, m) => M[k]?.[m] || 0;
    const L = {}; const set = (k, f) => { L[k] = {}; for (const m of meses) L[k][m] = f(m); };
    set("REC", (m) => v("REC", m));
    set("GAR", (m) => -v("GAR", m)); // prejuízo de garantia = custo das peças de garantia
    set("IMP", (m) => -v("G213", m));
    set("RL", (m) => L.REC[m] + L.GAR[m] + L.IMP[m]);
    set("CMV", (m) => -v("CMVV", m));
    set("LB", (m) => L.RL[m] + L.CMV[m]);
    const gruposDesp = [...DESPESAS.map((g) => g.cod), "999"];
    set("DESP", (m) => -gruposDesp.reduce((a, g) => a + v("G" + g, m), 0));
    set("OP", (m) => L.LB[m] + L.DESP[m]);
    set("IR", (m) => -v("G221", m));
    set("LIQ", (m) => L.OP[m] + L.IR[m]);
    return { M, L, v, extras };
  }

  function render() {
    const D = DADOS, E = EMPV.map((e) => e[0]).filter((k) => sel.has(k));
    const meses = []; for (let i = 1; i <= 12; i++) { const m = `${ano}-${String(i).padStart(2, "0")}`; if (m <= mesAtual) meses.push(m); }
    const todos = [`${ano - 1}-12`, ...meses];
    // dados do ano anterior (para "Var. ano anterior"): junta os dois anos numa matriz só
    const mesesAnt = meses.map((m) => `${ano - 1}${m.slice(4)}`);
    const temAnt = !!DANT;
    const Dj = temAnt ? { T: [...DANT.T, ...D.T.filter((t) => t.m >= `${ano}-01`)], V: [...DANT.V, ...D.V.filter((r) => r.m >= `${ano}-01`)] } : D;
    const { L, v, extras } = matriz(Dj, E, temAnt ? [...new Set([...mesesAnt, ...todos])] : todos);
    const tot = (k) => meses.reduce((a, m) => a + (k(m) || 0), 0);
    const parcial = meses.includes(mesAtual);
    $("rSub").textContent = `${ano} · ${E.length === EMPV.length ? "todas as unidades" : E.length ? E.map(short).join(" + ") : "nenhuma unidade marcada"} · ${D.competencia ? "competência (mês de emissão)" : "regime de caixa (provisório)"}`;

    // KPIs (ano até o último mês fechado + mês atual parcial)
    const rec = tot((m) => L.REC[m]), lb = tot((m) => L.LB[m]), op = tot((m) => L.OP[m]), lq = tot((m) => L.LIQ[m]);
    const k = (id, val, sub) => { $(id).textContent = (val < 0 ? "−" : "") + "R$ " + Math.round(Math.abs(val)).toLocaleString("pt-BR"); $(id).className = "num" + (id === "kRec" ? "" : val < 0 ? " neg" : " pos"); $(id + "S").textContent = sub; };
    k("kRec", rec, `${meses.length} ${meses.length === 1 ? "mês" : "meses"}${parcial ? " (o atual parcial)" : ""}`);
    const tA = (k2) => mesesAnt.reduce((a, m) => a + (L[k2][m] || 0), 0), vs = (x, k2) => { const a = tA(k2); return temAnt && a ? ` · ${ano - 1}: ${x - a >= 0 ? "+" : ""}${pct((x - a) / Math.abs(a))}` : ""; };
    $("kRecS").textContent += vs(rec, "REC");
    k("kLb", lb, `margem ${pct(lb / rec)}${vs(lb, "LB")}`); k("kOp", op, `margem ${pct(op / rec)}${vs(op, "OP")}`); k("kLiq", lq, `margem ${pct(lq / rec)}${vs(lq, "LIQ")}`);
    // ---- metas do Rodrigo (% da receita bruta): [nome, série, sentido (≤ ou ≥), meta ideal, limite]
    const opcoesPer = [["ano", `Ano ${ano} (até agora)`], ...[1, 2, 3, 4].filter((q) => meses.some((m) => Math.ceil(+m.slice(5) / 3) === q)).map((q) => [`t${q}`, `${q}º trimestre`]), ...meses.map((m) => [m, `${MES3[+m.slice(5) - 1]}/${ano}${m === mesAtual ? " (parcial)" : ""}`])];
    if (!opcoesPer.some((o) => o[0] === perMeta)) perMeta = "ano";
    $("rPer").innerHTML = opcoesPer.map(([k, t]) => `<option value="${k}" ${k === perMeta ? "selected" : ""}>${t}</option>`).join("");
    const MP = perMeta === "ano" ? meses : perMeta.startsWith("t") ? meses.filter((m) => Math.ceil(+m.slice(5) / 3) === +perMeta[1]) : [perMeta];
    const sm = (serie) => MP.reduce((a, m) => a + (serie(m) || 0), 0), recP = sm((m) => L.REC[m]);
    const g = (cod) => (m) => -v("G" + cod, m);
    const METAS = [
      ["Impostos sobre vendas", (m) => L.IMP[m], "≤", 0.10, 0.12],
      ["Receita líquida", (m) => L.RL[m], "≥", 0.90, 0.88],
      ["CMV", (m) => L.CMV[m], "≤", 0.35, 0.38],
      ["Lucro bruto", (m) => L.LB[m], "≥", 0.55, 0.50],
      ["Despesas operacionais", (m) => L.DESP[m], "≤", 0.30, 0.35],
      ["Despesas administrativas", g("208"), "≤", 0.07, 0.10],
      ["Despesas com pessoal", g("210"), "≤", 0.15, 0.18],
      ["Despesas com vendas", g("211"), "≤", 0.02, 0.035],
      ["Resultado líquido", (m) => L.LIQ[m], "≥", 0.15, 0.10],
    ];
    const pc0 = (x) => (x * 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "%";
    let mt = `<thead><tr><th class="l">Indicador</th><th>Meta ideal</th><th>Limite</th><th>Realizado</th><th>Valor</th><th class="l">Situação</th></tr></thead><tbody><tr><td class="l"><b>Receita bruta</b></td><td>100%</td><td>100%</td><td>100%</td><td>${n0(recP)}</td><td class="l mute">base de cálculo</td></tr>`;
    for (const [nome, serie, dir, meta, lim] of METAS) {
      const val = sm(serie), p = recP ? Math.abs(val) / recP * (dir === "≥" && val < 0 ? -1 : 1) : NaN;
      let st, cls;
      if (!isFinite(p)) { st = ""; cls = ""; }
      else if (dir === "≤") { st = p <= meta ? "Meta atingida" : p <= meta + 0.005 ? "Muito próximo da meta" : p <= lim ? "Faixa de atenção" : "Fora do limite"; }
      else { st = p >= meta ? "Meta atingida" : p >= meta - 0.005 ? "Muito próximo da meta" : p >= lim ? "Faixa de atenção" : "Fora do limite"; }
      cls = { "Meta atingida": "ok", "Muito próximo da meta": "mp", "Faixa de atenção": "warn", "Fora do limite": "hot" }[st] || "";
      mt += `<tr><td class="l">${nome}</td><td class="mute">${dir} ${pc0(meta)}</td><td class="mute">${pc0(lim)}</td><td><b>${isFinite(p) ? pc0(p) : "–"}</b></td><td class="mute">${n0(val)}</td><td class="l">${st ? `<span class="tag ${cls}">${st}</span>` : ""}</td></tr>`;
    }
    $("rMetas").innerHTML = mt + "</tbody>";

    const av = [];
    if (!D.competencia) av.push("a data de emissão dos títulos ainda não chegou da sincronização: por enquanto as despesas estão pelo mês de pagamento");
    if (!D.temCmv) av.push("o custo das vendas (CMV) ainda não chegou da sincronização: CMV aparece zerado");
    $("rBase").innerHTML = `Receita = vendas do Volpe sem transferência entre unidades e sem garantia (venda direta/galpão/devolução do LAB contam para Fortaleza) · CMV = custo médio × quantidade vendida${D.cmvEst ? " (Belém, Natal e LAB pelo custo médio de Fortaleza do mesmo produto)" : ""} · despesas pelo <b>mês de emissão</b> (pagas e em aberto${D.emAberto ? `; ${Math.round(D.emAberto).toLocaleString("pt-BR")} em aberto` : ""}), valor sem juros, pelo segmento e pelo <b>centro de custo</b> do rateio (despesas rateadas entre unidades vão para a unidade do centro de custo) · sem intercompany · fora da DRE (como no BI): principal de empréstimos, investimentos, melhorias, imobilizado, compras de mercadoria/insumos, DL/ADL e receitas lançadas no contas a pagar · provisão especial emitida até set/2026 entra como pró-labore${av.length ? `<br><span class="tag avtag" style="margin:6px 0 0">Atenção</span> ${esc(av.join(" · "))}` : ""}`;

    // célula conforme o modo
    const cel = (serie, m, i, opts = {}) => {
      const x = serie(m);
      if (modo === "av") { const r = L.REC[m]; return opts.rec ? "100%" : r ? pct(x / r) : ""; }
      if (modo === "aa") { const ant = serie(`${ano - 1}${m.slice(4)}`); return varCel(x, ant, opts); }
      if (modo === "ah") { const ant = serie(todos[todos.indexOf(m) - 1]); if (!ant || Math.abs(ant) < 1) return ""; const d = x / ant - 1; const bom = opts.rec || opts.res ? d >= 0 : d <= 0; return `<span class="${bom ? "pos" : "neg"}">${d > 0 ? "+" : ""}${pct(d)}</span>`; }
      return n0(x);
    };
    function varCel(x, ant, opts) {
      if (!temAnt || !ant || Math.abs(ant) < 1) return "";
      // receita e resultados: variação do valor; despesas: variação do tamanho da despesa (+ = gastou mais)
      const r = opts.rec || opts.res, d = r ? (x - ant) / Math.abs(ant) : Math.abs(x) / Math.abs(ant) - 1, bom = r ? d >= 0 : d <= 0;
      return `<span class="${bom ? "pos" : "neg"}" title="${esc(ano - 1 + ": " + n0(ant))}">${d > 0 ? "+" : ""}${pct(d)}</span>`;
    }
    const celTot = (serie, opts = {}) => {
      if (modo === "aa") return varCel(tot(serie), mesesAnt.reduce((a, m) => a + (serie(m) || 0), 0), opts);
      const x = tot(serie);
      if (modo === "av") return opts.rec ? "100%" : rec ? pct(x / rec) : "";
      if (modo === "ah") return "";
      return n0(x);
    };
    let h = `<thead><tr><th class="l">${modo === "av" ? "% da receita" : modo === "ah" ? "Variação vs mês anterior" : modo === "aa" ? `Variação vs mesmo mês de ${ano - 1}` : "R$"}</th>${meses.map((m) => `<th>${MES3[+m.slice(5) - 1]}${m === mesAtual ? "*" : ""}</th>`).join("")}<th>Total ${ano}</th>${modo === "v" ? `<th>% receita</th><th>${ano - 1} (mesmos meses)</th><th>Var.</th>` : ""}</tr></thead><tbody>`;
    // comentário numa célula: chave = dre:<mês ou ano-AAAA>:<linha>
    const uni = E.length === EMPV.length ? "todas as unidades" : E.map(short).join(" + ");
    const celCmt = (serie, m, nome, key) => {
      if (!E.length) return "";
      const k = `dre:${m}:${key}`, c = cmtChave(k), per = m.startsWith("ano-") ? `ano ${ano}` : `${MES3[+m.slice(5) - 1]}/${m.slice(0, 4)}`;
      const val = m.startsWith("ano-") ? tot(serie) : serie(m);
      const d = esc(JSON.stringify({ m: "dre", e: E[0], k, r: `DRE · ${nome.replace(/^[=(−) ]+/, "")} · ${per} · ${uni} · ${n0(val)}` }));
      return ` data-cmt="${d}" title="${c.total ? `${c.total} comentário(s)${c.abertos ? `, ${c.abertos} em aberto` : ""} — clique para ver` : "Clique para comentar"}"${c.total ? ` data-tem="${c.abertos ? "a" : "x"}"` : ""}`;
    };
    const linha = (cls, nome, serie, opts = {}) => {
      const key = opts.k || (opts.g ? "G" + opts.g : opts.i ? "I" + opts.i : semAc(nome).replace(/[^A-Z0-9]+/g, "_"));
      h += `<tr class="${cls}"${opts.g ? ` data-g="${opts.g}"` : ""}${opts.i ? ` data-i="${esc(opts.i)}" data-n="${esc(nome)}"` : ""}><td class="l">${opts.g ? `<button class="link">${abertos.has(opts.g) ? "▾" : "▸"} ${esc(nome)}</button>` : opts.i ? `<button class="link det" title="Ver fornecedores e títulos">${esc(nome)} 🔍</button>` : esc(nome)}</td>${meses.map((m, i) => `<td class="cc ${modo === "v" && serie(m) < -0.5 && (cls.includes("rt") || cls.includes("rl")) ? "neg" : ""}"${celCmt(serie, m, nome, key)}>${cel(serie, m, i, opts)}</td>`).join("")}<td class="cc"${celCmt(serie, "ano-" + ano, nome, key)}><b>${celTot(serie, opts)}</b></td>${modo === "v" ? `<td class="mute">${opts.rec ? "100%" : rec ? pct(tot(serie) / rec) : ""}</td><td class="mute">${temAnt ? n0(mesesAnt.reduce((a, m) => a + (serie(m) || 0), 0)) : ""}</td><td>${varCel(tot(serie), mesesAnt.reduce((a, m) => a + (serie(m) || 0), 0), opts)}</td>` : ""}</tr>`;
    };
    const grupo = (g, sinal = -1) => {
      const temAlgo = todos.some((m) => v("G" + g.cod, m));
      if (!temAlgo && !["213", "223"].includes(g.cod)) return; // grupo sem nenhum pagamento no ano: não polui a tabela
      linha("rg", g.nome, (m) => sinal * v("G" + g.cod, m), { g: g.cod });
      if (abertos.has(g.cod)) {
        for (const i of g.itens) if (todos.some((m) => v("I" + i.cod, m))) linha("ri", i.nome, (m) => sinal * v("I" + i.cod, m), { i: i.cod });
        for (const [ik, nome] of Object.entries(extras[g.cod] || {})) linha("ri", nome + " (fora da estrutura)", (m) => sinal * v("I" + ik, m), { i: ik });
        if (!temAlgo) h += `<tr class="ri"><td class="l mute" colspan="${meses.length + 5}">Nenhum pagamento neste grupo.</td></tr>`;
      }
    };
    linha("rt", "Receita com vendas", (m) => L.REC[m], { rec: true });
    if (todos.some((m) => L.GAR[m])) linha("ri", "Prejuízo de garantia (custo)", (m) => L.GAR[m]);
    grupo(IMPOSTOS);
    linha("rl", "= Receita líquida", (m) => L.RL[m], { res: true });
    linha("rg", "(−) CMV – custo das vendas", (m) => L.CMV[m]);
    linha("rl", "= Lucro bruto", (m) => L.LB[m], { res: true });
    h += `<tr class="rsec"><td class="l" colspan="${meses.length + (modo === "v" ? 5 : 2)}">Despesas</td></tr>`;
    for (const g of DESPESAS) grupo(g);
    if (todos.some((m) => v("G999", m))) grupo({ cod: "999", nome: "Outros segmentos", itens: [] });
    linha("rl", "Total de despesas", (m) => L.DESP[m]);
    linha("rl", "= Resultado operacional antes do IR/CS", (m) => L.OP[m], { res: true });
    grupo(IRCS);
    linha("rt rfim", "= Resultado líquido do exercício", (m) => L.LIQ[m], { res: true });
    $("rTab").innerHTML = h + `</tbody>${parcial ? `<caption class="mute" style="caption-side:bottom;text-align:left;font-size:12px;padding-top:6px">* ${MES3[+mesAtual.slice(5) - 1]} em andamento.</caption>` : ""}`;
    $("rAbrir").textContent = abertos.size ? "Fechar todos os grupos" : "Abrir todos os grupos";
  }

  // ---- detalhamento de um segmento: fornecedores → títulos (mesmas unidades e regras da DRE)
  let DET = null;
  function detalhe(item, nome) {
    const E = EMPV.map((e) => e[0]).filter((k) => sel.has(k));
    const meses = []; for (let i = 1; i <= 12; i++) { const m = `${ano}-${String(i).padStart(2, "0")}`; if (m <= mesAtual) meses.push(m); }
    DET = { item, nome, E, meses, per: DET && DET.item === item ? DET.per : "ano", abertos: new Set() };
    let ov = document.getElementById("ovDet");
    if (!ov) {
      ov = document.createElement("div"); ov.id = "ovDet"; ov.className = "ov"; ov.setAttribute("role", "dialog"); ov.setAttribute("aria-modal", "true"); ov.setAttribute("aria-labelledby", "detTit");
      ov.innerHTML = `<div class="pane" style="width:min(1100px,100%);max-height:92vh;overflow:auto"><div class="ahead"><h2 id="detTit" style="margin:0"></h2><button type="button" data-fecha>Fechar</button></div>
        <div class="bar" style="margin:10px 0"><label class="mute">Período <select id="detPer"></select></label><span class="mute" id="detSub"></span></div>
        <div class="scroll"><table id="detTab"></table></div></div>`;
      document.body.appendChild(ov);
      ov.addEventListener("click", (e) => {
        if (e.target === ov || e.target.closest("[data-fecha]")) return ov.classList.remove("on");
        const f = e.target.closest("tr[data-f]"); if (f) { const k = f.dataset.f; DET.abertos.has(k) ? DET.abertos.delete(k) : DET.abertos.add(k); desenharDet(); }
      });
      ov.addEventListener("keydown", (e) => { if (e.key === "Escape") ov.classList.remove("on"); });
      ov.querySelector("#detPer").onchange = (e) => { DET.per = e.target.value; DET.abertos.clear(); desenharDet(); };
    }
    ov.classList.add("on"); desenharDet(); ov.querySelector("[data-fecha]").focus();
  }
  function desenharDet() {
    const { item, nome, E, meses, per } = DET;
    const opc = [["ano", `Ano ${ano} (até agora)`], ...meses.map((m) => [m, `${MES3[+m.slice(5) - 1]}/${ano}`])];
    $("detPer").innerHTML = opc.map(([k, t]) => `<option value="${k}" ${k === per ? "selected" : ""}>${t}</option>`).join("");
    $("detTit").textContent = nome;
    const L = DADOS.T.filter((t) => t.i === item && E.includes(t.e) && (per === "ano" ? meses.includes(t.m) : t.m === per));
    const tot = L.reduce((a, t) => a + t.x, 0);
    const F = new Map();
    for (const t of L) { let f = F.get(t.f); if (!f) F.set(t.f, (f = { f: t.f, x: 0, tt: new Map() })); f.x += t.x;
      const k = [t.id, t.em, t.e].join("|"); const o = f.tt.get(k) || { ...t, x: 0 }; o.x += t.x; f.tt.set(k, o); }
    const lista = [...F.values()].sort((a, b) => b.x - a.x);
    $("detSub").textContent = `${E.length === EMPV.length ? "todas as unidades" : E.map(short).join(" + ")} · ${lista.length} fornecedor(es) · total ${n0(-tot)} · pelo mês de emissão e centro de custo. Clique no fornecedor para ver os títulos.`;
    let h = `<thead><tr><th class="l">Fornecedor</th><th>Títulos</th><th>Valor</th><th>% do segmento</th></tr></thead><tbody>`;
    for (const f of lista) {
      const ab = DET.abertos.has(f.f);
      h += `<tr data-f="${esc(f.f)}" class="cardrow" style="cursor:pointer"><td class="l"><button class="link">${ab ? "▾" : "▸"} ${esc(f.f)}</button></td><td>${f.tt.size}</td><td><b>${n0(-f.x)}</b></td><td class="mute">${tot ? pct(f.x / tot) : ""}</td></tr>`;
      if (ab) {
        h += `<tr class="subcard"><td colspan="4" style="padding:0 0 8px 18px"><table class="det2"><thead><tr><th class="l">Referência / histórico</th><th class="l">Documento</th><th>Emissão</th><th>Vencimento</th><th>Pagamento</th><th class="l">Unidade (CC)</th><th>Valor</th></tr></thead><tbody>` +
          [...f.tt.values()].sort((a, b) => (a.em < b.em ? -1 : 1)).map((t) => `<tr><td class="l">${esc(t.r)}</td><td class="l">${esc(t.d)}</td><td>${dmy(t.em)}</td><td>${dmy(t.vc)}</td><td>${t.pg ? dmy(t.pg) : '<span class="tag warn">em aberto</span>'}</td><td class="l">${esc(short(t.e))}${t.cc && t.cc !== t.e ? ` <span class="mute">${esc(t.cc)}</span>` : ""}</td><td>${n0(-t.x)}</td></tr>`).join("") + `</tbody></table></td></tr>`;
      }
    }
    if (!lista.length) h += `<tr><td class="l mute" colspan="4">Nenhum título neste período.</td></tr>`;
    $("detTab").innerHTML = h + "</tbody>";
  }

  async function atualizar() {
    $("rBase").textContent = "Carregando…";
    try { [DADOS, DANT] = await Promise.all([carregar(ano), ano - 1 >= 2025 ? carregar(ano - 1) : Promise.resolve(null), carregarAbertos().catch(() => {})]); } catch (e) { $("rBase").textContent = "Não foi possível carregar: " + (e.message || e); return; }
    if (main.isConnected) render();
  }
  const aoMudarCmt = async () => { if (!main.isConnected) return document.removeEventListener("comentarios-mudaram", aoMudarCmt); await carregarAbertos(); if (DADOS) render(); };
  document.addEventListener("comentarios-mudaram", aoMudarCmt);
  $("rAno").onchange = (e) => { ano = +e.target.value; atualizar(); };
  try { const g = JSON.parse(localStorage.getItem("dre_unidades") || "null"); if (Array.isArray(g) && g.length) { sel = new Set(g.filter((k) => EMPV.some((e) => e[0] === k))); for (const c of $("rEmp").querySelectorAll("input")) c.checked = sel.has(c.value); } } catch (e) {}
  $("rEmp").addEventListener("change", (e) => {
    const c = e.target; if (c.checked) sel.add(c.value); else sel.delete(c.value);
    try { localStorage.setItem("dre_unidades", JSON.stringify([...sel])); } catch (x) {}
    if (DADOS) render();
  });
  $("rModo").addEventListener("click", (e) => { const b = e.target.closest("button[data-m]"); if (!b) return; modo = b.dataset.m; for (const x of $("rModo").querySelectorAll("button")) x.setAttribute("aria-pressed", x === b); render(); });
  $("rAbrir").onclick = () => { if (abertos.size) abertos.clear(); else for (const g of [...TODOS, { cod: "999" }]) abertos.add(g.cod); render(); };
  $("rPer").onchange = (e) => { perMeta = e.target.value; render(); };
  $("rPrint").onclick = () => window.print();
  $("rTab").addEventListener("click", (e) => { const ti = e.target.closest("tr[data-i]"); if (ti) return detalhe(ti.dataset.i, ti.dataset.n); const tr = e.target.closest("tr[data-g]"); if (!tr) return; const g = tr.dataset.g; abertos.has(g) ? abertos.delete(g) : abertos.add(g); render(); });
  atualizar();
}
