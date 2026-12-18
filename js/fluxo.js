import { sb, ctx, empresasVisiveis, podeEditar } from "./app.js?v=20261218162257";
import { $, esc, fmt, brl, mil, parse, ymd, dmy, short, when, refAgrupada, ehIntercompany } from "./util.js?v=20261218162257";
import { faltaLancar } from "./projetos_calc.js?v=20261218162257";
import { botaoCmt, carregarAbertos } from "./comentarios.js?v=20261218162257";

/* Fluxo de caixa — mesma lógica da página PROJECAO do BI Alfa:
   saldo de hoje + vendas previstas − pagamentos = saldo projetado (por semana ou por mês).
   Vendas previstas = mesmos dias do ano anterior × tendência (últimos 90 dias ÷ mesmos 90 dias do ano anterior);
   sem histórico, média diária dos últimos 90 dias.
   Compras simuladas (tabela simulacoes) entram como saídas extras e recebem um veredito.
   Entradas por RECEBIMENTO (padrão, pedido do Marcelo em dez/2026): da venda prevista, só a parte à vista entra no dia;
   a parte que vira boleto (% de cada empresa nos últimos 90 dias) entra no vencimento (prazo médio), e só o que os clientes
   costumam pagar: % em dia no vencimento, % atrasado alguns dias depois; o resto (inadimplência) não entra.
   Boletos já emitidos e em aberto entram pelo vencimento com as mesmas taxas; boletos vencidos não entram (estão em cobrança). */

const addD = (s, n) => { const d = new Date(s + "T12:00:00"); d.setDate(d.getDate() + n); return ymd(d); };
const addM = (s, n) => { const d = new Date(s + "T12:00:00"), dia = d.getDate(); const r = new Date(d.getFullYear(), d.getMonth() + n, 1, 12); const ult = new Date(r.getFullYear(), r.getMonth() + 1, 0).getDate(); r.setDate(Math.min(dia, ult)); return ymd(r); };
const segunda = (s) => { const d = new Date(s + "T12:00:00"); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return ymd(d); };
const ddmm = (s) => dmy(s).slice(0, 5);
const MES3 = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const nomeMes = (s) => MES3[+s.slice(5, 7) - 1] + "/" + s.slice(2, 4);
const milc = (v) => (Math.abs(v) < 500 ? 0 : v / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 0 }) + " mil";
const STATUS = ["Simulação", "Aprovada - lançar no Volpe", "Lançada no Volpe", "Descartada"];
const conta = (s) => s.ativa && (s.status === "Simulação" || s.status === "Aprovada - lançar no Volpe");
const EXC_PADRAO = ["AR", "QUIT DIV", "DIV ENTRE UND"];
const EST_PADRAO = ["DESPESA COM PESSOAL", "DESPESAS ADM", "CUSTOS E PRODUTOS", "DESPESAS COM VENDAS", "DESPESAS COM LOGISTICA", "DESPESAS TRIBUTARIAS", "INTANGIVEL", "RET DIRETORIA"];

