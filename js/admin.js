import { sb, ctx } from "./app.js";
import { EMP, MODULOS, SUPABASE_URL } from "./config.js";
import { $, esc, when, senhaAleatoria } from "./util.js";

async function chamar(corpo) {
  const { data: { session } } = await sb.auth.getSession();
  const r = await fetch(SUPABASE_URL + "/functions/v1/usuarios", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + session.access_token }, body: JSON.stringify(corpo) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.erro || "Erro " + r.status);
  return j;
}

export async function telaAdmin(main) {
  main.innerHTML = `
<section class="band"><div class="wrap">
  <h1 style="color:var(--navy)">Administração</h1>
  <p class="mute">Crie os acessos e defina, para cada pessoa, quais módulos e empresas ela vê e onde pode lançar. As regras valem no próprio banco de dados: o que não estiver liberado não chega ao navegador da pessoa.</p>
  <div class="card" style="margin-top:16px">
    <h2>Novo acesso</h2>
    <div class="mute">A pessoa entra com o e-mail e a senha provisória abaixo e, no primeiro acesso, o sistema pede uma senha nova. Passe a senha provisória pessoalmente ou por mensagem direta.</div>
    <form class="ufrm" id="fNovo">
      <label>Nome<input id="nNome" required></label>
      <label>E-mail<input id="nEmail" type="email" required></label>
      <label>Senha provisória<input id="nSenha" required minlength="8"></label>
      <label class="chk"><input type="checkbox" id="nAdmin"> Administrador</label>
      <button class="pri">Criar acesso</button>
    </form>
    <div class="msg" id="nMsg"></div>
  </div>
  <div class="card ulist" style="margin-top:16px"><h2>Pessoas com acesso</h2><div id="uLista" class="mute">Carregando…</div></div>
  <div class="card" style="margin-top:16px"><h2>Atualizações do Volpe</h2><div class="mute">Últimas cópias de dados do banco do Volpe para o sistema.</div><div class="scroll"><table id="tSync"></table></div></div>
</div></section>`;
  $("nSenha").value = senhaAleatoria();

  let U = [], P = [];
  async function carregar() {
    const [u, p, s] = await Promise.all([
      sb.from("usuarios").select("*").order("nome"),
      sb.from("permissoes").select("*"),
      sb.from("sincronizacoes").select("*").order("em", { ascending: false }).limit(12),
    ]);
    U = u.data || []; P = p.data || [];
    renderLista();
    $("tSync").innerHTML = `<thead><tr><th>Quando</th><th class="l">Dados</th><th>Linhas</th><th class="l">Situação</th></tr></thead><tbody>` +
      (s.data || []).map((r) => `<tr><td>${when(r.em)}</td><td class="l">${r.tabela === "titulos_pagar" ? "Títulos a pagar" : r.tabela === "caixas_internos" ? "Caixas internos" : esc(r.tabela)}</td><td>${r.linhas ?? ""}</td><td class="l">${r.ok ? '<span class="tag ok">ok</span>' : '<span class="tag hot">erro</span> ' + esc(r.mensagem || "")}</td></tr>`).join("") + "</tbody>";
  }

  const nivel = (uid, mod, emp) => { const p = P.find((x) => x.usuario_id === uid && x.modulo === mod && x.empresa === emp); return p ? (p.pode_editar ? "editar" : "ver") : ""; };

  function renderLista() {
    $("uLista").classList.remove("mute");
    $("uLista").innerHTML = U.map((u) => `<details data-u="${u.id}"><summary><b>${esc(u.nome)}</b><span class="mute">${esc(u.email)}</span>${u.admin ? '<span class="tag ok">administrador</span>' : ""}${u.ativo ? "" : '<span class="tag hot">desativado</span>'}${u.trocar_senha ? '<span class="tag">aguardando 1º acesso</span>' : ""}</summary>
      ${u.admin ? '<p class="mute">Administradores veem e editam tudo.</p>' : `<div class="scroll"><div class="bar" style="margin-top:4px"><span class="mute">Todos os módulos, todas as unidades:</span><button type="button" data-tudo="editar">Ver e lançar</button><button type="button" data-tudo="ver">Só ver</button><button type="button" data-tudo="">Tirar tudo</button></div>
        <table class="perm"><thead><tr><th>Módulo</th><th>Todas as unidades</th>${EMP.map(([k, n]) => `<th>${esc(n.replace("GOLDMIX ", ""))}</th>`).join("")}</tr></thead><tbody>${
        MODULOS.map(([m, mn]) => { const vs = EMP.map(([k]) => nivel(u.id, m, k)), igual = vs.every((x) => x === vs[0]) ? vs[0] : "mix"; return `<tr><td>${esc(mn)}</td><td><select data-todas="${m}" aria-label="${esc(mn)} em todas as unidades" style="font-weight:600"><option value="mix" ${igual === "mix" ? "selected" : ""} disabled>Varia</option><option value="" ${igual === "" ? "selected" : ""}>—</option><option value="ver" ${igual === "ver" ? "selected" : ""}>Ver</option><option value="editar" ${igual === "editar" ? "selected" : ""}>Ver e lançar</option></select></td>${EMP.map(([k]) => { const v = nivel(u.id, m, k); return `<td><select data-m="${m}" data-e="${k}" aria-label="${esc(mn)} ${k}"><option value="" ${v === "" ? "selected" : ""}>—</option><option value="ver" ${v === "ver" ? "selected" : ""}>Ver</option><option value="editar" ${v === "editar" ? "selected" : ""}>Ver e lançar</option></select></td>`; }).join("")}</tr>`; }).join("")}</tbody></table></div>
        <div class="bar"><button class="pri" data-act="salvar">Salvar permissões</button></div>`}
      <div class="bar"><button data-act="senha">Redefinir senha</button>${u.id === ctx.user.id ? "" : `<button data-act="ativo">${u.ativo ? "Desativar acesso" : "Reativar acesso"}</button>`}<span class="msg" data-msg></span></div>
    </details>`).join("") || '<p class="mute">Ninguém cadastrado.</p>';
  }

  // atalhos: uma linha (módulo) em todas as unidades, ou tudo de uma vez
  const sincTodas = (tr) => { const vs = [...tr.querySelectorAll("select[data-e]")].map((x) => x.value), t = tr.querySelector("select[data-todas]"); t.value = vs.every((x) => x === vs[0]) ? vs[0] : "mix"; };
  $("uLista").addEventListener("change", (ev) => {
    const s = ev.target;
    if (s.dataset.todas) { for (const x of s.closest("tr").querySelectorAll("select[data-e]")) x.value = s.value; }
    else if (s.dataset.e) sincTodas(s.closest("tr"));
  });
  $("uLista").addEventListener("click", (ev) => {
    const b = ev.target.closest("button[data-tudo]"); if (!b) return;
    const box = b.closest("details");
    for (const x of box.querySelectorAll("select[data-e]")) x.value = b.dataset.tudo;
    for (const tr of box.querySelectorAll("table.perm tbody tr")) sincTodas(tr);
    const msg = box.querySelector("[data-msg]"); msg.className = "msg"; msg.textContent = "Marcado. Clique em Salvar permissões para gravar.";
  });

  $("uLista").addEventListener("click", async (ev) => {
    const act = ev.target.dataset.act; if (!act) return;
    const box = ev.target.closest("details"), uid = box.dataset.u, u = U.find((x) => x.id === uid), msg = box.querySelector("[data-msg]");
    const say = (t, err) => { msg.textContent = t; msg.className = "msg" + (err ? " err" : ""); };
    ev.target.disabled = true;
    try {
      if (act === "salvar") {
        const linhas = [...box.querySelectorAll("select[data-m]")].filter((s) => s.value).map((s) => ({ usuario_id: uid, modulo: s.dataset.m, empresa: s.dataset.e, pode_editar: s.value === "editar" }));
        const d = await sb.from("permissoes").delete().eq("usuario_id", uid); if (d.error) throw d.error;
        if (linhas.length) { const i = await sb.from("permissoes").insert(linhas); if (i.error) throw i.error; }
        P = P.filter((p) => p.usuario_id !== uid).concat(linhas);
        say("Permissões salvas. Valem no próximo acesso (ou ao recarregar a página).");
      } else if (act === "senha") {
        const nova = senhaAleatoria();
        if (!confirm(`Definir uma nova senha provisória para ${u.nome}?`)) { ev.target.disabled = false; return; }
        await chamar({ acao: "senha", id: uid, senha: nova });
        say(`Nova senha provisória: ${nova} — passe para ${u.nome}. No próximo acesso o sistema pede uma senha nova.`);
        u.trocar_senha = true;
      } else if (act === "ativo") {
        if (!confirm(`${u.ativo ? "Desativar" : "Reativar"} o acesso de ${u.nome}?`)) { ev.target.disabled = false; return; }
        await chamar({ acao: "ativo", id: uid, ativo: !u.ativo });
        u.ativo = !u.ativo; renderLista(); return;
      }
    } catch (e) { say(e.message || String(e), true); }
    ev.target.disabled = false;
  });

  $("fNovo").onsubmit = async (e) => {
    e.preventDefault();
    const m = $("nMsg"); m.className = "msg"; m.textContent = "Criando…";
    const nome = $("nNome").value.trim(), email = $("nEmail").value.trim(), senha = $("nSenha").value;
    try {
      await chamar({ acao: "criar", nome, email, senha, admin: $("nAdmin").checked });
      m.textContent = `Acesso criado para ${nome}. E-mail: ${email} · senha provisória: ${senha}. Agora abra o nome dela(e) abaixo e libere os módulos e empresas.`;
      $("fNovo").reset(); $("nSenha").value = senhaAleatoria();
      await carregar();
    } catch (err) { m.className = "msg err"; m.textContent = err.message; }
  };

  await carregar();
}
