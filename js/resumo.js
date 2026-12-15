// Resumo da diretoria: tela inicial de Rodrigo, Marcelo, Liliane e Samuel (módulo "resumo").
// Só leitura, montada com os mesmos dados das outras páginas: títulos a pagar/pagos, vendas, saldos e a DRE do último mês fechado.
import { sb, ctx } from "./app.js?v=20261215154559";
import { CARD } from "./config.js?v=20261215154559";
import { $, esc, ymd, dmy, short, ehIntercompany } from "./util.js?v=20261215154559";
import { pendentesParaMim, avisarAprovacoes } from "./aprovacoes.js?v=20261215154559";
import { regraDre } from "./dre.js?v=20261215154559";

const R = (v) => (v < 0 ? "−" : "") + "R$ " + Math.round(Math.abs(v)).toLocaleString("pt-BR");
const P = (v) => (v * 100).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + "%";
const addD = (d, n) => { const x = new Date(d + "T12:00:00"); x.setDate(x.getDate() + n); return ymd(x); };
const MES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const DIA = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const semAc = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().trim();

async function pagina(tab, cols, filtro) {
  const out = [];
  for (let i = 0; ; i += 1000) {
    let q = sb.from(tab).select(cols); if (filtro) q = filtro(q);
    const { data, error } = await q.range(i, i + 999); if (error) throw error;
    out.push(...data); if (data.length < 1000) break;
  }
  return out;
}

// tipo do pagamento para a lista dos maiores
function tipo(t) {
  const c = String(t.seg_cod || "").trim(), sg = semAc(t.segmento), pai = semAc(t.seg_pai);
  if (CARD[t.tipo_doc]) return ["Cartões", "neutro"];
  if (c === "212005" || sg.includes("FINIMP")) return ["FINIMP", "pro"];
  if (c === "212001" || c === "212002" || sg.includes("EMPRESTIMO") || sg === "JUROS") return ["Empréstimo", "accent"];
  if (c === "216003" || sg.includes("INTERNAC") || sg.includes("IMPORT")) return ["Importação", "pro"];
  if (c.startsWith("216")) return ["Mercadoria", "neutro"];
  if (c.startsWith("215") || pai.includes("MELHORIA") || sg.includes("MELHORIA") || sg.includes("REFORMA")) return ["Melhorias", "ok"];
  if (c.startsWith("214") || pai.includes("INVESTIMENTO") || pai.includes("IMOBILIZ")) return ["Investimento", "ok"];
  if (c.startsWith("217") || sg.includes("PROVISAO ESPECIAL")) return ["Provisão especial", "accent"];
  if (c === "218004" || sg === "ADL") return ["ADL", "accent"];
  if (c.startsWith("218")) return ["Retirada diretoria", "accent"];
  if (c.startsWith("210") || pai.includes("PESSOAL")) return ["Pessoal", "neutro"];
  if (c.startsWith("213") || pai.includes("TRIBUT") || sg.includes("IMPOST")) return ["Impostos", "neutro"];
  const nome = (t.seg_pai || "Outros").toLowerCase();
  return [nome.charAt(0).toUpperCase() + nome.slice(1), "neutro"];
}

