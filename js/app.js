import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { SUPABASE_URL, SUPABASE_KEY, EMP, MODULOS } from "./config.js?v=20261218162257";
import { $, esc, ymd } from "./util.js?v=20261218162257";
import { telaPagamentos } from "./pagamentos.js?v=20261218162257";
import { telaAdmin } from "./admin.js?v=20261218162257";
import { telaFluxo } from "./fluxo.js?v=20261218162257";
import { telaContas } from "./contas.js?v=20261218162257";
import { telaSugestoes } from "./sugestoes.js?v=20261218162257";
import { telaEndiv } from "./endiv.js?v=20261218162257";
import { telaFechamento } from "./fechamento.js?v=20261218162257";
import { telaDre } from "./dre.js?v=20261218162257";
import { telaAtendimento } from "./atendimento.js?v=20261218162257";
import { telaCobranca } from "./cobranca.js?v=20261218162257";
import { telaResumo } from "./resumo.js?v=20261218162257";
import { avisarAprovacoes } from "./aprovacoes.js?v=20261218162257";
import { telaComentarios, carregarAbertos } from "./comentarios.js?v=20261218162257";
import { iniciarNotificacoes, botaoNotif } from "./notificacoes.js?v=20261218162257";
import { abrirBusca } from "./busca.js?v=20261218162257";
import { telaCaixa, veCaixa } from "./caixa.js?v=20261218162257";
import { telaPrestacao, vePrestacao } from "./prestacao.js?v=20261218162257";
import { telaSolicitacoes, telaVouchers, veSolicitacoes, veVouchers } from "./os.js?v=20261218162257";
import { telaCredito, veCredito } from "./credito.js?v=20261218162257";
import { telaManuais } from "./manuais.js?v=20261218162257";
import { atualizarAlertas } from "./alertas.js?v=20261218162257";
import { telaFiscal, veFiscal } from "./fiscal.js?v=20261218162257";
import { telaApuracao, veApuracao } from "./fiscal_apuracao.js?v=20261218162257";
import { colocarBotao } from "./atualizar.js?v=20261218162257";
import { telaReceber, veReceber } from "./receber.js?v=20261218162257";
import { ligarAjuda } from "./ajuda.js?v=20261218162257";
import { oferecerTutorial, iniciarTutorial } from "./tutorial.js?v=20261218162257";
import { telaBoletosSol, veBoletosSol } from "./boletos_sol.js?v=20261218162257";
import { telaProjetos, veProjetos } from "./projetos.js?v=20261218162257";
import { telaAtividades, veAtividades } from "./atividades.js?v=20261218162257";
import { telaSegmentos, veSegmentos } from "./segmentos.js?v=20261218162257";
import { telaConciliacao, veConciliacao } from "./conciliacao.js?v=20261218162257";

/* "Ver como": a administradora abre o sistema com as permissões de outra pessoa. O banco só aceita o cabeçalho
   x-ver-como de administradora (regra no SQL 17) e, nesse modo, nada é gravado — aqui também bloqueamos qualquer gravação. */
