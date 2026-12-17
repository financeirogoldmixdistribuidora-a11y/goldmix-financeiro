import { sb, podeVer, podeEditar, podeExportar, VER_COMO } from "./app.js?v=20261217141151";
import { $, esc, fmt, brl, parse, ymd, dmy, when } from "./util.js?v=20261217141151";
import { apurar, somar, mesesEntre, parametro } from "./fiscal_calc.js?v=20261217141151";

/* Fiscal · Apuração de impostos — a página FISCAL do BI Alfa (e o relatório "Fiscal") no sistema.
   Dados: fiscal_apuracao (Volpe/Vixen, por mês e empresa), fiscal_compras_nf (planilha de XML das compras de lentes),
   fiscal_parametros (alíquotas de PIS/COFINS e ajuste da base, com vigência). As fórmulas estão em fiscal_calc.js. */

const LOJAS = [["1", "Fortaleza", "FOR"], ["2", "GOLDFOR", "FOR"], ["3", "Belém", "BEL"], ["4", "GOLDBEL", "BEL"], ["5", "Natal", "NAT"], ["6", "Galpão", "FOR"], ["7", "LAB Next", "LAB"]];
const MES3 = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const MESN = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
const nomeMes = (m) => MES3[+m.slice(5, 7) - 1] + "/" + m.slice(2, 4);
const pct = (v) => (isFinite(v) && v !== null ? (v * 100).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + "%" : "–");
const milc = (v) => (Math.abs(v) < 500 ? 0 : v / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 0 }) + " mil";
const alq = (v) => (+v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "%";
const COR = { deb: "#000064", cred: "#8f92d6", icms: "#f14925", vend: "#000064", fat: "#8f92d6", pct: "#1a7f4b", nf: "#000064", cup: "#b86e00" };
const ITEM = { PIS: "Alíquota PIS (%)", COFINS: "Alíquota COFINS (%)", AJUSTE_BASE: "Ajuste da base PIS/COFINS (R$ por mês)" };

export const veApuracao = () => podeVer("fiscal_apuracao");

export async function telaApuracao(main) {
  const hoje = ymd(new Date()), mesAtual = hoje.slice(0, 7);
  const lojasVis = LOJAS.filter(([, , e]) => podeVer("fiscal_apuracao", e));
  const edita = podeEditar("fiscal_apuracao") && !VER_COMO;
  let ROWS = [], COMPRAS = [], PARAMS = [], atualizado = null;
  let sel = new Set(lojasVis.some(([k]) => k === "1") ? ["1"] : lojasVis.map(([k]) => k)); // o Alfa abria em Fortaleza
  let ano = hoje.slice(0, 4), mes = mesAtual, comTransf = false, soSem = false;

  main.innerHTML = `
<header class="band hero" style="padding-bottom:18px"><div class="wrap">
  <div class="top"><div><h1>Apuração de impostos</h1><div class="mute">ICMS (débito × crédito), PIS, COFINS e faturamento em NF e cupom · regras da página FISCAL do BI Alfa</div></div>
    <div class="filters">
      <label class="mute">Ano<br><select id="aAno"></select></label>
      <label class="mute">Mês dos indicadores<br><select id="aMes"></select></label>
    </div></div>
  <div class="premissas"><div class="chips" id="aLojas"></div>
    <div class="chips"><button type="button" class="chip" id="aTodas" style="border:0;cursor:pointer">Todas</button>
      <label class="chip chk3" title="O BI Alfa somava nas vendas a transferência entre unidades (tipo 24). O sistema, por padrão, deixa de fora."><input type="checkbox" id="aTransf"> somar transferência entre unidades nas vendas (como no Alfa)</label></div></div>
  <div class="kpis">
    <div class="card kpi"><div class="mute">Vendas</div><div class="num" id="kVen">–</div><div class="mute" id="kVenS"></div></div>
    <div class="card kpi"><div class="mute">Faturado (NF + cupom)</div><div class="num" id="kFat">–</div><div class="mute" id="kFatS"></div></div>
    <div class="card kpi"><div class="mute">ICMS a pagar</div><div class="num" id="kIcms">–</div><div class="mute" id="kIcmsS"></div></div>
    <div class="card kpi"><div class="mute">Crédito de ICMS</div><div class="num" id="kCred">–</div><div class="mute" id="kCredS"></div></div>
    <div class="card kpi"><div class="mute">PIS</div><div class="num" id="kPis">–</div><div class="mute" id="kPisS"></div></div>
    <div class="card kpi"><div class="mute">COFINS</div><div class="num" id="kCof">–</div><div class="mute" id="kCofS"></div></div>
    <div class="card kpi"><div class="mute">Total de impostos</div><div class="num" id="kImp">–</div><div class="mute" id="kImpS"></div></div>
    <div class="card kpi"><div class="mute">Saldo credor de ICMS</div><div class="num" id="kSal">–</div><div class="mute" id="kSalS"></div></div>
  </div>
  <div class="mute" id="aBase" style="margin-top:12px">Carregando…</div>
</div></header>

<section class="band"><div class="wrap card">
  <div class="ahead"><h2>Evolução do ICMS</h2><div class="leg" style="margin:0"><span><i style="background:${COR.deb}"></i>Débito</span><span><i style="background:${COR.cred}"></i>Crédito (importação + compras nacionais)</span><span><i style="background:${COR.icms};height:3px"></i>ICMS a pagar</span></div></div>
  <div id="gIcms" style="margin-top:12px"></div>
</div></section>

<section class="band" style="padding-top:0"><div class="wrap" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,520px),1fr));gap:16px">
  <div class="card"><div class="ahead"><h2>Vendas e faturamento</h2><div class="leg" style="margin:0"><span><i style="background:${COR.vend}"></i>Vendas</span><span><i style="background:${COR.fat}"></i>Faturado</span><span><i style="background:${COR.pct};height:3px"></i>% faturado</span></div></div><div id="gFat" style="margin-top:12px"></div></div>
  <div class="card"><div class="ahead"><h2>Composição do faturamento</h2><div class="leg" style="margin:0"><span><i style="background:${COR.nf}"></i>NF</span><span><i style="background:${COR.cup}"></i>Cupom</span></div></div><div id="gComp" style="margin-top:12px"></div></div>
</div></section>

<section class="band" style="padding-top:0"><div class="wrap card">
  <div class="ahead"><h2>Mês a mês</h2>${podeExportar() ? '<button type="button" id="aExp" data-exp>Exportar planilha</button>' : ""}</div>
  <div class="scroll" style="margin-top:10px"><table id="aTab"></table></div>
</div></section>

<section class="band" style="padding-top:0"><div class="wrap card">
  <div class="ahead"><h2>Compras nacionais de lentes (crédito de ICMS)</h2><label class="mute"><input type="checkbox" id="aSoSem"> só notas com item sem ICMS</label></div>
  <div class="mute" id="aCompS">NF-e de compra de lentes (NCM 9001.50.00) da planilha de XML, no período escolhido.</div>
  <div class="scroll" style="margin-top:10px"><table id="aComp"></table></div>
</div></section>

<section class="band" style="padding-top:0"><div class="wrap card">
  <h2>Parâmetros</h2>
  <div class="mute">Valem a partir do início (e até o fim, se preenchido). O cálculo usa o parâmetro vigente no último dia de cada mês.${edita ? "" : " Só quem pode editar este módulo altera."}</div>
  <div class="scroll" style="margin-top:10px"><table id="aPar" class="nosort"></table></div>
  ${edita ? `<form id="fPar" class="bar" style="margin-top:12px;flex-wrap:wrap;gap:8px;align-items:end">
    <label class="mute">Parâmetro<br><select id="pItem">${Object.entries(ITEM).map(([k, n]) => `<option value="${k}">${n}</option>`).join("")}</select></label>
    <label class="mute">Valor<br><input id="pVal" inputmode="decimal" required style="width:120px"></label>
    <label class="mute">Início<br><input type="date" id="pIni" required></label>
    <label class="mute">Fim (opcional)<br><input type="date" id="pFim"></label>
    <label class="mute">Observação<br><input id="pObs" style="width:220px"></label>
    <button class="pri">Incluir</button><span class="msg" id="pMsg"></span></form>` : ""}
</div></section>`;

  /* ---------- carga ---------- */
  async function pagina(tab, cols, ord) {
    const out = [];
    for (let i = 0; ; i += 1000) {
      const { data, error } = await sb.from(tab).select(cols).order(ord).range(i, i + 999); if (error) throw error;
      out.push(...data); if (data.length < 1000) break;
    }
    return out;
  }
  async function carregar() {
    const [r, c, p] = await Promise.all([
      pagina("fiscal_apuracao", "mes,loja,empresa,vendas,vendas_transf,fat_nf,fat_cupom,qt_nf,qt_cupom,debito_icms,credito_importacao,sincronizado_em", "mes"),
      pagina("fiscal_compras_nf", "chave,numero,emissao,emitente,cnpj_destinatario,loja,empresa,valor_lentes,base_icms,credito_icms,itens,itens_sem_icms,sincronizado_em", "chave"),
      pagina("fiscal_parametros", "id,item,valor,inicio,fim,obs", "id"),
    ]);
    ROWS = r; COMPRAS = c; PARAMS = p;
    atualizado = [...r, ...c].reduce((m, x) => (x.sincronizado_em > (m || "") ? x.sincronizado_em : m), null);
  }

  /* ---------- gráficos (SVG simples, como as outras páginas) ---------- */
  function eixo(mx, mn = 0) {
    const span = mx - mn || 1, step = Math.pow(10, Math.floor(Math.log10(span / 4)));
    return [1, 2, 2.5, 5, 10].map((k) => k * step).find((s) => span / s <= 5) || step * 10;
  }
  // barras (lado a lado ou empilhadas) + uma linha; linha em % usa o eixo da direita
  function combo(M, bars, line, { stacked = false, h = 300, w = 1000 } = {}) {
    const pl = 62, pr = line?.pct ? 50 : 16, pt = 24, pb = 40, n = M.length, cw = (w - pl - pr) / Math.max(n, 1);
    const tops = M.map((_, i) => (stacked ? bars.reduce((a, b) => a + Math.max(b.v[i], 0), 0) : Math.max(0, ...bars.map((b) => b.v[i]))));
    const mx = Math.max(1, ...tops, ...(line && !line.pct ? line.v : [])) * 1.14;
    const y = (v) => pt + (mx - v) / mx * (h - pt - pb), st = eixo(mx);
    const lmx = line?.pct ? Math.max(1, ...line.v.filter(isFinite)) * 1.14 : 0, yl = (v) => pt + (lmx - v) / lmx * (h - pt - pb);
    let s = `<svg viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="${esc(bars.map((b) => b.nome).join(", "))} por mês" style="display:block;font:12px Inter,sans-serif">`;
    for (let v = 0; v <= mx; v += st) s += `<line x1="${pl}" x2="${w - pr}" y1="${y(v)}" y2="${y(v)}" stroke="${v === 0 ? "#9a9db0" : "#e6e7ec"}"/><text x="${pl - 8}" y="${y(v) + 4}" text-anchor="end" fill="#5b5f6b">${milc(v)}</text>`;
    if (line?.pct) for (let v = 0; v <= lmx; v += eixo(lmx)) s += `<text x="${w - pr + 6}" y="${yl(v) + 4}" fill="#5b5f6b">${Math.round(v * 100)}%</text>`;
    const bw = stacked ? Math.min(46, cw * 0.62) : Math.min(28, (cw * 0.7) / bars.length);
    M.forEach((m, i) => {
      const cx = pl + cw * i + cw / 2; let acc = 0;
      bars.forEach((b, j) => {
        const v = Math.max(b.v[i], 0); if (!v) return;
        const x = stacked ? cx - bw / 2 : cx - (bw * bars.length) / 2 + j * bw, y0 = stacked ? y(acc + v) : y(v), hh = stacked ? y(acc) - y(acc + v) : y(0) - y(v);
        s += `<rect x="${x + (stacked ? 0 : 1)}" y="${y0}" width="${bw - (stacked ? 0 : 2)}" height="${Math.max(0, hh)}" fill="${b.cor}" rx="2"><title>${nomeMes(m)} · ${esc(b.nome)}: ${brl(b.v[i])}${b.dica ? " · " + b.dica(i) : ""}</title></rect>`;
        if (stacked && b.rot && hh > 16) s += `<text x="${cx}" y="${y0 + hh / 2 + 4}" text-anchor="middle" fill="#fff" font-size="10">${b.rot(i)}</text>`;
        acc += v;
      });
      if (stacked && tops[i]) s += `<text x="${cx}" y="${y(tops[i]) - 6}" text-anchor="middle" font-weight="600" fill="#111" paint-order="stroke" stroke="#fff" stroke-width="4">${milc(tops[i])}</text>`;
      s += `<text x="${cx}" y="${h - pb + 18}" text-anchor="middle" fill="#5b5f6b">${nomeMes(m)}</text>`;
    });
    if (line) {
      const yy = line.pct ? yl : y, pts = M.map((m, i) => [pl + cw * i + cw / 2, line.v[i], m]).filter((p) => isFinite(p[1]) && p[1] !== null);
      s += `<polyline points="${pts.map((p) => p[0] + "," + yy(p[1])).join(" ")}" fill="none" stroke="${line.cor}" stroke-width="2.5"/>`;
      for (const [x, v, m] of pts) s += `<circle cx="${x}" cy="${yy(v)}" r="4" fill="${line.cor}"><title>${nomeMes(m)} · ${esc(line.nome)}: ${line.pct ? pct(v) : brl(v)}</title></circle>${v ? `<text x="${x}" y="${yy(v) - 9}" text-anchor="middle" font-weight="600" fill="${line.cor}" paint-order="stroke" stroke="#fff" stroke-width="4">${line.pct ? pct(v) : milc(v)}</text>` : ""}`;
    }
    return s + "</svg>";
  }

  /* ---------- tela ---------- */
  const anos = () => { const s = new Set([hoje.slice(0, 4)]); for (const r of ROWS) s.add(r.mes.slice(0, 4)); return [...s].sort().reverse(); };
  function montarFiltros() {
    const comDados = new Set(ROWS.map((r) => r.loja));
    $("aLojas").innerHTML = lojasVis.filter(([k]) => comDados.has(k) || sel.has(k)).map(([k, n]) => `<label class="chip chk3"><input type="checkbox" data-l="${k}" ${sel.has(k) ? "checked" : ""}> ${esc(n)}</label>`).join("") || '<span class="chip">Nenhuma empresa liberada</span>';
    $("aAno").innerHTML = anos().map((a) => `<option ${a === ano ? "selected" : ""}>${a}</option>`).join("");
    const ult = ano === hoje.slice(0, 4) ? +hoje.slice(5, 7) : 12;
    if (mes !== "ANO" && (mes.slice(0, 4) !== ano || +mes.slice(5, 7) > ult)) mes = `${ano}-${String(ult).padStart(2, "0")}`;
    $("aMes").innerHTML = `<option value="ANO" ${mes === "ANO" ? "selected" : ""}>Ano inteiro</option>` + Array.from({ length: ult }, (_, i) => `${ano}-${String(i + 1).padStart(2, "0")}`).reverse().map((m) => `<option value="${m}" ${m === mes ? "selected" : ""}>${MESN[+m.slice(5, 7) - 1]}</option>`).join("");
  }

  function render() {
    const fimAno = ano === hoje.slice(0, 4) ? mesAtual : `${ano}-12`;
    const AP = apurar(ROWS, COMPRAS, PARAMS, sel, comTransf, fimAno > mesAtual ? fimAno : mesAtual);
    const M = mesesEntre(`${ano}-01`, fimAno);
    const L = M.map((m) => AP[m] || null);
    const P = mes === "ANO" ? somar(L.filter(Boolean)) : AP[mes];
    const per = mes === "ANO" ? `em ${ano}` : `em ${MESN[+mes.slice(5, 7) - 1].toLowerCase()}/${mes.slice(0, 4)}`;
    const set = (id, v, s, cls) => { $(id).textContent = v; $(id + "S").textContent = s; if (cls !== undefined) $(id).className = "num " + cls; };
    if (!P) {
      for (const k of ["kVen", "kFat", "kIcms", "kCred", "kPis", "kCof", "kImp", "kSal"]) set(k, "–", "");
    } else {
      set("kVen", brl(P.vend), comTransf ? `com transferência entre unidades (${brl(P.transf)})` : "sem transferência entre unidades");
      set("kFat", brl(P.fat), `${pct(P.fat / P.vend)} das vendas · NF ${pct(P.nf / P.fat)} · cupom ${pct(P.cup / P.fat)}`);
      set("kIcms", brl(P.icms), `${pct(P.icms / P.fat)} do faturado · débito ${brl(P.deb)}`, P.icms > 0 ? "neg" : "");
      set("kCred", brl(P.cred), `${pct(P.cred / P.deb)} do débito · importação ${brl(P.cimp)} · nacionais ${brl(P.cnac)}`);
      set("kPis", brl(P.pis), `alíquota ${alq(P.aPis)}`);
      set("kCof", brl(P.cofins), `alíquota ${alq(P.aCof)}`);
      set("kImp", brl(P.imp), `${pct(P.imp / P.vend)} das vendas · ICMS + PIS + COFINS`);
      set("kSal", brl(P.saldo), `${mes === "ANO" ? "no fim do período" : "no fim do mês"} · anterior ${brl(P.saldoAnt)}`, P.saldo > 0 ? "pos" : "");
    }
    const nomes = LOJAS.filter(([k]) => sel.has(k)).map(([, n]) => n).join(" + ") || "nenhuma empresa";
    const semEmp = COMPRAS.filter((c) => !c.loja && c.emissao && c.emissao.slice(0, 4) === ano).length;
    $("aBase").innerHTML = `${esc(nomes)} · indicadores ${per}${P && P.nfSem ? ` · <b>${P.nfSem} NF de compra com item sem ICMS</b>` : ""}${semEmp ? ` · ${semEmp} NF de compra sem destinatário conhecido em ${ano} (fora do cálculo)` : ""} · atualizado ${atualizado ? when(atualizado) : "–"}`;

    // gráficos
    const v = (k) => L.map((a) => (a ? a[k] : 0));
    $("gIcms").innerHTML = combo(M, [{ nome: "Débito", cor: COR.deb, v: v("deb") }, { nome: "Crédito", cor: COR.cred, v: v("cred"), dica: (i) => `importação ${brl(L[i]?.cimp || 0)} · nacionais ${brl(L[i]?.cnac || 0)}` }], { nome: "ICMS a pagar", cor: COR.icms, v: v("icms") });
    $("gFat").innerHTML = combo(M, [{ nome: "Vendas", cor: COR.vend, v: v("vend") }, { nome: "Faturado", cor: COR.fat, v: v("fat") }], { nome: "% faturado", cor: COR.pct, pct: true, v: L.map((a) => (a && a.vend ? a.fat / a.vend : null)) }, { h: 330, w: 600 });
    $("gComp").innerHTML = combo(M, [{ nome: "NF", cor: COR.nf, v: v("nf"), rot: (i) => (L[i]?.fat ? pct(L[i].nf / L[i].fat) : "") }, { nome: "Cupom", cor: COR.cup, v: v("cup"), rot: (i) => (L[i]?.fat ? pct(L[i].cup / L[i].fat) : "") }], null, { stacked: true, h: 330, w: 600 });

    // tabela mês a mês
    const COLS = [["Vendas", "vend"], ["Faturado NF", "nf"], ["Faturado cupom", "cup"], ["% faturado", (a) => pct(a.fat / a.vend)], ["Débito ICMS", "deb"], ["Crédito importação", "cimp"], ["Crédito nacionais", "cnac"], ["Saldo credor", "saldo"], ["ICMS a pagar", "icms"], ["PIS", "pis"], ["COFINS", "cofins"], ["Total impostos", "imp"], ["% s/ vendas", (a) => pct(a.imp / a.vend)]];
    const cel = (a, c) => (typeof c[1] === "function" ? c[1](a) : fmt(a[c[1]]));
    const T = somar(L.filter(Boolean));
    $("aTab").innerHTML = `<thead><tr><th class="l">Mês</th>${COLS.map((c) => `<th>${c[0]}</th>`).join("")}</tr></thead><tbody>${
      M.map((m, i) => (L[i] ? `<tr${m === mes ? ' style="background:var(--soft)"' : ""}><td class="l">${nomeMes(m)}</td>${COLS.map((c) => `<td class="${c[1] === "icms" && L[i].icms > 0 ? "neg" : ""}">${cel(L[i], c)}</td>`).join("")}</tr>` : "")).join("")
    }</tbody>${T ? `<tfoot><tr><td class="l">${ano}</td>${COLS.map((c) => `<td>${c[1] === "saldo" ? fmt(T.saldo) : cel(T, c)}</td>`).join("")}</tr></tfoot>` : ""}`;

    // compras nacionais do período
    const noPer = (c) => c.emissao && (mes === "ANO" ? c.emissao.slice(0, 4) === ano : c.emissao.slice(0, 7) === mes);
    const CP = COMPRAS.filter((c) => noPer(c) && (sel.has(c.loja) || !c.loja) && (!soSem || c.itens_sem_icms > 0)).sort((a, b) => (b.emissao || "").localeCompare(a.emissao || ""));
    const nomeLoja = (k) => (LOJAS.find((l) => l[0] === k) || [k, "sem destinatário"])[1];
    $("aComp").innerHTML = CP.length ? `<thead><tr><th>Emissão</th><th>NF</th><th class="l">Fornecedor</th><th class="l">Empresa</th><th>Valor das lentes</th><th>Base ICMS</th><th>Crédito ICMS</th><th>Itens</th><th>Sem ICMS</th></tr></thead><tbody>${CP.map((c) => `<tr><td>${dmy(c.emissao)}</td><td title="${esc(c.chave)}">${esc(c.numero || "")}</td><td class="l">${esc(c.emitente || "")}</td><td class="l${c.loja ? "" : " warnT"}">${esc(nomeLoja(c.loja))}</td><td>${fmt(c.valor_lentes)}</td><td>${fmt(c.base_icms)}</td><td>${fmt(c.credito_icms)}</td><td>${c.itens}</td><td class="${c.itens_sem_icms ? "warnT" : ""}">${c.itens_sem_icms || ""}</td></tr>`).join("")}</tbody><tfoot><tr><td colspan="4" class="l">${CP.length} notas</td><td>${fmt(CP.reduce((a, c) => a + +c.valor_lentes, 0))}</td><td>${fmt(CP.reduce((a, c) => a + +c.base_icms, 0))}</td><td>${fmt(CP.reduce((a, c) => a + +c.credito_icms, 0))}</td><td>${CP.reduce((a, c) => a + c.itens, 0)}</td><td>${CP.reduce((a, c) => a + c.itens_sem_icms, 0) || ""}</td></tr></tfoot>`
      : `<tbody><tr><td class="mute">${COMPRAS.length ? "Nenhuma nota de compra de lentes no período." : "As compras nacionais ainda não foram carregadas (falta configurar a planilha no servidor)."}</td></tr></tbody>`;

    // parâmetros
    const ordP = [...PARAMS].sort((a, b) => a.item.localeCompare(b.item) || b.inicio.localeCompare(a.inicio));
    $("aPar").innerHTML = `<thead><tr><th class="l">Parâmetro</th><th>Valor</th><th>Início</th><th>Fim</th><th class="l">Observação</th>${edita ? "<th></th>" : ""}</tr></thead><tbody>${ordP.map((p) => {
      const vig = p.inicio <= hoje && (!p.fim || p.fim >= hoje) && parametro(PARAMS, p.item, hoje) === +p.valor;
      return `<tr><td class="l">${esc(ITEM[p.item] || p.item)}${vig ? ' <span class="tag ok">vigente</span>' : ""}</td><td>${p.item === "AJUSTE_BASE" ? brl(+p.valor) : alq(p.valor)}</td><td>${dmy(p.inicio)}</td><td>${p.fim ? dmy(p.fim) : "–"}</td><td class="l wrapcell">${esc(p.obs || "")}</td>${edita ? `<td><button type="button" class="link" data-del="${p.id}">excluir</button></td>` : ""}</tr>`;
    }).join("")}</tbody>`;
  }

  /* ---------- eventos ---------- */
  $("aLojas").addEventListener("change", (e) => { const k = e.target.dataset.l; if (!k) return; e.target.checked ? sel.add(k) : sel.delete(k); render(); });
  $("aTodas").onclick = () => { sel = new Set(lojasVis.map(([k]) => k)); montarFiltros(); render(); };
  $("aAno").onchange = (e) => { ano = e.target.value; mes = ano === hoje.slice(0, 4) ? mesAtual : `${ano}-12`; montarFiltros(); render(); };
  $("aMes").onchange = (e) => { mes = e.target.value; render(); };
  $("aTransf").onchange = (e) => { comTransf = e.target.checked; render(); };
  $("aSoSem").onchange = (e) => { soSem = e.target.checked; render(); };
  if ($("aExp")) $("aExp").onclick = () => {
    if (!window.XLSX) return alert("A planilha ainda está carregando. Tente de novo em alguns segundos.");
    const fimAno = ano === hoje.slice(0, 4) ? mesAtual : `${ano}-12`;
    const AP = apurar(ROWS, COMPRAS, PARAMS, sel, comTransf, fimAno > mesAtual ? fimAno : mesAtual);
    const r2 = (x) => Math.round((x || 0) * 100) / 100;
    const lin = mesesEntre(`${ano}-01`, fimAno).filter((m) => AP[m]).map((m) => { const a = AP[m]; return { "Mês": nomeMes(m), "Vendas": r2(a.vend), "Faturado NF": r2(a.nf), "Faturado cupom": r2(a.cup), "Qtde NF": a.qnf, "Qtde cupons": a.qcup, "% faturado": a.vend ? r2(a.fat / a.vend * 100) : null, "Débito ICMS": r2(a.deb), "Crédito importação": r2(a.cimp), "Crédito compras nacionais": r2(a.cnac), "Saldo credor anterior": r2(a.saldoAnt), "Saldo credor": r2(a.saldo), "ICMS a pagar": r2(a.icms), "Base PIS/COFINS": r2(a.base), "PIS": r2(a.pis), "COFINS": r2(a.cofins), "Total impostos": r2(a.imp), "% impostos s/ vendas": a.vend ? r2(a.imp / a.vend * 100) : null }; });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(lin.length ? lin : [{ Aviso: "Sem dados" }]), "Apuração " + ano);
    XLSX.writeFile(wb, `Apuracao fiscal ${ano}.xlsx`);
  };
  if (edita) {
    $("aPar").addEventListener("click", async (e) => {
      const id = e.target.dataset.del; if (!id || !confirm("Excluir este parâmetro?")) return;
      const { error } = await sb.from("fiscal_parametros").delete().eq("id", id);
      if (error) return alert(error.message);
      PARAMS = PARAMS.filter((p) => String(p.id) !== id); render();
    });
    $("fPar").onsubmit = async (e) => {
      e.preventDefault();
      const row = { item: $("pItem").value, valor: parse($("pVal").value), inicio: $("pIni").value, fim: $("pFim").value || null, obs: $("pObs").value.trim() || null };
      if (row.fim && row.fim < row.inicio) { $("pMsg").className = "msg err"; $("pMsg").textContent = "O fim é antes do início."; return; }
      const { data, error } = await sb.from("fiscal_parametros").insert(row).select("id,item,valor,inicio,fim,obs").single();
      if (error) { $("pMsg").className = "msg err"; $("pMsg").textContent = error.message; return; }
      PARAMS.push(data); $("fPar").reset(); $("pMsg").className = "msg"; $("pMsg").textContent = "Incluído."; render();
    };
  }

  const timer = setInterval(async () => {
    if (!main.isConnected) { clearInterval(timer); return; }
    const foco = document.activeElement; if (foco && main.contains(foco) && /INPUT|SELECT/.test(foco.tagName)) return;
    try { await carregar(); if (main.isConnected) { montarFiltros(); render(); } } catch (e) {}
  }, 300000);

  try { await carregar(); } catch (e) { $("aBase").textContent = "Não foi possível carregar: " + (e.message || e); return; }
  if (!main.isConnected) return;
  montarFiltros(); render();
  if (!ROWS.length) $("aBase").textContent = "Ainda não há dados: falta rodar o SQL 42 e atualizar o servidor de sincronização (o histórico completo carrega na carga da noite).";
}
