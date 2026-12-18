import { sb, ctx, podeVer, podeEditar } from "./app.js?v=20261218104428";
import { $, esc, when, short } from "./util.js?v=20261218104428";

/* Comentários sobre títulos: o diretor comenta (ex.: "jogar o vencimento para março"), o financeiro faz no Volpe e marca como executado.
   Qualquer elemento com data-cmt='{"m":"fluxo","e":"FOR","id":123,"r":"resumo"}' abre a janela de comentário. */

let ABERTOS = new Map(); // volpe_id -> nº de comentários em aberto
let ABERTOS_CH = new Map(); // chave (ex.: célula da DRE) -> nº de comentários em aberto
let TODOS_CH = new Map(); // chave -> nº total de comentários (abertos + executados)
let NOMES = {};

export async function carregarAbertos() {
  const [{ data }, { data: ch }] = await Promise.all([
    sb.from("comentarios").select("volpe_id,chave").eq("status", "aberto"),
    sb.from("comentarios").select("chave").not("chave", "is", null).limit(5000),
  ]);
  ABERTOS = new Map(); ABERTOS_CH = new Map(); TODOS_CH = new Map();
  for (const r of data || []) { if (r.volpe_id) ABERTOS.set(r.volpe_id, (ABERTOS.get(r.volpe_id) || 0) + 1); if (r.chave) ABERTOS_CH.set(r.chave, (ABERTOS_CH.get(r.chave) || 0) + 1); }
  for (const r of ch || []) TODOS_CH.set(r.chave, (TODOS_CH.get(r.chave) || 0) + 1);
  const b = document.getElementById("navCmt"); if (b) { const n = (data || []).length; b.textContent = n || ""; b.style.display = n ? "" : "none"; }
  return ABERTOS;
}
// comentários de uma chave (célula da DRE): { abertos, total }
export function cmtChave(k) { return { abertos: ABERTOS_CH.get(k) || 0, total: TODOS_CH.get(k) || 0 }; }
// botão 💬 para pôr numa linha de título
export function botaoCmt(modulo, t) {
  const n = ABERTOS.get(t.id) || 0;
  const dado = esc(JSON.stringify({ m: modulo, e: t.e, id: t.id, r: [t.f, t.r, t.v ? t.v.split("-").reverse().join("/") : "", t.x != null ? "R$ " + (+t.x).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : ""].filter(Boolean).join(" · ") }));
  return `<button type="button" class="cmtb${n ? " tem" : ""}" data-cmt="${dado}" title="${n ? n + " comentário(s) em aberto" : "Comentar este título"}" aria-label="Comentar">💬${n ? `<sup>${n}</sup>` : ""}</button>`;
}

