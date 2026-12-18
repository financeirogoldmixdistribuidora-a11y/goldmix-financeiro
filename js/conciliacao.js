import { sb, ctx, podeVer, podeEditar, podeExportar, VER_COMO } from "./app.js?v=20261218104428";
import { $, esc, fmt, brl, ymd, dmy, when } from "./util.js?v=20261218104428";
import { norm, dig, lerExtratoItau, linhasPlanilha, indicePagadores, casar, dataISO } from "./conciliacao_casar.js?v=20261218104428";

/* Conciliação bancária (SQL 56) — substitui o sistema da Letícia. 1ª versão: Itaú, recebimentos por Pix.
   Banco = Excel "extrato a receber" do Itaú importado aqui · Sistema = movimentos da conta no Volpe (sincronização).
   Abas: Painel (calendário conta × dia) · Recebimentos do dia (banco × sistema, ligações e fechamento) · Pagadores (mapeamento) · Importações. */

const UN = { FOR: "Fortaleza", BEL: "Belém", NAT: "Natal", LAB: "Next Lab" };
const ORDEM = ["FOR", "NAT", "BEL", "LAB"];
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const addDia = (d, n) => { const x = new Date(d + "T12:00:00"); x.setDate(x.getDate() + n); return ymd(x); };
const dm = (d) => d.slice(8, 10) + "/" + d.slice(5, 7);
const cent = (v) => Math.round((+v || 0) * 100);

export const veConciliacao = () => ctx.perfil.admin || podeVer("conciliacao");

