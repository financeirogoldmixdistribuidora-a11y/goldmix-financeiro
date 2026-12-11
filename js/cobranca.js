import { sb, empresasVisiveis } from "./app.js?v=20261211150628";
import { $, esc, fmt, brl, ymd, dmy } from "./util.js?v=20261211150628";

/* Relatório de cobrança do laboratório — pedidos por ótica, com itens e valores, pronto para gerar PDF e mandar ao cliente
   (mesmas regras da página LAB COBRANCA do BI Alfa: empresa 7, tipos de venda de prescrição/serviço/garantia, últimos 180 dias). */

const TIPOS = { 4: "BONIFICAÇÃO PRESCRIÇÃO", 5: "PRESCRIÇÃO / SERVIÇOS", 6: "SERVIÇO (TRATAMENTO)", 10: "GARANTIA PRESCRIÇÃO", 16: "GARANTIA", 18: "LENTE PRONTA COM SERVIÇO", 31: "BONIFICAÇÃO SERVIÇOS", 32: "GARANTIA SERVIÇOS", 55: "PRESCRIÇÃO EXPRESS", 76: "SEGUNDO PAR" };
const situacao = (op) => { const e = String(op || "").toUpperCase(); return e === "LIBERADO PARA EXPEDIÇÃO" || e === "EXPEDIÇÃO" ? "PRONTO PARA RETIRADA" : e === "ENTREGUE" ? "ENTREGUE" : "EM PRODUÇÃO"; };

