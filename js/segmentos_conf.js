import { sb, empresasVisiveis } from "./app.js?v=20261218161848";
import { $, esc, fmt, ymd, dmy, short, ehIntercompany } from "./util.js?v=20261218161848";

/* Segmentos · Conferência dos lançamentos (SQL 53) — a "tabela dinâmica dos pagamentos" que o financeiro fazia no Excel
   (planilha DESPESAS): segmento pai → segmento → sub-segmento (texto da referência antes do hífen) × mês, e a lista dos
   lançamentos para achar o que foi lançado errado e corrigir no Volpe.
   Valor = valor rateado do título (sem juros de prorrogação), como o "Vl.rateado" do Excel. Pendentes + pagos.
   Alertas (comparando com o guia de lançamento e com o histórico do próprio fornecedor):
   • guia     → o sub-segmento está no guia, mas em outro código de segmento (provável segmento errado)
   • fora     → o sub-segmento não está no guia daquele segmento (descrição diferente do padrão)
   • forn     → o fornecedor quase sempre vai para outro segmento e este lançamento foi diferente
   • semclass → o segmento não está cadastrado na aba Fixas e variáveis */

const MES3 = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const semAc = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
const n0 = (v) => (Math.abs(v) < 0.5 ? "" : Math.round(v).toLocaleString("pt-BR"));
const ALERTAS = { guia: ["Segmento diferente do guia", "hot"], fora: ["Sub-segmento fora do guia", "warn"], forn: ["Fornecedor em segmento incomum", "warn"], semclass: ["Segmento sem classificação", ""] };
const SEM_GUIA_PAIS = new Set(["216"]); // mercadorias / insumos: a referência é livre (não confere com o guia)

