// Notificações em tempo real (como no Goldflow): aviso no canto da tela + som quando chega algo para a pessoa.
// Funciona enquanto o sistema estiver aberto em alguma aba (pode estar minimizada). Usa o "tempo real" do Supabase (SQL 22):
// cada pessoa só recebe o que já pode ver. Não avisa do que a própria pessoa acabou de fazer.
import { sb, ctx, podeEditar } from "./app.js?v=20261211140852";
import { esc, fmt } from "./util.js?v=20261211140852";
import { minhaVez, TIPO } from "./os.js?v=20261211140852";

const temOS = () => ctx.perfil && (ctx.perfil.admin || ctx.papeis.length > 0 || ["solicitacoes", "vouchers", "caixa", "prestacao", "os_aprovar", "credito"].some((m) => ctx.perms.some((p) => p.modulo === m)));
const somLigado = () => { try { return localStorage.getItem("notif_som") !== "0"; } catch { return true; } };
const permissao = () => ("Notification" in window ? Notification.permission : "indisponivel");

// botão no menu lateral
export function botaoNotif() {
  if (!temOS()) return "";
  const p = permissao();
  if (p === "default") return `<button id="bNotif" data-n="pedir" title="Receber aviso no canto da tela e som quando chegar uma OS para você">🔔 Ativar notificações</button>`;
  if (p === "denied") return `<button id="bNotif" data-n="negado" title="O navegador bloqueou as notificações deste site">🔕 Notificações bloqueadas</button>`;
  return `<button id="bNotif" data-n="som" title="Liga/desliga o som dos avisos">${somLigado() ? "🔔 Avisos com som" : "🔕 Avisos sem som"}</button>`;
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("#bNotif"); if (!b) return;
  desbloquearSom();
  if (b.dataset.n === "pedir") { await Notification.requestPermission(); b.outerHTML = botaoNotif(); if (permissao() === "granted") avisar("Notificações ativadas", "Você vai receber um aviso aqui quando chegar algo para você.", null, true); }
  else if (b.dataset.n === "som") { try { localStorage.setItem("notif_som", somLigado() ? "0" : "1"); } catch {} b.outerHTML = botaoNotif(); if (somLigado()) bip(); }
  else if (b.dataset.n === "negado") alert("As notificações estão bloqueadas neste navegador.\n\nPara liberar: clique no cadeado ao lado do endereço do site → Notificações → Permitir, e recarregue a página.\n\nMesmo bloqueadas, os avisos aparecem dentro do sistema enquanto ele estiver aberto.");
});

// ---------- som (o navegador só deixa tocar depois do primeiro clique na página) ----------
let AC = null;
function desbloquearSom() { try { AC = AC || new (window.AudioContext || window.webkitAudioContext)(); if (AC.state === "suspended") AC.resume(); } catch {} }
document.addEventListener("click", desbloquearSom, { once: true });
document.addEventListener("keydown", desbloquearSom, { once: true });
function bip() {
  if (!somLigado()) return;
  try {
    desbloquearSom(); if (!AC) return;
    const t = AC.currentTime;
    for (const [f, d] of [[880, 0], [1320, 0.16]]) {
      const o = AC.createOscillator(), g = AC.createGain(); o.type = "sine"; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.25, t + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.22);
      o.connect(g).connect(AC.destination); o.start(t + d); o.stop(t + d + 0.25);
    }
  } catch {}
}

// ---------- aviso: do sistema operacional (se permitido) ou dentro da página ----------
function avisar(titulo, corpo, link, semSom) {
  if (!semSom) bip();
  if (permissao() === "granted") {
    try {
      const n = new Notification(titulo, { body: corpo, icon: "img/icon-192.png", tag: link || titulo });
      n.onclick = () => { window.focus(); if (link) location.hash = link; n.close(); };
      return;
    } catch { /* alguns celulares não deixam: cai no aviso da página */ }
  }
  let box = document.getElementById("toasts");
  if (!box) { box = document.createElement("div"); box.id = "toasts"; box.setAttribute("role", "status"); box.setAttribute("aria-live", "polite"); document.body.appendChild(box); }
  const t = document.createElement("div"); t.className = "toast";
  t.innerHTML = `<button class="tx" aria-label="Fechar aviso">✕</button><b>${esc(titulo)}</b><div>${esc(corpo)}</div>`;
  t.onclick = (e) => { if (!e.target.classList.contains("tx") && link) location.hash = link; t.remove(); };
  box.appendChild(t); setTimeout(() => t.remove(), 12000);
}

// ---------- tempo real ----------
let NOMES = {}, ANT = new Map(), iniciado = false;
const nome = (id) => NOMES[id] || "Alguém";
const meu = () => Date.now() - (window.__ultimaGravacao || 0) < 6000; // acabei de gravar algo: o aviso seria sobre mim mesma
const pagina = (o) => (o.tipo === "voucher" ? "vouchers" : o.tipo === "deposito" ? "prestacao" : "solicitacoes");
const valor = (o) => (o.valor != null ? ` de R$ ${fmt(+o.valor)}` : "");