export async function telaFluxo(main) {
  const EMPV = empresasVisiveis("fluxo");
  const EDIT = EMPV.filter(([k]) => podeEditar("fluxo", k));
  const hoje = ymd(new Date());
  let fEmp = "ALL", modo = "sem", semanas = 13, meses = 6, aj = 0, sim = 0, margem = 5, usd = 0, eur = 0, comVenc = true, aberta = null;
  let excRef = new Set(EXC_PADRAO), excSeg = new Set(), estimar = true, estSeg = new Set(EST_PADRAO), comProj = true, PROJ = [];
  let entMode = "receb", REC = [], BOH = [], RECOK = false;
  let TIT = [], VEND = {}, SALDO = {}, SIMS = [], AVISOS = [], NOMES = {}, MEDIA = {}, MED_PER = "", ultVenda = null, ALTER = null, ULT = null;
  const editaFluxo = EDIT.length > 0;

  main.innerHTML = `
<header class="band hero" style="padding-bottom:18px"><div class="wrap">
  <div class="top"><div><h1>Fluxo de caixa</h1><div class="mute">Quanto há para pagar e se as vendas previstas cobrem</div></div>
    <div class="filters">
      <label class="mute">Empresa<br><select id="xEmp"><option value="ALL">Todas</option>${EMPV.map((e) => `<option value="${e[0]}">${e[1]}</option>`).join("")}</select></label>
      <label class="mute">Ver por<br><div class="seg3" id="xModo"><button data-m="sem" aria-pressed="true">Semana</button><button data-m="mes" aria-pressed="false">Mês</button></div></label>
      <label class="mute">Período<br><select id="xSem"></select></label>
      <label class="mute">Entradas<br><div class="seg3" id="xEntM"><button data-e="receb" aria-pressed="true" title="À vista no dia + boletos no vencimento, descontada a inadimplência">Recebimentos</button><button data-e="vend" aria-pressed="false" title="Toda a venda prevista entra no dia (como no BI Alfa)">Vendas</button></div></label>
    </div></div>
  <div class="kpis kpis5">
    <div class="card kpi"><div class="mute">Saldo hoje</div><div class="num" id="kSaldo">–</div><div class="mute">bancos + caixas internos</div></div>
    <div class="card kpi"><div class="mute" id="kEntT">Vendas previstas</div><div class="num" id="kEnt">–</div><div class="mute" id="kEntS"></div></div>
    <div class="card kpi"><div class="mute">A pagar no período</div><div class="num" id="kSai">–</div><div class="mute" id="kSaiS"></div></div>
    <div class="card kpi"><div class="mute">Menor saldo projetado</div><div class="num" id="kMin">–</div><div class="mute" id="kMinS"></div></div>
    <div class="card kpi"><div class="mute" id="kNecT">Vendas cobrem tudo?</div><div class="num" id="kNec">–</div><div class="mute" id="kNecS"></div></div>
  </div>
  <div class="premissas"><div id="xPrem" class="chips"></div>
    <div class="pbtn"><button id="bAjustar">Ajustar premissas</button>${editaFluxo ? '<button id="bNovoAviso">+ Aviso</button><button class="hotbtn" id="bNovaSim">+ Simular compra</button>' : ""}</div></div>
  <div id="xAvisos"></div>
  <div class="mute" id="xBase" style="margin-top:10px">Carregando…</div>
</div></header>

<section class="band" id="secSims" style="padding-bottom:0;display:none"><div class="wrap card">
  <div class="ahead"><h2>Compras simuladas</h2><span class="mute">Visíveis para todos. O veredito considera as premissas e a empresa selecionadas acima.</span></div>
  <div id="xSims"></div>
</div></section>

<section class="band"><div class="wrap card">
  <div class="ahead"><h2 id="xTitG">Vendas × pagamentos por semana</h2>
    <div class="leg" style="margin:0"><span><i style="background:var(--bar)"></i><span id="legEnt">Vendas previstas</span></span><span id="legBol" style="display:none"><i style="background:#4f7be0"></i>Boletos a receber</span><span><i style="background:var(--lim)"></i>A pagar</span><span id="legEst" style="display:none"><i class="hach"></i>Despesas estimadas</span><span id="legSim" style="display:none"><i style="background:var(--sim)"></i>Compras simuladas / projetos</span><span><i style="background:var(--ok);height:3px"></i>Saldo projetado</span></div></div>
  <div id="xChart" style="margin-top:12px"></div>
</div></section>

<section class="band" style="padding-top:0" id="secReal"><div class="wrap card">
  <h2>Vendido × recebido por semana</h2>
  <div class="mute">O que já aconteceu: quanto vendemos, quanto disso entrou na hora e quanto virou boleto (entra no vencimento), mais os boletos que os clientes pagaram na semana.</div>
  <div class="scroll" style="margin-top:10px"><table id="xReal" class="nosort"></table></div>
</div></section>

<section class="band" style="padding-top:0"><div class="wrap card">
  <h2 id="xTitT">Semana a semana</h2>
  <div class="mute" id="xTitS">Clique numa semana para ver o que vence nela.</div>
  <div class="scroll" style="margin-top:10px"><table id="xTab"></table></div>
</div></section>

<div class="ov" id="ovPrem" role="dialog" aria-modal="true" aria-labelledby="tPrem"><div class="pane">
  <div class="top"><h2 id="tPrem" style="font-size:26px">Premissas da projeção</h2><button id="fPrem">Fechar</button></div>
  <p class="mute">Mude as premissas para ver o efeito no saldo. Nada aqui é gravado: vale só para a sua tela.</p>
  <div class="simgrid">
    <label>Ajuste nas vendas previstas (%)<input id="sAj" inputmode="decimal" value="0"><span class="mute">ex.: −10 para um cenário pior</span></label>
    <label>Ou: venda mensal simulada (R$)<input id="sSim" inputmode="decimal" placeholder="em branco = usa a previsão"><span class="mute">substitui a previsão do mês</span></label>
    <label>Margem de segurança (%)<input id="sMar" inputmode="decimal" value="5"><span class="mute">sobra mínima desejada sobre os pagamentos</span></label>
    <label>Câmbio do dólar (R$)<input id="sUsd" inputmode="decimal" placeholder="em branco = valor do Volpe"><span class="mute">recalcula importações em USD</span></label>
    <label>Câmbio do euro (R$)<input id="sEur" inputmode="decimal" placeholder="em branco = valor do Volpe"><span class="mute">recalcula importações em EUR</span></label>
    <label class="chk2" style="align-self:center"><input type="checkbox" id="sVenc" checked> Somar vencidos em aberto no 1º período</label>
  </div>
  <div class="card" style="margin-top:20px"><label class="chk2"><input type="checkbox" id="sProj" checked> <b>Incluir projetos aprovados</b></label>
    <div class="mute" style="margin-top:4px">O que os diretores aprovaram na página Projetos e ainda não foi lançado no Volpe (pelo código do projeto na referência). Parcela com data passada entra no período atual.</div></div>
  <div class="card" style="margin-top:20px"><label class="chk2"><input type="checkbox" id="sEst" checked> <b>Estimar despesas ainda não lançadas</b></label>
    <div class="mute" style="margin-top:4px">A partir do próximo mês, completa cada segmento marcado até a média paga nos últimos 3 meses (<span id="sEstPer"></span>), por empresa. Se o Volpe já tiver lançamentos daquele mês, só completa a diferença. Aparece hachurado no gráfico.</div>
    <div class="clist" id="eLista" style="margin-top:8px;max-height:220px"></div></div>
  <div class="grid2e" style="margin-top:20px">
    <div class="card"><div class="ahead"><h3>Referências na projeção</h3><span><button class="link" id="rTodas">marcar todas</button> · <button class="link" id="rPadrao">padrão</button></span></div>
      <div class="mute">Desmarque para tirar da projeção. Por padrão ficam fora AR, QUIT DIV e DIV ENTRE UND.</div>
      <input id="rBusca" placeholder="Buscar referência" style="width:100%;margin-top:8px" aria-label="Buscar referência">
      <div class="clist" id="rLista"></div></div>
    <div class="card"><div class="ahead"><h3>Segmentos na projeção</h3><button class="link" id="sTodos">marcar todos</button></div>
      <div class="mute">Desmarque, por exemplo, RET DIRETORIA ou PROVISAO ESPECIAL.</div>
      <div class="clist" id="sLista" style="margin-top:8px"></div></div>
  </div>
</div></div>

<div class="ov" id="ovAviso" role="dialog" aria-modal="true" aria-labelledby="tAv"><div class="pane" style="width:min(560px,100%)">
  <div class="top"><h2 id="tAv" style="font-size:26px">Aviso da projeção</h2><button id="fAv">Fechar</button></div>
  <form id="fmAv" class="simform">
    <label>Aviso<textarea id="aTxt" rows="4" required minlength="3" placeholder="ex.: Despesas de 2027 ainda não foram lançadas no Volpe (salários, aluguel, impostos). O saldo real deve ser menor."></textarea></label>
    <div class="two"><label>Vale de (opcional)<input id="aIni" type="date"></label><label>Até (opcional)<input id="aFim" type="date"></label></div>
    <div class="mute">Com período, as semanas/meses afetados ganham uma marca no gráfico e na tabela. Depois da data final o aviso sai sozinho.</div>
    <div class="bar" style="margin:0"><button class="pri">Salvar aviso</button><button type="button" id="aArq" class="danger" style="display:none">Arquivar</button></div>
    <div class="msg" id="aMsg"></div>
  </form>
</div></div>

<div class="ov" id="ovSim" role="dialog" aria-modal="true" aria-labelledby="tSim"><div class="pane" style="width:min(620px,100%)">
  <div class="top"><h2 id="tSim" style="font-size:26px">Simular compra</h2><button id="fSim">Fechar</button></div>
  <form id="fmSim" class="simform">
    <label>Descrição<input id="mDesc" required placeholder="ex.: Máquina de corte"></label>
    <label>Empresa<select id="mEmp">${EDIT.map((e) => `<option value="${e[0]}">${e[1]}</option>`).join("")}</select></label>
    <label>Valor total (R$)<input id="mTot" inputmode="decimal" required></label>
    <div class="two"><label>Entrada (R$)<input id="mEnt" inputmode="decimal" placeholder="0,00"></label><label>Data da entrada<input id="mEntD" type="date"></label></div>
    <div class="two"><label>Nº de parcelas (mensais)<input id="mPar" inputmode="numeric" value="1"></label><label>1ª parcela em<input id="mPar1" type="date"></label></div>
    <div class="mute" id="mResumo"></div>
    <label>Status<select id="mSt">${STATUS.map((s) => `<option>${s}</option>`).join("")}</select></label>
    <label>Observação<textarea id="mObs" rows="3" placeholder="ex.: fornecedor X, aguardar fechamento do mês"></textarea></label>
    <div class="bar" style="margin:0"><button class="pri" id="mSalvar">Salvar simulação</button><button type="button" id="mExcluir" class="danger" style="display:none">Excluir</button></div>
    <div class="msg" id="mMsg"></div>
  </form>
</div></div>`;

  /* ---------- carga ---------- */
  async function pagina(tab, cols, filtro) {
    const out = [];
    for (let i = 0; ; i += 1000) {
      let q = sb.from(tab).select(cols); if (filtro) q = filtro(q);
      const { data, error } = await q.range(i, i + 999); if (error) throw error;
      out.push(...data); if (data.length < 1000) break;
    }
    return out;
  }
  async function status() {
    const { data } = await sb.from("sincronizacao_status").select("verificado_em,alterado_em").maybeSingle();
    ULT = data?.verificado_em || ULT; return data?.alterado_em || null;
  }
  async function carregarSaldos() {
    const [s, c] = await Promise.all([sb.from("saldos_bancarios").select("empresa,saldo"), sb.from("caixas_internos").select("empresa,saldo")]);
    SALDO = {}; for (const r of (s.data || []).concat(c.data || [])) SALDO[r.empresa] = (SALDO[r.empresa] || 0) + +r.saldo;
  }
  async function carregarSims() {
    const [{ data }, n] = await Promise.all([sb.from("simulacoes").select("*").order("criado_em"), sb.rpc("nomes_usuarios")]);
    SIMS = data || []; for (const r of n.data || []) NOMES[r.id] = r.nome;
  }
  // projetos aprovados (SQL 49): o que ainda falta lançar no Volpe entra como saída prevista
  async function carregarProjetos() {
    const [p, v] = await Promise.all([sb.rpc("projetos_fluxo"), sb.rpc("projetos_volpe")]);
    if (p.error) { PROJ = []; return; }
    const lanc = {}; for (const r of v.data || []) lanc[r.projeto_id] = (lanc[r.projeto_id] || 0) + +r.valor;
    PROJ = (p.data || []).flatMap((j) => faltaLancar(j.itens || [], lanc[j.id] || 0, hoje).map((x) => ({
      v: x.data, x: x.valor, e: j.empresa, s: "PROJETO APROVADO", d: "", f: `${j.codigo} · ${j.nome}`, r: x.descricao, g: "PROJETO", sim: "P" + j.id, proj: true })));
  }
  async function carregarAvisos() {
    const { data } = await sb.from("avisos").select("*").eq("ativo", true).order("criado_em");
    AVISOS = (data || []).filter((a) => !a.fim || a.fim >= hoje);
  }
  async function carregarMedias() {
    const d = new Date(hoje + "T12:00:00"), ini = ymd(new Date(d.getFullYear(), d.getMonth() - 3, 1)), fim = ymd(new Date(d.getFullYear(), d.getMonth(), 0));
    MED_PER = `${nomeMes(ini)} a ${nomeMes(fim)}`;
    const pg = await pagina("titulos_pagos", "empresa,seg_pai,referencia,valor_pago,vencimento", (q) => q.gte("vencimento", ini).lte("vencimento", fim).order("rateio_id"));
    MEDIA = {};
    const add = (e, sg, v) => { (MEDIA[e] = MEDIA[e] || {})[sg] = (MEDIA[e][sg] || 0) + v / 3; };
    for (const r of pg) if (!ehIntercompany(r.referencia)) add(r.empresa, r.seg_pai || "(sem segmento)", +r.valor_pago || 0);
    for (const t of TIT) if (t.v >= ini && t.v <= fim && !ehIntercompany(t.r)) add(t.e, t.s, t.x); // ainda em aberto daqueles meses
  }
  // contas a receber (SQL 45): títulos em aberto + histórico dos boletos para as taxas de recebimento
  async function carregarReceber() {
    try {
      const [ab, h] = await Promise.all([
        pagina("receber_titulos", "id,empresa,doc,vencimento,valor", (q) => q.is("pagamento", null).order("id")),
        pagina("receber_titulos", "id,empresa,emissao,vencimento,pagamento,valor,valor_pago", (q) => q.eq("doc", "BO").or(`vencimento.gte.${addD(hoje, -200)},emissao.gte.${addD(hoje, -95)}`).order("id")),
      ]);
      REC = ab.map((r) => ({ e: r.empresa, doc: r.doc, v: r.vencimento, x: +r.valor })); BOH = h; RECOK = h.length > 0;
    } catch (e) { REC = []; BOH = []; RECOK = false; }
    if (!RECOK) entMode = "vend";
  }
  async function carregar() {
    ALTER = await status().catch(() => null);
    const [t, v] = await Promise.all([
      pagina("titulos_pagar", "id,volpe_id,vencimento,empresa,seg_pai,tipo_doc,fornecedor,referencia,valor,moeda,valor_moeda", (q) => q.order("id")),
      pagina("vendas_diarias", "data,empresa,valor", (q) => q.gte("data", addD(hoje, -500)).order("data")),
      carregarSaldos(), carregarSims(), carregarAvisos(), carregarProjetos().catch(() => { PROJ = []; }), carregarReceber(),
    ]);
    TIT = t.map((r) => ({ id: r.volpe_id, v: r.vencimento, e: r.empresa, s: r.seg_pai || "(sem segmento)", d: r.tipo_doc || "", f: r.fornecedor || "", r: r.referencia || "", g: ehIntercompany(r.referencia) ? (String(r.referencia).trim().toUpperCase().startsWith("QUIT DIV") ? "QUIT DIV" : "DIV ENTRE UND") : refAgrupada(r.referencia), x: +r.valor, m: r.moeda, xm: +r.valor_moeda || 0 }));
    VEND = {}; ultVenda = null;
    for (const r of v) { (VEND[r.empresa] = VEND[r.empresa] || {})[r.data] = +r.valor; if (!ultVenda || r.data > ultVenda) ultVenda = r.data; }
    await carregarMedias().catch(() => { MEDIA = {}; });
  }

  /* ---------- cálculo ---------- */
  const emps = () => (fEmp === "ALL" ? EMPV.map((e) => e[0]) : [fEmp]);
  const venda = (E, d) => E.reduce((a, e) => a + (VEND[e]?.[d] || 0), 0);
  const somaVendas = (E, ini, fim) => { let a = 0; for (let d = ini; d <= fim; d = addD(d, 1)) a += venda(E, d); return a; };
  const valorTit = (t) => (t.m === "USD" && usd > 0 ? t.xm * usd : t.m === "EUR" && eur > 0 ? t.xm * eur : t.x);
  const incluido = (t) => !excRef.has(t.g) && !excSeg.has(t.s);

  // parcelas de uma compra simulada (k = deslocamento em meses, para achar o melhor mês)
  function parcelasSim(s, k = 0) {
    const out = [], tot = +s.valor_total, ent = +s.entrada_valor || 0, n = +s.parcelas || 0;
    const ajd = (d) => (d < hoje ? hoje : d);
    if (ent > 0) out.push({ v: ajd(addM(s.entrada_data || hoje, k)), x: ent, tipo: "Entrada" });
    const resto = tot - ent;
    if (n > 0 && resto > 0) { const p1 = s.primeira_parcela || addM(s.entrada_data || hoje, 1); for (let i = 0; i < n; i++) out.push({ v: ajd(addM(p1, i + k)), x: resto / n, tipo: `Parcela ${i + 1}/${n}` }); }
    else if (n === 0 && resto > 0) out.push({ v: ajd(addM(s.entrada_data || hoje, k)), x: resto, tipo: "À vista" });
    return out.map((p) => ({ ...p, e: s.empresa, s: "COMPRA SIMULADA", d: "", f: s.descricao, r: p.tipo, g: "SIMULAÇÃO", sim: s.id }));
  }

  // despesas ainda não lançadas: a partir do próximo mês, completa cada segmento até a média dos últimos 3 meses
  function estimativas(E, tits, fim) {
    const out = [], d0 = new Date(hoje + "T12:00:00"), LANC = {};
    for (const t of tits) if (!t.sim && !t.est) { const k = t.e + "|" + t.s + "|" + t.v.slice(0, 7); LANC[k] = (LANC[k] || 0) + valorTit(t); }
    for (let i = 1; ; i++) {
      const m0 = ymd(new Date(d0.getFullYear(), d0.getMonth() + i, 1)), m1 = ymd(new Date(d0.getFullYear(), d0.getMonth() + i + 1, 0));
      if (m0 > fim) break;
      const dias = +m1.slice(8, 10);
      for (const e of E) for (const sg of estSeg) {
        if (excSeg.has(sg)) continue;
        const med = MEDIA[e]?.[sg] || 0; if (med <= 0) continue;
        const lanc = LANC[e + "|" + sg + "|" + m0.slice(0, 7)] || 0;
        const gap = med - lanc; if (gap < 1) continue;
        for (let a = m0; a <= m1; ) { // reparte pelos dias do mês, em blocos semanais
          const seg = segunda(a), b0 = addD(seg, 6) < m1 ? addD(seg, 6) : m1, nd = (new Date(b0) - new Date(a)) / 864e5 + 1;
          out.push({ v: a, x: gap * nd / dias, e, s: sg, d: "", f: "ESTIMATIVA", r: `média ${MED_PER}`, g: "ESTIMATIVA", est: true });
          a = addD(b0, 1);
        }
      }
    }
    return out;
  }

  function previsao(E) {
    const ult = ultVenda || addD(hoje, -1);
    const atual = somaVendas(E, addD(ult, -89), ult), ant = somaVendas(E, addD(ult, -453), addD(ult, -364));
    const fator = ant > 0 ? atual / ant : null, media = atual / 90;
    return { fator, f: (d) => { const aa = venda(E, addD(d, -364)); return fator && aa ? aa * fator : media; } };
  }

  // taxas de recebimento das empresas E (últimos 90 dias de boletos emitidos; pagamento dos vencidos entre 200 e 31 dias atrás)
  function taxas(E) {
    const ult = addD(hoje, -1), i90 = addD(hoje, -90), h0 = addD(hoje, -200), h1 = addD(hoje, -31);
    let bo = 0, pz = 0, em = 0, on = 0, lt = 0, ld = 0;
    for (const r of BOH) {
      if (!E.includes(r.empresa)) continue;
      const x = +r.valor;
      if (r.emissao >= i90 && r.emissao <= ult) { bo += x; pz += x * ((new Date(r.vencimento) - new Date(r.emissao)) / 864e5); }
      if (r.vencimento >= h0 && r.vencimento <= h1) {
        em += x; const at = r.pagamento ? (new Date(r.pagamento) - new Date(r.vencimento)) / 864e5 : null;
        if (at !== null && at <= 3) on += x; else if (at !== null && at <= 30) { lt += x; ld += x * at; }
      }
    }
    const vend = somaVendas(E, i90, ult);
    return { pBO: vend > 0 ? Math.min(0.9, bo / vend) : 0, prazo: bo ? Math.round(pz / bo) : 25, pOn: em ? on / em : 0.85, pLate: em ? lt / em : 0.1, atraso: lt ? Math.max(1, Math.round(ld / lt)) : 7 };
  }

  // opts: { modo, n, sims: [simulações a incluir], desloc: {id, k}, prev }
  function calcular(opts = {}) {
    const md = opts.modo || modo, n = opts.n || (md === "sem" ? semanas : meses);
    const E = emps(), ini = hoje, B = [];
    if (md === "sem") { const w0 = segunda(hoje); for (let i = 0; i < n; i++) { const a = addD(w0, i * 7); B.push({ a, b: addD(a, 6) }); } }
    else { const d = new Date(hoje + "T12:00:00"); for (let i = 0; i < n; i++) B.push({ a: ymd(new Date(d.getFullYear(), d.getMonth() + i, 1)), b: ymd(new Date(d.getFullYear(), d.getMonth() + i + 1, 0)) }); }
    const fim = B[B.length - 1].b, prev = opts.prev || previsao(E);
    const base = {}; for (let d = ini; d <= fim; d = addD(d, 1)) base[d] = prev.f(d);
    const ent = {};
    if (sim > 0) {
      const ms = {}; for (const d in base) (ms[d.slice(0, 7)] = ms[d.slice(0, 7)] || []).push(d);
      for (const m in ms) {
        const y = +m.slice(0, 4), mo = +m.slice(5, 7), dm = new Date(y, mo, 0).getDate(), fm = `${m}-${String(dm).padStart(2, "0")}`;
        let rest = 0, dr = 0; for (let d = ini > `${m}-01` ? ini : `${m}-01`; d <= fm; d = addD(d, 1)) { rest += base[d] ?? prev.f(d); dr++; }
        for (const d of ms[m]) ent[d] = rest > 0 ? (base[d] / rest) * sim * (dr / dm) : 0;
      }
    } else for (const d in base) ent[d] = base[d] * (1 + aj / 100);
    // recebimentos: separa a parte à vista e joga a parte em boleto para o vencimento, descontando a inadimplência
    const rec = entMode === "receb" && RECOK, tx = rec ? taxas(E) : null, bol = {}, addB = (d, v) => { if (d >= ini && d <= fim) bol[d] = (bol[d] || 0) + v; };
    let bolVenc = 0, bolNao = 0;
    if (rec) {
      for (const d in ent) { const b = ent[d] * tx.pBO; ent[d] -= b; addB(addD(d, tx.prazo), b * tx.pOn); addB(addD(d, tx.prazo + tx.atraso), b * tx.pLate); bolNao += b * (1 - tx.pOn - tx.pLate); }
      for (const t of REC) {
        if (!E.includes(t.e)) continue;
        if (t.v < ini) { bolVenc += t.x; continue; }                       // vencido: está em cobrança, não entra
        if (t.doc === "BO") { addB(t.v, t.x * tx.pOn); addB(addD(t.v, tx.atraso), t.x * tx.pLate); bolNao += t.x * (1 - tx.pOn - tx.pLate); }
        else addB(t.v, t.x);                                               // cartão, pix etc. a receber em data futura
      }
    }
    const titsE = TIT.filter((t) => E.includes(t.e));
    const fora = titsE.filter((t) => !incluido(t) && t.v <= fim).reduce((s, t) => s + valorTit(t), 0);
    let tits = titsE.filter(incluido);
    if (estimar) tits = tits.concat(estimativas(E, tits, fim));
    if (comProj) tits = tits.concat(PROJ.filter((t) => E.includes(t.e)));
    const simsInc = (opts.sims || SIMS.filter(conta)).filter((s) => E.includes(s.empresa));
    for (const s of simsInc) tits = tits.concat(parcelasSim(s, opts.desloc && opts.desloc.id === s.id ? opts.desloc.k : 0));
    const venc = comVenc ? tits.filter((t) => t.v < ini && !t.sim) : [];
    const W = B.map(({ a, b }, i) => {
      const it = tits.filter((t) => t.v >= (i === 0 ? ini : a) && t.v <= b).concat(i === 0 ? venc : []);
      let e = 0, bo = 0; for (let d = a < ini ? ini : a; d <= b; d = addD(d, 1)) { e += ent[d] || 0; bo += bol[d] || 0; }
      const simv = it.filter((t) => t.sim).reduce((s, t) => s + t.x, 0), estv = it.filter((t) => t.est).reduce((s, t) => s + t.x, 0);
      return { a, b, ent: e + bo, vav: e, bol: bo, sai: it.reduce((s, t) => s + (t.sim || t.est ? t.x : valorTit(t)), 0), simv, estv, itens: it, vencidos: i === 0 ? venc.reduce((s, t) => s + valorTit(t), 0) : 0 };
    });
    const saldo0 = E.reduce((a, e) => a + (SALDO[e] || 0), 0);
    let s = saldo0; for (const w of W) { s += w.ent - w.sai; w.saldo = s; }
    const totE = W.reduce((a, w) => a + w.ent, 0), totS = W.reduce((a, w) => a + w.sai, 0), totSim = W.reduce((a, w) => a + w.simv, 0), totEst = W.reduce((a, w) => a + w.estv, 0);
    const min = W.reduce((m, w) => (!m || w.saldo < m.saldo ? w : m), null);
    const sobra = totS * margem / 100, saldoFim = saldo0 + totE - totS;
    const aumento = saldoFim >= sobra ? 0 : totE > 0 ? (sobra - saldoFim) / totE : null;
    return { E, W, saldo0, totE, totS, totSim, totEst, min, aumento, saldoFim, prev, fim, fora, md, rec, tx, bolVenc, bolNao, totV: W.reduce((a, w) => a + w.vav, 0), totB: W.reduce((a, w) => a + w.bol, 0) };
  }

  /* ---------- veredito das simulações ---------- */
  function veredito(s) {
    const E = emps(); if (!E.includes(s.empresa)) return { cls: "", txt: `Não entra na empresa selecionada (${short(s.empresa)}).` };
    const p = parcelasSim(s); const ultima = p.reduce((m, x) => (x.v > m ? x.v : m), hoje);
    const nW = Math.min(104, Math.max(26, Math.ceil((new Date(ultima) - new Date(segunda(hoje))) / 864e5 / 7) + 5));
    const outras = SIMS.filter((x) => conta(x) && x.id !== s.id), prev = previsao(E);
    const sem = calcular({ modo: "sem", n: nW, sims: outras, prev }), com = calcular({ modo: "sem", n: nW, sims: outras.concat([s]), prev });
    const quando = (w) => `semana de ${ddmm(w.a)}`;
    let txt, cls;
    if (com.min.saldo >= 0) { cls = "ok"; txt = `✅ Pode comprar: o menor saldo fica em ${brl(com.min.saldo)} (${quando(com.min)}).`; }
    else if (sem.min.saldo < 0) { cls = "warn"; txt = `⚠️ O caixa já fica negativo sem essa compra (${brl(sem.min.saldo)}, ${quando(sem.min)}). Com ela, o pior saldo vai para ${brl(com.min.saldo)} (${quando(com.min)}).`; }
    else { cls = "hot"; txt = `❌ Não recomendo nesta data: o saldo fica negativo em ${brl(com.min.saldo)} na ${quando(com.min)}.`; }
    if (com.min.saldo < 0) {
      // sem a compra o caixa é positivo: procura o 1º mês em que ele continua positivo com a compra;
      // sem a compra o caixa já é negativo: procura o 1º mês em que a compra não piora o pior momento
      const jaNeg = sem.min.saldo < 0;
      let achou = null;
      for (let k = 1; k <= 12 && !achou; k++) {
        const nn = Math.min(104, nW + Math.ceil(k * 4.35));
        const r = calcular({ modo: "sem", n: nn, sims: outras.concat([s]), desloc: { id: s.id, k }, prev });
        const base = jaNeg ? calcular({ modo: "sem", n: nn, sims: outras, prev }).min.saldo : 0;
        if (jaNeg ? r.min.saldo >= base - 1 : r.min.saldo >= 0) achou = { k, r };
      }
      const ini1 = achou && parcelasSim(s, achou.k)[0]?.v;
      if (achou && !jaNeg) txt += ` Sugestão: começando em ${nomeMes(ini1)} (${dmy(ini1)}), o saldo não fica negativo (menor saldo ${brl(achou.r.min.saldo)}).`;
      else if (achou) txt += ` Sugestão: começando em ${nomeMes(ini1)} (${dmy(ini1)}), a compra já não piora o pior momento do caixa.`;
      else txt += " Adiando até 12 meses, a compra ainda pesa no pior momento do caixa: vale rever o valor ou o parcelamento.";
    }
    return { cls, txt };
  }

  /* ---------- desenho ---------- */
  const rot = (x) => (modo === "sem" ? `semana ${ddmm(x.a)}` : nomeMes(x.a));
  const avisosDe = (x) => AVISOS.filter((a) => (a.inicio || a.fim) && (!a.inicio || a.inicio <= x.b) && (!a.fim || a.fim >= x.a));
  function grafico(R) {
    const W = R.W, w = 1000, h = 344, pl = 70, pr = 16, pt = 24, pb = 58, n = W.length, cw = (w - pl - pr) / n;
    const vals = W.flatMap((x) => [x.ent, x.sai, x.saldo, 0]);
    let mx = Math.max(...vals), mn = Math.min(...vals); if (mx === mn) mx = mn + 1;
    const pad = (mx - mn) * 0.1; mx += pad; if (mn < 0) mn -= pad;
    const y = (v) => pt + (mx - v) / (mx - mn) * (h - pt - pb);
    const ticks = [], step = Math.pow(10, Math.floor(Math.log10((mx - mn) / 4))), st = [1, 2, 2.5, 5, 10].map((k) => k * step).find((s) => (mx - mn) / s <= 5) || step * 10;
    for (let v = Math.ceil(mn / st) * st; v <= mx; v += st) ticks.push(v);
    const bw = Math.min(26, cw * 0.32);
    let svg = `<svg viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="Vendas previstas, pagamentos e saldo projetado" style="display:block;font:12px Inter,sans-serif"><defs><pattern id="hach" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="#eceefa"/><line x1="0" y1="0" x2="0" y2="6" stroke="#a3a5d6" stroke-width="3"/></pattern></defs>`;
    for (const v of ticks) svg += `<line x1="${pl}" x2="${w - pr}" y1="${y(v)}" y2="${y(v)}" stroke="${Math.abs(v) < 1e-6 ? "#9a9db0" : "#e6e7ec"}"/><text x="${pl - 8}" y="${y(v) + 4}" text-anchor="end" fill="#5b5f6b">${milc(v)}</text>`;
    W.forEach((x, i) => {
      const cx = pl + cw * i + cw / 2, real = x.sai - x.simv - x.estv, comEst = real + x.estv;
      if (R.rec) {
        svg += `<rect x="${cx - bw - 1}" y="${y(Math.max(x.vav, 0))}" width="${bw}" height="${Math.abs(y(0) - y(x.vav))}" fill="#000064" rx="2"><title>${rot(x)}${x.a < hoje ? " (a partir de hoje)" : ""}: à vista previsto ${brl(x.vav)}</title></rect>`;
        if (x.bol > 0) svg += `<rect x="${cx - bw - 1}" y="${y(x.ent)}" width="${bw}" height="${Math.abs(y(x.vav) - y(x.ent))}" fill="#4f7be0" rx="2"><title>${rot(x)}: boletos a receber ${brl(x.bol)} (já descontada a inadimplência)</title></rect>`;
      } else svg += `<rect x="${cx - bw - 1}" y="${y(Math.max(x.ent, 0))}" width="${bw}" height="${Math.abs(y(0) - y(x.ent))}" fill="#000064" rx="2"><title>${rot(x)}${x.a < hoje ? " (a partir de hoje)" : ""}: vendas previstas ${brl(x.ent)}</title></rect>`;
      svg += `<rect x="${cx + 1}" y="${y(Math.max(real, 0))}" width="${bw}" height="${Math.abs(y(0) - y(real))}" fill="#a3a5d6" rx="2"><title>${rot(x)}: a pagar ${brl(real)}</title></rect>`;
      if (x.estv > 0) svg += `<rect x="${cx + 1}" y="${y(comEst)}" width="${bw}" height="${Math.abs(y(real) - y(comEst))}" fill="url(#hach)" stroke="#a3a5d6" rx="2"><title>${rot(x)}: despesas estimadas (ainda não lançadas) ${brl(x.estv)}</title></rect>`;
      if (x.simv > 0) svg += `<rect x="${cx + 1}" y="${y(x.sai)}" width="${bw}" height="${Math.abs(y(comEst) - y(x.sai))}" fill="#c2410c" rx="2"><title>${rot(x)}: compras simuladas / projetos ${brl(x.simv)}</title></rect>`;
      const av = avisosDe(x); if (av.length) svg += `<g><title>${esc(av.map((a) => a.texto).join(" | "))}</title><path d="M${cx - 8},${h - pb + 36} l8,-14 l8,14 z" fill="#ffd166" stroke="#b07d00"/><text x="${cx}" y="${h - pb + 33}" text-anchor="middle" font-size="10" font-weight="700" fill="#5a3d00">!</text></g>`;
      svg += `<text x="${cx}" y="${h - pb + 18}" text-anchor="middle" fill="#5b5f6b">${modo === "sem" ? ddmm(x.a) : nomeMes(x.a)}</text>`;
    });
    svg += `<polyline points="${W.map((x, i) => `${pl + cw * i + cw / 2},${y(x.saldo)}`).join(" ")}" fill="none" stroke="#1a7f4b" stroke-width="2.5"/>`;
    W.forEach((x, i) => {
      const cx = pl + cw * i + cw / 2, cy = y(x.saldo), neg = x.saldo < 0, cor = neg ? "#f14925" : "#1a7f4b";
      svg += `<circle cx="${cx}" cy="${cy}" r="4.5" fill="${cor}" stroke="#fff" stroke-width="1.5"><title>Saldo projetado ao fim de ${rot(x)}: ${brl(x.saldo)}</title></circle>`;
      svg += `<text x="${cx}" y="${neg ? cy + 18 : cy - 10}" text-anchor="middle" font-weight="600" fill="${cor}" paint-order="stroke" stroke="#fff" stroke-width="4" stroke-linejoin="round">${milc(x.saldo)}</text>`;
    });
    return svg + `<text x="${pl}" y="${h - 6}" fill="#5b5f6b">${modo === "sem" ? "semana iniciada em (segunda-feira)" : "mês"}</text></svg>`;
  }

  function chips(R) {
    const c = [];
    c.push(sim > 0 ? `Vendas: ${brl(sim)}/mês (simulado)` : `Vendas: previsão${aj ? " " + (aj > 0 ? "+" : "") + aj + "%" : ""}${R.prev.fator ? ` (ano anterior × ${R.prev.fator.toLocaleString("pt-BR", { maximumFractionDigits: 2 })})` : " (média 90 dias)"}`);
    if (R.rec) c.push(`Boletos: ${Math.round(R.tx.pBO * 100)}% das vendas, vencem em ~${R.tx.prazo} dias · ${Math.round(R.tx.pOn * 100)}% pagos em dia, ${Math.round(R.tx.pLate * 100)}% com ~${R.tx.atraso} dias de atraso`);
    else c.push("Entradas: venda inteira no dia");
    c.push(`Margem ${margem}%`);
    c.push(`Vencidos: ${comVenc ? "incluídos" : "fora"}`);
    c.push(estimar ? `Despesas não lançadas: estimadas${R.totEst ? ` (${milc(R.totEst)})` : ""}` : "Despesas não lançadas: sem estimativa");
    if (usd || eur) c.push(`Câmbio: ${usd ? "US$ " + fmt(usd) : ""}${usd && eur ? " · " : ""}${eur ? "€ " + fmt(eur) : ""}`);
    const fr = [...excRef].filter((g) => TIT.some((t) => t.g === g)), fs = [...excSeg];
    c.push(fr.length || fs.length ? `Fora: ${fr.concat(fs).slice(0, 4).join(", ")}${fr.length + fs.length > 4 ? ` +${fr.length + fs.length - 4}` : ""} (${milc(R.fora)})` : "Todas as referências");
    const pj = R.W.flatMap((w) => w.itens.filter((t) => t.proj)), npj = new Set(pj.map((t) => t.sim)).size;
    if (PROJ.length) c.push(comProj ? (npj ? `${npj} projeto${npj > 1 ? "s" : ""} aprovado${npj > 1 ? "s" : ""} (${milc(pj.reduce((a, t) => a + t.x, 0))})` : "Projetos aprovados: nada a lançar no período") : "Projetos aprovados: fora");
    const ns = SIMS.filter(conta).filter((s) => R.E.includes(s.empresa)).length;
    c.push(ns ? `${ns} compra${ns > 1 ? "s" : ""} simulada${ns > 1 ? "s" : ""} (${milc(R.totSim)})` : "Sem compras simuladas");
    return c.map((t, i) => `<span class="chip${i === c.length - 1 && ns ? " chipsim" : ""}">${esc(t)}</span>`).join("");
  }

  function renderSims() {
    $("secSims").style.display = SIMS.length ? "" : "none";
    $("xSims").innerHTML = SIMS.map((s) => {
      const pode = podeEditar("fluxo", s.empresa), ativaStatus = s.status === "Simulação" || s.status.startsWith("Aprovada");
      const v = ativaStatus ? veredito(s) : null;
      const p = parcelasSim(s), np = +s.parcelas || 0, ent = +s.entrada_valor || 0;
      const forma = [ent > 0 ? `entrada ${brl(ent)} em ${dmy(s.entrada_data || hoje)}` : "", np > 0 ? `${np}× de ${brl((s.valor_total - ent) / np)} a partir de ${dmy(s.primeira_parcela || p[ent > 0 ? 1 : 0]?.v)}` : ""].filter(Boolean).join(" + ");
      return `<div class="simcard ${conta(s) ? "" : "off"}">
        <div class="ahead"><div><b>${esc(s.descricao)}</b> · ${short(s.empresa)} · <b>${brl(+s.valor_total)}</b><div class="mute">${esc(forma)}</div></div>
          <div class="apr">${pode ? `<label class="chk2"><input type="checkbox" data-ativa="${s.id}" ${s.ativa ? "checked" : ""} ${ativaStatus ? "" : "disabled"}> Considerar na projeção</label>
            <select data-st="${s.id}" class="st-${s.status.startsWith("Aprovada") ? "Parcial" : s.status.startsWith("Lançada") ? "Aprovado" : ""}" aria-label="Status">${STATUS.map((o) => `<option ${o === s.status ? "selected" : ""}>${o}</option>`).join("")}</select>
            <button data-edit="${s.id}">Editar</button>` : `<span class="tag">${esc(s.status)}</span>`}</div></div>
        ${v ? `<div class="verd ${v.cls}">${esc(v.txt)}</div>` : `<div class="mute" style="margin-top:6px">${s.status === "Lançada no Volpe" ? "Já lançada no Volpe: fica fora da projeção para não contar duas vezes." : "Descartada: fora da projeção."}</div>`}
        ${s.observacao ? `<div class="obs">📝 ${esc(s.observacao)}</div>` : ""}
        <div class="mute" style="font-size:12px;margin-top:6px">Criada por ${esc(NOMES[s.criado_por] || "–")} em ${when(s.criado_em)}${s.atualizado_em && s.atualizado_em !== s.criado_em ? ` · alterada por ${esc(NOMES[s.atualizado_por] || "–")} em ${when(s.atualizado_em)}` : ""}${s.ativa || !ativaStatus ? "" : " · <b>desligada da projeção</b>"}</div>
      </div>`;
    }).join("");
  }

  function render() {
    for (const b of $("xEntM").children) b.setAttribute("aria-pressed", b.dataset.e === entMode);
    const R = calcular(), W = R.W;
    $("kSaldo").textContent = mil(R.saldo0);
    $("kEntT").textContent = R.rec ? "Recebimentos previstos" : "Vendas previstas";
    $("kEnt").textContent = mil(R.totE); $("kEntS").textContent = R.rec ? `à vista ${mil(R.totV)} + boletos ${mil(R.totB)}${R.bolVenc ? ` · ${mil(R.bolVenc)} vencidos fora` : ""}` : sim > 0 ? `venda mensal simulada ${brl(sim)}` : aj ? `previsão ${aj > 0 ? "+" : ""}${aj}%` : R.prev.fator ? `ano anterior × ${R.prev.fator.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} (tendência)` : "média dos últimos 90 dias";
    $("kSai").textContent = mil(R.totS); $("kSaiS").textContent = [W[0]?.vencidos ? `inclui ${brl(W[0].vencidos)} vencidos` : `até ${dmy(R.fim)}`, R.totEst ? `· ${milc(R.totEst)} estimados` : "", R.totSim ? `· ${milc(R.totSim)} simulados` : ""].filter(Boolean).join(" ");
    $("kMin").textContent = mil(R.min.saldo); $("kMin").className = "num " + (R.min.saldo < 0 ? "neg" : "pos");
    $("kMinS").textContent = modo === "sem" ? `semana de ${dmy(R.min.a)}` : `fim de ${nomeMes(R.min.a)}`;
    const kN = (t, v, cls, sub) => { $("kNecT").textContent = t; $("kNec").textContent = v; $("kNec").className = "num " + cls; $("kNecS").textContent = sub; };
    if (R.aumento === null) kN("Vendas cobrem tudo?", "–", "", "sem vendas previstas");
    else if (R.aumento > 0) kN("Vendas precisam subir", "+" + (R.aumento * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + "%", "neg", `vender ${mil(R.totE * (1 + R.aumento))} no período (margem ${margem}%)`);
    else if (R.min.saldo < 0) kN("Falta caixa no caminho", mil(-R.min.saldo), "neg", `pior ${modo === "sem" ? "semana " + ddmm(R.min.a) : "mês " + nomeMes(R.min.a)}; no fim do período sobra ${mil(R.saldoFim)}`);
    else kN("Vendas cobrem tudo?", "Sim", "pos", `sobra ${mil(R.saldoFim)} no fim (margem ${margem}%)`);
    $("xPrem").innerHTML = chips(R);
    $("xAvisos").innerHTML = AVISOS.map((a) => `<div class="aviso"><div><b>⚠ ${esc(a.texto)}</b><div class="avmeta">${a.inicio || a.fim ? `Vale ${a.inicio ? "de " + dmy(a.inicio) : ""}${a.fim ? " até " + dmy(a.fim) : " em diante"} · ` : ""}${esc(NOMES[a.criado_por] || "–")}, ${when(a.criado_em)}</div></div>${editaFluxo ? `<button class="link" data-aviso="${a.id}">editar</button>` : ""}</div>`).join("");
    $("legEst").style.display = R.totEst ? "" : "none";
    $("xBase").textContent = `${R.rec ? `Recebimentos: à vista no dia + boletos no vencimento (sem os ${mil(R.bolNao)} que a inadimplência histórica indica que não entram${R.bolVenc ? ` e sem os ${mil(R.bolVenc)} já vencidos, em cobrança` : ""}) · ` : ""}Vendas do Volpe até ${dmy(ultVenda)} · projeção a partir de hoje (${dmy(hoje)}; na semana atual, os dias que já passaram estão no saldo) · verificado no Volpe às ${ULT ? new Date(ULT).toLocaleTimeString("pt-BR") : "–"} · a tela se atualiza sozinha`;
    $("legSim").style.display = R.totSim ? "" : "none";
    $("xTitG").textContent = (R.rec ? "Recebimentos" : "Vendas") + (modo === "sem" ? " × pagamentos por semana" : " × pagamentos por mês");
    if ($("legEnt")) $("legEnt").textContent = R.rec ? "À vista previsto" : "Vendas previstas";
    if ($("legBol")) $("legBol").style.display = R.rec ? "" : "none";
    $("xChart").innerHTML = grafico(R);
    $("xTitT").textContent = modo === "sem" ? "Semana a semana" : "Mês a mês";
    $("xTitS").textContent = modo === "sem" ? "Clique numa semana para ver o que vence nela." : "Clique num mês para ver o que vence nele. O mês atual conta a partir de hoje.";
    const td = (v) => `<td class="${v < 0 ? "neg" : ""}">${fmt(v)}</td>`, cs = R.totSim > 0, ce = R.totEst > 0, ncol = 6 + (cs ? 1 : 0) + (ce ? 1 : 0) + (R.rec ? 2 : 0);
    $("xTab").innerHTML = `<thead><tr><th>${modo === "sem" ? "Semana" : "Mês"}</th>${R.rec ? "<th>À vista previsto</th><th>Boletos a receber</th><th>Recebimentos</th>" : "<th>Vendas previstas</th>"}<th>A pagar (lançado)</th>${ce ? "<th>Estimado</th>" : ""}${cs ? "<th>Simuladas / projetos</th>" : ""}<th>Resultado ${modo === "sem" ? "da semana" : "do mês"}</th><th>Saldo projetado</th><th></th></tr></thead><tbody>` +
      W.map((w, i) => {
        const res = w.ent - w.sai;
        let h = `<tr class="wk" data-i="${i}" style="cursor:pointer"><td><button class="link" aria-expanded="${aberta === i}">${modo === "sem" ? `${ddmm(w.a < hoje ? hoje : w.a)} a ${ddmm(w.b)}` : nomeMes(w.a)}</button>${i === 0 && w.a < hoje ? ' <span class="mute" title="Os dias que já passaram estão no saldo de hoje">(de hoje em diante)</span>' : ""}${i === 0 && w.vencidos ? ' <span class="tag hot">+ vencidos</span>' : ""}</td>${R.rec ? td(w.vav) + td(w.bol) : ""}${td(w.ent)}${td(w.sai - w.simv - w.estv)}${ce ? `<td class="estc">${w.estv ? fmt(w.estv) : ""}</td>` : ""}${cs ? `<td>${w.simv ? fmt(w.simv) : ""}</td>` : ""}${td(res)}<td class="${w.saldo < 0 ? "neg" : ""}"><b>${fmt(w.saldo)}</b></td><td class="l">${w.saldo < 0 ? '<span class="tag hot">saldo negativo</span>' : res < 0 ? `<span class="tag warn">${modo === "sem" ? "semana" : "mês"} no vermelho</span>` : ""}${avisosDe(w).length ? `<span class="tag avtag" title="${esc(avisosDe(w).map((a) => a.texto).join(" | "))}">⚠ aviso</span>` : ""}</td></tr>`;
        if (aberta === i) h += `<tr><td colspan="${ncol}" class="l" style="background:var(--soft);white-space:normal;padding:14px">${detalhe(w, R.E)}</td></tr>`;
        return h;
      }).join("") + `</tbody><tfoot><tr><td>Total</td>${R.rec ? td(R.totV) + td(R.totB) : ""}${td(R.totE)}${td(R.totS - R.totSim - R.totEst)}${ce ? `<td class="estc">${fmt(R.totEst)}</td>` : ""}${cs ? `<td>${fmt(R.totSim)}</td>` : ""}${td(R.totE - R.totS)}<td></td><td></td></tr></tfoot>`;
    renderSims(); renderReal();
  }

  // realizado: últimas 8 semanas (a atual até hoje). Vendas do Volpe; boletos pelo Contas a receber.
  function realizado() {
    const E = emps(), w0 = segunda(hoje), L = [];
    for (let k = 7; k >= 0; k--) {
      const a = addD(w0, -7 * k), b = k === 0 ? hoje : addD(a, 6);
      let vend = 0, boE = 0, boP = 0;
      for (let d = a; d <= b; d = addD(d, 1)) vend += venda(E, d);
      for (const r of BOH) { if (!E.includes(r.empresa)) continue; if (r.emissao >= a && r.emissao <= b) boE += +r.valor; if (r.pagamento && r.pagamento >= a && r.pagamento <= b) boP += +(r.valor_pago ?? r.valor); }
      L.push({ a, b, atual: k === 0, vend, boE, vista: vend - boE, boP, rec: vend - boE + boP });
    }
    return L;
  }
  function renderReal() {
    if (!RECOK) { $("secReal").style.display = "none"; return; }
    $("secReal").style.display = "";
    const L = realizado(), pc = (x, y) => (y > 0 ? Math.round(x / y * 100) + "%" : "–");
    $("xReal").innerHTML = `<thead><tr><th class="l">Semana</th><th>Vendemos</th><th>Virou boleto</th><th>Recebido na hora</th><th>Boletos pagos pelos clientes</th><th>Total recebido</th><th>Recebido ÷ vendido</th></tr></thead><tbody>` +
      L.map((w) => `<tr${w.atual ? ' class="realrow"' : ""}><td class="l">${ddmm(w.a)} a ${ddmm(w.b)}${w.atual ? ' <span class="mute">(até hoje, vendas de hoje parciais)</span>' : ""}</td><td>${fmt(w.vend)}</td><td>${fmt(w.boE)}</td><td>${fmt(w.vista)}</td><td>${fmt(w.boP)}</td><td><b>${fmt(w.rec)}</b></td><td>${pc(w.rec, w.vend)}</td></tr>`).join("") +
      `</tbody><tfoot><tr><td class="l">Total 8 semanas</td>${["vend", "boE", "vista", "boP", "rec"].map((k) => `<td>${fmt(L.reduce((s, w) => s + w[k], 0))}</td>`).join("")}<td>${pc(L.reduce((s, w) => s + w.rec, 0), L.reduce((s, w) => s + w.vend, 0))}</td></tr></tfoot>`;
  }

  function detalhe(w, E) {
    if (!w.itens.length) return '<p class="mute">Nada vence neste período.</p>';
    const it = w.itens, vt = (t) => (t.sim || t.est ? t.x : valorTit(t)), soma = (arr, e) => arr.reduce((a, t) => a + (!e || t.e === e ? vt(t) : 0), 0);
    const cab = (t) => `<thead><tr><th>${t}</th>${E.map((e) => `<th>${short(e)}</th>`).join("")}<th>Total</th></tr></thead>`;
    const linha = (r, arr) => `<tr><td>${r}</td>${E.map((e) => { const v = soma(arr, e); return `<td>${v ? fmt(v) : ""}</td>`; }).join("")}<td><b>${fmt(soma(arr))}</b></td></tr>`;
    const rod = `<tfoot><tr><td>Total</td>${E.map((e) => `<td>${fmt(soma(it, e))}</td>`).join("")}<td>${fmt(soma(it))}</td></tr></tfoot>`;
    let grupos;
    if (modo === "sem") grupos = [...new Set(it.map((t) => t.v))].sort().map((d) => [dmy(d) + (d < hoje ? ' <span class="tag hot">vencido</span>' : ""), it.filter((t) => t.v === d)]);
    else {
      grupos = []; const vencs = it.filter((t) => t.v < hoje);
      if (vencs.length) grupos.push(['Vencidos <span class="tag hot">em aberto</span>', vencs]);
      for (let a = segunda(w.a); a <= w.b; a = addD(a, 7)) { const s0 = a < w.a ? w.a : a, s1 = addD(a, 6) > w.b ? w.b : addD(a, 6); const arr = it.filter((t) => t.v >= hoje && t.v >= s0 && t.v <= s1); if (arr.length) grupos.push([`${ddmm(s0)} a ${ddmm(s1)}`, arr]); }
    }
    const segs = [...new Set(it.map((t) => t.s))].map((sg) => [sg, it.filter((t) => t.s === sg)]).sort((x, y) => soma(y[1]) - soma(x[1]));
    const lista = it.slice().sort((x, y) => x.v.localeCompare(y.v) || vt(y) - vt(x));
    return `<div class="detw">
      <div class="card"><h3 style="margin:0 0 6px">${modo === "sem" ? "Por vencimento e empresa" : "Por semana e empresa"}</h3><div class="scroll"><table>${cab(modo === "sem" ? "Vencimento" : "Semana")}<tbody>${grupos.map(([r, arr]) => linha(r, arr)).join("")}</tbody>${rod}</table></div></div>
      <div class="card"><h3 style="margin:0 0 6px">Por segmento e empresa</h3><div class="scroll"><table>${cab("Segmento")}<tbody>${segs.map(([sg, arr]) => linha(sg === "COMPRA SIMULADA" || sg === "PROJETO APROVADO" ? `<span class="tag simtag">${sg}</span>` : esc(sg) + (arr.some((t) => t.est) ? ` <span class="tag esttag" title="inclui estimativa de despesa ainda não lançada">${arr.every((t) => t.est) ? "estimado" : "inclui estimativa"}</span>` : ""), arr)).join("")}</tbody>${rod}</table></div>
        <details class="v" style="margin-top:8px"><summary class="mute">Ver os ${lista.length} títulos</summary><div class="scroll"><table class="tit"><thead><tr><th>Venc.</th><th>Empresa</th><th class="l">Fornecedor</th><th class="l">Referência</th><th class="l">Segmento</th><th>Valor</th><th></th></tr></thead><tbody>${
          lista.map((t) => `<tr><td>${dmy(t.v)}</td><td class="l">${short(t.e)}</td><td class="wrapcell">${esc(t.f)}</td><td class="wrapcell">${esc(t.r)}</td><td class="l">${esc(t.s)}</td><td>${fmt(vt(t))}</td><td>${t.id && !t.sim && !t.est ? botaoCmt("fluxo", { ...t, x: vt(t) }) : ""}</td></tr>`).join("")}</tbody></table></div></details></div>
    </div>`;
  }

  /* ---------- painel de premissas ---------- */
  function listas() {
    const R = calcular({}), fim = R.fim, E = emps();
    const base = TIT.filter((t) => E.includes(t.e) && t.v <= fim);
    const porRef = {}; for (const t of base) porRef[t.g] = (porRef[t.g] || 0) + valorTit(t);
    for (const g of excRef) if (!(g in porRef)) porRef[g] = 0;
    const q = $("rBusca").value.trim().toUpperCase();
    const refs = Object.entries(porRef).filter(([g]) => !q || g.includes(q)).sort((a, b) => (excRef.has(b[0]) - excRef.has(a[0])) || b[1] - a[1]);
    $("rLista").innerHTML = refs.map(([g, v]) => `<label class="citem"><input type="checkbox" data-ref="${esc(g)}" ${excRef.has(g) ? "" : "checked"}><span>${esc(g)}</span><span class="mute">${fmt(v)}</span></label>`).join("") || '<p class="mute">Nada encontrado.</p>';
    const porSeg = {}; for (const t of base) porSeg[t.s] = (porSeg[t.s] || 0) + valorTit(t);
    $("sEstPer").textContent = MED_PER;
    const segsMed = {}; for (const e of E) for (const sg in MEDIA[e] || {}) segsMed[sg] = (segsMed[sg] || 0) + MEDIA[e][sg];
    $("eLista").innerHTML = Object.entries(segsMed).filter(([, v]) => v > 1).sort((a, b) => b[1] - a[1]).map(([sg, v]) => `<label class="citem"><input type="checkbox" data-est="${esc(sg)}" ${estSeg.has(sg) ? "checked" : ""}><span>${esc(sg)}</span><span class="mute">${fmt(v)}/mês</span></label>`).join("") || '<p class="mute">Sem histórico de pagamentos.</p>';
    $("sLista").innerHTML = Object.entries(porSeg).sort((a, b) => b[1] - a[1]).map(([sg, v]) => `<label class="citem"><input type="checkbox" data-seg="${esc(sg)}" ${excSeg.has(sg) ? "" : "checked"}><span>${esc(sg)}</span><span class="mute">${fmt(v)}</span></label>`).join("");
  }
  const abrir = (id) => $(id).classList.add("on");
  const fechar = (id) => $(id).classList.remove("on");
  $("bAjustar").onclick = () => { listas(); abrir("ovPrem"); $("fPrem").focus(); };
  $("fPrem").onclick = () => fechar("ovPrem");
  $("ovPrem").addEventListener("click", (e) => { if (e.target.id === "ovPrem") fechar("ovPrem"); });
  $("rBusca").addEventListener("input", listas);
  $("rLista").addEventListener("change", (e) => { const g = e.target.dataset.ref; if (g === undefined) return; e.target.checked ? excRef.delete(g) : excRef.add(g); render(); });
  $("sLista").addEventListener("change", (e) => { const g = e.target.dataset.seg; if (g === undefined) return; e.target.checked ? excSeg.delete(g) : excSeg.add(g); render(); });
  $("rTodas").onclick = () => { excRef.clear(); listas(); render(); };
  $("rPadrao").onclick = () => { excRef = new Set(EXC_PADRAO); listas(); render(); };
  $("sTodos").onclick = () => { excSeg.clear(); listas(); render(); };
  const num = (id, set) => $(id).addEventListener("change", (e) => { set(parse(e.target.value)); render(); });
  num("sAj", (v) => (aj = v)); num("sSim", (v) => (sim = v)); num("sMar", (v) => (margem = v)); num("sUsd", (v) => (usd = v)); num("sEur", (v) => (eur = v));
  $("sVenc").onchange = (e) => { comVenc = e.target.checked; render(); };
  $("sEst").onchange = (e) => { estimar = e.target.checked; render(); };
  $("sProj").onchange = (e) => { comProj = e.target.checked; render(); };
  $("eLista").addEventListener("change", (e) => { const g = e.target.dataset.est; if (g === undefined) return; e.target.checked ? estSeg.add(g) : estSeg.delete(g); render(); });

  /* ---------- avisos ---------- */
  let avEd = null;
  function abrirAviso(a) {
    avEd = a || null; $("aTxt").value = a?.texto || ""; $("aIni").value = a?.inicio || ""; $("aFim").value = a?.fim || "";
    $("aArq").style.display = a ? "" : "none"; $("aMsg").textContent = ""; abrir("ovAviso"); $("aTxt").focus();
  }
  if ($("bNovoAviso")) $("bNovoAviso").onclick = () => abrirAviso(null);
  $("fAv").onclick = () => fechar("ovAviso");
  $("ovAviso").addEventListener("click", (e) => { if (e.target.id === "ovAviso") fechar("ovAviso"); });
  $("xAvisos").addEventListener("click", (e) => { const id = e.target.dataset.aviso; if (id) abrirAviso(AVISOS.find((a) => String(a.id) === id)); });
  $("fmAv").onsubmit = async (e) => {
    e.preventDefault();
    const row = { texto: $("aTxt").value.trim(), inicio: $("aIni").value || null, fim: $("aFim").value || null, atualizado_por: ctx.user.id, atualizado_em: new Date().toISOString() };
    if (row.inicio && row.fim && row.fim < row.inicio) { $("aMsg").className = "msg err"; $("aMsg").textContent = "A data final é antes da inicial."; return; }
    const { error } = avEd ? await sb.from("avisos").update(row).eq("id", avEd.id) : await sb.from("avisos").insert(row);
    if (error) { $("aMsg").className = "msg err"; $("aMsg").textContent = "Não foi possível salvar: " + error.message; return; }
    fechar("ovAviso"); await carregarAvisos(); render();
  };
  $("aArq").onclick = async () => {
    if (!avEd || !confirm("Arquivar este aviso? Ele deixa de aparecer para todos.")) return;
    await sb.from("avisos").update({ ativo: false, atualizado_por: ctx.user.id, atualizado_em: new Date().toISOString() }).eq("id", avEd.id);
    fechar("ovAviso"); await carregarAvisos(); render();
  };

  /* ---------- simulador ---------- */
  let editando = null;
  function resumoForm() {
    const tot = parse($("mTot").value), ent = parse($("mEnt").value), n = parseInt($("mPar").value) || 0;
    $("mResumo").textContent = tot > 0 ? (n > 0 ? `${ent > 0 ? `Entrada de ${brl(ent)} + ` : ""}${n} parcela${n > 1 ? "s" : ""} de ${brl((tot - ent) / n)}` : `Pagamento único de ${brl(tot - ent)}${ent > 0 ? ` + entrada ${brl(ent)}` : ""}`) : "";
  }
  ["mTot", "mEnt", "mPar"].forEach((id) => $(id).addEventListener("input", resumoForm));
  function abrirSim(s) {
    editando = s || null;
    $("tSim").textContent = s ? "Editar simulação" : "Simular compra";
    $("mDesc").value = s?.descricao || ""; $("mEmp").value = s?.empresa || (fEmp !== "ALL" && EDIT.some((e) => e[0] === fEmp) ? fEmp : EDIT[0]?.[0]);
    $("mTot").value = s ? fmt(s.valor_total) : ""; $("mEnt").value = s && +s.entrada_valor ? fmt(s.entrada_valor) : "";
    $("mEntD").value = s?.entrada_data || hoje; $("mPar").value = s ? s.parcelas : 1; $("mPar1").value = s?.primeira_parcela || addM(hoje, 1);
    $("mSt").value = s?.status || "Simulação"; $("mObs").value = s?.observacao || "";
    $("mExcluir").style.display = s ? "" : "none"; $("mMsg").textContent = ""; resumoForm();
    abrir("ovSim"); $("mDesc").focus();
  }
  if ($("bNovaSim")) $("bNovaSim").onclick = () => abrirSim(null);
  $("fSim").onclick = () => fechar("ovSim");
  $("ovSim").addEventListener("click", (e) => { if (e.target.id === "ovSim") fechar("ovSim"); });
  $("fmSim").onsubmit = async (e) => {
    e.preventDefault();
    const tot = parse($("mTot").value), ent = parse($("mEnt").value), n = parseInt($("mPar").value);
    const m = $("mMsg"); m.className = "msg err";
    if (!(tot > 0)) { m.textContent = "Informe o valor total."; return; }
    if (ent > tot) { m.textContent = "A entrada não pode ser maior que o total."; return; }
    if (isNaN(n) || n < 0 || n > 120) { m.textContent = "Número de parcelas entre 0 e 120."; return; }
    const row = { descricao: $("mDesc").value.trim(), empresa: $("mEmp").value, valor_total: tot, entrada_valor: ent || 0, entrada_data: $("mEntD").value || hoje, parcelas: n, primeira_parcela: $("mPar1").value || null, status: $("mSt").value, observacao: $("mObs").value.trim() || null, atualizado_por: ctx.user.id, atualizado_em: new Date().toISOString() };
    row.ativa = !["Lançada no Volpe", "Descartada"].includes(row.status);
    m.className = "msg"; m.textContent = "Salvando…";
    const { error } = editando ? await sb.from("simulacoes").update(row).eq("id", editando.id) : await sb.from("simulacoes").insert(row);
    if (error) { m.className = "msg err"; m.textContent = "Não foi possível salvar: " + error.message; return; }
    fechar("ovSim"); await carregarSims(); render();
    $("secSims").scrollIntoView({ behavior: "smooth", block: "start" });
  };
  $("mExcluir").onclick = async () => {
    if (!editando || !confirm(`Excluir a simulação "${editando.descricao}"?`)) return;
    const { error } = await sb.from("simulacoes").delete().eq("id", editando.id);
    if (error) { $("mMsg").className = "msg err"; $("mMsg").textContent = error.message; return; }
    fechar("ovSim"); await carregarSims(); render();
  };
  $("xSims").addEventListener("click", (e) => { const id = e.target.dataset.edit; if (id) abrirSim(SIMS.find((s) => String(s.id) === id)); });
  $("xSims").addEventListener("change", async (e) => {
    const t = e.target, idA = t.dataset.ativa, idS = t.dataset.st; if (!idA && !idS) return;
    const row = { atualizado_por: ctx.user.id, atualizado_em: new Date().toISOString() };
    if (idA) row.ativa = t.checked;
    if (idS) { row.status = t.value; row.ativa = !["Lançada no Volpe", "Descartada"].includes(t.value); }
    const { error } = await sb.from("simulacoes").update(row).eq("id", idA || idS);
    if (error) alert("Não foi possível salvar: " + error.message);
    await carregarSims(); render();
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") ["ovPrem", "ovSim", "ovAviso"].forEach((id) => $(id)?.classList.remove("on")); });

  /* ---------- filtros e atualização ---------- */
  $("xTab").addEventListener("click", (e) => { const tr = e.target.closest("tr.wk"); if (!tr) return; const i = +tr.dataset.i; aberta = aberta === i ? null : i; render(); });
  $("xEmp").onchange = (e) => { fEmp = e.target.value; render(); };
  const OPC = { sem: [[5, "Próximas 5 semanas"], [9, "Próximas 9 semanas"], [13, "Próximas 13 semanas"], [17, "Próximas 17 semanas"], [26, "Próximas 26 semanas"]], mes: [[3, "Próximos 3 meses"], [6, "Próximos 6 meses"], [12, "Próximos 12 meses"]] };
  const opcoes = () => { const cur = modo === "sem" ? semanas : meses; $("xSem").innerHTML = OPC[modo].map(([v, t]) => `<option value="${v}" ${v === cur ? "selected" : ""}>${t}</option>`).join(""); };
  opcoes();
  $("xSem").onchange = (e) => { if (modo === "sem") semanas = +e.target.value; else meses = +e.target.value; aberta = null; render(); };
  $("xEntM").addEventListener("click", (e) => { const m = e.target.dataset.e; if (!m || m === entMode) return; if (m === "receb" && !RECOK) { alert("Sem acesso ao Contas a receber: as entradas ficam pela venda prevista."); return; } entMode = m; for (const b of $("xEntM").children) b.setAttribute("aria-pressed", b.dataset.e === m); render(); });
  $("xModo").addEventListener("click", (e) => { const m = e.target.dataset.m; if (!m || m === modo) return; modo = m; aberta = null; for (const b of $("xModo").children) b.setAttribute("aria-pressed", b.dataset.m === m); opcoes(); render(); });

  const timer = setInterval(async () => {
    if (!main.isConnected) { clearInterval(timer); return; }
    if (["ovPrem", "ovSim", "ovAviso"].some((id) => $(id).classList.contains("on"))) return;
    const foco = document.activeElement;
    if (foco && main.contains(foco) && /INPUT|SELECT|TEXTAREA/.test(foco.tagName)) return;
    try {
      const alt = await status();
      if (alt && alt !== ALTER) await carregar(); else await Promise.all([carregarSaldos(), carregarSims(), carregarAvisos()]);
      if (main.isConnected) render();
    } catch (e) {}
  }, 30000);

  try { await carregar(); } catch (e) { $("xBase").textContent = "Não foi possível carregar os dados: " + (e.message || e); return; }
  if (main.isConnected) render();
}
