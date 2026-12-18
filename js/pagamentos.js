import { sb, ctx, VER_COMO, podeEditar, empresasVisiveis } from "./app.js?v=20261218120220";
import { BCO, CARD, PESSOAL, IMP } from "./config.js?v=20261218120220";
import { $, esc, fmt, brl, mil, parse, ymd, dmy, when, empName, short, ehIntercompany, parcela, porTitulo } from "./util.js?v=20261218120220";
import { botaoCmt } from "./comentarios.js?v=20261218120220";

const DIAS = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
const BANCOS_DIG = ["Itaú", "Bradesco", "Inter", "BNB"]; // digitados; Caixa interno vem do Volpe

/* lote: seg (seg+ter), qua (qua+qui), sex (sex a dom) */
function calcLote(dstr) {
  const d = new Date(dstr + "T12:00:00"), w = d.getDay();
  const back = w === 1 ? 0 : w === 2 ? 1 : w === 3 ? 0 : w === 4 ? 1 : w === 5 ? 0 : w === 6 ? 1 : 2;
  const len = w === 5 || w === 6 || w === 0 ? 2 : 1;
  const s = new Date(d); s.setDate(d.getDate() - back); const e = new Date(s); e.setDate(s.getDate() + len);
  const m1 = new Date(s.getFullYear(), s.getMonth() + 1, 1), m2 = new Date(s.getFullYear(), s.getMonth() + 2, 1);
  const nomes = len === 2 ? "sexta a domingo" : w === 1 || w === 2 ? "segunda e terça" : "quarta e quinta";
  return { ini: ymd(s), fim: ymd(e), key: ymd(s), m1: ymd(m1), m2: ymd(m2), label: `Lote de ${DIAS[s.getDay()]}, ${ymd(s).slice(8, 10)}/${ymd(s).slice(5, 7)} (${nomes})` };
}

const DIAC = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
function listaLotes() {
  const hoje = new Date(); hoje.setHours(12, 0, 0, 0);
  const atual = calcLote(ymd(hoje)), out = [], d = new Date(atual.ini + "T12:00:00");
  d.setDate(d.getDate() - 7);
  while (out.length < 12) {
    const w = d.getDay();
    if (w === 1 || w === 3 || w === 5) {
      const l = calcLote(ymd(d)), f = new Date(l.fim + "T12:00:00");
      const ini = l.ini.slice(5, 7) === l.fim.slice(5, 7) ? l.ini.slice(8, 10) : dmy(l.ini).slice(0, 5);
      const vence = `${ini} ${w === 5 ? "a" : "e"} ${dmy(l.fim).slice(0, 5)}`;
      out.push({ ...l, txt: `${DIAC[w]} ${dmy(l.ini).slice(0, 5)} · vence ${vence}`, atual: l.key === atual.key });
    }
    d.setDate(d.getDate() + 1);
  }
  return { out, atual };
}