export async function iniciarNotificacoes() {
  if (iniciado || !temOS()) return; iniciado = true;
  const [n, os] = await Promise.all([sb.rpc("nomes_usuarios"), sb.from("os").select("*").in("status", ["pendente", "devolvida", "em_processamento"]).limit(3000)]);
  for (const r of n.data || []) NOMES[r.id] = r.nome;
  for (const o of os.data || []) ANT.set(o.id, { vez: minhaVez(o), status: o.status, aprovacao: o.aprovacao });
  sb.channel("avisos-" + ctx.user.id)
    .on("postgres_changes", { event: "*", schema: "public", table: "os" }, (p) => { try { mudouOS(p); } catch {} })
    .on("postgres_changes", { event: "*", schema: "public", table: "caixa_mov" }, (p) => { try { mudouCaixa(p); } catch {} })
    .on("postgres_changes", { event: "*", schema: "public", table: "cred_solicitacoes" }, (p) => { try { mudouCredito(p); } catch {} })
    .subscribe();
}

async function nomeDe(id) { if (!NOMES[id]) { const { data } = await sb.rpc("nomes_usuarios"); for (const r of data || []) NOMES[r.id] = r.nome; } return nome(id); }

async function mudouOS(p) {
  const o = p.new; if (!o?.id) return;
  document.dispatchEvent(new CustomEvent("os-mudou"));
  const antes = ANT.get(o.id), vez = minhaVez(o);
  ANT.set(o.id, { vez, status: o.status, aprovacao: o.aprovacao });
  if (meu()) return;
  const link = `#/${pagina(o)}?os=${o.id}`, quem = await nomeDe(o.solicitante), tipo = TIPO[o.tipo] || "OS";
  // 1) chegou algo para eu fazer
  if (vez && vez !== antes?.vez) {
    const titulo = p.eventType === "INSERT" ? `Nova OS de ${tipo}` : `${vez} · OS #${o.id}`;
    return avisar(titulo, p.eventType === "INSERT" ? `${quem} criou uma OS${valor(o)}${o.descricao ? " · " + o.descricao : ""}` : `${tipo} de ${quem}${valor(o)}${o.descricao ? " · " + o.descricao : ""}`, link);
  }
  // 2) novidade numa OS que eu pedi
  if (o.solicitante === ctx.user.id && antes) {
    if (o.status !== antes.status) {
      const txt = { devolvida: `foi devolvida para correção${o.motivo ? ": " + o.motivo : ""}`, finalizada: "foi finalizada", cancelada: `foi ${o.aprovacao === "recusada" ? "recusada" : "cancelada"}${o.motivo ? ": " + o.motivo : ""}`, em_processamento: antes.status === "pendente" ? "foi aprovada" : "voltou para processamento" }[o.status];
      if (txt) return avisar(`Sua OS #${o.id} ${txt.split(":")[0]}`, `${tipo}${valor(o)} · ${o.descricao || ""}${txt.includes(":") ? " · " + txt.split(": ").slice(1).join(": ") : ""}`, link);
    }
  }
}

async function mudouCaixa(p) {
  const m = p.new; if (!m?.id) return;
  document.dispatchEvent(new CustomEvent("os-mudou"));
  if (meu()) return;
  const quem = await nomeDe(m.operadora);
  if (p.eventType === "INSERT" && m.status === "pendente") {
    if (m.tipo === "sangria" && m.operadora !== ctx.user.id && (ctx.perfil.admin || ctx.papeis.some((x) => x.papel === "gerente" && x.local === m.cofre) || podeEditar("prestacao")))
      return avisar("Sangria aguardando confirmação", `${quem} lançou uma sangria de R$ ${fmt(+m.valor)}`, "#/caixa");
    if (m.tipo === "suprimento" && m.operadora === ctx.user.id)
      return avisar("Suprimento para você", `R$ ${fmt(+m.valor)} enviado por ${await nomeDe(m.criado_por)} · confirme quando receber`, "#/caixa");
  }
  if (p.eventType === "UPDATE" && m.operadora === ctx.user.id && m.tipo === "sangria" && m.status === "recusada")
    return avisar("Sangria recusada", `R$ ${fmt(+m.valor)}${m.motivo ? " · " + m.motivo : ""}`, "#/caixa");
}

// análise de crédito: nova solicitação para o financeiro; "cliente liberado" para quem pediu
const CRED = new Map();
async function mudouCredito(p) {
  const s = p.new; if (!s?.id) return;
  document.dispatchEvent(new CustomEvent("os-mudou"));
  const antes = CRED.get(s.id); CRED.set(s.id, s.status);
  if (meu()) return;
  const fin = ctx.perfil.admin || ctx.perms.some((x) => x.modulo === "credito" && x.pode_editar);
  if (p.eventType === "INSERT" && fin && s.criado_por !== ctx.user.id)
    return avisar("Nova análise de crédito", `${await nomeDe(s.criado_por)} pediu ${s.fantasia} · limite R$ ${fmt(+s.limite)}`, `#/credito?id=${s.id}`);
  if (p.eventType === "UPDATE" && s.criado_por === ctx.user.id && s.status === "concluida" && antes !== "concluida")
    return avisar("Cliente liberado para compras", `${s.fantasia} · solicitação #${s.id}`, `#/credito?id=${s.id}`);
}
