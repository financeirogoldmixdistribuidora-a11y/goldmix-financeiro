// Caixa (substitui o Caixa do Goldflow): a operadora conta a gaveta (abertura, conferência avulsa, fechamento),
// lança sangria e intercorrência e confirma suprimento. Gerente e financeiro veem os caixas do dia e se a abertura
// bate com o fechamento anterior. Gravação só pelas funções do banco (SQL 21).
import { sb, ctx, VER_COMO, podeVer, podeEditar } from "./app.js?v=20261217132244";
import { $, esc, fmt, brl, parse, ymd, dmy, when } from "./util.js?v=20261217132244";

export const CED = [200, 100, 50, 20, 10, 5, 2, 1, 0.5, 0.25, 0.1, 0.05];
const chave = (v) => String(v); // 0.5 → "0.5" (igual ao banco)
const TIPOC = { abertura: "Abertura", avulsa: "Conferência avulsa", fechamento: "Fechamento" };
const hora = (s) => new Date(s).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
export const limpaErro = (e) => { const t = e?.message || String(e); return /row-level security/i.test(t) ? "Você não tem permissão para isso nesta unidade." : t.replace(/^.*?ERROR:\s*/i, ""); };

export const veCaixa = () => ctx.perfil.admin || podeVer("caixa") || ctx.papeis.some((p) => p.papel === "operadora" || p.papel === "gerente");

// ---------- calculadora de cédulas/moedas (usada também na contagem do cofre) ----------
export function calculadora({ titulo, tipos, tipo, extra = "", ok }) {
  const m = document.createElement("div"); m.className = "modal"; document.body.appendChild(m);
  m.innerHTML = `<form class="card osmodal calc"><h2>${esc(titulo)}</h2>
    ${tipos ? `<label><span>Tipo da contagem</span><select id="cTipo">${tipos.map((t) => `<option value="${t}" ${t === tipo ? "selected" : ""}>${TIPOC[t]}</option>`).join("")}</select></label>` : ""}
    <div class="cedgrid">${CED.map((v) => `<label class="ced"><span>R$ ${fmt(v)}</span><input inputmode="numeric" data-v="${v}" placeholder="0" aria-label="Quantidade de R$ ${fmt(v)}"><b data-s="${v}"></b></label>`).join("")}</div>
    ${extra}
    <div class="calctot"><span>Total contado</span><b id="cTot">R$ 0,00</b></div>
    <div class="bar" style="margin:0"><button class="pri" id="cOk">Registrar</button><button type="button" id="cCanc">Cancelar</button></div><div class="msg" id="cMsg"></div></form>`;
  const conta = () => { const c = {}; let t = 0; for (const i of m.querySelectorAll("[data-v]")) { const n = parseInt(i.value, 10); const v = +i.dataset.v; m.querySelector(`[data-s="${i.dataset.v}"]`).textContent = n > 0 ? fmt(n * v) : ""; if (n > 0) { c[chave(v)] = n; t += n * v; } } t = Math.round(t * 100) / 100; $("cTot").textContent = brl(t); return { c, t }; };
  m.addEventListener("input", (e) => { if (e.target.dataset.v !== undefined) { e.target.value = e.target.value.replace(/\D/g, ""); conta(); } });
  // Enter vai para a próxima cédula
  m.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.dataset.v !== undefined) { e.preventDefault(); const is = [...m.querySelectorAll("[data-v]")], i = is.indexOf(e.target); (is[i + 1] || $("cOk")).focus(); } });
  $("cCanc").onclick = () => m.remove();
  m.querySelector("form").onsubmit = async (e) => {
    e.preventDefault(); const { c, t } = conta();
    if (!t && !confirm("A contagem está zerada. Registrar mesmo assim?")) return;
    $("cOk").disabled = true; $("cMsg").className = "msg"; $("cMsg").textContent = "Registrando…";
    const err = await ok({ cedulas: c, total: t, tipo: $("cTipo")?.value, m });
    if (err) { $("cOk").disabled = false; $("cMsg").className = "msg err"; $("cMsg").textContent = err; return; }
    m.remove();
  };
  m.querySelector("[data-v]").focus();
  return m;
}
export function pedirValor({ titulo, campos = "", botao = "Confirmar", ok }) {
  const m = document.createElement("div"); m.className = "modal"; document.body.appendChild(m);
  m.innerHTML = `<form class="card osmodal"><h2>${esc(titulo)}</h2>${campos}<div class="bar" style="margin:0"><button class="pri" id="pOk">${esc(botao)}</button><button type="button" id="pCanc">Cancelar</button></div><div class="msg" id="pMsg"></div></form>`;
  $("pCanc").onclick = () => m.remove();
  m.querySelector("form").onsubmit = async (e) => {
    e.preventDefault(); $("pOk").disabled = true; $("pMsg").className = "msg"; $("pMsg").textContent = "Salvando…";
    const err = await ok(m);
    if (err) { $("pOk").disabled = false; $("pMsg").className = "msg err"; $("pMsg").textContent = err; return; }
    m.remove();
  };
  const f = m.querySelector("input,select,textarea"); if (f) f.focus();
  return m;
}
const cedTabela = (c) => { const ks = CED.filter((v) => (c || {})[chave(v)]); return ks.length ? `<table class="nosort cedtab"><tbody>${ks.map((v) => `<tr><td>R$ ${fmt(v)}</td><td>${c[chave(v)]}×</td><td>${fmt(v * c[chave(v)])}</td></tr>`).join("")}</tbody></table>` : '<p class="mute">Gaveta zerada.</p>'; };