export const VER_COMO = (() => { try { const v = JSON.parse(sessionStorage.getItem("ver_como") || "null"); return v && /^[0-9a-f-]{36}$/.test(v.id) ? v : null; } catch { return null; } })();
const LEITURA_OK = /\/rpc\/(nomes_usuarios|buscar_valor|manuais_visiveis|os_sugerir_conciliacao|cred_duplicadas|boleto_motivo)\b/; // funções que só leem
function fetchVerComo(url, init = {}) {
  const u = String(url), m = (init.method || "GET").toUpperCase();
  if (VER_COMO && ((u.includes("/rest/v1/") && !["GET", "HEAD"].includes(m) && !LEITURA_OK.test(u)) || u.includes("/functions/v1/")))
    return Promise.resolve(new Response(JSON.stringify({ message: "Modo \"Ver como\": somente leitura. Nada foi gravado.", code: "VER_COMO" }), { status: 403, headers: { "Content-Type": "application/json" } }));
  if (u.includes("/rest/v1/") && !["GET", "HEAD"].includes(m)) window.__ultimaGravacao = Date.now(); // notificações: não avisar a pessoa do que ela mesma acabou de fazer
  return fetch(url, init);
}
export const sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true }, global: { fetch: fetchVerComo, headers: VER_COMO ? { "x-ver-como": VER_COMO.id } : {} } });
export const ctx = { user: null, perfil: null, perms: [], papeis: [], real: null };
// bolinha no menu: sugestões novas (só a administradora responde)
export async function contarSugestoes() {
  if (!ctx.perfil?.admin) return;
  const { count } = await sb.from("sugestoes").select("id", { count: "exact", head: true }).eq("status", "Nova");
  const b = document.getElementById("navSug"); if (b) { b.textContent = count || ""; b.style.display = count ? "" : "none"; }
}
export function sairVerComo() { sessionStorage.removeItem("ver_como"); location.hash = "#/admin"; location.reload(); }

// o que a pessoa pode ver/editar
export const podeVer = (mod, emp) => ctx.perfil?.admin || ctx.perms.some((p) => p.modulo === mod && (!emp || p.empresa === emp));
export const podeEditar = (mod, emp) => ctx.perfil?.admin || ctx.perms.some((p) => p.modulo === mod && p.pode_editar && (!emp || p.empresa === emp));
// Operadora de caixa (papel ativo em alguma loja): não exporta nada nem vê dados reservados ao financeiro, mesmo tendo outros módulos.
export const ehOperadora = () => !ctx.perfil?.admin && ctx.papeis.some((p) => p.papel === "operadora");
export const podeExportar = () => !ehOperadora();
function travarExportacao() {
  const bloq = !podeExportar();
  document.body.classList.toggle("semExportar", bloq); // esconde todo botão marcado com data-exp
  if (bloq && window.XLSX && !window.XLSX.__travado) { window.XLSX.writeFile = () => alert("Exportação não liberada para o seu acesso."); window.XLSX.__travado = true; }
}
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

/* Menu em grupos. Grupo sem nenhuma página liberada não aparece; se a pessoa só tem um grupo, o menu fica sem títulos.
   "Solicitações" junta tudo o que se pede ao financeiro (compras/pagamentos, vouchers, análise de crédito, boletos).
   Quem não é do financeiro vê os grupos sempre abertos; o financeiro (mais páginas) vê os grupos recolhíveis. */
