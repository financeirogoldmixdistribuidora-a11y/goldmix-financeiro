import { sb, ctx, podeVer, VER_COMO } from "./app.js?v=20261217162249";
import { $, esc, fmt, brl, ymd, dmy } from "./util.js?v=20261217162249";

/* Atividades do financeiro (SQL 50): quanto cada pessoa lança e baixa no Volpe, mês a mês, e o que faz aqui no sistema.
   Volpe: atividades_volpe (o servidor grava a cada 2 h). Sistema: atividades_sistema() (OS, cobranças, pedidos dos diretores).
   Visível para o financeiro e os diretores (módulo "atividades"). A administradora escolhe quem aparece (botão Equipe). */

const MES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const nomeMes = (m) => `${MES[+m.slice(5, 7) - 1]}/${m.slice(2, 4)}`;
// cores bem diferentes entre si; cada pessoa mantém a mesma cor ao trocar filtro/indicador
const CORES = ["#1f2a6b", "#ea580c", "#0d9488", "#9333ea", "#ca8a04", "#db2777", "#0284c7", "#65a30d"];
const COR_DE = new Map();
const corDe = (k) => { if (!COR_DE.has(k)) COR_DE.set(k, CORES[COR_DE.size % CORES.length]); return COR_DE.get(k); };
const EMPS = [["", "Todas"], ["FOR", "Fortaleza"], ["BEL", "Belém"], ["NAT", "Natal"], ["LAB", "NextLab"]];
// colunas do painel (ordem da tabela): [chave, título, explicação]
const IND = [
  ["lanc_pagar", "Contas a pagar lançadas", "títulos a pagar incluídos no Volpe"],
  ["lanc_receber", "Contas a receber lançadas", "títulos a receber incluídos à mão (sem as vendas do PDV)"],
  ["lanc_banco", "Movimentos bancários", "lançamentos avulsos no banco (tarifas, rendimentos, ajustes)"],
  ["transf", "Transferências", "transferências entre contas"],
  ["lanc_pdv", "Importação do PDV", "títulos que vieram dos caixas das lojas"],
  ["baixa_pagar", "Baixas de pagamentos", "pagamentos baixados no Volpe"],
  ["baixa_receber", "Baixas de recebimentos", "recebimentos baixados (boletos, cartões, depósitos)"],
  ["baixa_cancelada", "Baixas estornadas", "baixas canceladas (retrabalho)"],
  ["os_volpe", "OS lançadas no Volpe", "solicitações deste sistema marcadas como lançadas no Volpe"],
  ["os_banco", "OS pagas no banco", "solicitações marcadas como lançadas no banco"],
  ["cobranca", "Cobranças registradas", "WhatsApp, ligações e previsões no Contas a receber"],
  ["comentario", "Pedidos dos diretores feitos", "comentários dos diretores marcados como executados"],
];
const CURTO = { lanc_pagar: "A pagar", lanc_receber: "A receber", lanc_banco: "Banco", transf: "Transf.", lanc_pdv: "PDV", baixa_pagar: "Pagamentos", baixa_receber: "Recebim.", baixa_cancelada: "Estornos", os_volpe: "OS no Volpe", os_banco: "OS no banco", cobranca: "Cobranças", comentario: "Pedidos dir." };
const GRUPO = { lanc_pagar: "Lançamentos no Volpe", lanc_receber: "Lançamentos no Volpe", lanc_banco: "Lançamentos no Volpe", transf: "Lançamentos no Volpe", lanc_pdv: "Lançamentos no Volpe", baixa_pagar: "Baixas no Volpe", baixa_receber: "Baixas no Volpe", baixa_cancelada: "Baixas no Volpe", os_volpe: "No sistema", os_banco: "No sistema", cobranca: "No sistema", comentario: "No sistema" };
const PRAZO = [["d0", "No dia", "#15803d"], ["d1", "Dia útil seguinte", "#65a30d"], ["d3", "2 a 3 dias úteis", "#d97706"], ["dx", "Mais de 3 dias úteis", "#b91c1c"]];
const SOMA_ACOES = ["lanc_pagar", "lanc_receber", "lanc_banco", "transf", "baixa_pagar", "baixa_receber", "os_volpe", "os_banco", "cobranca", "comentario"]; // sem PDV (importação em lote) e sem estornos

