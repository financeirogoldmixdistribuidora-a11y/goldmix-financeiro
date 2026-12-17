/* Tutorial ao abrir o sistema (opcional): na 1ª vez, oferece um tour rápido pelo menu de quem entrou.
   "Agora não" = pergunta de novo outro dia; "Não mostrar de novo" ou terminar o tour = não oferece mais neste navegador.
   O botão "Ver tutorial" no rodapé do menu abre o tour quando a pessoa quiser. */

const DESC = {
  resumo: "o resumo do dia para a diretoria: vendas, pagamentos, saldos e aprovações.",
  pagamentos: "o lote de pagamentos de hoje e se os saldos dos bancos dão conta.",
  contas: "todos os títulos a pagar do Volpe, com filtros e despesas por segmento.",
  receber: "boletos dos clientes, atrasados, vouchers e a cobrança por WhatsApp e e-mail.",
  fluxo: "a projeção do caixa semana a semana e o simulador de compras.",
  endiv: "empréstimos e parcelamentos por credor e por mês.",
  fechamento: "o resultado do período comparado ao ano anterior.",
  dre: "a DRE por competência, com comentários dos diretores.",
  segmentos: "o guia de lançamento por segmento e a conferência dos lançamentos.",
  solicitacoes: "peça ao financeiro uma compra, um pagamento/reembolso ou o cartão de crédito.",
  vouchers: "registre o crédito de um cliente (PIX antecipado ou a mais).",
  credito: "peça a liberação de crédito (compra a prazo) para um cliente.",
  boletos_sol: "peça os boletos de um cliente que comprou a prazo e baixe os PDFs quando ficarem prontos.",
  atendimento: "pedidos do laboratório em andamento.",
  cobranca: "óticas com pedidos do laboratório para cobrar.",
  caixa: "contagens do caixa, sangrias e suprimentos da loja.",
  prestacao: "despesas da loja pagas com dinheiro do caixa, com comprovante.",
  fiscal: "pedidos que precisam de nota fiscal ou cupom.",
  fiscal_apuracao: "ICMS, PIS e COFINS do mês.",
  projetos: "orçamento de projetos e compras com cotações, aprovado pelos diretores.",
  atividades: "quanto a equipe do financeiro lança e baixa no Volpe, mês a mês.",
  comentarios: "pedidos e observações dos diretores.",
  sugestoes: "mande ideias e problemas do sistema.",
  manuais: "os manuais em PDF das páginas que você usa.",
  admin: "pessoas, acessos e “Ver como”.",
};
const chave = (u) => `tutorial_v1_${u}`;

export function oferecerTutorial(uid, nome) {
  try {
    if (!uid || localStorage.getItem(chave(uid)) || sessionStorage.getItem(chave(uid))) return;
    sessionStorage.setItem(chave(uid), "1");
  } catch { return; }
  setTimeout(() => {
    if (document.querySelector(".modal, .tutov")) return;
    const m = document.createElement("div"); m.className = "modal";
    m.innerHTML = `<div class="card osmodal" role="dialog" aria-modal="true" aria-labelledby="tuT" style="max-width:460px">
      <h2 id="tuT">Olá, ${String(nome || "").split(" ")[0].replace(/[<>&"]/g, "")}! 👋</h2>
      <p>Quer um tour rápido (1 minuto) para ver onde fica cada coisa no sistema?</p>
      <p class="mute" style="font-size:14px">Dica: em várias partes há um <span class="ajudai" style="pointer-events:none">i</span> ao lado do título. Clique nele para ver a explicação daquela parte.</p>
      <label style="display:flex;gap:8px;align-items:center;margin:10px 0;cursor:pointer"><input type="checkbox" id="tuNunca" style="width:18px;height:18px;min-height:0"> Não mostrar de novo</label>
      <div class="bar"><button type="button" class="pri" id="tuSim">Começar o tour</button><button type="button" id="tuNao">Agora não</button></div></div>`;
    document.body.appendChild(m);
    const fim = (ver) => { if ($("tuNunca").checked) marcarVisto(uid); m.remove(); if (ver) iniciarTutorial(uid); };
    $("tuSim").onclick = () => fim(true); $("tuNao").onclick = () => fim(false);
    m.addEventListener("click", (e) => { if (e.target === m) fim(false); });
    $("tuSim").focus();
  }, 900);
}
const $ = (id) => document.getElementById(id);
const marcarVisto = (uid) => { try { localStorage.setItem(chave(uid), new Date().toISOString()); } catch {} };

