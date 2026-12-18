import { sb, empresasVisiveis } from "./app.js?v=20261218133125";
import { CARD } from "./config.js?v=20261218133125";
import { $, esc, fmt, brl, mil, ymd, dmy, short, ehIntercompany, parcela, porTitulo } from "./util.js?v=20261218133125";
import { botaoCmt } from "./comentarios.js?v=20261218133125";
import { criarFixas } from "./contas_fixas.js?v=20261218133125";

/* Contas a pagar — como a página do BI: filtros de ano, mês e status (pendente / pago / todos).
   Pendentes vêm de titulos_pagar (valor original, sem juros de prorrogação);
   pagos vêm de titulos_pagos (valor efetivamente pago). Período pela data de vencimento. */

const MESES = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const addD = (s, n) => { const d = new Date(s + "T12:00:00"); d.setDate(d.getDate() + n); return ymd(d); };
const segunda = (s) => { const d = new Date(s + "T12:00:00"); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return ymd(d); };

export async function telaContas(main) {
  const EMPV = empresasVisiveis("contas");
  const hoje = ymd(new Date()), anoAt = +hoje.slice(0, 4), mesAt = +hoje.slice(5, 7);
  let ano = anoAt, mes = mesAt, status = "pend", fEmp = "ALL", busca = "", limite = 200, comInter = false, abertosCard = new Set();
  let PEND = [], PAGO = [], ALTER = null, ULT = null;

  const anos = []; for (let a = 2026; a <= anoAt + 6; a++) anos.push(a);
  main.innerHTML = `
<header class="band hero" style="padding-bottom:18px"><div class="wrap">
  <div class="top"><div><h1>Contas a pagar</h1><div class="mute">Por vencimento · pendentes, pagos ou tudo junto</div></div>
    <div class="filters">
      <label class="mute">Ano<br><select id="cAno">${anos.map((a) => `<option ${a === ano ? "selected" : ""}>${a}</option>`).join("")}</select></label>
      <label class="mute">Mês<br><select id="cMes"><option value="0">Todos</option>${MESES.map((m, i) => `<option value="${i + 1}" ${i + 1 === mes ? "selected" : ""}>${m}</option>`).join("")}</select></label>
      <label class="mute">Status<br><div class="seg3" id="cSt"><button data-s="pend" aria-pressed="true">Pendentes</button><button data-s="pago" aria-pressed="false">Pagos</button><button data-s="todos" aria-pressed="false">Todos</button></div></label>
      <label class="mute"><br><span class="chk2 hchk"><input type="checkbox" id="cInter"> Incluir intercompany<br>(QUIT DIV / DIV ENTRE UND)</span></label>
      <label class="mute">Empresa<br><select id="cEmp"><option value="ALL">Todas</option>${EMPV.map((e) => `<option value="${e[0]}">${e[1]}</option>`).join("")}</select></label>
    </div></div>
  <div class="kpis">
    <div class="card kpi"><div class="mute">Pendente</div><div class="num" id="kPend">–</div><div class="mute" id="kPendS"></div></div>
    <div class="card kpi"><div class="mute">Pago</div><div class="num" id="kPago">–</div><div class="mute" id="kPagoS"></div></div>
    <div class="card kpi"><div class="mute">Total do período</div><div class="num" id="kTot">–</div><div class="mute" id="kTotS"></div></div>
    <div class="card kpi"><div class="mute">Vencido e não pago</div><div class="num" id="kVenc">–</div><div class="mute" id="kVencS"></div></div>
  </div>
  <div class="mute" id="cBase" style="margin-top:10px">Carregando…</div>
</div></header>

<section class="band"><div class="wrap card"><h2 id="tPerT">Por mês e empresa</h2><div class="scroll"><table id="tPer"></table></div></div></section>
<section class="band" style="padding-top:0"><div class="wrap card"><h2>Por segmento e empresa</h2><div class="scroll"><table id="tSeg"></table></div></div></section>
<section class="band" style="padding-top:0"><div class="wrap card" id="cFixas"></div></section>

<section class="band" style="padding-top:0"><div class="wrap card">
  <div class="ahead"><h2>Títulos</h2><input id="cBusca" placeholder="Buscar fornecedor, referência ou segmento" style="width:min(380px,100%)" aria-label="Buscar"></div>
  <div class="scroll" style="margin-top:10px"><table class="tit" id="tLista"></table></div>
  <div class="bar" id="cMais"></div>
</div></section>`;

  const fixas = criarFixas($("cFixas"));
  const per = () => {
    if (mes) { const ini = `${ano}-${String(mes).padStart(2, "0")}-01`; const fim = ymd(new Date(ano, mes, 0)); return [ini, fim]; }
    return [`${ano}-01-01`, `${ano}-12-31`];
  };
  async function todas(tab, cols, ini, fim) {
    const out = [];
    for (let i = 0; ; i += 1000) {
      const { data, error } = await sb.from(tab).select(cols).gte("vencimento", ini).lte("vencimento", fim).order("vencimento").order(tab === "titulos_pagos" ? "rateio_id" : "id").range(i, i + 999);
      if (error) throw error; out.push(...data); if (data.length < 1000) break;
    }
    return out;
  }
  async function status_() {
    const { data } = await sb.from("sincronizacao_status").select("verificado_em,alterado_em").maybeSingle();
    ULT = data?.verificado_em || ULT; return data?.alterado_em || null;
  }
  async function carregar() {
    $("cBase").textContent = "Carregando…";
    const [ini, fim] = per();
    ALTER = await status_().catch(() => null);
    const [a, b] = await Promise.all([
      todas("titulos_pagar", "id,volpe_id,vencimento,empresa,seg_pai,segmento,seg_cod,tipo_doc,documento,fornecedor,referencia,valor", ini, fim),
      todas("titulos_pagos", "rateio_id,volpe_id,vencimento,pagamento,empresa,seg_pai,segmento,seg_cod,tipo_doc,documento,fornecedor,referencia,valor,valor_pago", ini, fim),
    ]);
    PEND = a.map((t) => ({ ic: ehIntercompany(t.referencia), st: "pend", id: t.volpe_id, d: t.tipo_doc || "", pc: parcela(t.documento), v: t.vencimento, p: null, e: t.empresa, s: t.seg_pai || "(sem segmento)", sg: t.segmento || "", sc: String(t.seg_cod || "").trim(), f: t.fornecedor || "", r: t.referencia || "", x: +t.valor, xo: +t.valor }));
    PAGO = b.map((t) => ({ ic: ehIntercompany(t.referencia), st: "pago", id: t.volpe_id, d: t.tipo_doc || "", pc: parcela(t.documento), v: t.vencimento, p: t.pagamento, e: t.empresa, s: t.seg_pai || "(sem segmento)", sg: t.segmento || "", sc: String(t.seg_cod || "").trim(), f: t.fornecedor || "", r: t.referencia || "", x: +(t.valor_pago || t.valor), xo: +t.valor }));
  }

  function render() {
    const E = fEmp === "ALL" ? EMPV.map((e) => e[0]) : [fEmp];
    const inE = (t) => E.includes(t.e) && (comInter || !t.ic);
    const P = PEND.filter(inE), G = PAGO.filter(inE);
    const L = status === "pend" ? P : status === "pago" ? G : P.concat(G);
    const soma = (arr, e) => arr.reduce((a, t) => a + (!e || t.e === e ? t.x : 0), 0);
    const nTit = (arr) => new Set(arr.map((t) => t.id)).size;
    const V = P.filter((t) => t.v < hoje);
    $("kPend").textContent = mil(soma(P)); $("kPendS").textContent = `${nTit(P)} títulos em aberto`;
    $("kPago").textContent = mil(soma(G)); $("kPagoS").textContent = `${nTit(G)} títulos pagos`;
    $("kTot").textContent = mil(soma(P) + soma(G)); $("kTotS").textContent = soma(P) + soma(G) > 0 ? `${Math.round(soma(G) / (soma(P) + soma(G)) * 100)}% já pago` : "";
    $("kVenc").textContent = mil(soma(V)); $("kVenc").className = "num " + (soma(V) > 0 ? "neg" : "pos"); $("kVencS").textContent = V.length ? `${nTit(V)} títulos · falta baixar ou pagar` : "nada vencido em aberto";
    const nomeSt = status === "pend" ? "pendentes" : status === "pago" ? "pagos" : "pendentes + pagos";
    $("cBase").textContent = `Mostrando ${nomeSt} com vencimento em ${mes ? MESES[mes - 1] + "/" + ano : ano} · pagos pelo valor efetivamente pago · verificado no Volpe às ${ULT ? new Date(ULT).toLocaleTimeString("pt-BR") : "–"} · atualiza sozinho`;

    const cab = (t) => `<thead><tr><th>${t}</th>${E.map((e) => `<th>${short(e)}</th>`).join("")}<th>Total</th></tr></thead>`;
    const linha = (rot, arr) => `<tr><td>${rot}</td>${E.map((e) => { const v = soma(arr, e); return `<td>${v ? fmt(v) : ""}</td>`; }).join("")}<td><b>${fmt(soma(arr))}</b></td></tr>`;
    const rod = `<tfoot><tr><td>Total</td>${E.map((e) => `<td>${fmt(soma(L, e))}</td>`).join("")}<td>${fmt(soma(L))}</td></tr></tfoot>`;
    // por mês (ano inteiro) ou por semana (mês escolhido)
    let grupos;
    if (mes) {
      const [ini, fim] = per(); grupos = [];
      for (let a = segunda(ini); a <= fim; a = addD(a, 7)) {
        const s0 = a < ini ? ini : a, s1 = addD(a, 6) > fim ? fim : addD(a, 6);
        grupos.push([`${dmy(s0).slice(0, 5)} a ${dmy(s1).slice(0, 5)}`, L.filter((t) => t.v >= s0 && t.v <= s1)]);
      }
      $("tPerT").textContent = "Por semana e empresa";
    } else {
      grupos = MESES.map((m, i) => [m, L.filter((t) => +t.v.slice(5, 7) === i + 1)]).filter((g) => g[1].length);
      $("tPerT").textContent = "Por mês e empresa";
    }
    $("tPer").innerHTML = L.length ? cab(mes ? "Semana" : "Mês") + `<tbody>${grupos.map(([r, arr]) => linha(r, arr)).join("")}</tbody>` + rod : `<tbody><tr><td class="mute">Nada no período.</td></tr></tbody>`;
    const segs = [...new Set(L.map((t) => t.s))].map((sg) => [sg, L.filter((t) => t.s === sg)]).sort((x, y) => soma(y[1]) - soma(x[1]));
    fixas.render({ L, E, comInter, ano, mes, hoje }).catch((e) => { $("fxBase").textContent = "Não foi possível montar a análise: " + (e.message || e); });
    $("tSeg").innerHTML = L.length ? cab("Segmento") + `<tbody>${segs.map(([sg, arr]) => linha(esc(sg), arr)).join("")}</tbody>` + rod : `<tbody><tr><td class="mute">Nada no período.</td></tr></tbody>`;

    const q = busca.trim().toUpperCase();
    const F = (q ? L.filter((t) => (t.f + " " + t.r + " " + t.s + " " + (t.pc?.txt || "")).toUpperCase().includes(q)) : L).slice().sort((x, y) => x.v.localeCompare(y.v) || y.x - x.x);
    // cartões: um item por fatura (cartão + vencimento + situação; empresas juntas), com os lançamentos recolhidos
    const itens = [], faturas = {};
    for (const t of porTitulo(F)) {
      if (!CARD[t.d]) { itens.push({ t }); continue; }
      const k = [t.d, t.v, t.st].join("|"); // fatura = cartão + vencimento (todas as empresas juntas)
      if (!faturas[k]) { faturas[k] = { k, d: t.d, v: t.v, e: t.e, st: t.st, p: t.p, x: 0, L: [] }; itens.push({ c: faturas[k] }); }
      faturas[k].x += t.x; faturas[k].L.push(t); if (t.p && (!faturas[k].p || t.p > faturas[k].p)) faturas[k].p = t.p;
    }
    itens.sort((x, y) => (x.t || x.c).v.localeCompare((y.t || y.c).v) || (y.t || y.c).x - (x.t || x.c).x);
    const sit = (o) => (o.st === "pago" ? '<span class="tag ok">pago</span>' : o.v < hoje ? '<span class="tag hot">vencido</span>' : '<span class="tag">pendente</span>');
    const linhaT = (t, sub) => `<tr${sub ? ' class="subcard"' : ""}><td>${sub ? "" : sit(t)}</td><td>${dmy(t.v)}</td><td>${t.p ? dmy(t.p) : ""}</td><td class="l">${short(t.e)}</td><td class="wrapcell">${esc(t.f)}</td><td class="wrapcell">${esc(t.r)}</td><td class="${t.pc?.ref ? "mute" : ""}">${t.pc ? t.pc.txt : ""}</td><td class="l">${esc(t.s)}</td><td title="${t.st === "pago" && Math.abs(t.x - t.xo) > 0.01 ? "valor original " + brl(t.xo) : ""}">${fmt(t.x)}</td><td>${t.st === "pend" && t.id ? botaoCmt("contas", t) : ""}</td></tr>`;
    $("tLista").innerHTML = `<thead><tr><th>Situação</th><th>Venc.</th><th>Pagamento</th><th>Empresa</th><th class="l">Fornecedor</th><th class="l">Referência</th><th>Parcela</th><th class="l">Segmento</th><th>Valor</th><th></th></tr></thead><tbody>` +
      itens.slice(0, limite).map((it) => {
        if (it.t) return linhaT(it.t);
        const c = it.c, ab = abertosCard.has(c.k);
        return `<tr class="cardrow" data-k="${esc(c.k)}" style="cursor:pointer"><td>${sit(c)}</td><td>${dmy(c.v)}</td><td>${c.p ? dmy(c.p) : ""}</td><td class="l">${(() => { const es = [...new Set(c.L.map((t) => t.e))]; return es.length > 1 ? `<span title="${esc(es.map(short).join(", "))}">${es.join(" · ")}</span>` : short(es[0]); })()}</td><td class="l" colspan="4"><button class="link">${ab ? "▾" : "▸"} ${esc(CARD[c.d])}</button> <span class="mute">· ${c.L.length} lançamento${c.L.length > 1 ? "s" : ""}</span></td><td><b>${fmt(c.x)}</b></td><td></td></tr>` +
          (ab ? c.L.slice().sort((x, y) => y.x - x.x).map((t) => linhaT(t, true)).join("") : "");
      }).join("") +
      `</tbody><tfoot><tr><td colspan="8">${F.length} lançamentos${q ? " encontrados" : ""}${Object.keys(faturas).length ? ` · ${Object.keys(faturas).length} faturas de cartão agrupadas` : ""}</td><td>${fmt(soma(F))}</td><td></td></tr></tfoot>`;
    $("cMais").innerHTML = itens.length > limite ? `<button id="bMais">Mostrar mais (${itens.length - limite} restantes)</button>` : "";
    if ($("bMais")) $("bMais").onclick = () => { limite += 500; render(); };
  }

  $("tLista").addEventListener("click", (e) => { const tr = e.target.closest("tr.cardrow"); if (!tr) return; const k = tr.dataset.k; abertosCard.has(k) ? abertosCard.delete(k) : abertosCard.add(k); render(); });
  const recarregar = async () => { limite = 200; try { await carregar(); } catch (e) { $("cBase").textContent = "Não foi possível carregar: " + (e.message || e); return; } if (main.isConnected) render(); };
  $("cAno").onchange = (e) => { ano = +e.target.value; recarregar(); };
  $("cMes").onchange = (e) => { mes = +e.target.value; recarregar(); };
  $("cEmp").onchange = (e) => { fEmp = e.target.value; render(); };
  $("cInter").onchange = (e) => { comInter = e.target.checked; render(); };
  $("cSt").addEventListener("click", (e) => { const s = e.target.dataset.s; if (!s) return; status = s; for (const b of $("cSt").children) b.setAttribute("aria-pressed", b.dataset.s === s); limite = 200; render(); });
  let tBusca; $("cBusca").addEventListener("input", (e) => { clearTimeout(tBusca); tBusca = setTimeout(() => { busca = e.target.value; limite = 200; render(); }, 250); });

  const timer = setInterval(async () => {
    if (!main.isConnected) { clearInterval(timer); return; }
    const foco = document.activeElement;
    if (foco && main.contains(foco) && /INPUT|SELECT|TEXTAREA/.test(foco.tagName)) return;
    try { const alt = await status_(); if (alt && alt !== ALTER) await carregar(); if (main.isConnected) render(); } catch (e) {}
  }, 30000);

  await recarregar();
}
