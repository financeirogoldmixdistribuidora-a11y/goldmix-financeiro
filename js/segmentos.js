import { sb, podeVer, VER_COMO, ctx } from "./app.js?v=20261218165143";
import { criarConferencia } from "./segmentos_conf.js?v=20261218165143";
import { $, esc, when } from "./util.js?v=20261218165143";

/* Segmentos (SQL 52) — substitui a planilha "Segmentos - Contas a Pagar" do Drive:
   • Guia de lançamento: 1º, 2º e 3º segmento (descrição usada na referência do Volpe), código, CAF e detalhamento
   • Fixas e variáveis: classificação de cada código de segmento (aba SEGM PAI da planilha DESPESAS) — usada na
     análise de despesas fixas do Contas a pagar
   • Insumos do LAB: em qual centro de custo lançar cada insumo (L-SUR / L-MON / L-INS)
   • Rateios entre unidades: despesas divididas entre FOR / BEL / NAT / LAB
   Módulo "segmentos": Ver = consulta · Ver e lançar = edita. */

export const veSegmentos = () => podeVer("segmentos");
const semAc = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().trim();
const CC_LAB = { "L-SUR": "Surfaçagem", "L-MON": "Montagem", "L-INS": "Em todas as lentes (insumo geral)" };
const n2 = (v) => (v == null || v === "" ? "" : (+v).toLocaleString("pt-BR", { maximumFractionDigits: 2 }));

