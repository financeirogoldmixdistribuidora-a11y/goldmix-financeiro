import { sb } from "./app.js?v=20261211164740";
import { $, esc, brl, dmy, short, ymd, parse, parcela } from "./util.js?v=20261211164740";
import { botaoCmt, carregarAbertos } from "./comentarios.js?v=20261211164740";

/* Busca geral: procura em todos os títulos (em aberto e pagos) por fornecedor, documento, referência ou valor.
   Cada pessoa só encontra o que já pode ver (o banco filtra pelas permissões). */

let ULT = [], FILTRO = "todos";

function janela() {
  let ov = document.getElementById("ovBusca");
  if (ov) return ov;
  ov = document.createElement("div"); ov.className = "ov"; ov.id = "ovBusca"; ov.setAttribute("role", "dialog"); ov.setAttribute("aria-modal", "true"); ov.setAttribute("aria-labelledby", "tBusca");
  ov.innerHTML = `<div class="pane" style="width:min(1150px,100%)">
    <div class="ahead"><h2 id="tBusca" style="margin:0">Buscar pagamentos</h2><button type="button" id="bFechaBusca">Fechar</button></div>
    <form class="bar" id="fBusca2" role="search" style="margin:10px 0">
      <input type="search" id="iBusca2" style="flex:1;min-width:220px" placeholder="Ex.: malta · 7734 · 4.246,00" aria-label="Termo de busca">
      <button class="pri">Buscar</button>
      <span class="seg" role="group" aria-label="Situação"><button type="button" data-bf="todos">Todos</button><button type="button" data-bf="aberto">Em aberto</button><button type="button" data-bf="pago">Pagos</button></span>
    </form>
    <div class="mute" id="bInfo" style="margin-bottom:8px">Fornecedor, documento, referência ou valor. Várias palavras: encontra o que tiver todas. Pagos desde jan/2025.</div>
    <div class="scroll"><table id="bTab"></table></div></div>`;
  document.body.appendChild(ov);
  ov.addEventListener("click", (e) => {
    if (e.target === ov || e.target.id === "bFechaBusca") ov.classList.remove("on");
    const f = e.target.dataset.bf; if (f) { FILTRO = f; desenhar(); }
  });
  ov.addEventListener("keydown", (e) => { if (e.key === "Escape") ov.classList.remove("on"); });
  $("fBusca2").onsubmit = (e) => { e.preventDefault(); buscar($("iBusca2").value); };
  document.addEventListener("comentarios-mudaram", async () => { if (ov.classList.contains("on")) { await carregarAbertos(); desenhar(); } });
  return ov;
}

export function abrirBusca(termo) {
  const ov = janela(); ov.classList.add("on");
  $("iBusca2").value = termo || "";
  if ((termo || "").trim()) buscar(termo); else { $("bTab").innerHTML = ""; $("iBusca2").focus(); }
}

// "4.246,00" / "4246" / "R$ 4.246" -> número; texto -> null
function comoValor(t) {
  const s = t.replace(/R\$|\s/g, "");
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+([.,]\d{1,2})?$/.test(s)) return null;
  return parse(s.includes(",") ? s : s.replace(".", ","));
}

