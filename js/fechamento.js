import { sb, empresasVisiveis } from "./app.js?v=20261209174824";
import { CARD } from "./config.js?v=20261209174824";
import { $, esc, fmt, brl, ymd, dmy, short, refAgrupada, ehIntercompany } from "./util.js?v=20261209174824";
import { regraDre, foraDaDre, unidadeCC } from "./dre.js?v=20261209174824";

/* Fechamento — como terminou o mês, trimestre, semestre ou ano (mesma lógica da página FECHAM MES do BI Alfa).
   Vendas = VW_CMV sem transferência entre unidades. Compromissos = valor pago (rateado) pela DATA DE PAGAMENTO,
   sem intercompany (QUIT DIV / DIV ENTRE UND). Comparação com o mesmo período do ano anterior ou com o período anterior. */

const MES3 = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const MESF = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const nomeMes = (m) => MES3[+m.slice(5, 7) - 1] + "/" + m.slice(2, 4);
const pct = (v, d = 1) => (isFinite(v) ? (v * 100).toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d }) + "%" : "–");
const vpct = (v) => (isFinite(v) ? (v > 0 ? "+" : "") + pct(v) : "–");
const r0 = (v) => "R$ " + Math.round(Math.abs(v)).toLocaleString("pt-BR");
const milc = (v) => (Math.abs(v) < 500 ? "0" : Math.round(v / 1000).toLocaleString("pt-BR")) + " mil";
const INICIO = "2025-01-01"; // histórico usado nas comparações

// código do segmento pai pelo nome (quando o código ainda não veio na sincronização)
const PAI = { "DESPESA COM PESSOAL": 210, "DESPESAS COM VENDAS": 211, "DESPESAS ADM": 208, "INTANGIVEL": 220, "DESPESAS COM LOGISTICA": 209, "DESPESAS TRIBUTARIAS": 213, "IMPOSTO SOBRE LUCRO": 221, "DESPESAS FINANCEIRAS": 212 };
const SEG_NOME = { "212001": "EMPRESTIMO CONTRATADO", "212002": "JUROS", "212003": "PARC IMPOSTOS", "212004": "TARIFAS", "212005": "FINIMP/CAMBIO", "212006": "TARIFAS FINIMP/CAMBIO" };
const titulo = (s) => String(s || "Outros").toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());

// Categoria de gestão (igual à coluna CATEGORIA_GESTAO do Alfa)
function categoria(t) {
  const cod = /^\d{6}$/.test(t.sc) ? t.sc : "", pai = cod ? +cod.slice(0, 3) : PAI[t.s.toUpperCase()] || 0;
  const seg = cod ? SEG_NOME[cod] || "" : t.sg.toUpperCase(), ref = t.r.toUpperCase();
  if (CARD[t.d] && pai !== 212) return "Cartões de crédito";
  if (seg === "FINIMP/CAMBIO" || seg === "TARIFAS FINIMP/CAMBIO") return "FINIMP / Câmbio";
  if (seg === "EMPRESTIMO CONTRATADO" || seg === "JUROS") return ref.includes("GIRO") || ref.includes("LIMITE") ? "Capital de giro" : "Financiamentos";
  if (seg === "PARC IMPOSTOS") return "Parcelamento de impostos";
  if (seg === "TARIFAS" || ref.includes("TARIFA")) return "Tarifas bancárias";
  if (pai === 210) return "Despesas com pessoal";
  if (pai === 211) return "Despesas com vendas";
  if (pai === 208 || pai === 220) return "Despesas ADM / Software";
  if (pai === 209) return "Logística";
  if (pai === 213 || pai === 221) return "Impostos";
  if (pai === 217 || pai === 218) return "Retirada diretoria";
  if (pai === 215 || pai === 219) return "Investimentos (melhorias/imobilizado)";
  if (pai === 214) return "Investimento financeiro / consórcio";
  if (pai === 216) return "Fornecedores / mercadorias";
  return t.s ? titulo(t.s) : "Outros";
}
// Categoria por NATUREZA da despesa (tabela por categoria): cartão é forma de pagamento, então a compra no cartão
// vai para a categoria do segmento dela; parcelamento de impostos fica junto de Impostos.
function categoriaDesp(t) {
  const c = categoria({ ...t, d: "" });
  return c === "Parcelamento de impostos" ? "Impostos" : c;
}
const DIVIDA = new Set(["Capital de giro", "Financiamentos", "FINIMP / Câmbio", "Parcelamento de impostos"]);
// Linhas do quadro (igual à tabela "Linhas Compromissos" do Alfa); metas do Rodrigo em % das vendas: [ideal, máximo]
const LINHAS = [
  { k: "vendas", n: "Vendas", ref: "" },
  { k: "endiv", n: "Endividamento", f: (t) => DIVIDA.has(t.cat), meta: [null, 0.30] },
  { k: "cart", n: "Cartões de crédito", f: (t) => t.cat === "Cartões de crédito" },
  { k: "pes", n: "Pessoal", f: (t) => t.cat === "Despesas com pessoal", meta: [0.15, 0.18] },
  { k: "adm", n: "Despesas ADM", f: (t) => t.pai === 208 && !t.esp, meta: [0.07, 0.10] },
  { k: "ven", n: "Despesas com vendas", f: (t) => t.pai === 211 && !t.esp, meta: [0.02, 0.035] },
  { k: "dem", n: "Demais despesas", f: (t) => !t.esp && t.pai !== 208 && t.pai !== 211 },
  { k: "tot", n: "Total de compromissos", ref: "Máx 100%" },
  { k: "res", n: "Resultado (vendas − compromissos)", ref: "Positivo" },
];
const refTxt = (m) => (!m ? "" : m[0] === null ? `Máx ${pct(m[1], m[1] * 1000 % 10 ? 1 : 0)}` : `Ideal ${pct(m[0], m[0] * 1000 % 10 ? 1 : 0)} · Máx ${pct(m[1], m[1] * 1000 % 10 ? 1 : 0)}`);
const corMeta = (m, p) => (!m || !isFinite(p) ? "" : p > m[1] ? "hot" : m[0] !== null && p > m[0] ? "warn" : "ok");

