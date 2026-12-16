// Prestação de Contas (o "caderninho" do gerente): Cofre / caixa interno, Troco e Despesas de cada loja.
// Sangria confirmada entra sozinha no cofre; suprimento confirmado sai sozinho do troco; despesas com foto do recibo;
// o Lucas define o segmento e marca lançado no Volpe; depósito no banco pedido pelo financeiro. SQL 21.
import { sb, ctx, VER_COMO, podeVer, podeEditar } from "./app.js?v=20261216115100";
import { $, esc, fmt, brl, parse, ymd, dmy, when } from "./util.js?v=20261216115100";
import { calculadora, pedirValor, limpaErro } from "./caixa.js?v=20261216115100";

const CONTA = { cofre: "Cofre (caixa interno)", troco: "Troco", despesas: "Despesas" };
const NAT = { sangria: "Sangria", suprimento: "Suprimento", transferencia: "Transferência", despesa: "Despesa", deposito: "Depósito no banco", ajuste: "Ajuste" };
const CATS = ["Limpeza", "Material de expediente", "Copa / alimentação", "Manutenção", "Transporte / combustível", "Correios / frete", "Lentes", "Outros"];

export const vePrestacao = () => ctx.perfil.admin || podeVer("prestacao") || ctx.papeis.some((p) => p.papel === "gerente" || p.papel === "despesas");

