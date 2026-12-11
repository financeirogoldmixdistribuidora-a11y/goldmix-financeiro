import { sb, ctx, contarSugestoes } from "./app.js?v=20261211145333";
import { $, esc, when } from "./util.js?v=20261211145333";

const ST = ["Nova", "Em andamento", "Feita", "Não será feita"];
const PAGINAS = ["Geral", "Pagamentos do dia", "Contas a pagar", "Fluxo de caixa", "Administração"];

export async function telaSugestoes(main) {
  const admin = ctx.perfil.admin;
  let L = [], NOMES = {};
  main.innerHTML = `
<section class="band"><div class="wrap">
  <h1 style="color:var(--navy)">Sugestões</h1>
  <p class="mute">Ideias de melhoria, correções ou novas análises para o sistema. ${admin ? "Você vê as sugestões de todos e pode responder." : "Você acompanha aqui o andamento e as respostas das suas sugestões."}</p>
  <form class="card" id="fSug" style="display:grid;gap:10px;margin-top:14px">
    <h2>Nova sugestão</h2>
    <label class="campo">Sobre qual parte<select id="gPag" style="max-width:320px">${PAGINAS.map((p) => `<option>${p}</option>`).join("")}</select></label>
    <label class="campo">O que você sugere<textarea id="gTxt" rows="5" required minlength="3" placeholder="ex.: no Fluxo de caixa, mostrar também os recebimentos de boletos"></textarea></label>
    <div class="bar" style="margin:0"><button class="pri">Enviar sugestão</button><span class="msg" id="gMsg"></span></div>
  </form>
  <div class="card" style="margin-top:16px"><div class="ahead"><h2>${admin ? "Todas as sugestões" : "Minhas sugestões"}</h2>${admin ? `<select id="gFil" aria-label="Filtrar status"><option value="">Todos os status</option>${ST.map((s) => `<option>${s}</option>`).join("")}</select>` : ""}</div><div id="gLista" class="mute">Carregando…</div></div>
</div></section>`;

  async function carregar() {
    const [{ data }, n] = await Promise.all([sb.from("sugestoes").select("*").order("criado_em", { ascending: false }), sb.rpc("nomes_usuarios")]);
    L = data || []; for (const r of n.data || []) NOMES[r.id] = r.nome; if (main.isConnected) render(); contarSugestoes();
  }
  function render() {
    const f = admin ? $("gFil").value : "";
    const arr = L.filter((s) => !f || s.status === f);
    $("gLista").classList.remove("mute");
    $("gLista").innerHTML = arr.map((s) => `<div class="sug2" data-id="${s.id}">
      <div class="ahead"><div><span class="tag ${s.status === "Feita" ? "ok" : s.status === "Nova" ? "hot" : ""}" style="margin:0 6px 0 0">${esc(s.status)}</span><b>${esc(s.pagina || "Geral")}</b> <span class="mute">· ${esc(NOMES[s.criado_por] || "–")} · ${when(s.criado_em)}</span></div>
        ${admin ? `<div class="apr"><select data-st aria-label="Status">${ST.map((o) => `<option ${o === s.status ? "selected" : ""}>${o}</option>`).join("")}</select></div>` : ""}</div>
      <div style="margin-top:6px;white-space:pre-wrap">${esc(s.texto)}</div>
      ${admin ? `<div class="bar"><input data-resp value="${esc(s.resposta || "")}" placeholder="Resposta para quem sugeriu" style="flex:1"><button data-salvar>Salvar resposta</button><button class="danger" data-apagar>Apagar</button></div>` : s.resposta ? `<div class="resp"><b>Resposta:</b> ${esc(s.resposta)}</div>` : ""}
    </div>`).join("") || '<p class="mute">Nenhuma sugestão ainda.</p>';
  }
  $("fSug").onsubmit = async (e) => {
    e.preventDefault();
    const m = $("gMsg"); m.className = "msg"; m.textContent = "Enviando…";
    const { error } = await sb.from("sugestoes").insert({ texto: $("gTxt").value.trim(), pagina: $("gPag").value, criado_por: ctx.user.id });
    if (error) { m.className = "msg err"; m.textContent = "Não foi possível enviar: " + error.message; return; }
    $("gTxt").value = ""; m.textContent = "Sugestão enviada. Obrigado!"; carregar();
  };
  if (admin) {
    $("gFil").onchange = render;
    $("gLista").addEventListener("change", async (e) => {
      if (!("st" in e.target.dataset)) return;
      const id = e.target.closest("[data-id]").dataset.id;
      await sb.from("sugestoes").update({ status: e.target.value, respondido_por: ctx.user.id, respondido_em: new Date().toISOString() }).eq("id", id); carregar();
    });
    $("gLista").addEventListener("click", async (e) => {
      const box = e.target.closest("[data-id]"); if (!box) return; const id = box.dataset.id;
      if ("salvar" in e.target.dataset) { await sb.from("sugestoes").update({ resposta: box.querySelector("[data-resp]").value.trim() || null, respondido_por: ctx.user.id, respondido_em: new Date().toISOString() }).eq("id", id); carregar(); }
      if ("apagar" in e.target.dataset && confirm("Apagar esta sugestão?")) { await sb.from("sugestoes").delete().eq("id", id); carregar(); }
    });
  }
  await carregar();
}