const GRUPOS = [
  { id: "fin", nome: "Financeiro", mods: ["pagamentos", "contas", "receber", "conciliacao", "fluxo", "endiv", "fechamento", "dre", "segmentos"] },
  { id: "sol", nome: "Solicitações", mods: ["solicitacoes", "vouchers", "credito", "boletos_sol"] },
  { id: "atd", nome: "Atendimento", mods: ["atendimento", "cobranca"] },
  { id: "os", nome: "Caixa e prestação de contas", mods: ["caixa", "prestacao"] },
  { id: "fis", nome: "Fiscal", mods: ["fiscal", "fiscal_apuracao"] },
  { id: "ges", nome: "Gestão", mods: ["projetos", "atividades"] },
];
function menu(links, atual, ico) {
  const a = ([k, n, d]) => `<a href="#/${k}" ${k === atual ? 'aria-current="page"' : ""}>${ico(d)}<span>${n}${["comentarios", "sugestoes", "admin", "manuais", "resumo"].includes(k) ? "" : `<span class="navb" data-nb="${k}" hidden></span>`}</span></a>`;
  const grupos = GRUPOS.map((g) => ({ ...g, itens: links.filter(([k]) => g.mods.includes(k)) })).filter((g) => g.itens.length);
  const topo = links.filter(([k]) => k === "resumo"); // Resumo do dia fica no alto, fora dos grupos
  const soltos = links.filter(([k]) => k !== "resumo" && !GRUPOS.some((g) => g.mods.includes(k)));
  const doFinanceiro = ctx.perfil.admin || ["pagamentos", "contas", "receber", "fluxo", "solicitacoes", "vouchers"].some((m) => podeVer(m));
  if (grupos.length < 2 && (doFinanceiro || !grupos.some((g) => g.id === "sol"))) return [...topo, ...grupos.flatMap((g) => g.itens), ...soltos].map(a).join("");
  if (!doFinanceiro) // quem só pede: grupos abertos, sem recolher (o de Solicitações mostra o título mesmo sozinho)
    return topo.map(a).join("") + grupos.map((g) => `<div class="grupo fixo" data-g="${g.id}"><div class="gtit">${g.nome}<span class="navb" data-nbg="${g.id}" hidden></span></div>${g.itens.map(a).join("")}</div>`).join("") + (soltos.length ? `<div class="soltos">${soltos.map(a).join("")}</div>` : "");
  return topo.map(a).join("") + grupos.map((g) => {
    const aberto = g.itens.some(([k]) => k === atual); // só o grupo da página atual fica aberto
    return `<details class="grupo" data-g="${g.id}" ${aberto ? "open" : ""}><summary><span>${g.nome}<span class="navb" data-nbg="${g.id}" hidden></span></span></summary>${g.itens.map(a).join("")}</details>`;
  }).join("") + (soltos.length ? `<div class="soltos">${soltos.map(a).join("")}</div>` : "");
}

