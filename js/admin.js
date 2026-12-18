import { sb, ctx, VER_COMO } from "./app.js?v=20261218162257";
import { EMP, MODULOS, SUPABASE_URL } from "./config.js?v=20261218162257";
import { $, esc, when, senhaAleatoria, ymd, dmy, fmt, parse } from "./util.js?v=20261218162257";

async function chamar(corpo) {
  if (VER_COMO) throw new Error('Modo "Ver como": somente leitura. Volte para o seu acesso para alterar usuários.');
  const { data: { session } } = await sb.auth.getSession();
  const r = await fetch(SUPABASE_URL + "/functions/v1/usuarios", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + session.access_token }, body: JSON.stringify(corpo) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.erro || "Erro " + r.status);
  return j;
}

// setores só organizam a lista (não dão acesso)
const SETORES = ["Diretoria", "Financeiro", "Atendimento", "Gerentes", "Operadores de caixa", "Outros"];

export async function telaAdmin(main) {
  main.innerHTML = `
<section class="band"><div class="wrap">
  <h1 style="color:var(--navy)">Administração</h1>
  <p class="mute">Crie os acessos e defina, para cada pessoa, quais módulos e empresas ela vê e onde pode lançar. As regras valem no próprio banco de dados: o que não estiver liberado não chega ao navegador da pessoa.</p>
  <div class="card" style="margin-top:16px">
    <h2>Novo acesso</h2>
    <div class="mute">A pessoa entra com o e-mail e a senha provisória abaixo e, no primeiro acesso, o sistema pede uma senha nova. Passe a senha provisória pessoalmente ou por mensagem direta.</div>
    <form class="ufrm" id="fNovo">
      <label>Nome<input id="nNome" required></label>
      <label>E-mail<input id="nEmail" type="email" required></label>
      <label>Senha provisória<input id="nSenha" required minlength="8"></label>
      <label>Setor<select id="nSetor">${SETORES.map((x) => `<option>${x}</option>`).join("")}</select></label>
      <label class="chk"><input type="checkbox" id="nAdmin"> Administrador</label>
      <button class="pri">Criar acesso</button>
    </form>
    <div class="msg" id="nMsg"></div>
  </div>
  <div class="card" style="margin-top:16px" id="alcCard"><h2>Alçadas de aprovação das Solicitações (OS)</h2><div class="mute">Carregando…</div></div>
  <div id="uConf"></div>
  <div class="card ulist" style="margin-top:16px"><h2>Pessoas com acesso</h2><div id="uLista" class="mute">Carregando…</div></div>
  <div class="card" style="margin-top:16px"><h2>Atualizações do Volpe</h2><div class="mute">Últimas cópias de dados do banco do Volpe para o sistema.</div><div class="scroll"><table id="tSync"></table></div></div>
</div></section>`;
  $("nSenha").value = senhaAleatoria();

  let U = [], P = [], PAP = [], LOC = [], semOS = false;
  async function carregar() {
    const [u, p, s, pa, lo] = await Promise.all([
      sb.from("usuarios").select("*").order("nome"),
      sb.from("permissoes").select("*"),
      sb.from("sincronizacoes").select("*").order("em", { ascending: false }).limit(12),
      sb.from("os_papeis").select("*").order("criado_em"),
      sb.from("os_locais").select("*").order("ordem"),
    ]);
    U = u.data || []; P = p.data || []; PAP = pa.data || []; LOC = lo.data || []; semOS = !!lo.error;
    renderLista(); renderAlcadas();
    $("tSync").innerHTML = `<thead><tr><th>Quando</th><th class="l">Dados</th><th>Linhas</th><th class="l">Situação</th></tr></thead><tbody>` +
      (s.data || []).map((r) => `<tr><td>${when(r.em)}</td><td class="l">${r.tabela === "titulos_pagar" ? "Títulos a pagar" : r.tabela === "caixas_internos" ? "Caixas internos" : esc(r.tabela)}</td><td>${r.linhas ?? ""}</td><td class="l">${r.ok ? '<span class="tag ok">ok</span>' : '<span class="tag hot">erro</span> ' + esc(r.mensagem || "")}</td></tr>`).join("") + "</tbody>";
  }

  const nivel = (uid, mod, emp) => { const p = P.find((x) => x.usuario_id === uid && x.modulo === mod && x.empresa === emp); return p ? (p.pode_editar ? "editar" : "ver") : ""; };

  // permissões em blocos (como no menu): clique no bloco para abrir/fechar
  const GPERM = [["fin", "Financeiro", ["resumo", "pagamentos", "contas", "receber", "fluxo", "endiv", "fechamento", "dre", "segmentos"]], ["sol", "Solicitações", ["credito", "boletos_sol"]], ["atd", "Atendimento", ["atendimento", "cobranca"]],
    ["os", "Ordens de Serviço", ["os_aprovar", "solicitacoes", "vouchers", "caixa", "prestacao"]], ["fis", "Fiscal", ["fiscal", "fiscal_apuracao"]], ["ges", "Gestão", ["projetos", "projetos_aprovar", "atividades"]], ["ger", "Geral", ["comentarios", "sugestoes"]]];
  const abertos = new Set(); // "uid|grupo"
  function linhaPerm(u, m, mn) { const vs = EMP.map(([k]) => nivel(u.id, m, k)), igual = vs.every((x) => x === vs[0]) ? vs[0] : "mix"; return `<tr><td>${esc(mn)}</td><td><select data-todas="${m}" aria-label="${esc(mn)} em todas as unidades" style="font-weight:600"><option value="mix" ${igual === "mix" ? "selected" : ""} disabled>Varia</option><option value="" ${igual === "" ? "selected" : ""}>—</option><option value="ver" ${igual === "ver" ? "selected" : ""}>Ver</option><option value="editar" ${igual === "editar" ? "selected" : ""}>Ver e lançar</option></select></td>${EMP.map(([k]) => { const v = nivel(u.id, m, k); return `<td class="und"><select data-m="${m}" data-e="${k}" aria-label="${esc(mn)} ${k}"><option value="" ${v === "" ? "selected" : ""}>—</option><option value="ver" ${v === "ver" ? "selected" : ""}>Ver</option><option value="editar" ${v === "editar" ? "selected" : ""}>Ver e lançar</option></select></td>`; }).join("")}</tr>`; }
  function gruposPerm(u) {
    const usados = new Set(GPERM.flatMap((g) => g[2]));
    const grupos = [...GPERM, ["out", "Outros", MODULOS.map(([m]) => m).filter((m) => !usados.has(m))]].filter((g) => g[2].length);
    return grupos.map(([g, gn, mods]) => {
      const lib = mods.filter((m) => EMP.some(([k]) => nivel(u.id, m, k))).length, ab = abertos.has(u.id + "|" + g);
      return `<tbody class="pgrp ${ab ? "aberto" : ""}" data-g="${g}"><tr class="pgh"><th colspan="${2 + EMP.length}"><button type="button" data-grp="${g}" aria-expanded="${ab}"><span class="seta">▸</span> ${gn} <span class="mute">· ${lib ? `${lib} de ${mods.length} liberado${lib > 1 ? "s" : ""}` : "nada liberado"}</span></button></th></tr>${
        mods.map((m) => linhaPerm(u, m, (MODULOS.find((x) => x[0] === m) || [m, m])[1])).join("")}</tbody>`;
    }).join("");
  }
  // setor da pessoa: o escolhido; sem escolha, um palpite pelos acessos
  function setorDe(u) {
    if (u.setor && SETORES.includes(u.setor)) return u.setor;
    if (u.admin) return "Diretoria";
    const pap = PAP.filter((r) => r.usuario_id === u.id).map((r) => r.papel), mods = P.filter((p) => p.usuario_id === u.id).map((p) => p.modulo);
    if (pap.includes("gerente")) return "Gerentes";
    if (pap.includes("operadora")) return "Operadores de caixa";
    if (mods.some((m) => ["pagamentos", "contas", "fluxo", "endiv", "fechamento", "dre", "segmentos", "solicitacoes", "vouchers", "caixa", "prestacao"].includes(m))) return "Financeiro";
    if (mods.some((m) => ["atendimento", "cobranca"].includes(m))) return "Atendimento";
    return "Outros";
  }
  const setAberto = new Set();
  function dadosHtml(u) {
    return `<div class="udados"><label>Nome<input data-d="nome" value="${esc(u.nome)}" required></label><label>E-mail<input data-d="email" type="email" value="${esc(u.email)}" required></label>
      <label>Setor<select data-d="setor">${SETORES.map((x) => `<option ${x === setorDe(u) ? "selected" : ""}>${x}</option>`).join("")}</select></label>
      <button type="button" data-act="dados">Salvar dados</button></div>${u.setor ? "" : '<div class="mute" style="font-size:13px">Setor sugerido pelos acessos — confirme clicando em "Salvar dados".</div>'}`;
  }
  function pessoa(u) { return `<details data-u="${u.id}"><summary><b>${esc(u.nome)}</b><span class="mute">${esc(u.email)}</span>${u.admin ? '<span class="tag ok">administrador</span>' : ""}${u.ativo ? "" : '<span class="tag hot">desativado</span>'}${u.trocar_senha ? '<span class="tag">aguardando 1º acesso</span>' : ""}</summary>
      ${dadosHtml(u)}
      ${u.admin ? '<p class="mute">Administradores veem e editam tudo.</p>' : `<div class="scroll"><table class="perm nosort ${MODULOS.some(([m]) => new Set(EMP.map(([k]) => nivel(u.id, m, k))).size > 1) ? "" : "simples"}"><thead><tr><th>Módulo</th><th>Acesso (todas as unidades)</th>${EMP.map(([k, n]) => `<th class="und">${esc(n.replace("GOLDMIX ", ""))}</th>`).join("")}</tr></thead>${gruposPerm(u)}</table></div>
        <div class="bar"><button class="pri" data-act="salvar">Salvar permissões</button><button type="button" class="link" data-und>${MODULOS.some(([m]) => new Set(EMP.map(([k]) => nivel(u.id, m, k))).size > 1) ? "Ocultar unidades" : "Definir por unidade"}</button></div>`}
      ${papeisHtml(u)}
      <div class="bar"><button data-act="senha">Redefinir senha</button>${u.id === ctx.user.id ? "" : `<button data-act="ativo">${u.ativo ? "Desativar acesso" : "Reativar acesso"}</button>`}${u.id === ctx.user.id ? "" : `<button data-act="vercomo" title="Abre o sistema com as permissões desta pessoa, para conferir o que ela vê (somente leitura)">👁 Ver como ${esc(u.nome.split(" ")[0])}</button>`}<span class="msg" data-msg></span></div>
    </details>`; }
  // conferência: quem (fora os administradores) vê as OS de todo mundo por ter módulo do financeiro nas OS
  function renderConf() {
    const MODS = { os_aprovar: "Aprovar", solicitacoes: "Solicitações", vouchers: "Vouchers", caixa: "Caixa", prestacao: "Prestação" };
    const gente = U.filter((u) => !u.admin && u.ativo !== false).map((u) => ({ u, ms: [...new Set(P.filter((p) => p.usuario_id === u.id && MODS[p.modulo]).map((p) => p.modulo))], pap: PAP.some((r) => r.usuario_id === u.id) })).filter((x) => x.ms.length);
    const semNada = U.filter((u) => !u.admin && u.ativo !== false && !P.some((p) => p.usuario_id === u.id) && !PAP.some((r) => r.usuario_id === u.id));
    $("uConf").innerHTML = `<div class="card" style="margin-top:16px"><h2>Conferência dos acessos das Ordens de Serviço</h2>
      <p class="mute">Estas pessoas têm módulo de OS do financeiro e por isso <b>veem as OS de todo mundo</b>. Fora do financeiro, o certo é tirar o módulo e dar o papel <b>Solicitante</b> (ou operadora/gerente) em Papéis nas lojas — aí cada um vê só as próprias.</p>
      ${gente.length ? `<div class="scroll"><table class="nosort"><thead><tr><th class="l">Pessoa</th><th class="l">Setor</th><th class="l">Módulos de OS</th><th class="l">Papel nas lojas</th><th class="l"></th></tr></thead><tbody>${gente.map(({ u, ms, pap }) => { const st = setorDe(u); return `<tr><td class="l"><button type="button" class="link" data-ir="${u.id}">${esc(u.nome)}</button></td><td class="l">${esc(st)}</td><td class="l">${ms.map((m) => MODS[m]).join(", ")}</td><td class="l">${pap ? "tem" : '<span class="tag warn">nenhum</span>'}</td><td class="l">${st === "Financeiro" || st === "Diretoria" ? '<span class="tag ok">ok</span>' : '<span class="tag hot">conferir</span>'}</td></tr>`; }).join("")}</tbody></table></div>` : '<p class="mute">Ninguém fora dos administradores tem módulo de OS do financeiro.</p>'}
      ${semNada.length ? `<p class="mute" style="margin-top:10px"><b>Sem nenhum acesso ainda</b> (só veem os Manuais): ${semNada.map((u) => `<button type="button" class="link" data-ir="${u.id}">${esc(u.nome)}</button>`).join(", ")}</p>` : ""}</div>`;
  }
  // ---- alçadas: até quanto cada pessoa aprova; aprovação automática; dupla aprovação
  async function renderAlcadas() {
    const [a, c] = await Promise.all([sb.from("os_alcadas").select("*"), sb.from("os_config").select("*")]);
    const box = $("alcCard"); if (!box) return;
    if (a.error) { box.innerHTML = `<h2>Alçadas de aprovação das Solicitações (OS)</h2><div class="mute">Falta rodar o arquivo 40 no Supabase.</div>`; return; }
    const cf = Object.fromEntries((c.data || []).map((x) => [x.chave, x.valor]));
    const AL = Object.fromEntries((a.data || []).map((x) => [x.usuario_id, x.limite]));
    const ativos = U.filter((u) => u.ativo !== false);
    const comAlc = ativos.filter((u) => u.id in AL), outros = ativos.filter((u) => !(u.id in AL));
    const linha = (u) => { const l = AL[u.id]; return `<tr data-u="${u.id}"><td class="l">${esc(u.nome)}</td>
      <td class="l"><label class="chk"><input type="checkbox" data-sem ${l == null ? "checked" : ""}> sem limite</label> <input class="alcv" inputmode="decimal" style="width:120px" value="${l == null ? "" : fmt(+l)}" ${l == null ? "disabled" : ""} aria-label="Alçada de ${esc(u.nome)} em reais"></td>
      <td><button type="button" data-salva>Salvar</button> <button type="button" class="link" data-tira>tirar alçada</button></td></tr>`; };
    box.innerHTML = `<h2>Alçadas de aprovação das Solicitações (OS)</h2>
      <div class="mute">Até quanto cada pessoa aprova compras, pagamentos e cartões. Quem não está na lista <b>não aprova</b> (mesmo administrador). Vale no banco de dados.</div>
      <div class="ufrm" style="margin:12px 0"><label>Aprovação automática até (R$)<input id="alcAuto" inputmode="decimal" value="${fmt(+(cf.alcada_auto || 0))}"></label>
        <label>Dupla aprovação a partir de (R$)<input id="alcDupla" inputmode="decimal" value="${fmt(+(cf.alcada_dupla || 0))}"></label>
        <button type="button" id="alcCfg">Salvar valores</button></div>
      <div class="mute" style="font-size:13px;margin-bottom:6px">Na dupla aprovação, a OS precisa de duas pessoas diferentes, cada uma com alçada para o valor.</div>
      <div class="scroll"><table class="nosort"><thead><tr><th class="l">Pessoa</th><th class="l">Aprova até</th><th></th></tr></thead><tbody id="alcTab">${comAlc.map(linha).join("") || `<tr><td class="l mute" colspan="3">Ninguém com alçada.</td></tr>`}</tbody></table></div>
      <div class="bar" style="margin-top:8px"><select id="alcNovo"><option value="">Dar alçada a…</option>${outros.map((u) => `<option value="${u.id}">${esc(u.nome)}</option>`).join("")}</select><button type="button" id="alcAdd">Adicionar</button><span class="msg" id="alcMsg"></span></div>`;
    const msg = (t, ok) => { $("alcMsg").textContent = t; $("alcMsg").className = "msg " + (ok ? "ok" : "err"); };
    box.onchange = (e) => { if (e.target.matches("[data-sem]")) { const i = e.target.closest("tr").querySelector(".alcv"); i.disabled = e.target.checked; if (!e.target.checked) i.focus(); } };
    box.onclick = async (e) => {
      const tr = e.target.closest("tr[data-u]");
      if (e.target.matches("[data-salva]")) {
        const sem = tr.querySelector("[data-sem]").checked, v = parse(tr.querySelector(".alcv").value);
        if (!sem && !(v > 0)) return msg("Informe o valor ou marque sem limite.");
        const { error } = await sb.from("os_alcadas").upsert({ usuario_id: tr.dataset.u, limite: sem ? null : v, atualizado_em: new Date().toISOString() });
        error ? msg(error.message) : (msg("Alçada salva.", true), renderAlcadas());
      } else if (e.target.matches("[data-tira]")) {
        if (!confirm("Tirar a alçada? A pessoa deixa de aprovar solicitações.")) return;
        const { error } = await sb.from("os_alcadas").delete().eq("usuario_id", tr.dataset.u); error ? msg(error.message) : renderAlcadas();
      } else if (e.target.id === "alcAdd") {
        const id = $("alcNovo").value; if (!id) return;
        const { error } = await sb.from("os_alcadas").insert({ usuario_id: id, limite: 0.01 }); error ? msg(error.message) : (await renderAlcadas(), msg("Defina o valor e clique em Salvar.", true));
      } else if (e.target.id === "alcCfg") {
        const au = parse($("alcAuto").value), du = parse($("alcDupla").value);
        if (!(au >= 0) || !(du > au)) return msg("A dupla aprovação precisa ser maior que a aprovação automática.");
        const r = await Promise.all([sb.from("os_config").update({ valor: String(au) }).eq("chave", "alcada_auto"), sb.from("os_config").update({ valor: String(du) }).eq("chave", "alcada_dupla")]);
        const er = r.find((x) => x.error); er ? msg(er.error.message) : msg("Valores salvos.", true);
      }
    };
  }
  function renderLista() {
    try { renderConf(); } catch {}
    $("uLista").classList.remove("mute");
    if (!U.length) { $("uLista").innerHTML = '<p class="mute">Ninguém cadastrado.</p>'; return; }
    $("uLista").innerHTML = SETORES.map((st) => {
      const gente = U.filter((u) => setorDe(u) === st); if (!gente.length) return "";
      const pend = gente.filter((u) => u.trocar_senha).length;
      return `<details class="setor" data-st="${esc(st)}" ${setAberto.has(st) ? "open" : ""}><summary><span class="seta">▸</span> ${st} <span class="mute">· ${gente.length} pessoa${gente.length > 1 ? "s" : ""}${pend ? ` · ${pend} aguardando 1º acesso` : ""}</span></summary>${gente.map(pessoa).join("")}</details>`;
    }).join("");
    for (const d of $("uLista").querySelectorAll("details.setor")) d.addEventListener("toggle", () => { d.open ? setAberto.add(d.dataset.st) : setAberto.delete(d.dataset.st); });
  }

  /* Papéis nas lojas (Ordens de Serviço): operadora de caixa, gerente, solicitante. Valem por local e podem ter período
     (substituto de gerente nas folgas/férias: preencha de/até e o acesso entra e sai sozinho). */
  const PAPEL = { operadora: "Operadora de caixa", gerente: "Gerente", solicitante: "Solicitante", despesas: "Lança despesas (sem ver o cofre)" };
  const hoje = ymd(new Date());
  const locNome = (c) => (LOC.find((l) => l.codigo === c) || { nome: c }).nome;
  const vigente = (r) => (!r.inicio || r.inicio <= hoje) && (!r.fim || r.fim >= hoje);
  function papeisHtml(u) {
    if (semOS) return `<div class="papeis"><h3>Papéis nas lojas (Ordens de Serviço)</h3><p class="mute">Falta rodar o arquivo 18 no Supabase.</p></div>`;
    const meus = PAP.filter((r) => r.usuario_id === u.id);
    if (u.admin && !meus.length) return `<div class="papeis"><h3>Papéis nas lojas (Ordens de Serviço)</h3><p class="mute">Administradores já abrem, aprovam e acompanham OS de todos os locais — não precisam de papel.</p></div>`;
    return `<div class="papeis"><h3>Papéis nas lojas (Ordens de Serviço)</h3>
      <p class="mute">Escolha unidade e papel e clique em <b>Adicionar papel</b> (nada é salvo antes disso). Quem só abre OS (operadoras, gerentes, gestores) precisa apenas de um papel aqui — não precisa de módulo. Cada um vê só as próprias OS; o gerente também vê o cofre e os caixas da loja. Next Express e LAB usam o gerente de Fortaleza.</p>
      ${meus.length ? `<div class="scroll"><table class="nosort papt"><thead><tr><th>Unidade</th><th class="l">Papel</th><th class="l">Período</th><th class="l">Situação</th><th></th></tr></thead><tbody>${meus.map((r) => `<tr><td>${esc(locNome(r.local))}</td><td class="l">${esc(PAPEL[r.papel])}${r.substituto ? ' <span class="tag">substituto</span>' : ""}</td><td class="l">${r.inicio || r.fim ? `${r.inicio ? dmy(r.inicio) : "…"} até ${r.fim ? dmy(r.fim) : "…"}` : "sem prazo"}</td><td class="l">${vigente(r) ? '<span class="tag ok">valendo</span>' : r.fim && r.fim < hoje ? '<span class="tag">encerrado</span>' : '<span class="tag warn">começa depois</span>'}</td><td><button type="button" class="link" data-act="papDel" data-id="${r.id}">remover</button></td></tr>`).join("")}</tbody></table></div>` : '<p class="mute">Nenhum papel nas lojas.</p>'}
      ${u.admin ? "" : `<div class="papadd">
        <label>Unidade<select data-p="local"><option value="*">Todas as unidades</option>${LOC.filter((l) => l.ativo).map((l) => `<option value="${l.codigo}" ${l.codigo === "FOR" ? "selected" : ""}>${esc(l.nome)}</option>`).join("")}</select></label>
        <label>Papel<select data-p="papel">${Object.entries(PAPEL).map(([k, n]) => `<option value="${k}">${n}</option>`).join("")}</select></label>
        <label><span>De <span class="mute">(opcional)</span></span><input type="date" data-p="inicio"></label>
        <label><span>Até <span class="mute">(opcional)</span></span><input type="date" data-p="fim"></label>
        <label class="chk"><input type="checkbox" data-p="substituto"> Substituto</label>
        <button type="button" data-act="papAdd">Adicionar papel</button>
      </div>`}</div>`;
  }

  // atalhos: uma linha (módulo) em todas as unidades, ou tudo de uma vez
  const sincTodas = (tr) => { const vs = [...tr.querySelectorAll("select[data-e]")].map((x) => x.value), t = tr.querySelector("select[data-todas]"); t.value = vs.every((x) => x === vs[0]) ? vs[0] : "mix"; };
  $("uLista").addEventListener("change", (ev) => {
    const s = ev.target;
    if (s.dataset.todas) { for (const x of s.closest("tr").querySelectorAll("select[data-e]")) x.value = s.value; }
    else if (s.dataset.e) sincTodas(s.closest("tr"));
  });
  $("uConf").addEventListener("click", (ev) => { const b = ev.target.closest("[data-ir]"); if (!b) return; reabrir(b.dataset.ir, ""); $("uLista").querySelector(`details[data-u="${b.dataset.ir}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" }); });
  $("uLista").addEventListener("click", (ev) => {
    const gb = ev.target.closest("button[data-grp]");
    if (gb) { const tb = gb.closest("tbody"), uid = gb.closest("details").dataset.u, k = uid + "|" + gb.dataset.grp, ab = tb.classList.toggle("aberto"); gb.setAttribute("aria-expanded", ab); ab ? abertos.add(k) : abertos.delete(k); return; }
    const b = ev.target.closest("button[data-und]"); if (!b) return;
    const t = b.closest("details").querySelector("table.perm"); t.classList.toggle("simples");
    b.textContent = t.classList.contains("simples") ? "Definir por unidade" : "Ocultar unidades";
  });


  $("uLista").addEventListener("click", async (ev) => {
    const act = ev.target.dataset.act; if (!act) return;
    const box = ev.target.closest("details"), uid = box.dataset.u, u = U.find((x) => x.id === uid), msg = box.querySelector("[data-msg]");
    const say = (t, err) => { msg.textContent = t; msg.className = "msg" + (err ? " err" : ""); };
    if (act === "vercomo") { sessionStorage.setItem("ver_como", JSON.stringify({ id: uid, nome: u.nome })); location.hash = ""; location.reload(); return; }
    ev.target.disabled = true;
    try {
      if (act === "salvar") {
        const linhas = [...box.querySelectorAll("select[data-m]")].filter((s) => s.value).map((s) => ({ usuario_id: uid, modulo: s.dataset.m, empresa: s.dataset.e, pode_editar: s.value === "editar" }));
        const d = await sb.from("permissoes").delete().eq("usuario_id", uid); if (d.error) throw d.error;
        if (linhas.length) {
          const i = await sb.from("permissoes").insert(linhas);
          if (i.error) { // não deixa a pessoa sem acesso: devolve o que ela tinha
            const antes = P.filter((p) => p.usuario_id === uid).map(({ usuario_id, modulo, empresa, pode_editar }) => ({ usuario_id, modulo, empresa, pode_editar }));
            if (antes.length) await sb.from("permissoes").insert(antes);
            throw new Error(/foreign key|modulo/i.test(i.error.message) ? "Este módulo ainda não existe no banco (falta rodar o arquivo 09 no Supabase). Nada foi alterado." : i.error.message);
          }
        }
        P = P.filter((p) => p.usuario_id !== uid).concat(linhas);
        renderLista(); reabrir(uid, "Permissões salvas. Valem no próximo acesso (ou ao recarregar a página)."); ev.target.disabled = false; return;
      } else if (act === "dados") {
        const g = (k) => box.querySelector(`[data-d="${k}"]`), nome = g("nome").value.trim(), email = g("email").value.trim().toLowerCase(), setor = g("setor").value;
        if (!nome) throw new Error("Informe o nome.");
        if (!email.includes("@")) throw new Error("E-mail inválido.");
        if (email !== u.email) { // e-mail é o login: muda pela função do servidor
          try { await chamar({ acao: "editar", id: uid, nome, email }); }
          catch (e) { throw new Error(/desconhecida/i.test(e.message) ? "Para trocar o e-mail falta atualizar a função 'usuarios' no Supabase (arquivo supabase/functions/usuarios/index.ts). O nome e o setor podem ser salvos sem mudar o e-mail." : e.message); }
        }
        const { error } = await sb.from("usuarios").update({ nome, setor }).eq("id", uid); if (error) throw error;
        const trocou = email !== u.email;
        Object.assign(u, { nome, email, setor }); renderLista(); reabrir(uid, trocou ? `Dados salvos. A partir de agora ${nome.split(" ")[0]} entra com ${email}.` : "Dados salvos."); return;
      } else if (act === "papAdd") {
        const g = (k) => box.querySelector(`[data-p="${k}"]`);
        const r = { usuario_id: uid, local: g("local").value, papel: g("papel").value, inicio: g("inicio").value || null, fim: g("fim").value || null, substituto: g("substituto").checked };
        if (r.inicio && r.fim && r.fim < r.inicio) throw new Error("A data final é antes da inicial.");
        if (r.substituto && !r.fim) throw new Error("Para substituto, informe até quando vale (o acesso sai sozinho nessa data).");
        // "Todas as unidades": um papel em cada unidade (ex.: TI ou gestor que compra para todas)
        const locs = r.local === "*" ? LOC.filter((l) => l.ativo && (r.papel === "solicitante" || l.tem_caixa !== false)).map((l) => l.codigo) : [r.local];
        const novos = locs.filter((lc) => !PAP.some((x) => x.usuario_id === uid && x.local === lc && x.papel === r.papel && !x.inicio && !x.fim && !r.inicio && !r.fim)).map((lc) => ({ ...r, local: lc }));
        if (!novos.length) throw new Error(r.local === "*" ? "Esta pessoa já tem este papel em todas as unidades." : "Esta pessoa já tem este papel nesta unidade.");
        const { data, error } = await sb.from("os_papeis").insert(novos).select(); if (error) throw error;
        PAP.push(...data); renderLista(); reabrir(uid, novos.length > 1 ? `Papel adicionado em ${novos.length} unidades.` : "Papel adicionado."); return;
      } else if (act === "papDel") {
        const r = PAP.find((x) => String(x.id) === ev.target.dataset.id);
        if (!confirm(`Remover o papel ${PAPEL[r.papel]} em ${locNome(r.local)} de ${u.nome}?`)) { ev.target.disabled = false; return; }
        const { error } = await sb.from("os_papeis").delete().eq("id", r.id); if (error) throw error;
        PAP = PAP.filter((x) => x !== r); renderLista(); reabrir(uid, "Papel removido."); return;
      } else if (act === "senha") {
        const nova = senhaAleatoria();
        if (!confirm(`Definir uma nova senha provisória para ${u.nome}?`)) { ev.target.disabled = false; return; }
        await chamar({ acao: "senha", id: uid, senha: nova });
        say(`Nova senha provisória: ${nova} — passe para ${u.nome}. No próximo acesso o sistema pede uma senha nova.`);
        u.trocar_senha = true;
      } else if (act === "ativo") {
        if (!confirm(`${u.ativo ? "Desativar" : "Reativar"} o acesso de ${u.nome}?`)) { ev.target.disabled = false; return; }
        await chamar({ acao: "ativo", id: uid, ativo: !u.ativo });
        u.ativo = !u.ativo; renderLista(); return;
      }
    } catch (e) { say(e.message || String(e), true); }
    ev.target.disabled = false;
  });

  // depois de redesenhar, deixa aberta a pessoa que estava sendo editada
  function reabrir(uid, texto) {
    const b = $("uLista").querySelector(`details[data-u="${uid}"]`); if (!b) return;
    const st = b.closest("details.setor"); if (st) { st.open = true; setAberto.add(st.dataset.st); }
    b.open = true; const m = b.querySelector("[data-msg]"); m.className = "msg"; m.textContent = texto;
  }

  $("fNovo").onsubmit = async (e) => {
    e.preventDefault();
    const m = $("nMsg"); m.className = "msg"; m.textContent = "Criando…";
    const nome = $("nNome").value.trim(), email = $("nEmail").value.trim(), senha = $("nSenha").value;
    try {
      const r = await chamar({ acao: "criar", nome, email, senha, admin: $("nAdmin").checked });
      if (r?.id) await sb.from("usuarios").update({ setor: $("nSetor").value }).eq("id", r.id);
      m.textContent = `Acesso criado para ${nome}. E-mail: ${email} · senha provisória: ${senha}. Agora abra o nome dela(e) abaixo e libere os módulos e empresas (ou, para quem só abre OS, o papel na loja).`;
      $("fNovo").reset(); $("nSenha").value = senhaAleatoria();
      await carregar();
    } catch (err) { m.className = "msg err"; m.textContent = err.message; }
  };

  await carregar();
}
