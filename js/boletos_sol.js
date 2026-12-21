import { sb, ctx, podeVer, podeEditar, VER_COMO } from "./app.js?v=20261221141208";
import { $, esc, fmt, brl, parse, ymd, dmy, when, short } from "./util.js?v=20261221141208";

/* Solicitação de boletos (SQL 54): cliente que compra no atacado e pede boleto.
   Quem vende pede (cliente, pedido, valor, parcelas, para onde enviar) → o financeiro assume, gera no Volpe,
   anexa os boletos e marca "gerado" (ou recusa com motivo). Módulo "boletos_sol": Ver = pede e acompanha as próprias;
   Ver e lançar = financeiro (vê todas e gera). */

const EMPS = [["FOR", "Fortaleza"], ["BEL", "Belém"], ["NAT", "Natal"], ["LAB", "NextLab"]];
const ST = { aberta: ["Aberta", "warn"], andamento: ["Em andamento", ""], gerado: ["Gerado", "ok"], recusada: ["Recusada", "hot"], cancelada: ["Cancelada", ""] };
const ACAO = { criada: "pediu", assumida: "assumiu", gerado: "marcou como gerado", recusada: "recusou", cancelada: "cancelou", reaberta: "reabriu", comentario: "comentou", anexo: "anexou" };
const ENVIO = { solicitante: "Eu envio ao cliente", email: "Financeiro envia por e-mail", whatsapp: "Financeiro envia por WhatsApp" };
const tag = (s) => `<span class="tag ${ST[s][1]}" style="margin:0">${ST[s][0]}</span>`;
const addDias = (d, n) => { const x = new Date(d + "T12:00:00"); x.setDate(x.getDate() + n); return ymd(x); };
const addMes = (d, k) => { const [y, m, dd] = d.split("-").map(Number), ult = new Date(y, m + k, 0).getDate(); return ymd(new Date(y, m - 1 + k, Math.min(dd, ult))); };

export const veBoletosSol = () => ctx.perfil.admin || podeVer("boletos_sol");
const fin = (emp) => !VER_COMO && (ctx.perfil.admin || podeEditar("boletos_sol", emp));
const finAlgum = () => !VER_COMO && (ctx.perfil.admin || podeEditar("boletos_sol"));

// parcelas iguais (a última leva o arredondamento): intervalo em dias, ou 30 = mesmo dia nos meses seguintes
export function gerarParcelas(total, n, primeiro, intervalo) {
  const cent = Math.round(total * 100), base = Math.floor(cent / n), out = [];
  for (let i = 0; i < n; i++) out.push({ venc: intervalo === 30 ? addMes(primeiro, i) : addDias(primeiro, i * intervalo), valor: (i === n - 1 ? cent - base * (n - 1) : base) / 100 });
  return out;
}

