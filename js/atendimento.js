import { sb, empresasVisiveis } from "./app.js?v=20261218110000";
import { $, esc, fmt, brl, ymd, dmy, short } from "./util.js?v=20261218110000";

/* Atendimento do laboratório — acompanha o andamento dos pedidos para informar às óticas
   (mesmas regras da página ATENDIMENTO do BI Alfa). Clique no pedido para abrir a ficha e copiar/baixar como imagem. */

const COR = { AMARELO: "#ffe066", AMARELA: "#ffe066", VERMELHO: "#ff3b30", VERMELHA: "#ff3b30", AZUL: "#1e6bff", VERDE: "#22a05a", LARANJA: "#ff8a1f", ROXO: "#7b4bd6", ROXA: "#7b4bd6", PRETO: "#222", PRETA: "#222", BRANCO: "#fff", BRANCA: "#fff", ROSA: "#ff5fa2", CINZA: "#9aa0a6" };
const corDe = (c) => { const k = String(c || "").toUpperCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim(); return COR[k] || (k ? "#cfd3dc" : ""); };
const txtSobre = (bg) => (["#ffe066", "#fff", "#cfd3dc", "#ff8a1f"].includes(bg) ? "#111" : "#fff");
const STATUS_ORD = ["Aguardando início", "Em andamento", "Pronto", "Entregue", "Sem produção"];

// a sincronização roda seg–sáb das 7h às 19h; fora disso não faz sentido avisar
function emHorario() { const n = new Date(); return n.getDay() !== 0 && n.getHours() >= 8 && n.getHours() < 19; }