function casca(atual) {
  const links = [];
  if (podeVer("resumo")) links.push(["resumo", "Resumo do dia", "M3 13h4v8H3zM10 9h4v12h-4zM17 4h4v17h-4z"]);
  if (podeVer("pagamentos")) links.push(["pagamentos", "Pagamentos do dia", "M3 6h18M3 12h18M3 18h12"]);
  if (podeVer("contas")) links.push(["contas", "Contas a pagar", "M4 4h16v16H4zM8 9h8M8 13h8M8 17h5"]);
  if (veReceber()) links.push(["receber", "Contas a receber", "M12 2v20M17 6H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"]);
  if (veConciliacao()) links.push(["conciliacao", "Conciliação bancária", "M4 7h16M4 12h16M4 17h10M17 15l2 2 4-4"]);
  if (podeVer("fluxo")) links.push(["fluxo", "Fluxo de caixa", "M3 17l5-5 4 4 8-8M15 8h5v5"]);
  if (podeVer("endiv")) links.push(["endiv", "Endividamento", "M3 21h18M5 21V10l7-5 7 5v11M9 21v-6h6v6"]);
  if (podeVer("fechamento")) links.push(["fechamento", "Fechamento", "M9 3h6v4H9zM5 5h4M15 5h4v16H5V5M9 12h6M9 16h4"]);
  if (podeVer("dre")) links.push(["dre", "DRE", "M4 4h16v16H4zM4 9h16M9 9v11"]);
  if (veSegmentos()) links.push(["segmentos", "Segmentos", "M4 6h16M4 12h10M4 18h6M17 15l3 3-3 3"]);
  if (podeVer("atendimento")) links.push(["atendimento", "Atendimento (lab)", "M4 13a8 8 0 0 1 16 0M4 13v3a2 2 0 0 0 2 2h1v-6H6M20 13v3a2 2 0 0 1-2 2h-1v-6h1"]);
  if (podeVer("cobranca")) links.push(["cobranca", "Cobrança (lab)", "M6 2h9l5 5v15H6zM14 2v6h6M9 13h6M9 17h6"]);
  if (ctx.perfil.admin || podeVer("comentarios")) links.push(["comentarios", 'Comentários <span class="navb" id="navCmt" style="display:none"></span>', "M4 5h16v11H8l-4 4z"]);
  if (veSolicitacoes()) links.push(["solicitacoes", "Compras e pagamentos", "M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.5L21 8H6M10 21h.01M18 21h.01"]);
  if (veVouchers()) links.push(["vouchers", "Vouchers", "M3 7h18v4a2 2 0 0 0 0 4v4H3v-4a2 2 0 0 0 0-4zM13 7v12"]);
  if (veCredito()) links.push(["credito", "Análise de crédito", "M3 6h18v12H3zM3 10h18M7 15h4"]);
  if (veBoletosSol()) links.push(["boletos_sol", "Boletos para clientes", "M3 5h18v14H3zM6 9v6M9 9v6M11 9v6M14 9v6M16 9v6M18 9v6"]);
  if (veCaixa()) links.push(["caixa", "Caixa", "M5 3h14v18H5zM8 7h8M8 11h2M12 11h2M8 15h2M12 15h2M16 11v4"]);
  if (vePrestacao()) links.push(["prestacao", "Prestação de Contas", "M6 2h9l5 5v15H6zM14 2v6h6M9 13h6M9 17h4"]);
  if (veFiscal()) links.push(["fiscal", "Emissão de NF e cupom", "M6 2h9l5 5v15H6zM14 2v6h6M9 12h6M9 16h6M9 20h3"]);
  if (veApuracao()) links.push(["fiscal_apuracao", "Apuração de impostos", "M4 20V10M10 20V4M16 20v-7M22 20H2"]);
  if (veProjetos()) links.push(["projetos", "Projetos", "M3 7h18v13H3zM8 7V4h8v3M3 12h18"]);
  if (veAtividades()) links.push(["atividades", "Atividades do financeiro", "M4 20V12M10 20V6M16 20v-9M22 20H2M4 9l6-4 6 5 5-4"]);
  if (podeVer("sugestoes") || ctx.perfil.admin) links.push(["sugestoes", 'Sugestões <span class="navb" id="navSug" style="display:none"></span>', "M12 3a7 7 0 0 0-4 12.7V18h8v-2.3A7 7 0 0 0 12 3zM9 21h6"]);
  links.push(["manuais", "Manuais", "M4 5a2 2 0 0 1 2-2h12v16H6a2 2 0 0 0-2 2zM4 21V5M8 7h6"]);
  if (ctx.perfil.admin) links.push(["admin", "Administração", "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0"]);
  const ico = (d) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  app.innerHTML = `<div class="shell">
    <aside class="side" id="side">
      <div class="brand"><img src="img/logo-branco.png" alt="Goldmix" class="logo"><span>Financeiro</span></div>
      <button class="menuBtn" id="bMenu" aria-expanded="false" aria-controls="sideNav">Menu</button>
      <div class="sideNav" id="sideNav">
        ${ctx.perfil.admin || ["pagamentos", "contas", "fluxo", "fechamento"].some((m) => podeVer(m)) ? '<form class="busca" id="fBusca" role="search"><input type="search" id="iBusca" placeholder="Buscar pagamento…" aria-label="Buscar fornecedor, documento ou valor" title="Fornecedor, documento, referência ou valor (atalho: Ctrl+K)"></form>' : ""}
        <nav>${menu(links, atual, ico)}</nav>
        <div class="who"><div class="nm">${esc(ctx.perfil.nome)}</div><div class="ver" title="Versão do sistema aberta neste navegador">versão ${esc((new URL(import.meta.url).searchParams.get("v") || "dev").slice(4, 12).replace(/^(\d\d)(\d\d)(\d\d)(\d\d)/, "$2/$1 $3:$4"))}</div>${VER_COMO ? "" : botaoNotif()}${VER_COMO ? "" : '<button id="bSenha">Trocar senha</button>'}<button id="bTour" title="Tour rápido pelo menu">Ver tutorial</button><button id="bSair">Sair</button></div>
      </div>
    </aside>
    <main id="main"></main></div>${VER_COMO ? `<div class="vercomo" role="status">👁 Você está vendo o sistema como <b>${esc(ctx.perfil.nome)}</b> — só o que essa pessoa vê. Somente leitura. <button type="button" id="bSairVC">Voltar para o meu acesso</button></div>` : ""}`;
  if (VER_COMO) { document.body.classList.add("emVerComo"); $("bSairVC").onclick = sairVerComo; }
  if ($("fBusca")) $("fBusca").onsubmit = (e) => { e.preventDefault(); abrirBusca($("iBusca").value); };
  $("bSair").onclick = async () => { sessionStorage.removeItem("ver_como"); await sb.auth.signOut(); location.hash = ""; location.reload(); };
  if ($("bSenha")) $("bSenha").onclick = () => trocarSenha(false);
  $("bTour").onclick = () => iniciarTutorial(ctx.user.id);
  // abrir um grupo fecha os outros (o menu não cresce além da tela)
  for (const d of document.querySelectorAll("nav details.grupo")) d.addEventListener("toggle", () => {
    if (d.open) for (const o of document.querySelectorAll("nav details.grupo[open]")) if (o !== d) o.open = false;
  });
  $("bMenu").onclick = () => { const o = $("side").classList.toggle("open"); $("bMenu").setAttribute("aria-expanded", o); };
  return $("main");
}