export function criarConferencia(box, getBase) {
  const EMPV = empresasVisiveis("segmentos").length ? empresasVisiveis("segmentos") : empresasVisiveis("contas");
  const hoje = ymd(new Date());
  let f = { ano: +hoje.slice(0, 4), base: "emissao", st: "todos", emp: "", cc: "", inter: false, alerta: "", busca: "" };
  let T = [], sel = null, abertos = new Set(), limite = 200, chave = "";

  const anos = []; for (let a = 2025; a <= f.ano + 1; a++) anos.push(a);
  box.innerHTML = `
  <div class="filters" style="align-items:end;margin-bottom:10px">
    <label class="mute">Ano<br><select id="cfAno">${anos.map((a) => `<option ${a === f.ano ? "selected" : ""}>${a}</option>`).join("")}</select></label>
    <label class="mute">Mês pela data de<br><select id="cfBase"><option value="emissao">Emissão</option><option value="vencimento">Vencimento</option><option value="pagamento">Pagamento (só pagos)</option></select></label>
    <label class="mute">Status<br><div class="seg3" id="cfSt"><button type="button" data-s="todos" aria-pressed="true">Todos</button><button type="button" data-s="pago" aria-pressed="false">Pagos</button><button type="button" data-s="pend" aria-pressed="false">Pendentes</button></div></label>
    <label class="mute">Empresa<br><select id="cfEmp"><option value="">Todas</option>${EMPV.map((e) => `<option value="${e[0]}">${short(e[0])}</option>`).join("")}</select></label>
    <label class="mute">Centro de custo<br><select id="cfCc"><option value="">Todos</option></select></label>
    <label class="mute" style="display:flex;gap:6px;align-items:center;min-height:44px"><input type="checkbox" id="cfInter" style="width:16px;height:16px;min-height:0"> Incluir intercompany</label>
  </div>
  <div class="chips" id="cfAl" style="margin:0 0 10px"></div>
  <div class="mute" id="cfInfo">Carregando…</div>
  <div class="scroll" style="margin-top:8px"><table id="cfPiv"></table></div>
  <div class="ahead" style="margin-top:18px"><h2 style="margin:0;font-size:18px" id="cfLT">Lançamentos</h2>
    <div class="filters" style="align-items:center"><input id="cfBusca" placeholder="Buscar fornecedor, referência, nº" style="width:min(300px,100%)" aria-label="Buscar"><button type="button" id="cfLimpa" hidden>Limpar seleção</button><button type="button" id="cfExp">Exportar base (Excel)</button></div></div>
  <div class="scroll" style="margin-top:8px"><table class="tit" id="cfLista"></table></div>
  <div class="bar" id="cfMais"></div>`;

  /* ---------- sub-segmento pela referência (como a coluna "Ref" do Excel) ---------- */
  function subRef(ref, guiaDescs) {
    const r = semAc(ref); if (!r) return "";
    for (const d of guiaDescs) if (r === d || r.startsWith(d + " ") || r.startsWith(d + "-")) return d; // descrições do guia com hífen (RESC - SALARIO)
    return semAc(r.split("-")[0]);
  }

  async function pagina(tab, cols, col, ini, fim) {
    const out = [];
    for (let i = 0; ; i += 1000) {
      const { data, error } = await sb.from(tab).select(cols).gte(col, ini).lte(col, fim).order(col).order(tab === "titulos_pagos" ? "rateio_id" : "id").range(i, i + 999);
      if (error) throw error; out.push(...data); if (data.length < 1000) break;
    }
    return out;
  }
  async function carregar() {
    const k = f.ano + "|" + f.base; if (k === chave) return;
    $("cfInfo").textContent = "Carregando os lançamentos…";
    const ini = `${f.ano}-01-01`, fim = `${f.ano}-12-31`;
    const C = "volpe_id,vencimento,emissao,empresa,centro_custo,seg_pai,segmento,seg_cod,tipo_doc,documento,fornecedor,referencia,valor";
    const [a, b] = await Promise.all([
      f.base === "pagamento" ? [] : pagina("titulos_pagar", "id," + C, f.base, ini, fim),
      pagina("titulos_pagos", "rateio_id,pagamento,valor_pago," + C, f.base, ini, fim),
    ]);
    T = [...a.map((r) => ({ ...r, st: "pend" })), ...b.map((r) => ({ ...r, st: "pago" }))].map((r) => ({
      st: r.st, id: r.volpe_id, e: r.empresa, cc: (r.centro_custo || "").trim(), venc: r.vencimento, emis: r.emissao, pag: r.pagamento || null,
      data: r.st === "pago" && f.base === "pagamento" ? r.pagamento : r[f.base] || r.vencimento,
      sc: String(r.seg_cod || "").trim(), sgN: r.segmento || "", spN: r.seg_pai || "", d: r.tipo_doc || "", doc: r.documento || "",
      f: r.fornecedor || "", r: r.referencia || "", ic: ehIntercompany(r.referencia), x: +r.valor,
    }));
    chave = k; classificar();
    const ccs = [...new Set(T.map((t) => t.cc).filter(Boolean))].sort();
    $("cfCc").innerHTML = `<option value="">Todos</option>` + ccs.map((c) => `<option ${c === f.cc ? "selected" : ""}>${esc(c)}</option>`).join("");
  }

  /* ---------- classificação + alertas ---------- */
  function classificar() {
    const { SEG, GUIA } = getBase();
    const porCod = new Map(SEG.map((s) => [s.codigo, s])), porNome = new Map(SEG.map((s) => [semAc(s.nome), s]));
    const guiaDescs = [...new Set(GUIA.map((g) => semAc(g.descricao)))].sort((a, b) => b.length - a.length);
    const codsDaDesc = new Map(); for (const g of GUIA) { const d = semAc(g.descricao); if (!codsDaDesc.has(d)) codsDaDesc.set(d, new Set()); if (g.codigo) codsDaDesc.get(d).add(g.codigo); }
    const descsDoCod = new Map(); for (const g of GUIA) if (g.codigo) { if (!descsDoCod.has(g.codigo)) descsDoCod.set(g.codigo, new Set()); descsDoCod.get(g.codigo).add(semAc(g.descricao)); }
    for (const t of T) {
      const s = porCod.get(/^\d{6}$/.test(t.sc) ? t.sc : "") || porNome.get(semAc(t.sgN));
      t.cod = s ? s.codigo : t.sc || ""; t.nome = s ? s.nome : t.sgN || "(sem segmento)";
      t.pai = s ? s.pai_cod : (/^\d{6}$/.test(t.sc) ? t.sc.slice(0, 3) : ""); t.paiN = s ? s.pai_nome : t.spN || "(sem segmento)";
      t.tipo = s ? s.tipo : ""; t.ref = subRef(t.r, guiaDescs) || "(sem referência)"; t.al = [];
      if (!s) t.al.push(["semclass", "segmento não cadastrado em Fixas e variáveis"]);
      if (s && !t.ic && !SEM_GUIA_PAIS.has(t.pai) && t.ref !== "(sem referência)") {
        const cods = codsDaDesc.get(t.ref);
        if (cods && cods.size && !cods.has(t.cod)) t.al.push(["guia", `no guia, ${t.ref} é ${[...cods].map((c) => `${c} ${porCod.get(c)?.nome || ""}`.trim()).join(" ou ")}`]);
        else if (!cods && descsDoCod.has(t.cod)) t.al.push(["fora", `${t.ref} não está no guia de ${t.cod} ${t.nome}`]);
      }
    }
    // fornecedor que quase sempre vai para um segmento (≥ 4 lançamentos, ≥ 75% num segmento)
    const porF = new Map(); for (const t of T) { if (!t.f || t.ic) continue; const m = porF.get(t.f) || new Map(); m.set(t.cod, (m.get(t.cod) || 0) + 1); porF.set(t.f, m); }
    for (const t of T) {
      const m = porF.get(t.f); if (!m || m.size < 2) continue;
      const n = [...m.values()].reduce((a, b) => a + b, 0); if (n < 4) continue;
      const [topC, topN] = [...m].sort((a, b) => b[1] - a[1])[0];
      if (topC !== t.cod && topN / n >= 0.75 && (m.get(t.cod) || 0) / n <= 0.25) t.al.push(["forn", `${t.f} costuma ir em ${topC} ${porCod.get(topC)?.nome || ""} (${topN} de ${n})`]);
    }
  }

  /* ---------- tela ---------- */
  const filtrados = (comSel) => {
    const q = semAc(f.busca);
    return T.filter((t) => (f.inter || !t.ic) && (!f.emp || t.e === f.emp) && (!f.cc || t.cc === f.cc) && (f.st === "todos" || t.st === f.st)
      && (!f.alerta || t.al.some((a) => a[0] === f.alerta))
      && (!comSel || !sel || ((!sel.pai || t.pai === sel.pai) && (!sel.cod || t.cod === sel.cod) && (!sel.ref || t.ref === sel.ref) && (!sel.m || t.data.slice(5, 7) === sel.m)))
      && (!comSel || !q || semAc([t.f, t.r, t.id, t.doc, t.cc].join(" ")).includes(q)));
  };
  const soma = (arr, m) => arr.reduce((a, t) => a + (!m || t.data.slice(5, 7) === m ? t.x : 0), 0);
  const grupo = (arr, k) => { const g = new Map(); for (const t of arr) { const v = t[k]; if (!g.has(v)) g.set(v, []); g.get(v).push(t); } return [...g].sort((a, b) => soma(b[1]) - soma(a[1])); };

  function render() {
    const B = filtrados(false);
    // chips de alerta (contam no filtro atual, sem a seleção)
    const base = T.filter((t) => (f.inter || !t.ic) && (!f.emp || t.e === f.emp) && (!f.cc || t.cc === f.cc) && (f.st === "todos" || t.st === f.st));
    $("cfAl").innerHTML = `<button type="button" data-al="" class="${!f.alerta ? "pri" : ""}">Todos os lançamentos</button>` +
      Object.entries(ALERTAS).map(([k, [n]]) => { const c = new Set(base.filter((t) => t.al.some((a) => a[0] === k)).map((t) => t.id)).size; return `<button type="button" data-al="${k}" class="${f.alerta === k ? "pri" : ""}" ${c ? "" : "disabled"}>⚠ ${n} · ${c}</button>`; }).join("");
    // tabela dinâmica
    const meses = [...new Set(B.map((t) => t.data.slice(5, 7)))].sort();
    const celulas = (arr, nivel) => meses.map((m) => { const v = soma(arr, m); return `<td data-cell="${m}" class="${v ? "clk" : ""}">${n0(v)}</td>`; }).join("") + `<td><b>${n0(soma(arr))}</b></td><td>${(() => { const n = new Set(arr.filter((t) => t.al.length).map((t) => t.id)).size; return n ? `<span class="tag warn" style="margin:0">${n}</span>` : ""; })()}</td>`;
    let h = `<thead><tr><th class="l">Segmento / sub-segmento (referência)</th>${meses.map((m) => `<th>${MES3[+m - 1]}</th>`).join("")}<th>Total</th><th title="lançamentos com alerta">⚠</th></tr></thead><tbody>`;
    for (const [pai, arrP] of grupo(B, "pai")) {
      const kP = "p" + pai, abP = abertos.has(kP);
      h += `<tr class="subtot" data-sel='${esc(JSON.stringify({ pai }))}' data-k="${kP}"><td class="l"><button type="button" class="link" data-tg="${kP}">${abP ? "▾" : "▸"}</button> <b>${esc(pai)} · ${esc(arrP[0].paiN)}</b></td>${celulas(arrP)}</tr>`;
      if (!abP) continue;
      for (const [cod, arrS] of grupo(arrP, "cod")) {
        const kS = "s" + cod, abS = abertos.has(kS);
        h += `<tr data-sel='${esc(JSON.stringify({ pai, cod }))}'><td class="l" style="padding-left:24px"><button type="button" class="link" data-tg="${kS}">${abS ? "▾" : "▸"}</button> ${esc(cod)} · ${esc(arrS[0].nome)}${arrS[0].tipo ? ` <span class="tag ${arrS[0].tipo === "FIXA" ? "ok" : ""}">${arrS[0].tipo === "FIXA" ? "fixa" : "variável"}</span>` : ""}</td>${celulas(arrS)}</tr>`;
        if (abS) for (const [ref, arrR] of grupo(arrS, "ref")) h += `<tr class="subcard" data-sel='${esc(JSON.stringify({ pai, cod, ref }))}'><td class="l" style="padding-left:52px">${esc(ref)}</td>${celulas(arrR)}</tr>`;
      }
    }
    h += `</tbody><tfoot><tr><td>Total</td>${meses.map((m) => `<td>${n0(soma(B, m))}</td>`).join("")}<td>${n0(soma(B))}</td><td></td></tr></tfoot>`;
    $("cfPiv").innerHTML = B.length ? h : `<tbody><tr><td class="mute">Nenhum lançamento com esses filtros.</td></tr></tbody>`;
    if (sel) for (const tr of $("cfPiv").querySelectorAll("tr[data-sel]")) { const o = JSON.parse(tr.dataset.sel); if (o.pai === sel.pai && o.cod === sel.cod && o.ref === sel.ref) tr.classList.add("cfSel"); }
    $("cfInfo").innerHTML = `${new Set(B.map((t) => t.id)).size} títulos · valor rateado (como o Vl.rateado do Excel), mês pela data de ${f.base === "emissao" ? "emissão" : f.base} · sub-segmento = texto da referência antes do hífen · clique ▸ para abrir, clique na linha ou no mês para ver os lançamentos`;
    lista();
  }

  function lista() {
    const L = filtrados(true).sort((a, b) => b.al.length - a.al.length || a.data.localeCompare(b.data) || b.x - a.x);
    const nomeSel = sel ? [sel.cod || sel.pai, sel.ref, sel.m ? MES3[+sel.m - 1] : ""].filter(Boolean).join(" · ") : "";
    $("cfLT").textContent = `Lançamentos${nomeSel ? " — " + nomeSel : ""}${f.alerta ? " — " + ALERTAS[f.alerta][0].toLowerCase() : ""}`;
    $("cfLimpa").hidden = !sel;
    $("cfLista").innerHTML = `<thead><tr><th>Alerta</th><th>Nº Volpe</th><th>Emp.</th><th>C. custo</th><th>Emissão</th><th>Venc.</th><th>Pagto</th><th class="l">Fornecedor</th><th class="l">Referência</th><th class="l">Segmento</th><th>Valor</th></tr></thead><tbody>` +
      L.slice(0, limite).map((t) => `<tr${t.al.length ? ' class="cfAl"' : ""}><td class="l">${t.al.map(([k, txt]) => `<span class="tag ${ALERTAS[k][1]}" title="${esc(txt)}" style="margin:0 4px 2px 0">${esc(ALERTAS[k][0])}</span>`).join("<br>")}${t.al.length ? `<div class="mute" style="font-size:12px;white-space:normal;max-width:240px">${esc(t.al.map((a) => a[1]).join(" · "))}</div>` : ""}</td>
        <td>${t.id}</td><td>${esc(t.e)}</td><td>${esc(t.cc)}</td><td>${dmy(t.emis)}</td><td>${dmy(t.venc)}</td><td>${t.pag ? dmy(t.pag) : '<span class="tag">pendente</span>'}</td>
        <td class="wrapcell">${esc(t.f)}</td><td class="wrapcell">${esc(t.r)}</td><td class="l">${esc(t.cod)} · ${esc(t.nome)}</td><td>${fmt(t.x)}</td></tr>`).join("") +
      `</tbody><tfoot><tr><td colspan="10">${L.length} lançamentos (rateios)</td><td>${fmt(L.reduce((a, t) => a + t.x, 0))}</td></tr></tfoot>`;
    $("cfMais").innerHTML = L.length > limite ? `<button type="button" id="cfMaisB">Mostrar mais (${L.length - limite} restantes)</button>` : "";
    if ($("cfMaisB")) $("cfMaisB").onclick = () => { limite += 500; lista(); };
  }

  function exportar() {
    if (!window.XLSX) return alert("O Excel ainda está carregando. Tente de novo em instantes.");
    const L = filtrados(true).map((t) => ({ "Emp.": t.e, "Nº Volpe": t.id, Segmento: +t.cod || t.cod, "Descr. Segmento": t.nome, "Centro de custo": t.cc, "Dt.emissao": t.emis, "Dt.venc.": t.venc, "Dt.pagto": t.pag || "", Status: t.st === "pago" ? "PAGO" : "PENDENTE", Doc: t.d, "Nr.docto.": t.doc, Fantasia: t.f, Referência: t.r, Ref: t.ref, Seg_Pai: t.paiN, "Cód. Pai": t.pai, "Tipo Desp": t.tipo, "Vl.rateado": t.x, Alerta: t.al.map((a) => a[1]).join(" | ") }));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(L.length ? L : [{ Aviso: "Sem lançamentos" }]), "Base"); XLSX.writeFile(wb, `Base de segmentos ${f.ano} ${hoje}.xlsx`);
  }

  /* ---------- eventos ---------- */
  const recarregar = async () => { try { await carregar(); } catch (e) { $("cfInfo").textContent = "Não foi possível carregar: " + (e.message || e); return; } if (box.isConnected) render(); };
  $("cfAno").onchange = (e) => { f.ano = +e.target.value; sel = null; recarregar(); };
  $("cfBase").onchange = (e) => { f.base = e.target.value; sel = null; recarregar(); };
  $("cfEmp").onchange = (e) => { f.emp = e.target.value; render(); };
  $("cfCc").onchange = (e) => { f.cc = e.target.value; render(); };
  $("cfInter").onchange = (e) => { f.inter = e.target.checked; render(); };
  $("cfSt").addEventListener("click", (e) => { const s = e.target.dataset.s; if (!s) return; f.st = s; for (const b of $("cfSt").children) b.setAttribute("aria-pressed", b.dataset.s === s); render(); });
  $("cfAl").addEventListener("click", (e) => { const b = e.target.closest("[data-al]"); if (!b) return; f.alerta = b.dataset.al; sel = null; limite = 200; render(); });
  let tB; $("cfBusca").oninput = (e) => { clearTimeout(tB); tB = setTimeout(() => { f.busca = e.target.value; limite = 200; lista(); }, 250); };
  $("cfLimpa").onclick = () => { sel = null; render(); };
  $("cfExp").onclick = exportar;
  $("cfPiv").addEventListener("click", (e) => {
    const tg = e.target.closest("[data-tg]"); if (tg) { const k = tg.dataset.tg; abertos.has(k) ? abertos.delete(k) : abertos.add(k); render(); return; }
    const tr = e.target.closest("tr[data-sel]"); if (!tr) return;
    const td = e.target.closest("td[data-cell]");
    sel = { ...JSON.parse(tr.dataset.sel), m: td && td.classList.contains("clk") ? td.dataset.cell : "" }; limite = 200; render();
    $("cfLT").scrollIntoView({ behavior: "smooth", block: "start" });
  });

  return { mostrar: recarregar, reclassificar: () => { if (T.length) { classificar(); render(); } } };
}