export async function telaPrestacao(main) {
  let LOC = [], NOMES = {}, MV = [], PEND = [], DEP = [], CONT = [], cofre = "", fConta = "", fPer = "mes", fNat = "", soVolpe = false, fBusca = "";
  main.innerHTML = `
<header class="band hero" style="padding-bottom:18px"><div class="wrap">
  <div class="top"><div><h1>Prestação de Contas</h1><div class="mute" id="pcSub">Cofre (caixa interno), troco e despesas da loja. Sangrias confirmadas entram sozinhas no cofre.</div></div>
    <div class="bar osacts" style="margin:0"><select id="pcCofre" aria-label="Unidade"></select><span id="pcBtns" class="bar" style="margin:0"></span></div></div>
  <div class="kpis" id="pcKpis"></div>
</div></header>
<section class="band"><div class="wrap">
  <div id="pcAvisos"></div>
  <div class="card">
    <div class="ahead"><h2>Lançamentos</h2><button type="button" id="pcExp" data-exp>Exportar Excel</button></div>
    <div class="osfil" style="margin-top:10px">
      <input type="search" id="pcBusca" placeholder="🔍 Buscar descrição, pessoa, categoria…" aria-label="Buscar">
      <select id="pcConta" aria-label="Conta"><option value="">Todas as contas</option>${Object.entries(CONTA).map(([k, n]) => `<option value="${k}">${n}</option>`).join("")}</select>
      <select id="pcNat" aria-label="Operação"><option value="">Todas as operações</option>${Object.entries(NAT).map(([k, n]) => `<option value="${k}">${n}</option>`).join("")}</select>
      <select id="pcPer" aria-label="Período"><option value="mes">Este mês</option><option value="mesant">Mês passado</option><option value="7">Últimos 7 dias</option><option value="tudo">Tudo</option></select>
      <label class="chk2" id="pcVolpeL"><input type="checkbox" id="pcVolpe"> Só despesas a lançar no Volpe</label>
    </div>
    <div class="scroll"><table id="pcTab" class="ostab"></table></div><div class="mute" id="pcInfo">Carregando…</div>
  </div>
  <div class="card" style="margin-top:16px"><h2>Contagens do cofre</h2><p class="mute">De tempos em tempos, conte o cofre com a calculadora: o sistema compara com o saldo registrado.</p><div class="scroll"><table id="pcCont" class="nosort"></table></div></div>
</div></section>`;

  const empresaDe = (c) => (LOC.find((l) => l.codigo === c) || {}).empresa;
  const souGerente = (c) => ctx.papeis.some((p) => p.papel === "gerente" && p.local === c);
  // no "Ver como" os botões aparecem como a pessoa vê, mas desativados (nada é gravado nesse modo)
  const edita = (c) => (ctx.perfil.admin || souGerente(c) || podeEditar("prestacao", empresaDe(c)));
  // papel "Lança despesas": só lança despesas e vê as próprias; não vê saldos nem os outros lançamentos
  const soDesp = (c) => !(ctx.perfil.admin || souGerente(c) || podeVer("prestacao", empresaDe(c))) && ctx.papeis.some((p) => p.papel === "despesas" && p.local === c);
  const fin = (c) => (ctx.perfil.admin || podeEditar("prestacao", empresaDe(c)));
  const nome = (id) => NOMES[id] || "–";
  const locNome = (c) => (LOC.find((l) => l.codigo === c) || { nome: c }).nome;
  const saldo = (conta) => MV.filter((m) => m.conta === conta && m.status === "ativo").reduce((s, m) => s + (m.sentido === "entrada" ? +m.valor : -m.valor), 0);

  async function inicio() {
    const [lo, n] = await Promise.all([sb.from("os_locais").select("*").order("ordem"), sb.rpc("nomes_usuarios")]);
    LOC = lo.data || []; for (const r of n.data || []) NOMES[r.id] = r.nome;
    // lojas com cofre próprio que eu posso ver
    const cofres = LOC.filter((l) => !l.cofre && l.tem_caixa !== false && (ctx.perfil.admin || souGerente(l.codigo) || podeVer("prestacao", l.empresa) || ctx.papeis.some((p) => p.papel === "despesas" && p.local === l.codigo)));
    if (!cofres.length) { $("pcInfo").textContent = "Nenhuma loja liberada para você."; return; }
    let pref = ""; try { pref = localStorage.getItem("pc_cofre") || ""; } catch {}
    cofre = cofres.some((l) => l.codigo === pref) ? pref : (cofres.find((l) => souGerente(l.codigo)) || cofres[0]).codigo;
    $("pcCofre").innerHTML = cofres.map((l) => `<option value="${l.codigo}" ${l.codigo === cofre ? "selected" : ""}>${esc(l.nome)}</option>`).join("");
    $("pcCofre").style.display = cofres.length > 1 ? "" : "none";
    await carregar();
  }
  async function carregar() {
    const [mv, pd, dp, ct] = await Promise.all([
      sb.from("pc_mov").select("*").eq("cofre", cofre).order("data", { ascending: false }).order("id", { ascending: false }).limit(5000),
      sb.from("caixa_mov").select("*").eq("cofre", cofre).eq("status", "pendente").order("criado_em"),
      sb.from("os").select("*").eq("tipo", "deposito").eq("local", cofre).eq("status", "em_processamento").order("id"),
      sb.from("pc_contagens").select("*").eq("cofre", cofre).order("criado_em", { ascending: false }).limit(10),
    ]);
    if (mv.error) { $("pcInfo").textContent = /pc_mov|does not exist/i.test(mv.error.message) ? "Falta rodar o arquivo 21 no Supabase." : mv.error.message; return; }
    MV = mv.data || []; PEND = pd.data || []; DEP = dp.data || []; CONT = ct.data || [];
    if (main.isConnected) render();
  }

  function noPeriodo(m) {
    if (fPer === "tudo") return true;
    const d = m.data, h = new Date();
    if (fPer === "mes") return d >= ymd(new Date(h.getFullYear(), h.getMonth(), 1));
    if (fPer === "mesant") return d >= ymd(new Date(h.getFullYear(), h.getMonth() - 1, 1)) && d < ymd(new Date(h.getFullYear(), h.getMonth(), 1));
    const s = new Date(); s.setDate(s.getDate() - (+fPer - 1)); return d >= ymd(s);
  }

  function render() {
    const e = edita(cofre), f = fin(cofre), sd = soDesp(cofre);
    for (const id of ["pcConta", "pcNat", "pcVolpeL"]) $(id).style.display = sd ? "none" : "";
    $("pcCont").closest(".card").style.display = sd ? "none" : "";
    $("pcSub").textContent = sd ? "Lance as despesas da loja com a foto do recibo. O financeiro confere e lança no Volpe." : "Cofre (caixa interno), troco e despesas da loja. Sangrias confirmadas entram sozinhas no cofre.";
    if (sd) { // só lança despesas: sem saldos, sem avisos, só as próprias despesas
      $("pcBtns").innerHTML = `<button class="pri" data-a="despesa">+ Despesa</button>`;
      const h = new Date(), m0 = ymd(new Date(h.getFullYear(), h.getMonth(), 1)), doMes = MV.filter((m) => m.status === "ativo" && m.data >= m0);
      $("pcKpis").innerHTML = `<div class="card kpi"><div class="mute">Despesas que você lançou no mês</div><div class="num">${brl(doMes.reduce((a, m) => a + +m.valor, 0))}</div><div class="mute">${doMes.length} lançamento(s)</div></div><div class="card kpi"><div class="mute">Aguardando o financeiro lançar no Volpe</div><div class="num">${MV.filter((m) => m.status === "ativo" && !m.volpe_em).length}</div><div class="mute">das suas despesas</div></div>`;
      $("pcAvisos").innerHTML = "";
    }
    if (!sd) $("pcBtns").innerHTML = (e ? `<button class="pri" data-a="despesa">+ Despesa</button><button data-a="transf">Transferência</button><button data-a="supr">Suprimento</button><button data-a="contar">Contar cofre</button>` : "") + (f ? `<button data-a="deposito">Pedir depósito</button><button data-a="ajuste">Ajuste de saldo</button>` : "");
    const s = { cofre: saldo("cofre"), troco: saldo("troco"), despesas: saldo("despesas") }, aLancar = MV.filter((m) => m.natureza === "despesa" && m.status === "ativo" && !m.volpe_em);
    const k = (t, v, sub, cls = "") => `<div class="card kpi"><div class="mute">${t}</div><div class="num ${v < 0 ? "neg" : cls}">${brl(v)}</div><div class="mute">${sub}</div></div>`;
    if (!sd) $("pcKpis").innerHTML = k("Cofre (caixa interno)", s.cofre, "recebe as sangrias") + k("Troco", s.troco, "suprimento dos caixas") + k("Despesas", s.despesas, "para despesas da loja") + k("Total", s.cofre + s.troco + s.despesas, "cofre + troco + despesas");
    // avisos: sangrias a confirmar, depósitos pedidos, despesas a lançar no Volpe
    const av = []; if (!sd) {
    if (PEND.some((x) => x.tipo === "sangria")) av.push(`<div class="card avisoc"><h3>Sangrias aguardando confirmação</h3>${PEND.filter((x) => x.tipo === "sangria").map((x) => `<div class="pendl"><div><b>${brl(+x.valor)}</b> <span class="mute">${esc(nome(x.operadora))} · ${esc(locNome(x.local))} · ${dmy(x.data)}</span>${x.obs ? `<div class="mute">${esc(x.obs)}</div>` : ""}</div>${e ? `<div class="bar" style="margin:0"><button class="pri" data-res="${x.id}" data-ok="1">Confirmar recebimento</button><button class="danger" data-res="${x.id}">Recusar</button></div>` : ""}</div>`).join("")}</div>`);
    if (PEND.some((x) => x.tipo === "suprimento")) av.push(`<div class="card"><h3>Suprimentos aguardando a operadora</h3>${PEND.filter((x) => x.tipo === "suprimento").map((x) => `<div class="pendl"><div><b>${brl(+x.valor)}</b> <span class="mute">para ${esc(nome(x.operadora))} · ${dmy(x.data)}</span></div>${e && x.criado_por === ctx.user.id ? `<button data-cancsup="${x.id}">Cancelar</button>` : ""}</div>`).join("")}<p class="mute" style="margin:6px 0 0">Sai do troco quando ela confirmar que recebeu.</p></div>`);
    if (DEP.length) av.push(`<div class="card avisoc"><h3>Depósitos pedidos pelo financeiro</h3>${DEP.map((o) => `<div class="pendl"><div><b>${brl(+o.valor)}</b> <span class="mute">OS #${o.id} · ${esc(o.descricao)} · pedido por ${esc(nome(o.solicitante))} em ${dmy(o.criado_em.slice(0, 10))}</span>${o.depositado_em ? `<div><span class="tag ok">depositado ${when(o.depositado_em)}</span> <span class="mute">aguardando o financeiro conferir no extrato</span></div>` : ""}</div>
      <div class="bar" style="margin:0">${!o.depositado_em && e ? `<button class="pri" data-dep="${o.id}">Registrar depósito…</button>` : ""}${o.depositado_em && f ? `<button class="pri" data-depok="${o.id}">✔ Conferido no extrato</button>` : ""}</div></div>`).join("")}</div>`);
    if (f && aLancar.length) av.push(`<div class="card"><div class="ahead"><h3>Despesas a lançar no Volpe: ${aLancar.length} · ${brl(aLancar.reduce((a, m) => a + +m.valor, 0))}</h3><button data-filtvolpe="1">Ver só essas</button></div></div>`);
    $("pcAvisos").innerHTML = av.length ? `<div class="pcav">${av.join("")}</div>` : ""; }
    $("pcVolpeL").style.display = !sd && (f || MV.some((m) => m.natureza === "despesa")) ? "" : "none";
    // tabela
    const q = fBusca.toLowerCase().trim();
    const arr = MV.filter((m) => noPeriodo(m) && (!fConta || m.conta === fConta) && (!fNat || m.natureza === fNat) && (!soVolpe || (m.natureza === "despesa" && m.status === "ativo" && !m.volpe_em))
      && (!q || [m.descricao, m.categoria, m.segmento, nome(m.criado_por), NAT[m.natureza]].some((x) => String(x || "").toLowerCase().includes(q))));
    $("pcTab").innerHTML = `<thead><tr><th class="l">Data</th><th class="l">Quem</th><th class="l">Conta</th><th class="l">Operação</th><th class="l">Descrição</th><th class="l">Categoria / segmento</th><th>Valor</th><th class="l">Recibo</th><th class="l">Volpe</th><th></th></tr></thead><tbody>${
      arr.map((m) => { const c = m.status === "cancelado", vol = m.natureza === "despesa" && !c;
        return `<tr data-id="${m.id}" class="${c ? "cancel" : ""}"><td class="l">${dmy(m.data)}</td><td class="l">${esc(nome(m.criado_por))}</td><td class="l"><span class="tag ct-${m.conta}" style="margin:0">${CONTA[m.conta].replace(" (caixa interno)", "")}</span></td>
          <td class="l">${NAT[m.natureza]}${c ? ' <span class="tag">cancelado</span>' : ""}</td><td class="wrapcell">${esc(m.descricao || "")}${c && m.motivo ? `<div class="mute">Cancelado: ${esc(m.motivo)}</div>` : ""}</td>
          <td class="l">${esc(m.categoria || "")}${m.segmento ? `<div class="mute">${esc(m.segmento)}</div>` : ""}</td>
          <td class="${m.sentido === "saida" ? "neg" : "pos"}"><b>${m.sentido === "saida" ? "−" : "+"}${fmt(+m.valor)}</b></td>
          <td class="l">${m.anexo ? `<button class="link" data-anx="${esc(m.anexo)}">📷 ver</button>` : ""}</td>
          <td class="l">${vol ? (m.volpe_em ? `<span class="tag ok" title="${esc(nome(m.volpe_por))} · ${when(m.volpe_em)}">✔ lançado</span>${f ? ` <button class="link" data-desf="${m.id}">desfazer</button>` : ""}` : f ? `<button data-volpe="${m.id}">Lançar…</button>` : '<span class="tag warn">a lançar</span>') : ""}</td>
          <td>${!c && !m.volpe_em && ((e && (m.natureza === "despesa" || m.natureza === "transferencia" || f)) || (sd && m.natureza === "despesa" && m.criado_por === ctx.user.id)) ? `<button class="link" data-canc="${m.id}">cancelar</button>` : ""}</td></tr>`; }).join("") || `<tr><td colspan="10" class="l mute">Nenhum lançamento no período.</td></tr>`}</tbody>`;
    const ent = arr.filter((m) => m.status === "ativo" && m.sentido === "entrada").reduce((a, m) => a + +m.valor, 0), sai = arr.filter((m) => m.status === "ativo" && m.sentido === "saida").reduce((a, m) => a + +m.valor, 0);
    $("pcInfo").textContent = `${arr.length} lançamento(s) · entradas ${brl(ent)} · saídas ${brl(sai)}`;
    ULT = arr;
    $("pcCont").innerHTML = CONT.length ? `<thead><tr><th class="l">Quando</th><th class="l">Quem</th><th class="l">Conta</th><th>Contado</th><th>No sistema</th><th>Diferença</th><th class="l">Obs.</th></tr></thead><tbody>${CONT.map((c) => { const d = Math.round((c.total - c.saldo_sistema) * 100) / 100; return `<tr><td class="l">${when(c.criado_em)}</td><td class="l">${esc(nome(c.criado_por))}</td><td class="l">${CONTA[c.conta]}</td><td>${fmt(+c.total)}</td><td>${fmt(+c.saldo_sistema)}</td><td class="${d ? "neg" : "pos"}"><b>${d === 0 ? "✓ bate" : (d > 0 ? "+" : "−") + fmt(Math.abs(d))}</b></td><td class="l">${esc(c.obs || "")}</td></tr>`; }).join("")}</tbody>` : `<tbody><tr><td class="mute">Nenhuma contagem registrada.</td></tr></tbody>`;
    if (VER_COMO) for (const b of main.querySelectorAll("#pcBtns button, [data-canc], [data-res], [data-cancsup]")) { b.disabled = true; b.title = 'Modo "Ver como": somente leitura'; }
  }
  let ULT = [];

  // ---------- ações ----------
  const contaSel = (id, sel) => `<select id="${id}">${Object.entries(CONTA).map(([k, n]) => `<option value="${k}" ${k === sel ? "selected" : ""}>${n}</option>`).join("")}</select>`;
  const rpc = async (fn, args) => { const { error } = await sb.rpc(fn, args); if (error) return limpaErro(error); await carregar(); };
  async function enviarFoto(file) {
    if (file.size > 10 * 1024 * 1024) throw new Error("Arquivo maior que 10 MB.");
    let f = file;
    if (/^image\/(jpeg|png|webp)$/.test(f.type) && f.size > 600 * 1024) { try { const img = await createImageBitmap(f), k = Math.min(1, 1800 / Math.max(img.width, img.height)), c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); const b = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.82)); if (b && b.size < f.size) f = new File([b], "recibo.jpg", { type: "image/jpeg" }); } catch {} }
    const nome = f.name.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w.-]+/g, "_").slice(-60);
    const caminho = `${cofre}/${ymd(new Date())}/${Date.now()}-${nome}`;
    const up = await sb.storage.from("pc-anexos").upload(caminho, f, { contentType: f.type || "application/octet-stream" });
    if (up.error) throw new Error(/mime|type/i.test(up.error.message) ? "Envie foto (JPG/PNG) ou PDF." : up.error.message);
    return caminho;
  }
  async function acao(a) {
    if (a === "despesa") return pedirValor({ titulo: `Nova despesa · ${locNome(cofre)}`, botao: "Lançar despesa", campos: `
      <label><span>O que foi comprado / pago</span><textarea id="dDesc" rows="2" required></textarea></label>
      <div class="osform2"><label><span>Valor (R$)</span><input id="dVal" inputmode="decimal" required placeholder="0,00"></label><label><span>Data</span><input type="date" id="dData" value="${ymd(new Date())}" max="${ymd(new Date())}"></label>
      <label class="full"><span>Categoria</span><select id="dCat">${CATS.map((c) => `<option>${c}</option>`).join("")}</select></label></div>
      <label><span>Foto do recibo / nota (obrigatória)</span><input type="file" id="dFoto" accept="image/*,application/pdf" required></label>
      <p class="mute">Sai da conta Despesas${soDesp(cofre) ? "" : ` (saldo atual ${brl(saldo("despesas"))})`}. O financeiro define o segmento e lança no Volpe.</p>`,
      ok: async () => { const v = parse($("dVal").value); if (!(v > 0)) return "Informe o valor."; if (!$("dFoto").files[0]) return "Anexe a foto do recibo."; let cam; try { cam = await enviarFoto($("dFoto").files[0]); } catch (e) { return e.message; }
        return rpc("pc_despesa", { p_cofre: cofre, p_valor: v, p_descricao: $("dDesc").value, p_categoria: $("dCat").value, p_anexo: cam, p_data: $("dData").value || null }); } });
    if (a === "transf") return pedirValor({ titulo: "Transferência entre contas", botao: "Transferir", campos: `<div class="osform2"><label><span>De</span>${contaSel("tDe", "cofre")}</label><label><span>Para</span>${contaSel("tPara", "troco")}</label><label><span>Valor (R$)</span><input id="tVal" inputmode="decimal" required placeholder="0,00"></label><label><span>Observação <span class="mute">(opcional)</span></span><input id="tObs" maxlength="200"></label></div>`,
      ok: async () => { const v = parse($("tVal").value); if (!(v > 0)) return "Informe o valor."; if ($("tDe").value === $("tPara").value) return "Escolha contas diferentes."; return rpc("pc_transferir", { p_cofre: cofre, p_de: $("tDe").value, p_para: $("tPara").value, p_valor: v, p_obs: $("tObs").value || null }); } });
    if (a === "supr") {
      const { data: pap } = await sb.from("os_papeis").select("usuario_id,local").eq("papel", "operadora").in("local", LOC.filter((l) => l.codigo === cofre || l.cofre === cofre).map((l) => l.codigo));
      const ops = (pap || []).filter((p, i, A) => A.findIndex((x) => x.usuario_id === p.usuario_id && x.local === p.local) === i);
      if (!ops.length) return alert("Nenhuma operadora cadastrada nesta loja (Administração → papéis nas lojas).");
      return pedirValor({ titulo: "Suprimento (troco → gaveta)", botao: "Enviar suprimento", campos: `<label><span>Para qual operadora</span><select id="sOp">${ops.map((p) => `<option value="${p.usuario_id}|${p.local}">${esc(nome(p.usuario_id))} · ${esc(locNome(p.local))}</option>`).join("")}</select></label><label><span>Valor (R$)</span><input id="sVal" inputmode="decimal" required placeholder="0,00"></label><label><span>Observação <span class="mute">(opcional)</span></span><input id="sObs" maxlength="200"></label><p class="mute">Troco disponível: ${brl(saldo("troco"))}. Sai do troco quando a operadora confirmar que recebeu.</p>`,
        ok: async () => { const v = parse($("sVal").value); if (!(v > 0)) return "Informe o valor."; const [op, lc] = $("sOp").value.split("|"); return rpc("caixa_suprimento", { p_local: lc, p_operadora: op, p_valor: v, p_obs: $("sObs").value || null }); } });
    }
    if (a === "contar") return calculadora({ titulo: `Contagem · ${locNome(cofre)}`, extra: `<label><span>Conta contada</span>${contaSel("kConta", "cofre")}</label><label><span>Observação <span class="mute">(opcional)</span></span><input id="kObs" maxlength="300"></label>`,
      ok: async ({ cedulas }) => { const { data, error } = await sb.rpc("pc_contar", { p_cofre: cofre, p_conta: $("kConta").value, p_cedulas: cedulas, p_obs: $("kObs").value || null }); if (error) return limpaErro(error); await carregar(); const d = +data; alert(d === 0 ? "Contagem registrada: bate com o sistema ✓" : `Contagem registrada. Diferença de ${d > 0 ? "+" : "−"}${fmt(Math.abs(d))} em relação ao sistema.`); } });
    if (a === "deposito") return pedirValor({ titulo: `Pedir depósito · ${locNome(cofre)}`, botao: "Pedir depósito", campos: `<label><span>Valor a depositar (R$)</span><input id="eVal" inputmode="decimal" required placeholder="0,00"></label><label><span>Onde depositar / instruções</span><input id="eDesc" required placeholder="ex.: Itaú, conta da Goldmix Fortaleza"></label><p class="mute">Cofre atual: ${brl(saldo("cofre"))}. O gerente registra o depósito com o comprovante; depois você confere no extrato.</p>`,
      ok: async () => { const v = parse($("eVal").value); if (!(v > 0)) return "Informe o valor."; const { error } = await sb.from("os").insert({ tipo: "deposito", local: cofre, descricao: $("eDesc").value.trim(), valor: v, solicitante: ctx.user.id }); if (error) return limpaErro(error); await carregar(); } });
    if (a === "ajuste") return pedirValor({ titulo: "Ajuste de saldo", botao: "Lançar ajuste", campos: `<p class="mute">Use para o saldo inicial de cada conta ou para corrigir uma diferença de contagem. Fica registrado com o motivo.</p><div class="osform2"><label><span>Conta</span>${contaSel("aConta", "cofre")}</label><label><span>Tipo</span><select id="aSent"><option value="entrada">Entrada (+)</option><option value="saida">Saída (−)</option></select></label><label><span>Valor (R$)</span><input id="aVal" inputmode="decimal" required placeholder="0,00"></label><label><span>Motivo</span><input id="aMot" required placeholder="ex.: saldo inicial (Goldflow)"></label></div>`,
      ok: async () => { const v = parse($("aVal").value); if (!(v > 0)) return "Informe o valor."; return rpc("pc_ajuste", { p_cofre: cofre, p_conta: $("aConta").value, p_sentido: $("aSent").value, p_valor: v, p_motivo: $("aMot").value }); } });
  }
  main.addEventListener("click", async (ev) => {
    const b = ev.target.closest("button"); if (!b || !main.contains(b)) return;
    if (b.dataset.a) return acao(b.dataset.a);
    if (b.dataset.filtvolpe) { soVolpe = true; $("pcVolpe").checked = true; fPer = "tudo"; $("pcPer").value = "tudo"; render(); return $("pcTab").scrollIntoView({ behavior: "smooth" }); }
    if (b.dataset.anx) { const { data, error } = await sb.storage.from("pc-anexos").createSignedUrl(b.dataset.anx, 300); if (error) return alert(error.message); return window.open(data.signedUrl, "_blank", "noopener"); }
    if (b.dataset.res) { const ok = !!b.dataset.ok; let mot = null; if (!ok) { mot = prompt("Motivo da recusa (ex.: valor recebido diferente)"); if (!mot) return; } b.disabled = true; const { error } = await sb.rpc("caixa_resolver", { p_id: +b.dataset.res, p_aceitar: ok, p_motivo: mot }); if (error) alert(limpaErro(error)); return carregar(); }
    if (b.dataset.cancsup) { if (!confirm("Cancelar este suprimento?")) return; const { error } = await sb.rpc("caixa_cancelar_mov", { p_id: +b.dataset.cancsup }); if (error) alert(limpaErro(error)); return carregar(); }
    if (b.dataset.canc) return pedirValor({ titulo: "Cancelar lançamento", botao: "Cancelar lançamento", campos: `<label><span>Motivo</span><input id="cMot" required></label>`, ok: () => rpc("pc_cancelar", { p_id: +b.dataset.canc, p_motivo: $("cMot").value }) });
    if (b.dataset.volpe) { const m = MV.find((x) => x.id === +b.dataset.volpe); return pedirValor({ titulo: "Lançar no Volpe", botao: "✔ Lançado no Volpe", campos: `<p><b>${brl(+m.valor)}</b> · ${esc(m.descricao || "")} <span class="mute">(${esc(m.categoria || "sem categoria")})</span></p><label><span>Segmento usado no Volpe</span><input id="vSeg" required placeholder="ex.: MATERIAL DE LIMPEZA" value="${esc(m.segmento || "")}"></label>`, ok: () => rpc("pc_volpe", { p_id: m.id, p_segmento: $("vSeg").value, p_desfazer: false }) }); }
    if (b.dataset.desf) { if (!confirm("Desfazer o lançamento no Volpe?")) return; const e = await rpc("pc_volpe", { p_id: +b.dataset.desf, p_segmento: null, p_desfazer: true }); if (e) alert(e); return; }
    if (b.dataset.dep) { const o = DEP.find((x) => x.id === +b.dataset.dep); return pedirValor({ titulo: `Registrar depósito · ${brl(+o.valor)}`, botao: "Registrar depósito", campos: `<p class="mute">${esc(o.descricao)}</p><label><span>Comprovante do depósito</span><input type="file" id="gFoto" accept="image/*,application/pdf" required></label><p class="mute">O valor sai do cofre. O financeiro confere no extrato.</p>`,
      ok: async () => { const f = $("gFoto").files[0]; if (!f) return "Anexe o comprovante."; const cam = `${o.id}/${Date.now()}-${f.name.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w.-]+/g, "_").slice(-60)}`;
        const up = await sb.storage.from("os-anexos").upload(cam, f, { contentType: f.type }); if (up.error) return up.error.message;
        const { error: e1 } = await sb.from("os_anexos").insert({ os_id: o.id, caminho: cam, nome: f.name, tipo: "comprovante", por: ctx.user.id }); if (e1) return limpaErro(e1);
        return rpc("pc_depositar", { p_os: o.id }); } }); }
    if (b.dataset.depok) { if (!confirm("Confirmar que o depósito apareceu no extrato?")) return; b.disabled = true; const { error } = await sb.rpc("os_acao", { p_id: +b.dataset.depok, p_acao: "banco", p_texto: "Conferido no extrato" }); if (error) alert(limpaErro(error)); return carregar(); }
  });
  $("pcCofre").onchange = () => { cofre = $("pcCofre").value; try { localStorage.setItem("pc_cofre", cofre); } catch {} carregar(); };
  $("pcBusca").oninput = () => { fBusca = $("pcBusca").value; render(); };
  $("pcConta").onchange = () => { fConta = $("pcConta").value; render(); };
  $("pcNat").onchange = () => { fNat = $("pcNat").value; render(); };
  $("pcPer").onchange = () => { fPer = $("pcPer").value; render(); };
  $("pcVolpe").onchange = () => { soVolpe = $("pcVolpe").checked; render(); };
  $("pcExp").onclick = () => {
    if (!window.XLSX) return alert("A planilha ainda está carregando. Tente de novo em alguns segundos.");
    const linhas = ULT.map((m) => ({ Data: dmy(m.data), Quem: nome(m.criado_por), Conta: CONTA[m.conta], Operação: NAT[m.natureza], Descrição: m.descricao || "", Categoria: m.categoria || "", Segmento: m.segmento || "", Valor: (m.sentido === "saida" ? -1 : 1) * +m.valor, Situação: m.status, "Lançado no Volpe": m.volpe_em ? when(m.volpe_em) : "" }));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(linhas), "Prestação"); XLSX.writeFile(wb, `Prestação de contas ${locNome(cofre)} ${ymd(new Date())}.xlsx`);
  };
  // outra pessoa mudou algo (aviso em tempo real): recarrega esta tela sem perder filtros
  let tRec = null; const recarregar = () => { if (!main.isConnected) return document.removeEventListener("os-mudou", recarregar); clearTimeout(tRec); tRec = setTimeout(() => { if (main.isConnected && !document.querySelector(".modal")) carregar(); }, 800); };
  document.addEventListener("os-mudou", recarregar);
  await inicio();
}