function rota() {
  if (!ctx.perfil) return;
  if (ctx.perfil.trocar_senha) { app.innerHTML = ""; trocarSenha(true); return; }
  let r = (location.hash.replace(/^#\/?/, "") || "").split("?")[0];
  const ok = { resumo: podeVer("resumo"), pagamentos: podeVer("pagamentos"), contas: podeVer("contas"), fluxo: podeVer("fluxo"), endiv: podeVer("endiv"), fechamento: podeVer("fechamento"), dre: podeVer("dre"), atendimento: podeVer("atendimento"), cobranca: podeVer("cobranca"), comentarios: ctx.perfil.admin || podeVer("comentarios"), sugestoes: podeVer("sugestoes"), solicitacoes: veSolicitacoes(), vouchers: veVouchers(), caixa: veCaixa(), prestacao: vePrestacao(), fiscal: veFiscal(), fiscal_apuracao: veApuracao(), receber: veReceber(), credito: veCredito(), boletos_sol: veBoletosSol(), projetos: veProjetos(), atividades: veAtividades(), segmentos: veSegmentos(), conciliacao: veConciliacao(), manuais: true, admin: ctx.perfil.admin };
  if (!ok[r]) r = ["resumo", "pagamentos", "contas", "receber", "conciliacao", "fluxo", "endiv", "fechamento", "dre", "segmentos", "solicitacoes", "vouchers", "credito", "boletos_sol", "atendimento", "cobranca", "comentarios", "caixa", "prestacao", "fiscal", "fiscal_apuracao", "projetos", "atividades", "sugestoes", "manuais", "admin"].find((k) => ok[k]) || "";
  if (!r) { casca(""); $("main").innerHTML = `<div class="band"><div class="wrap card"><h2>Sem acesso liberado</h2><p class="mute">Seu login está ativo, mas ainda não tem nenhum módulo liberado. Peça à administradora para liberar.</p></div></div>`; return; }
  const main = casca(r);
  ligarAjuda();
  if (!VER_COMO) oferecerTutorial(ctx.user.id, ctx.perfil.nome);
  carregarAbertos().catch(() => {});
  avisarAprovacoes().catch(() => {}); // ao abrir o sistema: aprovações pendentes para quem aprova
  contarSugestoes();
  atualizarAlertas().catch(() => {});
  if (r === "resumo") telaResumo(main);
  else if (r === "pagamentos") telaPagamentos(main);
  else if (r === "admin") telaAdmin(main);
  else if (r === "contas") telaContas(main);
  else if (r === "sugestoes") telaSugestoes(main);
  else if (r === "endiv") telaEndiv(main);
  else if (r === "fechamento") telaFechamento(main);
  else if (r === "dre") telaDre(main);
  else if (r === "atendimento") telaAtendimento(main);
  else if (r === "cobranca") telaCobranca(main);
  else if (r === "comentarios") telaComentarios(main);
  else if (r === "solicitacoes") telaSolicitacoes(main);
  else if (r === "vouchers") telaVouchers(main);
  else if (r === "caixa") telaCaixa(main);
  else if (r === "prestacao") telaPrestacao(main);
  else if (r === "fiscal") telaFiscal(main);
  else if (r === "fiscal_apuracao") telaApuracao(main);
  else if (r === "receber") telaReceber(main);
  else if (r === "boletos_sol") telaBoletosSol(main);
  else if (r === "projetos") telaProjetos(main);
  else if (r === "atividades") telaAtividades(main);
  else if (r === "segmentos") telaSegmentos(main);
  else if (r === "conciliacao") telaConciliacao(main);
  else if (r === "manuais") telaManuais(main);
  else if (r === "credito") telaCredito(main);
  else telaFluxo(main);
  // botão "Atualizar agora": administradores e quem lança no financeiro (nunca no "Ver como")
  if (!VER_COMO && (ctx.perfil.admin || (!["projetos", "segmentos"].includes(r) && podeEditar(r)) || (!["atendimento", "cobranca", "segmentos"].includes(r) && (podeEditar("pagamentos") || podeEditar("contas"))))) colocarBotao(r, main, rota);
}

async function iniciar() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return telaLogin();
  ctx.user = session.user;
  if (VER_COMO) {
    const { data: eu } = await sb.from("usuarios").select("id,nome,admin,ativo").eq("id", session.user.id).maybeSingle();
    if (!eu?.admin || !eu.ativo) { sessionStorage.removeItem("ver_como"); location.reload(); return; }
    ctx.real = { user: session.user, perfil: eu };
    ctx.user = { ...session.user, id: VER_COMO.id };
  }
  const [{ data: perfil }, { data: perms }, { data: papeis }, { data: alcada }] = await Promise.all([
    sb.from("usuarios").select("id,nome,email,admin,ativo,trocar_senha").eq("id", ctx.user.id).maybeSingle(),
    sb.from("permissoes").select("modulo,empresa,pode_editar").eq("usuario_id", ctx.user.id),
    sb.from("os_papeis").select("local,papel,inicio,fim").eq("usuario_id", ctx.user.id), // papéis nas lojas (Ordens de Serviço)
    sb.from("os_alcadas").select("limite").eq("usuario_id", ctx.user.id).maybeSingle(), // alçada de aprovação das OS
  ]);
  if (VER_COMO && !perfil) { sessionStorage.removeItem("ver_como"); location.reload(); return; }
  if (!perfil || (!perfil.ativo && !VER_COMO)) { await sb.auth.signOut(); return telaLogin("Este acesso não está ativo. Fale com a administradora."); }
  ctx.perfil = VER_COMO ? { ...perfil, trocar_senha: false } : perfil; ctx.perms = perms || []; ctx.alcada = alcada ? (alcada.limite == null ? Infinity : +alcada.limite) : 0; { const h = ymd(new Date()); ctx.papeis = (papeis || []).filter((r) => (!r.inicio || r.inicio <= h) && (!r.fim || r.fim >= h)); }
  travarExportacao();
  rota();
  if (!VER_COMO) iniciarNotificacoes().catch(() => {});
}

window.addEventListener("hashchange", rota);
document.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { const i = document.getElementById("iBusca"); if (i) { e.preventDefault(); i.focus(); i.select(); } } });
// qualquer erro aparece na tela (para sabermos o que houve no computador de quem usa)
function avisoErro(msg) {
  let b = document.getElementById("errBox");
  if (!b) { b = document.createElement("div"); b.id = "errBox"; b.setAttribute("role", "alert"); document.body.appendChild(b); }
  b.innerHTML = `<b>Algo deu errado nesta tela.</b> Tire um print e mande para a administradora.<br><code>${esc(String(msg).slice(0, 300))}</code> <button type="button" onclick="this.parentElement.remove()">fechar</button>`;
}
window.addEventListener("error", (e) => avisoErro(e.message + (e.filename ? " · " + e.filename.split("/").pop() + ":" + e.lineno : "")));
window.addEventListener("unhandledrejection", (e) => avisoErro(e.reason?.message || e.reason));