export async function telaPagamentos(main) {
  const EMPV = empresasVisiveis("pagamentos");
  const LOTES = listaLotes();
  let fEmp = "ALL", cPer = "m0", cEmp = "ALL", lote = LOTES.atual, MARC = new Set(), FORA = new Set(), abertoCov = new Set();
  let ALTER = null, ULT = null, editando = false;
  let RR = [], TREC = [], S = {}, SMETA = {}, CX = {}, LIM = {}, LMETA = {}, TRANS = [], APROV = {}, SYNC = null, NOMES = {}, sugList = [];
  const edit = (e) => podeEditar("pagamentos", e);
  const editAlgum = EMPV.some(([k]) => edit(k));

  main.innerHTML = `
<header class="band hero" style="padding-bottom:16px"><div class="wrap">
  <div class="top"><div><h1>Pagamentos do dia</h1><div class="mute" id="loteTxt"></div></div>
    <div class="filters">
      <label class="mute">Lote de pagamento<br><select id="fLote" class="loteSel">${LOTES.out.map((l) => `<option value="${l.key}" ${l.atual ? "selected" : ""}>${l.txt}${l.atual ? " (atual)" : ""}</option>`).join("")}</select></label>
      <label class="mute">Empresa<br><select id="fEmp"><option value="ALL">Todas</option>${EMPV.map((e) => `<option value="${e[0]}">${e[1]}</option>`).join("")}</select></label>
      <label class="mute"><br><button id="bAtual" title="Buscar de novo os dados">Atualizar</button></label>
      <label class="mute"><br><button id="bRel" class="pri" title="Relatório limpo do lote, para o diretor ver e aprovar">Lista para aprovação (PDF)</button></label>
    </div></div>
  <div class="kpis">
    <div class="card kpi"><div class="mute">Funcionários</div><div class="num" id="kFun">–</div></div>
    <div class="card kpi"><div class="mute">Demais pagamentos</div><div class="num" id="kDem">–</div><div class="mute" id="kImp"></div></div>
    <div class="card kpi"><div class="mute">Cartões do mês</div><div class="num" id="kCart">–</div></div>
    <div class="card kpi"><div class="mute" id="kResT">Sobra após o lote</div><div class="num" id="kFalta">–</div><div class="mute" id="kResS"></div></div>
  </div>
  <div class="mute" id="baseTxt" style="margin-top:10px">Carregando dados…</div>
</div></header>
<div class="alert" id="alerta" style="display:none"></div>

<section class="band"><div class="wrap card">
  <h2>Saldos bancários</h2>
  <div class="mute" id="saldoInfo"></div>
  <div class="scroll" style="margin-top:10px"><table id="tSaldo" class="saldos nosort"></table></div><div class="mute" id="contasTxt" style="margin-top:6px"></div>
  <div class="bar" id="saldoBar"></div>
</div></section>

<section class="band" style="padding-top:0"><div class="wrap card">
  <h2>Dá para pagar o lote?</h2>
  <div class="mute">Para cada empresa: o que tem em conta menos o que vence no lote. Os cartões do mês entram numa linha geral (a compra pode ser de uma empresa e o cartão de outra) e saem do total do grupo. Clique numa empresa ou nos cartões para escolher o que pagar.</div>
  <div class="scroll" style="margin-top:10px"><table id="tCov" class="nosort"></table></div>
</div></section>

<section class="band" style="padding-top:0" id="bolSec" hidden><div class="wrap card">
  <div class="ahead"><h2>Boletos do e-mail</h2><span class="mute" id="bolInfo"></span></div>
  <div id="bolLista"></div>
</div></section>

<section class="band" style="padding-top:0"><div class="wrap card">
  <h2>Transferências entre contas</h2>
  <div id="manual"></div>
  <details class="v" id="dSug" style="margin-top:14px"><summary class="mute" id="sugSum">Ver sugestões do sistema</summary>
    <div class="mute" style="margin-top:6px">O sistema sugere de onde tirar para cobrir cada conta. Ajuste o valor se precisar e clique em Registrar.</div>
    <div id="sugs"></div><div id="semCob" class="mute" style="margin-top:10px"></div></details>
  <h3 style="margin:22px 0 6px">Feitas neste lote</h3>
  <div class="scroll"><table id="tHist"></table></div>
</div></section>

<section class="band" style="padding-top:0"><div class="wrap card">
  <h2>Pagamentos detalhados</h2>
  <div class="mute">Funcionários são aprovados numa área separada do app Itaú; os impostos entram junto com os demais pagamentos. Abra a lista para ver os títulos.</div>
  <div id="areas"></div>
</div></section>

<section class="band" id="secVenc" style="padding-top:0"><div class="wrap card venc">
  <div class="ahead"><div><h2>Vencidos ainda em aberto no Volpe</h2>
    <div class="mute">Títulos com vencimento antes deste lote que continuam sem baixa no Volpe: ou já foram pagos e falta baixar, ou ainda precisam ser pagos. Ficam fora do lote; marque na lista os que vão ser pagos agora e eles passam a somar no lote (a escolha vale para toda a equipe).</div></div>
    <div class="mute" id="vMarc"></div></div>
  <div class="aviso" id="vDeb" style="display:none;margin-top:10px"></div>
  <div class="scroll" style="margin-top:10px"><table id="tVenc"></table></div>
  <details class="v" open><summary class="mute" id="vSum">Ver os títulos</summary><div class="scroll"><table class="tit" id="tVencLista"></table></div></details>
</div></section>

<div class="ov" id="ov" role="dialog" aria-modal="true" aria-labelledby="cTit"><div class="pane">
  <div class="top"><h2 id="cTit" style="font-size:28px">Detalhamento de cartões</h2><button id="cClose">Fechar</button></div>
  <div class="bar"><div class="seg3" id="cPer"><button data-p="m0" aria-pressed="true">Este mês</button><button data-p="m1" aria-pressed="false">Mês seguinte</button><button data-p="mx" aria-pressed="false">Demais meses</button></div><label class="mute">Empresa <select id="cEmpSel"></select></label><span class="mute" id="cTot"></span></div>
  <div class="card" style="margin-top:16px"><h3 style="margin:0 0 6px">Faturas por cartão</h3><div class="mute" style="font-size:13px">Total de cada fatura (cartão + vencimento), somando as empresas marcadas — é o valor que vem na fatura do banco.</div><div class="scroll"><table id="cFat"></table></div></div>
  <div class="card" style="margin-top:16px"><h3 style="margin:0 0 6px">Por vencimento e unidade</h3><div class="scroll"><table id="cVenc"></table></div></div>
  <div class="card" style="margin-top:16px"><h3 style="margin:0 0 6px">Por segmento e cartão</h3><div class="scroll"><table id="cSeg"></table></div></div>
</div></div>`;

  const EDITV = EMPV.filter(([k]) => edit(k));

  /* ---------- carga ---------- */
  async function carregarTitulos() {
    const out = [];
    for (let i = 0; ; i += 1000) {
      const { data, error } = await sb.from("titulos_pagar").select("volpe_id,vencimento,empresa,seg_pai,tipo_doc,documento,fornecedor,referencia,valor,observacao").order("vencimento").order("id").range(i, i + 999);
      if (error) throw error;
      out.push(...data);
      if (data.length < 1000) break;
    }
    RR = out.filter((t) => !ehIntercompany(t.referencia)).map((t) => ({ id: t.volpe_id, pc: parcela(t.documento), v: t.vencimento, e: t.empresa, s: t.seg_pai || "", d: t.tipo_doc || "", f: t.fornecedor || "", r: t.referencia || "", x: +t.valor, o: t.observacao || "" }));
  }
  // boletos lidos do e-mail do financeiro (SQL 33 + script do servidor): ligados ao título pelo volpe_id
  let BOLS = [], BOL = {};
  async function carregarBoletos() {
    const { data, error } = await sb.from("boletos").select("id,volpe_id,linha,linha_ok,tipo,arquivo,drive_url,motivo_drive,arquivo_nome,status,valor,vencimento,beneficiario,remetente,assunto,motivo,recebido_em,empresa").neq("status", "descartado").order("recebido_em", { ascending: false }).limit(2000);
    if (error) { BOLS = []; BOL = {}; return; } // arquivo 33 ainda não rodado
    BOLS = data || []; BOL = {}; for (const b of BOLS) if (b.status === "vinculado" && b.volpe_id) BOL[b.volpe_id] = b;
  }
  async function carregarSaldos() {
    const [s, c, l, y, n] = await Promise.all([
      sb.from("saldos_bancarios").select("*"), sb.from("caixas_internos").select("*"), sb.from("limites").select("*"),
      sb.from("sincronizacoes").select("tabela,em,ok").order("em", { ascending: false }).limit(10), sb.rpc("nomes_usuarios"),
    ]);
    S = {}; SMETA = {}; CX = {}; LIM = {}; LMETA = {};
    for (const r of s.data || []) { (S[r.empresa] = S[r.empresa] || {})[r.banco] = +r.saldo; (SMETA[r.empresa] = SMETA[r.empresa] || {})[r.banco] = r; }
    const { data: tr } = await sb.from("transferencias").select("*").gte("feito_em", new Date(Date.now() - 10 * 864e5).toISOString());
    TREC = tr || [];
    for (const r of c.data || []) CX[r.empresa] = r;
    for (const r of l.data || []) { LIM[r.empresa] = +r.valor; LMETA[r.empresa] = r; }
    SYNC = (y.data || []).find((r) => r.tabela === "titulos_pagar" && r.ok) || null;
    for (const r of n.data || []) NOMES[r.id] = r.nome;
  }
  async function carregarLote() {
    const [t, a] = await Promise.all([
      sb.from("transferencias").select("*").eq("lote", lote.key).order("feito_em"),
      sb.from("aprovacoes").select("*").eq("lote", lote.key),
    ]);
    TRANS = t.data || []; APROV = {};
    const { data: lv } = await sb.from("lote_vencidos").select("volpe_id,acao").eq("lote", lote.key);
    MARC = new Set((lv || []).filter((r) => r.acao !== "excluir").map((r) => r.volpe_id));
    FORA = new Set((lv || []).filter((r) => r.acao === "excluir").map((r) => r.volpe_id));
    for (const r of a.data || []) APROV[r.area] = r;
  }
  async function status() {
    const { data } = await sb.from("sincronizacao_status").select("verificado_em,alterado_em").maybeSingle();
    ULT = data?.verificado_em || ULT; return data?.alterado_em || null;
  }
  async function tudo() {
    ALTER = await status().catch(() => null);
    $("baseTxt").textContent = "Carregando dados…";
    try { await Promise.all([carregarTitulos(), carregarSaldos(), carregarLote(), carregarBoletos()]); }
    catch (e) { if (main.isConnected) $("baseTxt").textContent = "Não foi possível carregar os dados: " + (e.message || e); return; }
    if (!main.isConnected) return; // a pessoa já mudou de tela
    renderSaldos(); render();
  }

  /* ---------- cálculos ---------- */
  const emps = () => (fEmp === "ALL" ? EMPV : EMPV.filter((e) => e[0] === fEmp));
  // transferências registradas DEPOIS do saldo informado ainda não estão nele: entram no cálculo.
  // Quando alguém digita o saldo de novo (já com a transferência feita no banco), ela deixa de ser somada.
  const ajusteTransf = (e, b) => { const t0 = SMETA[e]?.[b]?.atualizado_em || ""; let a = 0; for (const t of TREC) { if (t.feito_em <= t0) continue; if (t.de_empresa === e && t.de_banco === b) a -= +t.valor; if (t.para_empresa === e && t.para_banco === b) a += +t.valor; } return a; };
  const sal = (e, b) => (b === "Caixa interno" ? +(CX[e]?.saldo || 0) : +(S[e]?.[b] || 0) + ajusteTransf(e, b));
  // quais contas entram no cálculo (marcadas no título da tabela de saldos; fica guardado neste navegador)
  let CONTA = { "Itaú": true, "Bradesco": false, "Inter": false, "BNB": false, "Caixa interno": false, "Limite": false };
  try { Object.assign(CONTA, JSON.parse(localStorage.getItem("pag_contas") || "{}")); } catch {}
  const salTot = (e) => BCO.reduce((a, b) => a + (CONTA[b] ? sal(e, b) : 0), 0);
  const lim = (e) => +(LIM[e] || 0);
  const vis = (t) => EMPV.some((e) => e[0] === t.e);
  const vencidos = () => RR.filter((t) => vis(t) && !CARD[t.d] && t.v < lote.ini);
  // títulos do lote: os que vencem no lote (a não ser que alguém desmarque) + os vencidos escolhidos
  const doLote = () => RR.filter((t) => vis(t) && !CARD[t.d] && t.v <= lote.fim && (t.v >= lote.ini || MARC.has(t.id)));
  const loteItens = () => doLote().filter((t) => !FORA.has(t.id));
  // cartões do Bradesco (todos menos o Inter) têm débito automático: vencidos antes do lote já saíram da conta, mesmo sem baixa no Volpe
  const debitado = (t) => CARD[t.d] && t.d !== "CI" && t.v < lote.ini;
  const cartoes = (per) => RR.filter((t) => vis(t) && CARD[t.d] && !debitado(t) && (per === "m0" ? t.v < lote.m1 : per === "m1" ? t.v >= lote.m1 && t.v < lote.m2 : t.v >= lote.m2));
  const sumBy = (arr, e) => arr.reduce((a, t) => a + (!e || t.e === e ? t.x : 0), 0);
  const nm = (id) => NOMES[id] || "";

  function needs() {
    const L = loteItens(), C = cartoes("m0").filter((t) => !FORA.has(t.id)), n = {};
    for (const [k] of EMPV) n[k] = { "Itaú": sumBy(L, k), "Bradesco": C.filter((t) => t.e === k && t.d !== "CI").reduce((a, t) => a + t.x, 0), "Inter": C.filter((t) => t.e === k && t.d === "CI").reduce((a, t) => a + t.x, 0) };
    return n;
  }

  /* ---------- render ---------- */
  function render() {
    try { renderBoletos(); } catch {}
    $("loteTxt").textContent = lote.label + (MARC.size ? " + vencidos escolhidos" : "");
    $("baseTxt").textContent = RR.length ? `Base: ${RR.length} títulos em aberto do Volpe · verificado no Volpe às ${ULT ? new Date(ULT).toLocaleTimeString("pt-BR") : "–"} · a tela se atualiza sozinha` : "Nenhum título carregado.";
    const E = emps(), L = loteItens(), C = cartoes("m0").filter((t) => !FORA.has(t.id));
    const inE = (t) => E.some(([k]) => k === t.e);
    const fun = L.filter((t) => inE(t) && t.s === PESSOAL).reduce((s, t) => s + t.x, 0);
    const dem = L.filter((t) => inE(t) && t.s !== PESSOAL).reduce((s, t) => s + t.x, 0);
    const imp = L.filter((t) => inE(t) && IMP.includes(t.s)).reduce((s, t) => s + t.x, 0);
    const crt = C.filter(inE).reduce((s, t) => s + t.x, 0);
    $("kFun").textContent = fmt(fun); $("kDem").textContent = fmt(dem); $("kImp").textContent = imp ? `inclui impostos ${brl(imp)}` : ""; $("kCart").textContent = fmt(crt);
    const al = $("alerta"); al.style.display = fun > 0 ? "block" : "none";
    al.textContent = `Lembrete: salários ficam em outra área do app Itaú · Funcionários ${brl(fun)} · aprovar na área de funcionários`;
    // cartões: uma linha geral (a compra pode ser de uma empresa e o cartão de outra); por empresa só o lote
    const rws = E.map(([k, n]) => { const s = salTot(k), p = sumBy(L, k), l = CONTA.Limite ? lim(k) : 0, sf = s - p; return { k, n, s, p, l, sf, apos: sf + l }; });
    const cT = C.filter(inE).reduce((a, t) => a + t.x, 0);
    const T = rws.reduce((a, r) => { for (const x of ["s", "p", "l", "sf", "apos"]) a[x] += r[x]; return a; }, { s: 0, p: 0, l: 0, sf: 0, apos: 0 });
    T.c = cT; T.sf -= cT; T.apos -= cT;
    $("kResT").textContent = T.sf >= 0 ? "Sobra após o lote" : "Falta para o lote";
    $("kFalta").textContent = mil(Math.abs(T.sf)); $("kFalta").className = "num " + (T.sf < 0 ? "neg" : "pos");
    $("kResS").textContent = T.sf >= 0 ? "saldo − lote − cartões do mês" : (T.apos >= 0 ? `o limite cobre; sobram ${brl(T.apos)}` : `mesmo com limite faltam ${brl(-T.apos)}`);
    const td = (v) => `<td class="${v < 0 ? "neg" : ""}">${fmt(v)}</td>`;
    const sit = (r) => r.sf >= 0 ? `<span class="tag ok">Sobra ${brl(r.sf)}</span>` : r.apos >= 0 ? `<span class="tag warn">Falta ${brl(-r.sf)} · limite cobre</span>` : `<span class="tag hot">Falta ${brl(-r.apos)} mesmo com limite</span>`;
    const foraTxt = (arr) => arr.length ? `<div class="mute" style="font-size:12px">${new Set(arr.map((t) => t.id)).size} fora · ${fmt(sumBy(arr))}</div>` : "";
    const cartFora = cartoes("m0").filter((t) => inE(t) && FORA.has(t.id));
    $("tCov").innerHTML = `<thead><tr><th class="l">Empresa</th><th title="Soma das contas marcadas em Saldos bancários">Tem nas contas marcadas</th><th>Vence no lote</th><th>Sobra / falta</th><th class="l">Situação</th></tr></thead><tbody>` +
      rws.map((r) => `<tr><td class="l"><button class="link" data-cov="${r.k}" aria-expanded="${abertoCov.has(r.k)}">${abertoCov.has(r.k) ? "▾" : "▸"} ${esc(r.n)}</button>${foraTxt(doLote().filter((t) => t.e === r.k && FORA.has(t.id)))}</td>${td(r.s)}${td(r.p)}${td(r.sf)}<td class="l">${sit(r)}</td></tr>` + (abertoCov.has(r.k) ? escolha(r.k) : "")).join("") +
      `<tr class="cartrow"><td class="l"><button class="link" data-cov="CART" aria-expanded="${abertoCov.has("CART")}">${abertoCov.has("CART") ? "▾" : "▸"} Cartões do mês (todas as empresas)</button>${foraTxt(cartFora)}</td><td></td><td><button class="link" data-card="ALL" title="Ver detalhes dos cartões">${fmt(cT)}</button></td>${td(-cT)}<td class="l mute">sai do total do grupo</td></tr>` + (abertoCov.has("CART") ? cartoesEscolha() : "") +
      `</tbody><tfoot><tr><td>Total</td>${td(T.s)}${td(T.p + cT)}${td(T.sf)}<td class="l">${sit(T)}</td></tr></tfoot>`;
    // embaixo do Itaú: quanto fica depois de lançar as despesas do lote (atualiza ao marcar/desmarcar títulos)
    // total das contas marcadas e quanto fica depois das despesas do lote (atualiza ao marcar/desmarcar títulos ou contas)
    for (const el of document.querySelectorAll("[data-tot]")) {
      const k = el.dataset.tot, t = salTot(k) + (CONTA.Limite ? lim(k) : 0), p = sumBy(L, k), fica = t - p;
      el.innerHTML = `<b class="${fica < 0 ? "neg" : ""}" title="Contas marcadas (já com as transferências) ${fmt(t)} − despesas do lote ${fmt(p)}">${fmt(fica)}</b>`;
    }
    const nomesC = [...BCO, "Limite"].filter((b) => CONTA[b]);
    if ($("contasTxt")) $("contasTxt").textContent = nomesC.length ? `Considerando no cálculo: ${nomesC.join(" + ")}` : "Nenhuma conta marcada: marque no título da tabela quais contas entram no cálculo.";
    renderVenc(); renderAreas(); renderSug(); renderHist();
    if ($("ov").classList.contains("on")) renderCards();
  }

  // lista para escolher o que pagar no lote (dentro da tabela "Dá para pagar o lote?")
  function escolha(k) {
    const T = porTitulo(doLote().filter((t) => t.e === k)).sort((a, b) => a.v.localeCompare(b.v) || b.x - a.x);
    if (!T.length) return `<tr class="sub"><td colspan="6" class="l mute">Nada vence neste lote.</td></tr>`;
    const pode = edit(k), sel = T.filter((t) => !FORA.has(t.id));
    return `<tr class="sub"><td colspan="6" class="l" style="background:var(--soft)">
      <div class="bar" style="margin:0 0 6px"><b>${sel.length} de ${T.length} títulos marcados · ${fmt(sumBy(sel))}</b>${pode ? `<button type="button" class="link" data-tudo="${k}" data-on="1">marcar todos</button><button type="button" class="link" data-tudo="${k}" data-on="0">desmarcar todos</button>` : ""}<span class="mute">Desmarque o que não vai ser pago agora; a escolha vale para toda a equipe.</span></div>
      <table class="tit nosort"><thead><tr><th></th><th>Venc.</th><th class="l">Fornecedor</th><th class="l">Referência</th><th>Parcela</th><th class="l">Segmento</th><th>Valor</th></tr></thead><tbody>${
        T.map((t) => `<tr${FORA.has(t.id) ? ' class="fora"' : ""}><td>${pode ? `<input type="checkbox" data-pag="${t.id}" data-e="${t.e}" ${FORA.has(t.id) ? "" : "checked"} aria-label="Pagar neste lote">` : ""}</td><td>${dmy(t.v)}${t.v < lote.ini ? ' <span class="tag hot">vencido</span>' : ""}</td><td class="wrapcell">${esc(t.f)}${bolBtns(t)}</td><td class="wrapcell">${esc(t.r)}${t.nrat > 1 ? ` <span class="mute">(${t.nrat} rateios)</span>` : ""}</td><td>${t.pc ? t.pc.txt : ""}</td><td class="l">${esc(t.s)}</td><td>${fmt(t.x)}</td></tr>`).join("")}</tbody></table></td></tr>`;
  }
  function cartoesEscolha() {
    const E = emps(), fat = {};
    for (const t of cartoes("m0").filter((t) => E.some(([k]) => k === t.e))) { const key = t.d + "|" + t.v; (fat[key] = fat[key] || { key, d: t.d, v: t.v, x: 0, ids: [], n: 0, e: {} }); fat[key].x += t.x; fat[key].ids.push([t.id, t.e]); fat[key].n++; fat[key].e[t.e] = (fat[key].e[t.e] || 0) + t.x; }
    const F = Object.values(fat).sort((a, b) => a.v.localeCompare(b.v) || a.d.localeCompare(b.d));
    if (!F.length) return `<tr class="sub"><td colspan="5" class="l mute">Nenhum cartão no mês.</td></tr>`;
    const fora = (f) => f.ids.every(([id]) => FORA.has(id)), pode = (f) => f.ids.every(([, e]) => edit(e));
    return `<tr class="sub"><td colspan="5" class="l" style="background:var(--soft)"><div class="mute" style="margin-bottom:6px">Uma linha por fatura (cartão + vencimento), somando as compras de todas as empresas. Desmarque a fatura que não entra agora.</div>
      <table class="tit nosort"><thead><tr><th></th><th>Venc.</th><th class="l">Cartão</th><th class="l">Empresas das compras</th><th>Lançamentos</th><th>Valor</th></tr></thead><tbody>${
        F.map((f) => `<tr${fora(f) ? ' class="fora"' : ""}><td>${pode(f) ? `<input type="checkbox" data-fat="${esc(JSON.stringify(f.ids))}" ${fora(f) ? "" : "checked"} aria-label="Considerar esta fatura">` : ""}</td><td>${dmy(f.v)}</td><td class="l">${esc(CARD[f.d])}</td><td class="l mute">${Object.entries(f.e).map(([e, x]) => `${e} ${fmt(x)}`).join(" · ")}</td><td>${f.n}</td><td>${fmt(f.x)}</td></tr>`).join("")}</tbody></table></td></tr>`;
  }
  async function pagarOuNao(itens, pagar) { // itens: [[volpe_id, empresa]]
    for (const [id] of itens) pagar ? FORA.delete(id) : FORA.add(id);
    render();
    const ids = itens.map((x) => x[0]);
    const r = pagar ? await sb.from("lote_vencidos").delete().eq("lote", lote.key).eq("acao", "excluir").in("volpe_id", ids)
                    : await sb.from("lote_vencidos").upsert(itens.map(([id, e]) => ({ lote: lote.key, volpe_id: id, empresa: e, acao: "excluir" })), { onConflict: "lote,volpe_id" });
    if (r.error) { alert("Não foi possível salvar a escolha: " + r.error.message); await carregarLote(); render(); }
  }
  $("tCov").addEventListener("change", (e) => {
    const c = e.target.closest("input[data-pag]"); if (c) return pagarOuNao([[+c.dataset.pag, c.dataset.e]], c.checked);
    const f = e.target.closest("input[data-fat]"); if (f) { const m = new Map(JSON.parse(f.dataset.fat)); pagarOuNao([...m.entries()], f.checked); }
  });
  $("tCov").addEventListener("click", (e) => {
    const b = e.target.closest("[data-cov]"); if (b) { const k = b.dataset.cov; abertoCov.has(k) ? abertoCov.delete(k) : abertoCov.add(k); render(); return; }
    const t = e.target.closest("[data-tudo]"); if (t) { const k = t.dataset.tudo, on = t.dataset.on === "1"; const m = new Map(doLote().filter((x) => x.e === k).map((x) => [x.id, x.e])); pagarOuNao([...m.entries()], on); }
  });

  /* ---------- vencidos ---------- */
  function renderVenc() {
    const E = emps(), V = vencidos().filter((t) => E.some(([k]) => k === t.e));
    const deb = RR.filter((t) => vis(t) && debitado(t) && E.some(([k]) => k === t.e));
    $("vDeb").innerHTML = deb.length ? `<span><b>Cartões Bradesco vencidos ainda sem baixa no Volpe: ${fmt(sumBy(deb))}</b> (${[...new Set(deb.map((t) => CARD[t.d] + " " + dmy(t.v)))].join(", ")}). Como o débito é automático, já saíram da conta e <b>não</b> entram no cálculo do lote — falta só baixar no Volpe.</span>` : "";
    $("vDeb").style.display = deb.length ? "" : "none";
    $("secVenc").style.display = V.length || deb.length ? "" : "none";
    for (const id of ["tVenc", "tVencLista"]) $(id).style.display = V.length ? "" : "none";
    if (!V.length) { $("vMarc").textContent = ""; return; }
    const grupos = [["Funcionários", V.filter((t) => t.s === PESSOAL)], ["Demais pagamentos", V.filter((t) => t.s !== PESSOAL)]].filter((g) => g[1].length);
    $("tVenc").innerHTML = `<thead><tr><th></th>${E.map((e) => `<th>${short(e[0])}</th>`).join("")}<th>Total</th></tr></thead><tbody>` +
      grupos.map(([g, it]) => `<tr><td>${g}</td>${E.map((e) => { const v = sumBy(it, e[0]); return `<td>${v ? fmt(v) : ""}</td>`; }).join("")}<td><b>${fmt(sumBy(it))}</b></td></tr>`).join("") +
      `</tbody><tfoot><tr><td>Total vencido</td>${E.map((e) => `<td>${fmt(sumBy(V, e[0]))}</td>`).join("")}<td class="neg">${fmt(sumBy(V))}</td></tr></tfoot>`;
    $("vSum").textContent = `Ver os ${V.length} títulos vencidos`;
    const podeMarcar = (t) => edit(t.e);
    const ids = [...new Set(V.map((t) => t.id))], marcV = V.filter((t) => MARC.has(t.id));
    $("vMarc").innerHTML = marcV.length ? `<b>${new Set(marcV.map((t) => t.id)).size} escolhidos · ${fmt(sumBy(marcV))}</b> somando no lote` : "Nenhum escolhido";
    $("tVencLista").innerHTML = `<thead><tr><th>${ids.some((i) => podeMarcar(V.find((t) => t.id === i))) ? `<button class="link" id="vTodos" type="button">${marcV.length === V.length ? "nenhum" : "todos"}</button>` : ""}</th><th>Venc.</th><th>Empresa</th><th class="l">Fornecedor</th><th class="l">Referência</th><th>Parcela</th><th class="l">Segmento</th><th>Valor</th><th></th></tr></thead><tbody>` +
      porTitulo(V).sort((x, y) => x.v.localeCompare(y.v) || y.x - x.x).map((t) => `<tr title="${esc(t.o)}"${MARC.has(t.id) ? ' class="marc"' : ""}><td>${podeMarcar(t) ? `<input type="checkbox" data-vid="${t.id}" data-e="${t.e}" ${MARC.has(t.id) ? "checked" : ""} aria-label="Pagar neste lote">` : ""}</td><td>${dmy(t.v)}</td><td class="l">${short(t.e)}</td><td class="wrapcell">${esc(t.f)}${bolBtns(t)}</td><td class="wrapcell">${esc(t.r)}</td><td class="${t.pc?.ref ? "mute" : ""}">${t.pc ? t.pc.txt : ""}</td><td class="l">${esc(t.s)}</td><td>${fmt(t.x)}</td><td>${botaoCmt("pagamentos", t)}</td></tr>`).join("") + `</tbody>`;
  }
  async function marcar(itens, on) { // itens: [[volpe_id, empresa]]
    for (const [id] of itens) on ? MARC.add(id) : MARC.delete(id);
    render();
    const r = on ? await sb.from("lote_vencidos").upsert(itens.map(([id, e]) => ({ lote: lote.key, volpe_id: id, empresa: e })), { onConflict: "lote,volpe_id", ignoreDuplicates: true })
                 : await sb.from("lote_vencidos").delete().eq("lote", lote.key).in("volpe_id", itens.map((x) => x[0]));
    if (r.error) { alert("Não foi possível salvar a escolha: " + r.error.message); await carregarLote(); render(); }
  }
  $("tVencLista").addEventListener("change", (e) => { const c = e.target.closest("input[data-vid]"); if (!c) return; marcar([[+c.dataset.vid, c.dataset.e]], c.checked); });
  $("tVencLista").addEventListener("click", (e) => {
    if (e.target.id !== "vTodos") return;
    const E = emps(), V = vencidos().filter((t) => E.some(([k]) => k === t.e) && edit(t.e));
    const todos = V.every((t) => MARC.has(t.id)), m = new Map(V.map((t) => [t.id, t.e]));
    marcar([...m.entries()], !todos);
  });

  /* ---------- transferências ---------- */
  function renderSug() {
    const n = needs(), sur = [], def = [];
    for (const [k] of EMPV) for (const b of BANCOS_DIG) { const v = sal(k, b) - (n[k][b] || 0); if (v > 0.005) sur.push({ e: k, b, v }); else if (v < -0.005) def.push({ e: k, b, v: -v }); }
    const out = [];
    for (const pass of ["mesma", "outra"]) for (const d of def) for (const s of sur) {
      if (d.v <= 0.005) break; if (s.v <= 0.005) continue; if (pass === "mesma" ? s.e !== d.e : s.e === d.e) continue;
      const v = Math.ceil(Math.min(d.v, s.v)); if (v < 1) continue;
      out.push({ de: { e: s.e, b: s.b }, para: { e: d.e, b: d.b }, v, entre: s.e !== d.e }); s.v -= v; d.v -= v;
    }
    sugList = out;
    const rest = def.filter((d) => d.v >= 1);
    $("sugs").innerHTML = out.length ? out.map((t, i) => { const ok = edit(t.de.e) && edit(t.para.e); return `<div class="sug"><div><b>${short(t.de.e)} · ${t.de.b}</b> → <b>${short(t.para.e)} · ${t.para.b}</b>${t.entre ? '<span class="tag hot">entre empresas: lançar DIV ENTRE UND no Volpe</span>' : '<span class="tag">mesma empresa</span>'}</div><input inputmode="decimal" value="${fmt(t.v)}" data-i="${i}" aria-label="Valor da transferência" ${ok ? "" : "disabled"}>${ok ? `<button class="pri" data-reg="${i}">Registrar</button>` : '<span class="mute">sem permissão</span>'}</div>`; }).join("") : `<p class="mute">Nenhuma transferência necessária com os saldos atuais.</p>`;
    $("sugSum").textContent = out.length ? `Ver sugestões do sistema (${out.length})` : "Ver sugestões do sistema (nenhuma necessária)";
    $("semCob").textContent = rest.length ? "Sem saldo para cobrir (vai usar limite ou adiar): " + rest.map((d) => `${short(d.e)} · ${d.b} ${brl(d.v)}`).join(" · ") : "";
    if (EDITV.length && !$("mDe")) {
      const contas = EDITV.flatMap(([k]) => BANCOS_DIG.map((b) => `<option value="${k}|${b}">${short(k)} · ${b}</option>`)).join("");
      $("manual").innerHTML = `<h3 style="margin:6px 0 0">Registrar transferência</h3><div class="mform">
        <select id="mDe" aria-label="Conta de origem"><option value="">De (origem)</option>${contas}</select>
        <select id="mPara" aria-label="Conta de destino"><option value="">Para (destino)</option>${contas}</select>
        <input id="mVal" inputmode="decimal" placeholder="Valor" aria-label="Valor"><input id="mObs" placeholder="Observação (opcional)" aria-label="Observação">
        <button class="pri" id="mBtn">Registrar</button></div><div class="msg" id="tMsg"></div>`;
      $("mBtn").onclick = () => { const a = $("mDe").value, b = $("mPara").value; if (!a || !b) { tMsg("Escolha origem e destino.", true); return; } const [d1, d2] = a.split("|"), [p1, p2] = b.split("|"); registrar({ e: d1, b: d2 }, { e: p1, b: p2 }, parse($("mVal").value), $("mObs").value.trim()).then((ok) => { if (ok) { $("mVal").value = ""; $("mObs").value = ""; } }); };
    }
  }
  const tMsg = (t, err) => { const m = $("tMsg"); if (m) { m.textContent = t; m.className = "msg" + (err ? " err" : ""); } else if (err) alert(t); };
  async function registrar(de, para, v, obs) {
    if (!(v > 0) || (de.e === para.e && de.b === para.b)) { tMsg("Confira origem, destino e valor.", true); return false; }
    const { error } = await sb.from("transferencias").insert({ lote: lote.key, de_empresa: de.e, de_banco: de.b, para_empresa: para.e, para_banco: para.b, valor: v, observacao: obs || null });
    if (error) { tMsg("Não foi possível registrar: " + error.message, true); return false; }
    tMsg(`Registrado: ${short(de.e)} · ${de.b} → ${short(para.e)} · ${para.b} ${brl(v)}. O cálculo já desconta da origem e soma no destino até o saldo ser informado de novo.`);
    await Promise.all([carregarSaldos(), carregarLote()]); renderSaldos(); render(); return true;
  }
  $("tHist").addEventListener("click", async (e) => {
    const id = e.target.dataset.deltr; if (!id) return;
    if (!confirm("Excluir esta transferência? Ela deixa de ser considerada no cálculo.")) return;
    const { error } = await sb.from("transferencias").delete().eq("id", +id);
    if (error) { alert("Não foi possível excluir: " + error.message); return; }
    await Promise.all([carregarSaldos(), carregarLote()]); renderSaldos(); render();
  });
  $("sugs").addEventListener("click", (e) => { const i = e.target.dataset.reg; if (i === undefined) return; const t = sugList[i]; e.target.disabled = true; registrar(t.de, t.para, parse($("sugs").querySelector(`input[data-i="${i}"]`).value)); });
  function renderHist() {
    if (!TRANS.length) { $("tHist").innerHTML = `<tbody><tr><td class="mute">Nenhuma transferência registrada neste lote.</td></tr></tbody>`; return; }
    const noSaldo = (t) => [[t.de_empresa, t.de_banco], [t.para_empresa, t.para_banco]].every(([e, b]) => (SMETA[e]?.[b]?.atualizado_em || "") >= t.feito_em);
    const podeApagar = (t) => ctx.perfil.admin || t.feito_por === ctx.user.id || (edit(t.de_empresa) && edit(t.para_empresa));
    $("tHist").innerHTML = `<thead><tr><th>Quando</th><th>De</th><th>Para</th><th>Valor</th><th>Quem</th><th>Obs.</th><th class="l">No cálculo</th><th></th></tr></thead><tbody>` +
      TRANS.map((t) => `<tr><td>${when(t.feito_em)}</td><td class="l">${esc(short(t.de_empresa) + " · " + t.de_banco)}</td><td class="l">${esc(short(t.para_empresa) + " · " + t.para_banco)}${t.de_empresa !== t.para_empresa ? ' <span class="tag hot">DIV ENTRE UND</span>' : ""}</td><td>${fmt(t.valor)}</td><td class="l">${esc(nm(t.feito_por) || "–")}</td><td class="wrapcell">${esc(t.observacao)}</td>
        <td class="l">${noSaldo(t) ? '<span class="tag ok" title="Os saldos das duas contas foram informados depois da transferência">já está nos saldos informados</span>' : '<span class="tag warn" title="Descontada da origem e somada no destino até alguém informar os saldos de novo">ajustada no cálculo</span>'}</td>
        <td>${podeApagar(t) ? `<button type="button" class="link" data-deltr="${t.id}">excluir</button>` : ""}</td></tr>`).join("") + `</tbody>`;
  }

  /* ---------- saldos ---------- */
  function renderSaldos() {
    const cxTip = (e) => (e === "LAB" ? "Caixa do LAB fica somado em Fortaleza" : `Volpe ${CX[e]?.conta || ""} · último movimento ${dmy(CX[e]?.ultimo_movimento)}`);
    const cell = (k, b) => {
      if (b === "Caixa interno") return `<td><input value="${fmt(sal(k, b))}" disabled title="${esc(cxTip(k))}" aria-label="Caixa interno ${esc(k)}"></td>`;
      const has = S[k] && b in S[k];
      const aj = ajusteTransf(k, b);
      return `<td><input inputmode="decimal" data-e="${k}" data-b="${b}" value="${has ? fmt(S[k][b]) : ""}" placeholder="0,00" aria-label="${esc(empName(k))} ${b}" ${edit(k) ? "" : "disabled"}>${aj ? `<div class="adj ${aj < 0 ? "neg" : "pos"}" title="Transferências registradas depois deste saldo">${aj > 0 ? "+" : "−"}${fmt(Math.abs(aj))} transf. → ${fmt(sal(k, b))}</div>` : ""}</td>`;
    };
    const thc = (b) => `<th class="${CONTA[b] ? "" : "off"}"><label class="contachk" title="Marque para considerar no cálculo do lote"><input type="checkbox" data-conta="${b}" ${CONTA[b] ? "checked" : ""}> ${b}</label></th>`;
    $("tSaldo").innerHTML = `<thead><tr><th>Empresa</th>${BCO.map(thc).join("")}${thc("Limite")}<th title="Contas marcadas, já com as transferências, menos as despesas do lote">Fica após o lote</th></tr></thead><tbody>` +
      EMPV.map(([k, n]) => `<tr><td>${esc(short(k))}</td>${BCO.map((b) => cell(k, b)).join("")}<td><input inputmode="decimal" data-e="${k}" data-l="1" value="${k in LIM ? fmt(lim(k)) : ""}" placeholder="0,00" aria-label="${esc(n)} limite" ${ctx.perfil.admin ? "" : "disabled title='Só a administradora altera limites'"}></td><td data-tot="${k}"></td></tr>`).join("") + `</tbody>`;
    let ult = null; for (const e in SMETA) for (const b in SMETA[e]) { const r = SMETA[e][b]; if (!ult || r.atualizado_em > ult.atualizado_em) ult = r; }
    const cxEm = Object.values(CX)[0]?.sincronizado_em;
    $("saldoInfo").textContent = (ult ? `Bancos atualizados ${nm(ult.atualizado_por) ? "por " + nm(ult.atualizado_por) + " " : ""}em ${when(ult.atualizado_em)}` : "Nenhum saldo lançado ainda.") + (cxEm ? ` · Caixas internos lidos do Volpe em ${when(cxEm)} (LAB somado em Fortaleza)` : "");
    $("saldoBar").innerHTML = editAlgum ? `<button class="pri" id="btnSalvar">Salvar saldos</button><span class="mute" id="saveMsg"></span>` : `<span class="mute">Seu acesso é só de leitura.</span>`;
    if (editAlgum) $("btnSalvar").onclick = salvarSaldos;
  }
  $("tSaldo").addEventListener("input", () => { editando = true; });
  $("tSaldo").addEventListener("change", (ev) => {
    const ck = ev.target.dataset.conta;
    if (ck) { CONTA[ck] = ev.target.checked; try { localStorage.setItem("pag_contas", JSON.stringify(CONTA)); } catch {} ev.target.closest("th").classList.toggle("off", !CONTA[ck]); render(); return; }
    for (const i of $("tSaldo").querySelectorAll("input[data-e]:not(:disabled)")) { const e = i.dataset.e; if (i.dataset.l) { if (i.value.trim() !== "") LIM[e] = parse(i.value); } else if (i.value.trim() !== "") (S[e] = S[e] || {})[i.dataset.b] = parse(i.value); }
    render(); const m = $("saveMsg"); if (m) m.textContent = "Alterações ainda não salvas.";
  });
  async function salvarSaldos() {
    const agora = new Date().toISOString(), rows = [], lims = [];
    for (const i of $("tSaldo").querySelectorAll("input[data-e]:not(:disabled)")) {
      if (i.value.trim() === "") continue; const e = i.dataset.e;
      if (i.dataset.l) lims.push({ empresa: e, valor: parse(i.value), atualizado_por: ctx.user.id, atualizado_em: agora });
      else { const v = parse(i.value); if (SMETA[e]?.[i.dataset.b] && +SMETA[e][i.dataset.b].saldo === v) continue; rows.push({ empresa: e, banco: i.dataset.b, saldo: v, atualizado_por: ctx.user.id, atualizado_em: agora }); }
    }
    $("saveMsg").textContent = "Salvando…";
    const r1 = rows.length ? await sb.from("saldos_bancarios").upsert(rows) : {};
    const r2 = lims.length ? await sb.from("limites").upsert(lims) : {};
    const err = r1.error || r2.error;
    if (!err) editando = false;
    await carregarSaldos(); renderSaldos(); render();
    $("saveMsg").textContent = err ? "Não foi possível salvar: " + err.message : "Saldos salvos para toda a equipe.";
  }
  /* ---------- áreas ---------- */
  function renderAreas() {
    const E = emps(), L = loteItens().filter((t) => E.some((e) => e[0] === t.e));
    const areas = [["Funcionários", L.filter((t) => t.s === PESSOAL)], ["Demais pagamentos", L.filter((t) => t.s !== PESSOAL)]];
    const podeAprovar = editAlgum;
    $("areas").innerHTML = areas.map(([a, itens]) => {
      if (!itens.length) return `<div class="area"><div class="ahead"><h3>${a}</h3></div><p class="mute">Nada a pagar neste lote.</p></div>`;
      const st = APROV[a]?.status || "Pendente", ob = APROV[a]?.observacao || "", tot = itens.reduce((s, t) => s + t.x, 0);
      const imp = a === "Demais pagamentos" ? itens.filter((t) => IMP.includes(t.s)).reduce((s, t) => s + t.x, 0) : 0;
      const datas = [...new Set(itens.map((t) => t.v))].sort();
      const quem = APROV[a]?.atualizado_por ? `<span class="mute">${esc(nm(APROV[a].atualizado_por))} · ${when(APROV[a].atualizado_em)}</span>` : "";
      return `<div class="area"><div class="ahead"><h3>${a} · ${brl(tot)}${imp ? ` <span class="mute" style="font:400 14px Inter">(impostos ${brl(imp)})</span>` : ""}</h3>
        <div class="apr"><select class="st-${st}" data-a="${a}" data-k="status" aria-label="Status ${a}" ${podeAprovar ? "" : "disabled"}>${["Pendente", "Aprovado", "Parcial"].map((o) => `<option ${o === st ? "selected" : ""}>${o}</option>`).join("")}</select>
        <input data-a="${a}" data-k="observacao" value="${esc(ob)}" placeholder="Observação (ex.: aprovado só Fortaleza)" aria-label="Observação ${a}" ${podeAprovar ? "" : "disabled"}>${quem}</div></div>
        <div class="scroll"><table><thead><tr><th>Vencimento</th>${E.map((e) => `<th>${short(e[0])}</th>`).join("")}<th>Total</th></tr></thead><tbody>` +
        datas.map((d) => { const di = itens.filter((t) => t.v === d); return `<tr><td>${dmy(d)}${d < lote.ini ? ' <span class="tag hot">vencido</span>' : ""}</td>${E.map((e) => { const v = sumBy(di, e[0]); return `<td>${v ? fmt(v) : ""}</td>`; }).join("")}<td><b>${fmt(sumBy(di))}</b></td></tr>`; }).join("") +
        `</tbody></table></div>
        <details class="v"><summary class="mute">Ver os ${itens.length} títulos</summary><div class="scroll"><table class="tit"><thead><tr><th>Venc.</th><th>Empresa</th><th class="l">Fornecedor</th><th class="l">Referência</th><th>Parcela</th><th class="l">Segmento</th><th>Valor</th></tr></thead><tbody>${
          porTitulo(itens).sort((x, y) => x.v.localeCompare(y.v) || y.x - x.x).map((t) => `<tr title="${esc(t.o)}"><td>${dmy(t.v)}</td><td class="l">${short(t.e)}</td><td class="wrapcell">${esc(t.f)}${bolBtns(t)}</td><td class="wrapcell">${esc(t.r)}</td><td class="${t.pc?.ref ? "mute" : ""}">${t.pc ? t.pc.txt : ""}</td><td class="l">${esc(t.s)}</td><td>${fmt(t.x)}</td></tr>`).join("")}</tbody></table></div></details></div>`;
    }).join("");
  }
  $("areas").addEventListener("change", async (ev) => {
    const t = ev.target, a = t.dataset.a; if (!a) return;
    const cur = APROV[a] || {};
    const row = { lote: lote.key, area: a, status: cur.status || "Pendente", observacao: cur.observacao || null, atualizado_por: ctx.user.id, atualizado_em: new Date().toISOString() };
    row[t.dataset.k] = t.value;
    const { error } = await sb.from("aprovacoes").upsert(row);
    if (error) { alert("Não foi possível salvar: " + error.message); return; }
    APROV[a] = row; renderAreas();
  });

  /* ---------- cartões ---------- */
  function renderCards() {
    const E = cEmp === "ALL" ? emps() : EMPV.filter((e) => e[0] === cEmp), C = cartoes(cPer).filter((t) => E.some((e) => e[0] === t.e));
    $("cEmpSel").innerHTML = `<option value="ALL">Todas</option>` + emps().map((e) => `<option value="${e[0]}" ${e[0] === cEmp ? "selected" : ""}>${e[1]}</option>`).join("");
    $("cTot").textContent = `total ${brl(sumBy(C))}`;
    if (!C.length) { $("cFat").innerHTML = $("cVenc").innerHTML = $("cSeg").innerHTML = `<tbody><tr><td class="mute">Nenhuma fatura neste período.</td></tr></tbody>`; return; }
    const datas = [...new Set(C.map((t) => t.v))].sort();
    const fat = {}; for (const t of C) { const k = t.d + "|" + t.v; (fat[k] = fat[k] || { d: t.d, v: t.v, x: 0, n: 0, e: {} }); fat[k].x += t.x; fat[k].n++; fat[k].e[t.e] = (fat[k].e[t.e] || 0) + t.x; }
    const FA = Object.values(fat).sort((a, b) => a.v.localeCompare(b.v) || a.d.localeCompare(b.d));
    $("cFat").innerHTML = `<thead><tr><th class="l">Cartão</th><th>Vencimento</th>${E.map((e) => `<th>${e[0]}</th>`).join("")}<th>Lançamentos</th><th>Total da fatura</th></tr></thead><tbody>` +
      FA.map((f) => `<tr><td class="l">${esc(CARD[f.d])} <span class="mute">(${f.d})</span></td><td>${dmy(f.v)}</td>${E.map((e) => `<td>${f.e[e[0]] ? fmt(f.e[e[0]]) : ""}</td>`).join("")}<td>${f.n}</td><td><b>${fmt(f.x)}</b></td></tr>`).join("") +
      `</tbody><tfoot><tr><td colspan="${2 + E.length}">Total</td><td>${FA.reduce((a, f) => a + f.n, 0)}</td><td>${fmt(sumBy(C))}</td></tr></tfoot>`;
    $("cVenc").innerHTML = `<thead><tr><th>Vencimento</th>${E.map((e) => `<th>${e[0]}</th>`).join("")}<th>Total</th></tr></thead><tbody>` +
      datas.map((d) => { const di = C.filter((t) => t.v === d); return `<tr><td>${dmy(d)}</td>${E.map((e) => { const v = sumBy(di, e[0]); return `<td>${v ? fmt(v) : ""}</td>`; }).join("")}<td><b>${fmt(sumBy(di))}</b></td></tr>`; }).join("") +
      `</tbody><tfoot><tr><td>Total</td>${E.map((e) => `<td>${fmt(sumBy(C, e[0]))}</td>`).join("")}<td>${fmt(sumBy(C))}</td></tr></tfoot>`;
    const ds = Object.keys(CARD).filter((k) => C.some((t) => t.d === k)), ss = [...new Set(C.map((t) => t.s))].sort();
    const cell = (arr) => arr.reduce((a, t) => a + t.x, 0);
    $("cSeg").innerHTML = `<thead><tr><th>Segmento</th>${ds.map((k) => `<th>${CARD[k]}</th>`).join("")}<th>Total</th></tr></thead><tbody>` +
      ss.map((s) => `<tr><td>${esc(s)}</td>${ds.map((k) => { const v = cell(C.filter((t) => t.s === s && t.d === k)); return `<td>${v ? fmt(v) : ""}</td>`; }).join("")}<td><b>${fmt(cell(C.filter((t) => t.s === s)))}</b></td></tr>`).join("") +
      `</tbody><tfoot><tr><td>Total</td>${ds.map((k) => `<td>${fmt(cell(C.filter((t) => t.d === k)))}</td>`).join("")}<td>${fmt(cell(C))}</td></tr></tfoot>`;
  }
  $("tCov").addEventListener("click", (e) => { const k = e.target.dataset.card; if (!k) return; cEmp = k; $("ov").classList.add("on"); renderCards(); $("cClose").focus(); });
  $("cEmpSel").onchange = (e) => { cEmp = e.target.value; renderCards(); };
  $("cClose").onclick = () => $("ov").classList.remove("on");
  $("ov").addEventListener("click", (e) => { if (e.target.id === "ov") $("ov").classList.remove("on"); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") $("ov")?.classList.remove("on"); });
  $("cPer").addEventListener("click", (e) => { const p = e.target.dataset.p; if (!p) return; cPer = p; for (const b of $("cPer").children) b.setAttribute("aria-pressed", b.dataset.p === p); renderCards(); });


  /* ---------- relatório para aprovação (PDF para o diretor) ---------- */
  // Mesmos números da tela: títulos marcados do lote, cartões do mês considerados e contas marcadas em Saldos bancários.
  function htmlRelatorio() {
    const E = emps(), inE = (t) => E.some(([k]) => k === t.e);
    const L = porTitulo(loteItens().filter(inE)), C = cartoes("m0").filter((t) => inE(t) && !FORA.has(t.id));
    const linhas = L.map((t) => ({ e: short(t.e), v: t.v, f: t.f, r: t.r, x: t.x }));
    const fat = {}; for (const t of C) { const k = t.d + "|" + t.v; (fat[k] = fat[k] || { e: "Cartão", v: t.v, f: CARD[t.d], r: "Fatura do cartão", x: 0 }); fat[k].x += t.x; }
    linhas.push(...Object.values(fat));
    linhas.sort((a, b) => a.e.localeCompare(b.e) || a.v.localeCompare(b.v) || b.x - a.x);
    const tot = linhas.reduce((a, l) => a + l.x, 0);
    // saldo das contas marcadas na tela e quanto fica depois dos pagamentos (cartões saem do total do grupo)
    const LI = loteItens().filter(inE), cT = sumBy(C), contas = [...BCO, "Limite"].filter((b) => CONTA[b]);
    const rs = E.map(([k, n]) => { const sd = salTot(k) + (CONTA.Limite ? lim(k) : 0), p = sumBy(LI, k); return { n: short(k), sd, p, f: sd - p }; });
    const TS = rs.reduce((a, r) => a + r.sd, 0), TP = rs.reduce((a, r) => a + r.p, 0) + cT, TF = TS - TP;
    const vf = (v) => `<td class="${v < 0 ? "neg" : ""}"><b>${fmt(v)}</b></td>`;
    const saldos = `<table class="reltab rres nosort"><thead><tr><th class="l">Empresa</th><th>Saldo nas contas</th><th>A pagar</th><th>Fica após pagar</th></tr></thead><tbody>${
      rs.map((r) => `<tr><td class="l">${esc(r.n)}</td><td>${fmt(r.sd)}</td><td>${fmt(r.p)}</td>${vf(r.f)}</tr>`).join("")}${
      cT ? `<tr><td class="l">Cartões do mês</td><td></td><td>${fmt(cT)}</td>${vf(-cT)}</tr>` : ""}</tbody>
      <tfoot><tr><td class="l">Total</td><td>${fmt(TS)}</td><td>${fmt(TP)}</td>${vf(TF)}</tr></tfoot></table>
      <div class="rnota">Saldo considerado: ${contas.length ? esc(contas.join(" + ")) : "nenhuma conta marcada"}</div>`;
    return `<div class="rel rpagrel">
      <div class="relcab"><div class="reltit">Pagamentos · ${dmy(lote.ini)} a ${dmy(lote.fim)}</div><img src="img/logo-azul.png" alt="Goldmix" class="rellogo"></div>
      ${saldos}<h3 class="rsec">O que vai ser pago</h3>
      <table class="reltab rpag nosort"><thead><tr><th class="l">Empresa</th><th>Vencimento</th><th class="l">Fornecedor</th><th class="l">Descrição</th><th>Valor</th></tr></thead><tbody>${
        linhas.map((l) => `<tr><td class="l">${esc(l.e)}</td><td>${dmy(l.v)}</td><td class="l">${esc(l.f)}</td><td class="l">${esc(l.r)}</td><td>${fmt(l.x)}</td></tr>`).join("")}</tbody>
      <tfoot><tr><td class="l" colspan="4">Total · ${linhas.length} pagamentos</td><td>${brl(tot)}</td></tr></tfoot></table></div>`;
  }
  $("bRel").onclick = () => {
    const box = document.createElement("div"); box.id = "printArea"; box.innerHTML = htmlRelatorio(); document.body.appendChild(box);
    const t = document.title; document.title = `Pagamentos para aprovacao ${dmy(lote.ini).replace(/\//g, "-")}`; document.body.classList.add("soRel");
    setTimeout(() => { window.print(); document.body.classList.remove("soRel"); box.remove(); document.title = t; }, 300);
  };

  /* ---------- boletos do e-mail ---------- */
  function bolBtns(t) { const b = BOL[t.id]; return b ? `<div class="bolb"><button type="button" class="link" data-bcopy="${b.id}" title="Copia a linha digitável (só números) para colar no banco">📋 Copiar código</button>${b.arquivo ? `<button type="button" class="link" data-bver="${b.id}">📄 Ver boleto</button>` : ""}</div>` : ""; }
  function renderBoletos() {
    const pend = BOLS.filter((b) => b.status === "pendente");
    const noLote = new Set(loteItens().map((t) => t.id)), lig = Object.keys(BOL).filter((k) => noLote.has(+k)).length;
    $("bolSec").hidden = !BOLS.length;
    if (!BOLS.length) return;
    $("bolInfo").textContent = `${lig} boleto(s) ligado(s) a títulos deste lote · ${pend.length} pendente(s)`;
    const podeB = !VER_COMO && (ctx.perfil.admin || ctx.perms.some((p) => p.modulo === "pagamentos" && p.pode_editar));
    $("bolLista").innerHTML = pend.length ? `<p class="mute" style="margin:4px 0 8px">Boletos lidos do e-mail que não consegui ligar sozinho a um título do Volpe. Os ligados aparecem no lote com <b>📋 Copiar código</b> e <b>📄 Ver boleto</b>.</p>
      <div class="scroll"><table class="nosort bolt"><thead><tr><th class="l">Recebido</th><th class="l">De / assunto</th><th class="l">Beneficiário</th><th>Vencimento</th><th>Valor</th><th class="l">Código</th><th class="l">Por que está pendente</th><th></th></tr></thead><tbody>${
        pend.map((b) => `<tr><td class="l">${b.recebido_em ? dmy(b.recebido_em.slice(0, 10)) : ""}</td><td class="wrapcell">${esc(b.remetente || "")}<div class="mute">${esc(b.assunto || "")}</div></td><td class="wrapcell">${esc(b.beneficiario || "")}</td><td>${b.vencimento ? dmy(b.vencimento) : "–"}</td><td>${b.valor != null ? fmt(+b.valor) : "–"}</td>
          <td class="l">${b.linha_ok ? `<button type="button" class="link" data-bcopy="${b.id}" title="Copia a linha digitável (só números) para colar no banco">📋 Copiar código</button>` : '<span class="tag hot">não lido</span>'}</td><td class="wrapcell mute">${esc(b.motivo || "")}</td>
          <td class="l"><div class="bar" style="margin:0;flex-wrap:nowrap">${b.arquivo ? `<button type="button" class="link" data-bver="${b.id}">ver PDF</button>` : ""}${b.drive_url ? `<a class="link" href="${esc(b.drive_url)}" target="_blank" rel="noopener" title="Abrir no Google Drive">Drive</a>` : ""}${podeB ? `${b.linha_ok ? `<button type="button" class="link" data-bvinc="${b.id}">vincular…</button>` : ""}<button type="button" class="link" data-blinha="${b.id}">${b.linha_ok ? "corrigir linha" : "digitar linha"}</button><button type="button" class="link" data-bren="${b.id}" title="Trocar o motivo do nome no Drive (AAAA.MM.DD - BOLETO - MOTIVO)">renomear</button><button type="button" class="link" data-bdesc="${b.id}">descartar</button>` : ""}</div></td></tr>`).join("")}</tbody></table></div>` : '<p class="mute">Nenhum boleto pendente: todos os boletos lidos do e-mail estão ligados a títulos.</p>';
  }
  function avisoB(t) { const d = document.createElement("div"); d.className = "toastb"; d.textContent = t; document.body.appendChild(d); setTimeout(() => d.remove(), 2200); }
  async function acaoB(fn, args) { const { error } = await sb.rpc(fn, args); if (error) { alert(error.message.replace(/^.*?ERROR:\s*/i, "")); return false; } await carregarBoletos(); render(); return true; }
  main.addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-bcopy],button[data-bver],button[data-bvinc],button[data-blinha],button[data-bdesc],button[data-bdesv],button[data-bren]"); if (!b) return;
    const bol = BOLS.find((x) => String(x.id) === (b.dataset.bcopy || b.dataset.bver || b.dataset.bvinc || b.dataset.blinha || b.dataset.bdesc || b.dataset.bdesv || b.dataset.bren));
    if (!bol) return;
    if (b.dataset.bcopy) { try { await navigator.clipboard.writeText(bol.linha); avisoB("Código copiado: é só colar no banco"); } catch { prompt("Copie o código:", bol.linha); } return; }
    if (b.dataset.bver) { const { data, error } = await sb.storage.from("boletos").createSignedUrl(bol.arquivo, 300); if (error) return alert(error.message); return window.open(data.signedUrl, "_blank", "noopener"); }
    if (b.dataset.bren) {
      sb.rpc("boleto_motivo", { p_id: bol.id }).then(({ data }) => {
        const m = prompt("Do que se trata este boleto? Vai no nome do arquivo no Drive: AAAA.MM.DD - BOLETO - MOTIVO\n(ex.: ALUGUEL CD, ENERGIA SL 106, CONTOUR FINE NF 28837). Deixe vazio para voltar ao automático.", bol.motivo_drive || data || "");
        if (m !== null) acaoB("boleto_renomear", { p_id: bol.id, p_motivo: m });
      });
      return;
    }
    if (b.dataset.bdesc) { const m = prompt("Descartar este PDF? Diga o motivo (ex.: não é boleto, boleto repetido, já pago):"); if (m) acaoB("boleto_descartar", { p_id: bol.id, p_motivo: m }); return; }
    if (b.dataset.blinha) { const l = prompt("Digite ou cole a linha digitável do boleto (só os números já basta):", bol.linha || ""); if (l) acaoB("boleto_linha", { p_id: bol.id, p_linha: l, p_valor: null, p_venc: null }); return; }
    if (b.dataset.bvinc) {
      // candidatos: títulos em aberto com valor parecido (até 5%) ou mesmo vencimento
      const cand = porTitulo(RR).filter((t) => (bol.valor && Math.abs(t.x - bol.valor) <= Math.max(1, bol.valor * 0.05)) || (bol.vencimento && t.v === bol.vencimento)).filter((t) => !BOL[t.id]).sort((x, y) => Math.abs(x.x - bol.valor) - Math.abs(y.x - bol.valor)).slice(0, 30);
      const op = cand.map((t, i) => `${i + 1}) ${dmy(t.v)} · ${short(t.e)} · ${t.f} · ${fmt(t.x)} · nº ${t.id}`).join("\n");
      const r = prompt(`Boleto de ${bol.valor != null ? fmt(+bol.valor) : "?"} (venc. ${bol.vencimento ? dmy(bol.vencimento) : "?"}).\nDigite o número da opção, ou o nº do título no Volpe:\n\n${op || "(nenhum título parecido em aberto)"}`);
      if (!r) return; const n = parseInt(r, 10); const t = n >= 1 && n <= cand.length && !r.trim().match(/^\d{4,}$/) ? cand[n - 1].id : n;
      if (n) acaoB("boleto_vincular", { p_id: bol.id, p_volpe: t }); return;
    }
  });

  /* ---------- filtros ---------- */
  $("fLote").onchange = async (e) => { lote = LOTES.out.find((l) => l.key === e.target.value) || LOTES.atual; await carregarLote(); if (main.isConnected) render(); };
  $("fEmp").onchange = (e) => { fEmp = e.target.value; render(); };
  $("bAtual").onclick = tudo;

  /* ---------- atualização automática (a cada 30 s) ---------- */
  const timer = setInterval(async () => {
    if (!main.isConnected) { clearInterval(timer); return; }
    const foco = document.activeElement;
    if (foco && main.contains(foco) && /INPUT|SELECT|TEXTAREA/.test(foco.tagName)) return; // alguém digitando
    try {
      const alt = await status();
      const novos = alt && alt !== ALTER;
      await Promise.all([novos ? carregarTitulos() : null, carregarSaldos(), carregarLote(), carregarBoletos()]);
      if (novos) ALTER = alt;
      if (!main.isConnected) return;
      if (!editando) renderSaldos();
      render();
    } catch (e) { /* tenta de novo no próximo ciclo */ }
  }, 30000);

  await tudo();
}
