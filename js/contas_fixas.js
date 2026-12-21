import { sb } from "./app.js?v=20261221141208";
import { $, esc, fmt, mil, ymd, short, ehIntercompany } from "./util.js?v=20261221141208";

/* Contas a pagar · Despesas fixas por segmento (SQL 52).
   A classificação Fixa / Variável vem da tabela "segmentos" (página Segmentos, aba "Fixas e variáveis" = aba SEGM PAI
   da planilha DESPESAS). O título é classificado pelo código do segmento (seg_cod); sem código, pelo nome do segmento.
   Compras no cartão entram no segmento delas (cartão é forma de pagamento).
   • Segmento × empresa: mesmos filtros da página (período, status, empresa, intercompany).
   • Últimos 12 meses: por vencimento, pendentes + pagos (pagos pelo valor pago), terminando no mês escolhido;
     com média, vendas do mês e % sobre as vendas. */

const MES3 = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const semAc = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
const addM = (m, n) => { const [y, mo] = m.split("-").map(Number); return ymd(new Date(y, mo - 1 + n, 1)).slice(0, 7); };
const fimMes = (m) => { const [y, mo] = m.split("-").map(Number); return ymd(new Date(y, mo, 0)); };
const pct = (v) => (isFinite(v) ? (v * 100).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + "%" : "–");
const n0 = (v) => (Math.abs(v) < 0.5 ? "" : Math.round(v).toLocaleString("pt-BR"));
const INICIO_DADOS = "2025-01"; // histórico sincronizado

