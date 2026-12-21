import { sb, ctx, podeVer, podeEditar, podeExportar, VER_COMO } from "./app.js?v=20261221140558";
import { $, esc, fmt, brl, ymd, dmy, when } from "./util.js?v=20261221140558";
import { norm, dig, lerExtratoItau, linhasPlanilha, indicePagadores, candidatos, casar, dataISO, lerExtrato, lerOFX, colado, casarValores, textoArquivo, csvLinhas, pixDoExtrato, lerRede, casarCartoes } from "./conciliacao_casar.js?v=20261221140558";

/* Conciliação bancária (SQL 56 + 58) — substitui o sistema da Letícia.
   · Painel: calendário conta × dia por banco e unidade. O dia é CONCILIADO quando o saldo do extrato bate com o do sistema (Volpe);
     clicar no dia abre a Conferência diária (saldos, motivo e observação quando há divergência, ou "OK direto").
   · Recebimentos (Pix): Excel "extrato a receber" do Itaú × entradas do Volpe (sem cartões e boletos), ligações e mapeamento de pagadores.
   · Extratos: extrato completo de qualquer banco (Excel, CSV, OFX ou colado) → lançamentos e saldo do dia; comparação com o Volpe pelo valor.
   · Cartões (Rede, SQL 61): pagamentos da Rede × lançamentos de cartão do Volpe pela autorização (PDV); diferença = taxa a ajustar.
   · Pagadores (mapeamento) · Importações (e a cópia no Drive). */

const UN = { FOR: "Fortaleza", BEL: "Belém", NAT: "Natal", LAB: "Next Lab" };
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const MOTIVOS = ["PIX faltando", "Baixa em outro dia", "Lançamento a menor/maior", "Tarifa ou juros não lançados", "Dívida entre unidades", "Lançamento em duplicidade", "Transferência não lançada", "Outros"];
const FORA_PIX = ["BO", "CC", "CD"];   // boletos e cartões: conciliação à parte, não entram nos recebimentos por Pix
// cartão = documento CC/CD/C2…C12 ou lançamento com autorização da maquininha (PDV); boleto = BO
const PIX_AJUSTE = /PIX ANTECIPADO|PIX A MAIS|PIX A MAIOR/;   // lançamentos que a Letícia cria depois para um Pix que sobrou
const foraPix = (x) => FORA_PIX.includes(x.documento) || /^C\d{1,2}$/.test(x.documento || "");   // pelo tipo de documento (o Pix do PDV também tem "autorização")
const addDia = (d, n) => { const x = new Date(d + "T12:00:00"); x.setDate(x.getDate() + n); return ymd(x); };
const cent = (v) => Math.round((+v || 0) * 100);
const fimDeSemana = (d) => [0, 6].includes(new Date(d + "T12:00:00").getDay());
const sinal = (v) => (Math.abs(v) < 0.005 ? "" : v > 0 ? "Crédito" : "Débito");
const fmtDoc = (d) => (!d ? "" : d.length === 11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4") : d.length === 14 ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5") : d);
const numIn = (s) => { s = String(s ?? "").trim().replace(/[R$\s]/g, ""); if (!s) return null; const n = parseFloat(s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s); return isNaN(n) ? null : n; };

export const veConciliacao = () => ctx.perfil.admin || podeVer("conciliacao");