/* ---------- períodos ---------- */
const fimMes = (m) => { const [y, mo] = m.split("-").map(Number); return `${m}-${String(new Date(y, mo, 0).getDate()).padStart(2, "0")}`; };
const addM = (m, n) => { const [y, mo] = m.split("-").map(Number); const d = new Date(y, mo - 1 + n, 1); return ymd(d).slice(0, 7); };
const TIPOS = { M: 1, T: 3, S: 6, A: 12 };
function periodo(tipo, m0) { // m0 = primeiro mês do período
  const y = m0.slice(0, 4), mo = +m0.slice(5, 7), n = TIPOS[tipo], m1 = addM(m0, n - 1);
  const nome = tipo === "M" ? `${titulo(MESF[mo - 1])}/${y}` : tipo === "T" ? `${Math.ceil(mo / 3)}º trimestre/${y}` : tipo === "S" ? `${mo <= 6 ? 1 : 2}º semestre/${y}` : `Ano ${y}`;
  const curto = tipo === "M" ? nomeMes(m0) : tipo === "T" ? `${Math.ceil(mo / 3)}º tri/${y.slice(2)}` : tipo === "S" ? `${mo <= 6 ? 1 : 2}º sem/${y.slice(2)}` : y;
  const meses = []; for (let i = 0; i < n; i++) meses.push(addM(m0, i));
  return { tipo, m0, m1, ini: m0 + "-01", fim: fimMes(m1), nome, curto, meses };
}
function listaPeriodos(tipo, mesAtual) {
  const out = []; const n = TIPOS[tipo];
  for (let m = "2025-01"; m <= mesAtual; m = addM(m, n)) out.push(periodo(tipo, m));
  return out.reverse();
}
const inicioDe = (tipo, m) => { const y = m.slice(0, 4), mo = +m.slice(5, 7), n = TIPOS[tipo]; return `${y}-${String(Math.floor((mo - 1) / n) * n + 1).padStart(2, "0")}`; };