function janela() {
  let ov = document.getElementById("ovCmt");
  if (ov) return ov;
  ov = document.createElement("div"); ov.className = "ov"; ov.id = "ovCmt"; ov.setAttribute("role", "dialog"); ov.setAttribute("aria-modal", "true"); ov.setAttribute("aria-labelledby", "tCmt");
  ov.innerHTML = `<div class="pane" style="width:min(560px,100%)"><div class="ahead"><h2 id="tCmt" style="margin:0">Comentários</h2><button type="button" id="cmtFechar">Fechar</button></div>
    <div class="mute" id="cmtRes" style="margin:8px 0 12px"></div><div id="cmtLista"></div>
    <label class="mute" style="display:block;margin-top:14px">Novo comentário<br><textarea id="cmtTxt" rows="3" style="width:100%" placeholder="Ex.: jogar o vencimento para março"></textarea></label>
    <div class="bar"><button type="button" class="pri" id="cmtEnviar">Enviar</button><span class="mute" id="cmtMsg"></span></div></div>`;
  document.body.appendChild(ov);
  ov.addEventListener("click", (e) => { if (e.target === ov || e.target.id === "cmtFechar") ov.classList.remove("on"); });
  return ov;
}
async function nomes() {
  if (Object.keys(NOMES).length) return;
  const { data } = await sb.rpc("nomes_usuarios"); for (const r of data || []) NOMES[r.id] = r.nome;
}
export function linhaCmt(c, podeExec) {
  return `<div class="cmt ${c.status}"><div class="cmth"><b>${esc(NOMES[c.criado_por] || "—")}</b> <span class="mute">${when(c.criado_em)}</span>${c.status === "executado" ? ` <span class="tag ok">executado</span>` : ` <span class="tag warn">em aberto</span>`}</div>
    <div class="cmtt">${esc(c.texto)}</div>
    ${c.status === "executado" ? `<div class="mute" style="font-size:13px">✔ ${esc(NOMES[c.executado_por] || "")} em ${when(c.executado_em)}${c.resposta ? ` — ${esc(c.resposta)}` : ""}</div>`
      : podeExec ? `<div class="bar" style="margin:6px 0 0"><input placeholder="Observação (opcional)" data-resp="${c.id}" style="flex:1;min-width:160px"><button type="button" data-exec="${c.id}">Marcar executado</button>${c.criado_por === ctx.user.id || ctx.perfil.admin ? `<button type="button" class="link" data-del="${c.id}">excluir</button>` : ""}</div>`
      : c.criado_por === ctx.user.id ? `<div class="bar" style="margin:6px 0 0"><button type="button" class="link" data-del="${c.id}">excluir</button></div>` : ""}</div>`;
}
export async function executar(id, resposta) {
  return sb.from("comentarios").update({ status: "executado", resposta: resposta || null, executado_por: ctx.user.id, executado_em: new Date().toISOString() }).eq("id", id);
}
export async function abrirComentario(d, aoMudar) {
  const ov = janela(); ov.classList.add("on");
  $("cmtRes").textContent = d.r || ""; $("cmtTxt").value = "";
  $("cmtTxt").placeholder = d.k ? "Ex.: por que o Predial subiu neste mês? Conferir os lançamentos." : "Ex.: jogar o vencimento para março"; $("cmtMsg").textContent = "";
  const podeExec = ctx.perfil.admin || podeEditar(d.m, d.e) || podeVer("comentarios");
  async function lista() {
    await nomes();
    const { data } = await (d.k ? sb.from("comentarios").select("*").eq("chave", d.k) : sb.from("comentarios").select("*").eq("volpe_id", d.id)).order("criado_em");
    $("cmtLista").innerHTML = (data || []).length ? data.map((c) => linhaCmt(c, podeExec)).join("") : `<p class="mute">Nenhum comentário ainda.</p>`;
  }
  await lista();
  $("cmtEnviar").onclick = async () => {
    const t = $("cmtTxt").value.trim(); if (!t) return;
    $("cmtEnviar").disabled = true;
    const { error } = await sb.from("comentarios").insert({ modulo: d.m, empresa: d.e, volpe_id: d.k ? null : d.id, chave: d.k || null, resumo: d.r, texto: t });
    $("cmtEnviar").disabled = false;
    if (error) { $("cmtMsg").textContent = "Não foi possível enviar: " + error.message; return; }
    $("cmtTxt").value = ""; await lista(); await carregarAbertos(); aoMudar && aoMudar();
  };
  $("cmtLista").onclick = async (e) => {
    const ex = e.target.dataset.exec, del = e.target.dataset.del;
    if (ex) { const r = $("cmtLista").querySelector(`input[data-resp="${ex}"]`)?.value; const { error } = await executar(+ex, r); if (error) alert(error.message); }
    else if (del) { if (!confirm("Excluir este comentário?")) return; const { error } = await sb.from("comentarios").delete().eq("id", +del); if (error) alert(error.message); }
    else return;
    await lista(); await carregarAbertos(); aoMudar && aoMudar();
  };
}
// clique em qualquer botão 💬 do sistema
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-cmt]"); if (!b) return;
  e.stopPropagation(); e.preventDefault();
  abrirComentario(JSON.parse(b.dataset.cmt), () => document.dispatchEvent(new CustomEvent("comentarios-mudaram")));
}, true);