export async function telaConciliacao(main) {
  const hoje = ymd(new Date());
  const qs = new URLSearchParams(location.hash.split("?")[1] || "");
  let CONTAS = [], PAG = [], IDX = null, aba = qs.get("aba") || "dia", conta = qs.get("conta") || "", dia = qs.get("dia") || addDia(hoje, -1), mes = (qs.get("dia") || hoje).slice(0, 7);
  let B = [], V = [], VO = [], LIG = [], FECH = null, SALDO = null, RES = null, docSel = null, selB = new Set(), selV = new Set(), busca = "", fPag = "", NOMES = new Map();
  const edita = (c = conta) => !VER_COMO && (ctx.perfil.admin || podeEditar("conciliacao", CONTAS.find((x) => x.codigo === c)?.empresa));
  const editaAlgum = () => !VER_COMO && (ctx.perfil.admin || podeEditar("conciliacao"));
  const nomeConta = (c) => { const x = CONTAS.find((k) => k.codigo === c); return x ? `${x.banco} ${UN[x.empresa] || x.empresa}` : c; };

  main.innerHTML = `
<header class="band hero" style="padding-bottom:18px"><div class="wrap">
  <div class="top"><div><h1>Conciliação bancária</h1><div class="mute">Banco (Excel do Itaú) × Sistema (Volpe) · mapeamento de pagadores</div></div>
    <div class="filters"><div id="cFil" style="display:contents"></div></div></div>
  <div class="kpis" id="cKpis"></div>
</div></header>
<section class="band"><div class="wrap">
  <div class="abas" role="tablist" id="cAbas">
    <button role="tab" data-a="painel">Painel</button><button role="tab" data-a="dia">Recebimentos do dia</button>
    <button role="tab" data-a="pag">Pagadores</button><button role="tab" data-a="imp">Importações</button>
  </div>
  <div id="cCorpo"><div class="card mute">Carregando…</div></div>
</div></section>
<input type="file" id="cArq" accept=".xlsx,.xls,.csv" hidden><input type="file" id="cArqMap" accept=".xlsx,.xls,.csv" hidden>
<div class="ov" id="cOv"><div class="pane" id="cPane" role="dialog" aria-modal="true"></div></div>`;

  /* ---------- carga ---------- */
  async function pagina(tab, cols, ord, filtro) {
    const out = [];
    for (let i = 0; ; i += 1000) {
      let q = sb.from(tab).select(cols).order(ord).range(i, i + 999); if (filtro) q = filtro(q);
      const { data, error } = await q; if (error) throw error;
      out.push(...data); if (data.length < 1000) break;
    }
    return out;
  }
  async function carregarBase() {
    const { data, error } = await sb.from("conc_contas").select("*").eq("ativa", true);
    if (error) { $("cCorpo").innerHTML = `<div class="card"><p class="mute">A conciliação precisa do SQL 56 rodado no Supabase.</p><code>${esc(error.message)}</code></div>`; throw error; }
    CONTAS = data.filter((c) => ctx.perfil.admin || podeVer("conciliacao", c.empresa)).sort((a, b) => ORDEM.indexOf(a.empresa) - ORDEM.indexOf(b.empresa));
    if (!CONTAS.find((c) => c.codigo === conta)) conta = CONTAS[0]?.codigo || "";
    await carregarPagadores();
  }
  async function carregarPagadores() { PAG = await pagina("conc_pagadores", "*", "id"); IDX = indicePagadores(PAG); }
  async function carregarDia() {
    const [b, v, vo, l, f, s] = await Promise.all([
      pagina("conc_banco", "*", "id", (q) => q.eq("conta", conta).eq("data", dia)),
      pagina("conc_volpe", "*", "id", (q) => q.eq("conta", conta).eq("data", dia).eq("movto", "C")),
      // para os avisos: mesma conta em dias próximos e outras contas no mesmo dia
      pagina("conc_volpe", "id,conta,data,valor,cliente,cliente_nome,razao,cnpj", "id", (q) => q.eq("movto", "C").gte("data", addDia(dia, -5)).lte("data", addDia(dia, 5)).in("conta", CONTAS.map((c) => c.codigo))),
      pagina("conc_vinculos", "*", "id", (q) => q.eq("conta", conta).gte("data", addDia(dia, -5)).lte("data", addDia(dia, 5))),
      sb.from("conc_dias").select("*").eq("conta", conta).eq("data", dia).maybeSingle(),
      sb.from("conc_volpe_saldo").select("saldo,sincronizado_em").eq("conta", conta).eq("data", dia).maybeSingle(),
    ]);
    B = b; V = v; LIG = l.filter((x) => x.data === dia); FECH = f.data; SALDO = s.data;
    const ligadosOutros = new Set(l.flatMap((x) => x.volpe_ids));
    VO = vo.filter((x) => !(x.conta === conta && x.data === dia) && !ligadosOutros.has(x.id));
    const ids = [...new Set([...LIG.map((x) => x.por), FECH?.por].filter(Boolean))];
    if (ids.length) { const { data: n } = await sb.rpc("nomes_usuarios"); NOMES = new Map((n || []).map((u) => [u.id, u.nome])); }
  }

  /* ---------- filtros do topo ---------- */
  function filtros() {
    const sel = `<label class="mute">Conta<br><select id="cConta">${CONTAS.map((c) => `<option value="${c.codigo}" ${c.codigo === conta ? "selected" : ""}>${esc(nomeConta(c.codigo))} · ${esc(c.codigo)}</option>`).join("")}</select></label>`;
    $("cFil").innerHTML = aba === "dia" ? `${sel}<label class="mute">Dia<br><span style="display:flex;gap:4px"><button type="button" id="cAnt" aria-label="Dia anterior">‹</button><input type="date" id="cDia" value="${dia}"><button type="button" id="cProx" aria-label="Próximo dia">›</button></span></label>`
      : aba === "painel" ? `<label class="mute">Mês<br><input type="month" id="cMes" value="${mes}"></label>` : "";
    if ($("cConta")) $("cConta").onchange = (e) => { conta = e.target.value; mudar(); };
    if ($("cDia")) { $("cDia").onchange = (e) => { if (e.target.value) { dia = e.target.value; mudar(); } }; $("cAnt").onclick = () => { dia = addDia(dia, -1); mudar(); }; $("cProx").onclick = () => { dia = addDia(dia, 1); mudar(); }; }
    if ($("cMes")) $("cMes").onchange = (e) => { if (e.target.value) { mes = e.target.value; mudar(); } };
  }
  function abas() { for (const b of $("cAbas").querySelectorAll("button")) b.setAttribute("aria-selected", b.dataset.a === aba); }
  $("cAbas").onclick = (e) => { const b = e.target.closest("button[data-a]"); if (b) { aba = b.dataset.a; mudar(); } };
  async function mudar() {
    selB.clear(); selV.clear(); abas(); filtros(); $("cKpis").innerHTML = "";
    $("cCorpo").innerHTML = '<div class="card mute">Carregando…</div>';
    try {
      if (aba === "painel") await telaPainel();
      else if (aba === "dia") { await carregarDia(); telaDia(); }
      else if (aba === "pag") telaPag();
      else await telaImp();
    } catch (e) { $("cCorpo").innerHTML = `<div class="card"><p class="msg err">${esc(e.message || e)}</p></div>`; }
  }

  /* ---------- Painel: calendário conta × dia ---------- */
  async function telaPainel() {
    const [y, m] = mes.split("-").map(Number), ini = `${mes}-01`, fim = ymd(new Date(y, m, 0)), nd = new Date(y, m, 0).getDate();
    const [{ data: r, error }, dias] = await Promise.all([sb.rpc("conc_resumo", { p_ini: ini, p_fim: fim }), pagina("conc_dias", "*", "data", (q) => q.gte("data", ini).lte("data", fim))]);
    if (error) throw error;
    const R = new Map(r.map((x) => [x.conta + x.data.slice(0, 10), x])), D = new Map(dias.map((x) => [x.conta + x.data, x]));
    const sit = (c, d) => {
      const f = D.get(c + d), x = R.get(c + d), tem = x && (x.banco_n || x.volpe_n);
      if (f) return f.status === "ok" ? ["ok", "✓", "Conciliado"] : ["div", "!", "Divergência justificada: " + (f.justificativa || "")];
      if (d > hoje) return ["fut", "", "Futuro"];
      if (!tem) return ["sem", "·", "Sem movimento"];
      if (!x.banco_n) return ["pend", "⏱", `Falta importar o extrato do banco (${x.volpe_n} lançamento(s) no Volpe)`];
      return ["pend", "⏱", `Pendente: banco ${x.banco_lig}/${x.banco_n} ligados · Volpe ${x.volpe_lig}/${x.volpe_n}`];
    };
    const cards = CONTAS.map((c) => {
      const pend = Array.from({ length: nd }, (_, i) => `${mes}-${String(i + 1).padStart(2, "0")}`).filter((d) => sit(c.codigo, d)[0] === "pend").length;
      let ate = null; for (let i = 1; i <= nd; i++) { const d = `${mes}-${String(i).padStart(2, "0")}`, s = sit(c.codigo, d)[0]; if (s === "ok" || s === "div" || s === "sem") { if (s !== "sem") ate = d; } else break; }
      return `<div class="card kpi"><div class="mute">${esc(nomeConta(c.codigo))}</div><div class="num" style="color:var(${pend ? "--hot" : "--ok"})">${pend ? `Faltam ${pend} dia${pend > 1 ? "s" : ""}` : "Em dia"}</div><div class="mute">${ate ? "fechado até " + dmy(ate) : "nenhum dia fechado no mês"}</div></div>`;
    });
    $("cKpis").innerHTML = cards.join("");
    const cab = Array.from({ length: nd }, (_, i) => { const d = `${mes}-${String(i + 1).padStart(2, "0")}`; return `<th class="${d === hoje ? "chj" : ""}">${i + 1}</th>`; }).join("");
    const lin = CONTAS.map((c) => `<tr><td><b>${esc(UN[c.empresa] || c.empresa)}</b> <span class="mute">${esc(c.codigo)}</span></td>${Array.from({ length: nd }, (_, i) => {
      const d = `${mes}-${String(i + 1).padStart(2, "0")}`, [k, t, tit] = sit(c.codigo, d);
      return `<td class="${d === hoje ? "chj" : ""}"><button type="button" class="ccel c-${k}" data-c="${c.codigo}" data-d="${d}" title="${esc(dmy(d) + " · " + tit)}" aria-label="${esc(dmy(d) + " " + tit)}">${t}</button></td>`;
    }).join("")}</tr>`).join("");
    $("cCorpo").innerHTML = `<div class="card"><div class="top" style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px"><h2>${MESES[m - 1]} de ${y}</h2>
      <div class="mute"><span class="ccel c-ok">✓</span> Conciliado · <span class="ccel c-div">!</span> Divergência justificada · <span class="ccel c-pend">⏱</span> Pendente · <span class="ccel c-sem">·</span> Sem movimento</div></div>
      <div class="scroll"><table class="nosort ccal"><thead><tr><th>Conta</th>${cab}</tr></thead><tbody>${lin}</tbody></table></div>
      <p class="mute">Clique num dia para abrir os recebimentos. "Pendente" = há Pix no banco ou entradas no Volpe ainda sem fechar o dia.</p></div>`;
    $("cCorpo").querySelector("table").onclick = (e) => { const b = e.target.closest("button[data-d]"); if (b) { conta = b.dataset.c; dia = b.dataset.d; aba = "dia"; mudar(); } };
  }

  /* ---------- Recebimentos do dia ---------- */
  function estado() {
    const ligB = new Map(), ligV = new Map();
    for (const l of LIG) { for (const i of l.banco_ids) ligB.set(i, l); for (const i of l.volpe_ids) ligV.set(i, l); }
    const r = casar({ banco: B.filter((b) => !ligB.has(b.id)), volpe: V.filter((v) => !ligV.has(v.id)), idx: IDX, volpeOutros: VO, contaNome: nomeConta });
    const sugB = new Map(), sugV = new Map();
    r.sug.forEach((s, i) => { s.i = i; s.b.forEach((x) => sugB.set(x, s)); s.v.forEach((x) => sugV.set(x, s)); });
    return { ligB, ligV, sug: r.sug, sugB, sugV, avisos: r.avisos };
  }
  function telaDia() {
    if (!conta) { $("cCorpo").innerHTML = '<div class="card mute">Nenhuma conta liberada para você na conciliação.</div>'; return; }
    const E = estado(), ED = edita() && !FECH;
    const docs = [...new Set(V.map((v) => v.documento || "–"))].sort();
    if (docSel === null) { let s = null; try { s = JSON.parse(localStorage.getItem("conc_docs") || "null"); } catch {} docSel = new Set(s && s.length ? s : docs.includes("PI") ? ["PI"] : docs); }
    const Vf = V.filter((v) => docSel.has(v.documento || "–") || E.ligV.has(v.id));
    const bt = B.reduce((s, b) => s + +b.valor, 0), vt = Vf.reduce((s, v) => s + +v.valor, 0);
    const soV = Vf.filter((v) => !E.ligV.has(v.id) && !E.sugV.has(v.id)).reduce((s, v) => s + +v.valor, 0);
    const soB = B.filter((b) => !E.ligB.has(b.id) && !E.sugB.has(b.id)).reduce((s, b) => s + +b.valor, 0);
    const k = (t, v, s, cor = "") => `<div class="card kpi"><div class="mute">${t}</div><div class="num" ${cor ? `style="color:var(${cor})"` : ""}>${v}</div><div class="mute">${s}</div></div>`;
    $("cKpis").innerHTML = k("Banco (Pix)", brl(bt), `${B.length} recebimento(s) importado(s)`) + k("Sistema (Volpe)", brl(vt), `${Vf.length} entrada(s)${SALDO ? " · saldo Volpe " + brl(+SALDO.saldo) : ""}`)
      + k("Diferença", brl(bt - vt), Math.abs(bt - vt) < 0.005 ? "banco e sistema batem" : "banco − sistema", Math.abs(bt - vt) < 0.005 ? "--ok" : "--hot")
      + k("Só no banco · só no Volpe", `${brl(soB)}`, `${brl(soV)} só no Volpe`, soB || soV ? "--hot" : "--ok");
    const nSug = E.sug.filter((s) => s.forca === "mapa").length, nVal = E.sug.filter((s) => s.forca === "valor").length;
    const fechado = FECH ? `<div class="cfech ${FECH.status === "ok" ? "ok" : "div"}"><b>${FECH.status === "ok" ? "✓ Dia conciliado" : "! Fechado com divergência justificada"}</b> por ${esc(NOMES.get(FECH.por) || "–")} em ${when(FECH.em)}${FECH.justificativa ? ` · <i>${esc(FECH.justificativa)}</i>` : ""} ${edita() ? '<button type="button" id="cReabrir">Reabrir dia</button>' : ""}</div>` : "";
    const q = norm(busca);
    const okB = (b) => !q || norm(b.nome).includes(q) || dig(b.doc).includes(dig(q) || "@") || fmt(b.valor).includes(busca);
    const okV = (v) => !q || norm(v.cliente_nome).includes(q) || norm(v.razao).includes(q) || String(v.cliente).includes(q) || norm(v.referencia).includes(q) || fmt(v.valor).includes(busca);
    const situ = (lig, sug) => lig ? `<button type="button" class="tag ok" data-desf="${lig.id}" title="${lig.tipo === "auto" ? "Ligado pela sugestão" : "Ligado à mão"}${lig.obs ? " · " + esc(lig.obs) : ""}${ED ? " · clique para desfazer" : ""}" ${ED ? "" : "disabled"}>OK</button>`
      : sug ? `<span class="tag ${sug.forca === "mapa" ? "csug" : "warn"}" title="${esc(sug.motivo)}">${sug.forca === "mapa" ? "Sugerido" : "Confira"}</span>` : '<span class="mute">—</span>';
    const grupo = (lig, sug) => (lig ? "l" + lig.id : sug ? "s" + sug.i : "");
    const ordem = (lig, sug) => (lig ? 2 : sug ? 1 : 0); // pendentes no alto
    const linB = B.filter(okB).sort((a, b) => ordem(E.ligB.get(a.id), E.sugB.get(a.id)) - ordem(E.ligB.get(b.id), E.sugB.get(b.id)) || (a.hora || "").localeCompare(b.hora || "")).map((b) => {
      const lig = E.ligB.get(b.id), sug = E.sugB.get(b.id), av = !lig && !sug ? E.avisos.get(b.id) : null;
      return `<tr data-g="${grupo(lig, sug)}" class="${lig ? "clig" : ""}"><td>${ED && !lig ? `<input type="checkbox" data-sb="${b.id}" ${selB.has(b.id) ? "checked" : ""} aria-label="Selecionar">` : ""}</td>
        <td class="cnome"><div>${esc(b.nome)}</div><div class="mute">${esc(b.tipo || "")} ${esc(b.hora || "")}${b.doc ? " · " + esc(fmtDoc(b.doc)) : ""}</div>${av ? `<div class="cav">${esc(av)}</div>` : ""}</td>
        <td>${fmt(b.valor)}</td><td>${situ(lig, sug)}</td></tr>`;
    }).join("");
    const linV = Vf.filter(okV).sort((a, b) => ordem(E.ligV.get(a.id), E.sugV.get(a.id)) - ordem(E.ligV.get(b.id), E.sugV.get(b.id)) || (a.cliente_nome || "").localeCompare(b.cliente_nome || "")).map((v) => {
      const lig = E.ligV.get(v.id), sug = E.sugV.get(v.id);
      return `<tr data-g="${grupo(lig, sug)}" class="${lig ? "clig" : ""}"><td>${ED && !lig ? `<input type="checkbox" data-sv="${v.id}" ${selV.has(v.id) ? "checked" : ""} aria-label="Selecionar">` : ""}</td>
        <td class="cnome"><div>${esc(v.cliente_nome || v.razao || "–")} <span class="mute">${v.cliente ?? ""}</span></div><div class="mute">${esc(v.documento || "")} ${esc(v.referencia || "")}</div></td>
        <td>${fmt(v.valor)}</td><td>${situ(lig, sug)}</td></tr>`;
    }).join("");
    $("cCorpo").innerHTML = `${fechado}
<div class="card">
  <div class="bar" style="margin-top:0">
    ${edita() ? '<button type="button" class="pri" id="cImp">Importar extrato do Itaú</button>' : ""}
    ${ED ? `<button type="button" id="cConc" ${nSug || nVal ? "" : "disabled"}>Conciliar sugeridos (${nSug})</button>` : ""}
    ${ED && nVal ? `<label class="mute" title="Mesmo valor dos dois lados, mas o pagador não está mapeado"><input type="checkbox" id="cIncVal"> incluir ${nVal} "Confira"</label>` : ""}
    ${ED ? '<button type="button" id="cLigar">Ligar selecionados</button>' : ""}
    ${ED ? '<button type="button" id="cFechar">Fechar o dia</button>' : ""}
    <input type="search" id="cBusca" placeholder="Buscar nome, CPF/CNPJ, valor" value="${esc(busca)}" style="flex:1;min-width:180px">
    ${podeExportar() ? '<button type="button" id="cExp" data-exp>Exportar</button>' : ""}
  </div>
  <div class="chips" id="cDocs" title="Tipos de documento do Volpe que entram no lado Sistema">${docs.map((d) => `<button type="button" data-doc="${esc(d)}" aria-pressed="${docSel.has(d)}">${esc(d)} <span class="cnt">${V.filter((v) => (v.documento || "–") === d).length}</span></button>`).join("")}</div>
  <div class="msg" id="cMsg">${!B.length ? "Nenhum Pix do banco importado para este dia. Baixe no Itaú o Excel do “extrato a receber” e clique em Importar." : ""}${!V.length ? " Nenhuma entrada no Volpe nesta conta e dia (ou a sincronização ainda não trouxe — use ↻ Atualizar agora)." : ""}</div>
  <div class="csplit">
    <div><h3 class="cbco">BANCO · ${B.length}</h3><div class="scroll"><table id="cTabB"><thead><tr><th></th><th>Pagador</th><th>Valor</th><th>Situação</th></tr></thead><tbody>${linB || '<tr><td colspan="4" class="mute">—</td></tr>'}</tbody></table></div></div>
    <div><h3 class="csis">SISTEMA · ${Vf.length}</h3><div class="scroll"><table id="cTabV"><thead><tr><th></th><th>Cliente (Volpe)</th><th>Valor</th><th>Situação</th></tr></thead><tbody>${linV || '<tr><td colspan="4" class="mute">—</td></tr>'}</tbody></table></div></div>
  </div>
  <div class="mute" style="margin-top:8px">Selecionado: banco <b id="cSelB">R$ 0,00</b> · sistema <b id="cSelV">R$ 0,00</b></div>
</div>`;
    ligarDia(E);
  }
  const fmtDoc = (d) => (d.length === 11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4") : d.length === 14 ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5") : d);
  function somaSel() {
    $("cSelB").textContent = brl(B.filter((b) => selB.has(b.id)).reduce((s, b) => s + +b.valor, 0));
    $("cSelV").textContent = brl(V.filter((v) => selV.has(v.id)).reduce((s, v) => s + +v.valor, 0));
  }
  function ligarDia(E) {
    const msg = (t, err) => { $("cMsg").className = "msg" + (err ? " err" : ""); $("cMsg").textContent = t; };
    if ($("cImp")) $("cImp").onclick = () => $("cArq").click();
    if ($("cReabrir")) $("cReabrir").onclick = async () => { if (!confirm("Reabrir este dia? As ligações ficam como estão.")) return; const { error } = await sb.rpc("conc_reabrir_dia", { p_conta: conta, p_data: dia }); if (error) return alert(error.message); mudar(); };
    $("cBusca").oninput = (e) => { busca = e.target.value; const p = e.target.selectionStart; telaDia(); const i = $("cBusca"); i.focus(); i.setSelectionRange(p, p); };
    $("cDocs").onclick = (e) => { const b = e.target.closest("button[data-doc]"); if (!b) return; const d = b.dataset.doc; docSel.has(d) ? docSel.delete(d) : docSel.add(d); try { localStorage.setItem("conc_docs", JSON.stringify([...docSel])); } catch {} telaDia(); };
    for (const t of [$("cTabB"), $("cTabV")]) {
      t.onchange = (e) => { const c = e.target; if (c.dataset.sb) c.checked ? selB.add(+c.dataset.sb) : selB.delete(+c.dataset.sb); if (c.dataset.sv) c.checked ? selV.add(+c.dataset.sv) : selV.delete(+c.dataset.sv); somaSel(); };
      t.onmouseover = (e) => { const g = e.target.closest("tr")?.dataset.g; for (const r of document.querySelectorAll("tr.chov")) r.classList.remove("chov"); if (g) for (const r of document.querySelectorAll(`tr[data-g="${g}"]`)) r.classList.add("chov"); };
      t.onclick = async (e) => {
        const d = e.target.closest("button[data-desf]"); if (!d) return;
        if (!confirm("Desfazer esta ligação?")) return;
        const { error } = await sb.rpc("conc_desvincular", { p_id: +d.dataset.desf }); if (error) return alert(error.message);
        await carregarDia(); telaDia();
      };
    }
    somaSel();
    if ($("cConc")) $("cConc").onclick = async () => {
      const inc = $("cIncVal")?.checked, gs = E.sug.filter((s) => s.forca === "mapa" || inc);
      if (!gs.length) return msg('Só há sugestões "Confira" (mesmo valor, pagador sem mapeamento). Confira e marque "incluir" para salvá-las.', true);
      await salvarLigacoes(gs.map((s) => ({ b: s.b, v: s.v, tipo: "auto", obs: s.motivo })), msg);
    };
    if ($("cLigar")) $("cLigar").onclick = async () => {
      if (!selB.size && !selV.size) return msg("Marque as linhas do banco e do sistema que se correspondem.", true);
      const sb_ = B.filter((b) => selB.has(b.id)).reduce((s, b) => s + cent(b.valor), 0), sv = V.filter((v) => selV.has(v.id)).reduce((s, v) => s + cent(v.valor), 0);
      let obs = null;
      if (sb_ !== sv || !selB.size || !selV.size) {
        obs = prompt(`Os valores não batem (banco ${brl(sb_ / 100)} × sistema ${brl(sv / 100)}). Escreva o motivo para ligar assim mesmo:`);
        if (!obs) return;
      }
      await salvarLigacoes([{ b: [...selB], v: [...selV], tipo: "manual", obs }], msg);
    };
    if ($("cFechar")) $("cFechar").onclick = async () => {
      let { data, error } = await sb.rpc("conc_fechar_dia", { p_conta: conta, p_data: dia, p_justificativa: null });
      if (error && /justificativa/i.test(error.message)) {
        const j = prompt(error.message + "\n\nJustificativa:"); if (!j) return;
        ({ data, error } = await sb.rpc("conc_fechar_dia", { p_conta: conta, p_data: dia, p_justificativa: j }));
      }
      if (error) return msg(error.message, true);
      await carregarDia(); telaDia(); msg(data === "ok" ? "Dia conciliado." : "Dia fechado com divergência justificada.");
    };
    if ($("cExp")) $("cExp").onclick = () => {
      const E2 = estado(), st = (l, s) => (l ? "OK" : s ? (s.forca === "mapa" ? "Sugerido" : "Confira") : "");
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(B.map((b) => ({ Data: dmy(b.data), Hora: b.hora, Tipo: b.tipo, Pagador: b.nome, "CPF/CNPJ": b.doc, Valor: +b.valor, Situação: st(E2.ligB.get(b.id), E2.sugB.get(b.id)), Aviso: E2.avisos.get(b.id) || "", Identificador: b.e2e }))), "Banco");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(V.map((v) => ({ Data: dmy(v.data), Cliente: v.cliente, Ótica: v.cliente_nome, Razão: v.razao, Documento: v.documento, Nº: v.nrodoc, Referência: v.referencia, Valor: +v.valor, Situação: st(E2.ligV.get(v.id), E2.sugV.get(v.id)) }))), "Sistema");
      XLSX.writeFile(wb, `Conciliacao ${conta} ${dia}.xlsx`);
    };
  }
  // salva as ligações; quando 1 Pix fica ligado a lançamentos de um só cliente, aprende o pagador (se ainda não estiver mapeado)
  async function salvarLigacoes(grupos, msg) {
    if (!grupos.length) return;
    const { data, error } = await sb.rpc("conc_vincular", { p_conta: conta, p_data: dia, p_grupos: grupos });
    if (error) return msg(error.message, true);
    const novos = [];
    for (const g of grupos) {
      if (g.b.length !== 1) continue;
      const b = B.find((x) => x.id === g.b[0]), vs = V.filter((v) => g.v.includes(v.id)), cli = [...new Set(vs.map((v) => v.cliente))];
      if (!b || cli.length !== 1 || cli[0] == null) continue;
      const nn = norm(b.nome);
      if (PAG.some((p) => p.cliente === cli[0] && (p.nome_norm === nn || (b.doc && p.doc === b.doc)))) continue;
      if (novos.some((n) => norm(n.nome) === nn && n.cliente === cli[0])) continue;
      novos.push({ nome: b.nome, doc: b.doc, cliente: cli[0], cliente_nome: vs[0].cliente_nome || vs[0].razao, empresa: null, origem: "sugestao", criado_por: ctx.user.id });
    }
    let aprendeu = 0;
    if (novos.length) { const r = await sb.from("conc_pagadores").insert(novos); if (!r.error) { aprendeu = novos.length; await carregarPagadores(); } }
    selB.clear(); selV.clear(); await carregarDia(); telaDia();
    msg(`${data} ligação(ões) salva(s).${aprendeu ? ` ${aprendeu} pagador(es) novo(s) no mapeamento.` : ""}`);
  }

  /* ---------- importar o Excel do Itaú ---------- */
  $("cArq").onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    const out = (t, err) => { const m = $("cMsg"); if (m) { m.className = "msg" + (err ? " err" : ""); m.textContent = t; } else alert(t); };
    try {
      out("Lendo o arquivo…");
      const wb = XLSX.read(await f.arrayBuffer(), { cellDates: false });
      const x = lerExtratoItau(linhasPlanilha(XLSX, wb.Sheets[wb.SheetNames[0]]));
      if (!x.linhas.length) return out("O arquivo não tem recebimentos.", true);
      let c = CONTAS.find((k) => k.agencia && k.conta && k.agencia === x.agencia && k.conta === x.conta);
      if (!c) c = await escolherConta(x);
      if (!c) return out("Importação cancelada.");
      if (!edita(c.codigo)) return out("Você não lança na conciliação dessa conta.", true);
      const { data, error } = await sb.rpc("conc_importar", { p_conta: c.codigo, p_arquivo: f.name, p_ini: x.ini, p_fim: x.fim, p_linhas: x.linhas });
      if (error) throw error;
      conta = c.codigo; if (x.ini === x.fim) dia = x.ini; else if (dia < x.ini || dia > x.fim) dia = x.fim;
      await carregarPagadores(); aba = "dia"; await mudar();
      out(`${nomeConta(c.codigo)}: ${data.linhas} recebimento(s) no arquivo (${dmy(x.ini)}${x.fim !== x.ini ? " a " + dmy(x.fim) : ""}), ${data.novas} novo(s)${data.novas < data.linhas ? `, ${data.linhas - data.novas} já estavam importados` : ""}.`);
    } catch (err) { out(err.message || String(err), true); }
  };
  function escolherConta(x) {
    return new Promise((ok) => {
      const pane = $("cPane"), ov = $("cOv");
      pane.innerHTML = `<h2>De qual conta é este arquivo?</h2><p class="mute">Agência ${esc(x.agencia || "?")} · conta ${esc(x.conta || "?")} ainda não está ligada a uma conta do Volpe.</p>
        <label>Conta no Volpe<select id="ecC">${CONTAS.filter((c) => edita(c.codigo)).map((c) => `<option value="${c.codigo}">${esc(nomeConta(c.codigo))} · ${c.codigo}${c.conta ? " (já ligada a " + c.agencia + "/" + c.conta + ")" : ""}</option>`).join("")}</select></label>
        ${ctx.perfil.admin && x.conta ? '<label><input type="checkbox" id="ecG" checked> Lembrar esta agência/conta para as próximas importações</label>' : ""}
        <div class="bar"><button type="button" class="pri" id="ecOk">Importar nesta conta</button><button type="button" id="ecX">Cancelar</button></div>`;
      ov.classList.add("on");
      const fim = (v) => { ov.classList.remove("on"); ok(v); };
      $("ecX").onclick = () => fim(null);
      $("ecOk").onclick = async () => {
        const c = CONTAS.find((k) => k.codigo === $("ecC").value);
        if ($("ecG")?.checked) { const { error } = await sb.rpc("conc_conta_banco", { p_codigo: c.codigo, p_agencia: x.agencia, p_conta: x.conta }); if (!error) { c.agencia = x.agencia; c.conta = x.conta; } }
        fim(c);
      };
    });
  }

  /* ---------- Pagadores (mapeamento) ---------- */
  function clientesConhecidos() {
    const m = new Map();
    for (const p of PAG) if (!m.has(p.cliente) && p.cliente_nome) m.set(p.cliente, p.cliente_nome);
    for (const v of V.concat(VO)) if (v.cliente != null && v.cliente_nome) m.set(v.cliente, v.cliente_nome);
    return m;
  }
  function telaPag() {
    const ED = editaAlgum(), q = norm(fPag), cli = clientesConhecidos();
    const L = PAG.filter((p) => !q || p.nome_norm?.includes(q) || norm(p.cliente_nome).includes(q) || String(p.cliente) === fPag.trim() || (dig(fPag) && (p.doc || "").includes(dig(fPag))))
      .sort((a, b) => (a.nome_norm || "").localeCompare(b.nome_norm || ""));
    const porCli = new Map(); for (const p of PAG) porCli.set(p.nome_norm, (porCli.get(p.nome_norm) || 0) + 1);
    const k = (t, v, s) => `<div class="card kpi"><div class="mute">${t}</div><div class="num">${v}</div><div class="mute">${s}</div></div>`;
    $("cKpis").innerHTML = k("Mapeamentos", PAG.length.toLocaleString("pt-BR"), "pagador → ótica") + k("Pagadores", new Set(PAG.map((p) => p.nome_norm)).size.toLocaleString("pt-BR"), `${[...porCli.values()].filter((n) => n > 1).length} pagam para mais de uma ótica`)
      + k("Óticas", new Set(PAG.map((p) => p.cliente)).size.toLocaleString("pt-BR"), "clientes do Volpe") + k("Com CPF/CNPJ", PAG.filter((p) => p.doc).length.toLocaleString("pt-BR"), "aprendido dos arquivos do banco");
    $("cCorpo").innerHTML = `
${ED ? `<form class="card" id="pForm" style="margin-bottom:14px"><h2>Adicionar mapeamento</h2>
  <div class="bar" style="align-items:flex-end">
    <label style="flex:2;min-width:220px">Nome do pagador (como vem no banco)<input id="pNome" required></label>
    <label style="min-width:150px">CPF/CNPJ (opcional)<input id="pDoc" inputmode="numeric"></label>
    <label style="min-width:110px">Cód. cliente<input id="pCli" inputmode="numeric" required list="pCliL"></label>
    <label style="flex:2;min-width:200px">Ótica (sistema)<input id="pOt" list="pOtL"></label>
    <button class="pri">Adicionar</button></div>
  <datalist id="pCliL">${[...cli].slice(0, 3000).map(([c, n]) => `<option value="${c}">${esc(n)}</option>`).join("")}</datalist>
  <datalist id="pOtL">${[...cli].slice(0, 3000).map(([c, n]) => `<option value="${esc(n)} · ${c}"></option>`).join("")}</datalist>
  <div class="msg" id="pMsg"></div></form>` : ""}
<div class="card">
  <div class="bar" style="margin-top:0">
    <input type="search" id="pBusca" placeholder="Buscar pagador, ótica, código ou CPF/CNPJ" value="${esc(fPag)}" style="flex:1;min-width:220px">
    ${ED ? '<button type="button" id="pImp">Importar Excel</button>' : ""}
    ${podeExportar() ? '<button type="button" id="pExp" data-exp>Exportar Excel</button>' : ""}
  </div>
  <div class="msg" id="pMsg2">${L.length > 500 ? `Mostrando 500 de ${L.length.toLocaleString("pt-BR")} — use a busca.` : `${L.length} mapeamento(s)`}</div>
  <div class="scroll"><table id="pTab"><thead><tr><th>Nome do pagador (banco)</th><th>CPF/CNPJ</th><th>Cód.</th><th>Ótica (sistema)</th><th>Data</th><th>Origem</th>${ED ? "<th></th>" : ""}</tr></thead><tbody>
  ${L.slice(0, 500).map((p) => `<tr><td>${esc(p.nome)}${porCli.get(p.nome_norm) > 1 ? ' <span class="tag" title="Este pagador paga para mais de uma ótica">várias óticas</span>' : ""}</td><td>${p.doc ? esc(fmtDoc(p.doc)) : '<span class="mute">—</span>'}</td><td>${p.cliente}</td><td>${esc(p.cliente_nome || "")}</td><td>${dmy(p.data)}</td><td>${{ carga: "Planilha", manual: "Manual", sugestao: "Aprendido" }[p.origem] || p.origem}</td>${ED ? `<td><button type="button" data-del="${p.id}" title="Apagar este mapeamento" aria-label="Apagar">✕</button></td>` : ""}</tr>`).join("")}
  </tbody></table></div></div>`;
    $("pBusca").oninput = (e) => { fPag = e.target.value; const p = e.target.selectionStart; telaPag(); $("pBusca").focus(); $("pBusca").setSelectionRange(p, p); };
    if ($("pOt")) $("pOt").onchange = (e) => { const m = e.target.value.match(/·\s*(\d+)$/); if (m) { $("pCli").value = m[1]; e.target.value = e.target.value.replace(/\s*·\s*\d+$/, ""); } };
    if ($("pCli")) $("pCli").onchange = (e) => { const n = cli.get(+e.target.value); if (n && !$("pOt").value) $("pOt").value = n; };
    if ($("pForm")) $("pForm").onsubmit = async (e) => {
      e.preventDefault();
      const r = { nome: $("pNome").value.trim(), doc: dig($("pDoc").value) || null, cliente: +$("pCli").value, cliente_nome: $("pOt").value.trim() || cli.get(+$("pCli").value) || null, origem: "manual", criado_por: ctx.user.id };
      if (!r.cliente) return ($("pMsg").textContent = "Informe o código do cliente no Volpe.");
      const { error } = await sb.from("conc_pagadores").insert(r);
      if (error) { $("pMsg").className = "msg err"; $("pMsg").textContent = /duplicate|unique/i.test(error.message) ? "Este pagador já está ligado a esta ótica." : error.message; return; }
      await carregarPagadores(); fPag = r.nome; telaPag(); $("pMsg2").textContent = "Mapeamento adicionado.";
    };
    $("pTab").onclick = async (e) => {
      const b = e.target.closest("button[data-del]"); if (!b) return;
      const p = PAG.find((x) => x.id === +b.dataset.del); if (!confirm(`Apagar o mapeamento "${p.nome}" → ${p.cliente_nome || p.cliente}?`)) return;
      const { error } = await sb.from("conc_pagadores").delete().eq("id", p.id); if (error) return alert(error.message);
      await carregarPagadores(); telaPag();
    };
    if ($("pImp")) $("pImp").onclick = () => $("cArqMap").click();
    if ($("pExp")) $("pExp").onclick = () => {
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(PAG.map((p) => ({ "Nome do Pagador": p.nome, "CPF/CNPJ": p.doc || "", "Ótica Referência": p.cliente_nome || "", "Cód. Cliente": p.cliente, Unidades: p.empresa ? UN[p.empresa] : "—", "Data Mapeamento": dmy(p.data), Origem: p.origem }))), "Mapeamentos");
      XLSX.writeFile(wb, `Mapeamento_Pagadores_${hoje}.xlsx`);
    };
  }
  // Excel do mapeamento: aceita o exportado pelo sistema antigo (Nome do Pagador · Ótica Referência · Cód. Cliente · Unidades · Data Mapeamento)
  $("cArqMap").onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    const m = $("pMsg2"); const out = (t, err) => { m.className = "msg" + (err ? " err" : ""); m.textContent = t; };
    try {
      const wb = XLSX.read(await f.arrayBuffer());
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "" });
      const pega = (r, ...ks) => { for (const k of Object.keys(r)) if (ks.some((x) => norm(k).startsWith(x))) return r[k]; return ""; };
      const un = { FORTALEZA: "FOR", NATAL: "NAT", BELEM: "BEL", "NEXT LAB": "LAB", NEXTLAB: "LAB", LAB: "LAB" };
      let sem = 0; const lin = [], codOt = new Map();
      for (const r of rows) { const c = dig(pega(r, "COD")), o = norm(pega(r, "OTICA", "REFERENCIA")); if (c && o) codOt.set(o, c); }
      for (const p of PAG) if (p.cliente_nome) codOt.set(norm(p.cliente_nome), String(p.cliente));
      for (const r of rows) {
        const cli = dig(pega(r, "COD")) || codOt.get(norm(pega(r, "OTICA", "REFERENCIA"))) || "", nome = String(pega(r, "NOME DO PAGADOR", "PAGADOR")).trim();
        if (!nome) continue; if (!cli) { sem++; continue; }
        const d = pega(r, "DATA"); lin.push({ nome, doc: dig(pega(r, "CPF")) || null, cliente: cli, cliente_nome: String(pega(r, "OTICA", "REFERENCIA")).trim(), empresa: un[norm(pega(r, "UNIDADE"))] || null, data: typeof d === "number" ? dataISO(d) : dataISO(d) });
      }
      if (!lin.length) return out("Não achei linhas com Nome do Pagador e Cód. Cliente.", true);
      if (!confirm(`Importar ${lin.length} mapeamento(s)${sem ? ` (${sem} sem código do cliente ficam de fora)` : ""}? Os que já existem são mantidos.`)) return;
      let n = 0;
      for (let i = 0; i < lin.length; i += 1000) { out(`Importando… ${i}/${lin.length}`); const { data, error } = await sb.rpc("conc_pagadores_carga", { p: lin.slice(i, i + 1000) }); if (error) throw error; n += data; }
      await carregarPagadores(); telaPag(); $("pMsg2").textContent = `${n} mapeamento(s) novo(s); ${lin.length - n} já existiam.${sem ? ` ${sem} linha(s) sem código do cliente ficaram de fora.` : ""}`;
    } catch (err) { out(err.message || String(err), true); }
  };

  /* ---------- Importações ---------- */
  async function telaImp() {
    const I = await pagina("conc_importacoes", "*", "id", (q) => q.gte("em", new Date(Date.now() - 120 * 864e5).toISOString()));
    const { data: n } = await sb.rpc("nomes_usuarios"); const NM = new Map((n || []).map((u) => [u.id, u.nome]));
    $("cCorpo").innerHTML = `<div class="card"><h2>Arquivos importados (últimos 120 dias)</h2>
      <div class="scroll"><table><thead><tr><th>Quando</th><th>Conta</th><th>Arquivo</th><th>Período</th><th>Linhas</th><th>Novas</th><th>Por</th><th>Cópia no Drive</th></tr></thead><tbody>
      ${I.sort((a, b) => b.id - a.id).map((i) => `<tr><td>${when(i.em)}</td><td>${esc(nomeConta(i.conta))}</td><td>${esc(i.arquivo || "")}</td><td>${dmy(i.ini)}${i.fim && i.fim !== i.ini ? " a " + dmy(i.fim) : ""}</td><td>${i.linhas}</td><td>${i.novas}</td><td>${esc(NM.get(i.por) || "–")}</td>
        <td>${i.drive_em ? `<span class="tag ok" title="${esc(i.drive_msg || "")}">${i.novas ? "copiado " + when(i.drive_em) : "nada novo"}</span>` : '<span class="tag warn">aguardando</span>'}</td></tr>`).join("") || '<tr><td colspan="8" class="mute">Nenhum arquivo importado ainda.</td></tr>'}
      </tbody></table></div><p class="mute">Cada importação é copiada para a planilha do banco no Drive (aba "PIX RECEBIDOS") pelo script da conta do financeiro.</p></div>`;
  }

  try { await carregarBase(); } catch { return; }
  await mudar();
}