export async function telaResumo(main) {
  const hoje = ymd(new Date()), d0 = new Date(hoje + "T12:00:00");
  const iniMes = hoje.slice(0, 8) + "01", fimMes = ymd(new Date(d0.getFullYear(), d0.getMonth() + 1, 0));
  const diasMes = +fimMes.slice(8), diaHoje = +hoje.slice(8);
  const ant = (d) => `${+d.slice(0, 4) - 1}${d.slice(4)}`; // mesmo dia do ano anterior
  const fim30 = addD(hoje, 30), fim7 = addD(hoje, 7);
  const mFech = ymd(new Date(d0.getFullYear(), d0.getMonth() - 1, 1)).slice(0, 7); // último mês fechado
  const ini3 = ymd(new Date(d0.getFullYear(), d0.getMonth() - 3, 1)); // 3 meses fechados (média das exceções)
  const h = new Date().getHours(), saud = h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite";

  main.innerHTML = `<section class="band"><div class="wrap resumo">
    <div class="rsHead"><div><h1>${saud}, ${esc(ctx.perfil.nome.split(" ")[0])}</h1><div class="mute" id="rsSub">${DIA[d0.getDay()]}, ${dmy(hoje).slice(0, 5)} · carregando…</div></div></div>
    <div id="rsAprov"></div>
    <h2 class="rsSec">Caixa de hoje</h2><div class="rsGrid" id="rsCaixa"><div class="mute">Carregando…</div></div>
    <h2 class="rsSec">${MES[d0.getMonth()].replace(/^./, (c) => c.toUpperCase())}: o que entrou e o que sai</h2><div class="card rsMes" id="rsMes"></div>
    <h2 class="rsSec">Maiores pagamentos dos próximos 30 dias</h2><div class="card rsLista" id="rsMaiores"></div>
    <h2 class="rsSec">Fora do normal</h2><div class="card rsLista" id="rsExc"></div>
  </div></section>`;

  // aprovações (o que pede ação fica em cima)
  pendentesParaMim().then((L) => {
    if (!main.isConnected || !L.length) return;
    const tot = L.reduce((s, o) => s + (o.valor || 0), 0);
    $("rsAprov").innerHTML = `<div class="rsAviso"><span>⚠ ${L.length} ${L.length === 1 ? "aprovação esperando" : "aprovações esperando"} você · ${R(tot)}</span><button type="button" id="rsAprovBt">Aprovar agora</button></div>`;
    $("rsAprovBt").onclick = () => avisarAprovacoes(true);
  }).catch(() => {});

  try {
    const [abertos, pagos, vend, s, c, vdre] = await Promise.all([
      pagina("titulos_pagar", "volpe_id,vencimento,emissao,empresa,centro_custo,seg_pai,segmento,seg_cod,tipo_doc,fornecedor,referencia,documento,valor", (q) => q.order("id")),
      pagina("titulos_pagos", "volpe_id,vencimento,pagamento,emissao,empresa,centro_custo,seg_pai,segmento,seg_cod,referencia,valor,valor_pago", (q) => q.or(`vencimento.gte.${ini3},emissao.gte.${mFech}-01`).order("rateio_id")),
      pagina("vendas_diarias", "data,valor", (q) => q.gte("data", addD(hoje, -470)).order("data")),
      sb.from("saldos_bancarios").select("empresa,saldo,atualizado_em"), sb.from("caixas_internos").select("empresa,saldo"),
      pagina("vendas_dre", "data,garantia,valor,cmv", (q) => q.gte("data", mFech + "-01").lte("data", mFech + "-31").order("data")),
    ]);
    if (!main.isConnected) return;
    const A = abertos.filter((t) => !ehIntercompany(t.referencia)).map((t) => ({ ...t, valor: +t.valor }));
    const PG = pagos.filter((t) => !ehIntercompany(t.referencia)).map((t) => ({ ...t, valor: +t.valor, valor_pago: +(t.valor_pago ?? t.valor) }));
    const V = {}; for (const r of vend) V[r.data] = (V[r.data] || 0) + +r.valor;
    const somaV = (a, b) => { let x = 0; for (let d = a; d <= b; d = addD(d, 1)) x += V[d] || 0; return x; };

    // ---- caixa de hoje
    const saldo = (s.data || []).concat(c.data || []).reduce((a, r) => a + +r.saldo, 0);
    const atu = (s.data || []).map((r) => r.atualizado_em).filter(Boolean).sort().pop();
    const venc = A.filter((t) => t.vencimento < hoje), hojeL = A.filter((t) => t.vencimento === hoje);
    const xVenc = venc.reduce((a, t) => a + t.valor, 0), xHoje = hojeL.reduce((a, t) => a + t.valor, 0), sobra = saldo - xHoje - xVenc;
    // projeção (como no Fluxo de caixa): entra a venda prevista (mesmo dia do ano anterior × crescimento dos últimos 90 dias), sai o que vence
    const ult = Object.keys(V).sort().pop() || addD(hoje, -1);
    const at90 = somaV(addD(ult, -89), ult), aa90 = somaV(addD(ult, -453), addD(ult, -364)), fator = aa90 > 0 ? at90 / aa90 : null;
    const prevVenda = (d) => { const aa = V[addD(d, -364)]; return fator && aa ? aa * fator : at90 / 90; };
    let sp = saldo - xVenc, negativo = null; const SAI = {};
    for (const t of A) if (t.vencimento >= hoje && t.vencimento <= fim30) SAI[t.vencimento] = (SAI[t.vencimento] || 0) + t.valor;
    for (let d = hoje; d <= fim30; d = addD(d, 1)) { sp += (d > hoje ? prevVenda(d) : 0) - (SAI[d] || 0); if (sp < 0 && !negativo) negativo = { d, x: sp }; }
    const x7 = A.filter((t) => t.vencimento > hoje && t.vencimento <= fim7).reduce((a, t) => a + t.valor, 0);
    const card = (l, v, sub = "", cls = "", ir = "") => `<a class="rsK" href="#/${ir}"><div class="mute">${l}</div><div class="num ${cls}">${v}</div>${sub ? `<div class="rsSub">${sub}</div>` : ""}</a>`;
    $("rsCaixa").innerHTML = card("Saldo em conta", R(saldo), atu ? `saldos de ${new Date(atu).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}` : "", "", "pagamentos")
      + card("Vence hoje", R(xHoje), xVenc > 0.5 ? `<span class="neg">+ ${R(xVenc)} vencidos (${venc.length})</span>` : "nada vencido", "", "contas")
      + card("Sobra do dia", R(sobra), "saldo − hoje − vencidos", sobra < 0 ? "neg" : "pos", "pagamentos")
      + card("Próximos 7 dias", R(x7), negativo ? `<span class="warnT">caixa negativo em ${dmy(negativo.d).slice(0, 5)} (${DIA[new Date(negativo.d + "T12:00:00").getDay()]})</span>` : "caixa positivo nos próximos 30 dias", "", "fluxo");

    // ---- mês: vendas × para pagar
    const vMes = somaV(iniMes, hoje), vAnt = somaV(ant(iniMes), ant(hoje)), varV = vAnt ? vMes / vAnt - 1 : null;
    const ultDiaVenda = Object.keys(V).filter((d) => d >= iniMes && d <= hoje).sort().pop();
    const diasCorr = ultDiaVenda ? +ultDiaVenda.slice(8) : diaHoje, proj = diasCorr ? vMes / diasCorr * diasMes : 0;
    const pagoMes = PG.filter((t) => t.vencimento >= iniMes && t.vencimento <= fimMes).reduce((a, t) => a + t.valor, 0);
    const abertoMes = A.filter((t) => t.vencimento >= iniMes && t.vencimento <= fimMes).reduce((a, t) => a + t.valor, 0);
    const totMes = pagoMes + abertoMes, pct = totMes ? pagoMes / totMes : 0;
    $("rsMes").innerHTML = `<div class="rsGrid3">
      <div><div class="mute">Vendemos (até dia ${diasCorr})</div><div class="num">${R(vMes)}</div><div class="rsSub">${varV == null ? "" : `<span class="${varV >= 0 ? "pos" : "neg"}">${varV >= 0 ? "+" : "−"}${P(Math.abs(varV))} vs ${MES[d0.getMonth()].slice(0, 3)}/${d0.getFullYear() - 1} no mesmo período</span>`}</div></div>
      <div><div class="mute">Para pagar no mês</div><div class="num">${R(totMes)}</div><div class="rsSub">já pago ${R(pagoMes)} · falta ${R(abertoMes)}</div></div>
      <div><div class="mute">Projeção de vendas do mês</div><div class="num">${R(proj)}</div><div class="rsSub">no ritmo atual (média por dia × ${diasMes} dias)</div></div></div>
      <div class="rsBarL"><span>Pago do mês</span><span>${P(pct)} pago · falta ${P(1 - pct)}</span></div><div class="rsBar" role="img" aria-label="${P(pct)} das contas do mês já pagas"><div style="width:${Math.min(100, pct * 100)}%"></div></div>`;

    // ---- maiores pagamentos (30 dias): junta rateios do mesmo título e as faturas de cartão
    const G = new Map();
    for (const t of A) {
      if (t.vencimento < hoje || t.vencimento > fim30) continue;
      const cartao = CARD[t.tipo_doc], k = cartao ? `C|${t.tipo_doc}|${t.vencimento}` : `T|${t.volpe_id}|${t.vencimento}`;
      let g = G.get(k);
      if (!g) { const [tp, cl] = tipo(t); g = { v: t.vencimento, x: 0, tp, cl, desc: cartao ? `Fatura ${cartao}` : [t.fornecedor, t.referencia].filter(Boolean).join(" · "), doc: t.documento, emps: new Set() }; G.set(k, g); }
      g.x += t.valor; g.emps.add(short(t.empresa));
    }
    const top = [...G.values()].sort((a, b) => b.x - a.x).slice(0, 8).sort((a, b) => (a.v < b.v ? -1 : a.v > b.v ? 1 : b.x - a.x));
    const totTop = top.reduce((a, g) => a + g.x, 0), tot30 = A.filter((t) => t.vencimento >= hoje && t.vencimento <= fim30).reduce((a, t) => a + t.valor, 0);
    $("rsMaiores").innerHTML = top.length ? `<table class="nosort rsTab"><thead><tr><th>Vence</th><th class="l">Descrição</th><th class="l">Tipo</th><th class="l">Unidade</th><th>Valor</th></tr></thead><tbody>` +
      top.map((g) => `<tr><td>${dmy(g.v).slice(0, 5)}<div class="mute rsSm">${DIA[new Date(g.v + "T12:00:00").getDay()].slice(0, 3)}</div></td><td class="l">${esc(g.desc)}</td><td class="l"><span class="rsTag ${g.cl}">${esc(g.tp)}</span></td><td class="l mute">${esc([...g.emps].join(" + "))}</td><td><b>${R(g.x)}</b></td></tr>`).join("") +
      `</tbody></table><div class="mute rsPe">Estes ${top.length} somam ${R(totTop)} de ${R(tot30)} que vencem nos próximos 30 dias. <a href="#/contas">Ver todos em Contas a pagar</a></div>` : `<p class="mute">Nada vence nos próximos 30 dias.</p>`;

    // ---- exceções
    const E = [];
    if (negativo) {
      const big = top.filter((g) => g.v <= negativo.d).sort((a, b) => b.x - a.x)[0];
      E.push(["hot", "⚠", `Caixa previsto negativo em ${dmy(negativo.d).slice(0, 5)} (${R(negativo.x)})${big ? ` — maior saída até lá: ${esc(big.tp)} ${R(big.x)} em ${dmy(big.v).slice(0, 5)}` : ""}`, "fluxo"]);
    }
    if (xVenc > 0.5) E.push(["hot", "⏰", `${venc.length} título(s) vencido(s) e não pago(s): ${R(xVenc)}`, "contas"]);
    if (atu && ymd(new Date(atu)) < hoje && d0.getDay() !== 0) E.push(["warn", "🏦", `Saldos bancários não foram atualizados hoje (última vez ${new Date(atu).toLocaleDateString("pt-BR")})`, "pagamentos"]);
    // segmentos do mês muito acima da média dos 3 meses fechados (pelo vencimento, pagos + em aberto)
    const porSeg = (L, a, b) => { const m = {}; for (const t of L) if (t.vencimento >= a && t.vencimento <= b && !CARD[t.tipo_doc]) { const k = t.segmento || t.seg_pai || "Sem segmento"; m[k] = (m[k] || 0) + t.valor; } return m; };
    const fim3 = addD(iniMes, -1), atual = porSeg([...PG, ...A], iniMes, fimMes), passado = porSeg(PG.concat(A.filter((t) => t.vencimento < iniMes)), ini3, fim3);
    const IGN = /FINIMP|EMPRESTIMO|COMPRA|MERCADORIA|INSUMO|DECIMO|13 SAL|FERIAS/; // previsíveis ou sazonais: não são exceção
    const alta = Object.entries(atual).map(([k, x]) => ({ k, x, med: (passado[k] || 0) / 3 })).filter((r) => !IGN.test(semAc(r.k)) && r.med > 1000 && r.x > r.med * 1.5 && r.x - r.med > 10000).sort((a, b) => (b.x - b.med) - (a.x - a.med)).slice(0, 3);
    for (const r of alta) E.push(["warn", "📈", `${esc(r.k.charAt(0) + r.k.slice(1).toLowerCase())}: ${R(r.x)} neste mês, ${P(r.x / r.med - 1)} acima da média dos últimos 3 meses (${R(r.med)})`, "contas"]);
    // margem líquida do último mês fechado (mesmas regras da DRE)
    const rec = vdre.filter((r) => !r.garantia).reduce((a, r) => a + +r.valor, 0), cmv = vdre.filter((r) => !r.garantia).reduce((a, r) => a + +r.cmv, 0), gar = vdre.filter((r) => r.garantia).reduce((a, r) => a + +r.cmv, 0);
    let desp = 0; for (const t of [...PG, ...A]) { if ((t.emissao || "").slice(0, 7) !== mFech) continue; if (regraDre(t)) desp += t.valor; }
    if (rec > 0) {
      const mg = (rec - cmv - gar - desp) / rec, nomeM = MES[+mFech.slice(5) - 1];
      const st = mg >= 0.15 ? ["ok", "✔", "meta atingida"] : mg >= 0.10 ? ["warn", "📊", "faixa de atenção"] : ["hot", "📉", "fora do limite"];
      E.push([st[0], st[1], `${nomeM.charAt(0).toUpperCase() + nomeM.slice(1)} fechou com margem líquida de ${P(mg)} (meta 15%) — ${st[2]}`, "dre"]);
    }
    $("rsExc").innerHTML = E.length ? E.map(([cl, ic, t, ir]) => `<a class="rsExc ${cl}" href="#/${ir}"><span aria-hidden="true">${ic}</span><span>${t}</span></a>`).join("") : `<p class="mute">Nada fora do normal hoje.</p>`;
    $("rsSub").textContent = `${DIA[d0.getDay()]}, ${dmy(hoje).slice(0, 5)} · atualizado ${new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} · clique nos cartões para ver o detalhe`;
  } catch (e) {
    if (main.isConnected) $("rsCaixa").innerHTML = `<p class="mute">Não foi possível carregar: ${esc(e.message || String(e))}</p>`;
  }
}