export async function telaSegmentos(main) {
  const edita = !VER_COMO && (ctx.perfil.admin || ctx.perms.some((p) => p.modulo === "segmentos" && p.pode_editar));
  let aba = "conf", busca = "", fGrupo = "", fTipo = "";
  let SEG = [], GUIA = [], INS = [], RAT = [];

  main.innerHTML = `
<header class="band hero" style="padding-bottom:18px"><div class="wrap">
  <div class="top"><div><h1>Segmentos</h1><div class="mute">Conferência dos lançamentos por segmento, guia para lançar no Volpe e classificação fixa / variável</div></div></div>
</div></header>
<section class="band"><div class="wrap card">
  <div class="abas" role="tablist" id="sAbas">
    <button role="tab" data-a="conf">Conferência dos lançamentos</button><button role="tab" data-a="guia">Guia de lançamento</button><button role="tab" data-a="class">Fixas e variáveis</button>
    <button role="tab" data-a="lab">Insumos do LAB</button><button role="tab" data-a="rat">Rateios entre unidades</button>
  </div>
  <div id="sConf"></div>
  <div id="sCad"><div class="ahead" id="sBarra"></div>
  <div class="scroll" style="margin-top:10px"><table class="tit" id="sTab"></table></div>
  <div class="mute" id="sInfo" style="margin-top:10px">Carregando…</div></div>
</div></section>`;

  async function carregar() {
    const q = (t, o) => sb.from(t).select("*").order(o).order("id", { ascending: true }).then((r) => { if (r.error) throw r.error; return r.data; });
    const [a, b, c, d] = await Promise.all([
      sb.from("segmentos").select("*").order("codigo").then((r) => { if (r.error) throw r.error; return r.data; }),
      q("segmentos_guia", "ordem"), q("segmentos_insumos_lab", "ordem"), sb.from("segmentos_rateios").select("*").order("item").then((r) => { if (r.error) throw r.error; return r.data; }),
    ]);
    SEG = a; GUIA = b; INS = c; RAT = d;
  }
  const segDe = (cod) => SEG.find((s) => s.codigo === cod);
  const tagTipo = (t) => (t === "FIXA" ? '<span class="tag ok" style="margin:0">Fixa</span>' : t === "VARIAVEL" ? '<span class="tag" style="margin:0">Variável</span>' : "");
  const casa = (txt) => !busca || semAc(txt).includes(semAc(busca));

  function barra() {
    const novo = edita ? `<button type="button" class="pri" id="sNovo">+ Novo</button>` : "";
    const inp = `<input id="sBusca" placeholder="Buscar" value="${esc(busca)}" style="width:min(300px,100%)" aria-label="Buscar">`;
    if (aba === "guia") {
      const grupos = [...new Set(GUIA.map((g) => g.grupo))].sort();
      $("sBarra").innerHTML = `<div class="filters" style="align-items:end">${inp}
        <select id="sGrupo" aria-label="1º segmento"><option value="">Todos os grupos</option>${grupos.map((g) => `<option ${g === fGrupo ? "selected" : ""}>${esc(g)}</option>`).join("")}</select>
        <select id="sTipo" aria-label="Tipo"><option value="">Fixas e variáveis</option><option value="FIXA" ${fTipo === "FIXA" ? "selected" : ""}>Só fixas</option><option value="VARIAVEL" ${fTipo === "VARIAVEL" ? "selected" : ""}>Só variáveis</option></select></div>${novo}`;
    } else if (aba === "class") {
      $("sBarra").innerHTML = `<div class="filters" style="align-items:end">${inp}
        <select id="sTipo" aria-label="Tipo"><option value="">Fixas e variáveis</option><option value="FIXA" ${fTipo === "FIXA" ? "selected" : ""}>Só fixas</option><option value="VARIAVEL" ${fTipo === "VARIAVEL" ? "selected" : ""}>Só variáveis</option></select></div>${novo}`;
    } else $("sBarra").innerHTML = `<div class="filters">${inp}</div>${novo}`;
    $("sBusca").oninput = (e) => { busca = e.target.value; tabela(); };
    if ($("sGrupo")) $("sGrupo").onchange = (e) => { fGrupo = e.target.value; tabela(); };
    if ($("sTipo")) $("sTipo").onchange = (e) => { fTipo = e.target.value; tabela(); };
    if ($("sNovo")) $("sNovo").onclick = () => form(null);
  }

  function tabela() {
    const ed = (id) => (edita ? `<td><button type="button" class="link" data-ed="${id}">Editar</button></td>` : "");
    const thEd = edita ? "<th></th>" : "";
    let html = "", info = "";
    if (aba === "guia") {
      const L = GUIA.filter((g) => (!fGrupo || g.grupo === fGrupo) && (!fTipo || segDe(g.codigo)?.tipo === fTipo) && casa([g.grupo, g.segmento, g.descricao, g.codigo, g.caf, g.detalhamento].join(" ")));
      html = `<thead><tr><th class="l">1º segmento</th><th class="l">2º segmento</th><th class="l">3º segmento<br><span class="mute">(descrição no Volpe)</span></th><th>Código</th><th>Tipo</th><th class="l">CAF</th><th class="l">Detalhamento</th>${thEd}</tr></thead><tbody>` +
        L.map((g) => `<tr><td class="wrapcell" style="min-width:120px">${esc(g.grupo)}</td><td class="wrapcell" style="min-width:110px">${esc(g.segmento)}</td><td class="l"><b>${esc(g.descricao)}</b></td><td>${esc(g.codigo || "")}</td><td>${tagTipo(segDe(g.codigo)?.tipo)}</td><td class="l">${esc(g.caf || "")}</td><td class="wrapcell">${esc(g.detalhamento || "")}</td>${ed(g.id)}</tr>`).join("") + "</tbody>";
      info = `${L.length} de ${GUIA.length} linhas · o tipo (fixa/variável) vem da aba "Fixas e variáveis", pelo código`;
    } else if (aba === "class") {
      const L = SEG.filter((s) => (!fTipo || s.tipo === fTipo) && casa([s.codigo, s.nome, s.pai_cod, s.pai_nome].join(" ")));
      const pais = [...new Set(L.map((s) => s.pai_cod))];
      html = `<thead><tr><th>Código</th><th class="l">Segmento</th><th>Tipo</th><th>Movimento</th><th class="l">Observação</th><th class="l">Alterado</th>${thEd}</tr></thead><tbody>` +
        pais.map((p) => { const fs = L.filter((s) => s.pai_cod === p);
          return `<tr class="subtot"><td>${esc(p)}</td><td class="l" colspan="${edita ? 6 : 5}"><b>${esc(fs[0].pai_nome || "")}</b> <span class="mute">· ${fs.filter((s) => s.tipo === "FIXA").length} fixa(s), ${fs.filter((s) => s.tipo !== "FIXA").length} variável(is)</span></td></tr>` +
            fs.map((s) => `<tr><td>${esc(s.codigo)}</td><td class="l">${esc(s.nome)}</td><td>${s.movimento === "ENTRADA" ? '<span class="mute">entrada</span>' : edita ? `<div class="seg3" data-tp="${esc(s.codigo)}"><button type="button" data-v="FIXA" aria-pressed="${s.tipo === "FIXA"}">Fixa</button><button type="button" data-v="VARIAVEL" aria-pressed="${s.tipo !== "FIXA"}">Variável</button></div>` : tagTipo(s.tipo)}</td><td>${s.movimento === "ENTRADA" ? "Entrada" : "Saída"}</td><td class="wrapcell">${esc(s.obs || "")}</td><td class="l mute">${s.atualizado_por ? when(s.atualizado_em) : ""}</td>${ed(s.codigo)}</tr>`).join(""); }).join("") + "</tbody>";
      info = `${SEG.filter((s) => s.tipo === "FIXA").length} segmentos fixos e ${SEG.filter((s) => s.tipo !== "FIXA").length} variáveis · a análise de despesas fixas do Contas a pagar usa esta classificação${edita ? " · clique em Fixa / Variável para mudar" : ""}`;
    } else if (aba === "lab") {
      const L = INS.filter((i) => casa([i.descricao, i.centro_custo, i.obs].join(" ")));
      html = `<thead><tr><th class="l">Insumo</th><th>Centro de custo</th><th class="l">Uso</th><th>%</th><th class="l">Observação</th>${thEd}</tr></thead><tbody>` +
        L.map((i) => `<tr><td class="l"><b>${esc(i.descricao)}</b></td><td>${esc(i.centro_custo || "")}</td><td class="l">${esc(CC_LAB[i.centro_custo] || "")}</td><td>${i.percentual != null ? n2(i.percentual) + "%" : ""}</td><td class="wrapcell">${esc(i.obs || "")}</td>${ed(i.id)}</tr>`).join("") + "</tbody>";
      info = "L-SUR = surfaçagem (Satisloh) · L-MON = montagem (Melo) · L-INS = em todas as lentes";
    } else {
      const L = RAT.filter((r) => casa([r.item, r.obs].join(" ")));
      const tot = (r) => +r.p_for + +r.p_bel + +r.p_nat + +r.p_lab;
      html = `<thead><tr><th class="l">Despesa</th><th>FOR</th><th>BEL</th><th>NAT</th><th>LAB</th><th>Total</th><th class="l">Observação</th>${thEd}</tr></thead><tbody>` +
        L.map((r) => `<tr><td class="l"><b>${esc(r.item)}</b></td><td>${n2(r.p_for)}%</td><td>${n2(r.p_bel)}%</td><td>${n2(r.p_nat)}%</td><td>${n2(r.p_lab)}%</td><td>${Math.abs(tot(r) - 100) > 0.01 ? `<span class="tag warn" title="A soma deveria dar 100%">${n2(tot(r))}%</span>` : "100%"}</td><td class="wrapcell">${esc(r.obs || "")}</td>${ed(r.id)}</tr>`).join("") + "</tbody>";
      info = "Percentual de cada unidade ao lançar o rateio no Volpe";
    }
    $("sTab").innerHTML = html || "";
    $("sInfo").textContent = info;
  }

  let conf = null;
  function render() {
    for (const b of $("sAbas").children) b.setAttribute("aria-selected", b.dataset.a === aba);
    $("sConf").hidden = aba !== "conf"; $("sCad").hidden = aba === "conf";
    if (aba === "conf") { if (!conf) conf = criarConferencia($("sConf"), () => ({ SEG, GUIA })); else conf.reclassificar(); conf.mostrar(); return; }
    barra(); tabela();
  }

  /* ---------- formulário (novo / editar) de cada aba ---------- */
  function form(id) {
    const campos = {
      guia: [["grupo", "1º segmento", "text", true], ["segmento", "2º segmento", "text", true], ["descricao", "3º segmento (descrição no Volpe)", "text", true], ["codigo", "Código do segmento", "cod"], ["caf", "CAF", "text"], ["detalhamento", "Detalhamento", "area"], ["ordem", "Ordem na lista", "num"]],
      class: [["codigo", "Código (6 dígitos)", "text", true], ["nome", "Nome do segmento", "text", true], ["pai_cod", "Código do segmento pai (3 dígitos)", "text", true], ["pai_nome", "Nome do segmento pai", "text"], ["tipo", "Tipo", "tipo"], ["movimento", "Movimento", "mov"], ["obs", "Observação", "area"]],
      lab: [["descricao", "Insumo", "text", true], ["centro_custo", "Centro de custo", "cc"], ["percentual", "% (se for dividido)", "num"], ["obs", "Observação", "area"], ["ordem", "Ordem na lista", "num"]],
      rat: [["item", "Despesa (ex.: NOUSTEC - SERVIDOR)", "text", true], ["p_for", "% Fortaleza", "num"], ["p_bel", "% Belém", "num"], ["p_nat", "% Natal", "num"], ["p_lab", "% LAB", "num"], ["obs", "Observação", "area"]],
    }[aba];
    const tab = { guia: "segmentos_guia", class: "segmentos", lab: "segmentos_insumos_lab", rat: "segmentos_rateios" }[aba];
    const chave = aba === "class" ? "codigo" : "id";
    const base = { guia: GUIA, class: SEG, lab: INS, rat: RAT }[aba];
    const r = id == null ? null : base.find((x) => String(x[chave]) === String(id));
    const novoGuia = aba === "guia" && !r ? { ordem: (Math.max(0, ...GUIA.map((g) => g.ordem)) + 10) } : {};
    const val = (k) => (r ? r[k] : novoGuia[k]) ?? "";
    const opt = (lista, v) => lista.map(([k, n]) => `<option value="${k}" ${String(v) === k ? "selected" : ""}>${n}</option>`).join("");
    const campo = ([k, rot, tp, req]) => {
      const a = `id="sf_${k}" ${req ? "required" : ""}`;
      if (tp === "area") return `<label style="grid-column:span 2">${rot}<textarea ${a} rows="2" maxlength="1000">${esc(val(k))}</textarea></label>`;
      if (tp === "tipo") return `<label>${rot}<select ${a}>${opt([["FIXA", "Fixa"], ["VARIAVEL", "Variável"]], val(k) || "VARIAVEL")}</select></label>`;
      if (tp === "mov") return `<label>${rot}<select ${a}>${opt([["SAIDA", "Saída"], ["ENTRADA", "Entrada"]], val(k) || "SAIDA")}</select></label>`;
      if (tp === "cc") return `<label>${rot}<select ${a}>${opt([["", "—"], ["L-SUR", "L-SUR · surfaçagem"], ["L-MON", "L-MON · montagem"], ["L-INS", "L-INS · todas as lentes"]], val(k))}</select></label>`;
      if (tp === "cod") return `<label>${rot}<select ${a}>${opt([["", "—"], ...SEG.map((s) => [s.codigo, `${s.codigo} · ${s.nome}`])], val(k))}</select></label>`;
      if (tp === "num") return `<label>${rot}<input ${a} inputmode="decimal" value="${esc(String(val(k)).replace(".", ","))}"></label>`;
      return `<label>${rot}<input ${a} maxlength="200" value="${esc(val(k))}" ${aba === "class" && k === "codigo" && r ? "readonly" : ""}></label>`;
    };
    const m = document.createElement("div"); m.className = "modal";
    m.innerHTML = `<div class="card osmodal" role="dialog" aria-modal="true" aria-labelledby="sfT"><h2 id="sfT">${r ? "Editar" : "Novo"}</h2>
      <form id="sF"><div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">${campos.map(campo).join("")}</div>
      <div class="bar"><button class="pri">Salvar</button><button type="button" id="sfC">Cancelar</button>${r ? '<button type="button" class="danger" id="sfX">Excluir</button>' : ""}<span class="msg err" id="sfM"></span></div></form></div>`;
    document.body.appendChild(m);
    const fecha = () => m.remove();
    $("sfC").onclick = fecha; m.addEventListener("click", (e) => { if (e.target === m) fecha(); });
    m.querySelector("input,select,textarea")?.focus();
    if ($("sfX")) $("sfX").onclick = async () => {
      if (!confirm("Excluir esta linha? Não dá para desfazer.")) return;
      const { error } = await sb.from(tab).delete().eq(chave, r[chave]);
      if (error) return ($("sfM").textContent = /foreign|violates/i.test(error.message) ? "Não dá para excluir: está em uso." : error.message);
      fecha(); await recarregar();
    };
    $("sF").onsubmit = async (e) => {
      e.preventDefault();
      const row = {};
      for (const [k, , tp] of campos) {
        let v = $("sf_" + k).value.trim();
        if (tp === "num") { v = v === "" ? null : +v.replace(/\./g, "").replace(",", "."); if (v !== null && !isFinite(v)) return ($("sfM").textContent = "Número inválido."); if (["p_for", "p_bel", "p_nat", "p_lab"].includes(k) && v === null) v = 0; if (k === "ordem" && v === null) v = 0; }
        else if (["codigo", "nome", "pai_cod", "pai_nome", "grupo", "segmento", "descricao", "caf", "item", "descricao"].includes(k)) v = v.toUpperCase() || null;
        else v = v || null;
        row[k] = v;
      }
      if (aba === "class") {
        if (!/^\d{6}$/.test(row.codigo || "")) return ($("sfM").textContent = "O código tem 6 dígitos (ex.: 208003).");
        if (!/^\d{3}$/.test(row.pai_cod || "")) return ($("sfM").textContent = "O código do pai tem 3 dígitos (ex.: 208).");
        if (!row.codigo.startsWith(row.pai_cod)) return ($("sfM").textContent = "O código precisa começar pelo código do pai.");
        if (!r && SEG.some((s) => s.codigo === row.codigo)) return ($("sfM").textContent = "Esse código já existe.");
        if (r) delete row.codigo;
      }
      if (aba === "rat") { const t = row.p_for + row.p_bel + row.p_nat + row.p_lab; if (Math.abs(t - 100) > 0.01 && !confirm(`A soma dá ${n2(t)}%, não 100%. Salvar mesmo assim?`)) return; }
      const { error } = r ? await sb.from(tab).update(row).eq(chave, r[chave]) : await sb.from(tab).insert(row);
      if (error) return ($("sfM").textContent = error.message);
      fecha(); await recarregar();
    };
  }

  async function recarregar() { try { await carregar(); } catch (e) { $("sCad").hidden = false; $("sInfo").textContent = "Não foi possível carregar: " + (e.message || e); return; } if (main.isConnected) render(); }

  $("sAbas").addEventListener("click", (e) => { const a = e.target.closest("[data-a]")?.dataset.a; if (!a) return; aba = a; busca = ""; fTipo = ""; render(); });
  $("sTab").addEventListener("click", async (e) => {
    const ed = e.target.closest("[data-ed]"); if (ed) return form(ed.dataset.ed);
    const b = e.target.closest("[data-tp] button[data-v]"); if (!b || !edita) return;
    const cod = b.parentElement.dataset.tp, v = b.dataset.v, s = segDe(cod);
    if (!s || s.tipo === v) return;
    const { error } = await sb.from("segmentos").update({ tipo: v }).eq("codigo", cod);
    if (error) { $("sInfo").textContent = "Não foi possível salvar: " + error.message; return; }
    await recarregar();
  });

  await recarregar();
}