export function criarFixas(box) {
  let SEG = null, porCod = new Map(), porNome = new Map(), erroSeg = "";
  let tipo = "FIXA", abertos = new Set(), evo = { chave: "", T: [], V: [] }, carregandoEvo = false, ultimo = null;

  box.innerHTML = `<div class="ahead"><h2 style="margin:0" id="fxTit">Despesas fixas por segmento</h2>
    <div class="seg3" id="fxTipo"><button type="button" data-t="FIXA" aria-pressed="true">Fixas</button><button type="button" data-t="VARIAVEL" aria-pressed="false">Variáveis</button><button type="button" data-t="TODAS" aria-pressed="false">Todas</button></div></div>
  <div class="mute" id="fxBase" style="margin:4px 0 10px">Carregando a classificação…</div>
  <div class="kpis" id="fxKpis" style="margin:0 0 12px"></div>
  <h3 style="margin:6px 0">Segmento × empresa <span class="mute" style="font-weight:400;font-size:14px">· período e filtros da página · clique num segmento para ver os fornecedores</span></h3>
  <div class="scroll"><table id="fxSeg"></table></div>
  <h3 style="margin:18px 0 6px" id="fxEvoT">Últimos 12 meses</h3>
  <div class="scroll"><table id="fxEvo"></table></div>
  <div class="mute" id="fxNota" style="margin-top:8px"></div>`;

  box.querySelector("#fxTipo").addEventListener("click", (e) => {
    const t = e.target.dataset.t; if (!t) return; tipo = t;
    for (const b of box.querySelector("#fxTipo").children) b.setAttribute("aria-pressed", b.dataset.t === t);
    if (ultimo) render(ultimo);
  });
  box.querySelector("#fxSeg").addEventListener("click", (e) => {
    const tr = e.target.closest("tr[data-sg]"); if (!tr) return;
    const k = tr.dataset.sg; abertos.has(k) ? abertos.delete(k) : abertos.add(k); render(ultimo);
  });

  async function carregarSeg() {
    const { data, error } = await sb.from("segmentos").select("codigo,nome,pai_cod,pai_nome,tipo,movimento");
    if (error) { erroSeg = /does not exist|relation|schema cache/i.test(error.message) ? "A classificação de segmentos ainda não existe no banco: rode o SQL 52 no Supabase." : error.message; SEG = []; return; }
    SEG = data; porCod = new Map(data.map((s) => [s.codigo, s])); porNome = new Map(data.map((s) => [semAc(s.nome), s]));
  }
  // segmento (da tabela "segmentos") de um título
  const segDe = (t) => porCod.get(/^\d{6}$/.test(t.sc) ? t.sc : "") || porNome.get(semAc(t.sg)) || null;
  const entra = (s) => s && s.movimento !== "ENTRADA" && (tipo === "TODAS" || s.tipo === tipo);
  const nomeTipo = () => (tipo === "FIXA" ? "fixas" : tipo === "VARIAVEL" ? "variáveis" : "fixas + variáveis");

  async function todas(tab, cols, ini, fim) {
    const out = [];
    for (let i = 0; ; i += 1000) {
      const { data, error } = await sb.from(tab).select(cols).gte("vencimento", ini).lte("vencimento", fim).order("vencimento").order(tab === "titulos_pagos" ? "rateio_id" : "id").range(i, i + 999);
      if (error) throw error; out.push(...data); if (data.length < 1000) break;
    }
    return out;
  }
  async function carregarEvo(m1) {
    let m0 = addM(m1, -11); if (m0 < INICIO_DADOS) m0 = INICIO_DADOS;
    const chave = m0 + "|" + m1; if (evo.chave === chave || carregandoEvo) return;
    carregandoEvo = true;
    try {
      const ini = m0 + "-01", fim = fimMes(m1);
      const [a, b, v] = await Promise.all([
        todas("titulos_pagar", "vencimento,empresa,segmento,seg_cod,fornecedor,referencia,valor", ini, fim),
        todas("titulos_pagos", "vencimento,empresa,segmento,seg_cod,fornecedor,referencia,valor_pago,valor", ini, fim),
        (async () => { const out = []; for (let i = 0; ; i += 1000) { const { data, error } = await sb.from("vendas_diarias").select("data,empresa,valor").gte("data", ini).lte("data", fim).order("data").order("empresa").range(i, i + 999); if (error) return null; out.push(...data); if (data.length < 1000) break; } return out; })(),
      ]);
      const T = [];
      for (const r of a) T.push({ m: r.vencimento.slice(0, 7), e: r.empresa, sc: String(r.seg_cod || "").trim(), sg: r.segmento || "", ic: ehIntercompany(r.referencia), x: +r.valor });
      for (const r of b) T.push({ m: r.vencimento.slice(0, 7), e: r.empresa, sc: String(r.seg_cod || "").trim(), sg: r.segmento || "", ic: ehIntercompany(r.referencia), x: +(r.valor_pago || r.valor) });
      evo = { chave, m0, m1, T, V: v };
    } catch (e) { evo = { chave, m0, m1, T: [], V: null, erro: e.message || String(e) }; }
    carregandoEvo = false;
    if (ultimo && box.isConnected) render(ultimo);
  }

  /* p = { L (títulos do período já filtrados por status), E (empresas), comInter, ano, mes, hoje } */
  async function render(p) {
    ultimo = p;
    if (!SEG) { await carregarSeg(); }
    if (erroSeg) { $("fxBase").textContent = erroSeg; return; }
    const { L, E, comInter, ano, mes, hoje } = p;
    const inE = (t) => E.includes(t.e) && (comInter || !t.ic);
    // ---- período da página ----
    const F = [], semClass = new Map();
    for (const t of L) {
      const s = segDe(t);
      if (!s) { const k = t.sc || t.sg || "(sem segmento)"; semClass.set(k, (semClass.get(k) || 0) + t.x); continue; }
      if (entra(s)) F.push({ ...t, seg: s });
    }
    const soma = (arr, e) => arr.reduce((a, t) => a + (!e || t.e === e ? t.x : 0), 0);
    const totPer = L.reduce((a, t) => { const s = segDe(t); return a + (s && s.movimento !== "ENTRADA" ? t.x : 0); }, 0);
    const totF = soma(F);
    $("fxTit").textContent = `Despesas ${nomeTipo()} por segmento`;
    $("fxBase").textContent = `Despesas ${nomeTipo()} pela classificação da página Segmentos · ${mes ? MES3[mes - 1] + "/" + ano : ano} · mesmo status, empresa e intercompany dos filtros acima`;

    // ---- tabela segmento pai → segmento × empresa ----
    const cab = `<thead><tr><th class="l">Segmento</th>${E.map((e) => `<th>${short(e)}</th>`).join("")}<th>Total</th><th>% ${tipo === "FIXA" ? "das fixas" : tipo === "VARIAVEL" ? "das variáveis" : "do total"}</th></tr></thead>`;
    const cel = (arr) => E.map((e) => { const v = soma(arr, e); return `<td>${v ? fmt(v) : ""}</td>`; }).join("") + `<td><b>${fmt(soma(arr))}</b></td><td>${totF ? pct(soma(arr) / totF) : ""}</td>`;
    const pais = [...new Set(F.map((t) => t.seg.pai_cod))].map((pc) => [pc, F.filter((t) => t.seg.pai_cod === pc)]).sort((a, b) => soma(b[1]) - soma(a[1]));
    let corpo = "";
    for (const [pc, arrP] of pais) {
      corpo += `<tr class="subtot"><td class="l"><b>${esc(pc)} · ${esc(arrP[0].seg.pai_nome || "")}</b></td>${cel(arrP).replace(/<td>/g, "<td><b>").replace(/<\/td>/g, "</b></td>")}</tr>`;
      const filhos = [...new Set(arrP.map((t) => t.seg.codigo))].map((c) => [c, arrP.filter((t) => t.seg.codigo === c)]).sort((a, b) => soma(b[1]) - soma(a[1]));
      for (const [c, arr] of filhos) {
        const ab = abertos.has(c), s = porCod.get(c);
        corpo += `<tr data-sg="${esc(c)}" style="cursor:pointer"><td class="l" style="padding-left:22px"><button type="button" class="link">${ab ? "▾" : "▸"} ${esc(c)} · ${esc(s.nome)}</button>${tipo === "TODAS" ? ` <span class="tag ${s.tipo === "FIXA" ? "ok" : ""}">${s.tipo === "FIXA" ? "fixa" : "variável"}</span>` : ""}</td>${cel(arr)}</tr>`;
        if (ab) {
          const forn = new Map(); for (const t of arr) { const k = t.f || "(sem fornecedor)"; const o = forn.get(k) || { L: [], n: new Set() }; o.L.push(t); o.n.add(t.id); forn.set(k, o); }
          const top = [...forn].sort((a, b) => soma(b[1].L) - soma(a[1].L));
          corpo += top.slice(0, 15).map(([f, o]) => `<tr class="subcard"><td class="l" style="padding-left:44px">${esc(f)} <span class="mute">· ${o.n.size} título${o.n.size > 1 ? "s" : ""}</span></td>${cel(o.L)}</tr>`).join("");
          if (top.length > 15) corpo += `<tr class="subcard"><td class="l mute" style="padding-left:44px" colspan="${E.length + 3}">+ ${top.length - 15} fornecedores menores · use a busca da lista de títulos abaixo</td></tr>`;
        }
      }
    }
    $("fxSeg").innerHTML = F.length ? cab + `<tbody>${corpo}</tbody><tfoot><tr><td>Total ${nomeTipo()}</td>${E.map((e) => `<td>${fmt(soma(F, e))}</td>`).join("")}<td>${fmt(totF)}</td><td>${totF ? "100%" : ""}</td></tr></tfoot>`
      : `<tbody><tr><td class="mute">Nenhuma despesa ${nomeTipo()} no período.</td></tr></tbody>`;

    // ---- últimos 12 meses ----
    const m1 = mes ? `${ano}-${String(mes).padStart(2, "0")}` : (String(ano) === hoje.slice(0, 4) ? hoje.slice(0, 7) : `${ano}-12`);
    // KPIs (média e % sobre vendas aparecem quando os 12 meses estiverem carregados)
    kpis(totF, totPer, null, null);
    if (evo.chave.split("|")[1] !== m1) { $("fxEvo").innerHTML = `<tbody><tr><td class="mute">Carregando os últimos 12 meses…</td></tr></tbody>`; carregarEvo(m1); }
    else montarEvo(E, inE, totF, totPer);
    const sc = [...semClass].filter(([, v]) => Math.abs(v) > 0.5).sort((a, b) => b[1] - a[1]);
    $("fxNota").innerHTML = sc.length ? `⚠ ${sc.length} segmento${sc.length > 1 ? "s" : ""} sem classificação no período (R$ ${fmt(sc.reduce((a, x) => a + x[1], 0))}): ${sc.slice(0, 6).map(([k, v]) => `${esc(k)} (${fmt(v)})`).join(", ")}${sc.length > 6 ? "…" : ""} — inclua em <a href="#/segmentos">Segmentos</a>.` : "";
  }

  function kpis(totF, totPer, media, pv) {
    $("fxKpis").innerHTML = `
      <div class="card kpi"><div class="mute">Despesas ${nomeTipo()} no período</div><div class="num">${mil(totF)}</div><div class="mute">${totPer ? pct(totF / totPer) + " das despesas do período" : ""}</div></div>
      <div class="card kpi"><div class="mute">Média mensal (12 meses)</div><div class="num" id="fxMed">${media == null ? "…" : mil(media)}</div><div class="mute">pendentes + pagos, por vencimento</div></div>
      <div class="card kpi"><div class="mute">Sobre as vendas (12 meses)</div><div class="num" id="fxPv">${pv == null ? "–" : pct(pv)}</div><div class="mute">${pv == null ? "sem vendas liberadas para você" : "quanto das vendas vai para estas despesas"}</div></div>`;
  }

  function montarEvo(E, inE, totF, totPer) {
    if (evo.erro) { $("fxEvo").innerHTML = `<tbody><tr><td class="mute">Não foi possível carregar: ${esc(evo.erro)}</td></tr></tbody>`; return; }
    const meses = []; for (let m = evo.m0; m <= evo.m1; m = addM(m, 1)) meses.push(m);
    const T = evo.T.filter(inE).map((t) => ({ ...t, seg: segDe(t) })).filter((t) => entra(t.seg));
    const somaM = (arr, m) => arr.reduce((a, t) => a + (t.m === m ? t.x : 0), 0);
    const pais = [...new Set(T.map((t) => t.seg.pai_cod))].map((pc) => [pc, T.filter((t) => t.seg.pai_cod === pc)]).sort((a, b) => b[1].reduce((s, t) => s + t.x, 0) - a[1].reduce((s, t) => s + t.x, 0));
    const fechados = meses.filter((m) => m < (ultimo.hoje.slice(0, 7))); // média só com meses fechados
    const baseMed = fechados.length ? fechados : meses;
    const media = (arr) => baseMed.reduce((a, m) => a + somaM(arr, m), 0) / baseMed.length;
    const linha = (rot, arr, cls) => { const md = media(arr), ult = somaM(arr, evo.m1); const vr = md ? ult / md - 1 : NaN;
      return `<tr${cls ? ` class="${cls}"` : ""}><td class="l">${rot}</td>${meses.map((m) => `<td>${n0(somaM(arr, m))}</td>`).join("")}<td><b>${n0(md)}</b></td><td class="${isFinite(vr) && vr > 0.1 ? "neg" : ""}">${isFinite(vr) ? (vr > 0 ? "+" : "") + pct(vr) : ""}</td></tr>`; };
    let html = `<thead><tr><th class="l">Segmento</th>${meses.map((m) => `<th>${MES3[+m.slice(5, 7) - 1]}/${m.slice(2, 4)}</th>`).join("")}<th>Média</th><th title="último mês da tabela × média">Últ. × média</th></tr></thead><tbody>`;
    for (const [pc, arrP] of pais) {
      html += linha(`<b>${esc(pc)} · ${esc(arrP[0].seg.pai_nome || "")}</b>`, arrP, "subtot");
      const filhos = [...new Set(arrP.map((t) => t.seg.codigo))].map((c) => [c, arrP.filter((t) => t.seg.codigo === c)]).sort((a, b) => b[1].reduce((s, t) => s + t.x, 0) - a[1].reduce((s, t) => s + t.x, 0));
      for (const [c, arr] of filhos) html += linha(`<span style="padding-left:16px;display:inline-block">${esc(c)} · ${esc(porCod.get(c).nome)}</span>`, arr);
    }
    html += "</tbody>";
    const V = evo.V ? evo.V.filter((v) => E.includes(v.empresa)) : null;
    const vendM = (m) => V.reduce((a, v) => a + (v.data.slice(0, 7) === m ? +v.valor : 0), 0);
    const totM = (m) => somaM(T, m);
    html += `<tfoot><tr><td>Total ${nomeTipo()}</td>${meses.map((m) => `<td>${n0(totM(m))}</td>`).join("")}<td>${n0(media(T))}</td><td></td></tr>`;
    let pv = null;
    if (V && V.length) {
      const vm = baseMed.reduce((a, m) => a + vendM(m), 0) / baseMed.length;
      pv = vm ? media(T) / vm : null;
      html += `<tr><td>Vendas</td>${meses.map((m) => `<td>${n0(vendM(m))}</td>`).join("")}<td>${n0(vm)}</td><td></td></tr>
        <tr><td>% sobre as vendas</td>${meses.map((m) => `<td>${vendM(m) ? pct(totM(m) / vendM(m)) : ""}</td>`).join("")}<td>${pv ? pct(pv) : ""}</td><td></td></tr>`;
    }
    $("fxEvo").innerHTML = T.length ? html + "</tfoot>" : `<tbody><tr><td class="mute">Nenhuma despesa ${nomeTipo()} nestes meses.</td></tr></tbody>`;
    $("fxEvoT").innerHTML = `Últimos ${meses.length} meses <span class="mute" style="font-weight:400;font-size:14px">· ${MES3[+evo.m0.slice(5, 7) - 1]}/${evo.m0.slice(2, 4)} a ${MES3[+evo.m1.slice(5, 7) - 1]}/${evo.m1.slice(2, 4)} · por vencimento, pendentes + pagos · média só com meses fechados${fechados.length < meses.length ? " (o mês atual ainda está correndo)" : ""}</span>`;
    kpis(totF, totPer, media(T), pv);
  }

  return { render, recarregarSeg: async () => { SEG = null; erroSeg = ""; } };
}
