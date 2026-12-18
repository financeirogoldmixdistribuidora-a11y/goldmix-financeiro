// Ordens de Serviço (substitui o Goldflow): Solicitações (compra, pagamento, cartão) e Vouchers.
// Regras de quem vê e quem faz cada etapa ficam no banco (SQL 18/19); aqui só mostramos os botões que fazem sentido.
import { sb, ctx, VER_COMO, podeVer, podeEditar } from "./app.js?v=20261218164655";
import { $, esc, fmt, brl, parse, ymd, dmy, when, short } from "./util.js?v=20261218164655";

const ST = { pendente: "Aguardando aprovação", devolvida: "Devolvida para correção", em_processamento: "Em processamento", finalizada: "Finalizada", cancelada: "Cancelada" };
const STC = { pendente: "warn", devolvida: "hot", em_processamento: "", finalizada: "ok", cancelada: "" };
export const TIPO = { compra: "Compra", pagamento: "Pagamento", cartao: "Cartão de crédito", voucher: "Voucher", deposito: "Depósito" };
const MOTIVOS = ["PIX antecipado", "PIX a mais", "Outros"];
const FORMAS = ["PIX", "Boleto", "Transferência", "Dinheiro"];
const modTipo = (t) => (t === "voucher" ? "vouchers" : t === "deposito" ? "prestacao" : "solicitacoes");

// quem eu sou nesta OS
const souFin = (o) => !VER_COMO && podeEditar(modTipo(o.tipo), o.empresa);
const souAprov = (o) => !VER_COMO && (ctx.perfil.admin || ctx.perms.some((p) => p.modulo === "os_aprovar" && p.empresa === o.empresa));
// posso aprovar ESTA OS? (alçada pelo valor; na dupla aprovação, não pode ser quem já deu a 1ª)
export const podeAprovarOS = (o) => !VER_COMO && o.status === "pendente" && o.aprovacao === "pendente" && (o.valor || 0) <= (ctx.alcada || 0) && o.aprov1_por !== ctx.user.id;
const souDono = (o) => !VER_COMO && o.solicitante === ctx.user.id;

// quem pode aprovar um valor (texto para o solicitante e para quem não tem alçada)
let ALCADAS = [], DUPLA = 1e15, NOMES_AL = {};
function quemAprova(v) {
  const nomes = ALCADAS.filter((a) => a.lim >= v).map((a) => (NOMES_AL[a.id] || "").split(" ")[0]).filter(Boolean);
  const lista = nomes.length > 1 ? nomes.slice(0, -1).join(", ") + " ou " + nomes.at(-1) : nomes[0] || "aprovador";
  return v >= DUPLA ? `precisa de 2 aprovações (${nomes.join(" e ") || "diretores"})` : `aprova: ${lista}`;
}
export const veSolicitacoes = () => ctx.perfil.admin || podeVer("solicitacoes") || podeVer("os_aprovar") || ctx.papeis.length > 0;
export const veVouchers = () => ctx.perfil.admin || podeVer("vouchers") || ctx.papeis.some((p) => ["operadora", "gerente"].includes(p.papel));

// ---------- o que falta e quem faz (vira a fila "Para mim" e os passos da linha) ----------
function passos(o) {
  const ok = (feito, nome, quem, em) => ({ feito: !!feito, nome, quem, em });
  const ap = o.aprovacao === "nao_se_aplica" ? [] : o.aprov1_por
    ? [ok(true, "1ª aprovação", o.aprov1_por, o.aprov1_em), ok(o.aprovacao === "aprovada", "2ª aprovação", o.aprovado_por, o.aprovado_em)]
    : [ok(["aprovada", "automatica"].includes(o.aprovacao), o.aprovacao === "automatica" ? "Aprovação (automática)" : "Aprovação", o.aprovado_por, o.aprovado_em)];
  if (o.tipo === "voucher") return [ok(o.volpe_em, "Conferido e lançado no Volpe", o.volpe_por, o.volpe_em)];
  if (o.tipo === "cartao") return [...ap, ok(o.entregue_em, "Cartão entregue", o.entregue_por, o.entregue_em), ok(o.uso_em, "Valor e comprovante", o.solicitante, o.uso_em),
    ok(o.devolvido_em, "Cartão devolvido", o.devolvido_por, o.devolvido_em), ok(o.volpe_em, "Conciliado no Volpe", o.volpe_por, o.volpe_em)];
  const p = [...ap, ok(o.volpe_em, "Lançado no Volpe", o.volpe_por, o.volpe_em), ok(o.banco_em, "Lançado no banco (aguarda aprovação no banco)", o.banco_por, o.banco_em)];
  if (o.quer_comprovante) p.push(ok(o.temCompBanco, "Comprovante do pagamento", null, null));
  return p;
}
// próxima coisa que EU tenho que fazer nesta OS (ou null)
export function minhaVez(o) {
  if (podeAprovarOS(o)) return o.aprov1_por ? "Dar a 2ª aprovação" : "Aprovar";
  if (o.status === "devolvida" && souDono(o)) return "Corrigir e reenviar";
  if (o.status !== "em_processamento") return null;
  if (o.tipo === "cartao") {
    if (o.entregue_em && !o.uso_em && souDono(o)) return "Registrar valor e comprovante";
    if (!souFin(o)) return null;
    if (!o.entregue_em) return "Entregar cartão";
    if (o.uso_em && !o.devolvido_em) return "Receber cartão";
    if (o.uso_em && !o.volpe_em) return "Conciliar no Volpe";
    if (!o.devolvido_em && new Date(o.entregue_em) < inicioHoje()) return "Cobrar devolução";
    return null;
  }
  if (!souFin(o)) return null;
  if (o.tipo === "voucher") return o.volpe_em ? null : "Conferir e lançar";
  if (!o.volpe_em) return "Lançar no Volpe";
  if (!o.banco_em) return "Lançar no banco";
  if (o.quer_comprovante && !o.temCompBanco) return "Anexar comprovante do pagamento";
  return null;
}
const inicioHoje = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const dias = (s) => Math.floor((Date.now() - new Date(s)) / 864e5);

// alertas da linha
function alertas(o, L) {
  const a = [];
  if (o.situacao === "ja_comprei") a.push(["warn", "Feita sem aprovação prévia"]);
  if (o.tipo === "cartao" && o.status === "em_processamento") {
    if (o.entregue_em && !o.devolvido_em && new Date(o.entregue_em) < inicioHoje()) a.push(["hot", "Cartão não devolvido"]);
    if (o.entregue_em && !o.uso_em && dias(o.entregue_em) >= 2) a.push(["hot", `Sem comprovante há ${dias(o.entregue_em)} dias`]);
  }
  if (o.tipo === "cartao" && o.valor_real && o.valor > 0 && o.valor_real > o.valor * 1.2) a.push(["hot", `Gastou ${Math.round((o.valor_real / o.valor - 1) * 100)}% acima do estimado`]);
  if (o.aprovacao === "automatica") {
    const dia = o.criado_em.slice(0, 10), n = L.filter((x) => x.solicitante === o.solicitante && x.aprovacao === "automatica" && x.criado_em.slice(0, 10) === dia).length;
    if (n >= 3) a.push(["warn", `${n} OS pequenas no mesmo dia`]);
  }
  return a;
}

// ---------- tela ----------
export async function telaSolicitacoes(main) { return telaOS(main, "sol"); }
export async function telaVouchers(main) { return telaOS(main, "vou"); }

