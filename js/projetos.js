import { sb, ctx, podeVer, podeEditar, VER_COMO } from "./app.js?v=20261217133427";
import { $, esc, fmt, brl, ymd, dmy, when, parse, short } from "./util.js?v=20261217133427";
import { cronograma, resumo, sugerirCodigo, codigoValido } from "./projetos_calc.js?v=20261217133427";

/* Projetos · Planejamento e orçamento (SQL 49)
   O gestor cadastra o projeto (código próprio, ex.: FENOP27) com os itens de custo e as datas de pagamento → envia →
   um diretor aprova, reprova ou devolve para ajuste → aprovado, o financeiro lança no Volpe com o código na REFERÊNCIA →
   a página soma o que foi lançado/pago no Volpe (previsto × realizado) e o que falta lançar vai para o Fluxo de caixa. */

const EMPS = [["FOR", "Fortaleza"], ["BEL", "Belém"], ["NAT", "Natal"], ["LAB", "NextLab"]];
const ST = {
  rascunho: ["Rascunho", ""], em_analise: ["Em análise", "warn"], ajustar: ["Ajustar", "warn"], aprovado: ["Aprovado", "ok"],
  reprovado: ["Reprovado", "hot"], concluido: ["Concluído", "ok"], cancelado: ["Cancelado", ""],
};
const ACAO = { criado: "criou o projeto", enviado: "enviou para aprovação", aprovado: "aprovou", reprovado: "reprovou", ajustar: "devolveu para ajuste", comentario: "comentou", concluido: "concluiu", cancelado: "cancelou", reaberto: "reabriu para ajuste", cotacao: "escolheu a cotação" };
const CATS = ["Estande / espaço", "Viagem / passagens", "Hospedagem", "Alimentação", "Transporte local", "Material gráfico", "Brindes", "Serviços / montagem", "Mídia / divulgação", "Equipamentos", "Inscrição / taxas", "Outros"];
const MES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const pct = (v) => (isFinite(v) ? Math.round(v * 100) + "%" : "–");
const nomeMes = (m) => `${MES[+m.slice(5, 7) - 1]}/${m.slice(2, 4)}`;

export const veProjetos = () => podeVer("projetos") || ctx.perms.some((p) => p.modulo === "projetos_aprovar");
const souDiretor = (emp) => !VER_COMO && ctx.perms.some((p) => p.modulo === "projetos_aprovar" && (!emp || p.empresa === emp));
const ehFin = (emp) => !VER_COMO && (ctx.perfil.admin || podeEditar("contas", emp) || podeEditar("pagamentos", emp));

