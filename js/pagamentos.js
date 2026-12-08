import { sb, ctx, podeEditar, empresasVisiveis } from "./app.js";
import { BCO, CARD, PESSOAL, IMP } from "./config.js";
import { $, esc, fmt, brl, mil, parse, ymd, dmy, when, empName, short } from "./util.js";

const DIAS = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
const BANCOS_DIG = ["Itaú", "Bradesco", "Inter"]; // digitados; Caixa interno vem do Volpe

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
  let fEmp = "ALL", cPer = "m0", cEmp = "ALL", lote = LOTES.atual, somaVenc = false;
  let RR = [], S = {}, SMETA = {}, CX = {}, LIM = {}, LMETA = {}, TRANS = [], APROV = {}, SYNC = null, NOMES = {}, sugList = [];
  const edit = (e) => podeEditar("pagamentos", e);
  const editAlgum = EMPV.some(([k]) => edit(k));

  main.innerHTML = `
<header class="band hero" style="padding-bottom:16px"><div class="wrap">
  <div class="top"><div><h1>Pagamentos do dia</h1><div class="mute" id="loteTxt"></div></div>
    <div class="filters">
      <label class="mute">Lote de pagamento<br><select id="fLote" class="loteSel">${LOTES.out.map((l) => `<option value="${l.key}" ${l.atual ? "selected" : ""}>${l.txt}${l.atual ? " (atual)" : ""}</option>`).join("")}</select></label>
      <label class="mute">Empresa<br><select id="fEmp"><option value="ALL">Todas</option>${EMPV.map((e) => `<option value="${e[0]}">${e[1]}</option>`).join("")}</select></label>
      <label class="mute"><br><button id="bAtual" title="Buscar de novo os dados">Atualizar</button></label>
    </div></div>
  <div class="kpis">
    <div class="card kpi"><div class="mute">Funcionários</div><div class="num" id="kFun">–</div></div>
    <div class="card kpi"><div class="mute">Demais pagamentos</div><div class="num" id="kDem">–</div><div class="mute" id="kImp"></div></div>
    <div class="card kpi"><div class="mute">Cartões do mês</div><div class="num" id="kCart">–</div></div>
    <div class="card kpi"><div class="mute">Falta após limite</div><div class="num" id="kFalta">–</div></div>
  </div>
  <div class="mute" id="baseTxt" style="margin-top:10px">Carregando dados…</div>
</div></header>
<div class="alert" id="alerta" style="display:none"></div>

<section class="band" id="secVenc" style="padding-bottom:0"><div class="wrap card venc">
  <div class="ahead"><div><h2>Vencidos ainda em aberto no Volpe</h2>
    <div class="mute">Títulos com vencimento antes deste lote que continuam sem baixa no Volpe: ou já foram pagos e falta baixar, ou ainda precisam ser pagos. Ficam fora dos totais do lote, a não ser que você marque a opção ao lado.</div></div>
    <label class="chk2"><input type="checkbox" id="cVenc"> Somar ao lote</label></div>
  <div class="scroll" style="margin-top:10px"><table id="tVenc"></table></div>
  <details class="v"><summary class="mute" id="vSum">Ver os títulos</summary><div class="scroll"><table class="tit" id="tVencLista"></table></div></details>
</div></section>

<section class="band"><div class="wrap card">
  <h2>Cobertura do lote por empresa</h2>
  <div class="mute">Saldo dos bancos + limite contra o lote e os cartões do mês. Clique no valor dos cartões para ver o detalhe.</div>
  <div class="cov" id="cov"></div>
  <div class="leg"><span><i style="background:var(--bar)"></i>Saldo em conta</span><span><i style="background:var(--lim)"></i>Limite de crédito</span><span><i style="background:var(--hot)"></i>Necessário (lote + cartões)</span></div>
  <div class="scroll" style="margin-top:20px"><table id="tCov"></table></div>
</div></section>

<section class="band" style="padding-top:0" id="secTrans"><div class="wrap card">
  <h2>Transferências entre contas</h2>
  <div class="mute">O sistema sugere de onde tirar para cobrir cada conta. Ajuste o valor se precisar e clique em Registrar: os saldos são atualizados e a transferência fica no histórico.</div>
  <div id="sugs"></div><div id="semCob" class="mute" style="margin-top:10px"></div>
  <div id="manual"></div>
  <h3 style="margin:22px 0 6px">Feitas neste lote</h3>
  <div class="scroll"><table id="tHist"></table></div>
</div></section>

<section class="band" style="padding-top:0"><div class="wrap grid2">
  <div class="card"><h2>Saldos bancários</h2>
    <div class="mute" id="saldoInfo"></div>
    <div class="scroll" style="margin-top:10px"><table id="tSaldo"></table></div>
    <div class="bar" id="saldoBar"></div></div>
  <div class="card"><h2>Importar extrato</h2>
    <div class="mute">Escolha empresa, banco e o Excel do extrato. O sistema procura a coluna de saldo e preenche o último valor; confira e salve.</div>
    <div class="bar"><select id="iEmp" aria-label="Empresa do extrato"></select><select id="iBco" aria-label="Banco do extrato">${BANCOS_DIG.map((b) => `<option>${b}</option>`).join("")}</select></div>
    <div class="bar"><input type="file" id="iFile" accept=".xlsx,.xls,.csv" aria-label="Arquivo do extrato"></div>
    <div id="msgImp" class="msg"></div></div>
</div></section>

<section class="band" style="padding-top:0"><div class="wrap card">
  <h2>Pagamentos detalhados</h2>
  <div class="mute">Funcionários são aprovados numa área separada do app Itaú; os impostos entram junto com os demais pagamentos. Abra a lista para ver os títulos.</div>
  <div id="areas"></div>
</div></section>

<div class="ov" id="ov" role="dialog" aria-modal="true" aria-labelledby="cTit"><div class="pane">
  <div class="top"><h2 id="cTit" style="font-size:28px">Detalhamento de cartões</h2><button id="cClose">Fechar</button></div>
  <div class="bar"><div class="seg3" id="cPer"><button data-p="m0" aria-pressed="true">Este mês</button><button data-p="m1" aria-pressed="false">Mês seguinte</button><button data-p="mx" aria-pressed="false">Demais meses</button></div><span class="mute" id="cTot"></span></div>
  <div class="card" style="margin-top:16px"><h3 style="margin:0 0 6px">Por vencimento e unidade</h3><div class="scroll"><table id="cVenc"></table></div></div>
  <div class="card" style="margin-top:16px"><h3 style="margin:0 0 6px">Por segmento e cartão</h3><div class="scroll"><table id="cSeg"></table></div></div>
</div></div>`;

  const EDITV = EMPV.filter(([k]) => edit(k));
  $("iEmp").innerHTML = EDITV.map((e) => `<option value="${e[0]}">${e[1]}</option>`).join("");
  if (!EDITV.length) { $("iFile").disabled = true; $("msgImp").textContent = "Seu acesso é só de leitura."; }

  /* ---------- carga ---------- */
  async function carregarTitulos() {
    const out = [];
    for (let i = 0; ; i += 1000) {
      const { data, error } = await sb.from("titulos_pagar").select("vencimento,empresa,seg_pai,tipo_doc,fornecedor,referencia,valor,observacao").order("vencimento").order("id").range(i, i + 999);
      if (error) throw error;
      out.push(...data);
      if (data.length < 1000) break;
    }
    RR = out.map((t) => ({ v: t.vencimento, e: t.empresa, s: t.seg_pai || "", d: t.tipo_doc || "", f: t.fornecedor || "", r: t.referencia || "", x: +t.valor, o: t.observacao || "" }));
  }
  async function carregarSaldos() {
    const [s, c, l, y, n] = await Promise.all([
      sb.from("saldos_bancarios").select("*"), sb.from("caixas_internos").select("*"), sb.from("limites").select("*"),
      sb.from("sincronizacoes").select("tabela,em,ok").order("em", { ascending: false }).limit(10), sb.rpc("nomes_usuarios"),
    ]);
    S = {}; SMETA = {}; CX = {}; LIM = {}; LMETA = {};
    for (const r of s.data || []) { (S[r.empresa] = S[r.empresa] || {})[r.banco] = +r.saldo; (SMETA[r.empresa] = SMETA[r.empresa] || {})[r.banco] = r; }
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
    for (const r of a.data || []) APROV[r.area] = r;
  }
  async function tudo() {
    $("baseTxt").textContent = "Carregando dados…";
    try { await Promise.all([carregarTitulos(), carregarSaldos(), carregarLote()]); }
    catch (e) { if (main.isConnected) $("baseTxt").textContent = "Não foi possível carregar os dados: " + (e.message || e); return; }
    if (!main.isConnected) return; // a pessoa já mudou de tela
    renderSaldos(); render();
  }

  /* ---------- cálculos ---------- */
  const emps = () => (fEmp === "ALL" ? EMPV : EMPV.filter((e) => e[0] === fEmp));
  const sal = (e, b) => (b === "Caixa interno" ? +(CX[e]?.saldo || 0) : +(S[e]?.[b] || 0));
  const salTot = (e) => BCO.reduce((a, b) => a + sal(e, b), 0);
  const lim = (e) => +(LIM[e] || 0);
  const vis = (t) => EMPV.some((e) => e[0] === t.e);
  const vencidos = () => RR.filter((t) => vis(t) && !CARD[t.d] && t.v < lote.ini);
  const loteItens = () => RR.filter((t) => vis(t) && !CARD[t.d] && t.v <= lote.fim && (somaVenc || t.v >= lote.ini));
  const cartoes = (per) => RR.filter((t) => vis(t) && CARD[t.d] && (per === "m0" ? t.v < lote.m1 : per === "m1" ? t.v >= lote.m1 && t.v < lote.m2 : t.v >= lote.m2));
  const sumBy = (arr, e) => arr.reduce((a, t) => a + (!e || t.e === e ? t.x : 0), 0);
  const nm = (id) => NOMES[id] || "";

  function needs() {
    const L = loteItens(), C = cartoes("m0"), n = {};
    for (const [k] of EMPV) n[k] = { "Itaú": sumBy(L, k), "Bradesco": C.filter((t) => t.e === k && t.d !== "CI").reduce((a, t) => a + t.x, 0), "Inter": C.filter((t) => t.e === k && t.d === "CI").reduce((a, t) => a + t.x, 0) };
    return n;
  }

  /* ---------- render ---------- */
  function render() {
    $("loteTxt").textContent = lote.label + (somaVenc ? " + vencidos em aberto" : "");
    $("baseTxt").textContent = RR.length ? `Base: ${RR.length} títulos em aberto do Volpe${SYNC ? ", atualizados em " + when(SYNC.em) : ""}.` : "Nenhum título carregado.";
    const E = emps(), L = loteItens(), C = cartoes("m0");
    const inE = (t) => E.some(([k]) => k === t.e);
    const fun = L.filter((t) => inE(t) && t.s === PESSOAL).reduce((s, t) => s + t.x, 0);
    const dem = L.filter((t) => inE(t) && t.s !== PESSOAL).reduce((s, t) => s + t.x, 0);
    const imp = L.filter((t) => inE(t) && IMP.includes(t.s)).reduce((s, t) => s + t.x, 0);
    const crt = C.filter(inE).reduce((s, t) => s + t.x, 0);
    $("kFun").textContent = fmt(fun); $("kDem").textContent = fmt(dem); $("kImp").textContent = imp ? `inclui impostos ${brl(imp)}` : ""; $("kCart").textContent = fmt(crt);
    const al = $("alerta"); al.style.display = fun > 0 ? "block" : "none";
    al.textContent = `Lembrete: salários ficam em outra área do app Itaú · Funcionários ${brl(fun)} · aprovar na área de funcionários`;
    const rws = E.map(([k, n]) => { const s = salTot(k), p = sumBy(L, k), c = sumBy(C, k), l = lim(k), sf = s - p - c; return { k, n, s, p, c, l, sf, apos: sf + l }; });
    const T = rws.reduce((a, r) => { for (const x of ["s", "p", "c", "l", "sf", "apos"]) a[x] += r[x]; return a; }, { s: 0, p: 0, c: 0, l: 0, sf: 0, apos: 0 });
    $("kFalta").textContent = mil(T.apos); $("kFalta").className = "num " + (T.apos < 0 ? "neg" : "pos");
    const mx = Math.max(1, ...rws.map((r) => Math.max(Math.max(r.s, 0) + r.l, r.p + r.c)));
    $("cov").innerHTML = rws.map((r) => {
      const sw = (Math.max(r.s, 0) / mx) * 100, lw = (r.l / mx) * 100, nw = ((r.p + r.c) / mx) * 100;
      return `<div class="row"><div><b>${esc(r.n)}</b><div class="mute">precisa ${brl(r.p + r.c)}</div></div>
      <div class="track"><div class="seg" style="left:0;width:${sw}%;background:var(--bar)"></div><div class="seg" style="left:${sw}%;width:${lw}%;background:var(--lim)"></div><div class="need" style="left:calc(${Math.min(nw, 99.5)}% - 1px)"></div></div>
      <div class="res ${r.apos < 0 ? "neg" : "pos"}">${r.apos < 0 ? "Falta " : "Sobra "}${brl(Math.abs(r.apos))}</div></div>`;
    }).join("");
    const td = (v) => `<td class="${v < 0 ? "neg" : ""}">${fmt(v)}</td>`;
    $("tCov").innerHTML = `<thead><tr><th>Empresa</th><th>Saldo</th><th>A pagar lote</th><th>Cartões do mês</th><th>Sobra/falta lote</th><th>Limite</th><th>Após limite</th></tr></thead><tbody>` +
      rws.map((r) => `<tr><td>${esc(r.n)}</td>${td(r.s)}${td(r.p)}<td><button class="link" data-card="${r.k}">${fmt(r.c)}</button></td>${td(r.sf)}${td(r.l)}${td(r.apos)}</tr>`).join("") +
      `</tbody><tfoot><tr><td>Total</td>${td(T.s)}${td(T.p)}<td><button class="link" data-card="ALL">${fmt(T.c)}</button></td>${td(T.sf)}${td(T.l)}${td(T.apos)}</tr></tfoot>`;
    renderVenc(); renderAreas(); renderSug(); renderHist();
    if ($("ov").classList.contains("on")) renderCards();
  }

  /* ---------- vencidos ---------- */
  function renderVenc() {
    const E = emps(), V = vencidos().filter((t) => E.some(([k]) => k === t.e));
    $("secVenc").style.display = V.length ? "" : "none";
    if (!V.length) return;
    const grupos = [["Funcionários", V.filter((t) => t.s === PESSOAL)], ["Demais pagamentos", V.filter((t) => t.s !== PESSOAL)]].filter((g) => g[1].length);
    $("tVenc").innerHTML = `<thead><tr><th></th>${E.map((e) => `<th>${short(e[0])}</th>`).join("")}<th>Total</th></tr></thead><tbody>` +
      grupos.map(([g, it]) => `<tr><td>${g}</td>${E.map((e) => { const v = sumBy(it, e[0]); return `<td>${v ? fmt(v) : ""}</td>`; }).join("")}<td><b>${fmt(sumBy(it))}</b></td></tr>`).join("") +
      `</tbody><tfoot><tr><td>Total vencido</td>${E.map((e) => `<td>${fmt(sumBy(V, e[0]))}</td>`).join("")}<td class="neg">${fmt(sumBy(V))}</td></tr></tfoot>`;
    $("vSum").textContent = `Ver os ${V.length} títulos vencidos`;
    $("tVencLista").innerHTML = `<thead><tr><th>Venc.</th><th>Empresa</th><th class="l">Fornecedor</th><th class="l">Referência</th><th class="l">Segmento</th><th>Valor</th></tr></thead><tbody>` +
      V.slice().sort((x, y) => x.v.localeCompare(y.v) || y.x - x.x).map((t) => `<tr title="${esc(t.o)}"><td>${dmy(t.v)}</td><td class="l">${short(t.e)}</td><td class="wrapcell">${esc(t.f)}</td><td class="wrapcell">${esc(t.r)}</td><td class="l">${esc(t.s)}</td><td>${fmt(t.x)}</td></tr>`).join("") + `</tbody>`;
  }
  $("cVenc").onchange = (e) => { somaVenc = e.target.checked; render(); };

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
    $("semCob").textContent = rest.length ? "Sem saldo para cobrir (vai usar limite ou adiar): " + rest.map((d) => `${short(d.e)} · ${d.b} ${brl(d.v)}`).join(" · ") : "";
    if (EDITV.length && !$("mDe")) {
      const contas = EDITV.flatMap(([k]) => BANCOS_DIG.map((b) => `<option value="${k}|${b}">${short(k)} · ${b}</option>`)).join("");
      $("manual").innerHTML = `<h3 style="margin:22px 0 0">Registrar outra transferência</h3><div class="mform">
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
    const agora = new Date().toISOString();
    const { error: e2 } = await sb.from("saldos_bancarios").upsert([
      { empresa: de.e, banco: de.b, saldo: sal(de.e, de.b) - v, atualizado_por: ctx.user.id, atualizado_em: agora },
      { empresa: para.e, banco: para.b, saldo: sal(para.e, para.b) + v, atualizado_por: ctx.user.id, atualizado_em: agora },
    ]);
    if (e2) tMsg("Transferência registrada, mas os saldos não foram atualizados: " + e2.message, true);
    else tMsg(`Registrado: ${short(de.e)} · ${de.b} → ${short(para.e)} · ${para.b} ${brl(v)}. Saldos atualizados.`);
    await Promise.all([carregarSaldos(), carregarLote()]); renderSaldos(); render(); return true;
  }
  $("sugs").addEventListener("click", (e) => { const i = e.target.dataset.reg; if (i === undefined) return; const t = sugList[i]; e.target.disabled = true; registrar(t.de, t.para, parse($("sugs").querySelector(`input[data-i="${i}"]`).value)); });
  function renderHist() {
    if (!TRANS.length) { $("tHist").innerHTML = `<tbody><tr><td class="mute">Nenhuma transferência registrada neste lote.</td></tr></tbody>`; return; }
    $("tHist").innerHTML = `<thead><tr><th>Quando</th><th>De</th><th>Para</th><th>Valor</th><th>Quem</th><th>Obs.</th></tr></thead><tbody>` +
      TRANS.map((t) => `<tr><td>${when(t.feito_em)}</td><td class="l">${esc(short(t.de_empresa) + " · " + t.de_banco)}</td><td class="l">${esc(short(t.para_empresa) + " · " + t.para_banco)}${t.de_empresa !== t.para_empresa ? ' <span class="tag hot">DIV ENTRE UND</span>' : ""}</td><td>${fmt(t.valor)}</td><td class="l">${esc(nm(t.feito_por) || "–")}</td><td class="wrapcell">${esc(t.observacao)}</td></tr>`).join("") + `</tbody>`;
  }

  /* ---------- saldos ---------- */
  function renderSaldos() {
    const cxTip = (e) => (e === "LAB" ? "Caixa do LAB fica somado em Fortaleza" : `Volpe ${CX[e]?.conta || ""} · último movimento ${dmy(CX[e]?.ultimo_movimento)}`);
    const cell = (k, b) => {
      if (b === "Caixa interno") return `<td><input value="${fmt(sal(k, b))}" disabled title="${esc(cxTip(k))}" aria-label="Caixa interno ${esc(k)}"></td>`;
      const has = S[k] && b in S[k];
      return `<td><input inputmode="decimal" data-e="${k}" data-b="${b}" value="${has ? fmt(S[k][b]) : ""}" placeholder="0,00" aria-label="${esc(empName(k))} ${b}" ${edit(k) ? "" : "disabled"}></td>`;
    };
    $("tSaldo").innerHTML = `<thead><tr><th>Empresa</th>${BCO.map((b) => `<th>${b}</th>`).join("")}<th>Limite</th><th>Total</th></tr></thead><tbody>` +
      EMPV.map(([k, n]) => `<tr><td>${esc(short(k))}</td>${BCO.map((b) => cell(k, b)).join("")}<td><input inputmode="decimal" data-e="${k}" data-l="1" value="${k in LIM ? fmt(lim(k)) : ""}" placeholder="0,00" aria-label="${esc(n)} limite" ${ctx.perfil.admin ? "" : "disabled title='Só a administradora altera limites'"}></td><td class="${salTot(k) < 0 ? "neg" : ""}"><b>${fmt(salTot(k))}</b></td></tr>`).join("") + `</tbody>`;
    let ult = null; for (const e in SMETA) for (const b in SMETA[e]) { const r = SMETA[e][b]; if (!ult || r.atualizado_em > ult.atualizado_em) ult = r; }
    const cxEm = Object.values(CX)[0]?.sincronizado_em;
    $("saldoInfo").textContent = (ult ? `Bancos atualizados ${nm(ult.atualizado_por) ? "por " + nm(ult.atualizado_por) + " " : ""}em ${when(ult.atualizado_em)}` : "Nenhum saldo lançado ainda.") + (cxEm ? ` · Caixas internos lidos do Volpe em ${when(cxEm)} (LAB somado em Fortaleza)` : "");
    $("saldoBar").innerHTML = editAlgum ? `<button class="pri" id="btnSalvar">Salvar saldos</button><span class="mute" id="saveMsg"></span>` : `<span class="mute">Seu acesso é só de leitura.</span>`;
    if (editAlgum) $("btnSalvar").onclick = salvarSaldos;
  }
  $("tSaldo").addEventListener("change", () => {
    for (const i of $("tSaldo").querySelectorAll("input:not(:disabled)")) { const e = i.dataset.e; if (i.dataset.l) { if (i.value.trim() !== "") LIM[e] = parse(i.value); } else if (i.value.trim() !== "") (S[e] = S[e] || {})[i.dataset.b] = parse(i.value); }
    render(); const m = $("saveMsg"); if (m) m.textContent = "Alterações ainda não salvas.";
  });
  async function salvarSaldos() {
    const agora = new Date().toISOString(), rows = [], lims = [];
    for (const i of $("tSaldo").querySelectorAll("input:not(:disabled)")) {
      if (i.value.trim() === "") continue; const e = i.dataset.e;
      if (i.dataset.l) lims.push({ empresa: e, valor: parse(i.value), atualizado_por: ctx.user.id, atualizado_em: agora });
      else { const v = parse(i.value); if (SMETA[e]?.[i.dataset.b] && +SMETA[e][i.dataset.b].saldo === v) continue; rows.push({ empresa: e, banco: i.dataset.b, saldo: v, atualizado_por: ctx.user.id, atualizado_em: agora }); }
    }
    $("saveMsg").textContent = "Salvando…";
    const r1 = rows.length ? await sb.from("saldos_bancarios").upsert(rows) : {};
    const r2 = lims.length ? await sb.from("limites").upsert(lims) : {};
    const err = r1.error || r2.error;
    await carregarSaldos(); renderSaldos(); render();
    $("saveMsg").textContent = err ? "Não foi possível salvar: " + err.message : "Saldos salvos para toda a equipe.";
  }
  $("iFile").onchange = async (ev) => {
    const f = ev.target.files[0]; if (!f) return; const m = $("msgImp");
    if (!window.XLSX) { m.textContent = "Leitor de Excel não carregou. Recarregue a página."; return; }
    try {
      const wb = XLSX.read(await f.arrayBuffer()); const rr = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: "" });
      let hr = -1, col = -1; for (let r = 0; r < Math.min(rr.length, 60) && col < 0; r++) rr[r].forEach((c, i) => { if (col < 0 && /saldo/i.test(String(c))) { hr = r; col = i; } });
      if (col < 0) { m.textContent = "Não encontrei uma coluna “Saldo” neste extrato."; return; }
      let last = null; for (let r = hr + 1; r < rr.length; r++) { const c = rr[r][col]; if (String(c).trim() !== "" && !isNaN(parse(c))) last = parse(c); }
      if (last === null) { m.textContent = "Achei a coluna de saldo, mas sem valores."; return; }
      const e = $("iEmp").value, b = $("iBco").value, inp = $("tSaldo").querySelector(`input[data-e="${e}"][data-b="${b}"]`);
      inp.value = fmt(last); inp.dispatchEvent(new Event("change", { bubbles: true }));
      m.textContent = `Último saldo: ${brl(last)} → ${short(e)} / ${b}. Confira e clique em “Salvar saldos”.`;
    } catch (err) { m.textContent = "Não consegui ler este arquivo."; }
    ev.target.value = "";
  };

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
        <details class="v"><summary class="mute">Ver os ${itens.length} títulos</summary><div class="scroll"><table class="tit"><thead><tr><th>Venc.</th><th>Empresa</th><th class="l">Fornecedor</th><th class="l">Referência</th><th class="l">Segmento</th><th>Valor</th></tr></thead><tbody>${
          itens.slice().sort((x, y) => x.v.localeCompare(y.v) || y.x - x.x).map((t) => `<tr title="${esc(t.o)}"><td>${dmy(t.v)}</td><td class="l">${short(t.e)}</td><td class="wrapcell">${esc(t.f)}</td><td class="wrapcell">${esc(t.r)}</td><td class="l">${esc(t.s)}</td><td>${fmt(t.x)}</td></tr>`).join("")}</tbody></table></div></details></div>`;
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
    $("cTot").textContent = `${cEmp === "ALL" ? "Todas as empresas" : empName(cEmp)} · total ${brl(sumBy(C))}`;
    if (!C.length) { $("cVenc").innerHTML = $("cSeg").innerHTML = `<tbody><tr><td class="mute">Nenhuma fatura neste período.</td></tr></tbody>`; return; }
    const datas = [...new Set(C.map((t) => t.v))].sort();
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
  $("cClose").onclick = () => $("ov").classList.remove("on");
  $("ov").addEventListener("click", (e) => { if (e.target.id === "ov") $("ov").classList.remove("on"); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") $("ov")?.classList.remove("on"); });
  $("cPer").addEventListener("click", (e) => { const p = e.target.dataset.p; if (!p) return; cPer = p; for (const b of $("cPer").children) b.setAttribute("aria-pressed", b.dataset.p === p); renderCards(); });

  /* ---------- filtros ---------- */
  $("fLote").onchange = async (e) => { lote = LOTES.out.find((l) => l.key === e.target.value) || LOTES.atual; await carregarLote(); if (main.isConnected) render(); };
  $("fEmp").onchange = (e) => { fEmp = e.target.value; render(); };
  $("bAtual").onclick = tudo;

  await tudo();
}