async function telaOS(main, modo) {
  const TIPOS = modo === "vou" ? ["voucher"] : ["compra", "pagamento", "cartao"];
  const titulo = modo === "vou" ? "Vouchers" : "Solicitações";
  const sub = modo === "vou" ? "Créditos para clientes pedidos pelas operadoras de caixa. O financeiro confere e lança no Volpe." : "Compras, pagamentos e uso do cartão de crédito. Aprovação até R$ <span id=\"oAlc\">100,00</span> é automática.";
  let L = [], NOMES = {}, LOC = [], CART = [], ALC = 100;
  let fAba = "abertas", fSit = "", fPer = "todas", fIni = "", fFim = "", fBusca = "", fTipo = "", fLoc = "";

  main.innerHTML = `
<header class="band hero" style="padding-bottom:18px"><div class="wrap">
  <div class="top"><div><h1>${titulo}</h1><div class="mute">${sub}</div></div>
    <div class="bar osacts" style="margin:0">${podeCriar() ? `<button class="pri" id="oNova" ${VER_COMO ? 'disabled title="Modo Ver como: somente leitura"' : ""}>+ ${modo === "vou" ? "Novo voucher" : "Nova solicitação"}</button>` : ""}<button id="oExp" data-exp>Exportar</button></div></div>
  <div class="kpis" id="oKpis"></div>
</div></header>
<section class="band"><div class="wrap card">
  <div class="abas" id="oAba" role="tablist" aria-label="Visão"></div>
  <div class="osfil">
    <input type="search" id="oBusca" placeholder="🔍 Buscar nº, pessoa, descrição${modo === "vou" ? ", pedido, cliente" : ""}…" aria-label="Buscar">
    <select id="oSit" aria-label="Situação"></select>
    ${modo === "sol" ? `<select id="oTipo" aria-label="Tipo"><option value="">Todos os tipos</option>${TIPOS.map((t) => `<option value="${t}">${TIPO[t]}</option>`).join("")}</select>` : ""}
    <select id="oLoc" aria-label="Unidade"><option value="">Todas as unidades</option></select>
    <select id="oPer" aria-label="Período">${[["todas", "Qualquer data"], ["hoje", "Hoje"], ["semana", "Esta semana"], ["mes", "Este mês"], ["mesant", "Mês passado"], ["outro", "Escolher datas…"]].map(([k, n]) => `<option value="${k}">${n}</option>`).join("")}</select>
    <span class="dd" id="oDatas" hidden><input type="date" id="oIni" aria-label="De"> até <input type="date" id="oFim" aria-label="Até"></span>
    <button type="button" class="link" id="oLimpa" hidden>limpar filtros</button>
  </div>
  <div class="scroll"><table id="oTab" class="ostab"></table></div>
  <div class="mute" id="oInfo" style="margin-top:8px">Carregando…</div>
</div></section>
<div class="ov" id="oOv"><div class="pane" id="oPane" role="dialog" aria-modal="true" aria-labelledby="oPaneT"></div></div>`;

  function podeCriar() { // no "Ver como" o botão aparece (desativado), para mostrar a tela como a pessoa vê
    if (ctx.perfil.admin) return true;
    if (modo === "vou") return ctx.papeis.some((p) => ["operadora", "gerente"].includes(p.papel)) || podeEditar("vouchers");
    return ctx.papeis.length > 0 || podeEditar("solicitacoes");
  }
  // locais onde posso abrir OS
  function meusLocais() {
    if (ctx.perfil.admin) return LOC;
    const mod = modo === "vou" ? "vouchers" : "solicitacoes";
    return LOC.filter((l) => ctx.papeis.some((p) => p.local === l.codigo && (modo === "sol" || ["operadora", "gerente"].includes(p.papel))) || podeEditar(mod, l.empresa))
      .filter((l) => modo === "sol" || l.tem_caixa !== false);
  }

  async function carregar() {
    const desde = new Date(); desde.setMonth(desde.getMonth() - 12);
    const [os, an, n, lo, ca, cf] = await Promise.all([
      sb.from("os").select("*").in("tipo", TIPOS).or(`status.in.(pendente,devolvida,em_processamento),criado_em.gte.${ymd(desde)}`).order("id", { ascending: false }).limit(3000),
      sb.from("os_anexos").select("os_id,tipo"),
      sb.rpc("nomes_usuarios"), sb.from("os_locais").select("*").order("ordem"), sb.from("os_cartoes").select("*").eq("ativo", true), sb.from("os_config").select("*"),
    ]);
    if (os.error) { $("oInfo").textContent = /os_|relation|does not exist/i.test(os.error.message) ? "Falta rodar os arquivos 18 e 19 no Supabase." : "Erro: " + os.error.message; return; }
    const comp = new Set((an.data || []).filter((a) => a.tipo === "comprovante_banco").map((a) => a.os_id));
    L = (os.data || []).map((o) => ({ ...o, valor: o.valor == null ? null : +o.valor, valor_real: o.valor_real == null ? null : +o.valor_real, temCompBanco: comp.has(o.id) }));
    for (const r of n.data || []) NOMES[r.id] = NOMES_AL[r.id] = r.nome;
    LOC = lo.data || []; CART = ca.data || [];
    ALC = +((cf.data || []).find((c) => c.chave === "alcada_auto")?.valor || 100);
    DUPLA = +((cf.data || []).find((c) => c.chave === "alcada_dupla")?.valor || 1e15);
    const { data: al } = await sb.from("os_alcadas").select("usuario_id,limite"); ALCADAS = (al || []).map((a) => ({ id: a.usuario_id, lim: a.limite == null ? Infinity : +a.limite }));
    if ($("oAlc")) $("oAlc").textContent = fmt(ALC);
    const locsUsados = [...new Set(L.map((o) => o.local))];
    $("oLoc").innerHTML = `<option value="">Todas as unidades</option>` + LOC.filter((l) => locsUsados.includes(l.codigo)).map((l) => `<option value="${l.codigo}" ${l.codigo === fLoc ? "selected" : ""}>${esc(l.nome)}</option>`).join("");
    $("oLoc").style.display = locsUsados.length > 1 ? "" : "none";
    if (main.isConnected) render();
  }
  const locNome = (c) => (LOC.find((l) => l.codigo === c) || { nome: c }).nome;
  const nome = (id) => (id ? NOMES[id] || "–" : "sistema");

  function noPeriodo(o) {
    const d = new Date(o.criado_em), hj = inicioHoje();
    if (fIni && ymd(d) < fIni) return false;
    if (fFim && ymd(d) > fFim) return false;
    if (fPer === "hoje") return d >= hj;
    if (fPer === "semana") { const s = new Date(hj); s.setDate(s.getDate() - ((s.getDay() + 6) % 7)); return d >= s; }
    if (fPer === "mes") return d >= new Date(hj.getFullYear(), hj.getMonth(), 1);
    if (fPer === "mesant") return d >= new Date(hj.getFullYear(), hj.getMonth() - 1, 1) && d < new Date(hj.getFullYear(), hj.getMonth(), 1);
    return true;
  }
  function casaBusca(o) {
    if (!fBusca) return true;
    const q = fBusca.toLowerCase().trim(), d = o.dados || {};
    if (/^#?\d+$/.test(q) && String(o.id) === q.replace("#", "")) return true;
    return [o.descricao, nome(o.solicitante), locNome(o.local), d.favorecido, d.pedido, d.cliente, d.titular, d.motivo, fmt(o.valor)].some((x) => String(x || "").toLowerCase().includes(q));
  }
  const aberta = (o) => ["pendente", "devolvida", "em_processamento"].includes(o.status);
  const ABAS = [
    ["minha", "Para mim", (o) => !!minhaVez(o)],
    ["abertas", "Abertas", aberta],
    ["finalizada", "Finalizadas", (o) => o.status === "finalizada"],
    ["cancelada", "Canceladas", (o) => o.status === "cancelada"],
    ["todas", "Todas", () => true],
  ];
  const SITS = [
    ...(modo === "sol" ? [["pendente", "Aguardando aprovação", (o) => o.status === "pendente"]] : []),
    ["em_processamento", modo === "vou" ? "Aguardando conferência" : "Em processamento", (o) => o.status === "em_processamento"],
    ["devolvida", "Devolvidas para correção", (o) => o.status === "devolvida"],
    ...(modo === "sol" ? [["cartoes", "Cartões fora (não devolvidos)", (o) => o.tipo === "cartao" && o.entregue_em && !o.devolvido_em && o.status === "em_processamento"]] : []),
  ];
  function render() {
    const base = L.filter((o) => noPeriodo(o) && casaBusca(o) && (!fTipo || o.tipo === fTipo) && (!fLoc || o.local === fLoc));
    const aba = ABAS.find((x) => x[0] === fAba) || ABAS[1];
    $("oAba").innerHTML = ABAS.map(([k, n, fn]) => { const c = base.filter(fn).length; return `<button role="tab" data-a="${k}" aria-selected="${k === fAba}" class="${k === "minha" && c ? "temVez" : ""}">${n}<span class="cnt">${c}</span></button>`; }).join("");
    // situação só faz sentido dentro de "Abertas"
    const naAba = base.filter(aba[2]);
    $("oSit").hidden = fAba !== "abertas";
    $("oSit").innerHTML = `<option value="">Todas as situações</option>` + SITS.map(([k, n, fn]) => `<option value="${k}" ${k === fSit ? "selected" : ""}>${n} (${naAba.filter(fn).length})</option>`).join("");
    const sit = fAba === "abertas" && SITS.find((x) => x[0] === fSit);
    const arr = sit ? naAba.filter(sit[2]) : naAba;
    $("oLimpa").hidden = !(fBusca || fTipo || fLoc || fPer !== "todas" || (fAba === "abertas" && fSit));
    // KPIs do mês
    const m0 = new Date(inicioHoje().getFullYear(), inicioHoje().getMonth(), 1), doMes = L.filter((o) => new Date(o.criado_em) >= m0 && o.status !== "cancelada");
    const k = (t, v, s, ir) => ir ? `<button type="button" class="card kpi kpib" data-ir="${ir}"><div class="mute">${t}</div><div class="num">${v}</div><div class="mute">${s}</div></button>` : `<div class="card kpi"><div class="mute">${t}</div><div class="num">${v}</div><div class="mute">${s}</div></div>`;
    $("oKpis").innerHTML = modo === "vou"
      ? k("Vouchers no mês", brl(doMes.reduce((s, o) => s + (o.valor || 0), 0)), `${doMes.length} OS`) + k("Para conferir", L.filter((o) => o.status === "em_processamento").length, "aguardando o financeiro", "abertas:em_processamento") + k("Devolvidos", L.filter((o) => o.status === "devolvida").length, "aguardando correção", "abertas:devolvida") + k("Para mim", L.filter((o) => minhaVez(o)).length, "o que espera por você", "minha:")
      : k("Solicitado no mês", brl(doMes.reduce((s, o) => s + (o.valor_real ?? o.valor ?? 0), 0)), `${doMes.length} OS`) + k("Aguardando aprovação", L.filter((o) => o.status === "pendente").length, brl(L.filter((o) => o.status === "pendente").reduce((s, o) => s + (o.valor || 0), 0)), "abertas:pendente") + k("Cartões fora", L.filter((o) => o.tipo === "cartao" && o.entregue_em && !o.devolvido_em && o.status === "em_processamento").length, "entregues e não devolvidos", "abertas:cartoes") + k("Para mim", L.filter((o) => minhaVez(o)).length, "o que espera por você", "minha:");
    $("oTab").innerHTML = `<thead><tr><th class="l">Nº</th>${modo === "sol" ? '<th class="l">Tipo</th>' : ""}<th class="l">Solicitante / descrição</th><th class="l">Unidade</th><th>Valor</th><th class="l">Situação</th><th class="l">Etapas</th><th>Data</th></tr></thead><tbody>${
      arr.map((o) => {
        const vez = minhaVez(o), al = alertas(o, L), d = o.dados || {};
        const desc = o.tipo === "voucher" ? `${esc(d.motivo || "Voucher")}${d.pedido ? ` · pedido ${esc(d.pedido)}` : ""}${d.cliente ? ` · cliente ${esc(d.cliente)}` : ""}` : esc(o.descricao);
        return `<tr data-id="${o.id}" class="osrow" tabindex="0"><td class="l"><b>#${o.id}</b></td>${modo === "sol" ? `<td class="l"><span class="tag tp-${o.tipo}">${TIPO[o.tipo]}</span></td>` : ""}
          <td class="wrapcell"><div><b>${esc(nome(o.solicitante))}</b></div><div class="mute osdesc">${desc}</div>${al.length || vez ? `<div class="osal">${vez ? `<span class="tag vez">▶ ${esc(vez)}</span>` : ""}${al.map(([c, t]) => `<span class="tag ${c}">${esc(t)}</span>`).join("")}</div>` : ""}</td>
          <td class="l">${esc(locNome(o.local))}</td>
          <td>${o.valor_real != null ? `<b>${brl(o.valor_real)}</b><div class="mute">est. ${brl(o.valor || 0)}</div>` : o.valor != null ? `<b>${brl(o.valor)}</b>` : "–"}</td>
          <td class="l"><span class="tag ${STC[o.status]}" style="margin:0">${modo === "vou" && o.status === "em_processamento" ? "Aguardando conferência" : ST[o.status]}</span></td>
          <td class="l"><span class="steps">${passos(o).map((p) => `<i class="${p.feito ? "on" : ""}" title="${esc(p.nome)}${p.feito && p.em ? " · " + when(p.em) : ""}"></i>`).join("")}</span></td>
          <td>${dmy(o.criado_em.slice(0, 10))}</td></tr>`;
      }).join("") || `<tr><td colspan="8" class="l mute">Nada por aqui${fAba === "minha" ? " — nada esperando por você." : "."}</td></tr>`}</tbody>`;
    $("oInfo").textContent = `${arr.length} OS · total ${brl(arr.reduce((s, o) => s + (o.valor_real ?? o.valor ?? 0), 0))}`;
    ULT = arr;
  }
  let ULT = [];

  // ---------- filtros ----------
  $("oBusca").oninput = () => { fBusca = $("oBusca").value; render(); };
  $("oPer").onchange = () => { fPer = $("oPer").value; $("oDatas").hidden = fPer !== "outro"; if (fPer !== "outro") { fIni = fFim = ""; $("oIni").value = $("oFim").value = ""; } render(); };
  $("oIni").onchange = () => { fIni = $("oIni").value; render(); };
  $("oFim").onchange = () => { fFim = $("oFim").value; render(); };
  if ($("oTipo")) $("oTipo").onchange = () => { fTipo = $("oTipo").value; render(); };
  $("oLoc").onchange = () => { fLoc = $("oLoc").value; render(); };
  $("oSit").onchange = () => { fSit = $("oSit").value; render(); };
  $("oAba").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; fAba = b.dataset.a; fSit = ""; render(); };
  $("oKpis").onclick = (e) => { const b = e.target.closest("[data-ir]"); if (!b) return; [fAba, fSit] = b.dataset.ir.split(":"); render(); $("oAba").scrollIntoView({ behavior: "smooth", block: "start" }); };
  $("oLimpa").onclick = () => { fBusca = fTipo = fLoc = fSit = fIni = fFim = ""; fPer = "todas"; $("oBusca").value = ""; if ($("oTipo")) $("oTipo").value = ""; $("oLoc").value = ""; $("oPer").value = "todas"; $("oDatas").hidden = true; $("oIni").value = $("oFim").value = ""; render(); };
  $("oTab").onclick = (e) => { const tr = e.target.closest("tr.osrow"); if (tr) abrir(+tr.dataset.id); };
  $("oTab").onkeydown = (e) => { const tr = e.target.closest("tr.osrow"); if (tr && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); abrir(+tr.dataset.id); } };
  $("oExp").onclick = () => {
    if (!window.XLSX) return alert("A planilha ainda está carregando. Tente de novo em alguns segundos.");
    const linhas = ULT.map((o) => { const d = o.dados || {}; return { "Nº": o.id, Tipo: TIPO[o.tipo], Solicitante: nome(o.solicitante), Unidade: locNome(o.local), Descrição: o.descricao, Valor: o.valor, "Valor real": o.valor_real, Situação: ST[o.status], Aprovação: o.aprovacao, "Aprovado por": o.aprovado_por ? nome(o.aprovado_por) : "", "Volpe em": o.volpe_em ? when(o.volpe_em) : "", "Banco em": o.banco_em ? when(o.banco_em) : "", Cartão: o.cartao || "", Pedido: d.pedido || "", Cliente: d.cliente || "", Motivo: d.motivo || "", Favorecido: d.favorecido || "", Criada: when(o.criado_em) }; });
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(linhas), titulo); XLSX.writeFile(wb, `${titulo} ${ymd(new Date())}.xlsx`);
  };
  if ($("oNova")) $("oNova").onclick = () => formulario(null);

  // ---------- detalhe da OS (painel lateral) ----------
  async function abrir(id) {
    const o = L.find((x) => x.id === id); if (!o) return;
    $("oOv").classList.add("on"); $("oPane").innerHTML = `<p class="mute">Carregando #${id}…</p>`;
    const [ev, an, ov] = await Promise.all([sb.from("os_eventos").select("*").eq("os_id", id).order("id"), sb.from("os_anexos").select("*").eq("os_id", id).order("id"),
      o.tipo === "cartao" && o.volpe_id ? sb.from("os_volpe").select("volpe_id").eq("os_id", id).order("volpe_id") : Promise.resolve({ data: [] })]);
    const nrsVolpe = [...new Set([...(ov.error ? [] : ov.data || []).map((x) => x.volpe_id), ...(o.volpe_id ? [o.volpe_id] : [])])].sort((a, b) => a - b);
    const d = o.dados || {}, vez = minhaVez(o), fin = souFin(o), dono = souDono(o), aprov = souAprov(o), aberta = ["pendente", "devolvida", "em_processamento"].includes(o.status);
    const campo = (t, v) => (v === undefined || v === null || v === "" ? "" : `<div><div class="mute">${t}</div><div>${v}</div></div>`);
    const campos = o.tipo === "voucher"
      ? [campo("Nº pedido Volpe", esc(d.pedido)), campo("Cód. cliente", esc(d.cliente)), campo("Motivo", esc(d.motivo)), campo("Titular", esc(d.titular)), campo("Banco", esc(d.banco)), campo("Valor no banco", d.valor_banco != null ? brl(+d.valor_banco) : ""), campo("Valor do voucher", brl(o.valor || 0)), campo("Recebido no banco em", d.data_banco ? dmy(d.data_banco) : "")]
      : o.tipo === "cartao"
        ? [campo("Valor estimado", brl(o.valor || 0)), campo("Valor real", o.valor_real != null ? `<b>${brl(o.valor_real)}</b>` : ""), campo("Para quando", d.para_quando ? dmy(d.para_quando) : ""), campo("Cartão", o.cartao ? esc((CART.find((c) => c.codigo === o.cartao) || { nome: o.cartao }).nome) : ""), campo(nrsVolpe.length > 1 ? `Lançamentos Volpe (${nrsVolpe.length})` : "Lançamento Volpe", nrsVolpe.length ? "nº " + nrsVolpe.join(", ") : "")]
        : [campo("Valor", brl(o.valor || 0)), campo("Link", d.link ? `<a href="${esc(/^https?:\/\//i.test(d.link) ? d.link : "https://" + d.link)}" target="_blank" rel="noopener noreferrer">abrir link ↗</a>` : ""), campo("Favorecido", esc(d.favorecido)), campo("Forma", esc(d.forma)), campo("PIX / boleto / conta", d.chave ? `<span class="sel">${esc(d.chave)}</span>` : ""), campo("Vencimento", d.vencimento ? dmy(d.vencimento) : ""), campo("Comprovante do pagamento", o.quer_comprovante ? "pedido pelo solicitante" : "")];

    // botões conforme a vez de cada um
    const B = [];
    if (aberta && podeAprovarOS(o)) B.push(["aprovar", o.aprov1_por ? "Dar a 2ª aprovação" : "Aprovar", "pri"], ["recusar", "Recusar", "danger"]);
    else if (aberta && o.status === "pendente" && o.aprovacao === "pendente" && (aprov || ctx.alcada)) B.push(["_info", o.aprov1_por === ctx.user.id ? "Você já aprovou — falta a 2ª aprovação" : `Acima da sua alçada — ${quemAprova(o.valor || 0)}`]);
    if (fin && o.status === "em_processamento") {
      if (o.tipo === "voucher") B.push(o.volpe_em ? ["desfazer_volpe", "Desfazer lançamento"] : ["volpe", "✔ Conferido e lançado no Volpe", "pri"]);
      else if (o.tipo === "cartao") {
        if (!o.entregue_em) B.push(["entregar_cartao", "Entregar cartão…", "pri"]);
        if (o.entregue_em && !o.devolvido_em) B.push(["devolver_cartao", "✔ Cartão devolvido", o.uso_em ? "pri" : ""]);
        if (o.uso_em && !o.volpe_em) B.push(["conciliar", "Conciliar com o Volpe…", "pri"]);
        if (o.volpe_em) B.push(["desconciliar", "Desfazer conciliação"]);
      } else {
        B.push(o.volpe_em ? ["desfazer_volpe", "Desfazer Volpe"] : ["volpe", "✔ Lançado no Volpe", "pri"]);
        B.push(o.banco_em ? ["desfazer_banco", "Desfazer banco"] : ["banco", "✔ Lançado no banco", "pri"]);
        if (o.quer_comprovante && !o.temCompBanco) B.push(["anexar_banco", "Anexar comprovante do pagamento…"]);
      }
    }
    // aguardando aprovação: o financeiro já vê os próximos passos, mas desativados até aprovar
    if (fin && o.status === "pendente" && o.aprovacao === "pendente") {
      const tit = "Liberado depois da aprovação";
      if (o.tipo === "voucher") B.push(["_off", "✔ Conferido e lançado no Volpe", tit]);
      else if (o.tipo === "cartao") B.push(["_off", "Entregar cartão…", tit]);
      else B.push(["_off", "✔ Lançado no Volpe", tit], ["_off", "✔ Lançado no banco", tit]);
    }
    if (o.tipo === "cartao" && o.status === "em_processamento" && o.entregue_em && !o.uso_em && (dono || fin)) B.push(["registrar_uso", "Registrar valor e comprovante…", "pri"]);
    if (dono && ["pendente", "devolvida"].includes(o.status)) B.push(["editar", "Editar"]);
    if (dono && o.status === "devolvida") B.push(["reenviar", "Reenviar", "pri"]);
    if (aberta && (fin || aprov) && o.status !== "devolvida") B.push(["devolver", "Devolver para correção"]);
    if (fin && o.status === "em_processamento") B.push(["concluir", "Concluir"]);
    if (aberta && (dono || fin)) B.push(["cancelar", "Cancelar OS", "danger"]);
    if (fin && ["finalizada", "cancelada"].includes(o.status) && o.aprovacao !== "recusada") B.push(["reabrir", "Reabrir"]);

    const ACAO = { criou: "Criou", aprovou: "Aprovou", aprovar: "Aprovou", recusar: "Recusou", volpe: "Marcou lançado no Volpe", banco: "Marcou lançado no banco", desfazer_volpe: "Desfez Volpe", desfazer_banco: "Desfez banco", concluir: "Concluiu", devolver: "Devolveu para correção", reenviar: "Corrigiu e reenviou", cancelar: "Cancelou", reabrir: "Reabriu", comentar: "Comentou", entregar_cartao: "Entregou o cartão", registrar_uso: "Registrou o uso", devolver_cartao: "Recebeu o cartão de volta", conciliar: "Conciliou", desconciliar: "Desfez a conciliação", anexou: "Anexou", editou: "Editou" };
    $("oPane").innerHTML = `
      <div class="ahead"><div><div class="mute">${TIPO[o.tipo]} · ${esc(locNome(o.local))} · ${when(o.criado_em)}</div><h2 id="oPaneT" style="margin:2px 0">#${o.id} · ${esc(nome(o.solicitante))}</h2></div><button id="oFecha" aria-label="Fechar">✕</button></div>
      <div class="bar" style="margin-top:6px"><span class="tag ${STC[o.status]}" style="margin:0">${o.tipo === "voucher" && o.status === "em_processamento" ? "Aguardando conferência" : ST[o.status]}</span>${alertas(o, L).map(([c, t]) => `<span class="tag ${c}" style="margin:0">${esc(t)}</span>`).join("")}${vez ? `<span class="tag vez" style="margin:0">▶ Sua vez: ${esc(vez)}</span>` : ""}</div>
      ${o.status === "devolvida" || (o.status === "cancelada" && o.motivo) ? `<div class="osmot"><b>${o.status === "devolvida" ? "O que precisa corrigir" : "Motivo"}:</b> ${esc(o.motivo)}</div>` : ""}
      <div class="card" style="margin-top:14px"><div style="white-space:pre-wrap">${esc(o.descricao)}</div>${d.obs ? `<div class="mute" style="margin-top:6px;white-space:pre-wrap">Obs.: ${esc(d.obs)}</div>` : ""}<div class="osgrid">${campos.join("")}</div></div>
      <div class="card" style="margin-top:12px"><h3>Etapas</h3><ol class="osetapas">${passos(o).map((p) => `<li class="${p.feito ? "on" : ""}"><span>${esc(p.nome)}</span><span class="mute">${p.feito ? (p.em ? `${esc(nome(p.quem))} · ${when(p.em)}` : "feito") : "pendente"}</span></li>`).join("")}</ol>
        ${B.length ? `<div class="bar" id="oAcoes">${B.map(([a, t, c]) => a === "_info" ? `<span class="mute">${esc(t)}</span>` : a === "_off" ? `<button type="button" disabled title="${esc(c)}">${t}</button>` : `<button data-a="${a}" class="${c || ""}">${t}</button>`).join("")}</div>` : ""}<div class="msg" id="oMsg"></div><div id="oExtra"></div></div>
      <div class="card" style="margin-top:12px"><div class="ahead"><h3>Anexos</h3>${!VER_COMO && aberta ? `<label class="up"><input type="file" id="oUp" multiple accept="image/*,application/pdf" hidden><span>+ Anexar arquivo</span></label>` : ""}</div>
        <div id="oAnx">${(an.data || []).map((a) => `<div class="anx"><button class="link" data-anx="${esc(a.caminho)}">${a.tipo === "comprovante_banco" ? "🧾" : a.tipo === "comprovante" ? "📷" : "📎"} ${esc(a.nome)}</button><span class="mute">${a.tipo === "comprovante_banco" ? "comprovante do pagamento" : a.tipo === "comprovante" ? "comprovante" : ""} · ${esc(nome(a.por))} · ${when(a.em)}</span></div>`).join("") || '<p class="mute">Nenhum anexo.</p>'}</div></div>
      <div class="card" style="margin-top:12px"><h3>Histórico</h3><ul class="oshist">${(ev.data || []).map((e) => `<li><b>${esc(ACAO[e.acao] || e.acao)}</b> <span class="mute">${esc(nome(e.por))} · ${when(e.em)}</span>${e.texto ? `<div>${esc(e.texto)}</div>` : ""}</li>`).join("")}</ul>
        ${VER_COMO ? "" : `<form class="bar" id="oCmt"><input id="oCmtT" placeholder="Escreva um comentário" style="flex:1" maxlength="1000"><button>Comentar</button></form>`}</div>`;
    const fechar = () => { $("oOv").classList.remove("on"); document.removeEventListener("keydown", esc_); };
    const esc_ = (e) => { if (e.key === "Escape") fechar(); };
    document.addEventListener("keydown", esc_);
    $("oFecha").onclick = fechar; $("oOv").onclick = (e) => { if (e.target === $("oOv")) fechar(); };
    $("oFecha").focus();
    const msg = (t, err) => { $("oMsg").className = "msg" + (err ? " err" : ""); $("oMsg").textContent = t; };
    const acao = async (a, texto) => {
      const { error } = await sb.rpc("os_acao", { p_id: id, p_acao: a, p_texto: texto ?? null });
      if (error) { msg(limpaErro(error), true); return false; }
      await carregar(); abrir(id); return true;
    };
    $("oAnx").onclick = async (e) => { const b = e.target.closest("[data-anx]"); if (!b) return; const { data, error } = await sb.storage.from("os-anexos").createSignedUrl(b.dataset.anx, 300); if (error) return msg(error.message, true); window.open(data.signedUrl, "_blank", "noopener"); };
    if ($("oUp")) $("oUp").onchange = async () => { msg("Enviando…"); try { await enviar(id, [...$("oUp").files], dono && ["cartao", "voucher"].includes(o.tipo) ? "comprovante" : "anexo"); await carregar(); abrir(id); } catch (err) { msg(err.message, true); } };
    if ($("oCmt")) $("oCmt").onsubmit = async (e) => { e.preventDefault(); const t = $("oCmtT").value.trim(); if (t) await acao("comentar", t); };
    if ($("oAcoes")) $("oAcoes").onclick = async (e) => {
      const b = e.target.closest("button[data-a]"); if (!b) return; const a = b.dataset.a;
      if (a === "editar") { fechar(); return formulario(o); }
      if (["recusar", "devolver", "cancelar"].includes(a)) return pedirTexto(a === "recusar" ? "Motivo da recusa" : a === "devolver" ? "O que precisa ser corrigido?" : "Motivo do cancelamento", (t) => acao(a, t));
      if (a === "entregar_cartao") {
        const fora = new Set(L.filter((x) => x.tipo === "cartao" && x.entregue_em && !x.devolvido_em && x.status === "em_processamento").map((x) => x.cartao));
        $("oExtra").innerHTML = `<form class="bar" id="oFx"><select id="oCart" required><option value="">Qual cartão?</option>${CART.map((c) => `<option value="${c.codigo}" ${fora.has(c.codigo) ? "disabled" : ""}>${esc(c.nome)}${fora.has(c.codigo) ? " (está fora)" : ""}</option>`).join("")}</select><button class="pri">Confirmar entrega</button></form>`;
        $("oFx").onsubmit = (ev2) => { ev2.preventDefault(); acao("entregar_cartao", $("oCart").value); }; return;
      }
      if (a === "registrar_uso") {
        $("oExtra").innerHTML = `<form class="osform" id="oFx"><label><span>Valor real gasto (R$)</span><input id="oVr" inputmode="decimal" required placeholder="0,00"></label><label><span>Foto do comprovante</span><input type="file" id="oFt" accept="image/*,application/pdf" ${(an.data || []).some((x) => x.tipo === "comprovante") ? "" : "required"}></label><button class="pri">Registrar</button></form>`;
        $("oFx").onsubmit = async (ev2) => { ev2.preventDefault(); msg("Enviando…"); try { if ($("oFt").files.length) await enviar(id, [...$("oFt").files], "comprovante"); } catch (err) { return msg(err.message, true); } acao("registrar_uso", $("oVr").value); }; return;
      }
      if (a === "anexar_banco") {
        $("oExtra").innerHTML = `<form class="bar" id="oFx"><input type="file" id="oFb" accept="image/*,application/pdf" required><button class="pri">Anexar comprovante</button></form>`;
        $("oFx").onsubmit = async (ev2) => { ev2.preventDefault(); msg("Enviando…"); try { await enviar(id, [...$("oFb").files], "comprovante_banco"); await carregar(); abrir(id); } catch (err) { msg(err.message, true); } }; return;
      }
      if (a === "conciliar") {
        // a OS pode ser a soma de vários comprovantes do cartão (o Lucas lança cada um separado no Volpe) — SQL 57
        $("oExtra").innerHTML = `<p class="mute">Procurando no Volpe…</p>`;
        const { data, error } = await sb.rpc("os_sugerir_conciliacao", { p_id: id });
        if (error) { $("oExtra").innerHTML = ""; return msg(limpaErro(error), true); }
        const base = +(o.valor_real ?? o.valor ?? 0), tol = Math.max(1, base * 0.02);
        const cand = new Map((data || []).map((t) => [String(t.volpe_id), { ...t, valor: +t.valor }]));
        const marc = new Set();
        const linha = (t) => `<tr><td>${t.ja_usado ? "" : `<input type="checkbox" data-ck="${t.volpe_id}" ${marc.has(String(t.volpe_id)) ? "checked" : ""} aria-label="Lançamento ${t.volpe_id}" style="width:18px;height:18px;min-height:0">`}</td><td class="l">${t.volpe_id} <span class="mute">${short(t.empresa || "")}</span></td><td class="l wrapcell">${esc(t.fornecedor || "")}<div class="mute">${esc(t.referencia || "")}</div></td><td>${t.emissao ? dmy(t.emissao) : "–"}</td><td>${t.valor != null ? brl(t.valor) : '<span class="mute">não sincronizado</span>'}</td><td>${t.ja_usado ? '<span class="mute">já conciliado</span>' : t.inteiro ? '<span class="tag ok" style="margin:0">valor da OS</span>' : ""}</td></tr>`;
        const desenhar = () => {
          const L2 = [...cand.values()].map((t) => ({ ...t, inteiro: Math.abs(t.valor - base) <= tol }));
          const sel = [...marc].map((k) => cand.get(k)), soma = sel.reduce((a2, t) => a2 + (+t.valor || 0), 0), dif = soma - base, ok = sel.length && Math.abs(dif) <= tol;
          $("oExtra").innerHTML = `<h3 style="margin-top:14px">Lançamentos do cartão no Volpe</h3>
            <p class="mute">Cartão ${esc(o.cartao)} · lançamentos até ${brl(base + tol)} com emissão até 7 dias do uso. <b>Marque todos os comprovantes que somam o valor da OS</b> (${brl(base)}) — pode ser um só ou vários.</p>
            ${L2.length ? `<div class="scroll"><table class="nosort"><thead><tr><th></th><th class="l">Nº Volpe</th><th class="l">Fornecedor / referência</th><th>Emissão</th><th>Valor</th><th></th></tr></thead><tbody>${L2.map(linha).join("")}</tbody></table></div>` : '<p class="mute">Nenhum lançamento do cartão encontrado ainda. Se o Lucas já lançou, a sincronização do Volpe leva até 30 minutos — ou digite os nºs abaixo.</p>'}
            <form class="bar" id="oFx"><input id="oVid" inputmode="numeric" placeholder="Nºs do Volpe (ex.: 515745, 515746)" style="width:280px" aria-label="Números dos lançamentos no Volpe"><button type="submit">Adicionar nº</button></form>
            <div class="card" style="margin-top:10px;padding:12px 14px;display:flex;gap:14px;align-items:center;flex-wrap:wrap">
              <div><div class="mute">Marcados</div><b>${sel.length}</b></div><div><div class="mute">Soma</div><b>${brl(soma)}</b></div><div><div class="mute">Valor da OS</div><b>${brl(base)}</b></div>
              <div><div class="mute">Diferença</div><b class="${sel.length && !ok ? "neg" : ""}">${sel.length ? fmt(dif) : "–"}</b></div>
              <button type="button" class="pri" id="oConc" ${sel.length ? "" : "disabled"}>Conciliar ${sel.length > 1 ? `os ${sel.length} lançamentos` : "lançamento"}</button></div>`;
          $("oFx").onsubmit = async (ev2) => {
            ev2.preventDefault();
            const nrs = [...new Set(($("oVid").value.match(/\d+/g) || []))]; if (!nrs.length) return;
            const falta = nrs.filter((n) => !cand.has(n)).map(Number);
            if (falta.length) {
              const [r1, r2] = await Promise.all([sb.from("titulos_pagar").select("volpe_id,empresa,emissao,fornecedor,referencia,valor").in("volpe_id", falta), sb.from("titulos_pagos").select("volpe_id,empresa,emissao,fornecedor,referencia,valor").in("volpe_id", falta)]);
              for (const n of falta) {
                const rs = [...(r1.data || []), ...(r2.data || [])].filter((r) => r.volpe_id === n);
                cand.set(String(n), rs.length ? { volpe_id: n, empresa: rs[0].empresa, emissao: rs[0].emissao, fornecedor: rs[0].fornecedor, referencia: rs[0].referencia, valor: rs.reduce((a2, r) => a2 + +r.valor, 0) } : { volpe_id: n, valor: null, fornecedor: "", referencia: "" });
              }
            }
            nrs.forEach((n) => { if (!cand.get(n).ja_usado) marc.add(n); }); desenhar();
          };
          $("oConc").onclick = async () => {
            if (!sel.length) return;
            if (!ok && !confirm(sel.some((t) => t.valor == null) ? "Há nº sem valor sincronizado: não dá para conferir a soma. Conciliar mesmo assim?" : `A soma (${brl(soma)}) não bate com o valor da OS (${brl(base)}). Diferença ${fmt(dif)}. Conciliar mesmo assim?`)) return;
            $("oConc").disabled = true;
            const { error: e3 } = await sb.rpc("os_conciliar_varios", { p_id: id, p_ids: sel.map((t) => +t.volpe_id) });
            if (e3) { $("oConc").disabled = false; return msg(/os_conciliar_varios/.test(e3.message) ? "Rode o SQL 57 no Supabase para conciliar vários lançamentos." : limpaErro(e3), true); }
            await carregar(); abrir(id);
          };
        };
        $("oExtra").onchange = (ev2) => { const c = ev2.target.closest("[data-ck]"); if (!c) return; c.checked ? marc.add(c.dataset.ck) : marc.delete(c.dataset.ck); desenhar(); };
        // um lançamento com o valor exato já vem marcado
        const inteiros = [...cand.values()].filter((t) => !t.ja_usado && Math.abs(t.valor - base) <= tol);
        if (inteiros.length === 1) marc.add(String(inteiros[0].volpe_id));
        desenhar(); return;
      }
      if (["desfazer_volpe", "desfazer_banco", "desconciliar", "reabrir"].includes(a) && !confirm("Confirma?")) return;
      b.disabled = true; await acao(a); b.disabled = false;
    };
  }

  // ---------- nova / editar ----------
  function formulario(o) {
    const ed = !!o, d = o?.dados || {}, locs = meusLocais();
    if (!locs.length) return alert("Você ainda não tem uma unidade liberada para abrir OS. Peça à administradora.");
    let tipo = o?.tipo || (modo === "vou" ? "voucher" : "");
    const m = document.createElement("div"); m.className = "modal"; document.body.appendChild(m);
    const fechar = () => m.remove();
    const PERG = { compra: "Para qual unidade é esta compra?", pagamento: "Para qual unidade é este pagamento?", cartao: "Para qual unidade é esta compra no cartão?", voucher: "Para qual unidade é este voucher?" };
    const locSel = () => `<label><span>${PERG[tipo] || "Unidade"}</span><select id="fLoc" required>${locs.length > 1 && !ed ? '<option value="">Selecione</option>' : ""}${locs.map((l) => `<option value="${l.codigo}" ${o?.local === l.codigo ? "selected" : ""}>${esc(l.nome)}</option>`).join("")}</select></label>`;
    const anexos = `<label><span>Anexos <span class="mute">(foto do recibo, nota, boleto — imagem ou PDF)</span></span><input type="file" id="fArq" multiple accept="image/*,application/pdf"></label>`;
    function corpo() {
      if (!tipo) return `<h2>${modo === "vou" ? "Novo voucher" : "Nova solicitação"}</h2><p class="mute">O que você precisa?</p>
        <div class="tipos"><button type="button" data-t="compra"><b>🛒 Comprar algo</b><span>O financeiro compra para você. Mande o link.</span></button>
        <button type="button" data-t="pagamento"><b>💸 Pagar uma conta ou reembolso</b><span>Boleto, PIX, fornecedor, ou algo que você já comprou.</span></button>
        <button type="button" data-t="cartao"><b>💳 Usar o cartão de crédito</b><span>Para comprar em loja física. Diga para quê e quanto.</span></button></div>
        <div class="bar"><button type="button" id="fCanc">Cancelar</button></div>`;
      const vAlc = `<span class="mute" id="fAlc"></span>`;
      const cab = `<h2>${ed ? `Editar #${o.id}` : TIPO[tipo]}</h2>${ed || modo === "vou" ? "" : '<button type="button" class="link volta" id="fVolta">← trocar tipo</button>'}`;
      if (tipo === "voucher") return `${cab}<div class="osform2">${locSel()}
        <label><span>Nº pedido Volpe</span><input id="fPed" required value="${esc(d.pedido || "")}" placeholder="ex.: 12345"></label><label><span>Cód. cliente</span><input id="fCli" required value="${esc(d.cliente || "")}" placeholder="ex.: C001"></label>
        <label><span>Motivo</span><select id="fMot" required><option value="">Selecione</option>${MOTIVOS.map((x) => `<option ${d.motivo === x ? "selected" : ""}>${x}</option>`).join("")}</select></label><label><span>Titular</span><input id="fTit" value="${esc(d.titular || "")}" placeholder="nome de quem pagou"></label>
        <label><span>Banco</span><input id="fBco" value="${esc(d.banco || "")}" placeholder="ex.: Bradesco"></label><label><span>Valor no banco (R$)</span><input id="fVb" inputmode="decimal" value="${d.valor_banco != null ? fmt(d.valor_banco) : ""}" placeholder="0,00"></label>
        <label><span>Valor do voucher (R$)</span><input id="fVal" inputmode="decimal" required value="${o?.valor != null ? fmt(o.valor) : ""}" placeholder="0,00"></label><label><span>Recebido no banco em</span><input type="date" id="fDb" value="${esc(d.data_banco || "")}"></label>
        <label class="full"><span>Observação</span><textarea id="fObs" rows="2" placeholder="opcional">${esc(d.obs || "")}</textarea></label>${ed ? "" : `<label class="full"><span>Comprovante do PIX <span class="mute">(opcional)</span></span><input type="file" id="fArq" multiple accept="image/*,application/pdf"></label>`}</div>`;
      if (tipo === "compra") return `${cab}${locSel()}<label><span>O que precisa ser comprado</span><textarea id="fDesc" rows="3" required>${esc(o?.descricao || "")}</textarea></label>
        <label><span>Valor aproximado (R$)</span><input id="fVal" inputmode="decimal" required value="${o?.valor != null ? fmt(o.valor) : ""}" placeholder="0,00">${vAlc}</label>
        <label><span>Link do produto <span class="mute">(opcional)</span></span><input id="fLink" value="${esc(d.link || "")}" placeholder="https://…"></label>
        <label class="chk"><input type="checkbox" id="fComp" ${o?.quer_comprovante ? "checked" : ""}> Quero receber o comprovante do pagamento</label>${ed ? "" : anexos}`;
      if (tipo === "pagamento") return `${cab}${locSel()}<label><span>O que é este pagamento</span><textarea id="fDesc" rows="2" required placeholder="ex.: conta de energia da loja, reembolso de táxi…">${esc(o?.descricao || "")}</textarea></label>
        <div class="osform2"><label><span>Valor (R$)</span><input id="fVal" inputmode="decimal" required value="${o?.valor != null ? fmt(o.valor) : ""}" placeholder="0,00">${vAlc}</label><label><span>Vencimento <span class="mute">(se tiver)</span></span><input type="date" id="fVenc" value="${esc(d.vencimento || "")}"></label>
        <label><span>Favorecido</span><input id="fFav" required value="${esc(d.favorecido || "")}" placeholder="quem vai receber"></label><label><span>Forma</span><select id="fForma">${FORMAS.map((x) => `<option ${d.forma === x ? "selected" : ""}>${x}</option>`).join("")}</select></label>
        <label class="full"><span>Chave PIX, linha digitável ou dados da conta</span><input id="fChave" value="${esc(d.chave || "")}"></label></div>
        <label class="chk"><input type="checkbox" id="fFeita" ${o?.situacao === "ja_comprei" ? "checked" : ""}> Esta despesa já foi feita (estou pedindo pagamento/reembolso depois)</label>
        <label class="chk"><input type="checkbox" id="fComp" ${o?.quer_comprovante ? "checked" : ""}> Quero receber o comprovante do pagamento</label>${ed ? "" : anexos}`;
      return `${cab}${locSel()}<label><span>Para que vai usar o cartão</span><textarea id="fDesc" rows="3" required placeholder="ex.: comprar tinta para a fachada na loja X">${esc(o?.descricao || "")}</textarea></label>
        <div class="osform2"><label><span>Para quando</span><input type="date" id="fQdo" required value="${esc(d.para_quando || ymd(new Date()))}"></label><label><span>Valor aproximado (R$)</span><input id="fVal" inputmode="decimal" required value="${o?.valor != null ? fmt(o.valor) : ""}" placeholder="0,00">${vAlc}</label></div>
        <p class="mute">Depois da compra, volte nesta OS e registre o valor real com a foto do comprovante. O cartão deve ser devolvido no mesmo dia.</p>`;
    }
    function desenha() {
      m.innerHTML = `<form class="card osmodal" id="fForm">${corpo()}${tipo ? `<div class="bar"><button class="pri" id="fOk">${ed ? "Salvar" : "Enviar"}</button><button type="button" id="fCanc">Cancelar</button></div>` : ""}<div class="msg" id="fMsg"></div></form>`;
      $("fCanc").onclick = fechar;
      if ($("fVolta")) $("fVolta").onclick = () => { tipo = ""; desenha(); };
      for (const b of m.querySelectorAll("[data-t]")) b.onclick = () => { tipo = b.dataset.t; desenha(); };
      const alc = () => { if (!$("fAlc")) return; const v = parse($("fVal").value); $("fAlc").textContent = v > 0 ? (v <= ALC ? "✓ dentro da alçada: aprovação automática" : `vai para aprovação — ${quemAprova(v)}`) : ""; };
      if ($("fVal")) { $("fVal").oninput = alc; alc(); }
      const pri = m.querySelector("input,textarea,select:not([disabled])"); if (pri) pri.focus();
      $("fForm").onsubmit = salvar;
    }
    async function salvar(e) {
      e.preventDefault();
      const fm = $("fMsg"), say = (t, err) => { fm.className = "msg" + (err ? " err" : ""); fm.textContent = t; };
      const val = parse($("fVal").value);
      if (!(val > 0)) return say("Informe o valor.", true);
      const r = { local: $("fLoc").value };
      if (!r.local) return say("Escolha a unidade.", true);
      if (tipo === "voucher") {
        r.dados = { pedido: $("fPed").value.trim(), cliente: $("fCli").value.trim(), motivo: $("fMot").value, titular: $("fTit").value.trim(), banco: $("fBco").value.trim(), valor_banco: $("fVb").value ? parse($("fVb").value) : null, data_banco: $("fDb").value || null, obs: $("fObs").value.trim() };
        r.descricao = `Voucher – ${r.dados.motivo} – pedido ${r.dados.pedido}`; r.valor = val;
      } else {
        r.descricao = $("fDesc").value.trim(); r.valor = val;
        if (tipo === "compra") { r.dados = { link: $("fLink").value.trim() }; r.quer_comprovante = $("fComp").checked; }
        if (tipo === "pagamento") { r.dados = { favorecido: $("fFav").value.trim(), forma: $("fForma").value, chave: $("fChave").value.trim(), vencimento: $("fVenc").value || null }; r.quer_comprovante = $("fComp").checked; r.situacao = $("fFeita").checked ? "ja_comprei" : null; }
        if (tipo === "cartao") r.dados = { para_quando: $("fQdo").value };
      }
      $("fOk").disabled = true; say(ed ? "Salvando…" : "Enviando…");
      let id = o?.id;
      if (ed) {
        const { error } = await sb.from("os").update(r).eq("id", id);
        if (error) { $("fOk").disabled = false; return say(limpaErro(error), true); }
        await sb.rpc("os_acao", { p_id: id, p_acao: "comentar", p_texto: "Dados da OS editados." });
      } else {
        const { data, error } = await sb.from("os").insert({ ...r, tipo, solicitante: ctx.user.id }).select("id,status,aprovacao").single();
        if (error) { $("fOk").disabled = false; return say(limpaErro(error), true); }
        id = data.id;
        const arqs = $("fArq") ? [...$("fArq").files] : [];
        if (arqs.length) { say("Enviando anexos…"); try { await enviar(id, arqs, tipo === "voucher" ? "comprovante" : "anexo"); } catch (err) { alert(`A OS #${id} foi criada, mas um anexo falhou: ${err.message}. Abra a OS e anexe de novo.`); } }
        if (data.aprovacao === "automatica") alert(`OS #${id} criada e aprovada automaticamente (até R$ ${fmt(ALC)}).`);
      }
      fechar(); fAba = "abertas"; fSit = ""; await carregar(); abrir(id);
    }
    desenha();
  }

  // outra pessoa mudou algo (aviso em tempo real): recarrega esta tela sem perder filtros
  let tRec = null; const recarregar = () => { if (!main.isConnected) return document.removeEventListener("os-mudou", recarregar); clearTimeout(tRec); tRec = setTimeout(() => { if (main.isConnected && !document.querySelector(".modal")) carregar(); }, 800); };
  document.addEventListener("os-mudou", recarregar);
  await carregar();
  const pedido = new URLSearchParams(location.hash.split("?")[1] || "").get("os"); if (pedido) abrir(+pedido);
}

