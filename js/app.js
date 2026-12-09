import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { SUPABASE_URL, SUPABASE_KEY, EMP, MODULOS } from "./config.js";
import { $, esc } from "./util.js";
import { telaPagamentos } from "./pagamentos.js";
import { telaAdmin } from "./admin.js";
import { telaFluxo } from "./fluxo.js";
import { telaContas } from "./contas.js";
import { telaSugestoes } from "./sugestoes.js";
import { telaEndiv } from "./endiv.js";
import { telaFechamento } from "./fechamento.js";
import { telaDre } from "./dre.js";

export const sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
export const ctx = { user: null, perfil: null, perms: [] };

// o que a pessoa pode ver/editar
export const podeVer = (mod, emp) => ctx.perfil?.admin || ctx.perms.some((p) => p.modulo === mod && (!emp || p.empresa === emp));
export const podeEditar = (mod, emp) => ctx.perfil?.admin || ctx.perms.some((p) => p.modulo === mod && p.pode_editar && (!emp || p.empresa === emp));
export const empresasVisiveis = (mod) => EMP.filter(([k]) => podeVer(mod, k));

const app = $("app");

function telaLogin(msg = "") {
  app.innerHTML = `<div class="login">
    <div style="text-align:center;margin-bottom:18px"><div class="brand blogin"><img src="img/logo-azul.png" alt="Goldmix" class="logo"><span>Financeiro</span></div></div>
    <form class="card" id="fLogin">
      <h2>Entrar</h2>
      <label>E-mail<input type="email" id="lEmail" autocomplete="username" required></label>
      <label>Senha<input type="password" id="lSenha" autocomplete="current-password" required></label>
      <button class="pri" id="lBtn">Entrar</button>
      <div class="msg ${msg ? "err" : ""}" id="lMsg">${esc(msg)}</div>
      <div class="mute">Esqueceu a senha ou ainda não tem acesso? Fale com a administradora do sistema.</div>
    </form></div>`;
  $("fLogin").onsubmit = async (e) => {
    e.preventDefault();
    $("lBtn").disabled = true; $("lMsg").className = "msg"; $("lMsg").textContent = "Entrando…";
    const { error } = await sb.auth.signInWithPassword({ email: $("lEmail").value.trim(), password: $("lSenha").value });
    if (error) { $("lBtn").disabled = false; $("lMsg").className = "msg err"; $("lMsg").textContent = /invalid/i.test(error.message) ? "E-mail ou senha incorretos." : /banned/i.test(error.message) ? "Este acesso está desativado." : error.message; return; }
    iniciar();
  };
}

function trocarSenha(obrigatoria) {
  const m = document.createElement("div");
  m.className = "modal";
  m.innerHTML = `<form class="card" id="fSenha">
    <h2>${obrigatoria ? "Crie sua senha" : "Trocar senha"}</h2>
    <div class="mute">${obrigatoria ? "Este é seu primeiro acesso (ou sua senha foi redefinida). Escolha uma senha só sua, com 8 caracteres ou mais." : "Mínimo de 8 caracteres."}</div>
    <label>Nova senha<input type="password" id="s1" autocomplete="new-password" minlength="8" required></label>
    <label>Repita a nova senha<input type="password" id="s2" autocomplete="new-password" minlength="8" required></label>
    <div class="bar" style="margin:0"><button class="pri">Salvar senha</button>${obrigatoria ? "" : '<button type="button" id="sCanc">Cancelar</button>'}</div>
    <div class="msg" id="sMsg"></div></form>`;
  document.body.appendChild(m);
  if (!obrigatoria) m.querySelector("#sCanc").onclick = () => m.remove();
  m.querySelector("#fSenha").onsubmit = async (e) => {
    e.preventDefault();
    const a = m.querySelector("#s1").value, b = m.querySelector("#s2").value, msg = m.querySelector("#sMsg");
    if (a.length < 8) { msg.className = "msg err"; msg.textContent = "Use 8 caracteres ou mais."; return; }
    if (a !== b) { msg.className = "msg err"; msg.textContent = "As duas senhas não são iguais."; return; }
    const { error } = await sb.auth.updateUser({ password: a });
    if (error) { msg.className = "msg err"; msg.textContent = /different|same/i.test(error.message) ? "A nova senha precisa ser diferente da provisória." : error.message; return; }
    await sb.rpc("senha_trocada");
    ctx.perfil.trocar_senha = false;
    m.remove();
    rota();
  };
}

