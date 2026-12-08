import { sb, empresasVisiveis } from "./app.js";
import { CARD, PESSOAL } from "./config.js";
import { $, esc, fmt, brl, mil, parse, ymd, dmy, short } from "./util.js";

/* Fluxo de caixa semanal — mesma lógica da página PROJECAO do BI Alfa:
   saldo de hoje + vendas previstas − pagamentos de cada semana = saldo projetado.
   Vendas previstas = mesmos dias do ano anterior × tendência (últimos 90 dias ÷ mesmos 90 dias do ano anterior);
   sem histórico, usa a média diária dos últimos 90 dias. */

const addD = (s, n) => { const d = new Date(s + "T12:00:00"); d.setDate(d.getDate() + n); return ymd(d); };
const segunda = (s) => { const d = new Date(s + "T12:00:00"); const w = (d.getDay() + 6) % 7; d.setDate(d.getDate() - w); return ymd(d); };
const ddmm = (s) => dmy(s).slice(0, 5);
const MES3 = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const nomeMes = (s) => MES3[+s.slice(5, 7) - 1] + "/" + s.slice(2, 4);
const IMPOSTOS = ["DESPESAS TRIBUTARIAS", "IMPOSTO SOBRE LUCRO"];
const grupo = (t) => (CARD[t.d] ? "Cartões de crédito" : t.s === PESSOAL ? "Funcionários" : IMPOSTOS.includes(t.s) ? "Impostos" : t.s === "DESPESAS FINANCEIRAS" ? "Empréstimos e financiamentos" : "Demais despesas");
const GRUPOS = ["Funcionários", "Impostos", "Empréstimos e financiamentos", "Cartões de crédito", "Demais despesas"];