/* ---------- página "Comentários": tudo que os diretores pediram, para o financeiro executar ---------- */
export async function telaComentarios(main) {
  let filtro = "aberto";
  main.innerHTML = `<header class="band hero" style="padding-bottom:18px"><div class="wrap"><div class="top"><div><h1>Comentários</h1><div class="mute">Pedidos dos diretores sobre títulos e sobre a DRE · faça o que foi pedido e marque como executado</div></div>
    <div class="seg3" role="group" aria-label="Situação" id="kFiltro"><button data-f="aberto" aria-pressed="true">Em aberto</button><button data-f="executado" aria-pressed="false">Executados</button><button data-f="" aria-pressed="false">Todos</button></div></div></div></header>
    <section class="band"><div class="wrap card"><div class="scroll"><table id="kTab"></table></div></div></section>`;
  async function render() {
    await nomes();
    let q = sb.from("comentarios").select("*").order("criado_em", { ascending: false }).limit(500);
    if (filtro) q = q.eq("status", filtro);
    const { data, error } = await q;
    if (error) { $("kTab").innerHTML = `<tbody><tr><td>${esc(error.message)}</td></tr></tbody>`; return; }
    const MOD = { fluxo: "Fluxo de caixa", contas: "Contas a pagar", pagamentos: "Pagamentos do dia", dre: "DRE" };
    $("kTab").innerHTML = (data || []).length ? `<thead><tr><th>Quando</th><th class="l">Quem</th><th class="l">Sobre</th><th class="l">Comentário</th><th class="l">Situação</th></tr></thead><tbody>` +
      data.map((c) => { const pode = ctx.perfil.admin || podeEditar(c.modulo, c.empresa) || podeVer("comentarios");
        return `<tr><td>${when(c.criado_em)}</td><td class="l">${esc(NOMES[c.criado_por] || "—")}<div class="mute" style="font-size:12px">${esc(MOD[c.modulo] || c.modulo)}</div></td>
        <td class="wrapcell">${c.chave ? esc(c.resumo || "") : `${esc(short(c.empresa))} · ${esc(c.resumo || "")}`}${c.volpe_id ? `<div class="mute" style="font-size:12px">Volpe nº ${c.volpe_id}</div>` : ""}</td><td class="wrapcell"><b>${esc(c.texto)}</b></td>
        <td class="l">${c.status === "executado" ? `<span class="tag ok">executado</span><div class="mute" style="font-size:12px">${esc(NOMES[c.executado_por] || "")} · ${when(c.executado_em)}${c.resposta ? "<br>" + esc(c.resposta) : ""}</div>`
          : pode ? `<div class="cmtexec"><textarea placeholder="Observação (opcional)" data-resp="${c.id}" rows="2" maxlength="1000"></textarea><button type="button" data-exec="${c.id}">✔ Executado</button></div>` : '<span class="tag warn">em aberto</span>'}</td></tr>`; }).join("") + "</tbody>"
      : `<tbody><tr><td class="mute">Nenhum comentário ${filtro === "aberto" ? "em aberto" : filtro === "executado" ? "executado" : ""}.</td></tr></tbody>`;
  }
  $("kFiltro").addEventListener("click", (e) => { const b = e.target.closest("button[data-f]"); if (!b) return; filtro = b.dataset.f; for (const x of $("kFiltro").querySelectorAll("button")) x.setAttribute("aria-pressed", x === b); render(); });
  $("kTab").addEventListener("click", async (e) => { const id = e.target.dataset.exec; if (!id) return; e.target.disabled = true; const { error } = await executar(+id, $("kTab").querySelector(`[data-resp="${id}"]`)?.value); if (error) alert(error.message); await carregarAbertos(); render(); });
  render();
}
