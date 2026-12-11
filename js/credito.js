// Solicitações de Análise de Crédito (SQL 24). Quem tem o módulo "credito" em "Ver" abre e acompanha só as próprias;
// "Ver e lançar" (financeiro) vê todas, edita, marca as etapas e cuida da lista de vendedores.
// Dados pessoais do titular MEI ficam em outra tabela e só são lidos ao abrir a solicitação.
import { sb, ctx, VER_COMO, podeVer, podeEditar } from "./app.js?v=20261211141115";
import { $, esc, fmt, brl, parse, ymd, dmy, when } from "./util.js?v=20261211141115";

const CICLOS = ["Semanal", "Quinzenal", "Mensal", "Atacado"];
const CIVIL = ["Solteiro(a)", "Casado(a)", "Divorciado(a)", "Viúvo(a)", "Separado(a) judicialmente", "União estável"];
const UFS = ["AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO"];
const ETAPAS = ["Análise de crédito realizada", "Contrato emitido", "Contrato assinado", "Cadastro e limite atualizados no sistema", "Cliente liberado para compras"];
const ST = { pendente: "Pendente", andamento: "Em andamento", concluida: "Concluída" };
const STC = { pendente: "warn", andamento: "", concluida: "ok" };

export const veCredito = () => ctx.perfil.admin || podeVer("credito");
const editor = () => !VER_COMO && (ctx.perfil.admin || podeEditar("credito"));

// ---------- máscaras e validações ----------
const so = (s) => String(s || "").replace(/\D/g, "");
const mCnpj = (v) => so(v).slice(0, 14).replace(/^(\d{2})(\d)/, "$1.$2").replace(/^(\d{2})\.(\d{3})(\d)/, "$1.$2.$3").replace(/\.(\d{3})(\d)/, ".$1/$2").replace(/(\d{4})(\d)/, "$1-$2");
const mCpf = (v) => so(v).slice(0, 11).replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d{1,2})$/, "$1-$2");
const mTel = (v) => so(v).slice(0, 11).replace(/^(\d{2})(\d)/, "($1) $2").replace(/(\d{5})(\d)/, "$1-$2");
const mCep = (v) => so(v).slice(0, 8).replace(/(\d{5})(\d)/, "$1-$2");
function cnpjOk(c) {
  c = so(c); if (c.length !== 14 || /^(\d)\1+$/.test(c)) return false;
  const dv = (n) => { const p = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; const s = p.reduce((a, w, i) => a + +c[i] * w, 0) % 11; return s < 2 ? 0 : 11 - s; };
  return dv(12) === +c[12] && dv(13) === +c[13];
}
function cpfOk(c) {
  c = so(c); if (c.length !== 11 || /^(\d)\1+$/.test(c)) return false;
  const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += +c[i] * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === +c[9] && dv(10) === +c[10];
}
const limpaErro = (e) => { const t = e?.message || String(e); if (/row-level security/i.test(t)) return "Você não tem permissão para isso."; if (/cnpj_check/.test(t)) return "CNPJ inválido."; if (/cpf/.test(t) && /check/.test(t)) return "CPF inválido."; return t.replace(/^.*?ERROR:\s*/i, ""); };

