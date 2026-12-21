// Fiscal — fila de emissão de NF e cupom (substitui a planilha "FISCAL" do Drive).
// A sincronização traz do Volpe os pedidos do mês atual; o banco (SQL 23) decide em qual lista cada um cai, usando as
// listas de clientes cuidadas aqui. A operadora emite no Volpe/Vixen e marca o pedido; quando o Volpe registra a
// NF ou o cupom, o pedido vai sozinho para "Emitidas".
import { sb, ctx, VER_COMO, podeVer, podeEditar, ehOperadora } from "./app.js?v=20261221141208";
import { $, esc, fmt, brl, dmy, when, short, ymd } from "./util.js?v=20261221141208";
import { EMP } from "./config.js?v=20261221141208";

const MARCAS = { feito: "Feito", pendente: "Pendente", irregular: "Irregular", sem_cadastro: "Sem cadastro", fat_manual: "Fat. manual" };
const TIPOL = { cupom: "Cupom", pede_nf: "Pede NF", nf_faturada: "NF faturada" };
const TIPOL_DESC = { cupom: "vai para a lista de cupom", pede_nf: "sempre NF (mesmo sem inscrição estadual ou estando na lista de cupom; pago em dinheiro continua sem emitir)", nf_faturada: "sempre NF, sem esperar o pagamento no caixa (espera só o LAB; pago em dinheiro continua sem emitir)" };
const MOTIVOS = ["Não quer NF", "CNPJ irregular", "Cadastro incompleto", "Sem inscrição estadual", "Pessoa física", "Lista antiga (irregulares)"];
const ESPERA = { AGUARDAR_CAIXA: "Aguardando pagamento no caixa", AGUARDAR_LAB: "Aguardando produção LAB", DINHEIRO: "Pago em dinheiro — não emitir" };
const limpaErro = (e) => { const t = e?.message || String(e); return /row-level security/i.test(t) ? "Você não tem permissão para isso." : t.replace(/^.*?ERROR:\s*/i, ""); };

// quem vê: módulo fiscal (financeiro) ou operadora de caixa
export const veFiscal = () => ctx.perfil.admin || podeVer("fiscal") || ctx.papeis.some((p) => p.papel === "operadora");
const editaListas = () => !VER_COMO && (ctx.perfil.admin || (!ehOperadora() && ctx.perms.some((p) => p.modulo === "fiscal" && p.pode_editar)));