async function buscar(termo) {
  termo = (termo || "").trim();
  const info = $("bInfo");
  if (termo.length < 2) { info.textContent = "Digite pelo menos 2 letras ou números."; return; }
  info.textContent = "Buscando…"; $("bTab").innerHTML = "";
  const v = comoValor(termo);
  let qa = sb.from("titulos_pagar").select("volpe_id,vencimento,emissao,empresa,fornecedor,documento,referencia,segmento,centro_custo,valor,observacao").order("vencimento").limit(1000);
  let qp = sb.from("titulos_pagos").select("volpe_id,vencimento,pagamento,emissao,empresa,fornecedor,documento,referencia,segmento,centro_custo,valor,valor_pago").order("pagamento", { ascending: false }).limit(1000);
  if (v != null) {
    // valor: o banco compara o total de cada título (somando os rateios)
    const { data: ids, error } = await sb.rpc("buscar_valor", { v });
    if (error) { info.textContent = "Não foi possível buscar: " + error.message; return; }
    const lista = [...new Set((ids || []).map((r) => r.volpe_id))];
    if (!lista.length) { ULT = []; info.innerHTML = `Nada encontrado com o valor ${esc(brl(v))}. <span class="mute">Só aparece o que você tem permissão para ver.</span>`; desenhar(); return; }
    qa = qa.in("volpe_id", lista); qp = qp.in("volpe_id", lista);
  }
  const palavras = v != null ? [] : termo.replace(/[,()*%\\]/g, " ").split(/\s+/).filter((w) => w.length >= 2).slice(0, 5);
  for (const w of palavras) {
    qa = qa.or(`fornecedor.ilike.*${w}*,documento.ilike.*${w}*,referencia.ilike.*${w}*,observacao.ilike.*${w}*`);
    qp = qp.or(`fornecedor.ilike.*${w}*,documento.ilike.*${w}*,referencia.ilike.*${w}*`);
  }
  if (v == null && !palavras.length) { info.textContent = "Digite pelo menos 2 letras ou números."; return; }
  const [a, p] = await Promise.all([qa, qp]);
  if (a.error || p.error) { info.textContent = "Não foi possível buscar: " + (a.error || p.error).message; return; }
  // junta rateios do mesmo título
  const m = new Map();
  const add = (r, st) => {
    const k = [st, r.volpe_id, r.empresa, r.vencimento, r.pagamento || ""].join("|");
    let t = m.get(k);
    if (!t) { t = { st, id: r.volpe_id, e: r.empresa, f: r.fornecedor || "", d: r.documento || "", r: r.referencia || "", v: r.vencimento, pg: r.pagamento || null, em: r.emissao, x: 0, xp: 0, seg: new Set(), cc: new Set(), obs: r.observacao || "" }; m.set(k, t); }
    t.x += +r.valor || 0; t.xp += +(r.valor_pago ?? r.valor) || 0;
    if (r.segmento) t.seg.add(r.segmento); if (r.centro_custo) t.cc.add(r.centro_custo);
  };
  for (const r of a.data || []) add(r, "aberto");
  for (const r of p.data || []) add(r, "pago");
  ULT = [...m.values()];
  await carregarAbertos().catch(() => {});
  const muitos = (a.data || []).length >= 1000 || (p.data || []).length >= 1000;
  info.innerHTML = `${ULT.length ? `<b>${ULT.length}</b> título(s) para “${esc(termo)}”` : `Nada encontrado para “${esc(termo)}”`}${muitos ? " — mostrando os primeiros; refine a busca" : ""}. <span class="mute">Só aparece o que você tem permissão para ver.</span>`;
  desenhar();
}

function desenhar() {
  for (const b of document.querySelectorAll("#ovBusca [data-bf]")) b.setAttribute("aria-pressed", b.dataset.bf === FILTRO);
  const hoje = ymd(new Date());
  const L = ULT.filter((t) => FILTRO === "todos" || t.st === FILTRO);
  if (!ULT.length) { $("bTab").innerHTML = ""; return; }
  const tot = (st) => L.filter((t) => t.st === st).reduce((s, t) => s + (st === "pago" ? t.xp : t.x), 0);
  $("bTab").innerHTML = `<thead><tr><th class="l">Situação</th><th class="l">Empresa</th><th class="l">Fornecedor</th><th class="l">Documento</th><th>Parcela</th><th class="l">Referência</th><th>Emissão</th><th>Vencimento</th><th>Pagamento</th><th>Valor</th><th class="l">Segmento</th><th></th></tr></thead><tbody>` +
    L.map((t) => {
      const pc = parcela(t.d), venc = t.st === "aberto" && t.v < hoje;
      const sit = t.st === "pago" ? '<span class="tag ok">pago</span>' : venc ? '<span class="tag hot">vencido</span>' : '<span class="tag warn">em aberto</span>';
      return `<tr><td class="l">${sit}</td><td class="l">${esc(short(t.e))}</td><td class="l">${esc(t.f)}</td><td class="l">${esc(t.d)}</td><td>${pc ? esc(pc.txt) : ""}</td><td class="l" title="${esc(t.obs)}">${esc(t.r)}</td><td>${dmy(t.em)}</td><td>${dmy(t.v)}</td><td>${t.pg ? dmy(t.pg) : ""}</td><td><b>${brl(t.st === "pago" ? t.xp : t.x)}</b></td><td class="l" title="${esc([...t.cc].join(", "))}">${esc([...t.seg].join(" + "))}</td><td>${botaoCmt("contas", { id: t.id, e: t.e, f: t.f, r: t.r, v: t.v, x: t.st === "pago" ? t.xp : t.x })}</td></tr>`;
    }).join("") +
    `</tbody><tfoot><tr><td class="l" colspan="9">${FILTRO !== "pago" ? `Em aberto: <b>${brl(tot("aberto"))}</b>` : ""}${FILTRO === "todos" ? " · " : ""}${FILTRO !== "aberto" ? `Pagos: <b>${brl(tot("pago"))}</b>` : ""}</td><td colspan="3"></td></tr></tfoot>`;
}