export async function telaCobranca(main) {
  const hoje = ymd(new Date());
  let ini = ymd(new Date(Date.now() - 30 * 864e5)), fim = hoje, fPgto = "Pendente", fSit = "", fTipo = "5", otica = null, busca = "", P = [], ITENS = {};

  main.innerHTML = `
<header class="band hero noprint" style="padding-bottom:18px"><div class="wrap">
  <div class="top"><div><h1>Cobrança do laboratório</h1><div class="mute">Relatório de pedidos por ótica · gere o PDF e envie ao cliente</div></div>
    <div class="filters">
      <label class="mute">De<br><input type="date" id="cIni" value="${ini}"></label>
      <label class="mute">Até<br><input type="date" id="cFim" value="${fim}"></label>
      <label class="mute">Pagamento<br><select id="cPgto"><option value="">Todos</option><option selected>Pendente</option><option>Pago</option><option>Ciclo</option><option>Verificar</option></select></label>
      <label class="mute">Situação<br><select id="cSit"><option value="">Todas</option><option>EM PRODUÇÃO</option><option>PRONTO PARA RETIRADA</option><option>ENTREGUE</option></select></label>
      <label class="mute">Tipo de venda<br><select id="cTipo"><option value="">Todos</option>${Object.entries(TIPOS).map(([k, t]) => `<option value="${k}" ${k === "5" ? "selected" : ""}>${t}</option>`).join("")}</select></label>
    </div></div>
  <div class="mute" id="cBase" style="margin-top:10px">Carregando…</div>
</div></header>
<section class="band"><div class="wrap cobr">
  <div class="card noprint"><h2>Óticas</h2><input type="search" id="cBusca" placeholder="Pesquisar ótica" style="width:100%;margin:8px 0">
    <div class="scroll" style="max-height:70vh"><table id="cOticas"></table></div></div>
  <div class="card" id="relCard"><div class="bar noprint" style="margin:0 0 12px"><button type="button" class="pri" id="cPdf">Gerar PDF desta ótica</button><button type="button" id="cPdfTodas">PDF de todas as óticas (uma por página)</button></div>
    <div id="relatorio"></div></div>
</div></section>`;

  async function carregar() {
    const out = [];
    for (let i = 0; ; i += 1000) {
      const { data, error } = await sb.from("pedidos_lab").select("nr,cliente,otica,os_otica,paciente,dt_pedido,tipo,pgto,valor,etapa_op,status")
        .eq("cobr", true).gte("dt_pedido", ini).lte("dt_pedido", fim).order("nr").range(i, i + 999);
      if (error) throw error; out.push(...data); if (data.length < 1000) break;
    }
    P = out.map((r) => ({ ...r, sit: situacao(r.etapa_op) }));
    ITENS = {};
    if (!main.isConnected) return; // a pessoa já saiu desta tela
    $("cBase").textContent = `${P.length} pedidos de ${dmy(ini)} a ${dmy(fim)}`;
  }
  const filtrados = () => P.filter((r) => (!fPgto || r.pgto === fPgto) && (!fSit || r.sit === fSit) && (!fTipo || String(r.tipo) === fTipo));
  async function itensDe(nrs) {
    const falta = nrs.filter((n) => !ITENS[n]);
    for (let i = 0; i < falta.length; i += 200) {
      const { data } = await sb.from("pedidos_lab_itens").select("nr,item,produto,qtd,unit,total").in("nr", falta.slice(i, i + 200)).order("item");
      for (const n of falta.slice(i, i + 200)) ITENS[n] = [];
      for (const it of data || []) ITENS[it.nr].push(it);
    }
  }
  function lista() {
    const F = filtrados(), g = {};
    for (const r of F) { const k = r.cliente; (g[k] = g[k] || { cli: k, nome: r.otica || "", n: 0, v: 0 }); g[k].n++; g[k].v += +r.valor || 0; }
    const q = busca.trim().toUpperCase();
    const L = Object.values(g).filter((o) => !q || o.nome.toUpperCase().includes(q) || String(o.cli).includes(q)).sort((a, b) => b.v - a.v);
    $("cOticas").innerHTML = `<thead><tr><th class="l">Ótica</th><th>Pedidos</th><th>Valor</th></tr></thead><tbody>` +
      L.map((o) => `<tr class="otrow${o.cli === otica ? " sel" : ""}" data-c="${o.cli}" style="cursor:pointer"><td class="l"><button class="link">${esc(o.nome)}</button> <span class="mute">${o.cli}</span></td><td>${o.n}</td><td>${fmt(o.v)}</td></tr>`).join("") +
      `</tbody><tfoot><tr><td class="l">${L.length} óticas</td><td>${L.reduce((a, o) => a + o.n, 0)}</td><td>${fmt(L.reduce((a, o) => a + o.v, 0))}</td></tr></tfoot>`;
    return L;
  }
  function htmlRelatorio(cli) {
    const R = filtrados().filter((r) => r.cliente === cli).sort((a, b) => a.nr - b.nr);
    if (!R.length) return "";
    const total = R.reduce((a, r) => a + (+r.valor || 0), 0);
    const filtro = [fPgto && `pagamento ${fPgto.toLowerCase()}`, fSit && fSit.toLowerCase(), fTipo && TIPOS[fTipo].toLowerCase()].filter(Boolean).join(" · ");
    return `<div class="rel">
      <div class="relcab"><div class="relesq"><img src="img/logo-nextlab.png" alt="Next Lab" class="relnext"><div class="reltit">Relatório de pedidos</div></div><img src="img/logo-azul.png" alt="Goldmix" class="rellogo"></div>
      <div class="relinfo"><div><span class="mute">Ótica</span><br><b>${esc(R[0].otica || "")}</b> <span class="mute">· cód. ${cli}</span></div>
        <div><span class="mute">Período</span><br><b>${dmy(ini)} a ${dmy(fim)}</b></div>
        <div><span class="mute">Pedidos</span><br><b>${R.length}</b></div><div><span class="mute">Valor total</span><br><b>${brl(total)}</b></div></div>
      ${filtro ? `<div class="mute" style="font-size:12px;margin:-4px 0 8px">Filtro: ${esc(filtro)}</div>` : ""}
      <table class="reltab nosort"><thead><tr><th class="l">Pedido / OS / paciente</th><th class="l">Produto</th><th>Qtd.</th><th>Unitário</th><th>Total item</th><th>Total pedido</th></tr></thead><tbody>${
        R.map((r) => { const it = (ITENS[r.nr] || []).filter((i) => !(/^SEM /i.test(i.produto || "") && !+i.total));
          const cab = `<tr class="relped"><td class="l" colspan="5"><b>${r.nr}</b> · ${dmy(r.dt_pedido)}${r.os_otica ? ` · OS ${esc(r.os_otica)}` : ""} · ${esc(r.paciente || "")} <span class="mute">· ${esc(r.sit.toLowerCase())}</span></td><td><b>${fmt(+r.valor || 0)}</b></td></tr>`;
          return cab + (it.length ? it.map((i) => `<tr><td></td><td class="l">${esc(i.produto || "")}</td><td>${(+i.qtd).toLocaleString("pt-BR")}</td><td>${fmt(+i.unit)}</td><td>${fmt(+i.total)}</td><td></td></tr>`).join("") : "");
        }).join("")}</tbody><tfoot><tr><td class="l" colspan="5">Total</td><td>${fmt(total)}</td></tr></tfoot></table>
      <div class="mute" style="font-size:11px;margin-top:10px">Emitido em ${dmy(hoje)}.</div></div>`;
  }
  async function mostrar() {
    const L = lista();
    if (otica == null || !L.some((o) => o.cli === otica)) { $("relatorio").innerHTML = `<p class="mute">Escolha uma ótica na lista para montar o relatório.</p>`; $("cPdf").disabled = true; return; }
    $("relatorio").innerHTML = `<p class="mute">Carregando itens…</p>`;
    await itensDe(filtrados().filter((r) => r.cliente === otica).map((r) => r.nr));
    $("relatorio").innerHTML = htmlRelatorio(otica); $("cPdf").disabled = false;
  }
  function imprimir(html, nome) {
    const box = document.createElement("div"); box.id = "printArea"; box.innerHTML = html; document.body.appendChild(box);
    const t = document.title; document.title = nome; document.body.classList.add("soRel");
    setTimeout(() => { window.print(); document.body.classList.remove("soRel"); box.remove(); document.title = t; }, 300);
  }
  $("cPdf").onclick = () => { const r = P.find((x) => x.cliente === otica); imprimir(htmlRelatorio(otica), `Relatorio ${r ? r.otica : otica} ${dmy(ini).replace(/\//g, "-")} a ${dmy(fim).replace(/\//g, "-")}`); };
  $("cPdfTodas").onclick = async () => {
    const L = lista(); if (!L.length) return;
    $("cPdfTodas").disabled = true; $("cPdfTodas").textContent = "Montando…";
    await itensDe(filtrados().map((r) => r.nr));
    imprimir(L.map((o) => htmlRelatorio(o.cli)).join('<div class="pbreak"></div>'), `Cobranca laboratorio ${dmy(ini).replace(/\//g, "-")} a ${dmy(fim).replace(/\//g, "-")}`);
    $("cPdfTodas").disabled = false; $("cPdfTodas").textContent = "PDF de todas as óticas (uma por página)";
  };
  $("cOticas").addEventListener("click", (e) => { const tr = e.target.closest("tr.otrow"); if (!tr) return; otica = +tr.dataset.c; mostrar(); });
  $("cBusca").addEventListener("input", (e) => { busca = e.target.value; lista(); });
  $("cPgto").onchange = (e) => { fPgto = e.target.value; mostrar(); };
  $("cSit").onchange = (e) => { fSit = e.target.value; mostrar(); };
  $("cTipo").onchange = (e) => { fTipo = e.target.value; mostrar(); };
  const per = async () => { ini = $("cIni").value || ini; fim = $("cFim").value || fim; await atualizar(); };
  $("cIni").onchange = per; $("cFim").onchange = per;
  async function atualizar() {
    try { await carregar(); } catch (e) { if (main.isConnected) $("cBase").textContent = "Não foi possível carregar: " + (e.message || e); return; }
    if (main.isConnected) mostrar();
  }
  atualizar();
}