export async function telaFiscal(main) {
  const { data: locs } = await sb.from("os_locais").select("codigo,empresa,ativo");
  const opEmp = new Set((locs || []).filter((l) => l.ativo && ctx.papeis.some((p) => p.papel === "operadora" && p.local === l.codigo)).map((l) => l.empresa));
  const emps = EMP.filter(([k]) => ctx.perfil.admin || podeVer("fiscal", k) || opEmp.has(k)).map(([k]) => k);
  // Next Express: pedidos de prescrição/serviço (tipo 5) lançados na empresa 1 — emitidos por Fortaleza, mas numa lista à parte
  const und = (r) => (r.empresa === "FOR" && +r.tipo === 5 ? "NEX" : r.empresa);
  const undNome = (k) => (k === "NEX" ? "NEXT EXPRESS" : short(k));
  const unds = () => emps.flatMap((k) => (k === "FOR" ? ["FOR", "NEX"] : [k]));
  const fin = ctx.perfil.admin || (podeVer("fiscal") && !ehOperadora()); // financeiro: totais, listas e Faturamento %; operadora: só a fila
  const podeMarcar = (e) => !VER_COMO && (ctx.perfil.admin || podeEditar("fiscal", e) || opEmp.has(e));
  // unidade aberta: a última escolhida; senão a loja da própria operadora; nunca tudo misturado para quem não é do financeiro
  const minhaEmp = (() => { const ls = (locs || []).filter((l) => l.ativo && ctx.papeis.some((p) => p.papel === "operadora" && p.local === l.codigo)); const prop = ls.find((l) => l.codigo === l.empresa) || ls[0]; return prop ? prop.empresa : null; })();
  let fEmp = (() => { let v = null; try { v = localStorage.getItem("fiscal_emp"); } catch {} if (v === "" && fin) return ""; if (unds().includes(v)) return v; return emps.includes(minhaEmp) ? minhaEmp : emps[0] || ""; })();
  let fAba = "nf", fBusca = "", fMarca = "", fEsp = "", fTipoL = "cupom", fInativos = false, fBuscaL = "";
  let P = [], L = [], NOMES = {}, atualizado = null, PC = null, fPerc = "40";
  const ini = ymd(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const mesNome = new Date().toLocaleDateString("pt-BR", { month: "long", year: "numeric" });

  main.innerHTML = `
<header class="band hero" style="padding-bottom:18px"><div class="wrap">
  <div class="top"><div><h1>Fiscal · emissão de NF e cupom</h1><div class="mute">Pedidos de ${esc(mesNome)} já liberados para emitir. Emita no Volpe/Vixen e marque aqui — quando o Volpe registrar, o pedido sai da fila sozinho.</div></div>
    <div class="filters">${unds().length > 1 ? `<div class="chips fEmpC" id="fEmpC" role="group" aria-label="Unidade"></div>` : ""}</div></div>
  <div class="kpis kpi6" id="fKpis"></div>
  <div class="mute" id="fSync" style="margin-top:10px"></div>
</div></header>
<section class="band"><div class="wrap card">
  <div class="abas" id="fAbas" role="tablist" aria-label="Listas"></div>
  <div id="fCorpo"></div>
</div></section>`;
  if ($("fEmpC")) $("fEmpC").onclick = (e) => { const b = e.target.closest("button[data-emp]"); if (!b) return; fEmp = b.dataset.emp; try { localStorage.setItem("fiscal_emp", fEmp); } catch {} desenhar(); };

  async function carregar() {
    const out = [];
    for (let i = 0; ; i += 1000) {
      const { data, error } = await sb.from("fiscal_pedidos").select("pk,nr,dt_pedido,tipo,empresa,cliente,cliente_nome,razao,cnpj,ie,valor,formas,etapa,nr_fiscal,dh_recebido,destino,sem_ie,pede_nf,faturada,lista_cupom,motivo_lista,obs_lista,marca,marca_obs,marca_por,marca_em,sincronizado_em")
        .gte("dt_pedido", ini).order("nr").range(i, i + 999);
      if (error) throw error; out.push(...data); if (data.length < 1000) break;
    }
    P = out;
    const { data: st } = await sb.from("sincronizacao_status").select("verificado_em").eq("id", 1).maybeSingle();
    atualizado = st?.verificado_em || null;
  }
  async function carregarListas() {
    const out = [];
    for (let i = 0; ; i += 1000) {
      const { data, error } = await sb.from("fiscal_clientes").select("id,tipo,cod_cliente,nome,motivo,observacao,ativo,criado_por,criado_em,alterado_por,alterado_em").order("nome").range(i, i + 999);
      if (error) throw error; out.push(...data); if (data.length < 1000) break;
    }
    L = out;
  }
  async function carregarNomes() { const { data } = await sb.rpc("nomes_usuarios"); for (const u of data || []) NOMES[u.id] = u.nome; }

  const daEmp = () => P.filter((r) => !fEmp || und(r) === fEmp);
  const feito = (r) => r.destino === "NF_EMITIDA" || r.destino === "CUPOM_EMITIDO" || r.marca === "feito";
  const naFila = (d) => (r) => r.destino === d && r.marca !== "feito";
  const ABAS = [
    ["nf", "Emitir NF", naFila("EMITIR_NF")],
    ["cupom", "Emitir cupom", naFila("EMITIR_CUPOM")],
    ["aguard", "Aguardando", (r) => ESPERA[r.destino] && r.marca !== "feito"],
    ["emit", "Emitidas", feito],
  ];
  // busca sem acento; com várias palavras, todas precisam aparecer (nº do pedido, código, nome fantasia ou razão social)
  const semAcento = (t) => String(t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
  const busca = (r) => {
    const ps = semAcento(fBusca).split(/\s+/).filter(Boolean);
    if (!ps.length) return true;
    const alvo = [r.nr, r.cliente, r.cliente_nome, r.razao].map(semAcento).join(" | ");
    return ps.every((p) => alvo.includes(p));
  };

  function kpis() {
    const B = daEmp(), n = (f) => B.filter(f).length, v = (f) => B.filter(f).reduce((a, r) => a + (+r.valor || 0), 0);
    const nfE = n((r) => r.destino === "NF_EMITIDA"), cuE = n((r) => r.destino === "CUPOM_EMITIDO");
    const pend = n((r) => r.marca && r.marca !== "feito" && (r.destino === "EMITIR_NF" || r.destino === "EMITIR_CUPOM"));
    $("fKpis").innerHTML = [
      ["NF a emitir", n(naFila("EMITIR_NF")), ""],
      ["Cupons a emitir", n(naFila("EMITIR_CUPOM")), ""],
      ["Com pendência", pend, "marcados Pendente, Irregular…"],
      ["Aguardando pagamento", n((r) => r.destino === "AGUARDAR_CAIXA"), `LAB em produção: ${n((r) => r.destino === "AGUARDAR_LAB")}`],
      ["Dinheiro (não emitir)", n((r) => r.destino === "DINHEIRO"), ""],
      ["Emitidas no mês", nfE + cuE, `${nfE} NF · ${cuE} cupons`],
    ].map(([t, a, b]) => `<div class="card kpi"><div class="mute">${t}</div><div class="num">${a}</div>${b ? `<div class="mute">${b}</div>` : ""}</div>`).join("");
    $("fSync").textContent = atualizado ? `Volpe verificado em ${when(atualizado)} · atualiza sozinho a cada minuto` : "";
  }

  function desenhar() {
    if (!main.isConnected || !$("fKpis")) return; // a pessoa já saiu da página
    if ($("fEmpC")) { // uma unidade por vez, com quantos pedidos faltam emitir em cada uma
      const falta = (k) => P.filter((r) => (!k || und(r) === k) && (r.destino === "EMITIR_NF" || r.destino === "EMITIR_CUPOM") && r.marca !== "feito").length;
      $("fEmpC").innerHTML = [...unds().map((k) => [k, undNome(k)]), ...(fin ? [["", "Todas"]] : [])].map(([k, n]) => `<button type="button" data-emp="${k}" aria-pressed="${k === fEmp}">${esc(n)}<span class="cnt">${falta(k)}</span></button>`).join("");
    }
    kpis();
    const B = daEmp();
    const abas = [...ABAS.map(([k, nm, f]) => [k, nm, B.filter(f).length]), ...(fin ? [["listas", "Listas de clientes", L.filter((c) => c.ativo).length]] : [])];
    $("fAbas").innerHTML = abas.map(([k, nm, c]) => `<button role="tab" data-a="${k}" aria-selected="${k === fAba}">${nm}<span class="cnt">${c}</span></button>`).join("");
    if (fAba === "listas") return desenharListas();
    const f = ABAS.find((a) => a[0] === fAba)[2];
    let R = B.filter(f).filter(busca);
    if (fAba === "nf" || fAba === "cupom") R = R.filter((r) => !fMarca || (fMarca === "_" ? !r.marca : r.marca === fMarca));
    if (fAba === "aguard") R = R.filter((r) => !fEsp || r.destino === fEsp);
    const filtros = `<div class="osfil">
      <input type="search" id="fiscBusca" autocomplete="off" placeholder="🔍 Nº do pedido, nome ou código do cliente" aria-label="Buscar" value="${esc(fBusca)}">
      <button type="button" id="fiscBuscar">Buscar</button>
      ${fAba === "nf" || fAba === "cupom" ? `<select id="fMarca" aria-label="Marcação"><option value="">Todas as marcações</option><option value="_" ${fMarca === "_" ? "selected" : ""}>Sem marcação</option>${Object.entries(MARCAS).filter(([k]) => k !== "feito").map(([k, n]) => `<option value="${k}" ${fMarca === k ? "selected" : ""}>${n}</option>`).join("")}</select>` : ""}
      ${fAba === "aguard" ? `<select id="fEsp" aria-label="Motivo"><option value="">Todos os motivos</option>${Object.entries(ESPERA).map(([k, n]) => `<option value="${k}" ${fEsp === k ? "selected" : ""}>${n}</option>`).join("")}</select>` : ""}
      <button type="button" id="fExp" data-exp>Exportar Excel</button></div>`;
    let tab;
    const emp = !fEmp && unds().length > 1;
    const cli = (r) => `<b>${esc(r.cliente_nome || r.razao || "")}</b> <span class="mute">${r.cliente ?? ""}</span>${r.razao && r.cliente_nome && semAcento(r.razao) !== semAcento(r.cliente_nome) ? `<div class="mute" title="Razão social">${esc(r.razao)}</div>` : ""}${r.obs_lista ? `<div class="fobs">⚠ ${esc(r.obs_lista)}</div>` : ""}`;
    const pq = (r) => (r.destino === "EMITIR_CUPOM" ? `<span class="tag">${esc(r.lista_cupom ? r.motivo_lista || "lista de cupom" : "sem inscrição estadual")}</span>` : r.destino === "EMITIR_NF" && (r.pede_nf || r.faturada) ? `<span class="tag ok">${r.faturada ? "NF faturada" : "pede NF"}</span>` : "");
    const ped = (r) => `<button type="button" class="link fcopia" data-nr="${r.nr}" title="Copiar o nº do pedido">${r.nr}</button>`;
    if (fAba === "nf" || fAba === "cupom") {
      tab = `<thead><tr><th class="l">Pedido</th><th class="l">Data</th>${emp ? '<th class="l">Unid.</th>' : ""}<th class="l">Cliente</th><th>Valor</th><th class="l">Pagamento</th><th class="l">Marcação</th><th class="l">Observação</th></tr></thead><tbody>` +
        R.map((r) => { const ok = podeMarcar(r.empresa);
          return `<tr data-pk="${r.pk}" class="${r.marca ? "fm-" + r.marca : ""}"><td class="l">${ped(r)}</td><td class="l">${dmy(r.dt_pedido)}</td>${emp ? `<td class="l">${esc(undNome(und(r)))}</td>` : ""}
            <td class="wrapcell">${cli(r)} ${pq(r)}</td><td>${fmt(r.valor)}</td><td class="l mute">${esc(r.formas || "")}</td>
            <td class="l"><select class="fmarca" aria-label="Marcação do pedido ${r.nr}" ${ok ? "" : "disabled"}><option value="">— a emitir</option>${Object.entries(MARCAS).map(([k, n]) => `<option value="${k}" ${r.marca === k ? "selected" : ""}>${k === "feito" ? "✓ " : ""}${n}</option>`).join("")}</select></td>
            <td class="l"><input class="fobsin" aria-label="Observação do pedido ${r.nr}" value="${esc(r.marca_obs || "")}" placeholder="${ok ? "Observação…" : ""}" ${ok ? "" : "disabled"}>${r.marca_por ? `<div class="mute fquem">${esc(NOMES[r.marca_por] || "")} · ${when(r.marca_em)}</div>` : ""}</td></tr>`; }).join("") +
        `</tbody><tfoot><tr><td class="l" colspan="${emp ? 4 : 3}">${R.length} pedidos</td><td>${fin ? fmt(R.reduce((a, r) => a + (+r.valor || 0), 0)) : ""}</td><td colspan="3"></td></tr></tfoot>`;
    } else if (fAba === "aguard") {
      tab = `<thead><tr><th class="l">Pedido</th><th class="l">Data</th>${emp ? '<th class="l">Unid.</th>' : ""}<th class="l">Cliente</th><th>Valor</th><th class="l">Aguardando</th><th class="l">Pagamento</th></tr></thead><tbody>` +
        R.map((r) => `<tr><td class="l">${ped(r)}</td><td class="l">${dmy(r.dt_pedido)}</td>${emp ? `<td class="l">${esc(undNome(und(r)))}</td>` : ""}<td class="wrapcell">${cli(r)}</td><td>${fmt(r.valor)}</td>
          <td class="l">${ESPERA[r.destino]}${r.destino === "AGUARDAR_LAB" && r.etapa ? ` <span class="mute">· ${esc(r.etapa)}</span>` : ""}</td><td class="l mute">${esc(r.formas || "")}</td></tr>`).join("") +
        `</tbody><tfoot><tr><td class="l" colspan="${emp ? 4 : 3}">${R.length} pedidos</td><td>${fin ? fmt(R.reduce((a, r) => a + (+r.valor || 0), 0)) : ""}</td><td colspan="2"></td></tr></tfoot>`;
    } else {
      tab = `<thead><tr><th class="l">Pedido</th><th class="l">Data</th>${emp ? '<th class="l">Unid.</th>' : ""}<th class="l">Cliente</th><th>Valor</th><th class="l">Documento</th><th class="l">Marcado por</th></tr></thead><tbody>` +
        R.map((r) => { const doc = r.destino === "NF_EMITIDA" ? `NF ${r.nr_fiscal}` : r.destino === "CUPOM_EMITIDO" ? "Cupom" : `<span class="tag hot" title="Marcado como feito, mas o Volpe ainda não mostra a NF/cupom">confirmar no Volpe</span>`;
          return `<tr data-pk="${r.pk}"><td class="l">${ped(r)}</td><td class="l">${dmy(r.dt_pedido)}</td>${emp ? `<td class="l">${esc(undNome(und(r)))}</td>` : ""}<td class="wrapcell">${cli(r)}</td><td>${fmt(r.valor)}</td><td class="l">${doc}</td>
            <td class="l">${r.marca_por ? `${esc(NOMES[r.marca_por] || "")} <span class="mute">${when(r.marca_em)}</span>` : '<span class="mute">automático</span>'}${r.marca === "feito" && podeMarcar(r.empresa) ? ` <button type="button" class="link fdesf">desfazer</button>` : ""}</td></tr>`; }).join("") +
        `</tbody><tfoot><tr><td class="l" colspan="${emp ? 4 : 3}">${R.length} pedidos</td><td>${fin ? fmt(R.reduce((a, r) => a + (+r.valor || 0), 0)) : ""}</td><td colspan="2"></td></tr></tfoot>`;
    }
    // com busca: mostra também onde mais (outras unidades e abas) o pedido/cliente aparece
    let onde = "";
    if (fBusca.trim()) {
      const abasB = ABAS.filter(([k]) => k !== "listas"), achados = [];
      for (const k of [...unds(), ...(fin ? [""] : [])]) {
        if (k === "" ) continue;
        for (const [a, nm, fa] of abasB) {
          if (k === fEmp && a === fAba) continue;
          const n = P.filter((r) => und(r) === k && fa(r) && busca(r)).length;
          if (n && !(fEmp === "" && a === fAba)) achados.push(`<button type="button" class="link fOnde" data-emp="${k}" data-a="${a}">${esc(undNome(k))} · ${nm} (${n})</button>`);
        }
      }
      if (achados.length) onde = `<p class="mute" style="margin:8px 0 0">${R.length ? "Também" : "Não está aqui, mas"} aparece em: ${achados.join(" · ")}</p>`;
    }
    $("fCorpo").innerHTML = filtros + onde + (R.length ? `<div class="scroll"><table id="fTab" class="ftab">${tab}</table></div>` : `<p class="mute" style="padding:18px 0">Nada aqui${fBusca ? " com essa busca" : ""}.</p>`);
    const aplicar = (foco) => { const i = $("fiscBusca"); fBusca = i.value; const p = i.selectionStart; desenhar(); if (foco) { $("fiscBusca").focus(); $("fiscBusca").setSelectionRange(p, p); } };
    $("fiscBusca").oninput = () => aplicar(true);
    $("fiscBusca").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); aplicar(true); } };
    $("fiscBuscar").onclick = () => aplicar(false);
    for (const b of document.querySelectorAll(".fOnde")) b.onclick = () => { fEmp = b.dataset.emp; fAba = b.dataset.a; try { localStorage.setItem("fiscal_emp", fEmp); } catch {} desenhar(); };
    if ($("fMarca")) $("fMarca").onchange = (e) => { fMarca = e.target.value; desenhar(); };
    if ($("fEsp")) $("fEsp").onchange = (e) => { fEsp = e.target.value; desenhar(); };
    $("fExp").onclick = () => exportar(R);
  }

  async function marcar(pk, status, obs) {
    const r = P.find((x) => x.pk === pk); if (!r) return;
    const { error } = await sb.rpc("fiscal_marcar", { p_pk: pk, p_status: status || null, p_obs: obs || null });
    if (error) { alert(limpaErro(error)); desenhar(); return; }
    Object.assign(r, status || obs ? { marca: status || "pendente", marca_obs: obs || null, marca_por: ctx.user.id, marca_em: new Date().toISOString() } : { marca: null, marca_obs: null, marca_por: null, marca_em: null });
    desenhar();
  }
  $("fCorpo").addEventListener("change", (e) => {
    const tr = e.target.closest("tr[data-pk]"); if (!tr) return; const pk = +tr.dataset.pk, r = P.find((x) => x.pk === pk);
    if (e.target.classList.contains("fmarca")) marcar(pk, e.target.value, e.target.value ? r.marca_obs : "");
    else if (e.target.classList.contains("fobsin")) marcar(pk, r.marca || (e.target.value.trim() ? "pendente" : ""), e.target.value.trim());
  });
  $("fCorpo").addEventListener("click", (e) => {
    const c = e.target.closest(".fcopia");
    if (c) { navigator.clipboard?.writeText(c.dataset.nr).then(() => { const t = c.textContent; c.textContent = "copiado ✓"; setTimeout(() => (c.textContent = t), 1200); }).catch(() => {}); return; }
    if (e.target.closest(".fdesf")) { const pk = +e.target.closest("tr").dataset.pk, r = P.find((x) => x.pk === pk); marcar(pk, "", ""); }
  });
  $("fAbas").onclick = (e) => { const b = e.target.closest("button[data-a]"); if (!b) return; fAba = b.dataset.a; desenhar(); };

  function exportar(R) {
    if (!window.XLSX) return alert("Aguarde a página terminar de carregar e tente de novo.");
    const nome = fAba === "listas" ? "Listas de clientes" : ABAS.find((a) => a[0] === fAba)[1];
    const linhas = fAba === "listas"
      ? R.map((c) => ({ Nome: c.nome, "Cód": c.cod_cliente, Lista: TIPOL[c.tipo], Motivo: c.motivo || "", "Observação": c.observacao || "", Ativo: c.ativo ? "sim" : "não" }))
      : R.map((r) => ({ Pedido: r.nr, Data: dmy(r.dt_pedido), Unidade: undNome(und(r)), Cliente: r.cliente_nome, "Cód": r.cliente, Valor: +r.valor, Pagamento: r.formas || "", "Marcação": MARCAS[r.marca] || (feito(r) ? "Emitida" : ESPERA[r.destino] || ""), "Observação": r.marca_obs || "", "NF": r.nr_fiscal || "" }));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(linhas), nome.slice(0, 30));
    XLSX.writeFile(wb, `Fiscal ${nome} ${ymd(new Date())}.xlsx`);
  }

  // ---------------- listas de clientes ----------------
  async function carregarPerc() {
    const out = [];
    for (let i = 0; ; i += 1000) {
      const { data, error } = await sb.from("fiscal_percentual").select("cliente,nome,razao,cnpj,ie,perc_cadastrado,perc,alterado_em,ultimo_pedido").order("nome").range(i, i + 999);
      if (error) throw error; out.push(...data); if (data.length < 1000) break;
    }
    PC = out;
  }
  const chipsListas = () => `<div class="chips" role="group" aria-label="Lista">${Object.entries(TIPOL).map(([k, n]) => `<button type="button" data-t="${k}" aria-pressed="${k === fTipoL}">${n}<span class="cnt">${L.filter((c) => c.tipo === k && c.ativo).length}</span></button>`).join("")}<button type="button" data-t="perc" aria-pressed="${fTipoL === "perc"}">Faturamento % (Volpe)${PC ? `<span class="cnt">${PC.length}</span>` : ""}</button></div>`;
  function ligarChips() { $("fCorpo").querySelector(".chips").onclick = (e) => { const b = e.target.closest("button[data-t]"); if (b) { fTipoL = b.dataset.t; desenhar(); } }; }
  function desenharPerc() {
    if (!PC) { $("fCorpo").innerHTML = chipsListas() + '<p class="mute">Carregando…</p>'; ligarChips(); carregarPerc().then(desenhar).catch((err) => { $("fCorpo").innerHTML = chipsListas() + `<p class="msg err">${esc(limpaErro(err))}</p>`; ligarChips(); }); return; }
    const q = fBuscaL.trim().toUpperCase(), naCupom = new Set(L.filter((c) => c.tipo === "cupom" && c.ativo && c.cod_cliente != null).map((c) => c.cod_cliente));
    const percs = [...new Set(PC.map((c) => String(+c.perc)))].sort((a, b) => a - b);
    const R = PC.filter((c) => (!fPerc || String(+c.perc) === fPerc) && (!q || (c.nome || "").toUpperCase().includes(q) || (c.razao || "").toUpperCase().includes(q) || String(c.cliente).includes(q)));
    $("fCorpo").innerHTML = chipsListas() + `<p class="mute" style="margin:4px 0 12px">Clientes cujo cadastro comercial no Volpe não está em 100% de nota (em branco vale 40%). Vem do Volpe a cada 30 min — para mudar, altere o cadastro comercial do cliente no Volpe.</p>
      <div class="osfil"><input type="search" id="lBusca" placeholder="🔍 Nome, razão social ou código" aria-label="Buscar" value="${esc(fBuscaL)}">
        <select id="pPerc" aria-label="Percentual"><option value="">Todos os percentuais</option>${percs.map((x) => `<option value="${x}" ${x === fPerc ? "selected" : ""}>${(+x).toLocaleString("pt-BR")}%</option>`).join("")}</select>
        <button type="button" id="fExp" data-exp>Exportar Excel</button></div>
      ${R.length ? `<div class="scroll"><table id="pTab"><thead><tr><th class="l">Cliente</th><th>Cód.</th><th class="l">CNPJ/CPF</th><th>% nota</th><th class="l">No cadastro</th><th class="l">Último pedido</th><th class="l">Lista de cupom</th></tr></thead><tbody>${
        R.slice(0, 1000).map((c) => `<tr><td class="wrapcell"><b>${esc(c.nome || "")}</b>${c.razao && c.razao !== c.nome ? `<div class="mute">${esc(c.razao)}</div>` : ""}</td><td>${c.cliente}</td><td class="l">${esc(c.cnpj || "")}</td>
          <td><b>${(+c.perc).toLocaleString("pt-BR")}%</b></td><td class="l mute">${c.perc_cadastrado == null || +c.perc_cadastrado === 0 ? "em branco" : (+c.perc_cadastrado).toLocaleString("pt-BR") + "%"}</td>
          <td class="l">${dmy(c.ultimo_pedido)}</td><td class="l">${naCupom.has(c.cliente) ? '<span class="tag">sim</span>' : ""}</td></tr>`).join("")}</tbody></table></div>${R.length > 1000 ? `<p class="mute">Mostrando 1.000 de ${R.length}. Use a busca.</p>` : `<p class="mute">${R.length} clientes</p>`}` : '<p class="mute" style="padding:18px 0">Nenhum cliente.</p>'}`;
    ligarChips();
    $("lBusca").oninput = (e) => { fBuscaL = e.target.value; const p = e.target.selectionStart; desenhar(); $("lBusca").focus(); $("lBusca").setSelectionRange(p, p); };
    $("pPerc").onchange = (e) => { fPerc = e.target.value; desenhar(); };
    $("fExp").onclick = () => { if (!window.XLSX) return; const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(R.map((c) => ({ Cliente: c.nome, "Razão social": c.razao, "Cód": c.cliente, "CNPJ/CPF": c.cnpj, "Inscrição estadual": c.ie || "", "% nota": +c.perc, "No cadastro": c.perc_cadastrado == null || +c.perc_cadastrado === 0 ? "em branco" : +c.perc_cadastrado, "Último pedido": dmy(c.ultimo_pedido), "Lista de cupom": naCupom.has(c.cliente) ? "sim" : "" }))), "Faturamento"); XLSX.writeFile(wb, `Clientes faturamento ${fPerc ? fPerc + "%" : "todos"} ${ymd(new Date())}.xlsx`); };
  }
  function desenharListas() {
    if (fTipoL === "perc") return desenharPerc();
    const ed = editaListas(), q = fBuscaL.trim().toUpperCase();
    const R = L.filter((c) => c.tipo === fTipoL && (fInativos || c.ativo) && (!q || c.nome.toUpperCase().includes(q) || String(c.cod_cliente ?? "").includes(q) || (c.motivo || "").toUpperCase().includes(q)));
    const semCod = L.filter((c) => c.tipo === fTipoL && c.ativo && c.cod_cliente == null).length;
    $("fCorpo").innerHTML = `${chipsListas()}
      <p class="mute" style="margin:4px 0 12px">Clientes nesta lista: ${TIPOL_DESC[fTipoL]}. Com código, vale para aquele código; sem código, vale para o nome exato do cadastro.${semCod ? ` <b>${semCod} sem código</b> — preencha quando puder, o nome pode mudar no cadastro.` : ""}</p>
      <div class="osfil"><input type="search" id="lBusca" placeholder="🔍 Nome, código ou motivo" aria-label="Buscar na lista" value="${esc(fBuscaL)}">
        <label class="mute" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="lInat" ${fInativos ? "checked" : ""} style="min-height:0;width:18px;height:18px"> mostrar desativados</label>
        ${ed ? `<button type="button" class="pri" id="lNovo">+ Adicionar cliente</button><button type="button" id="lImp">Importar planilha</button>` : ""}<button type="button" id="fExp" data-exp>Exportar Excel</button></div>
      ${R.length ? `<div class="scroll"><table id="lTab"><thead><tr><th class="l">Cliente</th><th>Cód.</th><th class="l">Motivo</th><th class="l">Observação</th><th class="l">Alterado</th>${ed ? "<th></th>" : ""}</tr></thead><tbody>${
        R.slice(0, 500).map((c) => `<tr data-id="${c.id}" class="${c.ativo ? "" : "inativo"}"><td class="wrapcell">${esc(c.nome)}${c.ativo ? "" : ' <span class="tag">desativado</span>'}</td><td>${c.cod_cliente ?? '<span class="tag">sem código</span>'}</td>
          <td class="l">${esc(c.motivo || "")}</td><td class="wrapcell">${esc(c.observacao || "")}</td><td class="l mute">${esc(NOMES[c.alterado_por || c.criado_por] || "")} ${dmy((c.alterado_em || c.criado_em || "").slice(0, 10))}</td>
          ${ed ? `<td><button type="button" class="link lEd">editar</button></td>` : ""}</tr>`).join("")}</tbody></table></div>${R.length > 500 ? `<p class="mute">Mostrando 500 de ${R.length}. Use a busca para achar o cliente.</p>` : ""}` : `<p class="mute" style="padding:18px 0">Nenhum cliente${q ? " com essa busca" : " nesta lista"}.</p>`}`;
    ligarChips();
    $("lBusca").oninput = (e) => { fBuscaL = e.target.value; const p = e.target.selectionStart; desenhar(); $("lBusca").focus(); $("lBusca").setSelectionRange(p, p); };
    $("lInat").onchange = (e) => { fInativos = e.target.checked; desenhar(); };
    $("fExp").onclick = () => exportar(R);
    if (!ed) return;
    $("lNovo").onclick = () => formCliente(null);
    $("lImp").onclick = importar;
    $("lTab")?.addEventListener("click", (e) => { if (!e.target.closest(".lEd")) return; formCliente(L.find((c) => c.id === +e.target.closest("tr").dataset.id)); });
  }

  function formCliente(c) {
    const m = document.createElement("div"); m.className = "modal"; document.body.appendChild(m);
    m.innerHTML = `<form class="card osmodal"><h2>${c ? "Editar cliente da lista" : "Adicionar cliente a uma lista"}</h2>
      <label>Lista<select id="cTipo">${Object.entries(TIPOL).map(([k, n]) => `<option value="${k}" ${(c?.tipo || (fTipoL === "perc" ? "cupom" : fTipoL)) === k ? "selected" : ""}>${n} — ${TIPOL_DESC[k]}</option>`).join("")}</select></label>
      <label>Código do cliente no Volpe<input id="cCod" inputmode="numeric" value="${c?.cod_cliente ?? ""}" placeholder="ex.: 10107"></label>
      <label>Nome<input id="cNome" required value="${esc(c?.nome || "")}"></label>
      <label>Motivo<input id="cMot" list="cMotL" value="${esc(c?.motivo || "")}"><datalist id="cMotL">${MOTIVOS.map((x) => `<option value="${esc(x)}">`).join("")}</datalist></label>
      <label>Observação para as operadoras<input id="cObs" value="${esc(c?.observacao || "")}" placeholder="ex.: emitir todas na Sr Óculos Presidente Kennedy"></label>
      ${c ? `<label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" id="cAtivo" ${c.ativo ? "checked" : ""} style="min-height:0;width:18px;height:18px"> Ativo (desmarque para tirar da lista sem apagar)</label>` : ""}
      <div class="bar" style="margin:0"><button class="pri" id="cOk">Salvar</button><button type="button" id="cCanc">Cancelar</button>${c ? '<button type="button" id="cDel" class="link" style="margin-left:auto">apagar</button>' : ""}</div><div class="msg" id="cMsg"></div></form>`;
    const msg = (t) => { $("cMsg").className = "msg err"; $("cMsg").textContent = t; };
    $("cCanc").onclick = () => m.remove();
    // código digitado → completa o nome com o cadastro dos pedidos do mês
    $("cCod").onchange = () => { const r = P.find((x) => String(x.cliente) === $("cCod").value.trim()); if (r && !$("cNome").value.trim()) $("cNome").value = r.cliente_nome || ""; };
    if (c) $("cDel").onclick = async () => { if (!confirm(`Apagar ${c.nome} da lista? Prefira desativar se quiser guardar o histórico.`)) return; const { error } = await sb.from("fiscal_clientes").delete().eq("id", c.id); if (error) return msg(limpaErro(error)); L = L.filter((x) => x.id !== c.id); m.remove(); await recarregar(); };
    m.querySelector("form").onsubmit = async (e) => {
      e.preventDefault();
      const cod = $("cCod").value.trim();
      if (cod && !/^\d+$/.test(cod)) return msg("O código precisa ser só números.");
      const row = { tipo: $("cTipo").value, cod_cliente: cod ? +cod : null, nome: $("cNome").value.trim(), motivo: $("cMot").value.trim() || null, observacao: $("cObs").value.trim() || null };
      if (c) row.ativo = $("cAtivo").checked;
      $("cOk").disabled = true;
      const { error } = c ? await sb.from("fiscal_clientes").update(row).eq("id", c.id) : await sb.from("fiscal_clientes").insert(row);
      if (error) { $("cOk").disabled = false; return msg(/duplicate|unique/i.test(error.message) ? "Este cliente já está nessa lista." : limpaErro(error)); }
      m.remove(); fTipoL = row.tipo; await carregarListas(); await recarregar();
    };
    $("cCod").focus();
  }

  function importar() {
    const m = document.createElement("div"); m.className = "modal"; document.body.appendChild(m);
    m.innerHTML = `<form class="card osmodal"><h2>Importar planilha de clientes</h2>
      <div class="mute">Planilha (.xlsx ou .csv) com as colunas <b>Nome</b> e <b>Cód</b> — igual à planilha CLIENTES IRREGULARES. Quem já está na lista é ignorado.</div>
      <label>Arquivo<input type="file" id="iArq" accept=".xlsx,.xls,.csv" required></label>
      <label>Colocar na lista<select id="iTipo">${Object.entries(TIPOL).map(([k, n]) => `<option value="${k}" ${k === fTipoL ? "selected" : ""}>${n}</option>`).join("")}</select></label>
      <label>Motivo (para todos)<input id="iMot" list="iMotL" value="Lista antiga (irregulares)"><datalist id="iMotL">${MOTIVOS.map((x) => `<option value="${esc(x)}">`).join("")}</datalist></label>
      <div class="bar" style="margin:0"><button class="pri" id="iOk">Importar</button><button type="button" id="iCanc">Cancelar</button></div><div class="msg" id="iMsg"></div></form>`;
    $("iCanc").onclick = () => m.remove();
    m.querySelector("form").onsubmit = async (e) => {
      e.preventDefault(); const msg = $("iMsg"), arq = $("iArq").files[0]; if (!arq || !window.XLSX) return;
      $("iOk").disabled = true; msg.className = "msg"; msg.textContent = "Lendo…";
      try {
        const wb = XLSX.read(await arq.arrayBuffer()); const linhas = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "" });
        const col = (o, ...ns) => { const k = Object.keys(o).find((x) => ns.includes(x.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""))); return k ? o[k] : ""; };
        const tipo = $("iTipo").value, motivo = $("iMot").value.trim() || null, norm = (s) => String(s || "").replace(/\s+/g, " ").trim().toUpperCase();
        const ja = new Set(L.filter((c) => c.tipo === tipo).map((c) => (c.cod_cliente ?? -1) + "|" + norm(c.nome)));
        const novos = [];
        for (const o of linhas) {
          const nome = String(col(o, "nome", "cliente") || "").replace(/\s+/g, " ").trim(); if (!nome) continue;
          const cr = String(col(o, "cod", "cod.", "codigo", "cod cliente") ?? "").replace(/\D/g, ""), cod = cr ? +cr : null;
          const k = (cod ?? -1) + "|" + norm(nome); if (ja.has(k)) continue; ja.add(k);
          novos.push({ tipo, cod_cliente: cod, nome, motivo });
        }
        if (!novos.length) { msg.textContent = "Nada novo para importar."; $("iOk").disabled = false; return; }
        for (let i = 0; i < novos.length; i += 500) {
          msg.textContent = `Gravando ${Math.min(i + 500, novos.length)} de ${novos.length}…`;
          const { error } = await sb.from("fiscal_clientes").insert(novos.slice(i, i + 500)); if (error) throw error;
        }
        m.remove(); fTipoL = tipo; await carregarListas(); await recarregar();
        alert(`${novos.length} clientes importados para a lista ${TIPOL[tipo]}.`);
      } catch (err) { $("iOk").disabled = false; msg.className = "msg err"; msg.textContent = limpaErro(err); }
    };
  }

  async function recarregar() { await carregar(); if (main.isConnected) desenhar(); }
  try {
    await Promise.all([carregar(), carregarListas(), carregarNomes()]);
  } catch (err) { $("fCorpo").innerHTML = `<p class="msg err">Não foi possível carregar: ${esc(limpaErro(err))}</p>`; return; }
  desenhar();

  // tempo real: a marcação de uma operadora aparece na hora para as outras; e a fila se atualiza a cada minuto
  const canal = sb.channel("fiscal_marcas_" + Math.random().toString(36).slice(2)).on("postgres_changes", { event: "*", schema: "public", table: "fiscal_marcas" }, (ev) => {
    const n = ev.new && ev.new.pk ? ev.new : null, pk = (n || ev.old || {}).pk, r = P.find((x) => x.pk === pk); if (!r) return;
    Object.assign(r, n ? { marca: n.status, marca_obs: n.observacao, marca_por: n.por, marca_em: n.em } : { marca: null, marca_obs: null, marca_por: null, marca_em: null });
    if (!main.contains(document.activeElement) || !document.activeElement.matches("input,select")) desenhar();
  }).subscribe();
  window.addEventListener("hashchange", () => { if (!main.isConnected || !$("fKpis")) { clearInterval(t); sb.removeChannel(canal); } });
  const t = setInterval(async () => {
    if (!main.isConnected) { clearInterval(t); sb.removeChannel(canal); return; }
    if (main.contains(document.activeElement) && document.activeElement.matches(".fobsin,.fmarca,#fiscBusca,#lBusca") || document.querySelector(".modal")) return; // não atrapalha quem está digitando
    try { await recarregar(); } catch {}
  }, 60000);
}