export async function telaFechamento(main) {
  const EMPV = empresasVisiveis("fechamento");
  const hoje = ymd(new Date()), ontem = ymd(new Date(Date.now() - 864e5)), mesAtual = hoje.slice(0, 7);
  let tipo = "M", sel = addM(mesAtual, -1), comp = "aa", fEmp = "ALL", aberto = null;
  let DRE = null, PAGOS = [], VEND = {}, minPag = null, minVend = null, temVenc2025 = false, ultVenda = null;

  main.innerHTML = `
<header class="band hero" style="padding-bottom:18px"><div class="wrap">
  <div class="top"><div><h1>Fechamento</h1><div class="mute" id="fSub">Como terminou o período · vendas × compromissos pagos</div></div>
    <div class="filters noprint">
      <div><div class="mute">Visão</div><div class="seg3" role="group" aria-label="Tipo de período" id="fTipo">${[["M", "Mês"], ["T", "Trimestre"], ["S", "Semestre"], ["A", "Ano"]].map(([k, t]) => `<button data-t="${k}" aria-pressed="${k === "M"}">${t}</button>`).join("")}</div></div>
      <label class="mute">Período<br><select id="fPer"></select></label>
      <label class="mute">Comparar com<br><select id="fComp"><option value="aa">Mesmo período do ano anterior</option><option value="pa">Período anterior</option></select></label>
      <label class="mute">Empresa<br><select id="fEmp"><option value="ALL">Todas</option>${EMPV.map((e) => `<option value="${e[0]}">${e[1]}</option>`).join("")}</select></label>
      <div><div class="mute">&nbsp;</div><button id="fPrint" type="button">Imprimir / PDF</button></div>
    </div></div>
  <div class="kpis">
    <div class="card kpi"><div class="mute">Vendas</div><div class="num" id="kV">–</div><div class="mute" id="kVs"></div></div>
    <div class="card kpi"><div class="mute">Compromissos pagos</div><div class="num" id="kC">–</div><div class="mute" id="kCs"></div></div>
    <div class="card kpi"><div class="mute" id="kRt">Resultado</div><div class="num" id="kR">–</div><div class="mute" id="kRs"></div></div>
    <div class="card kpi"><div class="mute">Compromissos ÷ vendas</div><div class="num" id="kP">–</div><div class="mute" id="kPs"></div></div>
  </div>
  <div class="mute" id="fBase" style="margin-top:10px">Carregando…</div>
</div></header>

<section class="band"><div class="wrap grid2e fgrid">
  <div class="card"><h2>Resumo do período</h2><div id="fRes" class="resumo"></div></div>
  <div class="card"><h2>Como terminou</h2><div class="mute" id="fQt"></div><div class="scroll" style="margin-top:8px"><table id="fQuadro" class="comp nosort"></table></div>
    <div class="mute" style="margin-top:8px;font-size:12px">Cores do % pelas metas: <span class="tag ok">dentro da meta</span><span class="tag warn">entre ideal e máximo</span><span class="tag hot">acima do máximo</span> · Variação: verde = melhorou, laranja = piorou.</div></div>
</div></section>

<section class="band" style="padding-top:0" id="fEmpSec"><div class="wrap card">
  <h2>Por empresa</h2>
  <div class="scroll" style="margin-top:10px"><table id="fPorEmp"></table></div>
</div></section>

<section class="band" style="padding-top:0" id="fDreSec"><div class="wrap cxdre">
  <div class="card"><h2>Caixa × DRE</h2><div class="mute" style="font-size:13px">O caixa mostra o que entrou e saiu no período; a DRE mostra o resultado do período (despesas pelo mês de emissão, CMV pelo custo das vendas).</div>
    <div class="scroll" style="margin-top:8px"><table id="fCxDre" class="cxd nosort"></table></div><div id="fDreRes" class="resumo" style="margin-top:10px"></div></div>
  <div class="card"><h2>Do resultado da DRE à sobra de caixa</h2><div class="mute" style="font-size:13px">Por que o caixa e a DRE são diferentes no período.</div>
    <div class="scroll" style="margin-top:8px"><table id="fPonte" class="cxd nosort"></table></div></div>
</div></section>

<section class="band brk" style="padding-top:0"><div class="wrap card">
  <div class="ahead"><h2 id="fGt">Mês a mês</h2><div class="leg" style="margin:0"><span><i style="background:#000064"></i>Vendas</span><span><i style="background:#a3a5d6"></i>Compromissos pagos</span><span><i style="background:#1a7f4b;height:3px"></i>Resultado</span></div></div>
  <div id="fChart" style="margin-top:12px"></div>
</div></section>

<section class="band" style="padding-top:0"><div class="wrap card">
  <h2>Compromissos por categoria</h2><div class="mute">Pela natureza da despesa: compras no cartão entram na categoria do segmento delas. % compromissos = quanto a categoria representa do total pago. <span class="noprint">Clique numa categoria para ver as principais referências.</span></div>
  <div class="scroll" style="margin-top:10px"><table id="fCat"></table></div>
</div></section>`;

  /* ---------- carga ---------- */
  async function pagina(tab, cols, filtro) {
    const out = [];
    for (let i = 0; ; i += 1000) {
      let q = sb.from(tab).select(cols); if (filtro) q = filtro(q);
      const { data, error } = await q.range(i, i + 999); if (error) throw error;
      out.push(...data); if (data.length < 1000) break;
    }
    return out;
  }
  async function carregar() {
    const [p, v] = await Promise.all([
      pagina("titulos_pagos", "rateio_id,vencimento,emissao,pagamento,empresa,centro_custo,seg_pai,segmento,seg_cod,tipo_doc,fornecedor,referencia,valor,valor_pago", (q) => q.gte("pagamento", INICIO).order("rateio_id")),
      pagina("vendas_diarias", "data,empresa,valor", (q) => q.gte("data", INICIO).order("data")),
    ]);
    // para o lado DRE: títulos em aberto emitidos no período e vendas com custo (podem não estar liberados para todos)
    const [ab, vd] = await Promise.all([
      pagina("titulos_pagar", "id,vencimento,emissao,empresa,centro_custo,seg_pai,segmento,seg_cod,fornecedor,referencia,valor", (q) => q.gte("emissao", INICIO).order("id")).catch(() => null),
      pagina("vendas_dre", "data,empresa,garantia,valor,cmv", (q) => q.gte("data", INICIO).order("data")).catch(() => null),
    ]);
    DRE = null;
    if (vd && vd.length && ab) {
      const T = [];
      for (const r of [...p.map((x) => ({ ...x, pago: true })), ...ab]) {
        if (ehIntercompany(r.referencia) || !r.emissao) continue;
        const c = regraDre(r); if (!c) continue;
        T.push({ m: r.emissao, u: unidadeCC(r.centro_custo, r.empresa), g: c.g, x: +(r.valor || 0), pago: !!r.pago });
      }
      DRE = { T, V: vd.map((r) => ({ d: r.data, e: r.empresa, gar: r.garantia, x: +r.valor, c: +r.cmv })) };
    }
    minPag = null; temVenc2025 = false;
    PAGOS = [];
    for (const r of p) {
      if (ehIntercompany(r.referencia)) continue;
      const t = { em: r.emissao, cc: r.centro_custo, raw: r, p: r.pagamento, v: r.vencimento, e: r.empresa, s: r.seg_pai || "", sg: r.segmento || "", sc: String(r.seg_cod || "").trim(), d: r.tipo_doc || "", f: r.fornecedor || "", r: r.referencia || "", x: +(r.valor_pago || 0) };
      t.cat = categoria(t); t.catD = categoriaDesp(t); t.pai = /^\d{6}$/.test(t.sc) ? +t.sc.slice(0, 3) : PAI[t.s.toUpperCase()] || 0;
      t.esp = DIVIDA.has(t.cat) || t.cat === "Cartões de crédito" || t.cat === "Despesas com pessoal"; // já têm linha própria
      t.g = refAgrupada(t.r);
      if (!minPag || t.p < minPag) minPag = t.p; if (t.v < "2026-01-01") temVenc2025 = true;
      PAGOS.push(t);
    }
    VEND = {}; minVend = null; ultVenda = null;
    for (const r of v) { (VEND[r.empresa] = VEND[r.empresa] || {})[r.data] = +r.valor; if (!minVend || r.data < minVend) minVend = r.data; if (!ultVenda || r.data > ultVenda) ultVenda = r.data; }
  }

  /* ---------- cálculos ---------- */
  const emps = () => (fEmp === "ALL" ? EMPV.map((e) => e[0]) : [fEmp]);
  // limita ao que já aconteceu: vendas até ontem, pagamentos até hoje
  function janela(P) { const fimV = P.fim < hoje ? P.fim : ontem, fimP = P.fim < hoje ? P.fim : hoje; return { ...P, fimV, fimP, parcial: P.fim >= hoje }; }
  function compDe(P) {
    let C;
    if (comp === "aa") C = periodo(P.tipo, addM(P.m0, -12));
    else C = periodo(P.tipo, addM(P.m0, -TIPOS[P.tipo]));
    if (P.parcial) { // período em andamento: compara até o mesmo dia
      const desloc = (d) => { const dd = new Date(d + "T12:00:00"); dd.setMonth(dd.getMonth() - (comp === "aa" ? 12 : TIPOS[P.tipo])); return ymd(dd); };
      return { ...C, fimV: desloc(P.fimV), fimP: desloc(P.fimP), parcial: true };
    }
    return { ...C, fimV: C.fim, fimP: C.fim, parcial: false };
  }
  function soma(P, E) {
    let vend = 0; const porEmpV = {}, porMesV = {};
    for (const e of E) for (const [d, x] of Object.entries(VEND[e] || {})) if (d >= P.ini && d <= P.fimV) { vend += x; porEmpV[e] = (porEmpV[e] || 0) + x; porMesV[d.slice(0, 7)] = (porMesV[d.slice(0, 7)] || 0) + x; }
    const T = PAGOS.filter((t) => E.includes(t.e) && t.p >= P.ini && t.p <= P.fimP);
    const lin = {}; let tot = 0;
    for (const L of LINHAS) if (L.f) lin[L.k] = 0;
    for (const t of T) { tot += t.x; for (const L of LINHAS) if (L.f && L.f(t)) lin[L.k] += t.x; }
    lin.vendas = vend; lin.tot = tot; lin.res = vend - tot;
    const cat = {}; for (const t of T) cat[t.catD] = (cat[t.catD] || 0) + t.x;
    const porEmpC = {}, porMesC = {}; for (const t of T) { porEmpC[t.e] = (porEmpC[t.e] || 0) + t.x; porMesC[t.p.slice(0, 7)] = (porMesC[t.p.slice(0, 7)] || 0) + t.x; }
    return { vend, tot, lin, cat, T, porEmpV, porEmpC, porMesV, porMesC };
  }
  // há dados para comparar? (histórico de vendas e de pagamentos cobre o período de comparação)
  const temV = (C) => minVend && minVend <= addD(C.ini, 3);
  const temP = (C) => minPag && minPag <= addD(C.ini, 10) && (C.ini >= "2026-03-01" || temVenc2025);
  function addD(s, n) { const d = new Date(s + "T12:00:00"); d.setDate(d.getDate() + n); return ymd(d); }

  /* ---------- gráfico mês a mês ---------- */
  function grafico(M, V, C) {
    const w = 1000, h = 300, pl = 70, pr = 16, pt = 30, pb = 40, n = M.length, cw = (w - pl - pr) / n, bw = Math.min(30, cw * 0.32);
    const mx = Math.max(1, ...M.map((m) => Math.max(V[m] || 0, C[m] || 0))) * 1.15;
    const mn = Math.min(0, ...M.map((m) => (V[m] || 0) - (C[m] || 0))) * 1.15;
    const y = (v) => pt + (mx - v) / (mx - mn) * (h - pt - pb);
    const rng = mx - mn, step = Math.pow(10, Math.floor(Math.log10(rng / 4))), st = [1, 2, 2.5, 5, 10].map((k) => k * step).find((s) => rng / s <= 5) || step * 10;
    let svg = `<svg viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="Vendas, compromissos pagos e resultado por mês" style="display:block;font:12px Inter,sans-serif">`;
    for (let v = Math.ceil(mn / st) * st; v <= mx; v += st) svg += `<line x1="${pl}" x2="${w - pr}" y1="${y(v)}" y2="${y(v)}" stroke="${Math.abs(v) < 1e-6 ? "#9a9db0" : "#e6e7ec"}"/><text x="${pl - 8}" y="${y(v) + 4}" text-anchor="end" fill="#5b5f6b">${milc(v)}</text>`;
    const pts = [];
    M.forEach((m, i) => {
      const cx = pl + cw * i + cw / 2, v = V[m] || 0, c = C[m] || 0, r = v - c;
      svg += `<rect x="${cx - bw - 1}" y="${y(v)}" width="${bw}" height="${Math.max(0, y(0) - y(v))}" fill="#000064" rx="2"><title>${nomeMes(m)} · vendas ${brl(v)}</title></rect>`;
      svg += `<rect x="${cx + 1}" y="${y(c)}" width="${bw}" height="${Math.max(0, y(0) - y(c))}" fill="#a3a5d6" rx="2"><title>${nomeMes(m)} · compromissos ${brl(c)}</title></rect>`;
      svg += `<text x="${cx}" y="${h - pb + 18}" text-anchor="middle" fill="#5b5f6b">${nomeMes(m)}</text>`;
      pts.push([cx, y(r), r, m]);
    });
    svg += `<polyline points="${pts.map((p) => p[0] + "," + p[1]).join(" ")}" fill="none" stroke="#1a7f4b" stroke-width="2"/>`;
    for (const [x, yy, r, m] of pts) svg += `<circle cx="${x}" cy="${yy}" r="4" fill="${r < 0 ? "#f14925" : "#1a7f4b"}"><title>${nomeMes(m)} · resultado ${brl(r)}</title></circle><text x="${x}" y="${yy - 9}" text-anchor="middle" font-weight="600" fill="${r < 0 ? "#f14925" : "#1a7f4b"}" paint-order="stroke" stroke="#fff" stroke-width="4">${milc(r)}</text>`;
    return svg + "</svg>";
  }

  /* ---------- tela ---------- */
  function opcoesPeriodo() {
    const L = listaPeriodos(tipo, mesAtual);
    if (!L.some((p) => p.m0 === sel)) sel = (L.find((p) => p.m1 < mesAtual) || L[0]).m0;
    $("fPer").innerHTML = L.map((p) => `<option value="${p.m0}" ${p.m0 === sel ? "selected" : ""}>${p.nome}${p.m1 >= mesAtual ? " (em andamento)" : ""}</option>`).join("");
  }

  function render() {
    const E = emps(), P = janela(periodo(tipo, sel)), C = compDe(P);
    const A = soma(P, E), B = soma(C, E), okV = temV(C), okP = temP(C);
    const cmpNome = comp === "aa" ? "ano anterior" : "período anterior";
    $("fSub").textContent = `${P.nome}${P.parcial ? ` · parcial até ${dmy(P.fimP)}` : ""} · ${fEmp === "ALL" ? "todas as empresas" : short(fEmp)} · comparado com ${C.nome}`;

    // KPIs
    const varV = okV && B.vend ? (A.vend - B.vend) / B.vend : NaN, varC = okP && B.tot ? (A.tot - B.tot) / B.tot : NaN;
    $("kV").textContent = r0(A.vend); $("kVs").innerHTML = okV ? `<b class="${varV >= 0 ? "pos" : "neg"}">${vpct(varV)}</b> vs ${C.curto} (${r0(B.vend)})` : "sem vendas para comparar";
    $("kC").textContent = r0(A.tot); $("kCs").innerHTML = okP ? `<b class="${varC <= 0 ? "pos" : "neg"}">${vpct(varC)}</b> vs ${C.curto} (${r0(B.tot)})` : "comparação disponível após carregar o histórico";
    $("kRt").textContent = A.lin.res >= 0 ? "Sobra (vendas − compromissos)" : "Falta (vendas − compromissos)";
    $("kR").textContent = (A.lin.res < 0 ? "−" : "") + r0(A.lin.res); $("kR").className = "num " + (A.lin.res < 0 ? "neg" : "pos");
    $("kRs").textContent = okV && okP ? `${C.curto}: ${B.lin.res >= 0 ? "sobra" : "falta"} de ${r0(B.lin.res)}` : "";
    const pA = A.tot / A.vend, pB = B.tot / B.vend;
    $("kP").textContent = pct(pA); $("kP").className = "num " + (pA > 1 ? "neg" : "");
    $("kPs").textContent = okV && okP ? `${C.curto}: ${pct(pB)}` : (pA > 1 ? "pagou mais do que vendeu" : "");

    const avisos = [];
    if (!temVenc2025) avisos.push("histórico de pagamentos de 2025 ainda não carregado (comparações de despesas com 2025 e títulos de 2025 pagos em jan–fev/2026 entram depois da atualização do servidor)");
    if (P.parcial) avisos.push(`período em andamento: vendas até ${dmy(P.fimV)} e pagamentos até ${dmy(P.fimP)}, comparados até o mesmo dia de ${C.nome}`);
    $("fBase").innerHTML = `Vendas do Volpe (sem transferência entre unidades) · compromissos = valores pagos pela data de pagamento, sem intercompany${avisos.length ? `<br><span class="tag avtag" style="margin:6px 0 0">Atenção</span> ${esc(avisos.join(" · "))}` : ""}`;

    // Quadro "Como terminou"
    $("fQt").textContent = `${P.curto} × ${C.curto}${okV || okP ? "" : " (sem dados para comparar)"}`;
    let q = `<thead><tr><th></th><th>${esc(P.curto)}</th><th>% vendas</th><th>${esc(C.curto)}</th><th>Var.</th></tr></thead><tbody>`;
    for (const L of LINHAS) {
      const a = A.lin[L.k], b = B.lin[L.k], temB = L.k === "vendas" ? okV : L.k === "res" ? okV && okP : okP;
      const p = a / A.vend, ref = L.meta ? refTxt(L.meta) : L.ref || "";
      const cls = L.meta ? corMeta(L.meta, p) : L.k === "tot" ? (p > 1 ? "hot" : "ok") : L.k === "res" ? (a < 0 ? "hot" : "ok") : "";
      const v = temB && L.k !== "res" && b ? (a - b) / Math.abs(b) : NaN;
      const bom = L.k === "vendas" ? v >= 0 : v <= 0;
      const forte = L.k === "vendas" || L.k === "tot" || L.k === "res";
      q += `<tr class="${L.k === "vendas" ? "rv" : ""}${L.k === "tot" ? " qtot" : ""}${L.k === "res" ? " qres" : ""}"><td>${forte ? `<b>${L.n}</b>` : L.n}${ref ? `<div class="mute" style="font-size:12px">${ref}</div>` : ""}</td>
        <td class="${L.k === "res" && a < 0 ? "neg" : ""}">${forte ? `<b>${fmt(a)}</b>` : fmt(a)}</td>
        <td>${L.k === "vendas" ? "" : `<span class="pc ${cls}" style="font-size:14px">${pct(p)}</span>`}</td>
        <td class="mute">${temB ? fmt(b) : "–"}</td>
        <td>${isFinite(v) ? `<b class="${bom ? "pos" : "neg"}">${vpct(v)}</b>` : ""}</td></tr>`;
    }
    $("fQuadro").innerHTML = q + "</tbody>";

    // Resumo em texto (igual à medida "Resumo" do Alfa, com as metas)
    const linhas = [];
    linhas.push(`<p class="rt">${esc(P.nome)} × ${esc(C.nome)}${P.parcial ? " (parcial)" : ""}</p>`);
    linhas.push(`<p><b>Vendas:</b> ${r0(A.vend)}${okV ? ` <span class="${varV >= 0 ? "pos" : "neg"}">(${vpct(varV)})</span>` : ""}<br><b>Compromissos pagos:</b> ${r0(A.tot)}${okP ? ` <span class="${varC <= 0 ? "pos" : "neg"}">(${vpct(varC)})</span>` : ""}</p>`);
    if (okV && okP) linhas.push(varC > varV ? `<p class="rw">⚠ As despesas cresceram mais que as vendas.</p>` : `<p class="rk">✔ As vendas cresceram mais que as despesas.</p>`);
    if (okP) {
      const cats = new Set([...Object.keys(A.cat), ...Object.keys(B.cat)]);
      const dif = [...cats].map((c) => ({ c, a: A.cat[c] || 0, b: B.cat[c] || 0 })).map((o) => ({ ...o, d: o.a - o.b }));
      const altas = dif.filter((o) => o.d > 500).sort((x, y) => y.d - x.d).slice(0, 3), quedas = dif.filter((o) => o.d < -500).sort((x, y) => x.d - y.d).slice(0, 2);
      if (altas.length) linhas.push(`<p><b>Maiores aumentos:</b></p><ul>${altas.map((o) => `<li>${esc(o.c)}: +${r0(o.d)} ${!o.b ? "(não havia no período de comparação)" : o.d / o.b > 5 ? "(mais de 5 vezes)" : `(${vpct(o.d / o.b).replace(",0%", "%")})`}</li>`).join("")}</ul>`);
      if (quedas.length) linhas.push(`<p><b>Maiores reduções:</b></p><ul>${quedas.map((o) => `<li>${esc(o.c)}: −${r0(o.d)}${o.b ? ` (${vpct(o.d / o.b)})` : ""}</li>`).join("")}</ul>`);
    }
    const acima = LINHAS.filter((L) => L.meta).map((L) => ({ L, p: A.lin[L.k] / A.vend })).filter((o) => isFinite(o.p) && (o.p > o.L.meta[1] || (o.L.meta[0] !== null && o.p > o.L.meta[0])));
    if (acima.length) linhas.push(`<p><b>Metas:</b></p><ul>${acima.map((o) => `<li>${o.L.n}: ${pct(o.p)} das vendas — ${o.p > o.L.meta[1] ? `<span class="neg">acima do máximo (${pct(o.L.meta[1], 1).replace(",0%", "%")})</span>` : `acima do ideal (${pct(o.L.meta[0]).replace(",0%", "%")}), dentro do máximo`}</li>`).join("")}</ul>`);
    else if (A.vend) linhas.push(`<p class="rk">✔ Endividamento, pessoal, ADM e despesas com vendas dentro das metas.</p>`);
    linhas.push(`<p><b>Resultado:</b> <span class="${A.lin.res < 0 ? "neg" : "pos"}">${A.lin.res >= 0 ? "sobra" : "falta"} de ${r0(A.lin.res)}</span>${okV && okP ? ` (${esc(C.curto)}: ${B.lin.res >= 0 ? "sobra" : "falta"} de ${r0(B.lin.res)})` : ""}</p>`);
    $("fRes").innerHTML = linhas.join("");

    // Gráfico mês a mês (mês: 12 meses até o selecionado; demais: meses do período)
    const M = tipo === "M" ? Array.from({ length: 12 }, (_, i) => addM(sel, i - 11)).filter((m) => m >= "2025-01") : P.meses.filter((m) => m <= mesAtual);
    const G = soma({ ini: M[0] + "-01", fimV: M[M.length - 1] < mesAtual ? fimMes(M[M.length - 1]) : ontem, fimP: M[M.length - 1] < mesAtual ? fimMes(M[M.length - 1]) : hoje }, E);
    $("fGt").textContent = tipo === "M" ? "Últimos 12 meses" : `Mês a mês · ${P.nome}`;
    $("fChart").innerHTML = grafico(M, G.porMesV, G.porMesC) + (minPag && M[0] < minPag.slice(0, 7) ? `<div class="mute" style="font-size:12px">Meses antes de ${nomeMes(minPag.slice(0, 7))} sem pagamentos carregados.</div>` : "");

    // Por categoria
    const cats = [...new Set([...Object.keys(A.cat), ...(okP ? Object.keys(B.cat) : [])])].map((c) => ({ c, a: A.cat[c] || 0, b: B.cat[c] || 0 })).sort((x, y) => y.a - x.a);
    let h = `<thead><tr><th>Categoria</th><th>${esc(P.curto)}</th><th>% vendas</th><th>% compromissos</th><th>${esc(C.curto)}</th><th>Diferença</th><th>Var.</th></tr></thead><tbody>`;
    for (const o of cats) {
      const d = o.a - o.b, v = o.b ? d / o.b : NaN;
      h += `<tr class="wk" data-c="${esc(o.c)}" style="cursor:pointer"><td><button class="link">${esc(o.c)}</button></td><td><b>${fmt(o.a)}</b></td><td>${pct(o.a / A.vend)}</td><td>${pct(o.a / A.tot)}</td><td class="mute">${okP ? fmt(o.b) : "–"}</td><td class="${okP ? (d > 0 ? "neg" : d < 0 ? "pos" : "") : ""}">${okP ? (d > 0 ? "+" : "") + fmt(d) : ""}</td><td>${okP ? (isFinite(v) ? vpct(v) : o.a ? "novo" : "") : ""}</td></tr>`;
      if (aberto === o.c) {
        const g = {}, gb = {};
        for (const t of A.T) if (t.catD === o.c) g[t.g] = (g[t.g] || 0) + t.x;
        if (okP) for (const t of B.T) if (t.catD === o.c) gb[t.g] = (gb[t.g] || 0) + t.x;
        const top = Object.entries(g).sort((a, b) => b[1] - a[1]), mostra = top.slice(0, 15), resto = top.slice(15).reduce((s, x) => s + x[1], 0);
        h += `<tr><td colspan="7" style="background:var(--soft);white-space:normal" class="l"><table class="tit"><thead><tr><th class="l">Referência</th><th>${esc(P.curto)}</th><th>${esc(C.curto)}</th></tr></thead><tbody>${
          mostra.map(([k, x]) => `<tr><td class="wrapcell">${esc(k)}</td><td>${fmt(x)}</td><td class="mute">${okP ? fmt(gb[k] || 0) : "–"}</td></tr>`).join("")}${resto ? `<tr><td class="mute">Outras ${top.length - 15} referências</td><td>${fmt(resto)}</td><td></td></tr>` : ""}</tbody></table></td></tr>`;
      }
    }
    $("fCat").innerHTML = cats.length ? h + `</tbody><tfoot><tr><td>Total</td><td>${fmt(A.tot)}</td><td>${pct(A.tot / A.vend)}</td><td>100%</td><td>${okP ? fmt(B.tot) : "–"}</td><td>${okP ? (A.tot - B.tot > 0 ? "+" : "") + fmt(A.tot - B.tot) : ""}</td><td>${okP ? vpct(varC) : ""}</td></tr></tfoot>` : `<tbody><tr><td class="mute">Nenhum pagamento no período.</td></tr></tbody>`;

    // Caixa × DRE
    renderDre(P, E, A);

    // Por empresa
    $("fEmpSec").style.display = E.length > 1 ? "" : "none";
    if (E.length > 1) {
      let t = `<thead><tr><th>Empresa</th><th>Vendas</th><th>Compromissos</th><th>% vendas</th><th>Resultado</th><th>Vendas ${esc(C.curto)}</th><th>Var. vendas</th></tr></thead><tbody>`;
      for (const e of E) {
        const v = A.porEmpV[e] || 0, c = A.porEmpC[e] || 0, vb = B.porEmpV[e] || 0, vv = okV && vb ? (v - vb) / vb : NaN;
        if (!v && !c) continue;
        t += `<tr><td>${esc(short(e))}</td><td>${fmt(v)}</td><td>${fmt(c)}</td><td>${v ? pct(c / v) : "–"}</td><td class="${v - c < 0 ? "neg" : "pos"}">${fmt(v - c)}</td><td class="mute">${okV ? fmt(vb) : "–"}</td><td>${isFinite(vv) ? `<b class="${vv >= 0 ? "pos" : "neg"}">${vpct(vv)}</b>` : ""}</td></tr>`;
      }
      $("fPorEmp").innerHTML = t + `</tbody><tfoot><tr><td>Total</td><td>${fmt(A.vend)}</td><td>${fmt(A.tot)}</td><td>${pct(A.tot / A.vend)}</td><td class="${A.lin.res < 0 ? "neg" : "pos"}">${fmt(A.lin.res)}</td><td>${okV ? fmt(B.vend) : "–"}</td><td>${isFinite(varV) ? vpct(varV) : ""}</td></tr></tfoot>
        <caption class="mute" style="caption-side:bottom;text-align:left;font-size:12px;padding-top:6px">Compromissos pela empresa que pagou o título; transferências entre unidades e dívidas intercompany ficam fora.</caption>`;
    }
  }

  function renderDre(P, E, A) {
    $("fDreSec").style.display = DRE ? "" : "none";
    if (!DRE) return;
    const fimD = P.parcial ? P.fimP : P.fim;
    const V = DRE.V.filter((r) => E.includes(r.e) && r.d >= P.ini && r.d <= (P.parcial ? P.fimV : P.fim));
    const rec = V.filter((r) => !r.gar).reduce((a, r) => a + r.x, 0), gar = V.filter((r) => r.gar).reduce((a, r) => a + r.c, 0), cmv = V.filter((r) => !r.gar).reduce((a, r) => a + r.c, 0);
    const T = DRE.T.filter((t) => E.includes(t.u) && t.m >= P.ini && t.m <= fimD);
    const sg = (f) => T.filter(f).reduce((a, t) => a + t.x, 0);
    const imp = sg((t) => t.g === "213"), ir = sg((t) => t.g === "221"), desp = sg((t) => !["213", "221"].includes(t.g));
    const lb = rec - gar - imp - cmv, liq = lb - desp - ir, naoPago = sg((t) => !t.pago);
    const sobra = A.lin.res;
    // pagamentos do período que não são despesa da DRE, e os que são
    const PP = A.T; let fora = {}, pagoDre = 0;
    for (const t of PP) { const r = t.raw, c = regraDre(r); if (c) pagoDre += t.x; else { const k = foraDaDre(r); fora[k] = (fora[k] || 0) + t.x; } }
    const pc = (x) => (rec ? pct(x / rec) : "");
    $("fCxDre").innerHTML = `<thead><tr><th></th><th>Caixa</th><th>DRE</th></tr></thead><tbody>
      <tr class="rv"><td><b>Vendas / receita</b></td><td>${fmt(A.vend)}</td><td>${fmt(rec)}</td></tr>
      <tr><td>(−) CMV — custo das vendas</td><td class="mute">—</td><td>${fmt(-cmv)} <span class="mute">${pc(cmv)}</span></td></tr>
      ${gar ? `<tr><td>(−) Prejuízo de garantia</td><td></td><td>${fmt(-gar)}</td></tr>` : ""}
      <tr><td>(−) Impostos</td><td></td><td>${fmt(-imp)} <span class="mute">${pc(imp)}</span></td></tr>
      <tr class="qtot"><td><b>Lucro bruto</b></td><td></td><td><b>${fmt(lb)}</b> <span class="mute">${pc(lb)}</span></td></tr>
      <tr><td>(−) Despesas${naoPago ? ` <span class="mute">(${fmt(naoPago)} ainda em aberto)</span>` : ""}</td><td></td><td>${fmt(-(desp + ir))} <span class="mute">${pc(desp + ir)}</span></td></tr>
      <tr><td>(−) Compromissos pagos</td><td>${fmt(-A.tot)}</td><td></td></tr>
      <tr class="qres"><td><b>Resultado</b></td><td class="${sobra < 0 ? "neg" : "pos"}"><b>${fmt(sobra)}</b></td><td class="${liq < 0 ? "neg" : "pos"}"><b>${fmt(liq)}</b> <span class="mute">${pc(liq)}</span></td></tr></tbody>`;
    // ponte: resultado DRE → sobra de caixa
    const linhas = [["Resultado da DRE", liq, "b"], ["(+) CMV: custo das vendas não sai do caixa no período", cmv + gar]];
    for (const [k, x] of Object.entries(fora).sort((a, b) => b[1] - a[1])) linhas.push([`(−) ${k}: pago, mas não é despesa na DRE`, -x]);
    linhas.push(["(±) Despesas do período ainda não pagas / pagas de outros meses", (desp + ir + imp) - pagoDre]);
    linhas.push(["(±) Diferença de vendas (garantia, LAB/Next Express)", A.vend - rec]);
    const soma = linhas.reduce((a, l) => a + l[1], 0), resto = sobra - soma;
    if (Math.abs(resto) >= 1) linhas.push([E.length < EMPV.length ? "(±) Rateios entre unidades (centro de custo) e ajustes" : "(±) Outros ajustes", resto]);
    $("fPonte").innerHTML = `<tbody>${linhas.map(([n, x, b]) => `<tr${b ? ' class="qres"' : ""}><td>${b ? `<b>${n}</b>` : n}</td><td class="${x < 0 ? "neg" : ""}">${b ? `<b>${fmt(x)}</b>` : fmt(x)}</td></tr>`).join("")}
      <tr class="qres qtot"><td><b>= Sobra de caixa (vendas − compromissos pagos)</b></td><td class="${sobra < 0 ? "neg" : "pos"}"><b>${fmt(sobra)}</b></td></tr></tbody>`;
    const maiorFora = Object.entries(fora).sort((a, b) => b[1] - a[1])[0];
    $("fDreRes").innerHTML = `${liq >= 0 ? `<p class="rk">✔ A operação deu lucro de ${r0(liq)} (${pct(liq / rec)} das vendas)</p>` : `<p class="rw">⚠ A operação deu prejuízo de ${r0(liq)} (${pct(liq / rec)} das vendas)</p>`}
      <p>${sobra >= 0 ? "O caixa sobrou" : "O caixa ficou negativo em"} ${r0(sobra)}${maiorFora && maiorFora[1] > Math.abs(liq) * 0.2 ? `; a maior diferença entre os dois é <b>${esc(maiorFora[0].toLowerCase())}</b> (${r0(maiorFora[1])}), que sai do caixa mas não é despesa do período` : ""}.</p>`;
  }

  $("fTipo").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-t]"); if (!b) return;
    tipo = b.dataset.t; for (const x of $("fTipo").querySelectorAll("button")) x.setAttribute("aria-pressed", x === b);
    sel = inicioDe(tipo, sel); opcoesPeriodo(); aberto = null; render();
  });
  $("fPer").onchange = (e) => { sel = e.target.value; aberto = null; render(); };
  $("fComp").onchange = (e) => { comp = e.target.value; render(); };
  $("fEmp").onchange = (e) => { fEmp = e.target.value; render(); };
  $("fPrint").onclick = () => window.print();
  $("fCat").addEventListener("click", (e) => { const tr = e.target.closest("tr.wk"); if (!tr) return; aberto = aberto === tr.dataset.c ? null : tr.dataset.c; render(); });

  opcoesPeriodo();
  try { await carregar(); } catch (e) { $("fBase").textContent = "Não foi possível carregar: " + (e.message || e); return; }
  if (main.isConnected) render();
}