function passos() {
  const P = [], nav = document.querySelector(".side nav");
  if (!nav) return P;
  const nomeLink = (a) => (a.querySelector("span")?.childNodes[0]?.textContent || a.textContent).trim();
  const lista = (links) => "<ul>" + links.map((a) => { const k = (a.getAttribute("href") || "").replace("#/", ""); return `<li><b>${nomeLink(a)}</b>${DESC[k] ? ": " + DESC[k] : ""}</li>`; }).join("") + "</ul>";
  const grupos = [...nav.querySelectorAll(":scope > details.grupo, :scope > .grupo.fixo")];
  P.push({ el: nav, tit: "Seu menu", txt: "Aqui ficam as páginas liberadas para você. Cada pessoa vê só o que usa no dia a dia; se faltar alguma coisa, peça à administradora." + (grupos.some((g) => g.tagName === "DETAILS") ? " Clique no nome de um grupo para abrir ou fechar." : "") });
  if (grupos.length) {
    const topo = [...nav.querySelectorAll(":scope > a")];
    if (topo.length) P.push({ el: topo[0], tit: nomeLink(topo[0]), txt: lista(topo) });
    for (const g of grupos) {
      const tit = ((g.querySelector("summary > span") || g.querySelector(".gtit"))?.childNodes[0]?.textContent || "").trim();
      P.push({ el: g, abrir: g.tagName === "DETAILS" ? g : null, tit, txt: (tit === "Solicitações" ? "Tudo o que você pede ao financeiro fica aqui, e você acompanha cada pedido até o fim." : "") + lista([...g.querySelectorAll("a")]) });
    }
    const soltos = [...nav.querySelectorAll(":scope > .soltos a")];
    if (soltos.length) P.push({ el: nav.querySelector(":scope > .soltos"), tit: "Outras páginas", txt: lista(soltos) });
  } else P.push({ el: nav, tit: "Suas páginas", txt: lista([...nav.querySelectorAll("a")]) });
  const nb = document.querySelector(".side .navb:not([hidden])");
  if (nb) P.push({ el: nb.closest("a, details, .grupo") || nb, tit: "Bolinhas vermelhas", txt: "O número mostra o que está esperando por você naquela página (aprovações, pedidos, boletos prontos…)." });
  const bt = document.querySelector(".btnAtualizar");
  if (bt) P.push({ el: bt, tit: "↻ Atualizar agora", txt: "Os dados do Volpe chegam sozinhos a cada 30 minutos. Se precisar do número de agora, clique aqui e espere alguns segundos." });
  const ai = document.querySelector("main .ajudai");
  if (ai) P.push({ el: ai, tit: "O “i” de ajuda", txt: "Clique no <b>i</b> ao lado de um título para ver o que é aquela parte e como funciona." });
  const who = document.querySelector(".side .who");
  if (who) P.push({ el: who, tit: "Sua conta", txt: `${document.getElementById("bNotif") ? "Ative as <b>notificações</b> para receber aviso quando um pedido seu andar. " : ""}Aqui você troca a senha, sai do sistema e pode rever este tour em <b>Ver tutorial</b>. Os manuais completos ficam em <b>Manuais</b>.` });
  return P;
}

export function iniciarTutorial(uid) {
  const side = document.getElementById("side"), btn = document.getElementById("bMenu");
  const celular = btn && getComputedStyle(btn).display !== "none";
  if (celular && !side.classList.contains("open")) { side.classList.add("open"); btn.setAttribute("aria-expanded", "true"); }
  const P = passos(); if (!P.length) return;
  const ov = document.createElement("div"); ov.className = "tutov";
  ov.innerHTML = `<div class="tutfoco"></div><div class="tutcard" role="dialog" aria-modal="true" aria-labelledby="tutT"><div class="tutpasso mute"></div><h3 id="tutT"></h3><div class="tuttxt"></div>
    <div class="bar" style="margin:10px 0 0"><button type="button" id="tutVolta">Voltar</button><button type="button" class="pri" id="tutVai">Próximo</button><button type="button" class="link" id="tutSai" style="margin-left:auto">Sair do tour</button></div></div>`;
  document.body.appendChild(ov);
  const foco = ov.querySelector(".tutfoco"), card = ov.querySelector(".tutcard");
  const abertos = new Set([...document.querySelectorAll("nav details.grupo[open]")]);
  let i = 0;
  function mostra() {
    const p = P[i];
    for (const d of document.querySelectorAll("nav details.grupo")) d.open = p.abrir ? d === p.abrir : abertos.has(d);
    p.el.scrollIntoView({ block: "nearest" });
    requestAnimationFrame(() => {
      const r = p.el.getBoundingClientRect(), m = 6;
      Object.assign(foco.style, { left: r.left - m + "px", top: r.top - m + "px", width: r.width + 2 * m + "px", height: Math.min(r.height + 2 * m, window.innerHeight - 16) + "px" });
      ov.querySelector(".tutpasso").textContent = `${i + 1} de ${P.length}`;
      ov.querySelector("#tutT").textContent = p.tit;
      ov.querySelector(".tuttxt").innerHTML = p.txt;
      $("tutVolta").disabled = i === 0; $("tutVai").textContent = i === P.length - 1 ? "Terminar" : "Próximo";
      const w = Math.min(380, window.innerWidth - 24); card.style.width = w + "px";
      let left = r.right + 16, top = Math.max(12, r.top);
      if (left + w > window.innerWidth - 12) { left = Math.max(12, Math.min(r.left, window.innerWidth - w - 12)); top = r.bottom + 12; }
      card.style.left = left + "px"; card.style.top = Math.min(top, window.innerHeight - card.offsetHeight - 12) + "px";
      $("tutVai").focus();
    });
  }
  function sair(terminou) {
    ov.remove(); window.removeEventListener("resize", mostra); document.removeEventListener("keydown", tecla, true);
    for (const d of document.querySelectorAll("nav details.grupo")) d.open = abertos.has(d);
    if (celular) { side.classList.remove("open"); btn.setAttribute("aria-expanded", "false"); }
    if (terminou) marcarVisto(uid);
  }
  const tecla = (e) => { if (e.key === "Escape") { e.stopPropagation(); sair(false); } else if (e.key === "ArrowRight") $("tutVai").click(); else if (e.key === "ArrowLeft" && i > 0) $("tutVolta").click(); };
  $("tutVai").onclick = () => { if (i === P.length - 1) return sair(true); i++; mostra(); };
  $("tutVolta").onclick = () => { if (i > 0) { i--; mostra(); } };
  $("tutSai").onclick = () => sair(false);
  window.addEventListener("resize", mostra); document.addEventListener("keydown", tecla, true);
  mostra();
}