function casca(atual) {
  const links = [];
  if (podeVer("pagamentos")) links.push(["pagamentos", "Pagamentos do dia", "M3 6h18M3 12h18M3 18h12"]);
  if (podeVer("contas")) links.push(["contas", "Contas a pagar", "M4 4h16v16H4zM8 9h8M8 13h8M8 17h5"]);
  if (podeVer("fluxo")) links.push(["fluxo", "Fluxo de caixa", "M3 17l5-5 4 4 8-8M15 8h5v5"]);
  if (podeVer("endiv")) links.push(["endiv", "Endividamento", "M3 21h18M5 21V10l7-5 7 5v11M9 21v-6h6v6"]);
  if (podeVer("fechamento")) links.push(["fechamento", "Fechamento", "M9 3h6v4H9zM5 5h4M15 5h4v16H5V5M9 12h6M9 16h4"]);
  if (podeVer("dre")) links.push(["dre", "DRE", "M4 4h16v16H4zM4 9h16M9 9v11"]);
  if (podeVer("sugestoes")) links.push(["sugestoes", "Sugestões", "M12 3a7 7 0 0 0-4 12.7V18h8v-2.3A7 7 0 0 0 12 3zM9 21h6"]);
  if (ctx.perfil.admin) links.push(["admin", "Administração", "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0"]);
  const ico = (d) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  app.innerHTML = `<div class="shell">
    <aside class="side" id="side">
      <div class="brand"><img src="img/logo-branco.png" alt="Goldmix" class="logo"><span>Financeiro</span></div>
      <button class="menuBtn" id="bMenu" aria-expanded="false" aria-controls="sideNav">Menu</button>
      <div class="sideNav" id="sideNav">
        <nav>${links.map(([k, n, d]) => `<a href="#/${k}" ${k === atual ? 'aria-current="page"' : ""}>${ico(d)}<span>${n}</span></a>`).join("")}</nav>
        <div class="who"><div class="nm">${esc(ctx.perfil.nome)}</div><button id="bSenha">Trocar senha</button><button id="bSair">Sair</button></div>
      </div>
    </aside>
    <main id="main"></main></div>`;
  $("bSair").onclick = async () => { await sb.auth.signOut(); location.hash = ""; telaLogin(); };
  $("bSenha").onclick = () => trocarSenha(false);
  $("bMenu").onclick = () => { const o = $("side").classList.toggle("open"); $("bMenu").setAttribute("aria-expanded", o); };
  return $("main");
}

function rota() {
  if (!ctx.perfil) return;
  if (ctx.perfil.trocar_senha) { app.innerHTML = ""; trocarSenha(true); return; }
  let r = (location.hash.replace(/^#\/?/, "") || "").split("?")[0];
  const ok = { pagamentos: podeVer("pagamentos"), contas: podeVer("contas"), fluxo: podeVer("fluxo"), endiv: podeVer("endiv"), fechamento: podeVer("fechamento"), dre: podeVer("dre"), sugestoes: podeVer("sugestoes"), admin: ctx.perfil.admin };
  if (!ok[r]) r = ["pagamentos", "contas", "fluxo", "endiv", "fechamento", "dre", "sugestoes", "admin"].find((k) => ok[k]) || "";
  if (!r) { casca(""); $("main").innerHTML = `<div class="band"><div class="wrap card"><h2>Sem acesso liberado</h2><p class="mute">Seu login está ativo, mas ainda não tem nenhum módulo liberado. Peça à administradora para liberar.</p></div></div>`; return; }
  const main = casca(r);
  if (r === "pagamentos") telaPagamentos(main);
  else if (r === "admin") telaAdmin(main);
  else if (r === "contas") telaContas(main);
  else if (r === "sugestoes") telaSugestoes(main);
  else if (r === "endiv") telaEndiv(main);
  else if (r === "fechamento") telaFechamento(main);
  else if (r === "dre") telaDre(main);
  else telaFluxo(main);
}

async function iniciar() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return telaLogin();
  ctx.user = session.user;
  const [{ data: perfil }, { data: perms }] = await Promise.all([
    sb.from("usuarios").select("id,nome,email,admin,ativo,trocar_senha").eq("id", ctx.user.id).maybeSingle(),
    sb.from("permissoes").select("modulo,empresa,pode_editar").eq("usuario_id", ctx.user.id),
  ]);
  if (!perfil || !perfil.ativo) { await sb.auth.signOut(); return telaLogin("Este acesso não está ativo. Fale com a administradora."); }
  ctx.perfil = perfil; ctx.perms = perms || [];
  rota();
}

window.addEventListener("hashchange", rota);
sb.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_OUT") { ctx.perfil = null; telaLogin(); } });
iniciar();