export async function telaProjetos(main) {
  const hoje = ymd(new Date()), cria = !VER_COMO && podeEditar("projetos");
  let P = [], I = [], CO = [], VO = [], EV = [], NOMES = new Map(), aberto = null;
  const cotAbertas = new Set();
  let f = { emp: "", ano: "", st: souDiretor() ? "em_analise" : "todos", busca: "" };

  main.innerHTML = `
<header class="band hero" style="padding-bottom:18px"><div class="wrap">
  <div class="top"><div><h1>Projetos</h1><div class="mute">Planejamento e orçamento · aprovação dos diretores · previsto × realizado no Volpe</div></div>
    <div class="filters">
      <label class="mute">Unidade<br><select id="pEmp"><option value="">Todas</option>${EMPS.map(([k, n]) => `<option value="${k}">${n}</option>`).join("")}</select></label>
      <label class="mute">Ano<br><select id="pAno"><option value="">Todos</option></select></label>
      <label class="mute">Buscar<br><input id="pBusca" placeholder="código, nome, área" style="width:170px"></label>
      ${cria ? '<label class="mute"><br><button type="button" class="pri" id="pNovo">+ Novo projeto</button></label>' : ""}
    </div></div>
  <div class="kpis kpis5" id="pKpis"></div>
  <div class="mute" id="pInfo" style="margin-top:10px">Carregando…</div>
</div></header>
<section class="band"><div class="wrap">
  <div class="chips" id="pChips"></div>
  <div class="card"><div class="scroll"><table id="pTab"></table></div>
    <div class="bar" style="justify-content:space-between"><span class="mute" id="pRod"></span><button type="button" data-exp id="pExp">Exportar Excel</button></div></div>
  <div class="card" style="margin-top:16px"><h3 style="margin:0 0 6px">Como funciona</h3>
    <ol class="mute" style="margin:0;padding-left:20px;line-height:1.7">
      <li>Quem organiza o projeto cadastra os <b>itens de custo</b> com as datas previstas de pagamento e clica em <b>Enviar para aprovação</b>.</li>
      <li>Um <b>diretor</b> aprova, reprova ou devolve para ajuste (com o motivo). Todos acompanham o histórico e podem comentar.</li>
      <li>Aprovado, o financeiro lança os pagamentos no Volpe com o <b>código do projeto na referência</b> (ex.: <code>FENOP27</code> ou <code>FENOP27 ESTANDE</code>).</li>
      <li>A página soma sozinha o que foi lançado e pago no Volpe com esse código. O que ainda falta lançar aparece no <b>Fluxo de caixa</b>.</li>
    </ol></div>
</div></section>
<div class="ov" id="pOv"><div class="pane" id="pPane" role="dialog" aria-modal="true" aria-labelledby="pPaneT"></div></div>`;

  /* ---------- carga ---------- */
  async function carregar() {
    const [p, i, v, e, n] = await Promise.all([
      sb.from("projetos").select("*").order("id", { ascending: false }),
      sb.from("projeto_itens").select("*").order("data_pagamento"),
      sb.rpc("projetos_volpe"),
      sb.from("projeto_eventos").select("*").order("em"),
      sb.rpc("nomes_usuarios"),
    ]);
    for (const r of [p, i, v, e]) if (r.error) throw r.error;
    CO = await sb.from("projeto_cotacoes").select("*").order("valor").then((r) => (r.error ? [] : r.data), () => []); // antes do SQL 51: sem cotações
    P = p.data; I = i.data; VO = v.data || []; EV = e.data; NOMES = new Map((n.data || []).map((u) => [u.id, u.nome]));
    const anos = [...new Set(P.map(anoDe).filter(Boolean))].sort().reverse();
    $("pAno").innerHTML = '<option value="">Todos</option>' + anos.map((a) => `<option ${a === f.ano ? "selected" : ""}>${a}</option>`).join("");
  }
  const anoDe = (p) => (p.inicio || itensDe(p.id)[0]?.data_pagamento || p.criado_em || "").slice(0, 4);
  const itensDe = (id) => I.filter((i) => i.projeto_id === id);
  const volpeDe = (id) => VO.filter((v) => v.projeto_id === id);
  const res = (p) => resumo(itensDe(p.id), volpeDe(p.id), hoje);
  const nome = (u) => NOMES.get(u) || "–";
  const tag = (s) => `<span class="tag ${ST[s][1]}" style="margin:0">${ST[s][0]}</span>`;
  const vivo = (p) => ["aprovado", "concluido"].includes(p.status);

  function filtrados(semStatus) {
    const b = f.busca.trim().toUpperCase();
    return P.filter((p) => (!f.emp || p.empresa === f.emp) && (!f.ano || anoDe(p) === f.ano)
      && (!b || [p.codigo, p.nome, p.area].some((x) => String(x || "").toUpperCase().includes(b)))
      && (semStatus || f.st === "todos" || (f.st === "abertos" ? ["rascunho", "ajustar"].includes(p.status) : f.st === "encerrados" ? ["reprovado", "concluido", "cancelado"].includes(p.status) : p.status === f.st)));
  }

  /* ---------- tela ---------- */
  function render() {
    const base = filtrados(true), L = filtrados(false);
    const ap = base.filter(vivo), an = base.filter((p) => p.status === "em_analise");
    const R = ap.map(res), soma = (k) => R.reduce((a, r) => a + r[k], 0);
    const card = (t, v, s, cls = "") => `<div class="card kpi"><div class="mute">${t}</div><div class="num ${cls}">${v}</div><div class="mute">${s}</div></div>`;
    $("pKpis").innerHTML = card("Projetos", base.length, `${ap.length} aprovado${ap.length === 1 ? "" : "s"} · ${an.length} em análise`)
      + card("Aguardando aprovação", brl(an.reduce((a, p) => a + res(p).previsto, 0)), `${an.length} projeto${an.length === 1 ? "" : "s"}`, an.length ? "warn" : "")
      + card("Orçado aprovado", brl(soma("previsto")), "aprovados e concluídos")
      + card("Lançado no Volpe", brl(soma("lancado")), `${brl(soma("pago"))} pagos · ${pct(soma("previsto") ? soma("lancado") / soma("previsto") : NaN)} do orçado`)
      + card("Falta lançar", brl(soma("falta")), "vai para o Fluxo de caixa");
    const cnt = (k) => (k === "todos" ? base.length : k === "abertos" ? base.filter((p) => ["rascunho", "ajustar"].includes(p.status)).length : k === "encerrados" ? base.filter((p) => ["reprovado", "concluido", "cancelado"].includes(p.status)).length : base.filter((p) => p.status === k).length);
    $("pChips").innerHTML = [["todos", "Todos"], ["em_analise", "Em análise"], ["aprovado", "Aprovados"], ["abertos", "Rascunho / ajustar"], ["encerrados", "Encerrados"]]
      .map(([k, n]) => `<button type="button" data-st="${k}" aria-pressed="${f.st === k}">${n}<span class="cnt">${cnt(k)}</span></button>`).join("");
    $("pTab").innerHTML = `<thead><tr><th class="l">Código</th><th class="l">Projeto</th><th class="l">Unidade</th><th>Período</th><th class="l">Responsável</th><th>Situação</th><th>Orçado</th><th>Lançado no Volpe</th><th>Uso</th><th>Falta lançar</th></tr></thead><tbody>` +
      (L.map((p) => {
        const r = res(p), w = Math.min(100, Math.round(r.uso * 100));
        return `<tr data-p="${p.id}" style="cursor:pointer"><td class="l"><button type="button" class="link" data-p="${p.id}"><b>${esc(p.codigo)}</b></button></td><td class="l wrapcell">${esc(p.nome)}${p.area ? `<div class="mute" style="font-size:12px">${esc(p.area)}</div>` : ""}</td><td class="l">${esc(short(p.empresa))}</td>
          <td>${p.inicio ? dmy(p.inicio) + (p.fim && p.fim !== p.inicio ? " a " + dmy(p.fim) : "") : "–"}</td><td class="l">${esc(nome(p.responsavel))}</td><td>${tag(p.status)}${itensDe(p.id).some((i) => +i.valor <= 0 || (CO.some((c) => c.item_id === i.id) && !CO.some((c) => c.item_id === i.id && c.escolhida))) ? ' <span class="tag warn" style="margin:0">cotando</span>' : ""}</td>
          <td>${fmt(r.previsto)}</td><td>${r.lancado ? fmt(r.lancado) : "–"}</td>
          <td style="min-width:90px"><div class="pbar" title="${pct(r.uso)} do orçado"><i style="width:${w}%;background:${r.uso > 1.0001 ? "var(--hot)" : "var(--ok)"}"></i></div><span class="mute" style="font-size:12px">${r.lancado ? pct(r.uso) : ""}</span></td>
          <td>${vivo(p) && r.falta > 0.005 ? fmt(r.falta) : "–"}</td></tr>`;
      }).join("") || `<tr><td class="mute l" colspan="10">${P.length ? "Nenhum projeto neste filtro." : cria ? "Nenhum projeto ainda. Clique em “+ Novo projeto”." : "Nenhum projeto ainda."}</td></tr>`) + "</tbody>";
    $("pRod").textContent = `${L.length} projeto${L.length === 1 ? "" : "s"} · orçado ${brl(L.reduce((a, p) => a + res(p).previsto, 0))}`;
    $("pInfo").innerHTML = `Realizado = títulos a pagar do Volpe com o código do projeto na <b>referência</b> (em aberto e pagos), atualizados a cada 30 min.`;
  }

  /* ---------- painel do projeto ---------- */
  function abrir(id) {
    const p = P.find((x) => x.id === id); if (!p) return;
    const rolagem = aberto === id ? $("pPane").scrollTop : 0;
    aberto = id;
    const it = itensDe(id), vo = volpeDe(id), r = res(p), ed = edita(p), dir = souDiretor(p.empresa);
    const dono = !VER_COMO && (ctx.perfil.admin || p.responsavel === ctx.user.id || p.criado_por === ctx.user.id || podeEditar("projetos", p.empresa));
    const ev = EV.filter((e) => e.projeto_id === id).slice().reverse();
    const bt = [];
    if (dono && ["rascunho", "ajustar"].includes(p.status)) bt.push(`<button type="button" class="pri" data-ac="enviar">Enviar para aprovação</button>`);
    if (dir && p.status === "em_analise") bt.push(`<button type="button" class="pri" data-ac="aprovar">✔ Aprovar</button><button type="button" data-ac="ajustar">Devolver para ajuste</button><button type="button" class="danger" data-ac="reprovar">Reprovar</button>`);
    if (p.status === "aprovado" && (dono || dir || ehFin(p.empresa))) bt.push(`<button type="button" data-ac="concluir">Concluir projeto</button>`);
    if (ed) bt.push(`<button type="button" id="jEditar">Editar dados</button>`);
    if ((dir && !["concluido", "cancelado"].includes(p.status)) || (dono && ["rascunho", "em_analise", "ajustar"].includes(p.status))) bt.push(`<button type="button" class="danger" data-ac="cancelar">Cancelar</button>`);
    if ((dir || (ctx.perfil.admin && !VER_COMO)) && ["aprovado", "reprovado", "concluido", "cancelado"].includes(p.status)) bt.push(`<button type="button" data-ac="reabrir">Reabrir para ajuste</button>`);
    if (!VER_COMO && p.status === "rascunho" && (p.criado_por === ctx.user.id || ctx.perfil.admin)) bt.push(`<button type="button" class="danger" id="jApagar">Apagar rascunho</button>`);
    $("pOv").classList.add("on");
    $("pPane").innerHTML = `
<div class="ahead"><h2 id="pPaneT">${esc(p.codigo)} · ${esc(p.nome)}</h2><button type="button" id="pFechar">Fechar</button></div>
<div class="bar" style="margin-top:0">${tag(p.status)}<span class="mute">${esc(short(p.empresa))}${p.area ? " · " + esc(p.area) : ""} · responsável ${esc(nome(p.responsavel))}${p.inicio ? ` · ${dmy(p.inicio)}${p.fim && p.fim !== p.inicio ? " a " + dmy(p.fim) : ""}` : ""}</span></div>
${p.status === "aprovado" ? `<p class="msg">Aprovado por <b>${esc(nome(p.aprovado_por))}</b> em ${when(p.aprovado_em)} · valor aprovado ${brl(p.valor_aprovado)}${Math.abs(r.previsto - +p.valor_aprovado) > 0.005 ? ` <span class="tag warn">itens mudaram: ${brl(r.previsto)}</span>` : ""}</p>` : ""}
${p.status === "aprovado" ? `<div class="card" style="background:var(--soft);margin:10px 0"><b>Para o financeiro:</b> lançar os pagamentos no Volpe com <code style="font-size:15px">${esc(p.codigo)}</code> na <b>referência</b> (pode completar, ex.: <code>${esc(p.codigo)} HOTEL</code>). <button type="button" class="link" id="jCopia">copiar código</button></div>` : ""}
${bt.length ? `<div class="bar">${bt.join("")}</div>` : ""}
<div class="msg" id="jMsg"></div>
${p.objetivo || p.retorno ? `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px;margin:14px 0">${p.objetivo ? `<div><div class="mute">Objetivo</div><div style="white-space:pre-wrap">${esc(p.objetivo)}</div></div>` : ""}${p.retorno ? `<div><div class="mute">Retorno esperado</div><div style="white-space:pre-wrap">${esc(p.retorno)}</div></div>` : ""}</div>` : ""}
<div class="kpis kpisP" style="margin:14px 0">
  <div class="card kpi"><div class="mute">Orçado</div><div class="num">${brl(r.previsto)}</div><div class="mute">${it.length} ite${it.length === 1 ? "m" : "ns"}</div></div>
  <div class="card kpi"><div class="mute">Pago (Volpe)</div><div class="num">${brl(r.pago)}</div><div class="mute">${vo.filter((v) => v.situacao === "pago").length} títulos</div></div>
  <div class="card kpi"><div class="mute">Lançado a pagar</div><div class="num">${brl(r.aberto)}</div><div class="mute">em aberto no Volpe</div></div>
  <div class="card kpi"><div class="mute">${r.saldo >= -0.005 ? "Saldo do orçamento" : "Acima do orçado"}</div><div class="num ${r.saldo < -0.005 ? "neg" : ""}">${brl(Math.abs(r.saldo))}</div><div class="mute">${pct(r.uso)} usado</div></div>
</div>
${grafico(it, vo)}
<h3 style="margin-top:16px">Itens de custo (previsto)</h3>${ed ? '<p class="mute" style="margin:0 0 6px">Vai pedir orçamento a mais de uma empresa? Cadastre o item sem valor e abra <b>Cotações</b> embaixo dele para comparar e escolher.</p>' : ""}
<div class="scroll"><table class="nosort"><thead><tr><th class="l">Item</th><th class="l">Categoria</th><th class="l">Fornecedor</th><th>1º pagamento</th><th>Parcelas</th><th>Valor</th>${ed ? "<th></th>" : ""}</tr></thead><tbody>${it.map((i) => `<tr><td class="l wrapcell">${esc(i.descricao)}${i.obs ? `<div class="mute" style="font-size:12px">${esc(i.obs)}</div>` : ""}</td><td class="l">${esc(i.categoria)}</td><td class="l">${esc(i.fornecedor || "–")}</td><td>${dmy(i.data_pagamento)}</td><td>${i.parcelas > 1 ? i.parcelas + "x" : "à vista"}</td><td>${+i.valor > 0 ? fmt(i.valor) : '<span class="tag warn" style="margin:0">a cotar</span>'}</td>${ed ? `<td style="white-space:nowrap"><button type="button" data-ied="${i.id}" title="Editar">✏️</button><button type="button" data-idel="${i.id}" title="Excluir">🗑</button></td>` : ""}</tr>${cotBloco(i, p, ed, dir)}`).join("") || `<tr><td class="mute l" colspan="7">Nenhum item.${ed ? " Cadastre abaixo." : ""}</td></tr>`}</tbody>
<tfoot><tr><th class="l" colspan="5">Total</th><th>${fmt(r.previsto)}</th>${ed ? "<th></th>" : ""}</tr></tfoot></table></div>
${ed ? formItem() : ""}
${vivo(p) && r.parcelasFalta.length ? `<h3 style="margin-top:16px">Falta lançar no Volpe <span class="mute" style="font-weight:400">(entra no Fluxo de caixa)</span></h3>
<div class="scroll"><table class="nosort"><thead><tr><th>Data</th><th class="l">Parcela</th><th>Valor</th></tr></thead><tbody>${r.parcelasFalta.map((x) => `<tr><td>${dmy(x.data)}${x.atrasada ? ' <span class="tag warn">data passou</span>' : ""}</td><td class="l">${esc(x.descricao)}</td><td>${fmt(x.valor)}</td></tr>`).join("")}</tbody></table></div>` : ""}
<h3 style="margin-top:16px">Realizado no Volpe (referência com ${esc(p.codigo)})</h3>
<div class="scroll"><table class="nosort"><thead><tr><th class="l">Fornecedor</th><th class="l">Referência</th><th>Unidade</th><th>Vencimento</th><th>Situação</th><th>Valor</th></tr></thead><tbody>${vo.slice().sort((a, b) => (a.vencimento || "").localeCompare(b.vencimento || "")).map((v) => `<tr><td class="l wrapcell">${esc(v.fornecedor || "")}</td><td class="l wrapcell">${esc(v.referencia || "")}</td><td>${esc(short(v.empresa))}</td><td>${dmy(v.vencimento)}</td><td>${v.situacao === "pago" ? `<span class="tag ok">pago ${dmy(v.pagamento)}</span>` : v.vencimento < hoje ? '<span class="tag hot">vencido</span>' : "a pagar"}</td><td>${fmt(v.valor)}</td></tr>`).join("") || `<tr><td class="mute l" colspan="6">Nada lançado no Volpe com esse código ainda.</td></tr>`}</tbody></table></div>
<h3 style="margin-top:16px">Histórico e comentários</h3>
${VER_COMO ? "" : `<form id="jCom" class="bar" style="gap:8px;align-items:end"><label class="mute" style="flex:1;min-width:220px">Comentário<br><input id="jTxt" maxlength="1000" style="width:100%" placeholder="Ex.: pode lançar o estande; hotel só em março"></label><button class="pri">Comentar</button></form>`}
<div style="margin-top:8px">${ev.map((e) => `<div style="padding:8px 0;border-bottom:1px solid var(--line)"><b>${esc(nome(e.por))}</b> <span class="mute">${ACAO[e.acao] || e.acao} · ${when(e.em)}</span>${e.texto ? `<div style="white-space:pre-wrap">${esc(e.texto)}</div>` : ""}</div>`).join("") || '<p class="mute">Sem histórico.</p>'}</div>
<div class="bar"><button type="button" data-exp id="jExp">Exportar este projeto (Excel)</button></div>`;
    ligarPainel(p);
    $("pPane").scrollTop = rolagem;
  }
  const edita = (p) => !VER_COMO && ["rascunho", "ajustar"].includes(p.status) && (ctx.perfil.admin || p.responsavel === ctx.user.id || p.criado_por === ctx.user.id || podeEditar("projetos", p.empresa));

  function formItem(i) {
    return `<form id="jItem" class="card" style="margin-top:10px;background:var(--soft)">
  <b>${i ? "Editar item" : "Novo item de custo"}</b>
  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin-top:8px">
    <label class="mute" style="grid-column:span 2">Descrição<br><input id="iDesc" required maxlength="300" value="${esc(i?.descricao || "")}" placeholder="Ex.: Estande 30 m²"></label>
    <label class="mute">Categoria<br><select id="iCat">${CATS.map((c) => `<option ${c === (i?.categoria || "") ? "selected" : ""}>${c}</option>`).join("")}</select></label>
    <label class="mute">Fornecedor<br><input id="iForn" maxlength="200" value="${esc(i?.fornecedor || "")}"></label>
    <label class="mute">Valor total (R$)<br><input id="iVal" inputmode="decimal" value="${i && +i.valor > 0 ? fmt(i.valor) : ""}" placeholder="em branco = vou cotar"></label>
    <label class="mute">1º pagamento<br><input type="date" id="iData" required value="${i?.data_pagamento || ""}"></label>
    <label class="mute">Parcelas mensais<br><input type="number" id="iParc" min="1" max="60" value="${i?.parcelas || 1}"></label>
    <label class="mute" style="grid-column:span 2">Observação<br><input id="iObs" maxlength="300" value="${esc(i?.obs || "")}"></label>
  </div>
  <div class="bar"><button class="pri">${i ? "Salvar item" : "Adicionar item"}</button>${i ? '<button type="button" id="iCanc">Cancelar</button>' : ""}<span class="msg" id="iMsg"></span></div>
  <input type="hidden" id="iId" value="${i?.id || ""}"></form>`;
  }

  // cotações de um item: comparativo + escolher + nova cotação
  function cotBloco(i, p, ed, dir) {
    const cs = CO.filter((c) => c.item_id === i.id), esc1 = cs.find((c) => c.escolhida), escolhe = ed || (dir && p.status === "em_analise");
    if (!cs.length && !ed) return "";
    const menor = cs.length ? Math.min(...cs.map((c) => +c.valor)) : 0, ncol = ed ? 7 : 6;
    const abre = cotAbertas.has(i.id) || (cs.length > 0 && !esc1);
    const linhas = cs.map((c) => {
      const dif = +c.valor - menor;
      return `<tr${c.escolhida ? ' class="cotesc"' : ""}><td class="l"><b>${esc(c.fornecedor)}</b>${c.escolhida ? ' <span class="tag ok">✔ escolhida</span>' : ""}${+c.valor === menor && cs.length > 1 ? ' <span class="tag ok">menor preço</span>' : ""}${c.obs ? `<div class="mute" style="font-size:12px">${esc(c.obs)}</div>` : ""}</td>
        <td><b>${fmt(c.valor)}</b>${dif > 0.005 ? `<div class="mute" style="font-size:12px">+${fmt(dif)} (${Math.round((dif / menor) * 100)}%)</div>` : ""}</td>
        <td class="l wrapcell">${[c.parcelas ? (c.parcelas > 1 ? c.parcelas + "x" : "à vista") : "", c.condicao].filter(Boolean).map(esc).join(" · ") || "–"}</td>
        <td class="l wrapcell">${esc(c.entrega || "–")}${c.validade ? `<div class="mute" style="font-size:12px">vale até ${dmy(c.validade)}${c.validade < hoje ? ' <span class="tag hot">vencida</span>' : ""}</div>` : ""}</td>
        <td>${c.arquivo ? `<button type="button" class="link" data-cver="${esc(c.arquivo)}">📎 ver</button>` : "–"}</td>
        <td style="white-space:nowrap">${escolhe && !c.escolhida ? `<button type="button" class="pri" data-cesc="${c.id}">Escolher</button>` : ""}${ed ? `<button type="button" data-cdel="${c.id}" title="Excluir cotação">🗑</button>` : ""}</td></tr>`;
    }).join("");
    const form = ed ? `<form class="cotForm" data-item="${i.id}">
        <label class="mute" style="grid-column:span 2">Fornecedor<br><input name="fornecedor" required maxlength="200" placeholder="Ex.: Porto Seguro"></label>
        <label class="mute">Valor total (R$)<br><input name="valor" inputmode="decimal" required></label>
        <label class="mute">Parcelas<br><input name="parcelas" type="number" min="1" max="60" placeholder="1"></label>
        <label class="mute" style="grid-column:span 2">Condição<br><input name="condicao" maxlength="200" placeholder="Ex.: 4x sem juros · franquia R$ 2.000"></label>
        <label class="mute">Entrega / vigência<br><input name="entrega" maxlength="120" placeholder="Ex.: 12 meses"></label>
        <label class="mute">Validade da proposta<br><input name="validade" type="date"></label>
        <label class="mute" style="grid-column:span 2">Orçamento (PDF ou foto)<br><input name="arquivo" type="file" accept=".pdf,.jpg,.jpeg,.png"></label>
        <label class="mute" style="grid-column:span 2">Observação<br><input name="obs" maxlength="300"></label>
        <div><button class="pri">Adicionar cotação</button></div><span class="msg" data-cmsg></span></form>` : "";
    return `<tr class="cotrow"><td colspan="${ncol}" class="l"><details data-cot="${i.id}" ${abre ? "open" : ""}><summary>Cotações (${cs.length})${esc1 ? ` · escolhida: <b>${esc(esc1.fornecedor)}</b>` : cs.length ? ' · <span class="tag warn" style="margin:0">falta escolher</span>' : ""}</summary>
      ${cs.length ? `<div class="scroll"><table class="nosort cot"><thead><tr><th class="l">Fornecedor</th><th>Valor</th><th class="l">Condição</th><th class="l">Entrega / vigência</th><th>Orçamento</th><th></th></tr></thead><tbody>${linhas}</tbody></table></div>` : '<p class="mute" style="margin:6px 0">Nenhuma cotação ainda.</p>'}
      ${form}</details></td></tr>`;
  }

  // previsto (cronograma dos itens) × realizado (Volpe, pelo vencimento) por mês
  function grafico(it, vo) {
    const M = {};
    for (const c of cronograma(it)) (M[c.data.slice(0, 7)] = M[c.data.slice(0, 7)] || { p: 0, r: 0 }).p += c.valor;
    for (const v of vo) { const k = (v.situacao === "pago" ? v.pagamento || v.vencimento : v.vencimento || "").slice(0, 7); if (k) (M[k] = M[k] || { p: 0, r: 0 }).r += +v.valor; }
    const ks = Object.keys(M).sort(); if (!ks.length) return "";
    const W = 640, H = 190, pl = 8, pb = 26, bw = Math.min(26, (W - pl * 2) / ks.length / 2.6), max = Math.max(...ks.map((k) => Math.max(M[k].p, M[k].r)), 1);
    const y = (v) => H - pb - (v / max) * (H - pb - 18);
    let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" style="max-width:${W}px" role="img" aria-label="Previsto e realizado por mês">`;
    ks.forEach((k, i) => {
      const cx = pl + ((i + 0.5) * (W - pl * 2)) / ks.length;
      s += `<rect x="${cx - bw - 1}" y="${y(M[k].p)}" width="${bw}" height="${H - pb - y(M[k].p)}" fill="#b9c2d9" rx="2"><title>${nomeMes(k)} previsto ${brl(M[k].p)}</title></rect>`;
      s += `<rect x="${cx + 1}" y="${y(M[k].r)}" width="${bw}" height="${H - pb - y(M[k].r)}" fill="var(--navy)" rx="2"><title>${nomeMes(k)} realizado ${brl(M[k].r)}</title></rect>`;
      s += `<text x="${cx}" y="${H - 8}" text-anchor="middle" font-size="11" fill="#5b5f6b">${nomeMes(k)}</text>`;
    });
    return `<div class="card"><div class="ahead" style="margin:0"><b>Previsto × realizado por mês</b><div class="leg" style="margin:0"><span><i style="background:#b9c2d9"></i>Previsto</span><span><i style="background:var(--navy)"></i>Lançado/pago no Volpe</span></div></div>${s}</svg></div>`;
  }

  function ligarPainel(p) {
    const msg = (t, err = true) => { $("jMsg").className = "msg" + (err ? " err" : ""); $("jMsg").textContent = t; };
    $("pFechar").onclick = fechar;
    if ($("jCopia")) $("jCopia").onclick = () => navigator.clipboard.writeText(p.codigo).then(() => msg("Código copiado.", false));
    if ($("jEditar")) $("jEditar").onclick = () => formProjeto(p);
    if ($("jApagar")) $("jApagar").onclick = async () => {
      if (!confirm(`Apagar o rascunho ${p.codigo}? Os itens também serão apagados.`)) return;
      const { error } = await sb.from("projetos").delete().eq("id", p.id);
      if (error) return msg(error.message);
      fechar(); await recarregar();
    };
    for (const b of $("pPane").querySelectorAll("[data-ac]")) b.onclick = async () => {
      const a = b.dataset.ac;
      let t = null;
      if (["reprovar", "ajustar", "cancelar", "reabrir"].includes(a)) {
        t = prompt({ reprovar: "Motivo da reprovação:", ajustar: "O que precisa ajustar?", cancelar: "Motivo do cancelamento (opcional):", reabrir: "Por que reabrir? (opcional)" }[a]);
        if (t === null) return;
        if (["reprovar", "ajustar"].includes(a) && !t.trim()) return msg("Escreva o motivo.");
      } else if (a === "aprovar") {
        t = prompt(`Aprovar ${p.codigo} com ${brl(res(p).previsto)}?\nComentário para o financeiro (opcional, ex.: "pode lançar o estande"):`, "");
        if (t === null) return;
      } else if (a === "enviar" && !confirm(`Enviar ${p.codigo} (${brl(res(p).previsto)}) para os diretores aprovarem?`)) return;
      else if (a === "concluir" && !confirm(`Concluir ${p.codigo}? O que ainda faltar lançar sai do Fluxo de caixa.`)) return;
      b.disabled = true;
      const { error } = await sb.rpc("projeto_acao", { p_id: p.id, p_acao: a, p_texto: t || null });
      b.disabled = false;
      if (error) return msg(error.message);
      await recarregar(); abrir(p.id);
    };
    if ($("jCom")) $("jCom").onsubmit = async (e) => {
      e.preventDefault(); const t = $("jTxt").value.trim(); if (!t) return;
      const { error } = await sb.rpc("projeto_acao", { p_id: p.id, p_acao: "comentario", p_texto: t });
      if (error) return msg(error.message);
      await recarregar(); abrir(p.id);
    };
    for (const b of $("pPane").querySelectorAll("[data-ied]")) b.onclick = () => {
      const i = I.find((x) => x.id === +b.dataset.ied); $("jItem").outerHTML = formItem(i); ligarItem(p); $("iDesc").focus();
    };
    for (const b of $("pPane").querySelectorAll("[data-idel]")) b.onclick = async () => {
      const i = I.find((x) => x.id === +b.dataset.idel); if (!confirm(`Excluir o item "${i.descricao}"?`)) return;
      const { error } = await sb.from("projeto_itens").delete().eq("id", i.id);
      if (error) return msg(error.message);
      await recarregar(); abrir(p.id);
    };
    for (const d of $("pPane").querySelectorAll("details[data-cot]")) d.addEventListener("toggle", () => { const k = +d.dataset.cot; if (d.open) cotAbertas.add(k); else cotAbertas.delete(k); });
    for (const b of $("pPane").querySelectorAll("[data-cesc]")) b.onclick = async () => {
      const c = CO.find((x) => x.id === +b.dataset.cesc), it = I.find((x) => x.id === c.item_id);
      if (!confirm(`Escolher ${c.fornecedor} (${brl(c.valor)}) para "${it.descricao}"?\nO valor do item passa a ser esse.`)) return;
      b.disabled = true; const { error } = await sb.rpc("projeto_cotacao_escolher", { p_id: c.id });
      if (error) { b.disabled = false; return msg(error.message); }
      cotAbertas.add(c.item_id); await recarregar(); abrir(p.id);
    };
    for (const b of $("pPane").querySelectorAll("[data-cdel]")) b.onclick = async () => {
      const c = CO.find((x) => x.id === +b.dataset.cdel); if (!confirm(`Excluir a cotação de ${c.fornecedor}?`)) return;
      const { error } = await sb.from("projeto_cotacoes").delete().eq("id", c.id);
      if (error) return msg(error.message);
      cotAbertas.add(c.item_id); await recarregar(); abrir(p.id);
    };
    for (const b of $("pPane").querySelectorAll("[data-cver]")) b.onclick = async () => {
      const { data, error } = await sb.storage.from("projetos-cotacoes").createSignedUrl(b.dataset.cver, 300);
      if (error) return msg(error.message);
      window.open(data.signedUrl, "_blank", "noopener");
    };
    for (const f of $("pPane").querySelectorAll(".cotForm")) f.onsubmit = async (e) => {
      e.preventDefault();
      const g = (n) => f.elements[n], cm = f.querySelector("[data-cmsg]"), item = +f.dataset.item; cm.className = "msg err";
      const row = { item_id: item, projeto_id: p.id, fornecedor: g("fornecedor").value.trim(), valor: parse(g("valor").value), parcelas: +g("parcelas").value || null,
        condicao: g("condicao").value.trim() || null, entrega: g("entrega").value.trim() || null, validade: g("validade").value || null, obs: g("obs").value.trim() || null };
      if (row.fornecedor.length < 2) return (cm.textContent = "Informe o fornecedor.");
      if (!(row.valor > 0)) return (cm.textContent = "Informe o valor.");
      const arq = g("arquivo").files[0], bt = f.querySelector("button");
      bt.disabled = true;
      try {
        if (arq) {
          if (!/\.(pdf|jpe?g|png)$/i.test(arq.name)) throw new Error("Envie PDF, JPG ou PNG.");
          if (arq.size > 15 * 1024 * 1024) throw new Error("Arquivo maior que 15 MB.");
          const cam = `${p.id}/${Date.now()}-${arq.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w.-]+/g, "_").slice(-70)}`;
          const up = await sb.storage.from("projetos-cotacoes").upload(cam, arq, { contentType: arq.type || (/\.pdf$/i.test(arq.name) ? "application/pdf" : "image/jpeg") });
          if (up.error) throw new Error(up.error.message);
          row.arquivo = cam; row.arquivo_nome = arq.name;
        }
        const { error } = await sb.from("projeto_cotacoes").insert(row); if (error) throw new Error(error.message);
      } catch (err) { bt.disabled = false; return (cm.textContent = /projeto_cotacoes|bucket/i.test(err.message) ? "Falta rodar o SQL 51 (cotações) no Supabase." : err.message); }
      cotAbertas.add(item); await recarregar(); abrir(p.id);
    };
    if ($("jItem")) ligarItem(p);
    $("jExp").onclick = () => exportarProjeto(p);
  }
  function ligarItem(p) {
    if ($("iCanc")) $("iCanc").onclick = () => abrir(p.id);
    $("jItem").onsubmit = async (e) => {
      e.preventDefault();
      const row = { projeto_id: p.id, descricao: $("iDesc").value.trim(), categoria: $("iCat").value, fornecedor: $("iForn").value.trim() || null, valor: parse($("iVal").value), data_pagamento: $("iData").value, parcelas: Math.max(1, Math.min(60, +$("iParc").value || 1)), obs: $("iObs").value.trim() || null };
      const m = $("iMsg"); m.className = "msg err";
      if (row.descricao.length < 2) return (m.textContent = "Descreva o item.");
      if (!(row.valor >= 0)) return (m.textContent = "Valor inválido.");
      if (!row.data_pagamento) return (m.textContent = "Informe a data do pagamento.");
      const id = +$("iId").value;
      const { error } = id ? await sb.from("projeto_itens").update(row).eq("id", id) : await sb.from("projeto_itens").insert(row);
      if (error) return (m.textContent = error.message);
      await recarregar(); abrir(p.id);
    };
  }

  /* ---------- cadastro do projeto ---------- */
  function formProjeto(p) {
    const empsOk = EMPS.filter(([k]) => ctx.perfil.admin || podeEditar("projetos", k));
    const m = document.createElement("div"); m.className = "modal";
    const usuarios = [...NOMES].sort((a, b) => a[1].localeCompare(b[1]));
    const codFixo = p && p.status !== "rascunho";
    m.innerHTML = `<div class="card osmodal" role="dialog" aria-modal="true" aria-labelledby="fT">
  <h2 id="fT">${p ? "Editar projeto" : "Novo projeto"}</h2>
  <form id="fP"><div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
    <label class="mute" style="grid-column:span 2">Nome do projeto<br><input id="fNome" required maxlength="200" value="${esc(p?.nome || "")}" placeholder="Ex.: Fenóptica 2027"></label>
    <label class="mute">Código (vai na referência do Volpe)<br><input id="fCod" required maxlength="15" value="${esc(p?.codigo || "")}" ${codFixo ? "readonly" : ""} style="text-transform:uppercase" placeholder="FENOP27"></label>
    <label class="mute">Área<br><input id="fArea" maxlength="60" list="fAreas" value="${esc(p?.area || "")}" placeholder="Marketing"><datalist id="fAreas">${[...new Set(["Marketing", "Comercial", "Laboratório", "Financeiro", "Diretoria", "TI", ...P.map((x) => x.area).filter(Boolean)])].map((a) => `<option value="${esc(a)}">`).join("")}</datalist></label>
    <label class="mute">Unidade que paga<br><select id="fEmp">${(p ? EMPS : empsOk).map(([k, n]) => `<option value="${k}" ${k === p?.empresa ? "selected" : ""}>${n}</option>`).join("")}</select></label>
    <label class="mute">Responsável<br><select id="fResp" ${ctx.perfil.admin ? "" : "disabled"}>${usuarios.map(([id, n]) => `<option value="${id}" ${id === (p?.responsavel || ctx.user.id) ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></label>
    <label class="mute">Início<br><input type="date" id="fIni" value="${p?.inicio || ""}"></label>
    <label class="mute">Fim<br><input type="date" id="fFim" value="${p?.fim || ""}"></label>
    <label class="mute" style="grid-column:span 2">Objetivo<br><textarea id="fObj" rows="3" maxlength="2000" placeholder="O que é e por que fazer">${esc(p?.objetivo || "")}</textarea></label>
    <label class="mute" style="grid-column:span 2">Retorno esperado<br><textarea id="fRet" rows="2" maxlength="2000" placeholder="Ex.: 40 clientes novos, R$ 300 mil em pedidos na feira">${esc(p?.retorno || "")}</textarea></label>
  </div>
  ${p ? "" : '<p class="mute" style="margin:0">Depois de criar, você monta o <b>orçamento</b>: os itens de custo (e as cotações de cada um) aparecem na tela do projeto.</p>'}<div class="bar"><button class="pri">${p ? "Salvar" : "Criar e montar o orçamento"}</button><button type="button" id="fCanc">Cancelar</button><span class="msg" id="fMsg"></span></div></form></div>`;
    document.body.appendChild(m);
    const fechaM = () => m.remove();
    $("fCanc").onclick = fechaM; m.addEventListener("click", (e) => { if (e.target === m) fechaM(); });
    let codMexido = !!p;
    $("fCod").oninput = () => { codMexido = true; };
    const sug = () => { if (!codMexido) $("fCod").value = sugerirCodigo($("fNome").value, $("fIni").value); };
    $("fNome").oninput = sug; $("fIni").onchange = sug;
    $("fNome").focus();
    $("fP").onsubmit = async (e) => {
      e.preventDefault();
      const fm = $("fMsg"); fm.className = "msg err";
      const row = { nome: $("fNome").value.trim(), codigo: $("fCod").value.trim().toUpperCase().replace(/\s+/g, ""), area: $("fArea").value.trim() || null, empresa: $("fEmp").value,
        responsavel: $("fResp").value, inicio: $("fIni").value || null, fim: $("fFim").value || null, objetivo: $("fObj").value.trim() || null, retorno: $("fRet").value.trim() || null };
      if (!codigoValido(row.codigo)) return (fm.textContent = "Código: de 3 a 15 letras ou números, sem espaço (ex.: FENOP27).");
      if (row.inicio && row.fim && row.fim < row.inicio) return (fm.textContent = "O fim é antes do início.");
      if (P.some((x) => x.codigo === row.codigo && x.id !== p?.id)) return (fm.textContent = `Já existe um projeto com o código ${row.codigo}.`);
      if (codFixo) delete row.codigo;
      const { data, error } = p ? await sb.from("projetos").update(row).eq("id", p.id).select("id").single() : await sb.from("projetos").insert(row).select("id").single();
      if (error) return (fm.textContent = /duplicate|unique/i.test(error.message) ? "Esse código já existe." : error.message);
      fechaM(); await recarregar(); abrir(data.id);
    };
  }

  /* ---------- Excel ---------- */
  function exportar() {
    const lin = filtrados(false).map((p) => { const r = res(p); return { Código: p.codigo, Projeto: p.nome, Área: p.area || "", Unidade: short(p.empresa), Início: p.inicio || "", Fim: p.fim || "", Responsável: nome(p.responsavel), Situação: ST[p.status][0], Orçado: r.previsto, "Pago no Volpe": r.pago, "Em aberto no Volpe": r.aberto, "Falta lançar": vivo(p) ? r.falta : 0, "Aprovado por": p.aprovado_por ? nome(p.aprovado_por) : "", "Aprovado em": p.aprovado_em ? when(p.aprovado_em) : "" }; });
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(lin.length ? lin : [{ Aviso: "Sem projetos" }]), "Projetos"); XLSX.writeFile(wb, `Projetos ${hoje}.xlsx`);
  }
  function exportarProjeto(p) {
    const wb = XLSX.utils.book_new(), aba = (L, n, vazio) => XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(L.length ? L : [{ Aviso: vazio }]), n);
    aba(itensDe(p.id).map((i) => ({ Item: i.descricao, Categoria: i.categoria, Fornecedor: i.fornecedor || "", "1º pagamento": i.data_pagamento, Parcelas: i.parcelas, Valor: +i.valor, Obs: i.obs || "" })), "Previsto", "Sem itens");
    aba(cronograma(itensDe(p.id)).map((c) => ({ Data: c.data, Parcela: c.descricao, Valor: c.valor })), "Cronograma", "Sem itens");
    aba(volpeDe(p.id).map((v) => ({ Situação: v.situacao, Fornecedor: v.fornecedor, Referência: v.referencia, Unidade: short(v.empresa), Vencimento: v.vencimento, Pagamento: v.pagamento || "", Valor: +v.valor })), "Realizado Volpe", "Nada lançado no Volpe");
    XLSX.writeFile(wb, `Projeto ${p.codigo} ${hoje}.xlsx`);
  }

  /* ---------- eventos ---------- */
  const fechar = () => { $("pOv").classList.remove("on"); aberto = null; };
  async function recarregar() { await carregar(); render(); }
  $("pEmp").onchange = (e) => { f.emp = e.target.value; render(); };
  $("pAno").onchange = (e) => { f.ano = e.target.value; render(); };
  $("pBusca").oninput = (e) => { f.busca = e.target.value; render(); };
  if ($("pNovo")) $("pNovo").onclick = () => formProjeto(null);
  $("pExp").onclick = exportar;
  main.addEventListener("click", (e) => {
    const c = e.target.closest("[data-st]"); if (c) { f.st = c.dataset.st; render(); return; }
    const r = e.target.closest("#pTab [data-p]"); if (r) abrir(+r.dataset.p);
  });
  $("pOv").addEventListener("click", (e) => { if (e.target.id === "pOv") fechar(); });
  document.addEventListener("keydown", function k(e) { if (!main.isConnected) return document.removeEventListener("keydown", k); if (e.key === "Escape" && !document.querySelector(".modal")) fechar(); });

  try {
    await carregar();
    if (souDiretor() && !P.some((p) => p.status === "em_analise")) f.st = "todos";
    render();
    const q = new URLSearchParams(location.hash.split("?")[1] || ""); if (q.get("p")) abrir(+q.get("p"));
  } catch (e) {
    $("pInfo").innerHTML = /projeto/i.test(e.message || "") && /exist|schema|find/i.test(e.message || "") ? '<span class="neg">Falta rodar o SQL 49 (projetos) no Supabase.</span>' : `<span class="neg">Erro ao carregar: ${esc(e.message)}</span>`;
  }
}