/* ---------- ordenar qualquer tabela clicando no título da coluna ---------- */
// Linhas de detalhe (cartão aberto, itens) acompanham a linha "mãe". Tabelas com class="nosort" ficam de fora.
const ORDEM = {}; // id da tabela -> [coluna, direção]
function valorCel(td) {
  const t = (td?.innerText || "").trim();
  let m = t.match(/^(\d{2})\/(\d{2})\/(\d{4})/); if (m) return +(m[3] + m[2] + m[1]);
  const n = t.replace(/R\$|\s|%|\+/g, "").replace(/[−–]/g, "-").replace(/\./g, "").replace(",", ".");
  if (/^-?\d+(\.\d+)?$/.test(n)) return parseFloat(n);
  return t.toLowerCase();
}
function ordenar(table, col, dir) {
  const tb = table.tBodies[0]; if (!tb) return;
  const blocos = []; let atual = null;
  for (const tr of [...tb.rows]) {
    const filho = tr.classList.contains("subcard") || tr.classList.contains("ri") || (tr.cells.length === 1 && tr.cells[0].colSpan > 1 && atual);
    if (filho && atual) atual.push(tr); else blocos.push((atual = [tr]));
  }
  blocos.sort((a, b) => { const x = valorCel(a[0].cells[col]), y = valorCel(b[0].cells[col]); return (typeof x === typeof y ? (x > y ? 1 : x < y ? -1 : 0) : typeof x === "number" ? -1 : 1) * dir; });
  for (const b of blocos) for (const tr of b) tb.appendChild(tr);
  const ths = table.tHead.rows[table.tHead.rows.length - 1].cells;
  for (let i = 0; i < ths.length; i++) { ths[i].dataset.ord = i === col ? (dir > 0 ? "asc" : "desc") : ""; ths[i].setAttribute("aria-sort", i === col ? (dir > 0 ? "ascending" : "descending") : "none"); }
}
document.addEventListener("click", (e) => {
  const th = e.target.closest("thead th"); if (!th || e.target.closest("button,input,select,a")) return;
  const table = th.closest("table"); if (!table || table.classList.contains("nosort") || !table.tBodies[0] || table.tBodies[0].rows.length < 2) return;
  const row = th.parentElement; if (row !== table.tHead.rows[table.tHead.rows.length - 1]) return;
  const col = [...row.cells].indexOf(th), key = table.id || null;
  const dir = th.dataset.ord === "desc" ? 1 : th.dataset.ord === "asc" ? -1 : (valorCel(table.tBodies[0].rows[0].cells[col]) === "" || typeof valorCel(table.tBodies[0].rows[0].cells[col]) === "number" ? -1 : 1);
  ordenar(table, col, dir); if (key) ORDEM[key] = [col, dir];
});
// quando a página redesenha a tabela, mantém a ordem escolhida
new MutationObserver(() => {
  for (const [id, [col, dir]] of Object.entries(ORDEM)) {
    const t = document.getElementById(id);
    if (!t || !t.tHead || !t.tHead.rows.length) continue;
    const ths = t.tHead.rows[t.tHead.rows.length - 1].cells;
    if (ths[col] && !ths[col].dataset.ord) ordenar(t, col, dir);
  }
}).observe(document.body, { childList: true, subtree: true });
sb.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_OUT") { ctx.perfil = null; telaLogin(); } });
iniciar();
