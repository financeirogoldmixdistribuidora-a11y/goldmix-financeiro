// Manuais do sistema: cada pessoa vê só os manuais do cargo dela (regra no banco, SQL 31) e o PDF abre aqui dentro.
// A administradora envia ou troca o PDF de cada manual nesta mesma página.
import { sb, ctx, VER_COMO } from "./app.js?v=20261211172950";
import { $, esc, dmy } from "./util.js?v=20261211172950";

const PASTA = "manuais";

export async function telaManuais(main) {
  const adm = ctx.perfil.admin && !VER_COMO;
  main.innerHTML = `
<header class="band hero" style="padding-bottom:18px"><div class="wrap">
  <div class="top"><div><h1>Manuais</h1><div class="mute">Passo a passo do sistema para o seu cargo. Clique num manual para abrir.</div></div></div>
</div></header>
<section class="band"><div class="wrap" id="mCorpo"><p class="mute">Carregando…</p></div></section>`;

  let M = [], ARQ = {}, URLATUAL = null;
  async function carregar() {
    const [{ data: vis, error }, { data: lista }, arq] = await Promise.all([
      sb.rpc("manuais_visiveis"), sb.from("manuais").select("*").order("ordem"), sb.storage.from(PASTA).list("", { limit: 100 }),
    ]);
    if (error) throw error;
    const pode = new Set((vis || []).map((v) => (typeof v === "string" ? v : v.manuais_visiveis)));
    M = (lista || []).filter((m) => pode.has(m.codigo));
    ARQ = {}; for (const f of arq.data || []) ARQ[f.name] = f;
  }

  function lista() {
    if (!M.length) { $("mCorpo").innerHTML = `<div class="card"><p class="mute">Nenhum manual liberado para o seu acesso.</p></div>`; return; }
    $("mCorpo").innerHTML = `<div class="mgrid">${M.map((m) => { const f = ARQ[m.codigo + ".pdf"], quando = f?.updated_at || f?.created_at;
      return `<div class="card mcard"><div class="mico" aria-hidden="true">📘</div><div style="flex:1"><h2>${esc(m.titulo)}</h2><div class="mute">${esc(m.descricao || "")}</div>
        ${f ? `<div class="mute" style="font-size:12px;margin-top:4px">atualizado em ${dmy(String(quando).slice(0, 10))}</div>` : ""}
        <div class="bar" style="margin-top:10px">${f ? `<button class="pri" data-abrir="${m.codigo}">Abrir manual</button><button type="button" data-baixar="${m.codigo}">Baixar</button>` : '<span class="mute">O manual ainda não foi publicado.</span>'}</div>
          ${adm ? `<label class="mup"><input type="file" accept="application/pdf" data-up="${m.codigo}" hidden><span>📤 ${f ? "Trocar o PDF" : "Subir o PDF deste manual"}</span> <span class="mute">(só a administradora vê)</span></label>` : ""}</div></div>`; }).join("")}</div>
      ${adm ? `<p class="mute" style="margin-top:14px">Você vê todos os manuais porque é administradora. Cada pessoa vê só os do cargo dela: operadora, gerente, solicitante, laboratório, financeiro (quem lança) ou diretoria (quem aprova).</p>` : ""}`;
  }

  async function abrir(cod) {
    const m = M.find((x) => x.codigo === cod); if (!m) return;
    $("mCorpo").innerHTML = `<div class="bar" style="margin:0 0 10px"><button type="button" id="mVolta">← Voltar aos manuais</button><b>${esc(m.titulo)}</b><button type="button" data-baixar="${m.codigo}" style="margin-left:auto">Baixar PDF</button></div><div class="card mview"><p class="mute">Abrindo…</p></div>`;
    $("mVolta").onclick = lista;
    // baixa o PDF para dentro da página e mostra daqui (não depende de o servidor de arquivos aceitar ser exibido em quadro)
    const { data, error } = await sb.storage.from(PASTA).download(cod + ".pdf");
    if (!main.isConnected) return;
    if (error || !data) { main.querySelector(".mview").innerHTML = `<p class="msg err">Não foi possível abrir o manual.</p>`; return; }
    if (URLATUAL) URL.revokeObjectURL(URLATUAL);
    URLATUAL = URL.createObjectURL(new Blob([data], { type: "application/pdf" }));
    main.querySelector(".mview").innerHTML = `<iframe src="${URLATUAL}#view=FitH" title="${esc(m.titulo)}"></iframe>`;
  }

  async function baixar(cod) {
    const m = M.find((x) => x.codigo === cod), { data, error } = await sb.storage.from(PASTA).download(cod + ".pdf");
    if (error || !data) return alert("Não foi possível baixar o manual.");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([data], { type: "application/pdf" }));
    a.download = `Manual ${m ? m.titulo : cod}.pdf`; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  async function enviar(cod, arq) {
    if (!arq) return;
    if (arq.type !== "application/pdf") return alert("Escolha um arquivo PDF.");
    const { error } = await sb.storage.from(PASTA).upload(cod + ".pdf", arq, { upsert: true, contentType: "application/pdf", cacheControl: "60" });
    if (error) return alert("Não foi possível enviar: " + error.message);
    await carregar(); lista();
  }

  $("mCorpo").addEventListener("click", (e) => { const b = e.target.closest("[data-abrir]"); if (b) return abrir(b.dataset.abrir); const d = e.target.closest("[data-baixar]"); if (d) baixar(d.dataset.baixar); });
  $("mCorpo").addEventListener("change", (e) => { const i = e.target.closest("[data-up]"); if (i) enviar(i.dataset.up, i.files[0]); });

  try { await carregar(); } catch (err) {
    $("mCorpo").innerHTML = `<div class="card"><p class="msg err">${/manuais|does not exist|function/i.test(err.message || "") ? "Falta rodar o arquivo 31 no Supabase." : esc(err.message || String(err))}</p></div>`; return;
  }
  lista();
}