export const veAtividades = () => podeVer("atividades");

export async function telaAtividades(main) {
  const hoje = new Date(), mesAtual = ymd(new Date(hoje.getFullYear(), hoje.getMonth(), 1));
  const mesesAtras = (k) => ymd(new Date(hoje.getFullYear(), hoje.getMonth() - k, 1));
  let V = [], S = [], U = new Map(), EQ = [], NOMES = new Map(), VENC = null;
  let f = { de: mesesAtras(5), ate: mesAtual, emp: "", ind: "lanc_pagar", pes: "" };
  const adm = ctx.perfil.admin && !VER_COMO;

  main.innerHTML = `
<header class="band hero" style="padding-bottom:18px"><div class="wrap">
  <div class="top"><div><h1>Atividades do financeiro</h1><div class="mute">Lançamentos e baixas no Volpe e o que a equipe faz no sistema · mês a mês</div></div>
    <div class="filters">
      <label class="mute">De<br><input type="month" id="aDe" value="${f.de.slice(0, 7)}"></label>
      <label class="mute">Até<br><input type="month" id="aAte" value="${f.ate.slice(0, 7)}"></label>
      <label class="mute">Unidade<br><select id="aEmp">${EMPS.map(([k, n]) => `<option value="${k}">${n}</option>`).join("")}</select></label>
      ${adm ? '<label class="mute"><br><button type="button" id="aEq">Equipe…</button></label>' : ""}
    </div></div>
  <div class="kpis kpis5" id="aKpis"></div>
  <div class="mute" id="aInfo" style="margin-top:10px">Carregando…</div>
</div></header>
<section class="band"><div class="wrap">
  <div class="card"><div class="ahead" style="margin:0 0 6px"><h2 style="margin:0">Por pessoa</h2><span class="mute">total no período · clique numa pessoa para ver mês a mês</span></div>
    <div class="scroll"><table id="aTab" class="ativT"></table></div>
    <div class="bar" style="justify-content:flex-end"><button type="button" data-exp id="aExp">Exportar Excel</button></div></div>
  <div class="card" style="margin-top:16px"><div class="ahead" style="margin:0 0 6px"><h2 style="margin:0">Evolução mês a mês</h2>
    <label class="mute">Indicador <select id="aInd">${IND.map(([k, n]) => `<option value="${k}" ${k === f.ind ? "selected" : ""}>${n}</option>`).join("")}<option value="acoes">Total de ações (sem PDV)</option></select></label></div>
    <div id="aGraf"></div><div class="leg" id="aLeg"></div></div>
  <div class="card" style="margin-top:16px"><div class="ahead" style="margin:0 0 6px"><h2 style="margin:0">Prazo das baixas de pagamentos</h2><span class="mute">dias úteis entre a data do pagamento e o registro da baixa no Volpe</span></div>
    <div id="aPrazo"></div><div class="leg">${PRAZO.map(([, n, c]) => `<span><i style="background:${c}"></i>${n}</span>`).join("")}</div></div>
  <div class="card" style="margin-top:16px" id="aPend"></div>
  <div class="card" style="margin-top:16px"><h3 style="margin:0 0 6px">Como ler</h3>
    <ul class="mute" style="margin:0;padding-left:20px;line-height:1.7">
      ${IND.map(([, n, d]) => `<li><b>${n}</b>: ${d}.</li>`).join("")}
      <li><b>Baixa em dia</b>: registrada no Volpe até o dia útil seguinte ao pagamento.</li>
      <li>Os números do Volpe são atualizados a cada 2 horas (ou no botão ↻ Atualizar agora). A conciliação bancária entra quando tivermos o sistema de conciliação.</li>
    </ul></div>
</div></section>
<div class="ov" id="aOv"><div class="pane" id="aPane" role="dialog" aria-modal="true" aria-labelledby="aPaneT"></div></div>`;

  /* ---------- carga ---------- */
  async function pagina(tab, cols, filtro) {
    const out = [];
    for (let i = 0; ; i += 1000) {
      let q = sb.from(tab).select(cols).range(i, i + 999); if (filtro) q = filtro(q);
      const { data, error } = await q; if (error) throw error;
      out.push(...data); if (data.length < 1000) break;
    }
    return out;
  }
  async function carregar() {
    const ini = mesesAtras(24);
    const [v, u, e, s, n] = await Promise.all([
      pagina("atividades_volpe", "mes,usuario,metrica,empresa,qtd,valor,sincronizado_em", (q) => q.gte("mes", ini).order("mes")),
      pagina("atividades_usuarios", "id,login,nome"),
      pagina("atividades_equipe", "volpe_id,usuario,apelido,ativo"),
      sb.rpc("atividades_sistema", { p_ini: ini }),
      sb.rpc("nomes_usuarios"),
    ]);
    V = v; U = new Map(u.map((x) => [x.id, x])); EQ = e; S = s.data || []; NOMES = new Map((n.data || []).map((x) => [x.id, x.nome]));
    VENC = await sb.from("titulos_pagar").select("empresa,vencimento,valor").lt("vencimento", ymd(hoje)).then((r) => (r.error ? null : r.data), () => null);
  }

  /* ---------- pessoas: usuário do Volpe (+ login do sistema ligado a ele) ---------- */
  const titCase = (s) => String(s || "").toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
  const curto = (nome) => { const w = String(nome || "").trim().split(/\s+/); return titCase(w.length > 1 ? w[0] + " " + w.at(-1) : w[0]); };
  function pessoas() {
    const eq = new Map(EQ.map((x) => [x.volpe_id, x])), porUuid = new Map(EQ.filter((x) => x.usuario).map((x) => [x.usuario, x.volpe_id]));
    const P = new Map(); // chave → {chave, nome, volpe, uuid}
    const add = (k, nome, volpe, uuid) => { if (!P.has(k)) P.set(k, { chave: k, nome, volpe, uuid }); return P.get(k); };
    for (const r of V) {
      const e = eq.get(r.usuario); if (EQ.length && (!e || !e.ativo)) continue;
      const u = U.get(r.usuario); add("v" + r.usuario, e?.apelido || curto(u?.nome || "Usuário " + r.usuario), r.usuario, e?.usuario || null);
    }
    for (const r of S) {
      const vid = porUuid.get(r.usuario);
      if (vid != null) { const e = eq.get(vid); if (!e?.ativo) continue; add("v" + vid, e.apelido || curto(U.get(vid)?.nome), vid, r.usuario); }
      else add("u" + r.usuario, NOMES.get(r.usuario) || "Usuário do sistema", null, r.usuario);
    }
    return P;
  }
  const chaveV = (id) => "v" + id;
  const chaveS = (uuid) => { const e = EQ.find((x) => x.usuario === uuid); return e ? "v" + e.volpe_id : "u" + uuid; };
  const base = (m) => m.replace(/_d[013x]$/, "");
  const noPeriodo = (mes) => mes >= f.de && mes <= f.ate;

  // tabela[pessoa][indicador] (+ prazo das baixas e meses)
  function montar() {
    const P = pessoas(), T = new Map();
    const cel = (k) => { if (!T.has(k)) T.set(k, { tot: {}, prazo: { d0: 0, d1: 0, d3: 0, dx: 0 }, prazoR: { d0: 0, d1: 0, d3: 0, dx: 0 }, mes: {}, horas: {} }); return T.get(k); };
    for (const r of V) {
      if (!noPeriodo(r.mes) || (f.emp && r.empresa !== f.emp)) continue;
      const k = chaveV(r.usuario); if (!P.has(k)) continue;
      const c = cel(k), m = base(r.metrica);
      c.tot[m] = (c.tot[m] || 0) + r.qtd;
      (c.mes[r.mes] = c.mes[r.mes] || {})[m] = (c.mes[r.mes][m] || 0) + r.qtd;
      const fx = (r.metrica.match(/_(d[013x])$/) || [])[1];
      if (fx && m === "baixa_pagar") c.prazo[fx] += r.qtd;
      if (fx && m === "baixa_receber") c.prazoR[fx] += r.qtd;
    }
    if (!f.emp) for (const r of S) { // o sistema não separa por unidade: só aparece com "Todas"
      if (!noPeriodo(r.mes)) continue;
      const k = chaveS(r.usuario); if (!P.has(k)) continue;
      const c = cel(k);
      c.tot[r.metrica] = (c.tot[r.metrica] || 0) + r.qtd;
      (c.mes[r.mes] = c.mes[r.mes] || {})[r.metrica] = (c.mes[r.mes][r.metrica] || 0) + r.qtd;
      if (r.horas != null) (c.horas[r.metrica] = c.horas[r.metrica] || []).push([+r.horas, r.qtd]);
    }
    const acoes = (o) => SOMA_ACOES.reduce((a, k) => a + (o[k] || 0), 0);
    const L = [...T.entries()].map(([k, c]) => ({ ...P.get(k), ...c, acoes: acoes(c.tot) })).filter((x) => x.acoes > 0 || x.tot.lanc_pdv > 0).sort((a, b) => b.acoes - a.acoes);
    return { L, acoes };
  }
  const meses = () => { const out = []; for (let m = f.de; m <= f.ate; ) { out.push(m); const d = new Date(+m.slice(0, 4), +m.slice(5, 7), 1); m = ymd(d); } return out; };
  const emDia = (p) => { const t = p.d0 + p.d1 + p.d3 + p.dx; return t ? (p.d0 + p.d1) / t : NaN; };
  const pct = (v) => (isFinite(v) ? Math.round(v * 100) + "%" : "–");
  const n0 = (v) => (v ? v.toLocaleString("pt-BR") : "–");

  /* ---------- tela ---------- */
  function render() {
    const { L, acoes } = montar(), M = meses();
    const soma = (k) => L.reduce((a, p) => a + (p.tot[k] || 0), 0);
    const pz = L.reduce((a, p) => { for (const k in a) a[k] += p.prazo[k]; return a; }, { d0: 0, d1: 0, d3: 0, dx: 0 });
    const lanc = soma("lanc_pagar") + soma("lanc_receber") + soma("lanc_banco") + soma("transf"), bx = soma("baixa_pagar") + soma("baixa_receber");
    const sist = soma("os_volpe") + soma("os_banco") + soma("cobranca") + soma("comentario");
    const card = (t, v, s, cls = "") => `<div class="card kpi"><div class="mute">${t}</div><div class="num ${cls}">${v}</div><div class="mute">${s}</div></div>`;
    $("aKpis").innerHTML = card("Lançamentos no Volpe", n0(lanc), `${n0(soma("lanc_pagar"))} contas a pagar · ${n0(Math.round(lanc / M.length))}/mês`)
      + card("Baixas no Volpe", n0(bx), `${n0(soma("baixa_pagar"))} pagamentos · ${n0(soma("baixa_receber"))} recebimentos`)
      + card("Baixas de pagamento em dia", pct(emDia(pz)), "até o dia útil seguinte", isFinite(emDia(pz)) && emDia(pz) < 0.7 ? "warn" : "")
      + card("Baixas estornadas", n0(soma("baixa_cancelada")), bx ? `${pct(soma("baixa_cancelada") / bx)} das baixas` : "retrabalho")
      + card("Ações no sistema", n0(sist), `${n0(soma("os_volpe") + soma("os_banco"))} OS · ${n0(soma("cobranca"))} cobranças`);
    const ult = V.reduce((m, r) => (r.sincronizado_em > (m || "") ? r.sincronizado_em : m), null);
    $("aInfo").innerHTML = `${nomeMes(f.de)} a ${nomeMes(f.ate)}${f.emp ? " · " + EMPS.find((e) => e[0] === f.emp)[1] + " (só Volpe)" : ""} · ${L.length} pessoa${L.length === 1 ? "" : "s"}${ult ? ` · Volpe atualizado em ${new Date(ult).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}` : ""}${!V.length ? ' · <span class="neg">sem dados do Volpe ainda (o servidor precisa da atualização das atividades)</span>' : ""}`;

    const cols = IND.filter(([k]) => soma(k) > 0), C = cols.slice();
    // "Em dia" (prazo das baixas de pagamento) logo depois das colunas de baixas
    if (cols.some(([k]) => k === "baixa_pagar")) { const at = Math.max(...["baixa_pagar", "baixa_receber"].map((k) => C.findIndex((c) => c[0] === k))); C.splice(at + 1, 0, ["_emdia", "Em dia", "baixas de pagamento registradas até o dia útil seguinte"]); }
    const grp = (k) => (k === "_emdia" ? "Baixas no Volpe" : GRUPO[k]);
    const gs = []; for (const c of C) { const g = grp(c[0]); if (gs.length && gs.at(-1)[0] === g) gs.at(-1)[1]++; else gs.push([g, 1]); }
    const celula = (p, k) => (k === "_emdia" ? `<td>${barraPrazo(p.prazo, true)}</td>` : `<td>${n0(p.tot[k])}${tempo(p, k)}</td>`);
    const rodape = (k) => (k === "_emdia" ? `<th>${pct(emDia(pz))}</th>` : `<th>${n0(soma(k))}</th>`);
    $("aTab").innerHTML = `<thead><tr><th></th>${gs.map(([g, n]) => `<th colspan="${n}" class="grp">${g}</th>`).join("")}<th colspan="2"></th></tr>
      <tr><th class="l">Pessoa</th>${C.map(([k, n, d]) => `<th title="${esc(n + ": " + d)}">${k === "_emdia" ? n : CURTO[k]}</th>`).join("")}<th title="soma das ações (sem a importação do PDV e sem estornos)">Total</th><th>Tendência</th></tr></thead><tbody>` +
      (L.map((p) => `<tr data-pes="${p.chave}" style="cursor:pointer"><td class="l"><button type="button" class="link" data-pes="${p.chave}"><b>${esc(p.nome)}</b></button></td>${C.map(([k]) => celula(p, k)).join("")}
        <td><b>${n0(p.acoes)}</b></td><td>${spark(M.map((m) => acoes(p.mes[m] || {})))}</td></tr>`).join("")
        || `<tr><td class="mute l" colspan="${C.length + 3}">Nenhuma atividade no período.</td></tr>`) +
      `</tbody>${L.length > 1 ? `<tfoot><tr><th class="l">Total</th>${C.map(([k]) => rodape(k)).join("")}<th>${n0(L.reduce((a, p) => a + p.acoes, 0))}</th><th></th></tr></tfoot>` : ""}`;

    // gráfico: uma linha por pessoa
    const val = (p, m) => (f.ind === "acoes" ? acoes(p.mes[m] || {}) : (p.mes[m] || {})[f.ind] || 0);
    const LG = L.filter((p) => M.some((m) => val(p, m) > 0)).slice(0, CORES.length);
    for (const p of L) corDe(p.chave); // ordem de quem mais faz: cor fixa por pessoa
    $("aGraf").innerHTML = linhas(M, LG.map((p) => ({ nome: p.nome, cor: corDe(p.chave), v: M.map((m) => val(p, m)) })));
    $("aLeg").innerHTML = LG.map((p) => `<span><i style="background:${corDe(p.chave)}"></i>${esc(p.nome)}</span>`).join("") || '<span class="mute">Sem movimento nesse indicador.</span>';
    // prazo das baixas por pessoa
    const LP = L.filter((p) => p.prazo.d0 + p.prazo.d1 + p.prazo.d3 + p.prazo.dx > 0);
    $("aPrazo").innerHTML = LP.map((p) => `<div style="display:grid;grid-template-columns:160px 1fr 70px;gap:10px;align-items:center;margin:6px 0"><span>${esc(p.nome)}</span>${barraPrazo(p.prazo)}<span class="mute" style="text-align:right">${n0(p.prazo.d0 + p.prazo.d1 + p.prazo.d3 + p.prazo.dx)}</span></div>`).join("") || '<p class="mute">Nenhuma baixa de pagamento no período.</p>';
    pendencias();
  }
  function tempo(p, k) {
    const h = p.horas[k]; if (!h || !h.length) return "";
    const q = h.reduce((a, x) => a + x[1], 0), med = h.reduce((a, x) => a + x[0] * x[1], 0) / q;
    return `<div class="mute" style="font-size:11px" title="tempo médio desde a aprovação/abertura">~${med < 24 ? Math.round(med) + " h" : (med / 24).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + " d"}</div>`;
  }
  function barraPrazo(p, mini) {
    const t = p.d0 + p.d1 + p.d3 + p.dx; if (!t) return '<span class="mute">–</span>';
    const segs = PRAZO.map(([k, n, c]) => (p[k] ? `<i style="width:${(p[k] / t) * 100}%;background:${c}" title="${n}: ${p[k]} (${pct(p[k] / t)})"></i>` : "")).join("");
    return mini ? `<div style="min-width:90px"><b>${pct(emDia(p))}</b><div class="pbar stack" style="margin-top:3px">${segs}</div></div>` : `<div class="pbar stack" style="height:14px">${segs}</div>`;
  }
  function spark(vs) {
    const W = 90, H = 24, mx = Math.max(...vs, 1);
    const pts = vs.map((v, i) => `${(i * (W - 4)) / Math.max(1, vs.length - 1) + 2},${H - 2 - (v / mx) * (H - 6)}`).join(" ");
    return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="var(--navy)" stroke-width="1.6"/></svg>`;
  }
  function linhas(M, series) {
    if (!series.length) return "";
    const W = 760, H = 230, pl = 44, pr = 26, pt = 12, pb = 28, mx = Math.max(...series.flatMap((s) => s.v), 1);
    const x = (i) => pl + (i * (W - pl - pr)) / Math.max(1, M.length - 1), y = (v) => pt + (1 - v / mx) * (H - pt - pb);
    let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Evolução mês a mês">`;
    for (const g of [0, 0.5, 1]) s += `<line x1="${pl}" x2="${W - pr}" y1="${y(mx * g)}" y2="${y(mx * g)}" stroke="#e5e7ef"/><text x="${pl - 6}" y="${y(mx * g) + 4}" text-anchor="end" font-size="11" fill="#5b5f6b">${Math.round(mx * g).toLocaleString("pt-BR")}</text>`;
    M.forEach((m, i) => { s += `<text x="${x(i)}" y="${H - 8}" text-anchor="middle" font-size="11" fill="#5b5f6b">${nomeMes(m)}</text>`; });
    for (const se of series) {
      s += `<polyline points="${se.v.map((v, i) => `${x(i)},${y(v)}`).join(" ")}" fill="none" stroke="${se.cor}" stroke-width="2.2"/>`;
      se.v.forEach((v, i) => { s += `<circle cx="${x(i)}" cy="${y(v)}" r="3.2" fill="${se.cor}"><title>${esc(se.nome)} · ${nomeMes(M[i])}: ${v.toLocaleString("pt-BR")}</title></circle>`; });
    }
    return s + "</svg>";
  }
  function pendencias() {
    if (!VENC) { $("aPend").innerHTML = '<h3 style="margin:0">Pendências agora</h3><p class="mute">Para ver os títulos vencidos sem baixa, é preciso ter acesso a Contas a pagar.</p>'; return; }
    const L = VENC.filter((t) => !f.emp || t.empresa === f.emp), ha = (d) => (hoje - new Date(d + "T12:00:00")) / 864e5;
    const fx = [["até 3 dias", (d) => d <= 3], ["4 a 15 dias", (d) => d > 3 && d <= 15], ["mais de 15 dias", (d) => d > 15]];
    $("aPend").innerHTML = `<h3 style="margin:0 0 6px">Pendências agora: títulos a pagar vencidos e ainda sem baixa no Volpe</h3>
      <p class="mute" style="margin:0 0 8px">Ou já foram pagos e falta baixar, ou estão atrasados de verdade. Detalhe em Contas a pagar.</p>
      <div class="kpis" style="margin-top:0">${fx.map(([n, t]) => { const S = L.filter((x) => t(ha(x.vencimento))); return `<div class="card kpi"><div class="mute">Vencidos há ${n}</div><div class="num ${S.length && n !== "até 3 dias" ? "neg" : ""}">${S.length}</div><div class="mute">${brl(S.reduce((a, x) => a + +x.valor, 0))}</div></div>`; }).join("")}
      <div class="card kpi"><div class="mute">Total vencido</div><div class="num">${L.length}</div><div class="mute">${brl(L.reduce((a, x) => a + +x.valor, 0))}</div></div></div>`;
  }

  /* ---------- pessoa: mês a mês ---------- */
  function abrirPessoa(k) {
    const { L, acoes } = montar(), p = L.find((x) => x.chave === k); if (!p) return;
    const M = meses(), cols = IND.filter(([c]) => M.some((m) => (p.mes[m] || {})[c]));
    $("aOv").classList.add("on");
    $("aPane").innerHTML = `<div class="ahead"><h2 id="aPaneT">${esc(p.nome)}</h2><button type="button" id="aFechar">Fechar</button></div>
      <p class="mute">${p.volpe != null ? `Volpe: ${esc(U.get(p.volpe)?.login || p.volpe)}` : "Só no sistema"}${p.uuid ? ` · sistema: ${esc(NOMES.get(p.uuid) || "")}` : ""}</p>
      <div class="scroll"><table class="nosort"><thead><tr><th class="l">Mês</th>${cols.map(([, n]) => `<th>${n}</th>`).join("")}<th>Total de ações</th></tr></thead><tbody>
      ${M.slice().reverse().map((m) => `<tr><td class="l">${nomeMes(m)}</td>${cols.map(([c]) => `<td>${n0((p.mes[m] || {})[c])}</td>`).join("")}<td><b>${n0(acoes(p.mes[m] || {}))}</b></td></tr>`).join("")}</tbody></table></div>
      ${p.prazo.d0 + p.prazo.d1 + p.prazo.d3 + p.prazo.dx ? `<h3 style="margin-top:16px">Prazo das baixas de pagamentos</h3>${barraPrazo(p.prazo)}<div class="leg">${PRAZO.map(([kk, n, c]) => `<span><i style="background:${c}"></i>${n}: ${n0(p.prazo[kk])}</span>`).join("")}</div>` : ""}
      ${p.prazoR.d0 + p.prazoR.d1 + p.prazoR.d3 + p.prazoR.dx ? `<h3 style="margin-top:16px">Prazo das baixas de recebimentos</h3>${barraPrazo(p.prazoR)}<div class="leg">${PRAZO.map(([kk, n, c]) => `<span><i style="background:${c}"></i>${n}: ${n0(p.prazoR[kk])}</span>`).join("")}</div>` : ""}`;
    $("aFechar").onclick = fechar;
  }

  /* ---------- equipe (administradora) ---------- */
  function abrirEquipe() {
    const ativos = new Map(); for (const r of V) if (r.mes >= mesesAtras(5)) ativos.set(r.usuario, (ativos.get(r.usuario) || 0) + r.qtd);
    const eq = new Map(EQ.map((x) => [x.volpe_id, x]));
    const ids = [...new Set([...ativos.keys(), ...EQ.map((x) => x.volpe_id)])].sort((a, b) => (ativos.get(b) || 0) - (ativos.get(a) || 0));
    const usuarios = [...NOMES].sort((a, b) => a[1].localeCompare(b[1]));
    $("aOv").classList.add("on");
    $("aPane").innerHTML = `<div class="ahead"><h2 id="aPaneT">Equipe do painel</h2><button type="button" id="aFechar">Fechar</button></div>
      <p class="mute">Marque quem aparece no painel. ${EQ.length ? "" : "<b>Hoje aparecem todos os usuários do Volpe com movimento</b> (nada marcado ainda). "}Ligue cada pessoa ao login dela neste sistema para somar as OS e as cobranças feitas aqui.</p>
      <div class="scroll"><table class="nosort"><thead><tr><th>Aparece</th><th class="l">Usuário do Volpe</th><th>Movimentos (6 meses)</th><th class="l">Nome no painel</th><th class="l">Login no sistema</th></tr></thead><tbody>
      ${ids.map((id) => { const e = eq.get(id), u = U.get(id); return `<tr data-vid="${id}"><td><input type="checkbox" data-k="ativo" style="width:18px;height:18px;min-height:0" ${(EQ.length ? e?.ativo : (ativos.get(id) || 0) >= 30) ? "checked" : ""} aria-label="Aparece"></td><td class="l wrapcell">${esc(curto(u?.nome) || id)}<div class="mute" style="font-size:12px">${esc(u?.login || "")}</div></td><td>${n0(ativos.get(id))}</td>
        <td class="l"><input data-k="apelido" maxlength="40" value="${esc(e?.apelido || "")}" placeholder="${esc(curto(u?.nome))}" style="width:130px"></td>
        <td class="l"><select data-k="usuario"><option value="">—</option>${usuarios.map(([uid, n]) => `<option value="${uid}" ${e?.usuario === uid ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></td></tr>`; }).join("")}</tbody></table></div>
      <div class="bar"><button type="button" class="pri" id="eqSalvar">Salvar equipe</button><span class="msg" id="eqMsg"></span></div>`;
    $("aFechar").onclick = fechar;
    $("eqSalvar").onclick = async () => {
      const rows = [...$("aPane").querySelectorAll("tr[data-vid]")].map((tr) => ({ volpe_id: +tr.dataset.vid, ativo: tr.querySelector('[data-k="ativo"]').checked, apelido: tr.querySelector('[data-k="apelido"]').value.trim() || null, usuario: tr.querySelector('[data-k="usuario"]').value || null, atualizado_em: new Date().toISOString() }));
      const { error } = await sb.from("atividades_equipe").upsert(rows, { onConflict: "volpe_id" });
      const m = $("eqMsg"); if (error) { m.className = "msg err"; m.textContent = error.message; return; }
      await carregar(); render(); fechar();
    };
  }

  function exportar() {
    const { L } = montar();
    const lin = L.map((p) => Object.assign({ Pessoa: p.nome }, Object.fromEntries(IND.map(([k, n]) => [n, p.tot[k] || 0])), { "Baixas de pagamento em dia (%)": isFinite(emDia(p.prazo)) ? Math.round(emDia(p.prazo) * 100) : "", "Total de ações": p.acoes }));
    const mes = L.flatMap((p) => meses().map((m) => Object.assign({ Pessoa: p.nome, Mês: m.slice(0, 7) }, Object.fromEntries(IND.map(([k, n]) => [n, (p.mes[m] || {})[k] || 0])))));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(lin.length ? lin : [{ Aviso: "Sem dados" }]), "Por pessoa");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(mes.length ? mes : [{ Aviso: "Sem dados" }]), "Mês a mês");
    XLSX.writeFile(wb, `Atividades financeiro ${f.de.slice(0, 7)} a ${f.ate.slice(0, 7)}.xlsx`);
  }

  /* ---------- eventos ---------- */
  const fechar = () => $("aOv").classList.remove("on");
  const mesDe = (v) => (v ? v + "-01" : null);
  $("aDe").onchange = (e) => { f.de = mesDe(e.target.value) || mesesAtras(5); if (f.de > f.ate) f.ate = f.de; render(); };
  $("aAte").onchange = (e) => { f.ate = mesDe(e.target.value) || mesAtual; if (f.ate < f.de) f.de = f.ate; render(); };
  $("aEmp").onchange = (e) => { f.emp = e.target.value; render(); };
  $("aInd").onchange = (e) => { f.ind = e.target.value; render(); };
  if ($("aEq")) $("aEq").onclick = abrirEquipe;
  $("aExp").onclick = exportar;
  main.addEventListener("click", (e) => { const r = e.target.closest("#aTab [data-pes]"); if (r) abrirPessoa(r.dataset.pes); });
  $("aOv").addEventListener("click", (e) => { if (e.target.id === "aOv") fechar(); });
  document.addEventListener("keydown", function k(e) { if (!main.isConnected) return document.removeEventListener("keydown", k); if (e.key === "Escape") fechar(); });

  try { await carregar(); render(); }
  catch (e) { $("aInfo").innerHTML = /atividades/i.test(e.message || "") ? '<span class="neg">Falta rodar o SQL 50 (atividades) no Supabase.</span>' : `<span class="neg">Erro ao carregar: ${esc(e.message)}</span>`; }
}
