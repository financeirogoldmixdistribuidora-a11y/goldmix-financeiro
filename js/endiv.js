import { sb, empresasVisiveis } from "./app.js?v=20261211144217";
import { CARD } from "./config.js?v=20261211144217";
import { $, esc, fmt, brl, mil, parse, ymd, dmy, short, refAgrupada, ehIntercompany } from "./util.js?v=20261211144217";

/* Endividamento — mesma lógica da página ENDIV do BI Alfa.
   Dívida = segmentos 212001/212002 (empréstimos e juros: capital de giro ou financiamento), 212003 (parcelamento de impostos)
   e 212005/212006 (FINIMP / câmbio). Limite: parcelas do mês ≤ 30% das vendas do mês (meta do Rodrigo). */

const addD = (s, n) => { const d = new Date(s + "T12:00:00"); d.setDate(d.getDate() + n); return ymd(d); };
const MES3 = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const nomeMes = (m) => MES3[+m.slice(5, 7) - 1] + "/" + m.slice(2, 4);
const milc = (v) => (Math.abs(v) < 500 ? 0 : v / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 0 }) + " mil";
const pct = (v) => (isFinite(v) ? (v * 100).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + "%" : "–");
const SEG_NOME = { "212001": "EMPRESTIMO CONTRATADO", "212002": "JUROS", "212003": "PARC IMPOSTOS", "212004": "TARIFAS", "212005": "FINIMP/CAMBIO", "212006": "TARIFAS FINIMP/CAMBIO" };
const PAI = { "DESPESA COM PESSOAL": 210, "DESPESAS COM VENDAS": 211, "DESPESAS ADM": 208, "INTANGIVEL": 220, "DESPESAS COM LOGISTICA": 209, "DESPESAS TRIBUTARIAS": 213, "IMPOSTO SOBRE LUCRO": 221, "DESPESAS FINANCEIRAS": 212 };
const CREDORES = ["BNB", "Bradesco", "Itaú", "FINIMP", "Parcelamento impostos", "Outros credores"];
const COR = { "BNB": "#000064", "Bradesco": "#4b4fa8", "Itaú": "#8f92d6", "FINIMP": "#1a7f4b", "Parcelamento impostos": "#b86e00", "Outros credores": "#9a9db0" };
// metas do Rodrigo (% da receita bruta): ideal / limite
const METAS = { "Endividamento": [null, 0.30], "Pessoal": [0.15, 0.18], "ADM": [0.07, 0.10], "Vendas": [0.02, 0.035] };

function categoria(t) {
  const seg = t.sc ? (SEG_NOME[t.sc] || "") : (t.sg || "").toUpperCase(), ref = t.r.toUpperCase(), pai = PAI[t.s] || 0;
  if (CARD[t.d] && pai !== 212) return "Cartões de crédito";
  if (seg === "FINIMP/CAMBIO" || seg === "TARIFAS FINIMP/CAMBIO") return "FINIMP / Câmbio";
  if (seg === "EMPRESTIMO CONTRATADO" || seg === "JUROS") return ref.includes("GIRO") || ref.includes("LIMITE") ? "Capital de giro" : "Financiamentos";
  if (seg === "PARC IMPOSTOS") return "Parcelamento de impostos";
  if (seg === "TARIFAS" || ref.includes("TARIFA")) return "Tarifas bancárias";
  if (pai === 210) return "Pessoal";
  if (pai === 211) return "Vendas";
  if (pai === 208 || pai === 220) return "ADM";
  return "Demais";
}
const DIVIDA = new Set(["Capital de giro", "Financiamentos", "FINIMP / Câmbio", "Parcelamento de impostos"]);
function credor(t) {
  const f = t.f.toUpperCase();
  if (t.cat === "FINIMP / Câmbio") return "FINIMP";
  if (t.cat === "Parcelamento de impostos") return "Parcelamento impostos";
  if (f.includes("NORDESTE")) return "BNB";
  if (f.includes("BRADESCO")) return "Bradesco";
  if (f.includes("ITA")) return "Itaú";
  return "Outros credores";
}