// ---------- tela ----------
export async function telaCaixa(main) {
  const meusLocaisOp = [...new Set(ctx.papeis.filter((p) => p.papel === "operadora").map((p) => p.local))];
  const souOp = meusLocaisOp.length > 0; // no "Ver como" a tela aparece igual, só sem gravar
  const gestor = ctx.perfil.admin || podeVer("caixa") || ctx.papeis.some((p) => p.papel === "gerente");
  let LOC = [], NOMES = {}, C = [], M = [], O = [], PEND = [], dia = ymd(new Date()), fLoc = "";
  let meuLocal = meusLocaisOp[0] || "";

  main.innerHTML = `
<header class="band hero" style="padding-bottom:18px"><div class="wrap">
  <div class="top"><div><h1>Caixa</h1><div class="mute">${souOp ? "Conte a gaveta na abertura, quando quiser conferir e no fechamento. Sangria vai para o cofre e o gerente confirma." : "Contagens das operadoras: a abertura de hoje tem que bater com o fechamento anterior."}</div></div>
    ${souOp ? `<div class="bar osacts" style="margin:0">${meusLocaisOp.length > 1 ? `<select id="cxLocal" aria-label="Unidade">${meusLocaisOp.map((l) => `<option value="${l}">${l}</option>`).join("")}</select>` : ""}
      ${[["abertura", "Abertura", "pri"], ["avulsa", "Conferência avulsa"], ["fechamento", "Fechamento"], ["sangria", "Sangria"], ["ocorrencia", "Intercorrência"]].map(([k, n, c]) => `<button class="${c || ""}" data-c="${k}" ${VER_COMO ? 'disabled title="Modo Ver como: somente leitura"' : ""}>${n}</button>`).join("")}</div>` : ""}</div>
</div></header>
${souOp ? `<section class="band" style="padding-bottom:0"><div class="wrap" id="cxMeu"><p class="mute">Carregando…</p></div></section>` : ""}
${gestor ? `<section class="band"><div class="wrap">
  <div id="cxPend"></div>
  <div class="card">
    <div class="ahead"><h2>Caixas do dia</h2><div class="osfil" style="margin:0">
      <button type="button" id="cxAnt" aria-label="Dia anterior">◀</button><input type="date" id="cxDia" value="${dia}" aria-label="Dia"><button type="button" id="cxProx" aria-label="Próximo dia">▶</button>
      <select id="cxLoc" aria-label="Unidade"><option value="">Todas as unidades</option></select><button type="button" id="cxExp" data-exp>Exportar período…</button></div></div>
    <div class="scroll"><table id="cxTab" class="ostab"></table></div><div class="mute" id="cxInfo"></div>
  </div></div></section>` : ""}
<div class="ov" id="cxOv"><div class="pane" id="cxPane" role="dialog" aria-modal="true"></div></div>`;

  async function carregar() {
    const ini = new Date(dia + "T12:00:00"); ini.setDate(ini.getDate() - 30);
    const [lo, n, c, mv, oc, pd] = await Promise.all([
      sb.from("os_locais").select("*").order("ordem"), sb.rpc("nomes_usuarios"),
      sb.from("caixa_contagens").select("*").gte("data", ymd(ini)).lte("data", dia).order("criado_em"),
      sb.from("caixa_mov").select("*").gte("data", ymd(ini)).lte("data", dia).order("criado_em"),
      sb.from("caixa_ocorrencias").select("*").eq("data", dia).order("criado_em"),
      sb.from("caixa_mov").select("*").eq("status", "pendente").order("criado_em"),
    ]);
    if (c.error) { (main.querySelector("#cxInfo") || main.querySelector("#cxMeu")).textContent = /caixa_|does not exist/i.test(c.error.message) ? "Falta rodar o arquivo 21 no Supabase." : c.error.message; return; }
    LOC = lo.data || []; for (const r of n.data || []) NOMES[r.id] = r.nome;
    C = c.data || []; M = mv.data || []; O = oc.data || []; PEND = pd.data || [];
    if (!main.isConnected) return;
    if (souOp) renderMeu();
    if (gestor) { const usados = [...new Set(C.map((x) => x.local))]; $("cxLoc").innerHTML = `<option value="">Todas as unidades</option>` + LOC.filter((l) => usados.includes(l.codigo)).map((l) => `<option value="${l.codigo}" ${l.codigo === fLoc ? "selected" : ""}>${esc(l.nome)}</option>`).join(""); renderGestao(); }
  }
  const nome = (id) => NOMES[id] || "–";
  const locNome = (c) => (LOC.find((l) => l.codigo === c) || { nome: c }).nome;
  const ativas = () => C.filter((x) => x.status === "ativa");
  // último fechamento da operadora antes desta contagem
  const fechAnterior = (c) => ativas().filter((x) => x.operadora === c.operadora && x.tipo === "fechamento" && x.criado_em < c.criado_em).pop();
  const bate = (ab) => { const f = fechAnterior(ab); if (!f) return { f: null, dif: null }; return { f, dif: Math.round((ab.total - f.total) * 100) / 100 }; };
  const bateTag = (ab) => { if (!ab) return '<span class="mute">sem abertura</span>'; const { f, dif } = bate(ab); if (!f) return '<span class="tag">sem fechamento anterior</span>'; return dif === 0 ? '<span class="tag ok">✓ bate</span>' : `<span class="tag hot">${dif > 0 ? "+" : "−"}${fmt(Math.abs(dif))}</span>`; };

  // ---------- visão da operadora ----------
  function renderMeu() {
    const eu = ctx.user.id, hoje = ymd(new Date());
    const minhas = ativas().filter((x) => x.operadora === eu && x.data === hoje && (!meuLocal || x.local === meuLocal));
    const ab = minhas.find((x) => x.tipo === "abertura"), fe = [...minhas].reverse().find((x) => x.tipo === "fechamento"), av = minhas.filter((x) => x.tipo === "avulsa");
    const mov = M.filter((x) => x.operadora === eu && x.data === hoje && x.status !== "cancelada");
    const supPend = PEND.filter((x) => x.tipo === "suprimento" && x.operadora === eu);
    const st = (x) => x.status === "pendente" ? (x.tipo === "suprimento" ? '<span class="tag warn">confirme acima</span>' : '<span class="tag warn">aguardando gerente</span>') : x.status === "confirmada" ? '<span class="tag ok">confirmada</span>' : `<span class="tag hot">${esc(x.status)}</span>${x.motivo ? ` <span class="mute">${esc(x.motivo)}</span>` : ""}`;
    $("cxMeu").innerHTML = `
      ${supPend.length ? `<div class="card avisoc" style="margin-bottom:12px"><h3>Suprimento para você</h3>${supPend.map((x) => `<div class="bar" style="margin:6px 0"><b>${brl(+x.valor)}</b><span class="mute">enviado por ${esc(nome(x.criado_por))} · ${hora(x.criado_em)}</span><button class="pri" data-sup="${x.id}" data-ok="1">Recebi</button><button data-sup="${x.id}">Não recebi</button></div>`).join("")}</div>` : ""}
      <div class="kpis" style="margin-top:0">
        <div class="card kpi"><div class="mute">Abertura${ab ? " · " + hora(ab.criado_em) : ""}</div><div class="num">${ab ? brl(+ab.total) : "–"}</div><div>${ab ? bateTag(ab) : '<button class="link" data-c="abertura">registrar abertura</button>'}</div></div>
        <div class="card kpi"><div class="mute">Conferências avulsas</div><div class="num">${av.length}</div><div class="mute">${av.length ? "última " + brl(+av[av.length - 1].total) + " · " + hora(av[av.length - 1].criado_em) : "nenhuma hoje"}</div></div>
        <div class="card kpi"><div class="mute">Sangrias de hoje</div><div class="num">${brl(mov.filter((x) => x.tipo === "sangria" && x.status !== "recusada").reduce((s, x) => s + +x.valor, 0))}</div><div class="mute">${mov.filter((x) => x.tipo === "sangria").length} lançada(s)</div></div>
        <div class="card kpi"><div class="mute">Fechamento${fe ? " · " + hora(fe.criado_em) : ""}</div><div class="num">${fe ? brl(+fe.total) : "–"}</div><div class="mute">${fe ? "registrado" : "ainda não fechou"}</div></div>
      </div>
      <div class="card" style="margin-top:12px"><h3>Hoje</h3><ul class="oshist">${[
        ...minhas.map((x) => ({ em: x.criado_em, h: `<b>${TIPOC[x.tipo]}</b> · ${brl(+x.total)} <span class="mute">${hora(x.criado_em)}</span>${x.obs ? `<div class="mute">${esc(x.obs)}</div>` : ""}` })),
        ...mov.map((x) => ({ em: x.criado_em, h: `<b>${x.tipo === "sangria" ? "Sangria" : "Suprimento"}</b> · ${brl(+x.valor)} <span class="mute">${hora(x.criado_em)}</span> ${st(x)}${x.status === "pendente" && x.criado_por === eu ? ` <button class="link" data-canc="${x.id}">cancelar</button>` : ""}` })),
        ...O.filter((x) => x.operadora === eu).map((x) => ({ em: x.criado_em, h: `<b>Intercorrência</b>${x.valor != null ? " · " + brl(+x.valor) : ""} <span class="mute">${hora(x.criado_em)}</span><div>${esc(x.texto)}</div>` })),
      ].sort((a, b) => a.em.localeCompare(b.em)).map((x) => `<li>${x.h}</li>`).join("") || '<li class="mute">Nada registrado hoje.</li>'}</ul></div>`;
  }

  // ---------- visão do gerente / financeiro ----------
  function renderGestao() {
    // sangrias aguardando o gerente
    const minhasPend = PEND.filter((x) => x.tipo === "sangria" && podeConfirmar(x));
    $("cxPend").innerHTML = minhasPend.length ? `<div class="card avisoc" style="margin-bottom:16px"><h3>Sangrias aguardando confirmação (${minhasPend.length})</h3>${minhasPend.map((x) => `<div class="pendl"><div><b>${brl(+x.valor)}</b> <span class="mute">${esc(nome(x.operadora))} · ${esc(locNome(x.local))} · ${dmy(x.data)} ${hora(x.criado_em)}</span>${x.obs ? `<div class="mute">${esc(x.obs)}</div>` : ""}</div><div class="bar" style="margin:0"><button class="pri" data-res="${x.id}" data-ok="1">Confirmar recebimento</button><button class="danger" data-res="${x.id}">Recusar</button></div></div>`).join("")}<p class="mute" style="margin:8px 0 0">Ao confirmar, o valor entra no cofre da Prestação de Contas.</p></div>` : "";
    const doDia = ativas().filter((x) => x.data === dia && (!fLoc || x.local === fLoc));
    const ops = [...new Set([...doDia.map((x) => x.operadora + "|" + x.local), ...M.filter((x) => x.data === dia && (!fLoc || x.local === fLoc)).map((x) => x.operadora + "|" + x.local)])];
    const linhas = ops.map((k) => {
      const [op, lc] = k.split("|"), cs = doDia.filter((x) => x.operadora === op && x.local === lc);
      const ab = cs.find((x) => x.tipo === "abertura"), fe = [...cs].reverse().find((x) => x.tipo === "fechamento"), av = cs.filter((x) => x.tipo === "avulsa");
      const mv = M.filter((x) => x.operadora === op && x.local === lc && x.data === dia && !["cancelada", "recusada"].includes(x.status));
      const sg = mv.filter((x) => x.tipo === "sangria"), sp = mv.filter((x) => x.tipo === "suprimento"), oc = O.filter((x) => x.operadora === op && x.local === lc);
      const f = ab ? bate(ab).f : null;
      return { op, lc, ab, fe, av, sg, sp, oc, f, divergente: ab && f && bate(ab).dif !== 0 };
    }).sort((a, b) => (b.divergente - a.divergente) || nome(a.op).localeCompare(nome(b.op)));
    $("cxTab").innerHTML = `<thead><tr><th class="l">Operadora</th><th class="l">Unidade</th><th>Abertura</th><th>Fechamento anterior</th><th class="l">Bate?</th><th>Avulsas</th><th>Sangrias</th><th>Suprimentos</th><th>Fechamento</th><th class="l">Intercorrências</th></tr></thead><tbody>${
      linhas.map((r) => `<tr class="osrow" tabindex="0" data-k="${r.op}|${r.lc}"><td class="l"><b>${esc(nome(r.op))}</b></td><td class="l">${esc(locNome(r.lc))}</td>
        <td>${r.ab ? `${fmt(+r.ab.total)}<div class="mute">${hora(r.ab.criado_em)}</div>` : '<span class="mute">–</span>'}</td>
        <td>${r.f ? `${fmt(+r.f.total)}<div class="mute">${dmy(r.f.data)} ${hora(r.f.criado_em)}</div>` : '<span class="mute">–</span>'}</td>
        <td class="l">${bateTag(r.ab)}</td><td>${r.av.length || ""}</td>
        <td>${r.sg.length ? `${fmt(r.sg.reduce((s, x) => s + +x.valor, 0))}${r.sg.some((x) => x.status === "pendente") ? '<div><span class="tag warn">a confirmar</span></div>' : ""}` : ""}</td>
        <td>${r.sp.length ? fmt(r.sp.reduce((s, x) => s + +x.valor, 0)) : ""}</td>
        <td>${r.fe ? `${fmt(+r.fe.total)}<div class="mute">${hora(r.fe.criado_em)}</div>` : '<span class="mute">–</span>'}</td>
        <td class="l">${r.oc.length ? `<span class="tag warn">${r.oc.length}</span>` : ""}</td></tr>`).join("") || `<tr><td colspan="10" class="l mute wrapcell">Nenhuma contagem em ${dmy(dia)}. As contagens são lançadas pelas operadoras: quem tem o papel <b>Operadora de caixa</b> numa unidade (Administração → papéis nas lojas) vê nesta tela os botões Abertura, Conferência avulsa, Fechamento e Sangria.</td></tr>`}</tbody>`;
    const div = linhas.filter((r) => r.divergente).length, sem = linhas.filter((r) => !r.ab).length;
    $("cxInfo").textContent = `${linhas.length} caixa(s) em ${dmy(dia)}${div ? ` · ${div} abertura(s) não batem com o fechamento anterior` : linhas.length ? " · todas as aberturas conferidas" : ""}${sem ? ` · ${sem} sem abertura` : ""}`;
    ULT = linhas;
  }
  let ULT = [];
  const podeConfirmar = (x) => !VER_COMO && (ctx.perfil.admin || ctx.papeis.some((p) => p.papel === "gerente" && p.local === x.cofre) || podeEditar("prestacao", (LOC.find((l) => l.codigo === x.cofre) || {}).empresa));
  const podeCorrigir = (c) => !VER_COMO && (ctx.perfil.admin || ctx.papeis.some((p) => p.papel === "gerente" && (p.local === c.local || p.local === (LOC.find((l) => l.codigo === c.local) || {}).cofre)) || podeEditar("caixa", (LOC.find((l) => l.codigo === c.local) || {}).empresa));

  function abrir(k) {
    const [op, lc] = k.split("|"), cs = C.filter((x) => x.operadora === op && x.local === lc && x.data === dia);
    const mv = M.filter((x) => x.operadora === op && x.local === lc && x.data === dia), oc = O.filter((x) => x.operadora === op && x.local === lc);
    $("cxOv").classList.add("on");
    $("cxPane").innerHTML = `<div class="ahead"><div><div class="mute">${esc(locNome(lc))} · ${dmy(dia)}</div><h2 style="margin:2px 0">${esc(nome(op))}</h2></div><button id="cxFecha" aria-label="Fechar">✕</button></div>
      ${cs.map((c) => { const ab = c.tipo === "abertura" && c.status === "ativa" ? bate(c) : null; return `<div class="card" style="margin-top:12px${c.status === "cancelada" ? ";opacity:.6" : ""}"><div class="ahead"><h3>${TIPOC[c.tipo]} · ${hora(c.criado_em)}${c.status === "cancelada" ? ' <span class="tag">cancelada</span>' : ""}</h3><b>${brl(+c.total)}</b></div>
        ${ab && ab.f ? `<div class="mute">Fechamento anterior: ${brl(+ab.f.total)} em ${dmy(ab.f.data)} ${hora(ab.f.criado_em)} · ${ab.dif === 0 ? "bate ✓" : `diferença ${ab.dif > 0 ? "+" : "−"}${fmt(Math.abs(ab.dif))}`}</div>` : ""}
        ${cedTabela(c.cedulas)}${c.obs ? `<div class="mute">Obs.: ${esc(c.obs)}</div>` : ""}${c.status === "cancelada" ? `<div class="mute">Cancelada por ${esc(nome(c.cancelado_por))}: ${esc(c.motivo || "")}</div>` : podeCorrigir(c) ? `<button class="link" data-cc="${c.id}">cancelar esta contagem</button>` : ""}</div>`; }).join("") || '<p class="mute">Sem contagens neste dia.</p>'}
      ${mv.length ? `<div class="card" style="margin-top:12px"><h3>Sangrias e suprimentos</h3><ul class="oshist">${mv.map((x) => `<li><b>${x.tipo === "sangria" ? "Sangria" : "Suprimento"}</b> ${brl(+x.valor)} <span class="mute">${hora(x.criado_em)} · ${esc(x.status)}${x.resolvido_por ? " por " + esc(nome(x.resolvido_por)) : ""}</span>${x.motivo ? `<div class="mute">${esc(x.motivo)}</div>` : ""}</li>`).join("")}</ul></div>` : ""}
      ${oc.length ? `<div class="card" style="margin-top:12px"><h3>Intercorrências</h3><ul class="oshist">${oc.map((x) => `<li>${x.valor != null ? `<b>${brl(+x.valor)}</b> · ` : ""}<span class="mute">${hora(x.criado_em)}</span><div>${esc(x.texto)}</div></li>`).join("")}</ul></div>` : ""}`;
    const fechar = () => $("cxOv").classList.remove("on");
    $("cxFecha").onclick = fechar; $("cxOv").onclick = (e) => { if (e.target === $("cxOv")) fechar(); };
    $("cxPane").onclick = (e) => { const b = e.target.closest("[data-cc]"); if (!b) return; pedirValor({ titulo: "Cancelar contagem", campos: `<label><span>Motivo</span><textarea id="pMot" rows="2" required></textarea></label>`, ok: async () => { const { error } = await sb.rpc("caixa_cancelar_contagem", { p_id: +b.dataset.cc, p_motivo: $("pMot").value }); if (error) return limpaErro(error); await carregar(); abrir(k); } }); };
  }

  // ---------- ações ----------
  async function acao(c) {
    const local = meuLocal || meusLocaisOp[0];
    if (["abertura", "avulsa", "fechamento"].includes(c)) {
      calculadora({ titulo: "Contagem de caixa", tipos: ["abertura", "avulsa", "fechamento"], tipo: c, extra: `<label><span>Observação <span class="mute">(opcional)</span></span><input id="cObs" maxlength="500"></label>`,
        ok: async ({ cedulas, tipo }) => { const { error } = await sb.rpc("caixa_contar", { p_local: local, p_tipo: tipo, p_cedulas: cedulas, p_obs: $("cObs").value }); if (error) return limpaErro(error); await carregar(); } });
    } else if (c === "sangria") {
      pedirValor({ titulo: "Sangria (gaveta → cofre)", botao: "Lançar sangria", campos: `<label><span>Valor (R$)</span><input id="pVal" inputmode="decimal" required placeholder="0,00"></label><label><span>Observação <span class="mute">(opcional)</span></span><input id="pObs" maxlength="300"></label><p class="mute">O gerente confirma quando receber o dinheiro.</p>`,
        ok: async () => { const v = parse($("pVal").value); if (!(v > 0)) return "Informe o valor."; const { error } = await sb.rpc("caixa_sangria", { p_local: local, p_valor: v, p_obs: $("pObs").value }); if (error) return limpaErro(error); await carregar(); } });
    } else if (c === "ocorrencia") {
      pedirValor({ titulo: "Registrar intercorrência", botao: "Registrar", campos: `<label><span>O que aconteceu</span><textarea id="pTxt" rows="3" required placeholder="ex.: cliente pagou com cédula rasgada; troco dado errado…"></textarea></label><label><span>Valor envolvido (R$) <span class="mute">(opcional)</span></span><input id="pVal" inputmode="decimal" placeholder="0,00"></label>`,
        ok: async () => { const { error } = await sb.rpc("caixa_ocorrencia", { p_local: local, p_texto: $("pTxt").value, p_valor: $("pVal").value ? parse($("pVal").value) : null }); if (error) return limpaErro(error); await carregar(); } });
    }
  }
  main.addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b || !main.contains(b)) return;
    if (b.dataset.c) return acao(b.dataset.c);
    if (b.dataset.sup) { const ok = !!b.dataset.ok; let mot = null; if (!ok) { mot = prompt("O que aconteceu? (ex.: valor diferente, não chegou)"); if (!mot) return; } b.disabled = true; const { error } = await sb.rpc("caixa_resolver", { p_id: +b.dataset.sup, p_aceitar: ok, p_motivo: mot }); if (error) alert(limpaErro(error)); return carregar(); }
    if (b.dataset.res) { const ok = !!b.dataset.ok; let mot = null; if (!ok) { mot = prompt("Motivo da recusa (ex.: valor recebido diferente)"); if (!mot) return; } b.disabled = true; const { error } = await sb.rpc("caixa_resolver", { p_id: +b.dataset.res, p_aceitar: ok, p_motivo: mot }); if (error) alert(limpaErro(error)); return carregar(); }
    if (b.dataset.canc) { if (!confirm("Cancelar esta sangria?")) return; const { error } = await sb.rpc("caixa_cancelar_mov", { p_id: +b.dataset.canc }); if (error) alert(limpaErro(error)); return carregar(); }
  });
  if ($("cxLocal")) $("cxLocal").onchange = () => { meuLocal = $("cxLocal").value; renderMeu(); };
  if (gestor) {
    const mudaDia = (d) => { dia = d; $("cxDia").value = d; carregar(); };
    $("cxDia").onchange = () => $("cxDia").value && mudaDia($("cxDia").value);
    $("cxAnt").onclick = () => { const d = new Date(dia + "T12:00:00"); d.setDate(d.getDate() - 1); mudaDia(ymd(d)); };
    $("cxProx").onclick = () => { const d = new Date(dia + "T12:00:00"); d.setDate(d.getDate() + 1); mudaDia(ymd(d)); };
    $("cxLoc").onchange = () => { fLoc = $("cxLoc").value; renderGestao(); };
    $("cxTab").onclick = (e) => { const tr = e.target.closest("tr.osrow"); if (tr) abrir(tr.dataset.k); };
    $("cxTab").onkeydown = (e) => { const tr = e.target.closest("tr.osrow"); if (tr && e.key === "Enter") abrir(tr.dataset.k); };
    // exportar por período (padrão: mês do dia escolhido): planilha com resumo por caixa/dia, contagens por cédula e sangrias/suprimentos
    $("cxExp").onclick = () => {
      const d0 = new Date(dia + "T12:00:00"), ini0 = ymd(new Date(d0.getFullYear(), d0.getMonth(), 1));
      pedirValor({ titulo: "Exportar contagens de caixa", botao: "Gerar planilha", campos: `<div class="osform2"><label><span>De</span><input type="date" id="eIni" value="${ini0}" required></label><label><span>Até</span><input type="date" id="eFim" value="${dia}" required></label></div>
        <label><span>Unidade</span><select id="eLoc"><option value="">Todas as unidades</option>${LOC.filter((l) => l.tem_caixa !== false).map((l) => `<option value="${l.codigo}" ${l.codigo === fLoc ? "selected" : ""}>${esc(l.nome)}</option>`).join("")}</select></label>
        <p class="mute">A planilha sai com 3 abas: <b>Resumo por caixa</b> (abertura × fechamento anterior, sangrias, suprimentos, fechamento), <b>Contagens</b> (cada contagem por cédula) e <b>Sangrias e suprimentos</b>.</p>`,
        ok: async () => {
          if (!window.XLSX) return "A planilha ainda está carregando. Tente de novo em alguns segundos.";
          const ini = $("eIni").value, fim = $("eFim").value, lc = $("eLoc").value; if (!ini || !fim || fim < ini) return "Confira as datas.";
          const antes = new Date(ini + "T12:00:00"); antes.setDate(antes.getDate() - 30);
          let qc = sb.from("caixa_contagens").select("*").gte("data", ymd(antes)).lte("data", fim).order("criado_em").limit(20000);
          let qm = sb.from("caixa_mov").select("*").gte("data", ini).lte("data", fim).order("criado_em").limit(20000);
          let qo = sb.from("caixa_ocorrencias").select("*").gte("data", ini).lte("data", fim).limit(20000);
          if (lc) { qc = qc.eq("local", lc); qm = qm.eq("local", lc); qo = qo.eq("local", lc); }
          const [rc, rm, ro] = await Promise.all([qc, qm, qo]); if (rc.error) return rc.error.message;
          const cs = rc.data || [], ms = rm.data || [], os = ro.data || [], at = cs.filter((c) => c.status === "ativa");
          const ant = (c) => at.filter((x) => x.operadora === c.operadora && x.tipo === "fechamento" && x.criado_em < c.criado_em).pop();
          const chaves = [...new Set([...at.filter((c) => c.data >= ini).map((c) => `${c.data}|${c.operadora}|${c.local}`), ...ms.map((m) => `${m.data}|${m.operadora}|${m.local}`)])].sort();
          const resumo = chaves.map((k) => {
            const [d, op, l] = k.split("|"), dc = at.filter((c) => c.data === d && c.operadora === op && c.local === l);
            const ab = dc.find((c) => c.tipo === "abertura"), fe = [...dc].reverse().find((c) => c.tipo === "fechamento"), fa = ab ? ant(ab) : null;
            const mv = ms.filter((m) => m.data === d && m.operadora === op && m.local === l && !["cancelada", "recusada"].includes(m.status));
            return { Data: dmy(d), Operadora: nome(op), Unidade: locNome(l), Abertura: ab ? +ab.total : null, "Fechamento anterior": fa ? +fa.total : null, "Data do fechamento anterior": fa ? dmy(fa.data) : "",
              "Diferença abertura": ab && fa ? Math.round((ab.total - fa.total) * 100) / 100 : null, Bate: ab && fa ? (Math.round((ab.total - fa.total) * 100) === 0 ? "sim" : "não") : "",
              "Conferências avulsas": dc.filter((c) => c.tipo === "avulsa").length, Sangrias: mv.filter((m) => m.tipo === "sangria").reduce((a, m) => a + +m.valor, 0), Suprimentos: mv.filter((m) => m.tipo === "suprimento").reduce((a, m) => a + +m.valor, 0),
              Fechamento: fe ? +fe.total : null, Intercorrências: os.filter((o) => o.data === d && o.operadora === op && o.local === l).map((o) => o.texto + (o.valor != null ? ` (R$ ${fmt(+o.valor)})` : "")).join(" | ") };
          });
          const contagens = cs.filter((c) => c.data >= ini).map((c) => ({ Data: dmy(c.data), Hora: hora(c.criado_em), Operadora: nome(c.operadora), Unidade: locNome(c.local), Tipo: TIPOC[c.tipo], Situação: c.status === "ativa" ? "ativa" : "cancelada: " + (c.motivo || ""), ...Object.fromEntries(CED.map((v) => ["R$ " + fmt(v), (c.cedulas || {})[chave(v)] || 0])), Total: +c.total, Obs: c.obs || "" }));
          const movs = ms.map((m) => ({ Data: dmy(m.data), Hora: hora(m.criado_em), Tipo: m.tipo === "sangria" ? "Sangria" : "Suprimento", Operadora: nome(m.operadora), Unidade: locNome(m.local), Valor: +m.valor, Situação: m.status, "Resolvido por": m.resolvido_por ? nome(m.resolvido_por) : "", Motivo: m.motivo || "", Obs: m.obs || "" }));
          const wb = XLSX.utils.book_new();
          XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(resumo.length ? resumo : [{ Aviso: "Nenhum caixa no período" }]), "Resumo por caixa");
          XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(contagens.length ? contagens : [{ Aviso: "Nenhuma contagem" }]), "Contagens");
          XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(movs.length ? movs : [{ Aviso: "Nenhuma sangria ou suprimento" }]), "Sangrias e suprimentos");
          XLSX.writeFile(wb, `Caixa ${lc ? locNome(lc) + " " : ""}${dmy(ini).replaceAll("/", "-")} a ${dmy(fim).replaceAll("/", "-")}.xlsx`);
        } });
    };
  }
  // outra pessoa mudou algo (aviso em tempo real): recarrega esta tela sem perder filtros
  let tRec = null; const recarregar = () => { if (!main.isConnected) return document.removeEventListener("os-mudou", recarregar); clearTimeout(tRec); tRec = setTimeout(() => { if (main.isConnected && !document.querySelector(".modal")) carregar(); }, 800); };
  document.addEventListener("os-mudou", recarregar);
  await carregar();
}