// ---------- utilidades ----------
function limpaErro(e) { const t = e?.message || String(e); if (/row-level security/i.test(t)) return "Você não tem permissão para isso nesta unidade."; return t.replace(/^.*?ERROR:\s*/i, ""); }

function pedirTexto(titulo, cb) {
  const m = document.createElement("div"); m.className = "modal";
  m.innerHTML = `<form class="card"><h2>${esc(titulo)}</h2><textarea rows="3" required maxlength="1000" style="font:inherit;padding:8px;border:1px solid var(--line);border-radius:8px"></textarea><div class="bar" style="margin:0"><button class="pri">Confirmar</button><button type="button">Voltar</button></div></form>`;
  document.body.appendChild(m);
  const ta = m.querySelector("textarea"); ta.focus();
  m.querySelector("button[type=button]").onclick = () => m.remove();
  m.querySelector("form").onsubmit = async (e) => { e.preventDefault(); const t = ta.value.trim(); if (!t) return; m.remove(); await cb(t); };
}

// fotos grandes do celular são reduzidas antes de enviar (máx. 1800 px, JPEG) — PDF vai como está
async function reduzir(f) {
  if (!/^image\/(jpeg|png|webp)$/.test(f.type) || f.size < 600 * 1024) return f;
  try {
    const img = await createImageBitmap(f), k = Math.min(1, 1800 / Math.max(img.width, img.height));
    const c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    const b = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.82));
    return b && b.size < f.size ? new File([b], f.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }) : f;
  } catch { return f; }
}
async function enviar(osId, arquivos, tipo) {
  for (const f0 of arquivos) {
    if (f0.size > 10 * 1024 * 1024) throw new Error(`${f0.name}: arquivo maior que 10 MB.`);
    const f = await reduzir(f0);
    const limpo = f.name.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w.-]+/g, "_").slice(-80);
    const caminho = `${osId}/${Date.now()}-${limpo}`;
    const up = await sb.storage.from("os-anexos").upload(caminho, f, { contentType: f.type || "application/octet-stream" });
    if (up.error) throw new Error(/mime|type/i.test(up.error.message) ? `${f.name}: envie foto (JPG/PNG) ou PDF.` : up.error.message);
    const { error } = await sb.from("os_anexos").insert({ os_id: osId, caminho, nome: f0.name, tipo, por: ctx.user.id });
    if (error) throw new Error(limpaErro(error));
  }
}