export async function telaCredito(main) {
  let L = [], NOMES = {}, FORMAS = [], VEND = [], ETP = [], DOCS = [];
  const F = { busca: "", per: "todas", ini: "", fim: "", vend: "", ciclo: "", forma: "", st: "", mei: "", docs: "" };
  main.innerHTML = `
<header class="band hero" style="padding-bottom:18px"><div class="wrap">
  <div class="top"><div><h1>Análise de Crédito</h1><div class="mute">Do pedido do comercial até o cliente liberado para compras.</div></div>
    <div class="bar osacts" style="margin:0">${editor() ? '<button id="crVend">Vendedores</button>' : ""}<button class="pri" id="crNova" ${VER_COMO ? 'disabled title="Modo Ver como: somente leitura"' : ""}>+ Nova solicitação</button></div></div>
  <div class="kpis kpis5" id="crKpis"></div>
</div></header>
<section class="band"><div class="wrap card">
  <div class="osfil">
    <input type="search" id="crBusca" placeholder="🔍 Nº, nome fantasia ou CNPJ…" aria-label="Buscar">
    <select id="crPer" aria-label="Período"><option value="todas">Qualquer data</option><option value="mes">Este mês</option><option value="mesant">Mês passado</option><option value="30">Últimos 30 dias</option><option value="outro">Escolher datas…</option></select>
    <span class="dd" id="crDatas" hidden><input type="date" id="crIni" aria-label="De"> até <input type="date" id="crFim" aria-label="Até"></span>
    <select id="crVendF" aria-label="Vendedor"><option value="">Todos os vendedores</option></select>
    <select id="crCiclo" aria-label="Ciclo"><option value="">Todos os ciclos</option>${CICLOS.map((c) => `<option>${c}</option>`).join("")}</select>
    <select id="crForma" aria-label="Forma de pagamento"><option value="">Todas as formas</option></select>
    <select id="crSt" aria-label="Status"><option value="">Todos os status</option>${Object.entries(ST).map(([k, n]) => `<option value="${k}">${n}</option>`).join("")}</select>
    <select id="crMei" aria-label="MEI"><option value="">MEI e não MEI</option><option value="s">Só MEI</option><option value="n">Só não MEI</option></select>
    <select id="crDocs" aria-label="Documentos"><option value="">Com e sem documentos</option><option value="s">Com documentos</option><option value="n">Sem documentos</option></select>
    <button type="button" class="link" id="crLimpa" hidden>limpar filtros</button>
  </div>
  <div class="scroll"><table id="crTab" class="ostab"></table></div><div class="mute" id="crInfo">Carregando…</div>
</div></section>
<div class="ov" id="crOv"><div class="pane crpane" id="crPane" role="dialog" aria-modal="true" aria-labelledby="crPaneT"></div></div>`;

  const nome = (id) => NOMES[id] || "–";
  const forma = (c) => FORMAS.find((f) => f.codigo === c);
  const formaTxt = (c) => { const f = forma(c); return f ? `${f.codigo} · ${f.nome}` : String(c ?? ""); };
  const vend = (id) => (VEND.find((v) => v.id === id) || { nome: "–" }).nome;
  const docsDe = (id, cat) => DOCS.filter((d) => d.solicitacao === id && !d.removido_em && (!cat || d.categoria === cat));

  async function carregar() {
    const [s, n, f, v, e, d] = await Promise.all([
      sb.from("cred_solicitacoes").select("*").order("id", { ascending: false }).limit(3000),
      sb.rpc("nomes_usuarios"), sb.from("cred_formas").select("*").order("ordem"), sb.from("cred_vendedores").select("*").order("nome"),
      sb.from("cred_etapas").select("*"), sb.from("cred_docs").select("id,solicitacao,categoria,removido_em"),
    ]);
    if (s.error) { $("crInfo").textContent = /cred_|does not exist/i.test(s.error.message) ? "Falta rodar o arquivo 24 no Supabase." : s.error.message; return; }
    L = (s.data || []).map((r) => ({ ...r, limite: +r.limite })); for (const r of n.data || []) NOMES[r.id] = r.nome;
    FORMAS = f.data || []; VEND = v.data || []; ETP = e.data || []; DOCS = d.data || [];
    $("crVendF").innerHTML = `<option value="">Todos os vendedores</option>` + VEND.filter((x) => L.some((s) => s.vendedor === x.id)).map((x) => `<option value="${x.id}" ${String(x.id) === F.vend ? "selected" : ""}>${esc(x.nome)}</option>`).join("");
    $("crForma").innerHTML = `<option value="">Todas as formas</option>` + FORMAS.map((x) => `<option value="${x.codigo}" ${String(x.codigo) === F.forma ? "selected" : ""}>${esc(x.codigo + " · " + x.nome)}</option>`).join("");
    if (main.isConnected) render();
  }
  function passa(s) {
    const d = s.criado_em.slice(0, 10), h = new Date();
    if (F.per === "mes" && d < ymd(new Date(h.getFullYear(), h.getMonth(), 1))) return false;
    if (F.per === "mesant" && (d < ymd(new Date(h.getFullYear(), h.getMonth() - 1, 1)) || d >= ymd(new Date(h.getFullYear(), h.getMonth(), 1)))) return false;
    if (F.per === "30") { const x = new Date(); x.setDate(x.getDate() - 29); if (d < ymd(x)) return false; }
    if (F.per === "outro" && ((F.ini && d < F.ini) || (F.fim && d > F.fim))) return false;
    if (F.busca) { const q = F.busca.toLowerCase().trim(), qd = so(q); if (!(String(s.id) === q.replace("#", "") || s.fantasia.toLowerCase().includes(q) || s.razao.toLowerCase().includes(q) || (qd.length >= 3 && s.cnpj.includes(qd)))) return false; }
    if (F.vend && String(s.vendedor) !== F.vend) return false;
    if (F.ciclo && s.ciclo !== F.ciclo) return false;
    if (F.forma && String(s.forma) !== F.forma) return false;
    if (F.st && s.status !== F.st) return false;
    if (F.mei && s.mei !== (F.mei === "s")) return false;
    if (F.docs && (docsDe(s.id).length > 0) !== (F.docs === "s")) return false;
    return true;
  }
  function render() {
    const arr = L.filter(passa);
    const k = (t, v, sub, st) => `<button type="button" class="card kpi kpib" data-st="${st ?? ""}" aria-pressed="${F.st === st}"><div class="mute">${t}</div><div class="num">${v}</div><div class="mute">${sub}</div></button>`;
    const c = (st) => arr.filter((s) => s.status === st).length;
    $("crKpis").innerHTML = k("Total de solicitações", arr.length, "no filtro atual", "") + k("Pendentes", c("pendente"), "nenhuma etapa feita", "pendente") + k("Em andamento", c("andamento"), "etapas em curso", "andamento") + k("Concluídas", c("concluida"), "cliente liberado", "concluida") +
      `<div class="card kpi"><div class="mute">Crédito solicitado</div><div class="num">${brl(arr.reduce((a, s) => a + s.limite, 0))}</div><div class="mute">soma dos limites</div></div>`;
    $("crTab").innerHTML = `<thead><tr><th class="l">Nº</th><th class="l">Data</th><th class="l">Nome fantasia</th><th class="l">CNPJ</th><th class="l">Vendedor</th><th>Limite</th><th class="l">Ciclo</th><th class="l">Forma de pagamento</th><th class="l">Docs</th><th class="l">Progresso</th><th class="l">Status</th></tr></thead><tbody>${
      arr.map((s) => { const pct = s.etapas * 20, dc = docsDe(s.id, "contrato").length, ds = docsDe(s.id, "serasa").length;
        return `<tr class="osrow" data-id="${s.id}" tabindex="0"><td class="l"><b>#${s.id}</b></td><td class="l">${dmy(s.criado_em.slice(0, 10))}</td>
          <td class="l"><b>${esc(s.fantasia)}</b>${s.mei ? ' <span class="tag tp-cartao" style="margin:0">MEI</span>' : ""}</td><td class="l nowrap">${mCnpj(s.cnpj)}</td><td class="l">${esc(vend(s.vendedor))}</td>
          <td><b>${fmt(s.limite)}</b></td><td class="l">${esc(s.ciclo)}</td><td class="l">${esc(formaTxt(s.forma))}</td>
          <td class="l"><span class="dk ${dc ? "on" : ""}" title="${s.mei ? "CCMEI" : "Contrato social"}: ${dc || "nenhum"}">${s.mei ? "CCMEI" : "Contrato"}</span><span class="dk ${ds ? "on" : ""}" title="Serasa: ${ds || "nenhum"}">Serasa</span></td>
          <td class="l"><div class="prog" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Progresso ${pct}%"><i style="width:${pct}%"></i></div><span class="mute">${pct}%</span></td>
          <td class="l"><span class="tag ${STC[s.status]}" style="margin:0">${ST[s.status]}</span></td></tr>`; }).join("") || `<tr><td colspan="11" class="l mute">Nenhuma solicitação${L.length ? " com esses filtros" : " ainda"}.</td></tr>`}</tbody>`;
    $("crInfo").textContent = `${arr.length} solicitação(ões) · ${brl(arr.reduce((a, s) => a + s.limite, 0))} solicitados`;
    $("crLimpa").hidden = !Object.entries(F).some(([key, v]) => (key === "per" ? v !== "todas" : !!v));
  }

  // ---------- filtros ----------
  const bind = (id, key, ev = "onchange") => ($(id)[ev] = () => { F[key] = $(id).value; render(); });
  bind("crBusca", "busca", "oninput"); bind("crVendF", "vend"); bind("crCiclo", "ciclo"); bind("crForma", "forma"); bind("crSt", "st"); bind("crMei", "mei"); bind("crDocs", "docs"); bind("crIni", "ini"); bind("crFim", "fim");
  $("crPer").onchange = () => { F.per = $("crPer").value; $("crDatas").hidden = F.per !== "outro"; render(); };
  $("crLimpa").onclick = () => { Object.assign(F, { busca: "", per: "todas", ini: "", fim: "", vend: "", ciclo: "", forma: "", st: "", mei: "", docs: "" }); for (const id of ["crBusca", "crVendF", "crCiclo", "crForma", "crSt", "crMei", "crDocs", "crIni", "crFim"]) $(id).value = ""; $("crPer").value = "todas"; $("crDatas").hidden = true; render(); };
  $("crKpis").onclick = (e) => { const b = e.target.closest("[data-st]"); if (!b) return; F.st = b.dataset.st; $("crSt").value = F.st; render(); };
  $("crTab").onclick = (e) => { const tr = e.target.closest("tr.osrow"); if (tr) abrir(+tr.dataset.id); };
  $("crTab").onkeydown = (e) => { const tr = e.target.closest("tr.osrow"); if (tr && e.key === "Enter") abrir(+tr.dataset.id); };
  $("crNova").onclick = () => formulario(null, null);
  if ($("crVend")) $("crVend").onclick = vendedores;

  // ---------- detalhe ----------
  async function abrir(id) {
    const s = L.find((x) => x.id === id); if (!s) return;
    $("crOv").classList.add("on"); $("crPane").innerHTML = `<p class="mute">Carregando #${id}…</p>`;
    const [t, dc, ob, hi] = await Promise.all([
      s.mei ? sb.from("cred_titular").select("*").eq("solicitacao", id).maybeSingle() : Promise.resolve({ data: null }),
      sb.from("cred_docs").select("*").eq("solicitacao", id).order("id"), sb.from("cred_obs").select("*").eq("solicitacao", id).order("id"),
      sb.from("cred_historico").select("*").eq("solicitacao", id).order("id"),
    ]);
    const tit = t.data, docs = dc.data || [], ed = editor(), podeEd = !VER_COMO && (ed || (s.criado_por === ctx.user.id && s.etapas === 0));
    const etp = (n) => ETP.find((x) => x.solicitacao === id && x.etapa === n && x.em);
    const campo = (r, v) => `<div><div class="mute">${r}</div><div>${v || "–"}</div></div>`;
    const docBloco = (cat, titulo) => { const ds = docs.filter((d) => d.categoria === cat && !d.removido_em); const podeAnexar = !VER_COMO && (cat === "contrato" || ed || s.criado_por === ctx.user.id);
      return `<div class="crdoc ${ds.length ? "tem" : ""}"><div class="ahead"><h4>${ds.length ? "✔" : "○"} ${titulo} <span class="mute">(${ds.length})</span></h4>${podeAnexar ? `<label class="up"><input type="file" data-up="${cat}" multiple accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" hidden><span>+ Anexar</span></label>` : ""}</div>
        ${ds.map((d) => `<div class="anx"><span>📄 ${esc(d.nome)}</span><span class="mute">${esc(nome(d.por))} · ${when(d.em)}</span><span class="bar" style="margin:0"><button class="link" data-ver="${esc(d.caminho)}">ver</button><button class="link" data-baixar="${esc(d.caminho)}" data-nome="${esc(d.nome)}">baixar</button>${!VER_COMO && (ed || (d.por === ctx.user.id && podeEd)) ? `<label class="link up2"><input type="file" data-subst="${d.id}" data-cat="${cat}" accept=".pdf,.jpg,.jpeg,.png" hidden>substituir</label><button class="link" data-del="${d.id}">excluir</button>` : ""}</span></div>`).join("") || '<p class="mute" style="margin:4px 0">Nenhum documento.</p>'}</div>`; };
    const ACAO = { criou: "Abriu a solicitação", editou: "Editou", titular: "Titular MEI", anexou: "Anexou", removeu: "Excluiu documento", observou: "Observação", marcou: "Marcou etapa", desmarcou: "Desmarcou etapa" };
    $("crPane").innerHTML = `
      <div class="ahead"><div><div class="mute">Aberta por ${esc(nome(s.criado_por))} em ${when(s.criado_em)}</div><h2 id="crPaneT" style="margin:2px 0">#${s.id} · ${esc(s.fantasia)} ${s.mei ? '<span class="tag tp-cartao">MEI</span>' : ""}</h2></div><button id="crFecha" aria-label="Fechar">✕</button></div>
      <div class="bar" style="margin-top:6px"><span class="tag ${STC[s.status]}" style="margin:0">${ST[s.status]}</span>${podeEd ? '<button id="crEditar">Editar dados</button>' : ""}${s.mei && tit ? '<button id="crCopiar">📋 Copiar dados para contrato</button>' : ""}</div>
      <div class="card" style="margin-top:12px"><h3>Identificação da empresa</h3><div class="osgrid">${campo("Nome fantasia", esc(s.fantasia))}${campo("Razão social", esc(s.razao))}${campo("CNPJ", mCnpj(s.cnpj))}${campo("WhatsApp", `<a href="https://wa.me/55${s.whatsapp}" target="_blank" rel="noopener noreferrer">${mTel(s.whatsapp)}</a>`)}${campo("E-mail", `<a href="mailto:${esc(s.email)}">${esc(s.email)}</a>`)}</div></div>
      ${s.mei ? `<div class="card" style="margin-top:12px"><h3>Dados pessoais do titular</h3>${tit ? `<div class="osgrid">${campo("Nome", esc(tit.nome))}${campo("Nacionalidade", esc(tit.nacionalidade))}${campo("Estado civil", esc(tit.estado_civil))}${campo(tit.doc_tipo, esc(tit.doc_numero))}${campo("CPF", mCpf(tit.cpf))}${campo("Endereço", `${esc(tit.logradouro)}, ${esc(tit.numero)}${tit.complemento ? " – " + esc(tit.complemento) : ""}<br>${esc(tit.bairro)} · ${esc(tit.cidade)}/${tit.uf} · CEP ${mCep(tit.cep)}`)}</div>` : '<p class="mute">Dados do titular não preenchidos.</p>'}</div>` : ""}
      <div class="card" style="margin-top:12px"><h3>Condições comerciais</h3><div class="osgrid">${campo("Limite solicitado", `<b>${brl(s.limite)}</b>`)}${campo("Ciclo de compra", esc(s.ciclo))}${campo("Forma de pagamento", esc(formaTxt(s.forma)))}${campo("Vendedor", esc(vend(s.vendedor)))}</div></div>
      <div class="card" style="margin-top:12px"><h3>Documentos e anexos</h3><div class="crdocs">${docBloco("contrato", s.mei ? "CCMEI" : "Contrato social")}${docBloco("serasa", "Análise de crédito (Serasa)")}</div><div class="msg" id="crDMsg"></div></div>
      <div class="card" style="margin-top:12px"><div class="ahead"><h3>Etapas do processo</h3><span class="mute">${s.etapas * 20}%</span></div><div class="prog big"><i style="width:${s.etapas * 20}%"></i></div>
        <ul class="crchk">${ETAPAS.map((n, i) => { const e = etp(i + 1), bloq = i === 4 && !e && [1, 2, 3, 4].some((k) => !etp(k)); return `<li class="${e ? "on" : ""}"><label><input type="checkbox" data-et="${i + 1}" ${e ? "checked" : ""} ${!ed || bloq ? "disabled" : ""}> ${n}</label><span class="mute">${e ? `${esc(nome(e.por))} · ${when(e.em)}` : bloq ? "depois das 4 etapas anteriores" : ""}</span></li>`; }).join("")}</ul>
        ${ed ? "" : '<p class="mute" style="margin:6px 0 0">As etapas são marcadas pelo financeiro.</p>'}<div class="msg" id="crEMsg"></div></div>
      <div class="card" style="margin-top:12px"><h3>Observações</h3><ul class="oshist">${(ob.data || []).map((o) => `<li><b>${esc(nome(o.por))}</b> <span class="mute">${when(o.em)}</span><div style="white-space:pre-wrap">${esc(o.texto)}</div></li>`).join("") || '<li class="mute">Nenhuma observação.</li>'}</ul>
        ${VER_COMO ? "" : `<form id="crObs" class="crobs"><textarea id="crObsT" rows="2" maxlength="3000" placeholder="Nova observação (particularidades do cliente, combinados…)" required></textarea><button>Adicionar observação</button></form>`}</div>
      <details class="card" style="margin-top:12px"><summary><b>Histórico de alterações</b> <span class="mute">(${(hi.data || []).length})</span></summary><ul class="oshist">${(hi.data || []).map((h) => `<li><b>${esc(ACAO[h.acao] || h.acao)}</b> <span class="mute">${esc(nome(h.por))} · ${when(h.em)}</span>${h.texto ? `<div>${esc(h.texto)}</div>` : ""}</li>`).join("")}</ul></details>`;
    const fechar = () => { $("crOv").classList.remove("on"); document.removeEventListener("keydown", escF); };
    const escF = (e) => { if (e.key === "Escape" && !document.querySelector(".modal")) fechar(); };
    document.addEventListener("keydown", escF);
    $("crFecha").onclick = fechar; $("crOv").onclick = (e) => { if (e.target === $("crOv")) fechar(); }; $("crFecha").focus();
    const msg = (id2, t, err) => { $(id2).className = "msg" + (err ? " err" : ""); $(id2).textContent = t; };
    const reabre = async () => { await carregar(); abrir(id); };
    if ($("crEditar")) $("crEditar").onclick = () => { fechar(); formulario(s, tit); };
    if ($("crCopiar")) $("crCopiar").onclick = async () => {
      const txt = `Sr(a). ${tit.nome.toUpperCase()}, ${tit.nacionalidade.toLowerCase()}, ${tit.estado_civil.toLowerCase()}, portador(a) do ${tit.doc_tipo} nº ${tit.doc_tipo === "CNH" ? tit.doc_numero : tit.doc_numero.toUpperCase()}, inscrito(a) no CPF sob o nº ${mCpf(tit.cpf)}, residente e domiciliado(a) à ${tit.logradouro}, nº ${tit.numero}${tit.complemento ? ", " + tit.complemento : ""}, bairro ${tit.bairro}, ${tit.cidade}/${tit.uf}, CEP: ${mCep(tit.cep)}.`;
      try { await navigator.clipboard.writeText(txt); $("crCopiar").textContent = "✔ Copiado"; setTimeout(() => $("crCopiar") && ($("crCopiar").textContent = "📋 Copiar dados para contrato"), 2500); } catch { prompt("Copie o texto abaixo:", txt); }
    };
    $("crPane").onchange = async (e) => {
      const i = e.target;
      if (i.dataset.et) { i.disabled = true; const { error } = await sb.rpc("cred_marcar", { p_id: id, p_etapa: +i.dataset.et, p_feito: i.checked }); if (error) { i.checked = !i.checked; i.disabled = false; return msg("crEMsg", limpaErro(error), true); } return reabre(); }
      if (i.dataset.up) { msg("crDMsg", "Enviando…"); try { await enviarDocs(id, i.dataset.up, [...i.files]); } catch (err) { return msg("crDMsg", err.message, true); } return reabre(); }
      if (i.dataset.subst) { msg("crDMsg", "Substituindo…"); try { await enviarDocs(id, i.dataset.cat, [...i.files]); const { error } = await sb.rpc("cred_remover_doc", { p_doc: +i.dataset.subst }); if (error) throw new Error(limpaErro(error)); } catch (err) { return msg("crDMsg", err.message, true); } return reabre(); }
    };
    $("crPane").onclick = async (e) => {
      const b = e.target.closest("button"); if (!b) return;
      if (b.dataset.ver || b.dataset.baixar) { const { data, error } = await sb.storage.from("cred-docs").createSignedUrl(b.dataset.ver || b.dataset.baixar, 300, b.dataset.baixar ? { download: b.dataset.nome } : undefined); if (error) return msg("crDMsg", error.message, true); return window.open(data.signedUrl, "_blank", "noopener"); }
      if (b.dataset.del) { if (!confirm("Excluir este documento? Ele sai da lista, mas o registro fica no histórico.")) return; const { error } = await sb.rpc("cred_remover_doc", { p_doc: +b.dataset.del }); if (error) return msg("crDMsg", limpaErro(error), true); return reabre(); }
    };
    if ($("crObs")) $("crObs").onsubmit = async (e) => { e.preventDefault(); const t = $("crObsT").value.trim(); if (!t) return; const { error } = await sb.from("cred_obs").insert({ solicitacao: id, texto: t, por: ctx.user.id }); if (error) return alert(limpaErro(error)); reabre(); };
  }
  async function enviarDocs(id, cat, arqs) {
    for (const f of arqs) {
      if (!/\.(pdf|jpe?g|png)$/i.test(f.name)) throw new Error(`${f.name}: envie PDF, JPG ou PNG.`);
      if (f.size > 15 * 1024 * 1024) throw new Error(`${f.name}: arquivo maior que 15 MB.`);
      const cam = `${id}/${cat}/${Date.now()}-${f.name.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w.-]+/g, "_").slice(-70)}`;
      const tipo = f.type || (/\.pdf$/i.test(f.name) ? "application/pdf" : /\.png$/i.test(f.name) ? "image/png" : "image/jpeg");
      const up = await sb.storage.from("cred-docs").upload(cam, f, { contentType: tipo }); if (up.error) throw new Error(up.error.message);
      const { error } = await sb.from("cred_docs").insert({ solicitacao: id, categoria: cat, caminho: cam, nome: f.name, por: ctx.user.id }); if (error) throw new Error(limpaErro(error));
    }
  }

  // ---------- nova / editar ----------
  function formulario(s, tit) {
    const ed = !!s, m = document.createElement("div"); m.className = "modal"; document.body.appendChild(m);
    const v = (x) => esc(x ?? "");
    const vAtivos = VEND.filter((x) => x.ativo || x.id === s?.vendedor);
    m.innerHTML = `<form class="card osmodal crform" novalidate><h2>${ed ? `Editar solicitação #${s.id}` : "Nova solicitação de análise de crédito"}</h2>
      <fieldset><legend>Identificação da empresa</legend><div class="osform2">
        <label class="full"><span>Nome fantasia</span><input id="fFan" required value="${v(s?.fantasia)}"></label>
        <label><span>CNPJ</span><input id="fCnpj" inputmode="numeric" required placeholder="00.000.000/0000-00" value="${s ? mCnpj(s.cnpj) : ""}"><small id="fCnpjM"></small></label>
        <label><span>Razão social</span><input id="fRaz" required value="${v(s?.razao)}"></label>
        <label><span>Contato WhatsApp</span><input id="fTel" inputmode="numeric" required placeholder="(00) 00000-0000" value="${s ? mTel(s.whatsapp) : ""}"></label>
        <label><span>E-mail</span><input id="fMail" type="email" required value="${v(s?.email)}"></label>
        <label class="chk full"><input type="checkbox" id="fMei" ${s?.mei ? "checked" : ""}> Cliente MEI – Microempreendedor Individual</label></div></fieldset>
      <fieldset id="fTit" ${s?.mei ? "" : "hidden"}><legend>Dados pessoais do titular</legend><div class="osform2">
        <label class="full"><span>Nome completo do titular</span><input id="tNome" value="${v(tit?.nome)}"></label>
        <label><span>Nacionalidade</span><input id="tNac" value="${v(tit?.nacionalidade || "Brasileira")}"></label>
        <label><span>Estado civil</span><select id="tCivil"><option value="">Selecione</option>${CIVIL.map((c) => `<option ${tit?.estado_civil === c ? "selected" : ""}>${c}</option>`).join("")}</select></label>
        <label><span>Tipo de documento</span><select id="tDocT"><option ${tit?.doc_tipo === "RG" ? "selected" : ""}>RG</option><option ${tit?.doc_tipo === "CNH" ? "selected" : ""}>CNH</option></select></label>
        <label><span>Número do documento</span><input id="tDocN" value="${v(tit?.doc_numero)}"></label>
        <label><span>CPF</span><input id="tCpf" inputmode="numeric" placeholder="000.000.000-00" value="${tit ? mCpf(tit.cpf) : ""}"></label>
        <label><span>CEP</span><input id="tCep" inputmode="numeric" placeholder="00000-000" value="${tit ? mCep(tit.cep) : ""}"><small id="tCepM"></small></label>
        <label class="full"><span>Logradouro</span><input id="tLog" value="${v(tit?.logradouro)}"></label>
        <label><span>Número</span><input id="tNum" placeholder="ou S/N" value="${v(tit?.numero)}"></label>
        <label><span>Complemento <span class="mute">(opcional)</span></span><input id="tComp" value="${v(tit?.complemento)}"></label>
        <label><span>Bairro</span><input id="tBai" value="${v(tit?.bairro)}"></label>
        <label><span>Cidade</span><input id="tCid" value="${v(tit?.cidade)}"></label>
        <label><span>Estado</span><select id="tUf"><option value="">UF</option>${UFS.map((u) => `<option ${tit?.uf === u ? "selected" : ""}>${u}</option>`).join("")}</select></label></div></fieldset>
      <fieldset><legend>Condições comerciais</legend><div class="osform2">
        <label><span>Limite solicitado (R$)</span><input id="fLim" inputmode="decimal" required placeholder="0,00" value="${s ? fmt(s.limite) : ""}"></label>
        <label><span>Ciclo de compra</span><select id="fCiclo" required><option value="">Selecione</option>${CICLOS.map((c) => `<option ${s?.ciclo === c ? "selected" : ""}>${c}</option>`).join("")}</select></label>
        <label class="full"><span>Forma de pagamento <span class="mute">(digite para pesquisar)</span></span><input id="fForma" list="dlFormas" required autocomplete="off" placeholder="ex.: 30 DIAS" value="${s ? v(formaTxt(s.forma)) : ""}"></label>
        <datalist id="dlFormas">${FORMAS.map((f) => `<option value="${esc(f.codigo + " · " + f.nome)}">${esc(f.fechamento)}</option>`).join("")}</datalist>
        <label class="full"><span>Vendedor <span class="mute">(digite para pesquisar)</span></span><input id="fVend" list="dlVend" required autocomplete="off" value="${s ? v(vend(s.vendedor)) : ""}"></label>
        <datalist id="dlVend">${vAtivos.map((x) => `<option value="${esc(x.nome)}"></option>`).join("")}</datalist></div>
        ${vAtivos.length ? "" : '<p class="msg err">Nenhum vendedor cadastrado ainda. Peça ao financeiro para cadastrar em "Vendedores".</p>'}</fieldset>
      ${ed ? "" : `<fieldset><legend>Documentos <span class="mute">(pode anexar depois)</span></legend><div class="osform2">
        <label><span id="fDocCL">Contrato social</span><input type="file" id="fDocC" multiple accept=".pdf,.jpg,.jpeg,.png"></label>
        <label><span>Análise de crédito (Serasa)</span><input type="file" id="fDocS" multiple accept=".pdf,.jpg,.jpeg,.png"></label></div></fieldset>`}
      <div class="msg" id="fAviso"></div>
      <div class="bar" style="margin:0"><button class="pri" id="fOk">${ed ? "Salvar" : "Abrir solicitação"}</button><button type="button" id="fCanc">Cancelar</button></div><div class="msg" id="fMsg"></div></form>`;
    const q = (id) => m.querySelector("#" + id);
    const masc = (id, f) => { q(id).addEventListener("input", () => { const p = q(id).selectionStart, a = q(id).value.length; q(id).value = f(q(id).value); const d = q(id).value.length - a; try { q(id).setSelectionRange(p + d, p + d); } catch {} }); };
    masc("fCnpj", mCnpj); masc("fTel", mTel); masc("tCpf", mCpf); masc("tCep", mCep);
    q("tDocN").addEventListener("input", () => { if (q("tDocT").value === "CNH") q("tDocN").value = so(q("tDocN").value).slice(0, 11); });
    q("tDocT").onchange = () => { if (q("tDocT").value === "CNH") q("tDocN").value = so(q("tDocN").value).slice(0, 11); };
    q("tNum").addEventListener("input", () => { q("tNum").value = q("tNum").value.toUpperCase().replace(/^SN$/, "S/N"); });
    q("fMei").onchange = () => { q("fTit").hidden = !q("fMei").checked; if (q("fDocCL")) q("fDocCL").textContent = q("fMei").checked ? "CCMEI" : "Contrato social"; };
    if (q("fDocCL") && s?.mei) q("fDocCL").textContent = "CCMEI";
    q("fCanc").onclick = () => m.remove();
    // CNPJ: valida e avisa se já há outra solicitação em aberto para ele
    const checaCnpj = async () => {
      const c = so(q("fCnpj").value); q("fCnpjM").textContent = ""; q("fAviso").textContent = ""; q("fAviso").className = "msg";
      if (c.length < 14) return; if (!cnpjOk(c)) { q("fCnpjM").textContent = "CNPJ inválido"; q("fCnpjM").className = "neg"; return; }
      q("fCnpjM").textContent = "✓ válido"; q("fCnpjM").className = "pos";
      const { data } = await sb.rpc("cred_duplicadas", { p_cnpj: c, p_id: s?.id ?? null });
      if (data?.length) { q("fAviso").className = "msg err"; q("fAviso").textContent = `Atenção: já existe solicitação em aberto para este CNPJ (${data.map((d) => `#${d.id} · ${ST[d.status]}`).join(", ")}). Confira antes de abrir outra.`; }
    };
    q("fCnpj").addEventListener("input", () => { if (so(q("fCnpj").value).length === 14) checaCnpj(); });
    if (s) checaCnpj();
    // CEP → ViaCEP (dá para corrigir depois)
    q("tCep").addEventListener("input", async () => {
      const c = so(q("tCep").value); if (c.length !== 8) return; q("tCepM").textContent = "buscando…";
      try { const r = await (await fetch(`https://viacep.com.br/ws/${c}/json/`)).json(); if (r.erro) { q("tCepM").textContent = "CEP não encontrado: preencha à mão"; return; }
        q("tLog").value = r.logradouro || q("tLog").value; q("tBai").value = r.bairro || q("tBai").value; q("tCid").value = r.localidade || q("tCid").value; if (r.uf) q("tUf").value = r.uf; if (r.complemento && !q("tComp").value) q("tComp").value = r.complemento;
        q("tCepM").textContent = "✓ endereço preenchido (confira)"; q("tNum").focus();
      } catch { q("tCepM").textContent = "não consegui consultar o CEP: preencha à mão"; }
    });
    m.querySelector("form").onsubmit = async (e) => {
      e.preventDefault(); const erro = (t, foco) => { q("fMsg").className = "msg err"; q("fMsg").textContent = t; if (foco) q(foco).focus(); };
      for (const x of m.querySelectorAll(".bad")) x.classList.remove("bad");
      const marca = (id) => q(id).classList.add("bad");
      const r = { fantasia: q("fFan").value.trim(), cnpj: so(q("fCnpj").value), razao: q("fRaz").value.trim(), whatsapp: so(q("fTel").value), email: q("fMail").value.trim().toLowerCase(), mei: q("fMei").checked, limite: parse(q("fLim").value), ciclo: q("fCiclo").value };
      const fo = FORMAS.find((f) => `${f.codigo} · ${f.nome}` === q("fForma").value.trim()), ve = vAtivos.find((x) => x.nome === q("fVend").value.trim());
      if (r.fantasia.length < 2) { marca("fFan"); return erro("Informe o nome fantasia.", "fFan"); }
      if (!cnpjOk(r.cnpj)) { marca("fCnpj"); return erro("CNPJ inválido.", "fCnpj"); }
      if (r.razao.length < 2) { marca("fRaz"); return erro("Informe a razão social.", "fRaz"); }
      if (r.whatsapp.length !== 11) { marca("fTel"); return erro("WhatsApp precisa ter DDD + 9 dígitos (11 números).", "fTel"); }
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r.email)) { marca("fMail"); return erro("E-mail inválido.", "fMail"); }
      let t = null;
      if (r.mei) {
        t = { nome: q("tNome").value.trim(), nacionalidade: q("tNac").value.trim() || "Brasileira", estado_civil: q("tCivil").value, doc_tipo: q("tDocT").value, doc_numero: q("tDocN").value.trim(), cpf: so(q("tCpf").value), cep: so(q("tCep").value), logradouro: q("tLog").value.trim(), numero: q("tNum").value.trim().toUpperCase(), complemento: q("tComp").value.trim() || null, bairro: q("tBai").value.trim(), cidade: q("tCid").value.trim(), uf: q("tUf").value };
        const falta = [["tNome", t.nome.length >= 3, "nome completo do titular"], ["tCivil", t.estado_civil, "estado civil"], ["tDocN", t.doc_numero.length >= 3 && (t.doc_tipo !== "CNH" || /^\d{11}$/.test(t.doc_numero)), t.doc_tipo === "CNH" ? "CNH (11 números)" : "número do RG"], ["tCpf", cpfOk(t.cpf), "CPF válido"], ["tCep", t.cep.length === 8, "CEP"], ["tLog", t.logradouro, "logradouro"], ["tNum", /^(\d+[A-Z]?|S\/N)$/.test(t.numero), "número (ou S/N)"], ["tBai", t.bairro, "bairro"], ["tCid", t.cidade, "cidade"], ["tUf", t.uf, "estado"]].find((x) => !x[1]);
        if (falta) { marca(falta[0]); return erro(`Cliente MEI: informe o ${falta[2]}.`, falta[0]); }
      }
      if (!(r.limite > 0)) { marca("fLim"); return erro("Informe o limite solicitado.", "fLim"); }
      if (!r.ciclo) { marca("fCiclo"); return erro("Escolha o ciclo de compra.", "fCiclo"); }
      if (!fo) { marca("fForma"); return erro("Escolha uma forma de pagamento da lista.", "fForma"); }
      if (!ve) { marca("fVend"); return erro("Escolha um vendedor da lista.", "fVend"); }
      r.forma = fo.codigo; r.vendedor = ve.id;
      if (!ed) { const { data: dup } = await sb.rpc("cred_duplicadas", { p_cnpj: r.cnpj, p_id: null }); if (dup?.length && !confirm(`Já existe solicitação em aberto para este CNPJ (${dup.map((d) => "#" + d.id).join(", ")}). Abrir outra mesmo assim?`)) return; }
      q("fOk").disabled = true; q("fMsg").className = "msg"; q("fMsg").textContent = "Salvando…";
      let id = s?.id;
      if (ed) { const { error } = await sb.from("cred_solicitacoes").update(r).eq("id", id); if (error) { q("fOk").disabled = false; return erro(limpaErro(error)); } }
      else { const { data, error } = await sb.from("cred_solicitacoes").insert({ ...r, criado_por: ctx.user.id }).select("id").single(); if (error) { q("fOk").disabled = false; return erro(limpaErro(error)); } id = data.id; }
      if (t) { const { error } = await sb.from("cred_titular").upsert({ solicitacao: id, ...t }); if (error) { q("fOk").disabled = false; return erro(`Solicitação #${id} salva, mas os dados do titular não: ${limpaErro(error)}`); } }
      else if (ed && tit) await sb.from("cred_titular").delete().eq("solicitacao", id);
      if (!ed) { try { await enviarDocs(id, "contrato", [...q("fDocC").files]); await enviarDocs(id, "serasa", [...q("fDocS").files]); } catch (err) { alert(`A solicitação #${id} foi aberta, mas um documento falhou: ${err.message}. Anexe de novo pela solicitação.`); } }
      m.remove(); await carregar(); abrir(id);
    };
    q("fFan").focus();
  }

  // ---------- vendedores (financeiro) ----------
  function vendedores() {
    const m = document.createElement("div"); m.className = "modal"; document.body.appendChild(m);
    const desenha = () => { m.innerHTML = `<div class="card osmodal"><div class="ahead"><h2>Vendedores</h2><button id="vFecha" aria-label="Fechar">✕</button></div>
      <p class="mute">Lista usada no campo Vendedor das solicitações. Quem sai da empresa fica inativo (não aparece mais para escolher, mas continua nas solicitações antigas).</p>
      <form class="bar" id="vNovo"><input id="vNome" placeholder="Nome do vendedor" required style="flex:1"><input id="vCod" placeholder="Cód. Volpe (opcional)" style="width:170px"><button class="pri">Adicionar</button></form><div class="msg" id="vMsg"></div>
      <div class="scroll"><table class="nosort"><thead><tr><th class="l">Nome</th><th class="l">Cód. Volpe</th><th class="l">Situação</th><th></th></tr></thead><tbody>${VEND.map((x) => `<tr><td class="l">${esc(x.nome)}</td><td class="l">${esc(x.codigo_volpe || "")}</td><td class="l">${x.ativo ? '<span class="tag ok">ativo</span>' : '<span class="tag">inativo</span>'}</td><td><button class="link" data-vat="${x.id}">${x.ativo ? "inativar" : "reativar"}</button></td></tr>`).join("") || '<tr><td colspan="4" class="mute l">Nenhum vendedor.</td></tr>'}</tbody></table></div></div>`;
      m.querySelector("#vFecha").onclick = () => m.remove(); m.querySelector("#vNome").focus();
      m.querySelector("#vNovo").onsubmit = async (e) => { e.preventDefault(); const { error } = await sb.from("cred_vendedores").insert({ nome: m.querySelector("#vNome").value.trim().toUpperCase(), codigo_volpe: m.querySelector("#vCod").value.trim() || null }); if (error) { const t = m.querySelector("#vMsg"); t.className = "msg err"; t.textContent = /unique|duplicate/i.test(error.message) ? "Este vendedor já está na lista." : limpaErro(error); return; } await carregar(); desenha(); };
      m.onclick = async (e) => { const b = e.target.closest("[data-vat]"); if (!b) return; const x = VEND.find((y) => y.id === +b.dataset.vat); const { error } = await sb.from("cred_vendedores").update({ ativo: !x.ativo }).eq("id", x.id); if (error) return alert(limpaErro(error)); await carregar(); desenha(); };
    };
    desenha();
  }

  let tRec = null; const recarregar = () => { if (!main.isConnected) return document.removeEventListener("os-mudou", recarregar); clearTimeout(tRec); tRec = setTimeout(() => { if (main.isConnected && !document.querySelector(".modal")) carregar(); }, 800); };
  document.addEventListener("os-mudou", recarregar);
  await carregar();
  const pedido = new URLSearchParams(location.hash.split("?")[1] || "").get("id"); if (pedido) abrir(+pedido);
}