export async function telaEndiv(main) {
  const EMPV = empresasVisiveis("endiv");
  const hoje = ymd(new Date()), mes0 = hoje.slice(0, 7);
  let fEmp = "ALL", meses = 12, usd = 0, eur = 0, aj = 0, comAR = false, comInter = false, abertoCred = null;
  let TIT = [], PAGOS = [], VEND = {}, ultVenda = null;

  main.innerHTML = `
<header class="band hero" style="padding-bottom:18px"><div class="wrap">
  <div class="top"><div><h1>Endividamento</h1><div class="mute">Empréstimos, capital de giro, FINIMP e parcelamentos · limite: parcelas até 30% das vendas do mês</div></div>
    <div class="filters">
      <label class="mute">Empresa<br><select id="dEmp"><option value="ALL">Todas</option>${EMPV.map((e) => `<option value="${e[0]}">${e[1]}</option>`).join("")}</select></label>
      <label class="mute">Período<br><select id="dMes">${[[6, "Próximos 6 meses"], [12, "Próximos 12 meses"], [24, "Próximos 24 meses"], [36, "Próximos 36 meses"]].map(([v, t]) => `<option value="${v}" ${v === 12 ? "selected" : ""}>${t}</option>`).join("")}</select></label>
    </div></div>
  <div class="kpis">
    <div class="card kpi"><div class="mute">Dívida total em aberto</div><div class="num" id="kTot">–</div><div class="mute" id="kTotS"></div></div>
    <div class="card kpi"><div class="mute">Vence nos próximos 12 meses</div><div class="num" id="k12">–</div><div class="mute" id="k12S"></div></div>
    <div class="card kpi"><div class="mute">Mês mais pesado</div><div class="num" id="kPes">–</div><div class="mute" id="kPesS"></div></div>
    <div class="card kpi"><div class="mute">Parcelas ÷ vendas (6 meses)</div><div class="num" id="kPct">–</div><div class="mute" id="kPctS"></div></div>
  </div>
  <div class="premissas"><div class="chips">
      <label class="chip chk3">Câmbio US$ <input id="dUsd" inputmode="decimal" placeholder="Volpe"></label>
      <label class="chip chk3">€ <input id="dEur" inputmode="decimal" placeholder="Volpe"></label>
      <label class="chip chk3">Ajuste vendas % <input id="dAj" inputmode="decimal" value="0"></label>
      <label class="chip chk3"><input type="checkbox" id="dAR"> incluir AR</label>
      <label class="chip chk3"><input type="checkbox" id="dInter"> incluir intercompany (QUIT DIV / DIV ENTRE UND)</label>
    </div></div>
  <div class="mute" id="dBase" style="margin-top:10px">Carregando…</div>
</div></header>

<section class="band"><div class="wrap card">
  <div class="ahead"><h2>Parcelas de dívida por mês × limite de 30% das vendas</h2><div class="leg" style="margin:0" id="dLeg"></div></div>
  <div id="dChart" style="margin-top:12px"></div>
</div></section>

<section class="band" style="padding-top:0"><div class="wrap card">
  <h2>Vendas, compromissos e % das vendas (próximos 6 meses)</h2>
  <div class="mute">Compromissos = o que já foi pago no mês + o que está em aberto. Cores pelas metas: <span class="tag ok">dentro da meta</span><span class="tag warn">entre meta e limite</span><span class="tag hot">acima do limite</span></div>
  <div class="scroll" style="margin-top:10px"><table id="dComp" class="comp"></table></div>
</div></section>

<section class="band" style="padding-top:0"><div class="wrap card">
  <h2>Por credor</h2><div class="mute">Clique num credor para ver os contratos (referências).</div>
  <div class="scroll" style="margin-top:10px"><table id="dCred"></table></div>
</div></section>`;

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
  const mapT = (r, pago) => {
    const t = { v: r.vencimento, p: r.pagamento || null, e: r.empresa, s: r.seg_pai || "", sg: r.segmento || "", sc: r.seg_cod || "", d: r.tipo_doc || "", f: r.fornecedor || "", r: r.referencia || "", x: pago ? +(r.valor_pago || r.valor) : +r.valor, m: r.moeda, xm: +r.valor_moeda || 0 };
    t.cat = categoria(t); t.cr = DIVIDA.has(t.cat) ? credor(t) : null; t.g = refAgrupada(t.r); t.ic = ehIntercompany(t.r); t.ar = t.g === "AR" || t.g === "INVESTIMENTO AR";
    return t;
  };
  async function carregar() {
    const [t, p, v] = await Promise.all([
      pagina("titulos_pagar", "id,vencimento,empresa,seg_pai,segmento,seg_cod,tipo_doc,fornecedor,referencia,valor,moeda,valor_moeda", (q) => q.order("id")),
      pagina("titulos_pagos", "rateio_id,vencimento,pagamento,empresa,seg_pai,segmento,seg_cod,tipo_doc,fornecedor,referencia,valor,valor_pago", (q) => q.gte("pagamento", mes0 + "-01").order("rateio_id")),
      pagina("vendas_diarias", "data,empresa,valor", (q) => q.gte("data", addD(hoje, -500)).order("data")),
    ]);
    TIT = t.map((r) => mapT(r, false)); PAGOS = p.map((r) => mapT(r, true));
    VEND = {}; ultVenda = null;
    for (const r of v) { (VEND[r.empresa] = VEND[r.empresa] || {})[r.data] = +r.valor; if (!ultVenda || r.data > ultVenda) ultVenda = r.data; }
  }

  /* ---------- cálculos ---------- */
  const emps = () => (fEmp === "ALL" ? EMPV.map((e) => e[0]) : [fEmp]);
  const val = (t) => (t.p ? t.x : t.m === "USD" && usd > 0 ? t.xm * usd : t.m === "EUR" && eur > 0 ? t.xm * eur : t.x);
  const ok = (t, E) => E.includes(t.e) && (comAR || !t.ar) && (comInter || !t.ic);
  const venda = (E, d) => E.reduce((a, e) => a + (VEND[e]?.[d] || 0), 0);
  function vendasMes(E, m) { // real até ontem + previsão (ano anterior × tendência)
    const ult = ultVenda || addD(hoje, -1);
    let atual = 0, ant = 0; for (let i = 0; i < 90; i++) { atual += venda(E, addD(ult, -i)); ant += venda(E, addD(ult, -364 - i)); }
    const fator = ant > 0 ? atual / ant : null, media = atual / 90;
    const y = +m.slice(0, 4), mo = +m.slice(5, 7), dias = new Date(y, mo, 0).getDate();
    let s = 0;
    for (let i = 1; i <= dias; i++) {
      const d = `${m}-${String(i).padStart(2, "0")}`;
      if (d < hoje) s += venda(E, d);
      else { const aa = venda(E, addD(d, -364)); s += (fator && aa ? aa * fator : media) * (1 + aj / 100); }
    }
    return s;
  }
  const listaMeses = (n) => { const d = new Date(hoje + "T12:00:00"), out = []; for (let i = 0; i < n; i++) out.push(ymd(new Date(d.getFullYear(), d.getMonth() + i, 1)).slice(0, 7)); return out; };
  // compromissos do mês: pagos no mês (até hoje) + em aberto com vencimento no mês; no mês atual, os vencidos em aberto também
  function compromissos(E, m) {
    const P = m === mes0 ? PAGOS.filter((t) => ok(t, E) && t.p.slice(0, 7) === m) : [];
    const A = TIT.filter((t) => ok(t, E) && (t.v.slice(0, 7) === m || (m === mes0 && t.v < hoje)));
    return P.concat(A);
  }

  /* ---------- desenho ---------- */
  function grafico(M, serie, limite) {
    const w = 1000, h = 330, pl = 70, pr = 16, pt = 26, pb = 40, n = M.length, cw = (w - pl - pr) / n, bw = Math.min(46, cw * 0.62);
    const tot = M.map((m) => CREDORES.reduce((a, c) => a + (serie[m][c] || 0), 0));
    let mx = Math.max(1, ...tot, ...M.map((m) => limite[m])) * 1.12;
    const y = (v) => pt + (mx - v) / mx * (h - pt - pb);
    const step = Math.pow(10, Math.floor(Math.log10(mx / 4))), st = [1, 2, 2.5, 5, 10].map((k) => k * step).find((s) => mx / s <= 5) || step * 10;
    let svg = `<svg viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="Parcelas de dívida por mês e limite de 30% das vendas" style="display:block;font:12px Inter,sans-serif">`;
    for (let v = 0; v <= mx; v += st) svg += `<line x1="${pl}" x2="${w - pr}" y1="${y(v)}" y2="${y(v)}" stroke="${v === 0 ? "#9a9db0" : "#e6e7ec"}"/><text x="${pl - 8}" y="${y(v) + 4}" text-anchor="end" fill="#5b5f6b">${milc(v)}</text>`;
    M.forEach((m, i) => {
      const cx = pl + cw * i + cw / 2; let acc = 0;
      for (const c of CREDORES) { const v = serie[m][c] || 0; if (!v) continue; svg += `<rect x="${cx - bw / 2}" y="${y(acc + v)}" width="${bw}" height="${y(acc) - y(acc + v)}" fill="${COR[c]}"><title>${nomeMes(m)} · ${c}: ${brl(v)}</title></rect>`; acc += v; }
      const acima = tot[i] > limite[m];
      if (tot[i]) svg += `<text x="${cx}" y="${y(tot[i]) - 6}" text-anchor="middle" font-weight="600" fill="${acima ? "#f14925" : "#111"}" paint-order="stroke" stroke="#fff" stroke-width="4">${milc(tot[i])}</text>`;
      svg += `<text x="${cx}" y="${h - pb + 18}" text-anchor="middle" fill="#5b5f6b">${nomeMes(m)}</text>`;
    });
    svg += `<polyline points="${M.map((m, i) => `${pl + cw * i + cw / 2},${y(limite[m])}`).join(" ")}" fill="none" stroke="#f14925" stroke-width="2" stroke-dasharray="6 4"/>`;
    M.forEach((m, i) => { svg += `<circle cx="${pl + cw * i + cw / 2}" cy="${y(limite[m])}" r="3.5" fill="#f14925"><title>${nomeMes(m)}: limite de 30% das vendas = ${brl(limite[m])}</title></circle>`; });
    return svg + "</svg>";
  }

  function render() {
    const E = emps(), M = listaMeses(meses), M6 = listaMeses(6);
    const D = TIT.filter((t) => ok(t, E) && t.cr);
    const tot = D.reduce((a, t) => a + val(t), 0), lim12 = String(+hoje.slice(0, 4) + 1) + hoje.slice(4);
    const d12 = D.filter((t) => t.v <= lim12), ultima = D.reduce((m, t) => (t.v > m ? t.v : m), "");
    $("kTot").textContent = mil(tot); $("kTotS").textContent = D.length ? `${D.length} parcelas · última em ${dmy(ultima)}` : "nenhuma dívida em aberto";
    $("k12").textContent = mil(d12.reduce((a, t) => a + val(t), 0)); $("k12S").textContent = `${d12.length} parcelas até ${dmy(lim12)}`;
    // série por mês e credor (inclui pagos no mês atual)
    const serie = {}, limite = {}, vend = {};
    for (const m of M) {
      serie[m] = {}; vend[m] = vendasMes(E, m); limite[m] = vend[m] * 0.30;
      for (const t of compromissos(E, m)) if (t.cr) serie[m][t.cr] = (serie[m][t.cr] || 0) + val(t);
    }
    const totM = (m) => CREDORES.reduce((a, c) => a + (serie[m]?.[c] || 0), 0);
    const pes = M.slice(0, 12).reduce((b, m) => (!b || totM(m) > totM(b) ? m : b), null);
    $("kPes").textContent = pes ? nomeMes(pes) : "–"; $("kPesS").textContent = pes ? `${brl(totM(pes))} em parcelas (${pct(totM(pes) / vend[pes])} das vendas)` : "";
    const s6 = M6.reduce((a, m) => a + totM(m), 0), v6 = M6.reduce((a, m) => a + vend[m], 0), p6 = s6 / v6;
    $("kPct").textContent = pct(p6); $("kPct").className = "num " + (p6 > 0.30 ? "neg" : "pos"); $("kPctS").textContent = p6 > 0.30 ? `acima do limite de 30% · ${brl(s6)} de ${brl(v6)}` : `dentro do limite de 30% · ${brl(s6)} de ${brl(v6)}`;
    $("dBase").textContent = `Dívida em aberto no Volpe${comAR ? "" : " · sem o investimento do AR"}${comInter ? "" : " · sem intercompany"} · vendas: realizadas até ontem e previstas pelo ano anterior × tendência${aj ? ` ${aj > 0 ? "+" : ""}${aj}%` : ""} · no mês atual entram também as parcelas já pagas`;
    $("dLeg").innerHTML = CREDORES.filter((c) => M.some((m) => serie[m][c])).map((c) => `<span><i style="background:${COR[c]}"></i>${c}</span>`).join("") + `<span><i style="background:#f14925;height:3px"></i>Limite 30% das vendas</span>`;
    $("dChart").innerHTML = grafico(M, serie, limite);

    // tabela de compromissos x vendas (6 meses)
    const LIN = [["Endividamento", (t) => DIVIDA.has(t.cat)], ["Cartões de crédito", (t) => t.cat === "Cartões de crédito"], ["Pessoal", (t) => t.cat === "Pessoal"], ["ADM", (t) => t.cat === "ADM"], ["Vendas", (t) => t.cat === "Vendas"], ["Demais despesas", (t) => !DIVIDA.has(t.cat) && !["Cartões de crédito", "Pessoal", "ADM", "Vendas"].includes(t.cat)]];
    const C = {}; for (const m of M6) C[m] = compromissos(E, m);
    const cor = (nome, p) => { const mt = METAS[nome]; if (!mt || !isFinite(p)) return ""; if (p > mt[1]) return "hot"; if (mt[0] !== null && p > mt[0]) return "warn"; return "ok"; };
    const cel = (nome, v, m) => { const p = v / vend[m], c = cor(nome, p); return `<td><div>${fmt(v)}</div><div class="pc ${c}">${pct(p)}</div></td>`; };
    let html = `<thead><tr><th></th>${M6.map((m) => `<th>${nomeMes(m)}</th>`).join("")}<th>Total</th></tr></thead><tbody>`;
    html += `<tr class="rv"><td><b>Vendas</b><div class="mute" style="font-size:12px">${aj ? `previsão ${aj > 0 ? "+" : ""}${aj}%` : "realizado + previsto"}</div></td>${M6.map((m) => `<td><b>${fmt(vend[m])}</b></td>`).join("")}<td><b>${fmt(v6)}</b></td></tr>`;
    for (const [nome, f] of LIN) {
      const vals = M6.map((m) => C[m].filter(f).reduce((a, t) => a + val(t), 0)), tt = vals.reduce((a, b) => a + b, 0);
      const mt = METAS[nome];
      html += `<tr><td>${nome}${mt ? `<div class="mute" style="font-size:12px">${mt[0] !== null ? `meta ${pct(mt[0])} · ` : ""}limite ${pct(mt[1])}</div>` : ""}</td>${vals.map((v, i) => cel(nome, v, M6[i])).join("")}<td><div>${fmt(tt)}</div><div class="pc ${cor(nome, tt / v6)}">${pct(tt / v6)}</div></td></tr>`;
    }
    const totC = M6.map((m) => C[m].reduce((a, t) => a + val(t), 0)), tC = totC.reduce((a, b) => a + b, 0);
    html += `</tbody><tfoot><tr><td>Total de compromissos</td>${totC.map((v, i) => `<td>${fmt(v)}<div class="pc">${pct(v / vend[M6[i]])}</div></td>`).join("")}<td>${fmt(tC)}<div class="pc">${pct(tC / v6)}</div></td></tr>
      <tr><td>Sobra (vendas − compromissos)</td>${M6.map((m, i) => { const s = vend[m] - totC[i]; return `<td class="${s < 0 ? "neg" : "pos"}">${fmt(s)}</td>`; }).join("")}<td class="${v6 - tC < 0 ? "neg" : "pos"}">${fmt(v6 - tC)}</td></tr></tfoot>`;
    $("dComp").innerHTML = html;

    // por credor
    const porC = CREDORES.map((c) => {
      const it = D.filter((t) => t.cr === c); if (!it.length) return null;
      const prox = it.filter((t) => t.v >= hoje).sort((a, b) => a.v.localeCompare(b.v))[0], venc = it.filter((t) => t.v < hoje);
      return { c, it, tot: it.reduce((a, t) => a + val(t), 0), d12: it.filter((t) => t.v <= lim12).reduce((a, t) => a + val(t), 0), n: it.length, ult: it.reduce((m, t) => (t.v > m ? t.v : m), ""), prox, venc: venc.reduce((a, t) => a + val(t), 0) };
    }).filter(Boolean).sort((a, b) => b.tot - a.tot);
    $("dCred").innerHTML = porC.length ? `<thead><tr><th>Credor</th><th>Saldo devedor</th><th>Próx. 12 meses</th><th>Parcelas</th><th>Próxima parcela</th><th>Última parcela</th><th>Vencido em aberto</th></tr></thead><tbody>` +
      porC.map((r) => {
        let h = `<tr class="wk" data-c="${esc(r.c)}" style="cursor:pointer"><td><button class="link"><i class="dot" style="background:${COR[r.c]}"></i>${esc(r.c)}</button></td><td><b>${fmt(r.tot)}</b></td><td>${fmt(r.d12)}</td><td>${r.n}</td><td>${r.prox ? `${dmy(r.prox.v)} · ${fmt(val(r.prox))}` : "–"}</td><td>${dmy(r.ult)}</td><td class="${r.venc ? "neg" : ""}">${r.venc ? fmt(r.venc) : ""}</td></tr>`;
        if (abertoCred === r.c) {
          const g = {}; for (const t of r.it) { const k = t.g + " · " + short(t.e); (g[k] = g[k] || []).push(t); }
          h += `<tr><td colspan="7" style="background:var(--soft);white-space:normal" class="l"><table class="tit"><thead><tr><th class="l">Referência · empresa</th><th>Saldo</th><th>Próx. 12 meses</th><th>Parcelas</th><th>De</th><th>Até</th></tr></thead><tbody>${
            Object.entries(g).sort((a, b) => b[1].reduce((s, t) => s + val(t), 0) - a[1].reduce((s, t) => s + val(t), 0)).map(([k, it]) => `<tr><td class="wrapcell">${esc(k)}</td><td>${fmt(it.reduce((s, t) => s + val(t), 0))}</td><td>${fmt(it.filter((t) => t.v <= lim12).reduce((s, t) => s + val(t), 0))}</td><td>${it.length}</td><td>${dmy(it.reduce((m, t) => (!m || t.v < m ? t.v : m), ""))}</td><td>${dmy(it.reduce((m, t) => (t.v > m ? t.v : m), ""))}</td></tr>`).join("")}</tbody></table></td></tr>`;
        }
        return h;
      }).join("") + `</tbody><tfoot><tr><td>Total</td><td>${fmt(tot)}</td><td>${fmt(d12.reduce((a, t) => a + val(t), 0))}</td><td>${D.length}</td><td></td><td></td><td></td></tr></tfoot>` : `<tbody><tr><td class="mute">Nenhuma dívida em aberto.</td></tr></tbody>`;
  }

  $("dCred").addEventListener("click", (e) => { const tr = e.target.closest("tr.wk"); if (!tr) return; abertoCred = abertoCred === tr.dataset.c ? null : tr.dataset.c; render(); });
  $("dEmp").onchange = (e) => { fEmp = e.target.value; render(); };
  $("dMes").onchange = (e) => { meses = +e.target.value; render(); };
  const num = (id, set) => $(id).addEventListener("change", (e) => { set(parse(e.target.value)); render(); });
  num("dUsd", (v) => (usd = v)); num("dEur", (v) => (eur = v)); num("dAj", (v) => (aj = v));
  $("dAR").onchange = (e) => { comAR = e.target.checked; render(); };
  $("dInter").onchange = (e) => { comInter = e.target.checked; render(); };

  const timer = setInterval(async () => {
    if (!main.isConnected) { clearInterval(timer); return; }
    const foco = document.activeElement; if (foco && main.contains(foco) && /INPUT|SELECT/.test(foco.tagName)) return;
    try { await carregar(); if (main.isConnected) render(); } catch (e) {}
  }, 120000);

  try { await carregar(); } catch (e) { $("dBase").textContent = "Não foi possível carregar: " + (e.message || e); return; }
  if (main.isConnected) render();
}