export async function telaConciliacao(main) {
  const hoje = ymd(new Date());
  const qs = new URLSearchParams(location.hash.split("?")[1] || "");
  let CONTAS = [], PAG = [], IDX = null, aba = qs.get("aba") || "painel", conta = qs.get("conta") || "", dia = qs.get("dia") || hoje, mes = (qs.get("dia") || hoje).slice(0, 7);
  let banco = "", unid = "", B = [], V = [], VO = [], LIG = [], CONF = null, SALDO = null, docSel = null, selB = new Set(), selV = new Set(), busca = "", fSit = "falta", fPag = "", NOMES = new Map();
  const edita = (c = conta) => !VER_COMO && (ctx.perfil.admin || podeEditar("conciliacao", CONTAS.find((x) => x.codigo === c)?.empresa));
  const editaAlgum = () => !VER_COMO && (ctx.perfil.admin || podeEditar("conciliacao"));
  const ct = (c) => CONTAS.find((k) => k.codigo === c);
  const nomeConta = (c) => { const x = ct(c); return x ? `${x.banco} ${UN[x.empresa] || x.empresa}` : c; };
  const bancos = () => [...new Set(CONTAS.map((c) => c.banco))];

  main.innerHTML = `
<header class="band hero" style="padding-bottom:18px"><div class="wrap">
  <div class="top"><div><h1>Conciliação bancária</h1><div class="mute" id="cSub">Extrato do banco × sistema (Volpe) · fechamento diário pelo saldo</div></div>
    <div class="filters"><div id="cFil" style="display:contents"></div></div></div>
  <div class="kpis" id="cKpis"></div>
</div></header>
<section class="band"><div class="wrap">
  <div class="abas" role="tablist" id="cAbas">
    <button role="tab" data-a="painel">Painel</button><button role="tab" data-a="dia">Recebimentos (Pix)</button><button role="tab" data-a="ext">Extratos</button><button role="tab" data-a="car">Cartões (Rede)</button>
    <button role="tab" data-a="pag">Pagadores</button><button role="tab" data-a="imp">Importações</button>
  </div>
  <div id="cCorpo"><div class="card mute">Carregando…</div></div>
</div></section>
<input type="file" id="cArq" accept=".xlsx,.xls,.csv" hidden><input type="file" id="cArqMap" accept=".xlsx,.xls,.csv" hidden><input type="file" id="cArqExt" accept=".xlsx,.xls,.csv,.ofx,.txt" hidden><input type="file" id="cArqRede" accept=".xlsx,.xls" hidden>
<div class="ov" id="cOv"><div class="pane" id="cPane" role="dialog" aria-modal="true"></div></div>
<div class="cmod" id="cMod" hidden><div class="card" id="cModC" role="dialog" aria-modal="true" aria-labelledby="cModT"></div></div>`;

  /* ---------- carga ---------- */
  async function pagina(tab, cols, ord, filtro) {
    const out = [];
    for (let i = 0; ; i += 1000) {
      let q = sb.from(tab).select(cols).order(ord).range(i, i + 999); if (filtro) q = filtro(q);
      const { data, error } = await q; if (error) throw error;
      out.push(...data); if (data.length < 1000) break;
    }
    return out;
  }
  async function carregarBase() {
    const { data, error } = await sb.from("conc_contas").select("*").eq("ativa", true);
    if (error) { $("cCorpo").innerHTML = `<div class="card"><p class="mute">A conciliação precisa do SQL 56 e do 58 rodados no Supabase.</p><code>${esc(error.message)}</code></div>`; throw error; }
    CONTAS = data.filter((c) => ctx.perfil.admin || podeVer("conciliacao", c.empresa)).sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0) || a.codigo.localeCompare(b.codigo));
    if (!ct(conta)) conta = CONTAS[0]?.codigo || "";
    banco = ct(conta)?.banco || bancos()[0] || "";
    await carregarPagadores();
    const { data: n } = await sb.rpc("nomes_usuarios"); NOMES = new Map((n || []).map((u) => [u.id, u.nome]));
  }
  async function carregarPagadores() { PAG = await pagina("conc_pagadores", "*", "id"); IDX = indicePagadores(PAG); }

  /* ---------- filtros do topo ---------- */
  const selConta = () => `<label class="mute">Conta<br><select id="cConta">${bancos().map((b) => `<optgroup label="${esc(b)}">${CONTAS.filter((c) => c.banco === b).map((c) => `<option value="${c.codigo}" ${c.codigo === conta ? "selected" : ""}>${esc(nomeConta(c.codigo))} · ${esc(c.codigo)}</option>`).join("")}</optgroup>`).join("")}</select></label>`;
  const selDia = () => `<label class="mute">Dia<br><span style="display:flex;gap:4px"><button type="button" id="cAnt" aria-label="Dia anterior">‹</button><input type="date" id="cDia" value="${dia}"><button type="button" id="cProx" aria-label="Próximo dia">›</button></span></label>`;
  function filtros() {
    $("cFil").innerHTML = aba === "painel"
      ? `<label class="mute">Mês e ano<br><input type="month" id="cMes" value="${mes}"></label>
         <label class="mute">Banco / conta<br><select id="cBanco">${bancos().map((b) => `<option value="${esc(b)}" ${b === banco ? "selected" : ""}>${esc(b)} · ${CONTAS.filter((c) => c.banco === b).map((c) => c.codigo).join(", ")}</option>`).join("")}</select></label>
         <label class="mute">Unidade<br><select id="cUnid"><option value="">Todas as unidades</option>${Object.entries(UN).map(([k, n]) => `<option value="${k}" ${k === unid ? "selected" : ""}>${n}</option>`).join("")}</select></label>`
      : ["dia", "ext", "car"].includes(aba) ? selConta() + selDia() : "";
    if ($("cConta")) $("cConta").onchange = (e) => { conta = e.target.value; banco = ct(conta).banco; mudar(); };
    if ($("cDia")) { $("cDia").onchange = (e) => { if (e.target.value) { dia = e.target.value; mudar(); } }; $("cAnt").onclick = () => { dia = addDia(dia, -1); mudar(); }; $("cProx").onclick = () => { dia = addDia(dia, 1); mudar(); }; }
    if ($("cMes")) $("cMes").onchange = (e) => { if (e.target.value) { mes = e.target.value; mudar(); } };
    if ($("cBanco")) $("cBanco").onchange = (e) => { banco = e.target.value; mudar(); };
    if ($("cUnid")) $("cUnid").onchange = (e) => { unid = e.target.value; mudar(); };
  }
  function abas() { for (const b of $("cAbas").querySelectorAll("button")) b.setAttribute("aria-selected", b.dataset.a === aba); }
  $("cAbas").onclick = (e) => { const b = e.target.closest("button[data-a]"); if (b) { aba = b.dataset.a; mudar(); } };
  async function mudar() {
    selB.clear(); selV.clear(); abas(); filtros(); $("cKpis").innerHTML = ""; $("cKpis").className = "kpis";
    $("cCorpo").innerHTML = '<div class="card mute">Carregando…</div>';
    try {
      if (aba === "painel") await telaPainel();
      else if (aba === "dia") { await carregarDia(); telaDia(); }
      else if (aba === "ext") await telaExt();
      else if (aba === "car") await telaCar();
      else if (aba === "pag") telaPag();
      else await telaImp();
    } catch (e) { $("cCorpo").innerHTML = `<div class="card"><p class="msg err">${esc(e.message || e)}</p></div>`; }
  }

  /* ---------- Painel ---------- */
  let PAINEL = null;
  async function telaPainel() {
    const [y, m] = mes.split("-").map(Number), ini = `${mes}-01`, fim = ymd(new Date(y, m, 0)), nd = new Date(y, m, 0).getDate();
    const ate = fim < hoje ? fim : hoje;
    const [{ data: r, error }, dias, pe] = await Promise.all([sb.rpc("conc_painel", { p_ini: ini, p_fim: fim }), pagina("conc_dias", "*", "data", (q) => q.gte("data", addDia(ini, -60)).lte("data", fim)), sb.rpc("conc_pendentes", { p_ate: hoje })]);
    const PEND = new Map((pe.data || []).map((x) => [x.conta, x]));   // a conciliar no Volpe (SQL 60)
    if (error) throw new Error(/conc_painel/.test(error.message) ? "O painel precisa do SQL 58 rodado no Supabase." : error.message);
    const R = new Map(r.map((x) => [x.conta + String(x.data).slice(0, 10), x])), D = new Map(dias.map((x) => [x.conta + x.data, x]));
    PAINEL = { R, D, dias };
    const contas = CONTAS.filter((c) => c.banco === banco && (!unid || c.empresa === unid));
    const sit = (c, d) => {
      const f = D.get(c + d), x = R.get(c + d), mov = x && (x.volpe_n || x.extrato_n || x.pix_n);
      if (f) return f.status === "ok" ? ["ok", "✓", "Conciliado" + (f.direto ? " (OK direto)" : "")] : ["div", "!", `Divergência justificada (${brl(+f.diferenca || 0)}): ${f.motivo || ""} – ${f.obs || ""}`];
      if (d > hoje) return ["fut", "", "Futuro"];
      if (!mov && fimDeSemana(d)) return ["sem", "·", "Sem movimento"];
      return ["pend", "⏱", "Pendente" + (x?.saldo_banco != null && x?.saldo_sistema != null ? ` · extrato ${brl(+x.saldo_banco)} × sistema ${brl(+x.saldo_sistema)}` : "")];
    };
    const diasMes = Array.from({ length: nd }, (_, i) => `${mes}-${String(i + 1).padStart(2, "0")}`);
    const precisa = (c) => diasMes.filter((d) => d <= ate && sit(c, d)[0] !== "sem");
    const falta = (c) => precisa(c).filter((d) => sit(c, d)[0] === "pend");
    const okN = contas.filter((c) => !falta(c.codigo).length).length;
    const nPrec = contas.length ? precisa(contas[0].codigo).length : 0;
    const prog = `<div class="card kpi cprog"><div class="mute">Progresso do fechamento</div><div class="num" style="color:var(--navy)">${okN} de ${contas.length} conta${contas.length === 1 ? "" : "s"}</div><div class="mute">100% conciliadas até ${dmy(ate)}</div><div class="cbar"><span style="width:${contas.length ? (okN / contas.length) * 100 : 0}%"></span></div><div class="mute">${nPrec} dias precisam de OK no mês</div></div>`;
    $("cKpis").className = "kpis ckp" + Math.min(5, contas.length + 1);
    $("cKpis").innerHTML = prog + contas.map((c) => {
      const p = precisa(c.codigo).length, f = falta(c.codigo).length, cor = !f ? "--ok" : f <= 2 ? "--warn" : "--hot";
      return `<div class="card kpi"><div class="mute">${esc(UN[c.empresa] || c.empresa)} · ${esc(c.codigo)}</div><div class="num" style="color:var(${cor})">${f ? `Faltam ${f} dia${f > 1 ? "s" : ""}` : "Em dia"}</div><div class="mute">${f ? "para conciliar" : "tudo conciliado"}</div><div class="cbar"><span style="width:${p ? ((p - f) / p) * 100 : 100}%;background:var(${cor})"></span></div>${PEND.has(c.codigo) ? `<div class="mute" title="Lançamentos sem data de conciliação no Volpe (amarelos), desde ${dmy(PEND.get(c.codigo).mais_antigo)}">A conciliar no Volpe: ${PEND.get(c.codigo).qtd} · C ${brl(+PEND.get(c.codigo).credito)} · D ${brl(+PEND.get(c.codigo).debito)}</div>` : ""}</div>`;
    }).join("");
    const cab = diasMes.map((d) => `<th class="${d === hoje ? "chj" : ""}">${+d.slice(8)}${d === hoje ? "<br><small>Hoje</small>" : ""}</th>`).join("");
    const lin = contas.map((c) => `<tr><td><b>${esc(UN[c.empresa] || c.empresa)}</b> <span class="mute">${esc(c.codigo)}</span></td>${diasMes.map((d) => {
      const [k, t, tit] = sit(c.codigo, d);
      return `<td class="${d === hoje ? "chj" : ""}"><button type="button" class="ccel c-${k}" data-c="${c.codigo}" data-d="${d}" title="${esc(dmy(d) + " · " + tit)}" aria-label="${esc(dmy(d) + " " + tit)}" ${d > hoje ? "disabled" : ""}>${t}</button></td>`;
    }).join("")}</tr>`).join("");
    // resumo dos saldos: última conferência de cada conta
    const ultima = (c) => dias.filter((x) => x.conta === c).sort((a, b) => b.data.localeCompare(a.data))[0];
    const fechadoAte = (c) => ultima(c)?.data || null;
    const res = contas.map((c) => {
      const u = ultima(c.codigo), dv = diasMes.filter((d) => D.get(c.codigo + d)?.status === "divergencia"), fa = fechadoAte(c.codigo), dif = u ? +u.diferenca || 0 : 0;
      return `<tr><td class="cnome"><b>${esc(UN[c.empresa] || c.empresa)}</b> <span class="tag">${esc(c.codigo)}</span>
          ${u?.status === "divergencia" ? `<div class="cav">${esc(u.motivo || "")}</div><div class="mute">${dmy(u.data)}: ${esc(u.obs || "")}</div>` : ""}
          ${dv.length ? `<div class="cav">Divergência nos dias: ${dv.map((d) => `<button type="button" class="clink" data-c="${c.codigo}" data-d="${d}">${d.slice(8)}/${d.slice(5, 7)}</button>`).join(" ")}</div>` : ""}</td>
        <td>${u?.saldo_banco != null ? brl(+u.saldo_banco) : "–"}</td><td>${u?.saldo_sistema != null ? brl(+u.saldo_sistema) : "–"}</td>
        <td>${u ? `<b style="color:var(${Math.abs(dif) < 0.005 ? "--ok" : "--warn"})">${brl(dif)}</b><br><span class="tag ${u.status === "ok" ? "ok" : "warn"}">${u.status === "ok" ? "Batido / conciliado" : "Com divergência · justificada"}</span>` : "–"}</td>
        <td>${fa ? dmy(fa) : "–"}</td><td>${u ? `${when(u.em)}<br><span class="mute">${esc(NOMES.get(u.por) || "–")}</span>` : "–"}</td>
        <td>${edita(c.codigo) ? `<button type="button" data-conf="${c.codigo}">Conferir</button>` : ""}</td></tr>`;
    }).join("");
    $("cCorpo").innerHTML = `<div class="card"><div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;align-items:center"><h2>${MESES[m - 1][0].toUpperCase() + MESES[m - 1].slice(1)} ${y}</h2>
      <div class="mute"><span class="ccel c-ok">✓</span> OK · <span class="ccel c-div">!</span> Divergência · <span class="ccel c-pend">⏱</span> Pendente · <span class="ccel c-sem">·</span> Sem movimento</div></div>
      <div class="scroll"><table class="nosort ccal"><thead><tr><th>Unidade</th>${cab}</tr></thead><tbody>${lin || `<tr><td class="mute" colspan="${nd + 1}">Nenhuma conta deste banco/unidade.</td></tr>`}</tbody></table></div>
      <p class="mute">Clique no dia para a conferência: o dia fica OK quando o saldo do extrato bate com o saldo do sistema. Fim de semana sem movimento não precisa de OK.</p></div>
    <div class="card" style="margin-top:14px"><h2>Resumo do fechamento de saldos (${esc(banco)} × sistema)</h2>
      <div class="scroll"><table><thead><tr><th>Unidade</th><th>Saldo banco</th><th>Saldo sistema</th><th>Diferença</th><th>Fechado até</th><th>Última atualização</th><th>Conferência</th></tr></thead><tbody>${res}</tbody></table></div></div>`;
    $("cCorpo").onclick = (e) => {
      const b = e.target.closest("button[data-d]"); if (b) return abrirConferencia(b.dataset.c, b.dataset.d);
      const c = e.target.closest("button[data-conf]"); if (c) { const p = falta(c.dataset.conf)[0] || ate; abrirConferencia(c.dataset.conf, p); }
    };
  }

  /* ---------- Conferência diária (saldo do extrato × saldo do sistema) ---------- */
  async function abrirConferencia(cc, d) {
    const [{ data: atual }, { data: ant }, { data: sv }, { data: sbk }] = await Promise.all([
      sb.from("conc_dias").select("*").eq("conta", cc).eq("data", d).maybeSingle(),
      sb.from("conc_dias").select("data,saldo_banco").eq("conta", cc).lt("data", d).not("saldo_banco", "is", null).order("data", { ascending: false }).limit(1).maybeSingle(),
      sb.from("conc_volpe_saldo").select("saldo").eq("conta", cc).eq("data", d).maybeSingle(),
      sb.from("conc_banco_saldo").select("saldo").eq("conta", cc).eq("data", d).maybeSingle(),
    ]);
    const pode = edita(cc), m = $("cMod"), c = $("cModC");
    const vb = atual?.saldo_banco ?? sbk?.saldo ?? null, vs = atual?.saldo_sistema ?? sv?.saldo ?? null;
    const num = (v) => (v == null ? "" : fmt(+v));
    c.innerHTML = `<div style="display:flex;justify-content:space-between;gap:8px"><div><h2 id="cModT">Conferência diária · ${dmy(d)} · ${esc(UN[ct(cc).empresa] || "")}</h2><div class="mute">${esc(ct(cc).banco)} ${esc(cc)} vs. Sistema</div></div><button type="button" id="mX" aria-label="Fechar">✕</button></div>
      ${pode ? `<div class="bar"><button type="button" id="mAnt" ${ant ? "" : "disabled"} title="${ant ? "Saldo do extrato em " + dmy(ant.data) : "Sem conferência anterior"}">Copiar saldo do dia anterior</button></div>` : ""}
      <div class="bar" style="align-items:flex-end">
        <label style="flex:1">Saldo do extrato no dia (R$)<input id="mB" inputmode="decimal" value="${num(vb)}" ${pode ? "" : "disabled"}></label>
        <label style="flex:1">Saldo do sistema no dia (R$)<input id="mS" inputmode="decimal" value="${num(vs)}" ${pode ? "" : "disabled"}></label></div>
      <div class="mute" style="font-size:12px">${sbk ? "Extrato: saldo do arquivo importado. " : "Extrato: digite (ou importe o extrato na aba Extratos). "}${sv ? "Sistema: saldo do Volpe na sincronização." : "Sistema: sem saldo do Volpe para este dia — digite."}</div>
      <div id="mSt" class="cstat"></div>
      <div id="mDiv" hidden><label>Motivo da divergência *<select id="mMot"><option value="">Escolha…</option>${MOTIVOS.map((x) => `<option ${atual?.motivo === x ? "selected" : ""}>${x}</option>`).join("")}</select></label>
        <label>Observação rápida *<textarea id="mObs" rows="3" ${pode ? "" : "disabled"}>${esc(atual?.obs || "")}</textarea></label></div>
      ${atual ? `<div class="mute">Última conferência: ${when(atual.em)} · ${esc(NOMES.get(atual.por) || "–")}${atual.direto ? " · marcado como OK direto" : ""}</div>` : ""}
      <div class="msg" id="mMsg"></div>
      <div class="bar" style="justify-content:space-between">
        <span>${pode ? '<button type="button" id="mDir" title="Sem movimento ou já conferido por fora: marca OK sem comparar saldos">✓ Marcar dia como OK direto</button>' : ""}${pode && atual ? ' <button type="button" id="mDes">Desmarcar dia</button>' : ""}</span>
        <span><button type="button" id="mAbr">Ver lançamentos do dia</button> <button type="button" id="mCan">Cancelar</button> ${pode ? '<button type="button" class="pri" id="mOk">Salvar</button>' : ""}</span></div>`;
    m.hidden = false;
    const st = () => {
      const b = numIn($("mB").value), s = numIn($("mS").value);
      if (b == null || s == null) { $("mSt").className = "cstat"; $("mSt").textContent = "Informe os dois saldos."; $("mDiv").hidden = true; return; }
      const dif = Math.round((b - s) * 100) / 100;
      $("mSt").className = "cstat " + (Math.abs(dif) < 0.005 ? "ok" : "div");
      $("mSt").textContent = Math.abs(dif) < 0.005 ? "✓ OK / Conciliado · R$ 0,00" : `Com divergência · ${brl(dif)} (extrato − sistema)`;
      $("mDiv").hidden = Math.abs(dif) < 0.005;
    };
    st(); $("mB").oninput = st; $("mS").oninput = st;
    const fechar = () => { m.hidden = true; };
    $("mX").onclick = fechar; $("mCan").onclick = fechar; m.onclick = (e) => { if (e.target === m) fechar(); };
    $("mAbr").onclick = () => { fechar(); conta = cc; dia = d; aba = "ext"; mudar(); };
    if ($("mAnt")) $("mAnt").onclick = () => { $("mB").value = fmt(+ant.saldo_banco); st(); };
    const salvar = async (direto) => {
      const { data, error } = await sb.rpc("conc_conferir_dia", { p_conta: cc, p_data: d, p_saldo_banco: numIn($("mB").value), p_saldo_sistema: numIn($("mS").value), p_motivo: $("mMot").value, p_obs: $("mObs").value, p_direto: direto });
      if (error) { $("mMsg").className = "msg err"; $("mMsg").textContent = error.message; return; }
      fechar(); if (aba === "painel") telaPainel(); else mudar();
    };
    if ($("mOk")) $("mOk").onclick = () => salvar(false);
    if ($("mDir")) $("mDir").onclick = () => salvar(true);
    if ($("mDes")) $("mDes").onclick = async () => { if (!confirm("Desmarcar a conferência deste dia?")) return; const { error } = await sb.rpc("conc_reabrir_dia", { p_conta: cc, p_data: d }); if (error) return alert(error.message); fechar(); mudar(); };
  }
  const linhaConf = () => CONF ? `<div class="cfech ${CONF.status === "ok" ? "ok" : "div"}"><b>${CONF.status === "ok" ? "✓ Dia conciliado pelo saldo" : "! Dia com divergência justificada"}</b>${CONF.saldo_banco != null ? ` · extrato ${brl(+CONF.saldo_banco)} × sistema ${brl(+CONF.saldo_sistema)}` : ""}${CONF.motivo ? ` · ${esc(CONF.motivo)}` : ""}${CONF.obs ? ` · <i>${esc(CONF.obs)}</i>` : ""} · ${esc(NOMES.get(CONF.por) || "–")} ${when(CONF.em)} <button type="button" id="cConfAbr">Conferência</button></div>`
    : `<div class="cfech pend">Saldo do dia ainda não conferido. ${edita() ? '<button type="button" id="cConfAbr">Conferir saldo do dia</button>' : ""}</div>`;

  /* ---------- Recebimentos (Pix) ---------- */
  /* ---------- observação do dia (motivo da diferença) ---------- */
  let NOTA = null;
  async function carregarNota() {
    const { data, error } = await sb.from("conc_notas").select("*").eq("conta", conta).eq("data", dia).maybeSingle();
    NOTA = error ? undefined : data;   // undefined = falta o SQL 64
  }
  // "i" no cartão Diferença: abre a observação do dia (vale para as abas Recebimentos e Extratos)
  function enfeitarDif() {
    const card = [...$("cKpis").querySelectorAll(".kpi")].find((c) => /^Diferença/.test(c.querySelector(".mute")?.textContent || "")); if (!card || NOTA === undefined) return;
    card.classList.add("ckdif");
    card.insertAdjacentHTML("beforeend", `<button type="button" class="cinfo${NOTA ? " tem" : ""}" id="cNotaBt" title="${NOTA ? esc(NOTA.texto) : "Motivo da diferença do dia"}" aria-label="Motivo da diferença">i</button>${NOTA ? `<div class="cnota" title="${esc((NOTA_NOME(NOTA)))}">${esc(NOTA.texto)}</div>` : ""}`);
    $("cNotaBt").onclick = (e) => {
      e.stopPropagation(); if ($("cNotaPop")) return $("cNotaPop").remove();
      const ED = edita();
      card.insertAdjacentHTML("beforeend", `<div class="cnotapop" id="cNotaPop" role="dialog" aria-label="Motivo da diferença"><b>Motivo da diferença</b>
        <textarea id="cNotaT" rows="3" ${ED ? "" : "readonly"} placeholder="Ex.: Pix de 16/12 lançado no cód. 11051 só amanhã">${esc(NOTA?.texto || "")}</textarea>
        ${NOTA ? `<div class="mute">${esc(NOTA_NOME(NOTA))}</div>` : ""}
        <div class="bar" style="justify-content:flex-end;margin:6px 0 0"><button type="button" id="cNotaX">${ED ? "Cancelar" : "Fechar"}</button>${ED ? '<button type="button" class="pri" id="cNotaOk">Salvar</button>' : ""}</div></div>`);
      $("cNotaT").focus();
      $("cNotaPop").onclick = (ev) => ev.stopPropagation();
      $("cNotaX").onclick = () => $("cNotaPop").remove();
      if ($("cNotaOk")) $("cNotaOk").onclick = async () => {
        const { error } = await sb.rpc("conc_nota_salvar", { p_conta: conta, p_data: dia, p_texto: $("cNotaT").value });
        if (error) return alert(/conc_nota_salvar/.test(error.message) ? "Precisa rodar o SQL 64 no Supabase." : error.message);
        await carregarNota(); mudar();
      };
    };
  }
  const NOTA_NOME = (n) => `${NOMES.get(n.por) || "–"} · ${when(n.em)}`;

  async function carregarDia() {
    const [b, v, vo, l, f, s, ant] = await Promise.all([
      pagina("conc_banco", "*", "id", (q) => q.eq("conta", conta).eq("data", dia)),
      pagina("conc_volpe", "*", "id", (q) => q.eq("conta", conta).eq("data", dia).eq("movto", "C")),
      pagina("conc_volpe", "id,conta,data,valor,cliente,cliente_nome,razao,cnpj,documento", "id", (q) => q.eq("movto", "C").gte("data", addDia(dia, -5)).lte("data", addDia(dia, 5)).in("conta", CONTAS.map((c) => c.codigo))),
      pagina("conc_vinculos", "*", "id", (q) => q.in("conta", CONTAS.map((c) => c.codigo)).gte("data", addDia(dia, -20)).lte("data", addDia(dia, 20))),
      sb.from("conc_dias").select("*").eq("conta", conta).eq("data", dia).maybeSingle(),
      sb.from("conc_volpe_saldo").select("saldo,sincronizado_em").eq("conta", conta).eq("data", dia).maybeSingle(),
      // "PIX ANTECIPADO" / "PIX A MAIS": a Letícia lança depois, quando o Pix sobrou; entram como candidatos do dia do Pix (até 20 dias depois)
      pagina("conc_volpe", "*", "id", (q) => q.eq("conta", conta).eq("movto", "C").gt("data", dia).lte("data", addDia(dia, 20)).ilike("referencia", "%PIX A%")),
      carregarNota(),
    ]);
    // ligações deste dia: as gravadas com esta data e as de outra data que usam Pix deste dia
    const bIds = new Set(b.map((x) => x.id));
    LIG = l.filter((x) => x.conta === conta && (x.data === dia || x.banco_ids.some((i) => bIds.has(i))));
    const ligAqui = new Set(LIG.map((x) => x.id));
    const ligOutroDia = new Set(l.filter((x) => !ligAqui.has(x.id)).flatMap((x) => x.volpe_ids));   // lançamento já usado para Pix de outro dia
    const extras = ant.filter((x) => PIX_AJUSTE.test(norm(x.referencia)) && !ligOutroDia.has(x.id)).map((x) => ({ ...x, outroDia: true }));
    const naLig = new Set(LIG.flatMap((x) => x.volpe_ids)), vIds = new Set(v.map((x) => x.id).concat(extras.map((x) => x.id)));
    B = b; V = v.filter((x) => !foraPix(x) && !ligOutroDia.has(x.id)).concat(extras); CONF = f.data; SALDO = s.data;
    // lançamento ligado a Pix deste dia mas com outra data no Volpe (ex.: PIX ANTECIPADO já ligado): continua aparecendo aqui
    const faltam = [...naLig].filter((i) => !vIds.has(i));
    if (faltam.length) { const { data: xs } = await sb.from("conc_volpe").select("*").in("id", faltam); V = V.concat((xs || []).map((x) => ({ ...x, outroDia: x.data !== dia }))); }
    const ligadosOutros = new Set(l.flatMap((x) => x.volpe_ids));
    VO = vo.filter((x) => !(x.conta === conta && x.data === dia) && !ligadosOutros.has(x.id) && !foraPix(x));
  }
  function estado() {
    const ligB = new Map(), ligV = new Map();
    for (const l of LIG) { for (const i of l.banco_ids) ligB.set(i, l); for (const i of l.volpe_ids) ligV.set(i, l); }
    const r = casar({ banco: B.filter((b) => !ligB.has(b.id)), volpe: V.filter((v) => !ligV.has(v.id)), idx: IDX, volpeOutros: VO, contaNome: nomeConta });
    const sugB = new Map(), sugV = new Map();
    r.sug.forEach((s, i) => { s.i = i; s.b.forEach((x) => sugB.set(x, s)); s.v.forEach((x) => sugV.set(x, s)); });
    return { ligB, ligV, sug: r.sug, sugB, sugV, avisos: r.avisos };
  }
  function telaDia() {
    if (!conta) { $("cCorpo").innerHTML = '<div class="card mute">Nenhuma conta liberada para você na conciliação.</div>'; return; }
    const E = estado(), ED = edita();
    const docs = [...new Set(V.map((v) => v.documento || "–"))].sort();
    if (docSel === null) { try { docSel = new Set(JSON.parse(localStorage.getItem("conc_docs_fora") || "[]")); } catch { docSel = new Set(); } }   // tipos desmarcados
    const Vf = V.filter((v) => !docSel.has(v.documento || "–") || E.ligV.has(v.id));
    // nomes para a busca: óticas do pagador (mapeamento) e pagadores da ótica
    const cliNome = new Map(); for (const p of PAG) if (p.cliente_nome) cliNome.set(p.cliente, p.cliente_nome); for (const v of V.concat(VO)) if (v.cliente_nome) cliNome.set(v.cliente, v.cliente_nome);
    const pagDe = new Map(); for (const p of PAG) pagDe.set(p.cliente, (pagDe.get(p.cliente) || "") + " " + p.nome_norm);
    const otDe = (b) => [...candidatos(b, IDX, []).keys()].map((c) => cliNome.get(c) || "").join(" ");
    const bt = B.reduce((s, b) => s + +b.valor, 0), vt = Vf.reduce((s, v) => s + +v.valor, 0);
    const soloB = B.filter((b) => !E.ligB.has(b.id)), soloV = Vf.filter((v) => !E.ligV.has(v.id));
    const ncS = soloB.reduce((s, b) => s + +b.valor, 0), ncB = soloV.reduce((s, v) => s + +v.valor, 0);
    const k = (t, v, s, cls = "") => `<div class="card kpi ${cls}"><div class="mute">${t}</div><div class="num">${v}</div><div class="mute">${s}</div></div>`;
    $("cKpis").className = "kpis ckp5";
    $("cKpis").innerHTML = k("Saldo banco (Pix)", brl(bt), `${B.length} recebimento(s)`, "kb") + k("Saldo sistema", brl(vt), `${Vf.length} entrada(s) sem cartões e boletos`, "ks")
      + k("Diferença", brl(bt - vt), `${brl(ncS)} não contém sistema − ${brl(ncB)} não contém banco`, Math.abs(bt - vt) < 0.005 ? "kok" : "kd")
      + k("Não contém banco", brl(ncB), `${soloV.length} entrada(s) do Volpe sem Pix ligado`, "knb") + k("Não contém sistema", brl(ncS), `${soloB.length} Pix sem lançamento ligado`, "kns");
    enfeitarDif();
    const nSug = E.sug.filter((s) => s.forca === "mapa").length, nVal = E.sug.filter((s) => s.forca === "valor").length;
    const q = norm(busca);
    const okSit = (lig, sug) => !fSit || (fSit === "falta" ? !lig : fSit === "nb" ? !lig && !sug : fSit === "sug" ? !lig && sug : lig);
    const okB = (b) => !q || norm(b.nome).includes(q) || (dig(q) && dig(b.doc).includes(dig(q))) || fmt(b.valor).includes(busca.trim()) || norm(otDe(b)).includes(q)
      || (E.ligB.get(b.id)?.volpe_ids || []).some((i) => norm(V.find((v) => v.id === i)?.cliente_nome).includes(q));
    const okV = (v) => !q || norm(v.cliente_nome).includes(q) || norm(v.razao).includes(q) || String(v.cliente) === busca.trim() || norm(v.referencia).includes(q) || fmt(v.valor).includes(busca.trim())
      || (pagDe.get(v.cliente) || "").includes(q) || (E.ligV.get(v.id)?.banco_ids || []).some((i) => norm(B.find((b) => b.id === i)?.nome).includes(q));
    const situ = (lig, sug) => lig ? `<button type="button" class="tag ok" data-desf="${lig.id}" title="Conciliado: ${lig.tipo === "auto" ? "ligado automaticamente" : "ligado à mão"}${lig.obs ? " · " + esc(lig.obs) : ""}${ED ? " · clique para desfazer" : ""}" ${ED ? "" : "disabled"}>OK</button>`
      : sug ? `<span class="tag ${sug.forca === "mapa" ? "csug" : "warn"}" title="${esc(sug.motivo)}">${/^Pix copia e cola/.test(sug.motivo) ? "Bate · QR Code" : sug.forca === "mapa" ? "Bate · pagador" : "Bate · valor"}</span>` : '<span class="tag hot">Não bateu</span>';
    const grupo = (lig, sug) => (lig ? "l" + lig.id : sug ? "s" + sug.i : "");
    const ordem = (lig, sug) => (lig ? 2 : sug ? 1 : 0); // pendentes no alto
    const linB = B.filter((b) => okB(b) && okSit(E.ligB.get(b.id), E.sugB.get(b.id))).sort((a, b) => ordem(E.ligB.get(a.id), E.sugB.get(a.id)) - ordem(E.ligB.get(b.id), E.sugB.get(b.id)) || (a.hora || "").localeCompare(b.hora || "")).map((b) => {
      const lig = E.ligB.get(b.id), sug = E.sugB.get(b.id), av = !lig && !sug ? E.avisos.get(b.id) : null, ot = otDe(b);
      return `<tr data-g="${grupo(lig, sug)}" class="${lig ? "clig" : ""}"><td>${ED && !lig ? `<input type="checkbox" data-sb="${b.id}" ${selB.has(b.id) ? "checked" : ""} aria-label="Selecionar">` : ""}</td>
        <td class="cnome"><div>${esc(b.nome)}</div><div class="mute">${esc(b.tipo || "")} ${esc(b.hora || "")}${b.doc ? " · " + esc(fmtDoc(b.doc)) : ""}${ot.trim() ? " · ótica: " + esc(ot.trim().slice(0, 80)) : ""}</div>${av ? `<div class="cav">${esc(av)}</div>` : ""}</td>
        <td>${fmt(b.valor)}</td><td>${situ(lig, sug)}</td></tr>`;
    }).join("");
    const linV = Vf.filter((v) => okV(v) && okSit(E.ligV.get(v.id), E.sugV.get(v.id))).sort((a, b) => ordem(E.ligV.get(a.id), E.sugV.get(a.id)) - ordem(E.ligV.get(b.id), E.sugV.get(b.id)) || (a.cliente_nome || "").localeCompare(b.cliente_nome || "")).map((v) => {
      const lig = E.ligV.get(v.id), sug = E.sugV.get(v.id);
      return `<tr data-g="${grupo(lig, sug)}" class="${lig ? "clig" : ""}"><td>${ED && !lig ? `<input type="checkbox" data-sv="${v.id}" ${selV.has(v.id) ? "checked" : ""} aria-label="Selecionar">` : ""}</td>
        <td class="cnome"><div>${esc(v.cliente_nome || v.razao || "–")} <span class="mute">${v.cliente ?? ""}</span></div><div class="mute">${esc(v.documento || "")} ${esc(v.referencia || "")}</div>${v.outroDia ? `<div class="cav">Lançado no Volpe em ${dmy(v.data)}${v.data > dia ? " para um Pix deste dia" : ""}</div>` : ""}</td>
        <td>${fmt(v.valor)}</td><td>${situ(lig, sug)}</td></tr>`;
    }).join("");
    const cntSit = (f) => B.filter((b) => (f === "falta" ? !E.ligB.has(b.id) : f === "nb" ? !E.ligB.has(b.id) && !E.sugB.has(b.id) : f === "sug" ? !E.ligB.has(b.id) && E.sugB.has(b.id) : E.ligB.has(b.id))).length;
    $("cCorpo").innerHTML = `${linhaConf()}
<div class="card">
  <div class="bar" style="margin-top:0">
    ${ED ? '<button type="button" class="pri" id="cImp">Importar Pix do Itaú (Excel)</button><button type="button" id="cCola">Colar Pix</button>' : ""}
    ${ED ? `<button type="button" class="pri" id="cConc" ${nSug || nVal ? "" : "disabled"} title="${nSug} pelo pagador mapeado + ${nVal} pelo mesmo valor. Depois sobram só os que não bateram.">Conciliar tudo que bate (${nSug + nVal})</button><button type="button" id="cConcMes" title="Faz o mesmo em todos os dias do mês com Pix importado nesta conta">Conciliar o mês (${MESES[+dia.slice(5, 7) - 1]})</button>` : ""}
    ${podeExportar() ? '<button type="button" id="cExp" data-exp>Exportar</button>' : ""}
  </div>
  <div class="bar">
    <input type="search" id="cBusca" placeholder="Buscar cliente, ótica, pagador, CPF/CNPJ ou valor" value="${esc(busca)}" style="flex:1;min-width:240px">
    <label class="mute">Situação <select id="cSit"><option value="">Todas</option><option value="falta" ${fSit === "falta" ? "selected" : ""}>Não conciliados (${cntSit("falta")})</option><option value="sug" ${fSit === "sug" ? "selected" : ""}>Batem, a conciliar (${cntSit("sug")})</option><option value="nb" ${fSit === "nb" ? "selected" : ""}>Não bateram (${cntSit("nb")})</option><option value="ok" ${fSit === "ok" ? "selected" : ""}>Conciliados (${cntSit("ok")})</option></select></label>
  </div>
  ${docs.length > 1 ? `<div class="chips" id="cDocs" title="Tipos de documento do Volpe no lado Sistema (cartões e boletos ficam fora)">${docs.map((d) => `<button type="button" data-doc="${esc(d)}" aria-pressed="${!docSel.has(d)}">${esc(d)} <span class="cnt">${V.filter((v) => (v.documento || "–") === d).length}</span></button>`).join("")}</div>` : ""}
  <div class="msg" id="cMsg">${!B.length ? "Nenhum Pix do banco para este dia. Baixe no Itaú o Excel do “extrato a receber” e clique em Importar (ou cole)." : ""}${!V.length ? " Nenhuma entrada no Volpe nesta conta e dia (ou a sincronização ainda não trouxe — use ↻ Atualizar agora)." : ""}</div>
  <div class="csel" id="cSel" hidden></div>
  ${(() => {   // totais por situação, de cada lado
    const sB = (f) => B.filter(f), sV = (f) => Vf.filter(f), tot = (xs) => brl(xs.reduce((a, x) => a + +x.valor, 0));
    const lin = (t, bs, vs, cls) => `<tr class="${cls}"><td>${t}</td><td>${bs.length}</td><td>${tot(bs)}</td><td>${vs.length}</td><td>${tot(vs)}</td><td>${brl(bs.reduce((a, x) => a + +x.valor, 0) - vs.reduce((a, x) => a + +x.valor, 0))}</td></tr>`;
    const lb = (b) => E.ligB.has(b.id), lv = (v) => E.ligV.has(v.id), gb = (b) => !lb(b) && E.sugB.has(b.id), gv = (v) => !lv(v) && E.sugV.has(v.id);
    return `<table class="ctot"><thead><tr><th>Situação</th><th>Banco</th><th>Valor banco</th><th>Sistema</th><th>Valor sistema</th><th>Banco − sistema</th></tr></thead><tbody>
      ${lin("Conciliados", sB(lb), sV(lv), "ctok")}${lin("Batem, a conciliar", sB(gb), sV(gv), "ctsug")}${lin("Não bateram", sB((b) => !lb(b) && !gb(b)), sV((v) => !lv(v) && !gv(v)), "cthot")}${lin("Total do dia", B, Vf, "cttot")}</tbody></table>`;
  })()}
  <div class="csplit">
    <div><h3 class="cbco">BANCO · ${B.length}</h3><div class="scroll"><table id="cTabB"><thead><tr><th></th><th>Pagador</th><th>Valor</th><th>Situação</th></tr></thead><tbody>${linB || '<tr><td colspan="4" class="mute">—</td></tr>'}</tbody></table></div></div>
    <div><h3 class="csis">SISTEMA · ${Vf.length}</h3><div class="scroll"><table id="cTabV"><thead><tr><th></th><th>Cliente (Volpe)</th><th>Valor</th><th>Situação</th></tr></thead><tbody>${linV || '<tr><td colspan="4" class="mute">—</td></tr>'}</tbody></table></div></div>
  </div>
</div>`;
    ligarDia(E);
  }
  function somaSel() {
    const bs = B.filter((b) => selB.has(b.id)), vs = V.filter((v) => selV.has(v.id));
    const tb = bs.reduce((s, b) => s + +b.valor, 0), tv = vs.reduce((s, v) => s + +v.valor, 0), d = Math.round((tb - tv) * 100) / 100;
    const el = $("cSel"); el.hidden = !bs.length && !vs.length;
    el.innerHTML = `<span>Banco (${bs.length}): <b>${brl(tb)}</b></span><span>Sistema (${vs.length}): <b>${brl(tv)}</b></span>
      <span>Diferença: <b style="color:var(${Math.abs(d) < 0.005 ? "--ok" : "--hot"})">${brl(d)}</b> ${sinal(d) ? `<span class="tag ${d > 0 ? "ok" : "hot"}">${sinal(d)}</span>` : '<span class="tag ok">Bate</span>'}</span>
      ${edita() ? '<button type="button" class="pri" id="cLigar">Ligar selecionados</button>' : ""}<button type="button" id="cLimpa">Limpar seleção</button>`;
    if ($("cLimpa")) $("cLimpa").onclick = () => { selB.clear(); selV.clear(); telaDia(); };
    if ($("cLigar")) $("cLigar").onclick = ligarSel;
  }
  const msgDia = (t, err) => { const m = $("cMsg"); if (!m) return alert(t); m.className = "msg" + (err ? " err" : ""); m.textContent = t; };
  async function ligarSel() {
    const sb_ = B.filter((b) => selB.has(b.id)).reduce((s, b) => s + cent(b.valor), 0), sv = V.filter((v) => selV.has(v.id)).reduce((s, v) => s + cent(v.valor), 0);
    let obs = null;
    if (sb_ !== sv || !selB.size || !selV.size) { obs = prompt(`Os valores não batem (banco ${brl(sb_ / 100)} × sistema ${brl(sv / 100)}). Escreva o motivo para ligar assim mesmo:`); if (!obs) return; }
    await salvarLigacoes([{ b: [...selB], v: [...selV], tipo: "manual", obs }]);
  }
  function ligarDia(E) {
    if ($("cImp")) $("cImp").onclick = () => $("cArq").click();
    if ($("cCola")) $("cCola").onclick = colarPix;
    if ($("cConfAbr")) $("cConfAbr").onclick = () => abrirConferencia(conta, dia);
    $("cBusca").oninput = (e) => { busca = e.target.value; const p = e.target.selectionStart; telaDia(); const i = $("cBusca"); i.focus(); i.setSelectionRange(p, p); };
    $("cSit").onchange = (e) => { fSit = e.target.value; telaDia(); };
    if ($("cDocs")) $("cDocs").onclick = (e) => { const b = e.target.closest("button[data-doc]"); if (!b) return; const d = b.dataset.doc; docSel.has(d) ? docSel.delete(d) : docSel.add(d); try { localStorage.setItem("conc_docs_fora", JSON.stringify([...docSel])); } catch {} telaDia(); };
    for (const t of [$("cTabB"), $("cTabV")]) {
      t.onchange = (e) => { const c = e.target; if (c.dataset.sb) c.checked ? selB.add(+c.dataset.sb) : selB.delete(+c.dataset.sb); if (c.dataset.sv) c.checked ? selV.add(+c.dataset.sv) : selV.delete(+c.dataset.sv); somaSel(); };
      t.onmouseover = (e) => { const g = e.target.closest("tr")?.dataset.g; for (const r of document.querySelectorAll("tr.chov")) r.classList.remove("chov"); if (g) for (const r of document.querySelectorAll(`tr[data-g="${g}"]`)) r.classList.add("chov"); };
      t.onclick = async (e) => {
        const d = e.target.closest("button[data-desf]"); if (!d) return;
        if (!confirm("Desfazer esta ligação?")) return;
        const { error } = await sb.rpc("conc_desvincular", { p_id: +d.dataset.desf }); if (error) return alert(error.message);
        await carregarDia(); telaDia();
      };
    }
    somaSel();
    const grupos = (E2) => E2.sug.map((s) => ({ b: s.b, v: s.v, tipo: "auto", obs: s.motivo, aprende: s.forca === "mapa" }));
    if ($("cConc")) $("cConc").onclick = async () => {
      if (!E.sug.length) return msgDia("Nada a conciliar automaticamente neste dia.", true);
      fSit = "nb"; await salvarLigacoes(grupos(E));
    };
    if ($("cConcMes")) $("cConcMes").onclick = async () => {
      const m = dia.slice(0, 7), fimM = ymd(new Date(+m.slice(0, 4), +m.slice(5, 7), 0)), ate = fimM < hoje ? fimM : hoje;
      const ds = [...new Set((await pagina("conc_banco", "data", "data", (q) => q.eq("conta", conta).gte("data", m + "-01").lte("data", ate))).map((x) => x.data))].sort();
      if (!ds.length) return msgDia("Não há Pix importado neste mês para esta conta.", true);
      if (!confirm(`Conciliar tudo que bate em ${ds.length} dia(s) de ${MESES[+m.slice(5, 7) - 1]} na ${nomeConta(conta)}? Depois sobram só os que não bateram, para conferir.`)) return;
      const volta = dia; let tot = 0, dias = 0;
      try {
        for (const d of ds) {
          dia = d; msgDia(`Conciliando ${dmy(d)}… (${dias + 1} de ${ds.length})`);
          await carregarDia(); const g = grupos(estado());
          if (g.length) { const n = await salvarLigacoes(g, true); if (n == null) break; tot += n; }
          dias++;
        }
      } finally { dia = volta; }
      fSit = "nb"; await carregarDia(); telaDia();
      msgDia(`${tot} ligação(ões) salva(s) em ${dias} dia(s), até ${dmy(ds[ds.length - 1])}. Agora a lista mostra só o que não bateu (Situação: Não bateram). Nos próximos dias, importe e clique de novo: o que já foi conciliado fica como está.`);
    };
    if ($("cExp")) $("cExp").onclick = () => {
      const E2 = estado(), st = (l, s) => (l ? "Conciliado" : s ? (s.forca === "mapa" ? "Bate pelo pagador" : "Bate pelo valor") : "Não bateu");
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(B.map((b) => ({ Data: dmy(b.data), Hora: b.hora, Tipo: b.tipo, Pagador: b.nome, "CPF/CNPJ": b.doc, Valor: +b.valor, Situação: st(E2.ligB.get(b.id), E2.sugB.get(b.id)), Aviso: E2.avisos.get(b.id) || "", Identificador: b.e2e }))), "Banco");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(V.map((v) => ({ Data: dmy(v.data), Cliente: v.cliente, Ótica: v.cliente_nome, Razão: v.razao, Documento: v.documento, Nº: v.nrodoc, Referência: v.referencia, Valor: +v.valor, Situação: st(E2.ligV.get(v.id), E2.sugV.get(v.id)) }))), "Sistema");
      XLSX.writeFile(wb, `Conciliacao ${conta} ${dia}.xlsx`);
    };
  }
  // salva as ligações; quando 1 Pix fica ligado a lançamentos de um só cliente, aprende o pagador (se ainda não estiver mapeado)
  async function salvarLigacoes(grupos, silencioso = false) {
    if (!grupos.length) return 0;
    const { data, error } = await sb.rpc("conc_vincular", { p_conta: conta, p_data: dia, p_grupos: grupos.map(({ aprende, ...g }) => g) });
    if (error) { msgDia(error.message, true); return null; }
    const novos = [];
    for (const g of grupos) {
      if (g.b.length !== 1 || g.aprende === false) continue;   // ligação só pelo valor não ensina pagador
      const b = B.find((x) => x.id === g.b[0]), vs = V.filter((v) => g.v.includes(v.id)), cli = [...new Set(vs.map((v) => v.cliente))];
      if (!b || cli.length !== 1 || cli[0] == null) continue;
      const nn = norm(b.nome);
      if (PAG.some((p) => p.cliente === cli[0] && (p.nome_norm === nn || (b.doc && p.doc === b.doc)))) continue;
      if (novos.some((n) => norm(n.nome) === nn && n.cliente === cli[0])) continue;
      novos.push({ nome: b.nome, doc: b.doc, cliente: cli[0], cliente_nome: vs[0].cliente_nome || vs[0].razao, empresa: null, origem: "sugestao", criado_por: ctx.user.id });
    }
    let aprendeu = 0;
    if (novos.length) { const r = await sb.from("conc_pagadores").insert(novos); if (!r.error) { aprendeu = novos.length; await carregarPagadores(); } }
    if (silencioso) return data;
    selB.clear(); selV.clear(); await carregarDia(); telaDia();
    msgDia(`${data} ligação(ões) salva(s).${aprendeu ? ` ${aprendeu} pagador(es) novo(s) no mapeamento.` : ""} A lista mostra agora só o que não bateu.`);
    return data;
  }
  // Pix colado à mão (Nome [TAB] Valor), para bancos sem o arquivo detalhado
  function colarPix() {
    const c = $("cModC");
    c.innerHTML = `<h2 id="cModT">Colar Pix · ${esc(nomeConta(conta))} · ${dmy(dia)}</h2><p class="mute">Uma linha por recebimento: <b>Nome do pagador</b> [TAB] <b>Valor</b> (copie as duas colunas do site do banco ou de uma planilha).</p>
      <textarea id="pxT" rows="10" style="width:100%" placeholder="FRANCISCA A M 82453292315&#9;80,00"></textarea><div class="msg" id="pxM"></div>
      <div class="bar" style="justify-content:flex-end"><button type="button" id="pxX">Cancelar</button><button type="button" class="pri" id="pxOk">Importar</button></div>`;
    $("cMod").hidden = false; $("pxX").onclick = () => ($("cMod").hidden = true);
    $("pxOk").onclick = async () => {
      const cont = new Map(), lin = [];
      for (const r of colado($("pxT").value)) {
        const nome = (r[0] || "").trim(), v = numIn(r[r.length - 1]); if (!nome || v == null || r.length < 2) continue;
        const k = `COLA|${conta}|${dia}|${norm(nome)}|${cent(v)}`, n = (cont.get(k) || 0) + 1; cont.set(k, n);
        lin.push({ data: dia, tipo: "Colado", e2e: `${k}|${n}`, valor: v, recebido: v, tarifa: 0, devolvido: 0, nome });
      }
      if (!lin.length) { $("pxM").className = "msg err"; $("pxM").textContent = "Nenhuma linha com nome e valor."; return; }
      const { data, error } = await sb.rpc("conc_importar", { p_conta: conta, p_arquivo: "colado", p_ini: dia, p_fim: dia, p_linhas: lin });
      if (error) { $("pxM").className = "msg err"; $("pxM").textContent = error.message; return; }
      $("cMod").hidden = true; await carregarDia(); telaDia(); msgDia(`${data.novas} Pix colado(s) de ${data.linhas}.`);
    };
  }

  /* ---------- importar o Excel de Pix do Itaú ---------- */
  $("cArq").onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    try {
      msgDia("Lendo o arquivo…");
      const wb = XLSX.read(await f.arrayBuffer(), { cellDates: false });
      const x = lerExtratoItau(linhasPlanilha(XLSX, wb.Sheets[wb.SheetNames[0]]));
      if (!x.linhas.length) return msgDia("O arquivo não tem recebimentos.", true);
      const c = await contaDoArquivo(x); if (!c) return msgDia("Importação cancelada.");
      const { data, error } = await sb.rpc("conc_importar", { p_conta: c.codigo, p_arquivo: f.name, p_ini: x.ini, p_fim: x.fim, p_linhas: x.linhas });
      if (error) throw error;
      conta = c.codigo; if (x.ini === x.fim) dia = x.ini; else if (dia < x.ini || dia > x.fim) dia = x.fim;
      await carregarPagadores(); aba = "dia"; await mudar();
      msgDia(`${nomeConta(c.codigo)}: ${data.linhas} recebimento(s) no arquivo (${dmy(x.ini)}${x.fim !== x.ini ? " a " + dmy(x.fim) : ""}), ${data.novas} novo(s)${data.novas < data.linhas ? `, ${data.linhas - data.novas} já estavam importados` : ""}.`);
    } catch (err) { msgDia(err.message || String(err), true); }
  };
  // conta do arquivo pela agência/conta; se não reconhecer, pergunta (admin pode guardar para as próximas)
  async function contaDoArquivo(x) {
    const ig = (a, b) => a && b && (a.replace(/^0+/, "") === b.replace(/^0+/, "") || a.endsWith(b) || b.endsWith(a));
    let c = x.conta ? CONTAS.find((k) => k.conta && ig(k.conta, x.conta) && (!k.agencia || !x.agencia || ig(k.agencia, x.agencia))) : null;
    if (!c) c = await escolherConta(x);
    if (c && !edita(c.codigo)) { alert("Você não lança na conciliação dessa conta."); return null; }
    return c;
  }
  function escolherConta(x) {
    return new Promise((ok) => {
      const c = $("cModC");
      c.innerHTML = `<h2 id="cModT">De qual conta é este arquivo?</h2><p class="mute">${x.conta ? `Agência ${esc(x.agencia || "?")} · conta ${esc(x.conta)} ainda não está ligada a uma conta do Volpe.` : "O arquivo não diz a agência e a conta."}</p>
        <label>Conta no Volpe<select id="ecC">${CONTAS.filter((k) => edita(k.codigo)).map((k) => `<option value="${k.codigo}" ${k.codigo === conta ? "selected" : ""}>${esc(nomeConta(k.codigo))} · ${k.codigo}${k.conta ? " (já ligada a " + k.agencia + "/" + k.conta + ")" : ""}</option>`).join("")}</select></label>
        ${ctx.perfil.admin && x.conta ? '<label><input type="checkbox" id="ecG" checked> Lembrar esta agência/conta para as próximas importações</label>' : ""}
        <div class="bar" style="justify-content:flex-end"><button type="button" id="ecX">Cancelar</button><button type="button" class="pri" id="ecOk">Importar nesta conta</button></div>`;
      $("cMod").hidden = false;
      const fim = (v) => { $("cMod").hidden = true; ok(v); };
      $("ecX").onclick = () => fim(null);
      $("ecOk").onclick = async () => {
        const k = ct($("ecC").value);
        if ($("ecG")?.checked) { const { error } = await sb.rpc("conc_conta_banco", { p_codigo: k.codigo, p_agencia: x.agencia || "", p_conta: x.conta }); if (!error) { k.agencia = x.agencia; k.conta = x.conta; } }
        fim(k);
      };
    });
  }

  /* ---------- Extratos (extrato completo de qualquer banco) ---------- */
  let pendTodos = false;   // Extratos: pendentes do Volpe só do dia ou todos até o dia (como o Volpe mostra)
  async function telaExt() {
    const ontem = addDia(dia, -1);
    const [ex, vc, vp, s, s0, sb_, f] = await Promise.all([
      pagina("conc_extrato", "*", "id", (q) => q.eq("conta", conta).eq("data", dia)),
      pagina("conc_volpe", "*", "id", (q) => q.eq("conta", conta).eq("dconc", dia)),                                         // conciliados no Volpe neste dia
      pagina("conc_volpe", "*", "id", (q) => (pendTodos ? q.lte("data", dia) : q.eq("data", dia)).eq("conta", conta).is("dconc", null)),   // a conciliar ("amarelo")
      sb.from("conc_volpe_saldo").select("saldo").eq("conta", conta).eq("data", dia).maybeSingle(),
      sb.from("conc_volpe_saldo").select("saldo").eq("conta", conta).eq("data", ontem).maybeSingle(),
      sb.from("conc_banco_saldo").select("saldo").eq("conta", conta).eq("data", dia).maybeSingle(),
      sb.from("conc_dias").select("*").eq("conta", conta).eq("data", dia).maybeSingle(),
    ]);
    CONF = f.data;
    const vo = vc.concat(vp), par = casarValores(ex, vo), ED = edita();
    const sbanco = sb_.data ? +sb_.data.saldo : null, ssis = s.data ? +s.data.saldo : null, sini = s0.data ? +s0.data.saldo : null;
    const sv = (v) => (v.movto === "D" ? -v.valor : +v.valor), soma = (xs, m) => xs.filter((v) => v.movto === m).reduce((a, v) => a + +v.valor, 0);
    const soE = ex.filter((e) => !par.has("e" + e.id)), soV = vo.filter((v) => !par.has("v" + v.id));
    const k = (t, v, s2, cls = "") => `<div class="card kpi ${cls}"><div class="mute">${t}</div><div class="num">${v}</div><div class="mute">${s2}</div></div>`;
    const dif = sbanco != null && ssis != null ? sbanco - ssis : null;
    $("cKpis").className = "kpis ckp5";
    $("cKpis").innerHTML = k("Saldo do extrato", sbanco != null ? brl(sbanco) : "–", sbanco != null ? "fim do dia, do arquivo" : "importe o extrato do dia", "kb") + k("Saldo do sistema", ssis != null ? brl(ssis) : "–", "conciliado no Volpe, fim do dia", "ks")
      + k("Diferença", dif != null ? brl(dif) : "–", "extrato − sistema", dif == null ? "" : Math.abs(dif) < 0.005 ? "kok" : "kd")
      + k("Só no extrato", brl(soE.reduce((a, e) => a + +e.valor, 0)), `${soE.length} lançamento(s) sem valor igual no Volpe`, "kns") + k("Só no sistema", brl(soV.reduce((a, v) => a + sv(v), 0)), `${soV.length} lançamento(s) sem valor igual no extrato`, "knb");
    await carregarNota(); enfeitarDif();
    const tag = (ok) => (ok ? '<span class="tag ok">bate</span>' : '<span class="tag hot">falta</span>');
    // Volpe: conciliados do dia com saldo corrido (a partir do saldo conciliado de ontem); pendentes em amarelo, sem saldo
    let corr = sini ?? (ssis != null ? ssis - vc.reduce((a, v) => a + sv(v), 0) : null);
    const ordC = [...vc].sort((a, b) => a.id - b.id), ordP = [...vp].sort((a, b) => a.data.localeCompare(b.data) || a.id - b.id);
    const dd = (x) => `${x.slice(8, 10)}/${x.slice(5, 7)}/${x.slice(2, 4)}`;
    const linV = (v, pend) => {
      if (!pend && corr != null) corr += sv(v);
      return `<tr class="${pend ? "cpendv" : ""} ${par.has("v" + v.id) ? "clig" : ""}"><td>${pend ? "N-" + dd(v.data) : dd(v.dconc)}</td>
        <td class="cnome">${esc(v.referencia || "")}<div class="mute">${esc(v.cliente_nome || v.razao || "")}${v.cliente != null ? " · " + v.cliente : ""} · ${esc(v.documento || "")}</div></td>
        <td class="ccred">${v.movto === "C" ? fmt(+v.valor) : ""}</td><td class="cdeb">${v.movto === "D" ? fmt(+v.valor) : ""}</td>
        <td>${!pend && corr != null ? fmt(corr) : ""}</td><td>${tag(par.has("v" + v.id))}</td></tr>`;
    };
    const corpoV = ordC.map((v) => linV(v, false)).join("") + ordP.map((v) => linV(v, true)).join("");
    const cC = soma(vc, "C"), cD = soma(vc, "D"), pC = soma(vp, "C"), pD = soma(vp, "D");
    $("cCorpo").innerHTML = `${linhaConf()}
<div class="card">
  <div class="bar" style="margin-top:0">${ED ? '<button type="button" class="pri" id="eImp">Importar extrato (Excel, CSV ou OFX)</button><button type="button" id="eCola">Colar extrato</button>' : ""}
    <span class="mute">Qualquer banco. O arquivo pode ter vários dias: cada dia guarda os lançamentos e o saldo do fim do dia. Importar de novo não duplica.</span></div>
  <div class="msg" id="eMsg"></div>
  <div class="csplit">
    <div><h3 class="cbco">EXTRATO · ${ex.length}</h3><div class="scroll"><table><thead><tr><th>Histórico</th><th>Valor</th><th>Saldo</th><th></th></tr></thead><tbody>
      ${ex.sort((a, b) => !!par.has("e" + a.id) - !!par.has("e" + b.id) || a.id - b.id).map((e) => `<tr class="${par.has("e" + e.id) ? "clig" : ""}"><td class="cnome">${esc(e.historico)}${e.documento && !/^\d{8,}$/.test(e.documento) ? `<div class="mute">doc ${esc(e.documento)}</div>` : ""}</td><td>${fmt(e.valor)}</td><td>${e.saldo != null ? fmt(e.saldo) : ""}</td><td>${tag(par.has("e" + e.id))}</td></tr>`).join("") || '<tr><td colspan="4" class="mute">Sem extrato importado para este dia.</td></tr>'}
    </tbody></table></div></div>
    <div><h3 class="csis">SISTEMA (Volpe) · ${vc.length} conciliado(s) · ${vp.length} a conciliar</h3>
      <div class="bar" style="margin:4px 0"><label class="mute"><input type="checkbox" id="ePendT" ${pendTodos ? "checked" : ""}> Mostrar todos os pendentes até ${dmy(dia)} (não só os do dia)</label></div>
      <div class="scroll"><table><thead><tr><th>Dt. conc.</th><th>Referência · cliente</th><th>Crédito</th><th>Débito</th><th>Saldo</th><th></th></tr></thead><tbody>
      ${corpoV || '<tr><td colspan="6" class="mute">Sem lançamentos no Volpe nesta conta e dia.</td></tr>'}
    </tbody></table></div>
    <table class="cvres"><tbody>
      <tr><td>Saldo inicial conciliado</td><td>${sini != null ? brl(sini) : "–"}</td><td class="mute">A conciliar${pendTodos ? " (até o dia)" : " (do dia)"}</td><td></td></tr>
      <tr><td class="ccred">Crédito</td><td class="ccred">${brl(cC)}</td><td class="ccred">${brl(pC)}</td><td></td></tr>
      <tr><td class="cdeb">Débito</td><td class="cdeb">${brl(cD)}</td><td class="cdeb">${brl(pD)}</td><td></td></tr>
      <tr><td><b>Saldo final conciliado</b></td><td><b>${ssis != null ? brl(ssis) : "–"}</b></td><td>${ssis != null ? brl(ssis + pC - pD) : "–"}</td><td class="mute">se conciliar os pendentes</td></tr>
    </tbody></table></div>
  </div>
  <p class="mute">Como no Extrato Financeiro do Volpe: o saldo do sistema é o saldo <b>conciliado</b> (data de conciliação do Volpe). Em amarelo, os lançamentos ainda a conciliar ("N-" + data do pagamento). "bate" = há um lançamento de mesmo valor do outro lado. Os Pix somados do Itaú ("PIX QRS") são conferidos na aba Recebimentos (Pix).</p>
</div>`;
    if ($("cConfAbr")) $("cConfAbr").onclick = () => abrirConferencia(conta, dia);
    if ($("eImp")) $("eImp").onclick = () => $("cArqExt").click();
    if ($("eCola")) $("eCola").onclick = colarExtrato;
    $("ePendT").onchange = (e) => { pendTodos = e.target.checked; mudar(); };
  }
  const msgExt = (t, err) => { const m = $("eMsg"); if (!m) return alert(t); m.className = "msg" + (err ? " err" : ""); m.textContent = t; };
  async function importarExtrato(x, nomeArq) {
    if (!x.linhas.length && !x.saldos.length) return msgExt("Não achei lançamentos no extrato.", true);
    const c = await contaDoArquivo(x); if (!c) return msgExt("Importação cancelada.");
    const { data, error } = await sb.rpc("conc_importar_extrato", { p_conta: c.codigo, p_arquivo: nomeArq, p_ini: x.ini, p_fim: x.fim, p_linhas: x.linhas, p_saldos: x.saldos });
    if (error) return msgExt(/conc_importar_extrato/.test(error.message) ? "Precisa rodar o SQL 58 no Supabase." : error.message, true);
    // Pix com nome e CPF/CNPJ no extrato (ex.: Itaú Belém) também vão para os Recebimentos (Pix) – só nos dias sem o arquivo detalhado
    let px = 0; const pix = pixDoExtrato(x.linhas);
    if (pix.length) { const r = await sb.rpc("conc_importar", { p_conta: c.codigo, p_arquivo: "extrato:" + nomeArq, p_ini: x.ini, p_fim: x.fim, p_linhas: pix }); if (!r.error) px = r.data.novas; }
    conta = c.codigo; if (dia < x.ini || dia > x.fim) dia = x.fim; await mudar();
    msgExt(`${nomeConta(c.codigo)}: ${data.linhas} lançamento(s) de ${dmy(x.ini)}${x.fim !== x.ini ? " a " + dmy(x.fim) : ""}, ${data.novas} novo(s); saldo do fim do dia em ${data.saldos} dia(s).${!x.saldos.length ? " O arquivo não trouxe saldo: digite na conferência." : ""}${px ? ` ${px} Pix com nome foram para Recebimentos (Pix).` : ""}`);
  }
  $("cArqExt").onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    try {
      msgExt("Lendo o arquivo…");
      let x;
      if (/\.(ofx|txt)$/i.test(f.name)) { const t = textoArquivo(await f.arrayBuffer()); x = /<OFX>|<STMTTRN>/i.test(t) ? lerOFX(t) : lerExtrato(colado(t)); }
      else if (/\.csv$/i.test(f.name)) x = lerExtrato(csvLinhas(textoArquivo(await f.arrayBuffer())));
      else { const wb = XLSX.read(await f.arrayBuffer(), { cellDates: false }); x = lerExtrato(linhasPlanilha(XLSX, wb.Sheets[wb.SheetNames[0]])); }
      await importarExtrato(x, f.name);
    } catch (err) { msgExt(err.message || String(err), true); }
  };
  function colarExtrato() {
    const c = $("cModC");
    c.innerHTML = `<h2 id="cModT">Colar extrato · ${esc(nomeConta(conta))}</h2><p class="mute">Copie do site do banco (ou da planilha) as colunas <b>Data · Histórico · Valor · Saldo</b> (com ou sem a linha de títulos) e cole aqui. Linhas "SALDO…" viram o saldo do dia.</p>
      <textarea id="exT" rows="12" style="width:100%"></textarea><div class="msg" id="exM"></div>
      <div class="bar" style="justify-content:flex-end"><button type="button" id="exX">Cancelar</button><button type="button" class="pri" id="exOk">Importar</button></div>`;
    $("cMod").hidden = false; $("exX").onclick = () => ($("cMod").hidden = true);
    $("exOk").onclick = async () => {
      try { const x = lerExtrato(colado($("exT").value)); $("cMod").hidden = true; await importarExtrato({ ...x, agencia: null, conta: null }, "colado"); }
      catch (err) { $("exM").className = "msg err"; $("exM").textContent = err.message; }
    };
  }

  /* ---------- Cartões (Rede) ---------- */
  let CAR = [], CARV = new Map(), CARSUG = new Map();
  async function telaCar() {
    CAR = await pagina("conc_cartao", "*", "id", (q) => q.eq("conta", conta).eq("data", dia));
    const auts = [...new Set(CAR.map((r) => r.autorizacao).filter(Boolean))], vendas = [...new Set(CAR.map((r) => r.venda).filter(Boolean))], lig = CAR.map((r) => r.volpe_id).filter(Boolean);
    const vs = [];
    for (let i = 0; i < auts.length; i += 150) vs.push(...await pagina("conc_volpe", "*", "id", (q) => q.in("autorizacao", auts.slice(i, i + 150))));
    if (vendas.length) vs.push(...await pagina("conc_volpe", "*", "id", (q) => q.eq("conta", conta).is("dconc", null).not("pdv_id", "is", null).in("pdv_data", vendas)));
    for (let i = 0; i < lig.length; i += 150) vs.push(...await pagina("conc_volpe", "*", "id", (q) => q.in("id", lig.slice(i, i + 150))));
    CARV = new Map(vs.map((v) => [+v.id, v]));
    // os já ligados a outros pagamentos da Rede (de outros dias) não podem ser sugeridos de novo
    const outros = new Set();
    const ids = [...CARV.keys()];
    for (let i = 0; i < ids.length; i += 150) { const { data } = await sb.from("conc_cartao").select("id,volpe_id").in("volpe_id", ids.slice(i, i + 150)); for (const x of data || []) if (!CAR.some((r) => r.id === x.id)) outros.add(+x.volpe_id); }
    CARSUG = casarCartoes(CAR, [...CARV.values()].filter((v) => !outros.has(+v.id) && v.conta === conta));
    const { data: ex } = await sb.from("conc_extrato").select("historico,valor").eq("conta", conta).eq("data", dia);
    const entrou = (ex || []).filter((e) => /TRANSFERENCIA AUTOM|RECEBIMENTO REDE|REDECARD/i.test(e.historico) && +e.valor > 0);
    const ED = edita();
    const liq = CAR.reduce((a, r) => a + +r.liquido, 0), ligs = CAR.filter((r) => r.volpe_id), semPar = CAR.filter((r) => !r.volpe_id && !CARSUG.has(r.id));
    const vLig = ligs.reduce((a, r) => a + +(CARV.get(+r.volpe_id)?.valor || 0), 0), difLig = ligs.reduce((a, r) => a + (+r.liquido - +(CARV.get(+r.volpe_id)?.valor || 0)), 0);
    const k = (t, v, s2, cls = "") => `<div class="card kpi ${cls}"><div class="mute">${t}</div><div class="num">${v}</div><div class="mute">${s2}</div></div>`;
    $("cKpis").className = "kpis ckp5";
    $("cKpis").innerHTML = k("Rede pagou (líquido)", brl(liq), `${CAR.length} parcela(s) em ${dmy(dia)}`, "kb")
      + k("Ligadas ao Volpe", `${ligs.length} de ${CAR.length}`, `Volpe ${brl(vLig)}`, "ks")
      + k("Diferença (taxas)", brl(difLig), "Rede − Volpe das ligadas: ajustar no Volpe", Math.abs(difLig) < 0.005 ? "kok" : "kd")
      + k("Sem lançamento no Volpe", String(semPar.length), semPar.length ? brl(semPar.reduce((a, r) => a + +r.liquido, 0)) : "tudo encontrado", semPar.length ? "kns" : "kok")
      + k("Entrou no extrato", entrou.length ? brl(entrou.reduce((a, e) => a + +e.valor, 0)) : "–", entrou.length ? "transferência automática / Rede no dia" : "importe o extrato do banco", "knb");
    const st = (v) => !v ? "" : v.dconc ? `<span class="tag ok">conciliado ${dmy(v.dconc)}</span>` : '<span class="tag warn">a conciliar</span>';
    const linV = (v) => `<b>${fmt(+v.valor)}</b> <span class="mute">· PK ${v.id}${v.nropag ? " · Nr. Pagto " + esc(v.nropag) : ""}</span><div class="mute">${esc(v.cliente_nome || v.razao || "")} · ${esc(v.documento || "")} · venda ${v.pdv_data ? dmy(v.pdv_data) : "?"}</div>`;
    const ordem = [...CAR].sort((a, b) => !!a.volpe_id - !!b.volpe_id || (a.autorizacao || "").localeCompare(b.autorizacao || "") || a.parcela - b.parcela);
    const lin = ordem.map((r) => {
      const v = r.volpe_id ? CARV.get(+r.volpe_id) : null, sg = !v ? CARSUG.get(r.id) : null, alvo = v || sg?.volpe, dif = alvo ? +r.liquido - +alvo.valor : null;
      return `<tr class="${v ? "clig" : ""}"><td>${r.venda ? dmy(r.venda) : ""}</td><td>${esc(r.autorizacao || "–")}<div class="mute nowrap">NSU ${esc(r.nsu || "–")}</div></td>
        <td>${esc(r.bandeira || "")}<div class="mute">${esc(r.modalidade || "")}</div></td><td>${r.parcela}/${r.parcelas}</td><td>${r.bruto != null ? fmt(+r.bruto) : ""}</td>
        <td>${r.taxa != null ? (r.taxa * 100).toFixed(2).replace(".", ",") + "%" : ""}<div class="mute">${r.mdr != null ? fmt(+r.mdr) : ""}</div></td><td><b>${fmt(+r.liquido)}</b></td>
        <td class="cnome">${alvo ? linV(alvo) + (sg ? `<div class="cav">Sugerido${sg.porData ? " pela data da venda e valor (autorização não está no PDV)" : sg.exato ? "" : " pela autorização (parcela de valor mais próximo)"}</div>` : "") : '<span class="tag hot">não achei no Volpe</span>'}</td>
        <td>${dif != null ? `<b style="color:var(${Math.abs(dif) < 0.005 ? "--ok" : "--warn"})">${brl(dif)}</b>` : ""}<div>${st(alvo)}</div></td>
        <td>${ED ? (v ? `<button type="button" data-des="${r.id}">Desligar</button>` : `${sg ? `<button type="button" class="pri" data-lig="${r.id}">Ligar</button> ` : ""}<button type="button" data-esc="${r.id}">Escolher…</button>`) : ""}</td></tr>`;
    }).join("");
    $("cCorpo").innerHTML = `<div class="card">
  <div class="bar" style="margin-top:0">${ED ? `<button type="button" class="pri" id="kImp">Importar extrato da Rede (Excel)</button>${CARSUG.size ? `<button type="button" id="kSug">Ligar sugeridos (${CARSUG.size})</button>` : ""}` : ""}
    <span class="mute">Arquivo da Rede com a aba "pagamentos" (pode ter vários dias). Cada parcela paga pela Rede é procurada no Volpe pela autorização da maquininha.</span></div>
  <div class="msg" id="kMsg"></div>
  <div class="scroll"><table><thead><tr><th>Venda</th><th>Autorização</th><th>Bandeira</th><th>Parc.</th><th>Bruto</th><th>Taxa</th><th>Líquido Rede</th><th>Lançamento no Volpe</th><th>Diferença</th><th></th></tr></thead>
  <tbody>${lin || '<tr><td colspan="10" class="mute">Nenhum pagamento da Rede importado para esta conta neste dia.</td></tr>'}</tbody></table></div>
  <p class="mute">Diferença = líquido pago pela Rede − valor lançado no Volpe (o Volpe lança a parcela com a taxa estimada). Conciliar no Volpe: procure pelo PK ou Nr. Pagto, ajuste a diferença (taxa) e concilie com a data do recebimento. "Ligar" aqui só registra o par no sistema.</p>
</div>`;
    if ($("kImp")) $("kImp").onclick = () => $("cArqRede").click();
    if ($("kSug")) $("kSug").onclick = () => ligarCartoes([...CARSUG].map(([id, s]) => ({ id, volpe_id: s.volpe.id })));
    $("cCorpo").onclick = (e) => {
      const b = e.target.closest("button"); if (!b) return;
      if (b.dataset.lig) ligarCartoes([{ id: +b.dataset.lig, volpe_id: CARSUG.get(+b.dataset.lig).volpe.id }]);
      else if (b.dataset.des) ligarCartoes([{ id: +b.dataset.des, volpe_id: null }]);
      else if (b.dataset.esc) escolherVolpeCartao(CAR.find((r) => r.id === +b.dataset.esc));
    };
  }
  const msgCar = (t, err) => { const m = $("kMsg"); if (!m) return alert(t); m.className = "msg" + (err ? " err" : ""); m.textContent = t; };
  async function ligarCartoes(pares) {
    const { error } = await sb.rpc("conc_cartao_ligar", { p_pares: pares });
    if (error) return msgCar(error.message, true);
    await telaCar(); msgCar(`${pares.length} parcela(s) ${pares[0].volpe_id ? "ligada(s)" : "desligada(s)"}.`);
  }
  async function escolherVolpeCartao(r) {
    const c = $("cModC");
    const { data } = await sb.from("conc_volpe").select("*").eq("conta", conta).is("dconc", null).eq("movto", "C").not("pdv_id", "is", null)
      .gte("valor", Math.max(0, r.liquido * 0.8)).lte("valor", r.liquido * 1.2).order("pdv_data", { ascending: false }).limit(200);
    const cs = (data || []).sort((a, b) => (a.pdv_data === r.venda ? 0 : 1) - (b.pdv_data === r.venda ? 0 : 1) || Math.abs(a.valor - r.liquido) - Math.abs(b.valor - r.liquido));
    c.innerHTML = `<h2 id="cModT">Escolher o lançamento do Volpe</h2><p class="mute">Rede: ${fmt(+r.liquido)} · autorização ${esc(r.autorizacao || "–")} · venda ${r.venda ? dmy(r.venda) : "?"} · parcela ${r.parcela}/${r.parcelas}. Cartões a conciliar na conta com valor parecido (±20%):</p>
      <div class="scroll" style="max-height:50vh"><table><thead><tr><th></th><th>Venda</th><th>Autorização</th><th>Cliente</th><th>Valor</th></tr></thead><tbody>
      ${cs.map((v) => `<tr><td><input type="radio" name="kv" value="${v.id}"></td><td>${v.pdv_data ? dmy(v.pdv_data) : ""}</td><td>${esc(v.autorizacao || "–")}</td><td class="cnome">${esc(v.cliente_nome || v.razao || "")}<div class="mute">PK ${v.id} · ${esc(v.documento || "")}</div></td><td>${fmt(+v.valor)}</td></tr>`).join("") || '<tr><td colspan="5" class="mute">Nenhum cartão a conciliar com valor parecido.</td></tr>'}
      </tbody></table></div>
      <div class="bar" style="justify-content:flex-end"><button type="button" id="kvX">Cancelar</button><button type="button" class="pri" id="kvOk">Ligar</button></div>`;
    $("cMod").hidden = false;
    $("kvX").onclick = () => ($("cMod").hidden = true);
    $("kvOk").onclick = async () => { const v = c.querySelector('input[name="kv"]:checked'); if (!v) return; $("cMod").hidden = true; await ligarCartoes([{ id: r.id, volpe_id: +v.value }]); };
  }
  function contaDaRede(x) {
    return new Promise(async (ok) => {
      const { data: m } = x.estab ? await sb.from("conc_rede_estab").select("conta").eq("estab", x.estab).maybeSingle() : { data: null };
      if (m && ct(m.conta)) return ok({ conta: m.conta, lembrar: false });
      const c = $("cModC");
      c.innerHTML = `<h2 id="cModT">Em qual conta cai o dinheiro desta Rede?</h2><p class="mute">Estabelecimento ${esc(x.estab || "?")} ${esc(x.estab_nome || "")}. A Rede deposita numa conta intermediária e transfere para a conta principal: escolha a conta principal (a do Volpe).</p>
        <label>Conta no Volpe<select id="krC">${CONTAS.filter((k) => edita(k.codigo)).map((k) => `<option value="${k.codigo}" ${k.codigo === conta ? "selected" : ""}>${esc(nomeConta(k.codigo))} · ${k.codigo}</option>`).join("")}</select></label>
        <label><input type="checkbox" id="krG" checked> Lembrar este estabelecimento para as próximas importações</label>
        <div class="bar" style="justify-content:flex-end"><button type="button" id="krX">Cancelar</button><button type="button" class="pri" id="krOk">Importar</button></div>`;
      $("cMod").hidden = false;
      $("krX").onclick = () => { $("cMod").hidden = true; ok(null); };
      $("krOk").onclick = () => { $("cMod").hidden = true; ok({ conta: $("krC").value, lembrar: $("krG").checked }); };
    });
  }
  $("cArqRede").onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    try {
      msgCar("Lendo o arquivo…");
      const wb = XLSX.read(await f.arrayBuffer(), { cellDates: false });
      const nome = wb.SheetNames.find((n) => norm(n) === "PAGAMENTOS") || wb.SheetNames.find((n) => /PAGAMENTOS/.test(norm(n)) && !/FUTUROS/.test(norm(n))) || wb.SheetNames[0];
      const x = lerRede(linhasPlanilha(XLSX, wb.Sheets[nome]));
      if (!x.linhas.length) return msgCar("Não achei pagamentos no arquivo (aba \"pagamentos\" vazia).", true);
      if (x.estabs.length > 1) return msgCar(`O arquivo tem mais de um estabelecimento (${x.estabs.join(", ")}). Exporte da Rede um estabelecimento por vez.`, true);
      const d = await contaDaRede(x); if (!d) return msgCar("Importação cancelada.");
      if (!edita(d.conta)) return msgCar("Você não lança na conciliação dessa conta.", true);
      const { data, error } = await sb.rpc("conc_importar_rede", { p_conta: d.conta, p_arquivo: f.name, p_estab: x.estab || "", p_estab_nome: x.estab_nome || "", p_lembrar: d.lembrar, p_linhas: x.linhas });
      if (error) return msgCar(/conc_importar_rede/.test(error.message) ? "Precisa rodar o SQL 61 no Supabase." : error.message, true);
      conta = d.conta; if (dia < x.ini || dia > x.fim) dia = x.fim; await mudar();
      msgCar(`${nomeConta(d.conta)}: ${data.linhas} parcela(s) paga(s) pela Rede de ${dmy(x.ini)}${x.fim !== x.ini ? " a " + dmy(x.fim) : ""}, ${data.novas} nova(s).`);
    } catch (err) { msgCar(err.message || String(err), true); }
  };

  /* ---------- Pagadores (mapeamento) ---------- */
  function clientesConhecidos() {
    const m = new Map();
    for (const p of PAG) if (!m.has(p.cliente) && p.cliente_nome) m.set(p.cliente, p.cliente_nome);
    for (const v of V.concat(VO)) if (v.cliente != null && v.cliente_nome) m.set(v.cliente, v.cliente_nome);
    return m;
  }
  function telaPag() {
    const ED = editaAlgum(), q = norm(fPag), cli = clientesConhecidos();
    const L = PAG.filter((p) => !q || p.nome_norm?.includes(q) || norm(p.cliente_nome).includes(q) || String(p.cliente) === fPag.trim() || (dig(fPag) && (p.doc || "").includes(dig(fPag))))
      .sort((a, b) => (a.nome_norm || "").localeCompare(b.nome_norm || ""));
    const porCli = new Map(); for (const p of PAG) porCli.set(p.nome_norm, (porCli.get(p.nome_norm) || 0) + 1);
    const k = (t, v, s) => `<div class="card kpi"><div class="mute">${t}</div><div class="num">${v}</div><div class="mute">${s}</div></div>`;
    $("cKpis").innerHTML = k("Mapeamentos", PAG.length.toLocaleString("pt-BR"), "pagador → ótica") + k("Pagadores", new Set(PAG.map((p) => p.nome_norm)).size.toLocaleString("pt-BR"), `${[...porCli.values()].filter((n) => n > 1).length} pagam para mais de uma ótica`)
      + k("Óticas", new Set(PAG.map((p) => p.cliente)).size.toLocaleString("pt-BR"), "clientes do Volpe") + k("Com CPF/CNPJ", PAG.filter((p) => p.doc).length.toLocaleString("pt-BR"), "aprendido dos arquivos do banco");
    $("cCorpo").innerHTML = `
${ED ? `<form class="card" id="pForm" style="margin-bottom:14px"><h2>Adicionar mapeamento</h2>
  <div class="bar" style="align-items:flex-end">
    <label style="flex:2;min-width:220px">Nome do pagador (como vem no banco)<input id="pNome" required></label>
    <label style="min-width:150px">CPF/CNPJ (opcional)<input id="pDoc" inputmode="numeric"></label>
    <label style="min-width:110px">Cód. cliente<input id="pCli" inputmode="numeric" required list="pCliL"></label>
    <label style="flex:2;min-width:200px">Ótica (sistema)<input id="pOt" list="pOtL"></label>
    <button class="pri">Adicionar</button></div>
  <datalist id="pCliL">${[...cli].slice(0, 3000).map(([c, n]) => `<option value="${c}">${esc(n)}</option>`).join("")}</datalist>
  <datalist id="pOtL">${[...cli].slice(0, 3000).map(([c, n]) => `<option value="${esc(n)} · ${c}"></option>`).join("")}</datalist>
  <div class="msg" id="pMsg"></div></form>` : ""}
<div class="card">
  <div class="bar" style="margin-top:0">
    <input type="search" id="pBusca" placeholder="Buscar pagador, ótica, código ou CPF/CNPJ" value="${esc(fPag)}" style="flex:1;min-width:220px">
    ${ED ? '<button type="button" id="pImp">Importar Excel</button>' : ""}
    ${podeExportar() ? '<button type="button" id="pExp" data-exp>Exportar Excel</button>' : ""}
  </div>
  <div class="msg" id="pMsg2">${L.length > 500 ? `Mostrando 500 de ${L.length.toLocaleString("pt-BR")} — use a busca.` : `${L.length} mapeamento(s)`}</div>
  <div class="scroll"><table id="pTab"><thead><tr><th>Nome do pagador (banco)</th><th>CPF/CNPJ</th><th>Cód.</th><th>Ótica (sistema)</th><th>Data</th><th>Origem</th>${ED ? "<th></th>" : ""}</tr></thead><tbody>
  ${L.slice(0, 500).map((p) => `<tr><td>${esc(p.nome)}${porCli.get(p.nome_norm) > 1 ? ' <span class="tag" title="Este pagador paga para mais de uma ótica">várias óticas</span>' : ""}</td><td>${p.doc ? esc(fmtDoc(p.doc)) : '<span class="mute">—</span>'}</td><td>${p.cliente}</td><td>${esc(p.cliente_nome || "")}</td><td>${dmy(p.data)}</td><td>${{ carga: "Planilha", manual: "Manual", sugestao: "Aprendido" }[p.origem] || p.origem}</td>${ED ? `<td><button type="button" data-del="${p.id}" title="Apagar este mapeamento" aria-label="Apagar">✕</button></td>` : ""}</tr>`).join("")}
  </tbody></table></div></div>`;
    $("pBusca").oninput = (e) => { fPag = e.target.value; const p = e.target.selectionStart; telaPag(); $("pBusca").focus(); $("pBusca").setSelectionRange(p, p); };
    if ($("pOt")) $("pOt").onchange = (e) => { const m = e.target.value.match(/·\s*(\d+)$/); if (m) { $("pCli").value = m[1]; e.target.value = e.target.value.replace(/\s*·\s*\d+$/, ""); } };
    if ($("pCli")) $("pCli").onchange = (e) => { const n = cli.get(+e.target.value); if (n && !$("pOt").value) $("pOt").value = n; };
    if ($("pForm")) $("pForm").onsubmit = async (e) => {
      e.preventDefault();
      const r = { nome: $("pNome").value.trim(), doc: dig($("pDoc").value) || null, cliente: +$("pCli").value, cliente_nome: $("pOt").value.trim() || cli.get(+$("pCli").value) || null, origem: "manual", criado_por: ctx.user.id };
      if (!r.cliente) return ($("pMsg").textContent = "Informe o código do cliente no Volpe.");
      const { error } = await sb.from("conc_pagadores").insert(r);
      if (error) { $("pMsg").className = "msg err"; $("pMsg").textContent = /duplicate|unique/i.test(error.message) ? "Este pagador já está ligado a esta ótica." : error.message; return; }
      await carregarPagadores(); fPag = r.nome; telaPag(); $("pMsg2").textContent = "Mapeamento adicionado.";
    };
    $("pTab").onclick = async (e) => {
      const b = e.target.closest("button[data-del]"); if (!b) return;
      const p = PAG.find((x) => x.id === +b.dataset.del); if (!confirm(`Apagar o mapeamento "${p.nome}" → ${p.cliente_nome || p.cliente}?`)) return;
      const { error } = await sb.from("conc_pagadores").delete().eq("id", p.id); if (error) return alert(error.message);
      await carregarPagadores(); telaPag();
    };
    if ($("pImp")) $("pImp").onclick = () => $("cArqMap").click();
    if ($("pExp")) $("pExp").onclick = () => {
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(PAG.map((p) => ({ "Nome do Pagador": p.nome, "CPF/CNPJ": p.doc || "", "Ótica Referência": p.cliente_nome || "", "Cód. Cliente": p.cliente, Unidades: p.empresa ? UN[p.empresa] : "—", "Data Mapeamento": dmy(p.data), Origem: p.origem }))), "Mapeamentos");
      XLSX.writeFile(wb, `Mapeamento_Pagadores_${hoje}.xlsx`);
    };
  }
  // Excel do mapeamento: aceita o exportado pelo sistema antigo (Nome do Pagador · Ótica Referência · Cód. Cliente · Unidades · Data Mapeamento)
  $("cArqMap").onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    const m = $("pMsg2"); const out = (t, err) => { m.className = "msg" + (err ? " err" : ""); m.textContent = t; };
    try {
      const wb = XLSX.read(await f.arrayBuffer());
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "" });
      const pega = (r, ...ks) => { for (const k of Object.keys(r)) if (ks.some((x) => norm(k).startsWith(x))) return r[k]; return ""; };
      const un = { FORTALEZA: "FOR", NATAL: "NAT", BELEM: "BEL", "NEXT LAB": "LAB", NEXTLAB: "LAB", LAB: "LAB" };
      let sem = 0; const lin = [], codOt = new Map();
      for (const r of rows) { const c = dig(pega(r, "COD")), o = norm(pega(r, "OTICA", "REFERENCIA")); if (c && o) codOt.set(o, c); }
      for (const p of PAG) if (p.cliente_nome) codOt.set(norm(p.cliente_nome), String(p.cliente));
      for (const r of rows) {
        const cli = dig(pega(r, "COD")) || codOt.get(norm(pega(r, "OTICA", "REFERENCIA"))) || "", nome = String(pega(r, "NOME DO PAGADOR", "PAGADOR")).trim();
        if (!nome) continue; if (!cli) { sem++; continue; }
        const d = pega(r, "DATA"); lin.push({ nome, doc: dig(pega(r, "CPF")) || null, cliente: cli, cliente_nome: String(pega(r, "OTICA", "REFERENCIA")).trim(), empresa: un[norm(pega(r, "UNIDADE"))] || null, data: dataISO(d) });
      }
      if (!lin.length) return out("Não achei linhas com Nome do Pagador e Cód. Cliente.", true);
      if (!confirm(`Importar ${lin.length} mapeamento(s)${sem ? ` (${sem} sem código do cliente ficam de fora)` : ""}? Os que já existem são mantidos.`)) return;
      let n = 0;
      for (let i = 0; i < lin.length; i += 1000) { out(`Importando… ${i}/${lin.length}`); const { data, error } = await sb.rpc("conc_pagadores_carga", { p: lin.slice(i, i + 1000) }); if (error) throw error; n += data; }
      await carregarPagadores(); telaPag(); $("pMsg2").textContent = `${n} mapeamento(s) novo(s); ${lin.length - n} já existiam.${sem ? ` ${sem} linha(s) sem código do cliente ficaram de fora.` : ""}`;
    } catch (err) { out(err.message || String(err), true); }
  };

  /* ---------- Importações ---------- */
  async function telaImp() {
    const I = await pagina("conc_importacoes", "*", "id", (q) => q.gte("em", new Date(Date.now() - 120 * 864e5).toISOString()));
    $("cCorpo").innerHTML = `<div class="card"><h2>Arquivos importados (últimos 120 dias)</h2>
      <div class="scroll"><table><thead><tr><th>Quando</th><th>Tipo</th><th>Conta</th><th>Arquivo</th><th>Período</th><th>Linhas</th><th>Novas</th><th>Por</th><th>Cópia no Drive</th></tr></thead><tbody>
      ${I.sort((a, b) => b.id - a.id).map((i) => `<tr><td>${when(i.em)}</td><td>${i.tipo === "extrato" ? "Extrato" : "Pix"}</td><td>${esc(nomeConta(i.conta))}</td><td>${esc(i.arquivo || "")}</td><td>${dmy(i.ini)}${i.fim && i.fim !== i.ini ? " a " + dmy(i.fim) : ""}</td><td>${i.linhas}</td><td>${i.novas}</td><td>${esc(NOMES.get(i.por) || "–")}</td>
        <td>${i.drive_em ? `<span class="tag ok" title="${esc(i.drive_msg || "")}">${i.novas ? "copiado " + when(i.drive_em) : "nada novo"}</span>` : '<span class="tag warn">aguardando</span>'}</td></tr>`).join("") || '<tr><td colspan="9" class="mute">Nenhum arquivo importado ainda.</td></tr>'}
      </tbody></table></div><p class="mute">O script da conta do financeiro copia cada importação para a planilha do banco no Drive: extratos na aba CONTA (mesmo formato de hoje) e Pix na aba "PIX RECEBIDOS".</p></div>`;
  }

  try { await carregarBase(); } catch { return; }
  await mudar();
}