export async function telaAtendimento(main) {
  const EMPV = empresasVisiveis("atendimento");
  const hoje = ymd(new Date());
  let dias = 30, fEmp = "ALL", fStatus = "", fPrazo = "", fPgto = "", fCaixa = "", fLocal = "", busca = "", P = [], timer = null;

  main.innerHTML = `
<header class="band hero" style="padding-bottom:18px"><div class="wrap">
  <div class="top"><div><h1>Atendimento</h1><div class="mute" id="aSub">Andamento dos pedidos do laboratório</div></div>
    <div class="filters">
      <label class="mute">Período<br><select id="aDias">${[[7, "Últimos 7 dias"], [15, "Últimos 15 dias"], [30, "Últimos 30 dias"], [60, "Últimos 60 dias"], [180, "Últimos 180 dias"]].map(([d, t]) => `<option value="${d}" ${d === 30 ? "selected" : ""}>${t}</option>`).join("")}</select></label>
      ${EMPV.length > 1 ? `<label class="mute">Laboratório<br><select id="aEmp"><option value="ALL">Todos</option>${EMPV.map((e) => `<option value="${e[0]}">${e[1]}</option>`).join("")}</select></label>` : ""}
      <label class="mute">Buscar<br><input id="aBusca" type="search" placeholder="Pedido, ótica, paciente ou OS" style="min-width:260px"></label>
    </div></div>
  <div class="kpis kpi6" id="aKpis"></div>
  <div class="mute" id="aBase" style="margin-top:10px">Carregando…</div>
</div></header>
<section class="band"><div class="wrap card">
  <div class="filters" style="margin-bottom:12px">
    <label class="mute">Status<br><select id="aStatus"><option value="">Todos</option>${STATUS_ORD.map((s) => `<option>${s}</option>`).join("")}</select></label>
    <label class="mute">Prazo<br><select id="aPrazo"><option value="">Todos</option><option>Atrasado</option><option>Dentro do prazo</option></select></label>
    <label class="mute">Pagamento<br><select id="aPgto"><option value="">Todos</option><option>Pendente</option><option>Pago</option><option>Ciclo</option><option>Verificar</option></select></label>
    <label class="mute">Caixa<br><select id="aCaixa"><option value="">Todas</option><option value="com">Com caixa</option><option value="sem">Sem caixa</option></select></label>
    <label class="mute">Localização<br><select id="aLocal"><option value="">Todas</option><option>Laboratório</option><option>Loja Goldmix</option><option>Sem produção</option></select></label>
  </div>
  <div class="mute" style="font-size:13px;margin-bottom:6px">Clique no pedido para abrir a ficha (dá para copiar ou baixar como imagem e mandar para a ótica). Clique no título de uma coluna para ordenar.</div>
  <div class="scroll"><table id="aTab"></table></div>
  <div id="aMais" style="margin-top:10px"></div>
</div></section>
<div class="ov" id="ovPed" role="dialog" aria-modal="true" aria-label="Ficha do pedido"><div class="pane" style="width:min(560px,100%)">
  <div class="ahead" style="margin-bottom:12px"><h2 style="margin:0">Ficha do pedido</h2><div class="bar" style="margin:0"><button type="button" id="pCopiar">Copiar imagem</button><button type="button" id="pBaixar">Baixar imagem</button><button type="button" id="pFechar">Fechar</button></div></div>
  <div id="pFicha"></div><div class="mute" id="pMsg" style="margin-top:8px"></div>
</div></div>`;

  async function carregar() {
    const ini = ymd(new Date(Date.now() - dias * 864e5)), out = [];
    for (let i = 0; ; i += 1000) {
      const { data, error } = await sb.from("pedidos_lab").select("nr,empresa,cliente,otica,os_otica,paciente,medico,dt_pedido,entrada,prazo,caixa,cor_caixa,valor,pgto,etapa,local,status,entregue_em,sit_prazo")
        .eq("atend", true).gte("dt_pedido", ini).order("nr", { ascending: false }).range(i, i + 999);
      if (error) throw error; out.push(...data); if (data.length < 1000) break;
    }
    P = out.map((r) => ({ ...r, dias: ["Pronto", "Entregue", "Sem produção"].includes(r.status) || !r.entrada ? null : Math.max(0, Math.round((new Date(hoje) - new Date(r.entrada.slice(0, 10))) / 864e5)) }));
    // horário real da última atualização dos pedidos do laboratório (não o dos títulos)
    const { data: ul } = await sb.from("pedidos_lab").select("sincronizado_em").order("sincronizado_em", { ascending: false }).limit(1).maybeSingle();
    if (!main.isConnected) return; // a pessoa já saiu desta tela
    const t = ul ? new Date(ul.sincronizado_em) : null, min = t ? (Date.now() - t) / 6e4 : 1e9;
    const quando = t ? (t.toDateString() === new Date().toDateString() ? t.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : t.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })) : "—";
    $("aBase").innerHTML = `${P.length} pedidos de ${dmy(ini)} a ${dmy(hoje)} · pedidos atualizados ${esc(quando)}` +
      (min > 75 && emHorario() ? ` <span class="aviso-velho">⚠ os pedidos não são atualizados desde ${esc(quando)} — avise a administradora</span>` : " · o servidor atualiza a cada 30 min (ou clique em ↻ Atualizar agora)");
  }

  let limite = 300;
  function filtrados() {
    const q = busca.trim().toUpperCase();
    return P.filter((r) => (fEmp === "ALL" || r.empresa === fEmp) && (!fStatus || r.status === fStatus) && (!fPrazo || r.sit_prazo === fPrazo) && (!fPgto || r.pgto === fPgto)
      && (!fCaixa || (fCaixa === "com" ? r.caixa && r.caixa !== "0" : !r.caixa || r.caixa === "0")) && (!fLocal || r.local === fLocal)
      && (!q || [r.nr, r.otica, r.paciente, r.os_otica].some((x) => String(x || "").toUpperCase().includes(q))));
  }
  function render() {
    const base = P.filter((r) => (fEmp === "ALL" || r.empresa === fEmp));
    const k = (t, v, cls = "") => `<div class="card kpi"><div class="num ${cls}">${v}</div><div class="mute">${t}</div></div>`;
    const F = filtrados();
    $("aKpis").innerHTML = k("Total", base.length.toLocaleString("pt-BR")) + k("Em andamento", base.filter((r) => r.status === "Em andamento").length) + k("Aguardando início", base.filter((r) => r.status === "Aguardando início").length)
      + k("Atrasados", base.filter((r) => r.sit_prazo === "Atrasado").length, "neg") + k("Prontos", base.filter((r) => r.status === "Pronto").length, "pos") + k(F.length === base.length ? "Valor" : "Valor (filtrado)", brl(F.reduce((a, r) => a + (+r.valor || 0), 0)));
    const pg = (p) => `<span class="tag ${p === "Pendente" ? "hot" : p === "Pago" ? "ok" : p === "Ciclo" ? "" : "warn"}">${esc(p)}</span>`;
    $("aTab").innerHTML = `<thead><tr><th>Pedido</th><th class="l">Ótica</th><th>Dias</th><th class="l">Status</th><th class="l">Etapa atual</th><th>Caixa</th><th>Entrada</th><th>Prazo</th><th class="l">Local</th><th>Valor</th><th>Pgto</th><th class="l">Entrega</th></tr></thead><tbody>` +
      F.slice(0, limite).map((r) => { const bg = corDe(r.cor_caixa); return `<tr class="pedrow${r.sit_prazo === "Atrasado" ? " atras" : ""}" data-nr="${r.nr}" style="cursor:pointer">
        <td><button class="link">${r.nr}</button></td><td class="l wrapcell">${esc(r.otica || "")}</td><td>${r.dias ?? ""}</td><td class="l">${esc(r.status || "")}${r.sit_prazo === "Atrasado" ? ' <span class="tag hot">atrasado</span>' : ""}</td>
        <td class="l">${esc(r.etapa || "")}</td><td>${r.caixa && r.caixa !== "0" ? `<span class="cx" style="background:${bg || "#eee"};color:${txtSobre(bg)}">${esc(r.caixa)}</span>` : ""}</td>
        <td>${r.entrada ? dmy(r.entrada.slice(0, 10)) : ""}</td><td>${r.prazo ? dmy(r.prazo) : ""}</td><td class="l">${esc(r.local || "")}</td><td>${fmt(+r.valor || 0)}</td><td>${pg(r.pgto)}</td>
        <td class="l">${r.entregue_em ? "Entregue " + dmy(r.entregue_em.slice(0, 10)) : '<span class="mute">Não entregue</span>'}</td></tr>`; }).join("") + "</tbody>";
    $("aMais").innerHTML = F.length > limite ? `<button id="aMaisB" type="button">Mostrar mais (${F.length - limite})</button>` : "";
    if ($("aMaisB")) $("aMaisB").onclick = () => { limite += 300; render(); };
  }

  /* ---------- ficha do pedido (o "tooltip" do BI) ---------- */
  let fichaAtual = null;
  async function abrirFicha(nr) {
    const r = P.find((x) => x.nr === nr); if (!r) return;
    fichaAtual = r; $("pMsg").textContent = "";
    $("ovPed").classList.add("on");
    $("pFicha").innerHTML = `<div class="ficha" id="fichaImg"><div class="mute" style="color:#c9cbef">Carregando itens…</div></div>`;
    const { data: it } = await sb.from("pedidos_lab_itens").select("produto,qtd").eq("nr", nr).order("item");
    const itens = (it || []).filter((i) => i.produto && !/^SEM (COLORA|MONTAGEM)/i.test(i.produto));
    $("pFicha").innerHTML = `<div class="ficha" id="fichaImg">
      <div class="fl"><span class="fk">Ótica:</span> <b>${esc(r.otica || "")}</b><span class="fr"><span class="fk">Cód:</span> <b>${r.cliente ?? ""}</b></span></div>
      <div class="fl"><span class="fk">Pedido:</span> <b>${r.nr}</b><span class="fr"><span class="fk">OS da ótica:</span> <b>${esc(r.os_otica || "SN")}</b></span></div>
      <div class="fl"><span class="fk">Paciente:</span> <b>${esc(r.paciente || "—")}</b></div>
      <div class="fl"><span class="fk">Médico:</span> <b>${esc(r.medico || "—")}</b></div>
      <div class="fl"><span class="fk">Situação:</span> <b>${esc(r.status || "")}${r.etapa && r.status !== "Pronto" && r.status !== "Entregue" ? " · " + esc(r.etapa) : ""}</b>${r.prazo ? `<span class="fr"><span class="fk">Prazo:</span> <b>${dmy(r.prazo)}</b></span>` : ""}</div>
      <table class="fit nosort"><thead><tr><th class="l">Lente / bloco</th><th>Qtde</th></tr></thead><tbody>${itens.length ? itens.map((i) => `<tr><td class="l">${esc(i.produto)}</td><td>${(+i.qtd).toLocaleString("pt-BR")}</td></tr>`).join("") : '<tr><td class="l" colspan="2">Itens ainda não carregados</td></tr>'}</tbody></table>
      <div class="fmarca">NEXT LAB · Goldmix</div></div>`;
  }
  async function imagem() {
    if (!window.html2canvas) await new Promise((ok, err) => { const s = document.createElement("script"); s.src = "https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js"; s.onload = ok; s.onerror = err; document.head.appendChild(s); });
    const c = await window.html2canvas($("fichaImg"), { scale: 2, backgroundColor: null });
    return await new Promise((ok) => c.toBlob(ok, "image/png"));
  }
  $("pCopiar").onclick = async () => {
    try { const b = await imagem(); await navigator.clipboard.write([new ClipboardItem({ "image/png": b })]); $("pMsg").textContent = "Imagem copiada — é só colar (Ctrl+V) no WhatsApp."; }
    catch (e) { $("pMsg").textContent = "Não deu para copiar neste navegador; use Baixar imagem."; }
  };
  $("pBaixar").onclick = async () => {
    try { const b = await imagem(); const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = `pedido-${fichaAtual.nr}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
    catch (e) { $("pMsg").textContent = "Não foi possível gerar a imagem: " + (e.message || e); }
  };
  $("pFechar").onclick = () => $("ovPed").classList.remove("on");
  $("ovPed").addEventListener("click", (e) => { if (e.target.id === "ovPed") $("ovPed").classList.remove("on"); });

  $("aTab").addEventListener("click", (e) => { const tr = e.target.closest("tr.pedrow"); if (tr) abrirFicha(+tr.dataset.nr); });
  const on = (id, f) => { const el = $(id); if (el) el.addEventListener(el.tagName === "INPUT" ? "input" : "change", f); };
  on("aDias", async (e) => { dias = +e.target.value; await atualizar(); });
  on("aEmp", (e) => { fEmp = e.target.value; render(); });
  on("aBusca", (e) => { busca = e.target.value; limite = 300; render(); });
  on("aStatus", (e) => { fStatus = e.target.value; render(); });
  on("aPrazo", (e) => { fPrazo = e.target.value; render(); });
  on("aPgto", (e) => { fPgto = e.target.value; render(); });
  on("aCaixa", (e) => { fCaixa = e.target.value; render(); });
  on("aLocal", (e) => { fLocal = e.target.value; render(); });

  async function atualizar() {
    try { await carregar(); } catch (e) { if (main.isConnected) $("aBase").textContent = "Não foi possível carregar: " + (e.message || e); return; }
    if (main.isConnected) render();
  }
  await atualizar();
  timer = setInterval(() => { if (!main.isConnected) return clearInterval(timer); if (!$("ovPed").classList.contains("on")) atualizar(); }, 60000);
}