export async function telaBoletosSol(main) {
  const hoje = ymd(new Date()), F = finAlgum(), pode = !VER_COMO && podeVer("boletos_sol");
  let S = [], EV = [], AX = [], NOMES = new Map(), f = { st: "abertas", emp: "", busca: "" };

  main.innerHTML = `
<header class="band hero" style="padding-bottom:18px"><div class="wrap">
  <div class="top"><div><h1>Solicitação de boletos</h1><div class="mute">${F ? "Pedidos de boleto dos clientes (atacado) · gerar no Volpe e devolver ao vendedor" : "Peça ao financeiro os boletos de um cliente e acompanhe aqui"}</div></div>
    <div class="filters">
      ${F ? `<label class="mute">Unidade<br><select id="bEmp"><option value="">Todas</option>${EMPS.map(([k, n]) => `<option value="${k}">${n}</option>`).join("")}</select></label>` : ""}
      <label class="mute">Buscar<br><input id="bBusca" placeholder="cliente, código, pedido" style="width:180px"></label>
      ${pode ? '<label class="mute"><br><button type="button" class="pri" id="bNova">+ Pedir boletos</button></label>' : ""}
    </div></div>
  <div class="kpis" id="bKpis"></div>
</div></header>
<section class="band"><div class="wrap">
  <div class="chips" id="bChips"></div>
  <div class="card"><div class="scroll"><table id="bTab"></table></div><div class="msg" id="bMsg"></div></div>
</div></section>
<div class="ov" id="bOv"><div class="pane" id="bPane" role="dialog" aria-modal="true" aria-labelledby="bPaneT"></div></div>`;

  async function carregar() {
    const [s, e, a, n] = await Promise.all([
      sb.from("boleto_sol").select("*").order("id", { ascending: false }).limit(1000),
      sb.from("boleto_sol_eventos").select("*").order("em"),
      sb.from("boleto_sol_anexos").select("*").order("em"),
      sb.rpc("nomes_usuarios"),
    ]);
    for (const r of [s, e, a]) if (r.error) throw r.error;
    S = s.data; EV = e.data; AX = a.data; NOMES = new Map((n.data || []).map((u) => [u.id, u.nome]));
  }
  const nome = (u) => NOMES.get(u) || "–";
  const grupo = (s) => (["aberta", "andamento"].includes(s.status) ? "abertas" : s.status === "gerado" ? "gerados" : "encerradas");

  function render() {
    const q = f.busca.trim().toLowerCase();
    const base = S.filter((s) => (!f.emp || s.empresa === f.emp) && (!q || [s.cliente, s.cliente_nome, s.pedido, s.id].join(" ").toLowerCase().includes(q)));
    const L = base.filter((s) => f.st === "todas" || grupo(s) === f.st);
    const ab = base.filter((s) => grupo(s) === "abertas"), mes = hoje.slice(0, 7), gm = base.filter((s) => s.status === "gerado" && (s.concluido_em || "").slice(0, 7) === mes);
    const card = (t, v, s2, cls = "") => `<div class="card kpi"><div class="mute">${t}</div><div class="num ${cls}">${v}</div><div class="mute">${s2}</div></div>`;
    $("bKpis").innerHTML = card("Esperando o financeiro", ab.filter((s) => s.status === "aberta").length, "ainda ninguém assumiu", ab.some((s) => s.status === "aberta") ? "warn" : "")
      + card("Em andamento", ab.filter((s) => s.status === "andamento").length, "sendo gerados no Volpe")
      + card("Gerados no mês", gm.length, brl(gm.reduce((a, s) => a + +s.valor, 0)))
      + card("Valor pedido em aberto", brl(ab.reduce((a, s) => a + +s.valor, 0)), `${ab.length} solicitaç${ab.length === 1 ? "ão" : "ões"}`);
    const cnt = (k) => (k === "todas" ? base.length : base.filter((s) => grupo(s) === k).length);
    $("bChips").innerHTML = [["abertas", "Abertas"], ["gerados", "Gerados"], ["encerradas", "Recusadas / canceladas"], ["todas", "Todas"]]
      .map(([k, n]) => `<button type="button" data-st="${k}" aria-pressed="${f.st === k}">${n}<span class="cnt">${cnt(k)}</span></button>`).join("");
    $("bTab").innerHTML = `<thead><tr><th>Nº</th><th>Pedido em</th><th class="l">Unidade</th><th class="l">Cliente</th><th class="l">Pedido / NF</th><th>Valor</th><th>Parcelas</th>${F ? '<th class="l">Quem pediu</th>' : ""}<th>Situação</th><th class="l">Financeiro</th></tr></thead><tbody>` +
      (L.map((s) => { const P = s.parcelas || []; return `<tr data-s="${s.id}" style="cursor:pointer"><td><button type="button" class="link" data-s="${s.id}">${s.id}</button></td><td>${when(s.criado_em)}</td><td class="l">${esc(short(s.empresa))}</td>
        <td class="l wrapcell"><b>${esc(s.cliente_nome)}</b>${s.cliente ? `<div class="mute" style="font-size:12px">Cód. ${s.cliente}</div>` : ""}</td><td class="l">${esc(s.pedido || "–")}</td><td>${fmt(s.valor)}</td>
        <td>${P.length}x<div class="mute" style="font-size:12px">1º ${dmy(P[0]?.venc)}</div></td>${F ? `<td class="l">${esc(nome(s.criado_por))}</td>` : ""}<td>${tag(s.status)}</td><td class="l">${s.responsavel ? esc(nome(s.responsavel)) : "–"}</td></tr>`; }).join("")
        || `<tr><td colspan="10" class="mute l">${S.length ? "Nada neste filtro." : pode ? "Nenhuma solicitação ainda. Clique em “+ Pedir boletos”." : "Nenhuma solicitação."}</td></tr>`) + "</tbody>";
  }

  /* ---------- painel ---------- */
  async function abrir(id) {
    const s = S.find((x) => x.id === id); if (!s) return;
    const fi = fin(s.empresa), dono = !VER_COMO && s.criado_por === ctx.user.id, P = s.parcelas || [];
    const ax = AX.filter((a) => a.sol_id === id), ev = EV.filter((e) => e.sol_id === id).slice().reverse();
    const bt = [];
    if (fi && s.status === "aberta") bt.push('<button type="button" class="pri" data-ac="assumir">Assumir</button>');
    if (fi && ["aberta", "andamento"].includes(s.status)) bt.push('<button type="button" class="danger" data-ac="recusar">Recusar</button>');
    if ((dono || fi) && ["aberta", "andamento"].includes(s.status)) bt.push('<button type="button" data-ac="cancelar">Cancelar solicitação</button>');
    if (fi && ["gerado", "recusada", "cancelada"].includes(s.status)) bt.push('<button type="button" data-ac="reabrir">Reabrir</button>');
    $("bOv").classList.add("on");
    $("bPane").innerHTML = `
<div class="ahead"><h2 id="bPaneT">Boletos nº ${s.id} · ${esc(s.cliente_nome)}</h2><button type="button" id="bFechar">Fechar</button></div>
<div class="bar" style="margin-top:0">${tag(s.status)}<span class="mute">${esc(short(s.empresa))} · pedido por ${esc(nome(s.criado_por))} em ${when(s.criado_em)}${s.responsavel ? ` · financeiro: ${esc(nome(s.responsavel))}` : ""}</span></div>
${s.status === "gerado" ? `<p class="msg">Gerado em ${when(s.concluido_em)}${s.titulos ? ` · títulos no Volpe: <b>${esc(s.titulos)}</b>` : ""}${ax.some((a) => a.tipo === "boleto") ? " · os boletos estão nos anexos abaixo" : ""}.</p>` : ""}
${["recusada", "cancelada"].includes(s.status) && s.motivo ? `<p class="msg err">${s.status === "recusada" ? "Motivo da recusa" : "Motivo"}: ${esc(s.motivo)}</p>` : ""}
${bt.length ? `<div class="bar">${bt.join("")}</div>` : ""}
<div class="msg" id="bsMsg"></div>
<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin:12px 0">
  <div><div class="mute">Cliente</div><b>${esc(s.cliente_nome)}</b>${s.cliente ? ` <span class="mute">(cód. ${s.cliente})</span>` : ""}</div>
  <div><div class="mute">Pedido / NF</div>${esc(s.pedido || "–")}</div>
  <div><div class="mute">Valor total</div><b>${brl(s.valor)}</b> em ${P.length} parcela${P.length === 1 ? "" : "s"}</div>
  <div><div class="mute">Envio dos boletos</div>${ENVIO[s.enviar_por]}${s.contato ? `<div>${esc(s.contato)}</div>` : ""}</div>
</div>
${s.obs ? `<div class="card" style="background:var(--soft)"><div class="mute">Observação</div><div style="white-space:pre-wrap">${esc(s.obs)}</div></div>` : ""}
<div id="sCli"></div>
<h3 style="margin-top:14px">Parcelas</h3>
<div class="scroll"><table class="nosort"><thead><tr><th>Parcela</th><th>Vencimento</th><th>Valor</th></tr></thead><tbody>${P.map((p, i) => `<tr><td>${i + 1}/${P.length}</td><td>${dmy(p.venc)}${p.venc < hoje && ["aberta", "andamento"].includes(s.status) ? ' <span class="tag hot">data já passou</span>' : ""}</td><td>${fmt(p.valor)}</td></tr>`).join("")}</tbody><tfoot><tr><th colspan="2" class="l">Total</th><th>${fmt(s.valor)}</th></tr></tfoot></table></div>
<h3 style="margin-top:14px">Anexos</h3>
${ax.length ? `<ul style="margin:0;padding-left:20px">${ax.map((a) => `<li><button type="button" class="link" data-ax="${esc(a.caminho)}">${a.tipo === "boleto" ? "📄 Boleto" : "📎 Pedido"}: ${esc(a.nome)}</button> <span class="mute" style="font-size:12px">${esc(nome(a.por))} · ${when(a.em)}</span></li>`).join("")}</ul>` : '<p class="mute" style="margin:0">Nenhum anexo.</p>'}
${(fi && ["aberta", "andamento", "gerado"].includes(s.status)) || (dono && ["aberta", "andamento"].includes(s.status)) ? `<form id="sAnexo" class="bar" style="gap:8px;align-items:end"><label class="mute">${fi ? "Anexar" : "Anexar o pedido"}<br><input type="file" id="sArq" accept=".pdf,.jpg,.jpeg,.png" multiple></label>${fi ? '<label class="mute">Tipo<br><select id="sTipo"><option value="boleto">Boleto</option><option value="pedido">Pedido</option></select></label>' : ""}<button class="pri">Enviar</button></form>` : ""}
${fi && ["aberta", "andamento"].includes(s.status) ? `<form id="sGerar" class="card" style="margin-top:14px;background:var(--soft)"><b>Marcar como gerado</b>
  <p class="mute" style="margin:4px 0 8px">Anexe os boletos em PDF acima (assim quem pediu baixa direto daqui) e/ou informe os números dos títulos no Volpe.</p>
  <div class="bar" style="gap:8px;align-items:end;margin:0"><label class="mute" style="flex:1;min-width:220px">Títulos no Volpe<br><input id="sTit" maxlength="300" placeholder="Ex.: 6025-1/3, 6025-2/3, 6025-3/3" style="width:100%"></label><button class="pri">✔ Boletos gerados</button></div></form>` : ""}
<h3 style="margin-top:16px">Histórico e comentários</h3>
${VER_COMO ? "" : `<form id="sCom" class="bar" style="gap:8px;align-items:end"><label class="mute" style="flex:1;min-width:220px">Comentário<br><input id="sTxt" maxlength="1000" style="width:100%" placeholder="${fi ? "Ex.: cliente com atraso, falar com o vendedor" : "Ex.: cliente pediu para mudar o 1º vencimento"}"></label><button class="pri">Comentar</button></form>`}
<div>${ev.map((e) => `<div style="padding:8px 0;border-bottom:1px solid var(--line)"><b>${esc(nome(e.por))}</b> <span class="mute">${ACAO[e.acao] || e.acao} · ${when(e.em)}</span>${e.texto ? `<div style="white-space:pre-wrap">${esc(e.texto)}</div>` : ""}</div>`).join("")}</div>`;
    ligar(s);
    if (fi && s.cliente && podeVer("receber")) situacaoCliente(s.cliente);
  }

  // para o financeiro: situação do cliente no Contas a receber (limite, em aberto, atrasado)
  async function situacaoCliente(cod) {
    const [c, t] = await Promise.all([
      sb.from("receber_clientes").select("limite,forma,bloqueado,motivo_bloqueio").eq("id", cod).maybeSingle(),
      sb.from("receber_titulos").select("valor,vencimento").eq("cliente", cod).is("pagamento", null),
    ]);
    if (c.error || t.error || !$("sCli")) return;
    const ab = (t.data || []).reduce((a, x) => a + +x.valor, 0), at = (t.data || []).filter((x) => x.vencimento < hoje).reduce((a, x) => a + +x.valor, 0), cl = c.data || {};
    $("sCli").innerHTML = `<div class="card" style="margin-top:10px;border-color:${at > 0 || cl.bloqueado ? "var(--hot)" : "var(--line)"}"><b>Situação do cliente</b> <span class="mute">(Contas a receber)</span>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-top:6px">
        <div><div class="mute">Limite</div>${+cl.limite ? brl(cl.limite) : "–"}</div><div><div class="mute">Forma</div>${esc(cl.forma || "–")}</div>
        <div><div class="mute">Em aberto</div>${brl(ab)}</div><div><div class="mute">Atrasado</div><span class="${at > 0 ? "neg" : ""}">${brl(at)}</span></div></div>
      ${cl.bloqueado ? `<p class="msg err" style="margin:8px 0 0">Cliente bloqueado no Volpe${cl.motivo_bloqueio ? ": " + esc(cl.motivo_bloqueio) : ""}.</p>` : ""}</div>`;
  }

  function ligar(s) {
    const msg = (t, err = true) => { $("bsMsg").className = "msg" + (err ? " err" : ""); $("bsMsg").textContent = t; };
    $("bFechar").onclick = fechar;
    const acao = async (a, texto, titulos) => {
      const { error } = await sb.rpc("boleto_sol_acao", { p_id: s.id, p_acao: a, p_texto: texto || null, p_titulos: titulos || null });
      if (error) return msg(error.message.replace(/^.*?ERROR:\s*/i, ""));
      await recarregar(); abrir(s.id);
    };
    for (const b of $("bPane").querySelectorAll("[data-ac]")) b.onclick = () => {
      const a = b.dataset.ac;
      if (a === "recusar") { const t = prompt("Motivo da recusa (quem pediu vai ver):"); if (t === null) return; if (!t.trim()) return msg("Escreva o motivo."); return acao(a, t); }
      if (a === "cancelar") { const t = prompt("Cancelar esta solicitação? Motivo (opcional):", ""); if (t === null) return; return acao(a, t); }
      return acao(a);
    };
    for (const b of $("bPane").querySelectorAll("[data-ax]")) b.onclick = async () => {
      const { data, error } = await sb.storage.from("boletos-sol").createSignedUrl(b.dataset.ax, 300);
      if (error) return msg(error.message); window.open(data.signedUrl, "_blank", "noopener");
    };
    if ($("sAnexo")) $("sAnexo").onsubmit = async (e) => {
      e.preventDefault(); const arqs = [...$("sArq").files]; if (!arqs.length) return msg("Escolha o arquivo.");
      const tipo = $("sTipo") ? $("sTipo").value : "pedido";
      try { for (const a of arqs) await enviarArquivo(s.id, a, tipo); } catch (err) { return msg(err.message); }
      await recarregar(); abrir(s.id);
    };
    if ($("sGerar")) $("sGerar").onsubmit = (e) => { e.preventDefault(); acao("gerar", null, $("sTit").value.trim()); };
    if ($("sCom")) $("sCom").onsubmit = (e) => { e.preventDefault(); const t = $("sTxt").value.trim(); if (t) acao("comentario", t); };
  }
  async function enviarArquivo(id, arq, tipo) {
    if (!/\.(pdf|jpe?g|png)$/i.test(arq.name)) throw new Error("Envie PDF, JPG ou PNG.");
    if (arq.size > 15 * 1024 * 1024) throw new Error("Arquivo maior que 15 MB.");
    const cam = `${id}/${Date.now()}-${arq.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w.-]+/g, "_").slice(-70)}`;
    const up = await sb.storage.from("boletos-sol").upload(cam, arq, { contentType: arq.type || (/\.pdf$/i.test(arq.name) ? "application/pdf" : "image/jpeg") });
    if (up.error) throw new Error(up.error.message);
    const { error } = await sb.from("boleto_sol_anexos").insert({ sol_id: id, tipo, nome: arq.name, caminho: cam, por: ctx.user.id });
    if (error) throw new Error(error.message);
  }

  /* ---------- nova solicitação ---------- */
  function nova() {
    const emps = EMPS.filter(([k]) => ctx.perfil.admin || podeVer("boletos_sol", k));
    const m = document.createElement("div"); m.className = "modal";
    m.innerHTML = `<div class="card osmodal" role="dialog" aria-modal="true" aria-labelledby="nT"><h2 id="nT">Pedir boletos</h2>
<form id="nF"><div class="nGrid">
  <label class="mute">Unidade que fatura<br><select id="nEmp">${emps.map(([k, n]) => `<option value="${k}">${n}</option>`).join("")}</select></label>
  <label class="mute">Código do cliente no Volpe<br><input id="nCod" inputmode="numeric" maxlength="8" placeholder="Ex.: 16610"></label>
  <label class="mute" style="grid-column:1/-1">Cliente<br><input id="nNome" required maxlength="200" placeholder="Digite o código acima ou o nome"><span class="mute" id="nInfo" style="font-size:13px"></span></label>
  <label class="mute">Pedido / NF<br><input id="nPed" maxlength="60"></label>
  <label class="mute">Valor total (R$)<br><input id="nVal" inputmode="decimal" required></label>
  <label class="mute">Parcelas<br><input id="nN" type="number" min="1" max="36" value="1"></label>
  <label class="mute">1º vencimento<br><input id="nIni" type="date" required value="${addDias(hoje, 30)}"></label>
  <label class="mute">Intervalo<br><select id="nInt"><option value="30">Mensal (mesmo dia)</option><option value="7">7 dias</option><option value="14">14 dias</option><option value="15">15 dias</option><option value="28">28 dias</option></select></label>
</div>
<div id="nParc" style="margin-top:8px"></div>
<div class="nGrid" style="margin-top:8px">
  <label class="mute">Envio dos boletos<br><select id="nEnv">${Object.entries(ENVIO).map(([k, n]) => `<option value="${k}">${n}</option>`).join("")}</select></label>
  <label class="mute">E-mail ou WhatsApp do cliente<br><input id="nCont" maxlength="120"></label>
  <label class="mute" style="grid-column:1/-1">Observação<br><textarea id="nObs" rows="2" maxlength="1000" placeholder="Ex.: compra de atacado, cliente quer o 1º boleto para o dia 10"></textarea></label>
  <label class="mute" style="grid-column:1/-1">Anexar o pedido (opcional)<br><input type="file" id="nArq" accept=".pdf,.jpg,.jpeg,.png"></label>
</div>
<div class="bar"><button class="pri" id="nOk">Enviar ao financeiro</button><button type="button" id="nCanc">Cancelar</button><span class="msg" id="nMsg"></span></div></form></div>`;
    document.body.appendChild(m);
    const fecha = () => { clearTimeout(m._t); m.remove(); };
    $("nCanc").onclick = fecha; m.addEventListener("click", (e) => { if (e.target === m) fecha(); });
    let parc = [];
    const montar = () => {
      if (!m.isConnected) return;
      const v = parse($("nVal").value), n = Math.max(1, Math.min(36, +$("nN").value || 1)), ini = $("nIni").value;
      parc = v > 0 && ini ? gerarParcelas(v, n, ini, +$("nInt").value) : [];
      $("nParc").innerHTML = parc.length ? `<table class="nosort"><thead><tr><th>Parcela</th><th>Vencimento</th><th>Valor</th></tr></thead><tbody>${parc.map((p, i) => `<tr><td>${i + 1}/${parc.length}</td><td><input type="date" data-pv="${i}" value="${p.venc}"></td><td><input data-pval="${i}" inputmode="decimal" value="${fmt(p.valor)}" style="width:110px;text-align:right"></td></tr>`).join("")}</tbody></table><div class="mute" style="font-size:13px">Pode mudar a data ou o valor de cada parcela; a soma tem que dar o total.</div>` : "";
      for (const i of $("nParc").querySelectorAll("[data-pv]")) i.onchange = () => { parc[+i.dataset.pv].venc = i.value; };
      for (const i of $("nParc").querySelectorAll("[data-pval]")) i.onchange = () => { parc[+i.dataset.pval].valor = parse(i.value); };
    };
    for (const id of ["nVal", "nN", "nIni", "nInt"]) $(id).addEventListener("change", montar);
    $("nVal").addEventListener("input", () => { clearTimeout(m._t); m._t = setTimeout(montar, 400); });
    let cliOk = null;
    $("nCod").onchange = async () => {
      const cod = +$("nCod").value.replace(/\D/g, ""); cliOk = null; $("nInfo").textContent = "";
      if (!cod) return;
      const { data } = await sb.rpc("boleto_sol_cliente", { p_cod: cod });
      const c = (data || [])[0];
      if (!c) { $("nInfo").textContent = "Código não encontrado na base de clientes: escreva o nome."; return; }
      cliOk = c; $("nNome").value = c.nome;
      $("nInfo").innerHTML = `${esc([c.cidade, c.uf].filter(Boolean).join("/"))}${c.forma ? " · " + esc(c.forma) : ""}${c.bloqueado ? ' · <b class="neg">cliente bloqueado no Volpe</b>' : ""}`;
      if (c.email && !$("nCont").value) $("nCont").value = c.email;
    };
    $("nF").onsubmit = async (e) => {
      e.preventDefault();
      const nm = $("nMsg"); nm.className = "msg err";
      const total = parse($("nVal").value); if (!(total > 0)) return (nm.textContent = "Informe o valor total.");
      if (!parc.length) montar();
      const soma = Math.round(parc.reduce((a, p) => a + p.valor, 0) * 100) / 100;
      if (Math.abs(soma - total) > 0.01) return (nm.textContent = `A soma das parcelas (${brl(soma)}) é diferente do total (${brl(total)}).`);
      if (parc.some((p) => !p.venc || !(p.valor > 0))) return (nm.textContent = "Toda parcela precisa de vencimento e valor.");
      if (parc.some((p) => p.venc < hoje)) return (nm.textContent = "Há parcela com vencimento no passado.");
      if (["email", "whatsapp"].includes($("nEnv").value) && !$("nCont").value.trim()) return (nm.textContent = "Informe o e-mail ou WhatsApp do cliente.");
      const cod = +$("nCod").value.replace(/\D/g, "") || null;
      const row = { empresa: $("nEmp").value, cliente: cod, cliente_nome: $("nNome").value.trim(), pedido: $("nPed").value.trim() || null, valor: total,
        parcelas: parc.map((p) => ({ venc: p.venc, valor: Math.round(p.valor * 100) / 100 })), enviar_por: $("nEnv").value, contato: $("nCont").value.trim() || null, obs: $("nObs").value.trim() || null, criado_por: ctx.user.id };
      if (row.cliente_nome.length < 2) return (nm.textContent = "Informe o cliente.");
      $("nOk").disabled = true;
      const { data, error } = await sb.from("boleto_sol").insert(row).select("id").single();
      if (error) { $("nOk").disabled = false; return (nm.textContent = /boleto_sol/.test(error.message) && /exist|schema/i.test(error.message) ? "Falta rodar o SQL 54 no Supabase." : error.message.replace(/^.*?ERROR:\s*/i, "")); }
      const arq = $("nArq").files[0];
      if (arq) try { await enviarArquivo(data.id, arq, "pedido"); } catch (err) { alert("A solicitação foi enviada, mas o anexo falhou: " + err.message); }
      fecha(); await recarregar(); abrir(data.id);
    };
    $("nCod").focus(); montar();
  }

  /* ---------- eventos ---------- */
  const fechar = () => $("bOv").classList.remove("on");
  async function recarregar() { await carregar(); render(); }
  if ($("bEmp")) $("bEmp").onchange = (e) => { f.emp = e.target.value; render(); };
  $("bBusca").oninput = (e) => { f.busca = e.target.value; render(); };
  if ($("bNova")) $("bNova").onclick = nova;
  main.addEventListener("click", (e) => {
    const c = e.target.closest("[data-st]"); if (c) { f.st = c.dataset.st; render(); return; }
    const r = e.target.closest("#bTab [data-s]"); if (r) abrir(+r.dataset.s);
  });
  $("bOv").addEventListener("click", (e) => { if (e.target.id === "bOv") fechar(); });
  document.addEventListener("keydown", function k(e) { if (!main.isConnected) return document.removeEventListener("keydown", k); if (e.key === "Escape" && !document.querySelector(".modal")) fechar(); });
  try {
    await carregar(); render();
    const q = new URLSearchParams(location.hash.split("?")[1] || ""); if (q.get("id")) abrir(+q.get("id"));
    else if (pode && !F && !S.length) nova(); // primeira vez de quem pede: já abre o formulário
  } catch (e) {
    $("bMsg").className = "msg err";
    $("bMsg").textContent = /boleto_sol/.test(e.message || "") ? "Falta rodar o SQL 54 (solicitação de boletos) no Supabase." : "Erro ao carregar: " + e.message;
  }
}