export async function telaFluxo(main) {
  const EMPV = empresasVisiveis("fluxo");
  const hoje = ymd(new Date());
  let fEmp = "ALL", modo = "sem", semanas = 13, meses = 6, aj = 0, sim = 0, margem = 5, usd = 0, eur = 0, comVenc = true, comAR = false, aberta = null;
  let TIT = [], VEND = {}, SALDO = {}, ultVenda = null, ALTER = null, ULT = null;

  main.innerHTML = `
<header class="band hero" style="padding-bottom:18px"><div class="wrap">
  <div class="top"><div><h1>Fluxo de caixa</h1><div class="mute">Quanto há para pagar por semana e se as vendas previstas cobrem</div></div>
    <div class="filters">
      <label class="mute">Empresa<br><select id="xEmp"><option value="ALL">Todas</option>${EMPV.map((e) => `<option value="${e[0]}">${e[1]}</option>`).join("")}</select></label>
      <label class="mute">Ver por<br><div class="seg3" id="xModo"><button data-m="sem" aria-pressed="true">Semana</button><button data-m="mes" aria-pressed="false">Mês</button></div></label>
      <label class="mute">Período<br><select id="xSem"></select></label>
      <label class="mute"><br><button id="xAtual">Atualizar</button></label>
    </div></div>
  <div class="kpis kpis5">
    <div class="card kpi"><div class="mute">Saldo hoje</div><div class="num" id="kSaldo">–</div><div class="mute">bancos + caixas internos</div></div>
    <div class="card kpi"><div class="mute">Vendas previstas</div><div class="num" id="kEnt">–</div><div class="mute" id="kEntS"></div></div>
    <div class="card kpi"><div class="mute">A pagar no período</div><div class="num" id="kSai">–</div><div class="mute" id="kSaiS"></div></div>
    <div class="card kpi"><div class="mute">Menor saldo projetado</div><div class="num" id="kMin">–</div><div class="mute" id="kMinS"></div></div>
    <div class="card kpi"><div class="mute" id="kNecT">Vendas cobrem tudo?</div><div class="num" id="kNec">–</div><div class="mute" id="kNecS"></div></div>
  </div>
  <div class="mute" id="xBase" style="margin-top:10px">Carregando…</div>
</div></header>

<section class="band"><div class="wrap card">
  <div class="ahead"><h2 id="xTitG">Vendas × pagamentos por semana</h2>
    <div class="leg" style="margin:0"><span><i style="background:var(--bar)"></i>Vendas previstas</span><span><i style="background:var(--lim)"></i>A pagar</span><span><i style="background:var(--ok);height:3px"></i>Saldo projetado</span></div></div>
  <div id="xChart" style="margin-top:12px"></div>
</div></section>

<section class="band" style="padding-top:0"><div class="wrap card">
  <h2 id="xTitT">Semana a semana</h2>
  <div class="mute" id="xTitS">Clique numa semana para ver o que vence nela.</div>
  <div class="scroll" style="margin-top:10px"><table id="xTab"></table></div>
</div></section>

<section class="band" style="padding-top:0"><div class="wrap card">
  <h2>Simulação</h2>
  <div class="mute">Mude as premissas para ver o efeito no saldo. Nada aqui é gravado.</div>
  <div class="simgrid">
    <label>Ajuste nas vendas previstas (%)<input id="sAj" inputmode="decimal" value="0"><span class="mute">ex.: −10 para um cenário pior</span></label>
    <label>Ou: venda mensal simulada (R$)<input id="sSim" inputmode="decimal" placeholder="em branco = usa a previsão"><span class="mute">substitui a previsão do mês</span></label>
    <label>Margem de segurança (%)<input id="sMar" inputmode="decimal" value="5"><span class="mute">sobra mínima desejada sobre os pagamentos</span></label>
    <label>Câmbio do dólar (R$)<input id="sUsd" inputmode="decimal" placeholder="em branco = valor do Volpe"><span class="mute">recalcula importações em USD</span></label>
    <label>Câmbio do euro (R$)<input id="sEur" inputmode="decimal" placeholder="em branco = valor do Volpe"><span class="mute">recalcula importações em EUR</span></label>
    <div style="display:grid;gap:10px;align-content:center"><label class="chk2"><input type="checkbox" id="sVenc" checked> Somar vencidos em aberto na 1ª semana</label>
    <label class="chk2"><input type="checkbox" id="sAR"> Incluir investimento do AR (referências "AR - …")</label></div>
  </div>
</div></section>`;

  /* ---------- carga ---------- */
  async function pagina(tab, cols, filtro) {
    const out = [];
    for (let i = 0; ; i += 1000) {
      let q = sb.from(tab).select(cols);
      if (filtro) q = filtro(q);
      const { data, error } = await q.range(i, i + 999); if (error) throw error;
      out.push(...data); if (data.length < 1000) break;
    }
    return out;
  }
  async function status() {
    const { data } = await sb.from("sincronizacao_status").select("verificado_em,alterado_em").maybeSingle();
    ULT = data?.verificado_em || ULT; return data?.alterado_em || null;
  }
  async function carregar() {
    ALTER = await status().catch(() => null);
    const desde = addD(hoje, -500);
    const [t, v, s, c] = await Promise.all([
      pagina("titulos_pagar", "id,vencimento,empresa,seg_pai,tipo_doc,fornecedor,referencia,valor,moeda,valor_moeda", (q) => q.order("id")),
      pagina("vendas_diarias", "data,empresa,valor", (q) => q.gte("data", desde).order("data")),
      sb.from("saldos_bancarios").select("empresa,saldo"), sb.from("caixas_internos").select("empresa,saldo"),
    ]);
    TIT = t.map((r) => ({ v: r.vencimento, e: r.empresa, s: r.seg_pai || "", d: r.tipo_doc || "", f: r.fornecedor || "", r: r.referencia || "", x: +r.valor, m: r.moeda, xm: +r.valor_moeda || 0 }));
    VEND = {}; ultVenda = null;
    for (const r of v) { (VEND[r.empresa] = VEND[r.empresa] || {})[r.data] = +r.valor; if (!ultVenda || r.data > ultVenda) ultVenda = r.data; }
    SALDO = {};
    for (const r of (s.data || []).concat(c.data || [])) SALDO[r.empresa] = (SALDO[r.empresa] || 0) + +r.saldo;
  }

  /* ---------- cálculos ---------- */
  const emps = () => (fEmp === "ALL" ? EMPV.map((e) => e[0]) : [fEmp]);
  const venda = (E, d) => E.reduce((a, e) => a + (VEND[e]?.[d] || 0), 0);
  const somaVendas = (E, ini, fim) => { let a = 0; for (let d = ini; d <= fim; d = addD(d, 1)) a += venda(E, d); return a; };
  const ehAR = (t) => /^AR\s*-/i.test(t.r.trim());
  const valorTit = (t) => (t.m === "USD" && usd > 0 ? t.xm * usd : t.m === "EUR" && eur > 0 ? t.xm * eur : t.x);

  function previsaoDiaria(E) {
    // retorna função dia -> venda prevista (sem ajuste/simulação)
    const ult = ultVenda || addD(hoje, -1);
    const atual = somaVendas(E, addD(ult, -89), ult), ant = somaVendas(E, addD(ult, -453), addD(ult, -364));
    const fator = ant > 0 ? atual / ant : null, media = atual / 90;
    return { fator, media, f: (d) => { const aa = venda(E, addD(d, -364)); return fator && aa ? aa * fator : media; } };
  }

  function calcular() {
    const E = emps();
    const ini = hoje, B = [];
    if (modo === "sem") { const w0 = segunda(hoje); for (let i = 0; i < semanas; i++) { const a = addD(w0, i * 7); B.push({ a, b: addD(a, 6) }); } }
    else { const d = new Date(hoje + "T12:00:00"); for (let i = 0; i < meses; i++) { const m0 = new Date(d.getFullYear(), d.getMonth() + i, 1), m1 = new Date(d.getFullYear(), d.getMonth() + i + 1, 0); B.push({ a: ymd(m0), b: ymd(m1) }); } }
    const fim = B[B.length - 1].b;
    const prev = previsaoDiaria(E);
    // vendas previstas por dia (de hoje até o fim), com simulação mensal ou ajuste %
    const base = {}; for (let d = ini; d <= fim; d = addD(d, 1)) base[d] = prev.f(d);
    const ent = {};
    if (sim > 0) {
      const meses = {}; for (const d in base) (meses[d.slice(0, 7)] = meses[d.slice(0, 7)] || []).push(d);
      for (const m in meses) {
        const y = +m.slice(0, 4), mo = +m.slice(5, 7), diasMes = new Date(y, mo, 0).getDate();
        const fimMes = `${m}-${String(diasMes).padStart(2, "0")}`;
        let restMes = 0, diasRest = 0; for (let d = ini > `${m}-01` ? ini : `${m}-01`; d <= fimMes; d = addD(d, 1)) { restMes += base[d] ?? prev.f(d); diasRest++; }
        for (const d of meses[m]) ent[d] = restMes > 0 ? (base[d] / restMes) * sim * (diasRest / diasMes) : 0;
      }
    } else for (const d in base) ent[d] = base[d] * (1 + aj / 100);

    const titsE = TIT.filter((t) => E.includes(t.e));
    const arFora = comAR ? 0 : titsE.filter((t) => ehAR(t) && t.v <= fim).reduce((s, t) => s + valorTit(t), 0);
    const tits = comAR ? titsE : titsE.filter((t) => !ehAR(t));
    const venc = comVenc ? tits.filter((t) => t.v < ini) : [];
    const W = [];
    B.forEach(({ a, b }, i) => {
      const it = tits.filter((t) => t.v >= (i === 0 ? ini : a) && t.v <= b).concat(i === 0 ? venc : []);
      let e = 0; for (let d = a < ini ? ini : a; d <= b; d = addD(d, 1)) e += ent[d] || 0;
      W.push({ a, b, ent: e, sai: it.reduce((s, t) => s + valorTit(t), 0), itens: it, vencidos: i === 0 ? venc.reduce((s, t) => s + valorTit(t), 0) : 0 });
    });
    const saldo0 = E.reduce((a, e) => a + (SALDO[e] || 0), 0);
    let s = saldo0; for (const w of W) { s += w.ent - w.sai; w.saldo = s; }
    const totE = W.reduce((a, w) => a + w.ent, 0), totS = W.reduce((a, w) => a + w.sai, 0);
    const min = W.reduce((m, w) => (!m || w.saldo < m.saldo ? w : m), null);
    const sobraDesejada = totS * margem / 100, saldoFim = saldo0 + totE - totS;
    const aumento = saldoFim >= sobraDesejada ? 0 : totE > 0 ? (sobraDesejada - saldoFim) / totE : null;
    return { E, W, saldo0, totE, totS, min, aumento, saldoFim, prev, fim, arFora };
  }

  /* ---------- desenho ---------- */
  const rot = (x) => (modo === "sem" ? `semana ${ddmm(x.a)}` : nomeMes(x.a));
  function grafico(W) {
    const w = 1000, h = 320, pl = 70, pr = 16, pt = 16, pb = 44, n = W.length, cw = (w - pl - pr) / n;
    const vals = W.flatMap((x) => [x.ent, x.sai, x.saldo, 0]);
    let mx = Math.max(...vals), mn = Math.min(...vals); if (mx === mn) mx = mn + 1;
    const pad = (mx - mn) * 0.08; mx += pad; if (mn < 0) mn -= pad;
    const y = (v) => pt + (mx - v) / (mx - mn) * (h - pt - pb);
    const ticks = []; const step = Math.pow(10, Math.floor(Math.log10((mx - mn) / 4))); const st = [1, 2, 2.5, 5, 10].map((k) => k * step).find((s) => (mx - mn) / s <= 5) || step * 10;
    for (let v = Math.ceil(mn / st) * st; v <= mx; v += st) ticks.push(v);
    const bw = Math.min(26, cw * 0.32);
    let svg = `<svg viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="Vendas previstas, pagamentos e saldo projetado por semana" style="display:block;font:12px Inter,sans-serif">`;
    for (const v of ticks) svg += `<line x1="${pl}" x2="${w - pr}" y1="${y(v)}" y2="${y(v)}" stroke="${v === 0 ? "#9a9db0" : "#e6e7ec"}"/><text x="${pl - 8}" y="${y(v) + 4}" text-anchor="end" fill="#5b5f6b">${(Math.abs(v) < 0.5 ? 0 : v / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 0 })} mil</text>`;
    W.forEach((x, i) => {
      const cx = pl + cw * i + cw / 2;
      svg += `<rect x="${cx - bw - 1}" y="${y(Math.max(x.ent, 0))}" width="${bw}" height="${Math.abs(y(0) - y(x.ent))}" fill="#000064" rx="2"><title>${rot(x)}: vendas previstas ${brl(x.ent)}</title></rect>`;
      svg += `<rect x="${cx + 1}" y="${y(Math.max(x.sai, 0))}" width="${bw}" height="${Math.abs(y(0) - y(x.sai))}" fill="#a3a5d6" rx="2"><title>${rot(x)}: a pagar ${brl(x.sai)}</title></rect>`;
      svg += `<text x="${cx}" y="${h - pb + 18}" text-anchor="middle" fill="#5b5f6b">${modo === "sem" ? ddmm(x.a) : nomeMes(x.a)}</text>`;
    });
    const pts = W.map((x, i) => `${pl + cw * i + cw / 2},${y(x.saldo)}`).join(" ");
    svg += `<polyline points="${pts}" fill="none" stroke="#1a7f4b" stroke-width="2.5"/>`;
    W.forEach((x, i) => {
      const cx = pl + cw * i + cw / 2, cy = y(x.saldo), neg = x.saldo < 0, cor = neg ? "#f14925" : "#1a7f4b";
      const txt = (x.saldo / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 0 }) + " mil";
      svg += `<circle cx="${cx}" cy="${cy}" r="4.5" fill="${cor}" stroke="#fff" stroke-width="1.5"><title>Saldo projetado ao fim de ${rot(x)}: ${brl(x.saldo)}</title></circle>`;
      svg += `<text x="${cx}" y="${neg ? cy + 18 : cy - 10}" text-anchor="middle" font-weight="600" fill="${cor}" paint-order="stroke" stroke="#fff" stroke-width="4" stroke-linejoin="round">${txt}</text>`;
    });
    svg += `<text x="${pl}" y="${h - 6}" fill="#5b5f6b">${modo === "sem" ? "semana iniciada em (segunda-feira)" : "mês"}</text></svg>`;
    return svg;
  }

  function render() {
    const R = calcular(), W = R.W;
    $("kSaldo").textContent = mil(R.saldo0);
    $("kEnt").textContent = mil(R.totE); $("kEntS").textContent = sim > 0 ? `venda mensal simulada ${brl(sim)}` : aj ? `previsão ${aj > 0 ? "+" : ""}${aj}%` : R.prev.fator ? `ano anterior × ${R.prev.fator.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} (tendência)` : "média dos últimos 90 dias";
    $("kSai").textContent = mil(R.totS); $("kSaiS").textContent = [W[0]?.vencidos ? `inclui ${brl(W[0].vencidos)} vencidos` : `até ${dmy(R.fim)}`, R.arFora ? `sem ${mil(R.arFora)} do AR` : comAR ? "com investimento do AR" : ""].filter(Boolean).join(" · ");
    $("kMin").textContent = mil(R.min.saldo); $("kMin").className = "num " + (R.min.saldo < 0 ? "neg" : "pos");
    $("kMinS").textContent = modo === "sem" ? `semana de ${dmy(R.min.a)}` : `fim de ${nomeMes(R.min.a)}`;
    const kN = (t, v, cls, sub) => { $("kNecT").textContent = t; $("kNec").textContent = v; $("kNec").className = "num " + cls; $("kNecS").textContent = sub; };
    if (R.aumento === null) kN("Vendas cobrem tudo?", "–", "", "sem vendas previstas");
    else if (R.aumento > 0) kN("Vendas precisam subir", "+" + (R.aumento * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + "%", "neg", `vender ${mil(R.totE * (1 + R.aumento))} no período (margem ${margem}%)`);
    else if (R.min.saldo < 0) kN("Falta caixa no caminho", mil(-R.min.saldo), "neg", `pior ${modo === "sem" ? "semana " + ddmm(R.min.a) : "mês " + nomeMes(R.min.a)}; no fim do período sobra ${mil(R.saldoFim)}`);
    else kN("Vendas cobrem tudo?", "Sim", "pos", `sobra ${mil(R.saldoFim)} no fim (margem ${margem}%)`);
    $("xBase").textContent = `Vendas do Volpe até ${dmy(ultVenda)} · projeção a partir de hoje (${dmy(hoje)}) · verificado no Volpe às ${ULT ? new Date(ULT).toLocaleTimeString("pt-BR") : "–"} · a tela se atualiza sozinha`;
    $("xChart").innerHTML = grafico(W);
    const td = (v, cls = "") => `<td class="${cls} ${v < 0 ? "neg" : ""}">${fmt(v)}</td>`;
    $("xTitG").textContent = modo === "sem" ? "Vendas × pagamentos por semana" : "Vendas × pagamentos por mês";
    $("xTitT").textContent = modo === "sem" ? "Semana a semana" : "Mês a mês";
    $("xTitS").textContent = modo === "sem" ? "Clique numa semana para ver o que vence nela." : "Clique num mês para ver o que vence nele. O mês atual conta a partir de hoje.";
    $("xTab").innerHTML = `<thead><tr><th>${modo === "sem" ? "Semana" : "Mês"}</th><th>Vendas previstas</th><th>A pagar</th><th>Resultado ${modo === "sem" ? "da semana" : "do mês"}</th><th>Saldo projetado</th><th></th></tr></thead><tbody>` +
      W.map((w, i) => {
        const res = w.ent - w.sai;
        let html = `<tr class="wk" data-i="${i}" style="cursor:pointer"><td><button class="link" data-i="${i}" aria-expanded="${aberta === i}">${modo === "sem" ? `${ddmm(w.a)} a ${ddmm(w.b)}` : nomeMes(w.a)}</button>${i === 0 && w.vencidos ? ' <span class="tag hot">+ vencidos</span>' : ""}</td>${td(w.ent)}${td(w.sai)}${td(res)}<td class="${w.saldo < 0 ? "neg" : ""}"><b>${fmt(w.saldo)}</b></td><td class="l">${w.saldo < 0 ? '<span class="tag hot">saldo negativo</span>' : res < 0 ? `<span class="tag warn">${modo === "sem" ? "semana" : "mês"} no vermelho</span>` : ""}</td></tr>`;
        if (aberta === i) html += `<tr><td colspan="6" class="l" style="background:var(--soft);white-space:normal;padding:14px">${detalhe(w, R.E)}</td></tr>`;
        return html;
      }).join("") +
      `</tbody><tfoot><tr><td>Total</td>${td(R.totE)}${td(R.totS)}${td(R.totE - R.totS)}<td></td><td></td></tr></tfoot>`;
  }

  function detalhe(w, E) {
    if (!w.itens.length) return '<p class="mute">Nada vence nesta semana.</p>';
    const it = w.itens, soma = (arr, e) => arr.reduce((a, t) => a + (!e || t.e === e ? valorTit(t) : 0), 0);
    const cab = (t) => `<thead><tr><th>${t}</th>${E.map((e) => `<th>${short(e)}</th>`).join("")}<th>Total</th></tr></thead>`;
    const linha = (rot, arr) => `<tr><td>${rot}</td>${E.map((e) => { const v = soma(arr, e); return `<td>${v ? fmt(v) : ""}</td>`; }).join("")}<td><b>${fmt(soma(arr))}</b></td></tr>`;
    const rod = `<tfoot><tr><td>Total</td>${E.map((e) => `<td>${fmt(soma(it, e))}</td>`).join("")}<td>${fmt(soma(it))}</td></tr></tfoot>`;
    let grupos;
    if (modo === "sem") grupos = [...new Set(it.map((t) => t.v))].sort().map((d) => [dmy(d) + (d < hoje ? ' <span class="tag hot">vencido</span>' : ""), it.filter((t) => t.v === d)]);
    else {
      grupos = []; const vencs = it.filter((t) => t.v < hoje);
      if (vencs.length) grupos.push(['Vencidos <span class="tag hot">em aberto</span>', vencs]);
      for (let a = segunda(w.a); a <= w.b; a = addD(a, 7)) { const s0 = a < w.a ? w.a : a, s1 = addD(a, 6) > w.b ? w.b : addD(a, 6); const arr = it.filter((t) => !vencs.includes(t) && t.v >= s0 && t.v <= s1); if (arr.length) grupos.push([`${ddmm(s0)} a ${ddmm(s1)}`, arr]); }
    }
    const segs = [...new Set(it.map((t) => t.s || "(sem segmento)"))].map((sg) => [sg, it.filter((t) => (t.s || "(sem segmento)") === sg)]).sort((x, y) => soma(y[1]) - soma(x[1]));
    const lista = it.slice().sort((x, y) => x.v.localeCompare(y.v) || valorTit(y) - valorTit(x));
    return `<div class="detw">
      <div class="card"><h3 style="margin:0 0 6px">${modo === "sem" ? "Por vencimento e empresa" : "Por semana e empresa"}</h3><div class="scroll"><table>${cab(modo === "sem" ? "Vencimento" : "Semana")}<tbody>${grupos.map(([r, arr]) => linha(r, arr)).join("")}</tbody>${rod}</table></div></div>
      <div class="card"><h3 style="margin:0 0 6px">Por segmento e empresa</h3><div class="scroll"><table>${cab("Segmento")}<tbody>${segs.map(([sg, arr]) => linha(esc(sg), arr)).join("")}</tbody>${rod}</table></div>
        <details class="v" style="margin-top:8px"><summary class="mute">Ver os ${lista.length} títulos</summary><div class="scroll"><table class="tit"><thead><tr><th>Venc.</th><th>Empresa</th><th class="l">Fornecedor</th><th class="l">Referência</th><th class="l">Segmento</th><th>Valor</th></tr></thead><tbody>${
          lista.map((t) => `<tr><td>${dmy(t.v)}</td><td class="l">${short(t.e)}</td><td class="wrapcell">${esc(t.f)}</td><td class="wrapcell">${esc(t.r)}</td><td class="l">${esc(t.s)}</td><td>${fmt(valorTit(t))}</td></tr>`).join("")}</tbody></table></div></details></div>
    </div>`;
  }

  $("xTab").addEventListener("click", (e) => { const tr = e.target.closest("tr.wk"); if (!tr) return; const i = +tr.dataset.i; aberta = aberta === i ? null : i; render(); });
  $("xEmp").onchange = (e) => { fEmp = e.target.value; render(); };
  const OPC = { sem: [[5, "Próximas 5 semanas"], [9, "Próximas 9 semanas"], [13, "Próximas 13 semanas"], [17, "Próximas 17 semanas"], [26, "Próximas 26 semanas"]], mes: [[3, "Próximos 3 meses"], [6, "Próximos 6 meses"], [12, "Próximos 12 meses"]] };
  const opcoes = () => { const cur = modo === "sem" ? semanas : meses; $("xSem").innerHTML = OPC[modo].map(([v, t]) => `<option value="${v}" ${v === cur ? "selected" : ""}>${t}</option>`).join(""); };
  opcoes();
  $("xSem").onchange = (e) => { if (modo === "sem") semanas = +e.target.value; else meses = +e.target.value; aberta = null; render(); };
  $("xModo").addEventListener("click", (e) => { const m = e.target.dataset.m; if (!m || m === modo) return; modo = m; aberta = null; for (const b of $("xModo").children) b.setAttribute("aria-pressed", b.dataset.m === m); opcoes(); render(); });
  const num = (id, set) => { $(id).addEventListener("change", (e) => { set(parse(e.target.value)); render(); }); };
  num("sAj", (v) => (aj = v)); num("sSim", (v) => (sim = v)); num("sMar", (v) => (margem = v)); num("sUsd", (v) => (usd = v)); num("sEur", (v) => (eur = v));
  $("sVenc").onchange = (e) => { comVenc = e.target.checked; render(); };
  $("sAR").onchange = (e) => { comAR = e.target.checked; render(); };
  $("xAtual").onclick = async () => { await carregar(); if (main.isConnected) render(); };

  const timer = setInterval(async () => {
    if (!main.isConnected) { clearInterval(timer); return; }
    const foco = document.activeElement;
    if (foco && main.contains(foco) && /INPUT|SELECT|TEXTAREA/.test(foco.tagName)) return;
    try {
      const alt = await status();
      if (alt && alt !== ALTER) await carregar();
      else { const [s, c] = await Promise.all([sb.from("saldos_bancarios").select("empresa,saldo"), sb.from("caixas_internos").select("empresa,saldo")]); SALDO = {}; for (const r of (s.data || []).concat(c.data || [])) SALDO[r.empresa] = (SALDO[r.empresa] || 0) + +r.saldo; }
      if (main.isConnected) render();
    } catch (e) {}
  }, 30000);

  try { await carregar(); } catch (e) { $("xBase").textContent = "Não foi possível carregar os dados: " + (e.message || e); return; }
  if (main.isConnected) render();
}
