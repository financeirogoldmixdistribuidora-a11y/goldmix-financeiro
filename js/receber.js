import { sb, ctx, podeVer, podeEditar, podeExportar, VER_COMO } from "./app.js?v=20261218161834";
import { $, esc, fmt, brl, ymd, dmy, when } from "./util.js?v=20261218161834";
import { UNID, situacao, juros, score, linhaFmt, barrasI25, mensagem, foneWhats, diasEntre } from "./receber_util.js?v=20261218161834";

/* Contas a receber · Cobrança — substitui o sistema de cobrança do Lucas Sousa.
   Dados do Volpe (receber_titulos, receber_clientes, receber_parcob) + histórico de cobrança feito aqui (receber_contatos).
   Painel · Boletos (atrasados / a vencer / pagos, mensagem de WhatsApp, linha digitável, PDF do boleto) · Clientes (score e risco). */

const EMPS = [["", "Todas"], ["FOR", "Fortaleza"], ["LAB", "NextLab"], ["BEL", "Belém"], ["NAT", "Natal"]];
const MES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const pct = (v) => (isFinite(v) ? (v * 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "%" : "–");
const RISCO = { Baixo: "ok", Moderado: "warn", Alto: "hot" };
const svg = (d) => `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICO = {
  alerta: svg('<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>'),
  relogio: svg('<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>'),
  ok: svg('<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>'),
  copiar: svg('<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>'),
  planilha: svg('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h8M10 9H8"/>'),
  baixar: svg('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>'),
};

export const veReceber = () => podeVer("receber");

export async function telaReceber(main) {
  const hoje = ymd(new Date()), edita = podeEditar("receber") && !VER_COMO;
  let T = [], C = new Map(), P = new Map(), K = [], EM = [], CFG = null, V = [], atualizado = null, emF = "aguardando", vEmp = "", vForma = "", vBusca = "";
  let f = { emp: "", ini: "2025-01-01", fim: "", base: "vencimento" }, aba = "painel", sub = "atrasado", docF = "BO", busca = "", cliF = "todos", buscaC = "";

  main.innerHTML = `
<header class="band hero" style="padding-bottom:18px"><div class="wrap">
  <div class="top"><div><h1>Contas a receber</h1><div class="mute">Boletos e títulos a receber do Volpe · cobrança, clientes e inadimplência</div></div>
    <div class="filters">
      <label class="mute">Empresa<br><select id="rEmp">${EMPS.map(([k, n]) => `<option value="${k}">${n}</option>`).join("")}</select></label>
      <label class="mute">De<br><input type="date" id="rIni" value="${f.ini}"></label>
      <label class="mute">Até<br><input type="date" id="rFim"></label>
      <label class="mute">Base<br><select id="rBase"><option value="vencimento">Vencimento</option><option value="emissao">Emissão</option><option value="pagamento">Pagamento</option></select></label>
    </div></div>
  <div class="kpis" id="rKpis"></div>
  <div class="mute" id="rInfo" style="margin-top:10px">Carregando…</div>
</div></header>
<section class="band"><div class="wrap">
  <div class="abas" role="tablist" id="rAbas">
    <button role="tab" data-a="painel">Painel</button><button role="tab" data-a="boletos">Boletos</button><button role="tab" data-a="clientes">Clientes</button><button role="tab" data-a="vouchers">Vouchers</button><button role="tab" data-a="lembretes">Lembretes por e-mail</button>
  </div>
  <div id="rCorpo"></div>
</div></section>
<div class="ov" id="rOv"><div class="pane" id="rPane" role="dialog" aria-modal="true"></div></div>`;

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
  async function carregar() {
    const [t, c, p, k] = await Promise.all([
      pagina("receber_titulos", "id,empresa,loja,cliente,doc,nrodoc,referencia,emissao,venc_original,vencimento,pagamento,valor,valor_pago,conta,parcob,nosso_numero,linha,codbarras,incluido_em,sincronizado_em", "id"),
      pagina("receber_clientes", "id,nome,razao,cnpj,ie,cidade,uf,endereco,bairro,cep,fone,fone_cob,email,contato_cob,limite,forma_cod,forma,tabela,bloqueado,motivo_bloqueio,vendedor_ext,nao_envia_cobranca,grupo", "id")
        .catch(() => pagina("receber_clientes", "id,nome,razao,cnpj,ie,cidade,uf,endereco,bairro,cep,fone,fone_cob,email,contato_cob,limite,forma_cod,forma,tabela,bloqueado,motivo_bloqueio,vendedor_ext,nao_envia_cobranca", "id")), // antes do SQL 46
      pagina("receber_parcob", "*", "codigo"),
      pagina("receber_contatos", "id,cliente,titulos,tipo,texto,previsao,por,em", "id", (q) => q.gte("em", new Date(Date.now() - 180 * 864e5).toISOString())),
    ]);
    const [em, cfg] = await Promise.all([
      pagina("receber_emails", "id,cliente,titulos,tipo,dias,para,assunto,corpo,status,criado_em,enviado_em,erro", "id", (q) => q.gte("criado_em", new Date(Date.now() - 90 * 864e5).toISOString())).catch(() => []),
      sb.from("receber_email_config").select("*").eq("id", 1).maybeSingle().then((r) => r.data, () => null),
    ]);
    EM = em.sort((a, b) => b.id - a.id); CFG = cfg;
    V = await pagina("receber_vouchers", "id,cliente,empresa,loja,valor,data,pedido,obs,origem", "id").catch(() => null);
    T = t; C = new Map(c.map((x) => [x.id, x])); P = new Map(p.map((x) => [x.codigo, x])); K = k.sort((a, b) => b.em.localeCompare(a.em));
    atualizado = t.reduce((m, x) => (x.sincronizado_em > (m || "") ? x.sincronizado_em : m), null);
    NOMES = await nomesUsuarios([...new Set(K.map((x) => x.por))]);
  }
  let NOMES = new Map();
  async function nomesUsuarios(ids) {
    if (!ids.length) return new Map();
    const { data } = await sb.rpc("nomes_usuarios");
    return new Map((data || []).map((u) => [u.id, u.nome]));
  }

  /* ---------- filtros ---------- */
  const nomeCli = (id) => { const c = C.get(id); return c ? c.nome || c.razao || String(id) : String(id); };
  const noFiltro = (t) => {
    if (f.emp && t.empresa !== f.emp) return false;
    const d = t[f.base]; if (!d) return f.base !== "pagamento" ? false : false;
    return (!f.ini || d >= f.ini) && (!f.fim || d <= f.fim);
  };
  const boletos = () => T.filter((t) => t.doc === "BO" && noFiltro(t));
  const grupoDe = (cli) => C.get(cli)?.grupo || null;
  const membros = (g) => [...C.values()].filter((c) => c.grupo === g || c.id === g).map((c) => c.id);
  const nomeGrupo = (g) => nomeCli(g);
  const credito = (cli) => (V || []).filter((v) => v.cliente === cli && (!f.emp || v.empresa === f.emp)).reduce((a, v) => a + +v.valor, 0);
  const tagVoucher = (cli) => { const c = credito(cli); return c > 0 ? ` <span class="tag ok" title="Voucher (crédito) disponível no Volpe">voucher ${brl(c)}</span>` : ""; };
  const tagGrupo = (cli) => { const g = grupoDe(cli); return g ? ` <button class="link tag" data-grp="${g}" title="Grupo econômico (cadastro principal ${g})">grupo ${esc(nomeGrupo(g))}</button>` : ""; };
  const ultimoContato = (cli) => K.find((k) => k.cliente === cli);

  /* ---------- KPIs (como o painel do Lucas) ---------- */
  function kpis() {
    const B = boletos(), pg = B.filter((t) => t.pagamento), ab = B.filter((t) => !t.pagamento);
    const at = ab.filter((t) => t.vencimento < hoje), pe = ab.filter((t) => t.vencimento >= hoje);
    const soma = (L, k = "valor") => L.reduce((a, t) => a + (+t[k] || 0), 0);
    const total = soma(B), receb = soma(pg, "valor_pago"), vAt = soma(at), vPe = soma(pe), jur = pg.reduce((a, t) => a + juros(t), 0);
    const cliAt = new Set(at.map((t) => t.cliente)).size;
    const card = (t, v, s, cls = "") => `<div class="card kpi"><div class="mute">${t}</div><div class="num ${cls}">${v}</div><div class="mute">${s}</div></div>`;
    $("rKpis").innerHTML =
      card("Boletos", B.length.toLocaleString("pt-BR"), `${pg.length} pagos · ${pe.length} a vencer · ${at.length} atrasados`) +
      card("Valor total", brl(total), `${brl(receb)} recebidos`) +
      card("A vencer", brl(vPe), `${pe.length} boletos`, "") +
      card("Atrasado", brl(vAt), `${at.length} boletos · ${cliAt} clientes`, vAt > 0 ? "neg" : "") +
      card("Juros recebidos", brl(jur), "pagos depois do vencimento") +
      card("Inadimplência", pct(vAt / total), "atrasado ÷ total gerado") +
      card("Atraso ÷ recebido", pct(vAt / receb), "IR real") +
      card("Exposição", pct((vAt + vPe) / total), "em aberto ÷ total gerado");
    const ab2 = T.filter((t) => !t.pagamento && t.doc !== "BO" && (!f.emp || t.empresa === f.emp));
    $("rInfo").innerHTML = `Base: ${f.base} ${f.ini ? "de " + dmy(f.ini) : ""} ${f.fim ? "até " + dmy(f.fim) : "até hoje"} · só boletos (BO)` +
      (ab2.length ? ` · ${ab2.length} outros títulos em aberto (PIX/cartão) na aba Boletos` : "") + ` · Volpe ${atualizado ? when(atualizado) : "–"}`;
  }

  /* ---------- painel ---------- */
  function grafico(B) {
    const M = {}; for (const t of B) { const m = (t[f.base] || "").slice(0, 7); if (!m) continue; const a = (M[m] = M[m] || { r: 0, p: 0, a: 0 }); if (t.pagamento) a.r += +t.valor_pago || 0; else if (t.vencimento < hoje) a.a += +t.valor; else a.p += +t.valor; }
    const ks = Object.keys(M).sort().slice(-12); if (!ks.length) return '<p class="mute">Sem boletos no período.</p>';
    const w = 1000, h = 320, pl = 64, pb = 34, pt = 40, cw = (w - pl - 10) / ks.length, mx = Math.max(...ks.map((k) => M[k].r + M[k].p + M[k].a)) * 1.1 || 1;
    const y = (v) => pt + (mx - v) / mx * (h - pt - pb);
    let s = `<svg viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="Recebido, a vencer e atrasado por mês" style="display:block;font:12px Inter,sans-serif">`;
    for (let i = 0; i <= 4; i++) { const v = mx / 1.1 * i / 4; s += `<line x1="${pl}" x2="${w - 10}" y1="${y(v)}" y2="${y(v)}" stroke="#e6e7ec"/><text x="${pl - 6}" y="${y(v) + 4}" text-anchor="end" fill="#5b5f6b">${Math.round(v / 1000)} mil</text>`; }
    ks.forEach((k, i) => {
      const x = pl + cw * i + cw * 0.2, bw = cw * 0.6; let acc = 0;
      for (const [c, cor, nm] of [["r", "#1a7f4b", "Recebido"], ["p", "#b86e00", "A vencer"], ["a", "#c62828", "Atrasado"]]) {
        const v = M[k][c]; if (!v) continue;
        const tot = M[k].r + M[k].p + M[k].a, hh = y(acc) - y(acc + v), pc = Math.round(v / tot * 1000) / 10;
        s += `<rect x="${x}" y="${y(acc + v)}" width="${bw}" height="${hh}" fill="${cor}"><title>${MES[+k.slice(5) - 1]}/${k.slice(2, 4)} · ${nm}: ${brl(v)} (${pc.toLocaleString("pt-BR")}%)</title></rect>`;
        if (hh >= 15 && pc < 100) s += `<text x="${x + bw / 2}" y="${y(acc + v) + hh / 2 + 4}" text-anchor="middle" fill="#fff" font-size="11" font-weight="600">${pc.toLocaleString("pt-BR")}%</text>`;
        acc += v;
      }
      { const tot = M[k].r + M[k].p + M[k].a, at = M[k].a / tot * 100;
        s += `<text x="${x + bw / 2}" y="${y(tot) - 6}" text-anchor="middle" fill="#111" font-size="11.5" font-weight="700" paint-order="stroke" stroke="#fff" stroke-width="3"><title>Total gerado no mês: ${brl(tot)}</title>${(tot / 1000).toLocaleString("pt-BR", { maximumFractionDigits: tot < 10000 ? 1 : 0 })} mil</text>`;
        if (at >= 0.05) s += `<text x="${x + bw / 2}" y="${y(tot) - 20}" text-anchor="middle" fill="#c62828" font-size="10.5" font-weight="600" paint-order="stroke" stroke="#fff" stroke-width="3">${at.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}% atrasado</text>`; }
      s += `<text x="${x + bw / 2}" y="${h - pb + 18}" text-anchor="middle" fill="#5b5f6b">${MES[+k.slice(5) - 1]}/${k.slice(2, 4)}</text>`;
    });
    return s + "</svg>";
  }
  function painel() {
    const B = boletos(), porCli = (L) => { const m = new Map(); for (const t of L) m.set(t.cliente, (m.get(t.cliente) || 0) + +t.valor); return [...m].sort((a, b) => b[1] - a[1]); };
    const at = B.filter((t) => situacao(t, hoje) === "atrasado");
    const top = (L, n = 5) => L.slice(0, n).map(([c, v]) => `<tr><td class="l" style="white-space:normal"><button class="link" style="text-align:left" data-cli="${c}">${esc(nomeCli(c))}</button> <span class="mute">${c}</span></td><td style="white-space:nowrap">${brl(v)}</td></tr>`).join("") || '<tr><td class="mute">Nenhum.</td></tr>';
    $("rCorpo").innerHTML = `
<div class="card"><div class="ahead"><h2>Por mês (${f.base}) · total gerado em cima de cada barra</h2><div class="leg" style="margin:0"><span><i style="background:#1a7f4b"></i>Recebido</span><span><i style="background:#b86e00"></i>A vencer</span><span><i style="background:#c62828"></i>Atrasado</span></div></div><div style="margin-top:10px">${grafico(B)}</div></div>
<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:16px;margin-top:16px">
  <div class="card"><h2>5 maiores compradores a prazo</h2><table class="nosort" style="width:100%;min-width:0;table-layout:fixed"><colgroup><col><col style="width:130px"></colgroup>${top(porCli(B))}</table></div>
  <div class="card"><h2>5 maiores devedores</h2><table class="nosort" style="width:100%;min-width:0;table-layout:fixed"><colgroup><col><col style="width:130px"></colgroup>${top(porCli(at))}</table></div>
  <div class="card"><h2>Atraso por faixa</h2><table class="nosort">${faixas(at)}</table></div>
</div>`;
  }
  function faixas(at) {
    const F = [["1 a 5 dias", 1, 5], ["6 a 15 dias", 6, 15], ["16 a 30 dias", 16, 30], ["31 a 90 dias", 31, 90], ["mais de 90 dias", 91, 1e9]];
    return F.map(([n, a, b]) => { const L = at.filter((t) => { const d = diasEntre(t.vencimento, hoje); return d >= a && d <= b; }); return `<tr><td class="l">${n}</td><td>${L.length}</td><td>${brl(L.reduce((s, t) => s + +t.valor, 0))}</td></tr>`; }).join("");
  }

  /* ---------- boletos ---------- */
  function listaBoletos() {
    const base = T.filter((t) => (docF === "BO" ? t.doc === "BO" : t.doc !== "BO") && (!f.emp || t.empresa === f.emp));
    const noPer = (t) => sub !== "pago" || noFiltro(t);
    const q = busca.trim().toLowerCase();
    const L = base.filter((t) => situacao(t, hoje) === sub && noPer(t) && (!q || [nomeCli(t.cliente), t.cliente, t.nrodoc, t.referencia].join(" ").toLowerCase().includes(q)));
    // atrasados: vencimento mais recente primeiro · pendentes: o próximo a vencer primeiro · pagos: pagamento mais recente primeiro
    L.sort((a, b) => (sub === "pago" ? (b.pagamento || "").localeCompare(a.pagamento || "") : sub === "atrasado" ? b.vencimento.localeCompare(a.vencimento) || a.cliente - b.cliente : a.vencimento.localeCompare(b.vencimento)));
    return { L, n: (s) => base.filter((t) => situacao(t, hoje) === s && (s !== "pago" || noFiltro(t))).length };
  }
  function boletosTela() {
    const { L, n } = listaBoletos(), lim = 400;
    $("rCorpo").innerHTML = `
<div class="card">
  <div class="subtabs" role="tablist">${[["atrasado", "Atrasados", ICO.alerta], ["aberto", "Pendentes", ICO.relogio], ["pago", "Pagos", ICO.ok]].map(([k, t, i]) => `<button type="button" role="tab" data-sub="${k}" aria-pressed="${sub === k}" aria-selected="${sub === k}">${i}${t} (${n(k).toLocaleString("pt-BR")})</button>`).join("")}</div>
  <div class="bar listbar">
    <input id="rBusca" placeholder="Buscar por cliente, número ou referência…" value="${esc(busca)}">
    <select id="rDoc" aria-label="Tipo de título"><option value="BO" ${docF === "BO" ? "selected" : ""}>Boletos</option><option value="OUT" ${docF !== "BO" ? "selected" : ""}>Outros (PIX, cartão)</option></select>
    ${sub !== "pago" ? [["completa", "Lista Completa", ICO.copiar], ["comercial", "Lista Comercial", ICO.copiar], ["resumida", "Lista Resumida", ICO.copiar], ["gerencial", "Lista Gerencial", ICO.planilha]].map(([k, t, i]) => `<button type="button" class="lbtn" data-lista="${k}" title="Copiar a ${t.toLowerCase()} para colar no WhatsApp">${i}${t}</button>`).join("") : ""}
  </div>
  <div class="msg" id="rMsg"></div>
  <div class="scroll" style="margin-top:10px"><table id="rTab"><thead><tr><th class="l">Unidade</th><th class="l">Cliente</th><th class="l">Número</th><th class="l">Referência</th><th>Vencimento</th>${sub === "pago" ? "<th>Pagamento</th><th>Valor pago</th>" : "<th>Dias</th>"}<th>Valor</th>${sub !== "pago" ? "<th></th>" : ""}</tr></thead><tbody>${
      L.slice(0, lim).map((t) => {
        const d = diasEntre(t.vencimento, hoje), k = sub !== "pago" ? ultimoContato(t.cliente) : null;
        return `<tr><td class="l">${esc(UNID[t.loja] || t.loja)}</td><td class="l" style="white-space:normal;min-width:170px;max-width:260px"><button class="link" style="text-align:left" data-cli="${t.cliente}">${esc(nomeCli(t.cliente))}</button><div class="mute" style="font-size:13px">Cód. ${t.cliente}${tagGrupo(t.cliente)}${sub !== "pago" ? tagVoucher(t.cliente) : ""}${k ? `<div style="font-size:12px">Último contato: ${dmy(k.em.slice(0, 10))} · ${esc(k.tipo === "previsao" ? "previsão " + dmy(k.previsao) : k.tipo)}</div>` : ""}</div></td><td class="l">${esc(t.nrodoc || "")}</td><td class="l wrapcell" style="max-width:240px;min-width:150px;font-size:13px">${esc(t.referencia || "")}</td><td>${dmy(t.vencimento)}</td>${
          sub === "pago" ? `<td>${dmy(t.pagamento)}</td><td>${fmt(t.valor_pago)}${juros(t) ? `<div class="mute">+${fmt(juros(t))} juros</div>` : ""}</td>` : `<td>${sub === "atrasado" ? `<span class="tag ${d > 30 ? "hot" : "warn"}">${d} d</span>` : d === 0 ? "hoje" : `em ${-d} d`}</td>`
        }<td>${fmt(t.valor)}</td>${sub !== "pago" ? `<td style="white-space:nowrap">
          <button type="button" data-cob="${t.id}" title="Mensagem de cobrança para o WhatsApp" aria-label="Cobrar">💬</button>
          ${t.linha ? `<button type="button" data-lin="${t.id}" title="Copiar a linha digitável" aria-label="Copiar linha digitável">📋</button>` : ""}
          ${t.codbarras ? `<button type="button" data-pdf="${t.id}" title="Baixar o boleto em PDF" aria-label="Boleto em PDF">📄</button>` : ""}</td>` : ""}</tr>`;
      }).join("") || `<tr><td colspan="10" class="mute">Nenhum título.</td></tr>`}</tbody>
  ${L.length ? `<tfoot><tr><td colspan="6" class="l">${L.length} títulos${L.length > lim ? ` (mostrando ${lim})` : ""}</td><td>${sub === "pago" ? fmt(L.reduce((a, t) => a + (+t.valor_pago || 0), 0)) : ""}</td><td>${fmt(L.reduce((a, t) => a + +t.valor, 0))}</td>${sub !== "pago" ? "<td></td>" : ""}</tr></tfoot>` : ""}</table></div>
  ${podeExportar() ? `<div class="bar" style="justify-content:flex-end"><button type="button" class="lbtn" id="rExp" data-exp>${ICO.baixar}Exportar planilha</button></div>` : ""}
</div>`;
  }

  /* ---------- listas para copiar ---------- */
  function lista(tipo) {
    const { L } = listaBoletos(), cab = sub === "atrasado" ? "BOLETOS ATRASADOS" : "BOLETOS A VENCER", dt = dmy(hoje);
    const soma = (X) => X.reduce((a, t) => a + +t.valor, 0);
    if (tipo === "completa") return `*${cab}* – ${dt}\n\n` + L.map((t) => `${nomeCli(t.cliente)} (${t.cliente}) · ${UNID[t.loja] || t.loja}\nNº ${t.nrodoc} · venc. ${dmy(t.vencimento)}${sub === "atrasado" ? ` (${diasEntre(t.vencimento, hoje)} dias)` : ""} · ${brl(t.valor)}\n${t.referencia || ""}`).join("\n\n") + `\n\n*Total:* ${brl(soma(L))} (${L.length} boletos)`;
    const porCli = new Map(); for (const t of L) { const a = porCli.get(t.cliente) || []; a.push(t); porCli.set(t.cliente, a); }
    const cl = [...porCli].sort((a, b) => soma(b[1]) - soma(a[1]));
    if (tipo === "resumida") { // sem valores: unidade — cliente (código), um por linha
      const ord = ["Fortaleza", "NextLab", "Belém", "Natal"], vis = new Map();
      for (const t of L) { const u = UNID[t.loja] || t.loja; vis.set(u + "|" + t.cliente, [u, t.cliente]); }
      const lin = [...vis.values()].sort((a, b) => ((ord.indexOf(a[0]) + 1 || 9) - (ord.indexOf(b[0]) + 1 || 9)) || nomeCli(a[1]).localeCompare(nomeCli(b[1])));
      return `RELAÇÃO DE BOLETOS ${sub === "atrasado" ? "EM ATRASO" : "PENDENTES"} — ${dt}\n\n` + lin.map(([u, c]) => `${u} — ${nomeCli(c)} (${c})`).join("\n");
    }
    if (tipo === "comercial") {
      const porV = new Map(); for (const [c, X] of cl) { const v = C.get(c)?.vendedor_ext || "Sem vendedor"; const a = porV.get(v) || []; a.push([c, X]); porV.set(v, a); }
      return `*${cab} POR VENDEDOR* – ${dt}\n` + [...porV].map(([v, Y]) => `\n*Vendedor ${v}*\n` + Y.map(([c, X]) => `• ${nomeCli(c)} (${c}): ${brl(soma(X))}`).join("\n")).join("\n");
    }
    const porU = new Map(); for (const t of L) { const u = UNID[t.loja] || t.loja; porU.set(u, (porU.get(u) || 0) + +t.valor); }
    return `*RESUMO GERENCIAL – ${cab}* – ${dt}\n\n` + [...porU].map(([u, v]) => `${u}: ${brl(v)}`).join("\n") + `\n\nClientes: ${porCli.size} · Boletos: ${L.length}\n*Total:* ${brl(soma(L))}` +
      (sub === "atrasado" ? "\n\n" + faixas(L).replace(/<tr><td class="l">([^<]*)<\/td><td>(\d+)<\/td><td>([^<]*)<\/td><\/tr>/g, "$1: $2 · $3\n") : "");
  }
  async function copiar(txt, el, ok = "Copiado.") {
    try { await navigator.clipboard.writeText(txt); } catch { const ta = document.createElement("textarea"); ta.value = txt; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove(); }
    if (el) { el.className = "msg"; el.textContent = ok; setTimeout(() => { if (el.textContent === ok) el.textContent = ""; }, 2500); }
  }

  /* ---------- clientes ---------- */
  let SC = null;
  function scores() {
    if (SC) return SC;
    const porCli = new Map(); for (const t of T) { const a = porCli.get(t.cliente) || []; a.push(t); porCli.set(t.cliente, a); }
    SC = new Map(); for (const [c, L] of porCli) SC.set(c, score(L, hoje));
    return SC;
  }
  function clientesTela() {
    const S = scores(), q = buscaC.trim().toLowerCase(), aberto = (c) => T.filter((t) => t.cliente === c && !t.pagamento && t.doc === "BO").reduce((a, t) => a + +t.valor, 0);
    let L = [...C.values()];
    if (cliF === "atraso") L = L.filter((c) => (S.get(c.id)?.atrasado || 0) > 0);
    else if (cliF === "prazo") L = L.filter((c) => +c.limite > 0 || (c.forma && !/VISTA/i.test(c.forma)));
    else if (cliF === "bloqueado") L = L.filter((c) => c.bloqueado);
    else if (cliF === "grupo") { L = L.filter((c) => c.grupo); L.sort((a, b) => a.grupo - b.grupo || (a.id === a.grupo ? -1 : b.id === b.grupo ? 1 : 0)); }
    else if (cliF === "boleto") L = L.filter((c) => S.has(c.id));
    if (q) L = L.filter((c) => [c.id, c.nome, c.razao, c.cnpj, c.cidade].join(" ").toLowerCase().includes(q));
    if (cliF !== "grupo") L.sort((a, b) => (S.get(b.id)?.atrasado || 0) - (S.get(a.id)?.atrasado || 0) || (a.nome || "").localeCompare(b.nome || ""));
    const lim = 300;
    $("rCorpo").innerHTML = `
<div class="card">
  <div class="bar" style="flex-wrap:wrap;gap:8px">
    <div class="seg3">${[["todos", "Todos"], ["boleto", "Com boleto"], ["prazo", "A prazo"], ["atraso", "Com atraso"], ["grupo", "Grupos econômicos"], ["bloqueado", "Bloqueados no Volpe"]].map(([k, t]) => `<button type="button" data-cf="${k}" aria-pressed="${cliF === k}">${t}</button>`).join("")}</div>
    <input id="rBuscaC" placeholder="Nome, código, CNPJ/CPF ou cidade…" value="${esc(buscaC)}" style="flex:1;min-width:220px">
  </div>
  <div class="mute" style="margin-top:6px;font-size:13px">Score de 0 a 1000 calculado pelos boletos: atrasos dos pagos nos últimos 12 meses e boletos atrasados hoje. Risco: 800 ou mais = baixo · 550 a 799 = moderado · abaixo de 550 = alto.</div>
  <div class="scroll" style="margin-top:10px"><table><thead><tr><th class="l">Código</th><th class="l">Cliente</th><th class="l">Tabela</th><th class="l">Forma de pagamento</th><th>Limite</th><th>Em aberto</th><th>Atrasado</th><th>Score</th><th class="l">Risco</th><th class="l">Situação</th></tr></thead><tbody>${
      L.slice(0, lim).map((c) => { const s = S.get(c.id) || { score: null, risco: "Sem histórico", atrasado: 0 }, ab = aberto(c.id);
        return `<tr><td class="l">${c.id}</td><td class="l"><button class="link" data-cli="${c.id}">${esc(c.nome || c.razao || "")}</button><div class="mute">${esc([c.cidade, c.uf].filter(Boolean).join("/"))}${tagGrupo(c.id)}</div></td><td class="l">${esc(c.tabela || "–")}</td><td class="l">${esc(c.forma || "–")}</td><td>${+c.limite ? fmt(c.limite) : '<span class="mute">sem limite</span>'}</td><td>${ab ? fmt(ab) : "–"}</td><td class="${s.atrasado ? "neg" : ""}">${s.atrasado ? fmt(s.atrasado) : '<span class="tag ok">em dia</span>'}</td><td>${s.score ?? "–"}</td><td class="l">${s.score == null ? '<span class="mute">sem histórico</span>' : `<span class="tag ${RISCO[s.risco]}">${s.risco}</span>`}</td><td class="l">${c.bloqueado ? `<span class="tag hot" title="${esc(c.motivo_bloqueio || "")}">Bloqueado</span>` : '<span class="tag ok">Ativo</span>'}</td></tr>`; }).join("") || '<tr><td colspan="10" class="mute">Nenhum cliente.</td></tr>'}</tbody></table></div>
  <div class="mute" style="margin-top:6px">${L.length} clientes${L.length > lim ? ` (mostrando ${lim}; use a busca)` : ""}</div>
</div>`;
  }

  /* ---------- vouchers (créditos dos clientes) ---------- */
  function vouchersTela() {
    if (V === null) { $("rCorpo").innerHTML = '<div class="card"><p class="mute">Os vouchers precisam do SQL 47 rodado no Supabase.</p></div>'; return; }
    // ciclo pela forma de pagamento do Volpe: "S - …" semanal, "Q - …" quinzenal, "M - …" mensal; o resto (À VISTA - ANTECIPADO…) à vista/outros
    const ciclo = (cli) => { const m = /^\s*([SQM])\s*-/i.exec(C.get(cli)?.forma || ""); return m ? { S: "semanal", Q: "quinzenal", M: "mensal" }[m[1].toUpperCase()] : "vista"; };
    const base = V.filter((v) => (!f.emp || v.empresa === f.emp) && (!vEmp || v.loja === vEmp || (vEmp === "1" && ["1", "2", "6"].includes(v.loja))));
    const porCli = new Map(); for (const v of base) { const a = porCli.get(v.cliente) || []; a.push(v); porCli.set(v.cliente, a); }
    const soma = (L) => L.reduce((a, v) => a + +v.valor, 0), q = vBusca.trim().toLowerCase();
    let L = [...porCli].map(([c, X]) => ({ c, X, v: soma(X), ci: ciclo(c) }));
    const CIC = [["", "Todos"], ["semanal", "Semanal"], ["quinzenal", "Quinzenal"], ["mensal", "Mensal"], ["vista", "À vista / outros"]];
    const tot = (k) => { const Y = k ? L.filter((x) => x.ci === k) : L; return { n: Y.length, v: Y.reduce((a, x) => a + x.v, 0) }; };
    if (vForma) L = L.filter((x) => x.ci === vForma);
    if (q) L = L.filter((x) => [x.c, nomeCli(x.c), C.get(x.c)?.cnpj].join(" ").toLowerCase().includes(q));
    L.sort((a, b) => b.v - a.v);
    const card = (t, v, s2 = "") => `<div class="card kpi"><div class="mute">${t}</div><div class="num">${v}</div><div class="mute">${s2}</div></div>`;
    $("rCorpo").innerHTML = `
<div class="kpis kpis5" style="margin-bottom:16px">${card("Total em vouchers", brl(soma(base)), `${base.length} vouchers · ${porCli.size} clientes`)}${CIC.slice(1).map(([k, n]) => { const t = tot(k); return card(`Ciclo ${n.toLowerCase()}`, brl(t.v), `${t.n} cliente${t.n === 1 ? "" : "s"}`); }).join("")}</div>
<div class="card">
  <div class="bar" style="flex-wrap:wrap;gap:8px">
    <select id="vEmp" aria-label="Unidade"><option value="">Todas as unidades</option>${[["1", "Fortaleza"], ["7", "NextLab"], ["3", "Belém"], ["5", "Natal"]].map(([k, n]) => `<option value="${k}" ${vEmp === k ? "selected" : ""}>${n}</option>`).join("")}</select>
    <div class="chips" style="margin:0">${CIC.map(([k, n]) => `<button type="button" data-vci="${k}" aria-pressed="${vForma === k}">${n}<span class="cnt">${tot(k).n}</span></button>`).join("")}</div>
    <input id="vBusca" placeholder="Buscar por código ou nome…" value="${esc(vBusca)}" style="flex:1;min-width:220px">
    ${podeExportar() ? '<button type="button" id="vExp" data-exp>Exportar planilha</button>' : ""}
  </div>
  <div class="mute" style="margin-top:6px;font-size:13px">Créditos lançados no Volpe (vouchers de devolução, dinheiro antecipado etc.) que ainda não foram usados. Clique no cliente para ver cada voucher.</div>
  <div class="scroll" style="margin-top:10px"><table><thead><tr><th class="l">Unidade</th><th class="l">Código</th><th class="l">Cliente</th><th class="l">Ciclo</th><th class="l">Forma de pagamento</th><th>Vouchers</th><th>Mais antigo</th><th>Em aberto (boletos)</th><th>Valor total</th></tr></thead><tbody>${
      L.slice(0, 400).map(({ c, X, v }) => { const ab = T.filter((t) => t.cliente === c && !t.pagamento && t.doc === "BO").reduce((a, t) => a + +t.valor, 0); const ant = X.reduce((m, x) => (!m || (x.data && x.data < m) ? x.data : m), null);
        return `<tr><td class="l">${[...new Set(X.map((x) => UNID[x.loja] || x.loja))].map((u) => `<span class="tag">${esc(u)}</span>`).join(" ")}</td><td class="l">${c}</td><td class="l"><button class="link" data-cli="${c}">${esc(nomeCli(c))}</button>${tagGrupo(c)}</td><td class="l">${{ semanal: "Semanal", quinzenal: "Quinzenal", mensal: "Mensal", vista: "À vista / outros" }[ciclo(c)]}</td><td class="l">${esc(C.get(c)?.forma || "–")}</td><td>${X.length}</td><td>${dmy(ant)}</td><td class="${ab ? "neg" : ""}">${ab ? fmt(ab) : "–"}</td><td><b>${fmt(v)}</b></td></tr>`; }).join("") || '<tr><td colspan="9" class="mute">Nenhum voucher.</td></tr>'}</tbody>
  ${L.length ? `<tfoot><tr><td colspan="8" class="l">${L.length} clientes</td><td>${fmt(L.reduce((a, x) => a + x.v, 0))}</td></tr></tfoot>` : ""}</table></div>
</div>`;
    $("vEmp").onchange = (e) => { vEmp = e.target.value; vouchersTela(); };
    for (const b of $("rCorpo").querySelectorAll("[data-vci]")) b.onclick = () => { vForma = b.dataset.vci; vouchersTela(); };
    $("vBusca").oninput = (e) => { vBusca = e.target.value; clearTimeout(main._tv); main._tv = setTimeout(() => { const p = e.target.selectionStart; vouchersTela(); const i = $("vBusca"); i.focus(); i.setSelectionRange(p, p); }, 250); };
    if ($("vExp")) $("vExp").onclick = () => {
      if (!window.XLSX) return alert("A planilha ainda está carregando. Tente de novo em alguns segundos.");
      const lin = base.map((v) => ({ Unidade: UNID[v.loja] || v.loja, "Cód. cliente": v.cliente, Cliente: nomeCli(v.cliente), Ciclo: { semanal: "Semanal", quinzenal: "Quinzenal", mensal: "Mensal", vista: "À vista / outros" }[ciclo(v.cliente)], Forma: C.get(v.cliente)?.forma || "", Data: dmy(v.data), Pedido: v.pedido || "", Origem: v.obs || "", Valor: +v.valor }));
      const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(lin.length ? lin : [{ Aviso: "Sem vouchers" }]), "Vouchers"); XLSX.writeFile(wb, `Vouchers clientes ${hoje}.xlsx`);
    };
  }

  /* ---------- lembretes por e-mail ---------- */
  const TIPO_EM = { antes: (d) => `${d} dia(s) antes`, no_dia: () => "no dia", depois: (d) => `${d} dia(s) depois`, manual: () => "manual" };
  const ST_EM = { aguardando: ["warn", "Aguardando aprovação"], enviar: ["", "Na fila de envio"], enviado: ["ok", "Enviado"], erro: ["hot", "Erro"], cancelado: ["", "Cancelado"] };
  function lembretesTela() {
    if (!CFG) { $("rCorpo").innerHTML = '<div class="card"><p class="mute">Os lembretes por e-mail precisam do SQL 46 rodado no Supabase.</p></div>'; return; }
    const hojeISO = hoje, mes = hoje.slice(0, 7), cnt = (fn) => EM.filter(fn).length;
    const L = EM.filter((e) => (emF === "enviar" ? ["enviar"].includes(e.status) : e.status === emF));
    const em3 = T.filter((t) => t.doc === "BO" && !t.pagamento && diasEntre(hoje, t.vencimento) >= 0 && diasEntre(hoje, t.vencimento) <= 3).length;
    const lista = (a) => (a || []).join(", ");
    $("rCorpo").innerHTML = `
<div class="kpis" style="margin-bottom:16px">
  <div class="card kpi"><div class="mute">Aguardando aprovação</div><div class="num">${cnt((e) => e.status === "aguardando")}</div><div class="mute">${CFG.automatico ? "envio automático ligado" : "envio automático desligado"}</div></div>
  <div class="card kpi"><div class="mute">Enviados hoje</div><div class="num">${cnt((e) => e.status === "enviado" && (e.enviado_em || "").slice(0, 10) === hojeISO)}</div><div class="mute">${cnt((e) => e.status === "enviado" && (e.enviado_em || "").slice(0, 7) === mes)} neste mês</div></div>
  <div class="card kpi"><div class="mute">Boletos que vencem em até 3 dias</div><div class="num">${em3}</div><div class="mute">a vencer</div></div>
  <div class="card kpi"><div class="mute">Com erro</div><div class="num ${cnt((e) => e.status === "erro") ? "neg" : ""}">${cnt((e) => e.status === "erro")}</div><div class="mute">confira o e-mail do cliente</div></div>
</div>
<div class="card" style="margin-bottom:16px">
  <h2>Regras dos lembretes</h2>
  <div class="mute">Todo dia (seg. a sáb., a partir das 7h30) o servidor prepara um e-mail por cliente e por regra, com os boletos daquela regra. Clientes sem e-mail no Volpe ou marcados para não receber cobrança ficam de fora. Cada lembrete só é preparado uma vez.</div>
  <form id="eCfg" class="bar" style="flex-wrap:wrap;gap:10px;align-items:end;margin-top:10px">
    <label class="mute">Dias antes do vencimento<br><input id="eAntes" value="${esc(lista(CFG.dias_antes))}" style="width:120px" placeholder="3"></label>
    <label class="mute" style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="eDia" ${CFG.no_dia ? "checked" : ""} style="width:auto;min-height:0"> no dia do vencimento</label>
    <label class="mute">Dias depois do vencimento<br><input id="eDepois" value="${esc(lista(CFG.dias_depois))}" style="width:140px" placeholder="1, 7, 15"></label>
    <label class="mute">Cópia oculta para<br><input id="eCopia" value="${esc(CFG.copia || "")}" style="width:220px" placeholder="email@goldmixlentes.com.br"></label>
    <label class="mute">Assinatura<br><input id="eAss" value="${esc(CFG.assinatura || "")}" style="width:240px"></label>
    <label class="mute">WhatsApp da cobrança<br><input id="eTel" value="${esc(CFG.telefone || "")}" style="width:170px"></label>
    <label class="mute" style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="eAuto" ${CFG.automatico ? "checked" : ""} style="width:auto;min-height:0"> enviar automaticamente (sem aprovação)</label>
    ${edita ? '<button class="pri">Salvar regras</button>' : ""}<span class="msg" id="eMsg"></span>
  </form>
</div>
<div class="card">
  <div class="bar" style="flex-wrap:wrap;gap:8px">
    <div class="seg3">${[["aguardando", "Aguardando"], ["enviar", "Na fila"], ["enviado", "Enviados"], ["erro", "Erros"], ["cancelado", "Cancelados"]].map(([k, t]) => `<button type="button" data-emf="${k}" aria-pressed="${emF === k}">${t} (${cnt((e) => e.status === k)})</button>`).join("")}</div>
    ${edita && ["aguardando", "erro"].includes(emF) && L.length ? `<label class="mute" style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="eTodos" style="width:auto;min-height:0"> todos</label><button type="button" class="pri" data-emacao="enviar">Enviar selecionados</button><button type="button" data-emacao="cancelar">Cancelar selecionados</button>` : ""}
    <span class="msg" id="eMsg2"></span>
  </div>
  <div class="scroll" style="margin-top:10px"><table class="nosort"><thead><tr>${edita && ["aguardando", "erro"].includes(emF) ? "<th></th>" : ""}<th>Preparado</th><th class="l">Cliente</th><th class="l">Regra</th><th class="l">Para</th><th class="l">Assunto</th><th>Boletos</th><th class="l">Situação</th></tr></thead><tbody>${
      L.slice(0, 300).map((e) => `<tr>${edita && ["aguardando", "erro"].includes(emF) ? `<td><input type="checkbox" data-eid="${e.id}" style="width:auto;min-height:0"></td>` : ""}<td>${when(e.criado_em)}</td><td class="l"><button class="link" data-cli="${e.cliente}">${esc(nomeCli(e.cliente))}</button></td><td class="l">${TIPO_EM[e.tipo](e.dias)}</td><td class="l">${esc(e.para)}</td><td class="l"><details><summary>${esc(e.assunto)}</summary><pre style="white-space:pre-wrap;font:13px/1.45 inherit;margin:6px 0">${esc(e.corpo)}</pre></details></td><td>${e.titulos.length}</td><td class="l"><span class="tag ${ST_EM[e.status][0]}">${ST_EM[e.status][1]}</span>${e.enviado_em ? `<div class="mute" style="font-size:12px">${when(e.enviado_em)}</div>` : ""}${e.erro ? `<div class="neg" style="font-size:12px">${esc(e.erro)}</div>` : ""}</td></tr>`).join("") || '<tr><td colspan="8" class="mute">Nenhum e-mail.</td></tr>'}</tbody></table></div>
</div>`;
    const nums = (v) => [...new Set(String(v || "").split(/[^0-9]+/).filter(Boolean).map(Number).filter((n) => n > 0 && n <= 120))].sort((a, b) => a - b);
    $("eCfg").onsubmit = async (e) => {
      e.preventDefault(); if (!edita) return;
      const row = { dias_antes: nums($("eAntes").value), no_dia: $("eDia").checked, dias_depois: nums($("eDepois").value), copia: $("eCopia").value.trim() || null, assinatura: $("eAss").value.trim() || "Cobrança Goldmix", telefone: $("eTel").value.trim() || null, automatico: $("eAuto").checked, alterado_por: ctx.user.id, alterado_em: new Date().toISOString() };
      if (row.automatico && !CFG.automatico && !confirm("Com o envio automático ligado, os lembretes saem sem ninguém aprovar. Ligar?")) return;
      const { data, error } = await sb.from("receber_email_config").update(row).eq("id", 1).select().single();
      if (error) { $("eMsg").className = "msg err"; $("eMsg").textContent = error.message; return; }
      CFG = data; $("eMsg").className = "msg"; $("eMsg").textContent = "Regras salvas."; setTimeout(lembretesTela, 900);
    };
    if ($("eTodos")) $("eTodos").onchange = (e) => { for (const c of $("rCorpo").querySelectorAll("[data-eid]")) c.checked = e.target.checked; };
  }
  async function acaoEmails(acao) {
    const ids = [...$("rCorpo").querySelectorAll("[data-eid]:checked")].map((c) => +c.dataset.eid);
    if (!ids.length) { $("eMsg2").className = "msg err"; $("eMsg2").textContent = "Marque os e-mails."; return; }
    if (acao === "cancelar" && !confirm(`Cancelar ${ids.length} e-mail(s)?`)) return;
    const { data, error } = await sb.rpc("receber_email_acao", { p_ids: ids, p_acao: acao });
    if (error) { $("eMsg2").className = "msg err"; $("eMsg2").textContent = error.message; return; }
    for (const e of EM) if (ids.includes(e.id)) e.status = acao === "enviar" ? "enviar" : "cancelado";
    lembretesTela(); $("eMsg2").className = "msg"; $("eMsg2").textContent = acao === "enviar" ? `${data} e-mail(s) na fila: o servidor envia em até 1 minuto.` : `${data} cancelado(s).`;
  }
  function emailManual(cli, tits) {
    const c = C.get(cli) || {}, txt = mensagem({ remetente: "", cliente: c.nome || c.razao || "cliente", titulos: tits, hoje, comLinha: true, nomeCliente: nomeCli }).replace(/\*/g, "") + `\n\nAtenciosamente,\n${CFG?.assinatura || ctx.perfil?.nome || ""}`;
    const atr = tits.some((t) => situacao(t, hoje) === "atrasado");
    const m = document.createElement("div"); m.className = "modal";
    m.innerHTML = `<div class="card" style="width:min(640px,100%)" role="dialog" aria-modal="true" aria-label="Enviar por e-mail"><div class="ahead"><h2>Enviar cobrança por e-mail</h2><button type="button" data-x>✕</button></div>
      <label>Para<input id="xPara" value="${esc(c.email || "")}" placeholder="email@cliente.com"></label>
      <label>Assunto<input id="xAss" value="${esc(atr ? "Boleto em aberto – Goldmix" : "Lembrete de vencimento – Goldmix")}"></label>
      <label>Mensagem<textarea id="xTxt" rows="14" style="width:100%;font:14px/1.45 inherit">${esc(txt)}</textarea></label>
      <div class="bar" style="gap:8px"><button type="button" class="pri" id="xEnv">Enviar</button><span class="msg" id="xMsg">Sai pelo e-mail de cobrança em até 1 minuto.</span></div></div>`;
    document.body.appendChild(m);
    m.addEventListener("click", (e) => { if (e.target === m || e.target.dataset.x !== undefined) m.remove(); });
    $("xEnv").onclick = async () => {
      $("xEnv").disabled = true;
      const { error } = await sb.rpc("receber_email_manual", { p_cliente: cli, p_titulos: tits.map((t) => t.id), p_para: $("xPara").value.trim(), p_assunto: $("xAss").value.trim(), p_corpo: $("xTxt").value });
      if (error) { $("xMsg").className = "msg err"; $("xMsg").textContent = error.message; $("xEnv").disabled = false; return; }
      await sb.from("receber_contatos").insert({ cliente: cli, titulos: tits.map((t) => t.id), tipo: "email", texto: "E-mail de cobrança enviado para " + $("xPara").value.trim() });
      $("xMsg").className = "msg"; $("xMsg").textContent = "Na fila de envio."; setTimeout(() => m.remove(), 1200);
    };
  }

  /* ---------- painel do cliente ---------- */
  function abrirCliente(id) {
    const c = C.get(id) || { id, nome: String(id) }, S = scores().get(id) || score([], hoje), L = T.filter((t) => t.cliente === id);
    const ab = L.filter((t) => !t.pagamento).sort((a, b) => a.vencimento.localeCompare(b.vencimento)), pg = L.filter((t) => t.pagamento).sort((a, b) => b.pagamento.localeCompare(a.pagamento)).slice(0, 15);
    const hist = K.filter((k) => k.cliente === id), wa = foneWhats(c.fone_cob, c.fone);
    $("rOv").classList.add("on");
    $("rPane").innerHTML = `
<div class="ahead"><h2 id="rPaneT">${esc(c.nome || c.razao || id)} <span class="mute">cód. ${id}</span></h2><button type="button" id="rFechar">Fechar</button></div>
<div class="mute">${esc(c.razao || "")}${c.cnpj ? " · " + esc(c.cnpj) : ""}${c.ie ? " · IE " + esc(c.ie) : ""}</div>
<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;margin:14px 0">
  <div><div class="mute">Telefone</div>${esc(c.fone_cob || c.fone || "–")}${wa ? ` <a href="https://wa.me/${wa}" target="_blank" rel="noopener noreferrer">WhatsApp ↗</a>` : ""}</div>
  <div><div class="mute">E-mail</div>${esc(c.email || "–")}</div>
  <div><div class="mute">Contato de cobrança</div>${esc(c.contato_cob || "–")}</div>
  <div><div class="mute">Endereço</div>${esc([c.endereco, c.bairro, c.cidade && c.cidade + "/" + (c.uf || ""), c.cep].filter(Boolean).join(" · ") || "–")}</div>
  <div><div class="mute">Forma · tabela</div>${esc(c.forma || "–")} · ${esc(c.tabela || "–")}</div>
  <div><div class="mute">Limite</div>${+c.limite ? brl(c.limite) : "sem limite a prazo"}${c.bloqueado ? ` · <span class="tag hot">Bloqueado</span> ${esc(c.motivo_bloqueio || "")}` : ""}</div>
  <div><div class="mute">Score</div>${S.score ?? "–"} ${S.score != null ? `<span class="tag ${RISCO[S.risco]}">${S.risco}</span>` : ""}<div class="mute" style="font-size:12px">${S.pagos} boletos pagos em 12 meses · ${S.emDia} em dia${S.mediaAtraso ? ` · atraso médio ${Math.round(S.mediaAtraso)} dias` : ""}</div></div>
  <div><div class="mute">Vendedor externo</div>${esc(c.vendedor_ext || "–")}</div>
  <div><div class="mute">Voucher (crédito)</div>${(() => { const L = (V || []).filter((v) => v.cliente === id); return L.length ? `<b class="pos">${brl(L.reduce((a, v) => a + +v.valor, 0))}</b> <span class="mute">${L.length} voucher(s)</span>` : "–"; })()}</div>
</div>
${c.nao_envia_cobranca ? '<p class="msg err">No Volpe este cliente está marcado para não receber cobrança.</p>' : ""}
${c.grupo ? grupoHtml(c.grupo, id) : ""}
<h3>Em aberto (${ab.length})</h3>
${ab.length ? `<div class="bar" style="gap:8px;margin-bottom:8px"><button type="button" class="pri" data-cobcli="${id}">💬 Cobrar ${ab.filter((t) => situacao(t, hoje) === "atrasado").length ? "os atrasados" : "todos"}</button>${edita && CFG ? `<button type="button" data-mailcli="${id}">✉️ Enviar por e-mail</button>` : ""}</div>` : ""}
<div class="scroll"><table class="nosort"><thead><tr><th class="l">Número</th><th class="l">Referência</th><th>Vencimento</th><th>Situação</th><th>Valor</th><th></th></tr></thead><tbody>${ab.map((t) => `<tr><td class="l">${esc(t.nrodoc || "")} <span class="mute">${esc(t.doc)}</span></td><td class="l wrapcell">${esc(t.referencia || "")}</td><td>${dmy(t.vencimento)}</td><td>${situacao(t, hoje) === "atrasado" ? `<span class="tag hot">${diasEntre(t.vencimento, hoje)} d</span>` : "a vencer"}</td><td>${fmt(t.valor)}</td><td style="white-space:nowrap"><button type="button" data-cob="${t.id}">💬</button>${t.linha ? `<button type="button" data-lin="${t.id}" title="Copiar linha digitável">📋</button>` : ""}${t.codbarras ? `<button type="button" data-pdf="${t.id}" title="Boleto em PDF">📄</button>` : ""}</td></tr>`).join("") || '<tr><td class="mute" colspan="6">Nada em aberto.</td></tr>'}</tbody></table></div>
${(() => { const L = (V || []).filter((v) => v.cliente === id).sort((a, b) => (b.data || "").localeCompare(a.data || "")); return L.length ? `<h3 style="margin-top:16px">Vouchers disponíveis (${L.length})</h3><div class="scroll"><table class="nosort"><thead><tr><th>Data</th><th class="l">Unidade</th><th class="l">Origem</th><th>Pedido</th><th>Valor</th></tr></thead><tbody>${L.map((v) => `<tr><td>${dmy(v.data)}</td><td class="l">${esc(UNID[v.loja] || v.loja)}</td><td class="l wrapcell">${esc(v.obs || "")}</td><td>${v.pedido || "–"}</td><td>${fmt(v.valor)}</td></tr>`).join("")}</tbody></table></div>` : ""; })()}
<h3 style="margin-top:16px">Últimos pagamentos</h3>
<div class="scroll"><table class="nosort"><thead><tr><th class="l">Número</th><th>Vencimento</th><th>Pagamento</th><th>Dias</th><th>Valor pago</th></tr></thead><tbody>${pg.map((t) => { const d = diasEntre(t.vencimento, t.pagamento); return `<tr><td class="l">${esc(t.nrodoc || "")}</td><td>${dmy(t.vencimento)}</td><td>${dmy(t.pagamento)}</td><td>${d > 1 ? `<span class="tag warn">${d} d</span>` : '<span class="tag ok">em dia</span>'}</td><td>${fmt(t.valor_pago)}</td></tr>`; }).join("") || '<tr><td class="mute">Nenhum.</td></tr>'}</tbody></table></div>
<h3 style="margin-top:16px">Histórico de cobrança</h3>
${edita ? `<form id="rCtt" class="bar" style="flex-wrap:wrap;gap:8px;align-items:end">
  <label class="mute">Tipo<br><select id="kTipo"><option value="previsao">Previsão de pagamento</option><option value="ligacao">Ligação</option><option value="whatsapp">WhatsApp</option><option value="email">E-mail</option><option value="obs">Observação</option></select></label>
  <label class="mute">Previsão<br><input type="date" id="kPrev"></label>
  <label class="mute" style="flex:1;min-width:200px">O que foi combinado<br><input id="kTxt" maxlength="500"></label>
  <button class="pri">Registrar</button><span class="msg" id="kMsg"></span></form>` : ""}
<div id="rHist">${histHtml(hist)}</div>`;
    $("rFechar").onclick = fechar;
    if ($("rCtt")) $("rCtt").onsubmit = async (e) => {
      e.preventDefault();
      const row = { cliente: id, titulos: ab.map((t) => t.id), tipo: $("kTipo").value, texto: $("kTxt").value.trim() || null, previsao: $("kPrev").value || null };
      if (row.tipo === "previsao" && !row.previsao) { $("kMsg").className = "msg err"; $("kMsg").textContent = "Informe a data da previsão."; return; }
      const { data, error } = await sb.from("receber_contatos").insert(row).select().single();
      if (error) { $("kMsg").className = "msg err"; $("kMsg").textContent = error.message; return; }
      K.unshift(data); NOMES.set(ctx.user.id, ctx.perfil.nome); $("rCtt").reset(); $("rHist").innerHTML = histHtml(K.filter((k) => k.cliente === id));
    };
  }
  function grupoHtml(g, atual) {
    const ids = membros(g), ab = T.filter((t) => ids.includes(t.cliente) && !t.pagamento), at = ab.filter((t) => situacao(t, hoje) === "atrasado");
    const soma = (L) => L.reduce((a, t) => a + +t.valor, 0);
    return `<div class="card" style="background:var(--soft);margin-bottom:14px"><div class="ahead"><h3 style="margin:0">Grupo econômico: ${esc(nomeGrupo(g))} <span class="mute">${ids.length} cadastros</span></h3>${ab.length ? `<button type="button" class="pri" data-cobgrp="${g}">💬 Cobrar o grupo</button>` : ""}</div>
      <div class="mute" style="margin:4px 0 8px">Em aberto no grupo: ${brl(soma(ab))} · atrasado: <b class="${at.length ? "neg" : ""}">${brl(soma(at))}</b> (${at.length} boletos)</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px">${ids.map((i) => { const a2 = at.filter((t) => t.cliente === i); return `<button type="button" class="link" data-cli="${i}" style="${i === atual ? "font-weight:700" : ""}">${esc(nomeCli(i))} (${i})${a2.length ? ` · <span class="neg">${brl(soma(a2))}</span>` : ""}</button>`; }).join(" · ")}</div></div>`;
  }
  const histHtml = (H) => H.length ? `<ul style="padding-left:18px">${H.map((k) => `<li><b>${dmy(k.em.slice(0, 10))}</b> · ${esc({ previsao: "Previsão", ligacao: "Ligação", whatsapp: "WhatsApp", email: "E-mail", obs: "Observação" }[k.tipo])}${k.previsao ? " para " + dmy(k.previsao) : ""}${k.texto ? " · " + esc(k.texto) : ""} <span class="mute">— ${esc(NOMES.get(k.por) || "")}</span></li>`).join("")}</ul>` : '<p class="mute">Nenhum contato registrado.</p>';
  const fechar = () => { $("rOv").classList.remove("on"); };

  /* ---------- mensagem de cobrança ---------- */
  function abrirMensagem(tits) {
    const cli = tits[0].cliente, c = C.get(cli) || {}, wa = foneWhats(c.fone_cob, c.fone);
    const grp = new Set(tits.map((t) => t.cliente)).size > 1 ? grupoDe(cli) : null;
    const gerar = (comLinha) => mensagem({ remetente: ctx.perfil?.nome, cliente: grp ? nomeGrupo(grp) : c.nome || c.razao || "cliente", titulos: tits, hoje, comLinha, nomeCliente: nomeCli });
    const m = document.createElement("div"); m.className = "modal";
    m.innerHTML = `<div class="card" style="width:min(640px,100%)" role="dialog" aria-modal="true" aria-label="Mensagem de cobrança"><div class="ahead"><h2>Mensagem de cobrança – WhatsApp</h2><button type="button" data-x>✕</button></div>
      <label class="mute" style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="mLin" style="width:auto;min-height:0"> incluir a linha digitável</label>
      <textarea id="mTxt" rows="16" style="width:100%;font:14px/1.45 ui-monospace,Consolas,monospace">${esc(gerar(false))}</textarea>
      <div class="bar" style="gap:8px;flex-wrap:wrap"><button type="button" class="pri" id="mCop">Copiar mensagem</button>${wa ? `<a class="botao" id="mWa" style="display:inline-flex;align-items:center;padding:8px 14px;border:1px solid var(--line);border-radius:10px;text-decoration:none" href="#" target="_blank" rel="noopener noreferrer">Abrir no WhatsApp (${esc(c.fone_cob || c.fone)})</a>` : '<span class="mute">Sem celular válido no cadastro.</span>'}<span class="msg" id="mMsg"></span></div></div>`;
    document.body.appendChild(m);
    const fecharM = () => m.remove();
    m.addEventListener("click", (e) => { if (e.target === m || e.target.dataset.x !== undefined) fecharM(); });
    $("mLin").onchange = (e) => { $("mTxt").value = gerar(e.target.checked); };
    const registrar = async () => { if (!edita) return; const { data } = await sb.from("receber_contatos").insert({ cliente: cli, titulos: tits.map((t) => t.id), tipo: "whatsapp", texto: "Mensagem de cobrança enviada" }).select().single(); if (data) { K.unshift(data); NOMES.set(ctx.user.id, ctx.perfil.nome); } };
    $("mCop").onclick = async () => { await copiar($("mTxt").value, $("mMsg"), "Copiada. Cole no WhatsApp do cliente."); registrar(); };
    if ($("mWa")) $("mWa").onclick = (e) => { e.currentTarget.href = `https://wa.me/${wa}?text=${encodeURIComponent($("mTxt").value)}`; registrar(); };
    $("mTxt").focus();
  }

  /* ---------- PDF do boleto (Itaú) ---------- */
  async function jspdf() {
    if (window.jspdf) return window.jspdf.jsPDF;
    await new Promise((ok, err) => { const s = document.createElement("script"); s.src = "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js"; s.onload = ok; s.onerror = () => err(new Error("Não foi possível carregar o gerador de PDF.")); document.head.appendChild(s); });
    return window.jspdf.jsPDF;
  }
  async function boletoPdf(t) {
    const PDF = await jspdf(), pc = P.get(t.parcob) || [...P.values()].find((p) => (p.codigo || "").endsWith(String(t.loja))) || {}, c = C.get(t.cliente) || {};
    const doc = new PDF({ unit: "mm", format: "a4" }), L = 10, W = 190, v = +t.valor;
    const jd = v * (+pc.juros_dia || 0) / 100, mu = v * (+pc.multa || 0) / 100;
    const instr = String(pc.instrucao || "").replace("[PROTESTO]", pc.protesto_dias || "").replace("[JUROSDIA]", fmt(jd)).replace("[MULTA]", fmt(mu)).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    const benef = `${pc.cedente || ""} – CNPJ ${String(pc.cnpj || "").replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5")}`;
    const agc = `${pc.agencia || ""}/${pc.conta || ""}-${pc.digito_conta || ""}`;
    const pag = [`${c.razao || c.nome || ""}${c.cnpj ? " – " + c.cnpj : ""}`, [c.endereco, c.bairro].filter(Boolean).join(" – "), [c.cep, c.cidade && c.cidade + "/" + (c.uf || "")].filter(Boolean).join(" – ")];
    const box = (x, y, w, h, rot, val, o = {}) => { doc.setDrawColor(0); doc.setLineWidth(0.2); doc.rect(x, y, w, h); doc.setFontSize(6); doc.setFont("helvetica", "normal"); doc.text(rot, x + 1, y + 2.5); let fs = o.fs || 9; doc.setFont("helvetica", o.bold ? "bold" : "normal"); doc.setFontSize(fs); while (fs > 5 && doc.getTextWidth(String(val ?? "")) > w - 3) doc.setFontSize(fs -= 0.5); doc.text(String(val ?? ""), o.right ? x + w - 1.5 : x + 1.5, y + h - 1.5, o.right ? { align: "right" } : undefined); };
    const cab = (y) => { doc.setFont("helvetica", "bold"); doc.setFontSize(14); doc.text("Itaú", L, y + 6); doc.setLineWidth(0.6); doc.line(L + 30, y, L + 30, y + 8); doc.text(`${pc.banco || "341"}-${pc.digito_banco || "7"}`, L + 33, y + 6); doc.line(L + 52, y, L + 52, y + 8); doc.setFontSize(10.5); doc.text(linhaFmt(t.linha), L + W, y + 6, { align: "right" }); doc.setLineWidth(0.2); doc.line(L, y + 8, L + W, y + 8); };
    // recibo do pagador
    let y = 12; doc.setFontSize(8); doc.setFont("helvetica", "bold"); doc.text("RECIBO DO PAGADOR", L, y - 2); cab(y); y += 9;
    box(L, y, 120, 9, "Beneficiário", benef, { fs: 8 }); box(L + 120, y, 35, 9, "Agência / Código do beneficiário", agc); box(L + 155, y, 35, 9, "Vencimento", dmy(t.vencimento), { bold: true, right: true }); y += 9;
    box(L, y, 60, 9, "Pagador", c.nome || c.razao || "", { fs: 8 }); box(L + 60, y, 30, 9, "Nº do documento", t.nrodoc); box(L + 90, y, 30, 9, "Data do documento", dmy(t.emissao)); box(L + 120, y, 35, 9, "Nosso número", t.nosso_numero); box(L + 155, y, 35, 9, "Valor do documento", fmt(v), { bold: true, right: true }); y += 9;
    doc.setFontSize(7); doc.setFont("helvetica", "normal"); doc.text("Autenticação mecânica", L + W, y + 4, { align: "right" });
    y += 14; doc.setLineDashPattern([1, 1], 0); doc.line(L, y, L + W, y); doc.setLineDashPattern([], 0); doc.setFontSize(6); doc.text("corte aqui", L + W, y - 1, { align: "right" });
    // ficha de compensação
    y += 6; cab(y); y += 9;
    box(L, y, 150, 9, "Local de pagamento", pc.local_pagto || "Pagável em qualquer banco até o vencimento.", { fs: 8 }); box(L + 150, y, 40, 9, "Vencimento", dmy(t.vencimento), { bold: true, right: true }); y += 9;
    box(L, y, 150, 9, "Beneficiário", benef, { fs: 8 }); box(L + 150, y, 40, 9, "Agência / Código do beneficiário", agc, { right: true }); y += 9;
    box(L, y, 30, 9, "Data do documento", dmy(t.emissao)); box(L + 30, y, 40, 9, "Nº do documento", t.nrodoc); box(L + 70, y, 20, 9, "Espécie doc.", "DM"); box(L + 90, y, 15, 9, "Aceite", "N"); box(L + 105, y, 45, 9, "Data do processamento", dmy((t.incluido_em || "").slice(0, 10))); box(L + 150, y, 40, 9, "Nosso número", t.nosso_numero, { right: true }); y += 9;
    box(L, y, 30, 9, "Uso do banco", ""); box(L + 30, y, 20, 9, "Carteira", pc.carteira || "109"); box(L + 50, y, 20, 9, "Espécie", "R$"); box(L + 70, y, 40, 9, "Quantidade", ""); box(L + 110, y, 40, 9, "Valor", ""); box(L + 150, y, 40, 9, "(=) Valor do documento", fmt(v), { bold: true, right: true }); y += 9;
    doc.rect(L, y, 150, 36); doc.setFontSize(6); doc.text("Instruções (texto de responsabilidade do beneficiário)", L + 1, y + 2.5); doc.setFont("helvetica", "normal"); doc.setFontSize(8);
    instr.concat(t.referencia ? [`Ref.: ${t.referencia}`] : []).slice(0, 8).forEach((s, i) => doc.text(doc.splitTextToSize(s, 146)[0], L + 1.5, y + 7 + i * 3.8));
    for (const [i, r] of ["(-) Desconto / abatimento", "(+) Mora / multa", "(=) Valor cobrado"].entries()) box(L + 150, y + i * 12, 40, 12, r, "");
    y += 36; doc.setFont("helvetica", "normal"); doc.rect(L, y, W, 16); doc.setFontSize(6); doc.text("Pagador", L + 1, y + 2.5); doc.setFontSize(8); pag.forEach((s, i) => doc.text(s, L + 1.5, y + 6 + i * 3.6));
    y += 16; doc.setFontSize(6); doc.text("Código de baixa", L + 1, y + 2.5); doc.text("Autenticação mecânica – Ficha de compensação", L + W, y + 2.5, { align: "right" });
    // código de barras (Interleaved 2 of 5)
    const bars = barrasI25(t.codbarras);
    if (bars) { const unit = 103 / bars.reduce((a, b) => a + b, 0); let x = L; doc.setFillColor(0); bars.forEach((w, i) => { if (i % 2 === 0) doc.rect(x, y + 5, w * unit, 13, "F"); x += w * unit; }); }
    doc.save(`Boleto ${t.nrodoc || t.id} - ${(c.nome || "").replace(/[^\p{L}\p{N} ]/gu, "").slice(0, 40)}.pdf`);
  }

  /* ---------- tela ---------- */
  function render() {
    for (const b of $("rAbas").querySelectorAll("button")) b.setAttribute("aria-selected", String(b.dataset.a === aba));
    kpis();
    if (aba === "painel") painel(); else if (aba === "boletos") boletosTela(); else if (aba === "lembretes") lembretesTela(); else if (aba === "vouchers") vouchersTela(); else clientesTela();
  }
  const ler = () => { f = { emp: $("rEmp").value, ini: $("rIni").value, fim: $("rFim").value, base: $("rBase").value }; render(); };
  for (const id of ["rEmp", "rIni", "rFim", "rBase"]) $(id).onchange = ler;
  $("rAbas").onclick = (e) => { const a = e.target.closest("button")?.dataset.a; if (a) { aba = a; render(); } };
  main.addEventListener("input", (e) => {
    if (e.target.id === "rBusca") { busca = e.target.value; clearTimeout(main._tb); main._tb = setTimeout(() => { const p = e.target.selectionStart; boletosTela(); const i = $("rBusca"); i.focus(); i.setSelectionRange(p, p); }, 250); }
    if (e.target.id === "rBuscaC") { buscaC = e.target.value; clearTimeout(main._tc); main._tc = setTimeout(() => { const p = e.target.selectionStart; clientesTela(); const i = $("rBuscaC"); i.focus(); i.setSelectionRange(p, p); }, 250); }
  });
  main.addEventListener("change", (e) => { if (e.target.id === "rDoc") { docF = e.target.value; boletosTela(); } });
  const porId = (id) => T.find((t) => t.id === +id);
  const onClick = async (e) => {
    const b = e.target.closest("[data-sub],[data-cf],[data-cli],[data-grp],[data-cob],[data-cobcli],[data-cobgrp],[data-lin],[data-pdf],[data-lista],[data-emf],[data-emacao],[data-mailcli],#rExp"); if (!b) return;
    if (b.dataset.sub) { sub = b.dataset.sub; boletosTela(); }
    else if (b.dataset.cf) { cliF = b.dataset.cf; clientesTela(); }
    else if (b.dataset.cli) abrirCliente(+b.dataset.cli);
    else if (b.dataset.grp) abrirCliente(+b.dataset.grp);
    else if (b.dataset.cobgrp) { const ids = membros(+b.dataset.cobgrp), ab = T.filter((t) => ids.includes(t.cliente) && !t.pagamento).sort((a, c) => a.cliente - c.cliente || a.vencimento.localeCompare(c.vencimento)); const at = ab.filter((t) => situacao(t, hoje) === "atrasado"); abrirMensagem(at.length ? at : ab); }
    else if (b.dataset.cob) abrirMensagem([porId(b.dataset.cob)]);
    else if (b.dataset.cobcli) { const ab = T.filter((t) => t.cliente === +b.dataset.cobcli && !t.pagamento).sort((a, c) => a.vencimento.localeCompare(c.vencimento)); const at = ab.filter((t) => situacao(t, hoje) === "atrasado"); abrirMensagem(at.length ? at : ab); }
    else if (b.dataset.lin) { const t = porId(b.dataset.lin); await copiar(String(t.linha).replace(/\D/g, ""), $("rMsg"), `Linha digitável do nº ${t.nrodoc} copiada.`); }
    else if (b.dataset.pdf) { b.disabled = true; try { await boletoPdf(porId(b.dataset.pdf)); } catch (er) { alert(er.message || er); } b.disabled = false; }
    else if (b.dataset.emf) { emF = b.dataset.emf; lembretesTela(); }
    else if (b.dataset.emacao) await acaoEmails(b.dataset.emacao);
    else if (b.dataset.mailcli) { const ab = T.filter((t) => t.cliente === +b.dataset.mailcli && !t.pagamento && t.doc === "BO").sort((a, c) => a.vencimento.localeCompare(c.vencimento)); const at = ab.filter((t) => situacao(t, hoje) === "atrasado"); emailManual(+b.dataset.mailcli, at.length ? at : ab); }
    else if (b.dataset.lista) await copiar(lista(b.dataset.lista), $("rMsg"), "Lista copiada. Cole no WhatsApp ou no e-mail.");
    else if (b.id === "rExp") exportar();
  };
  main.addEventListener("click", onClick);
  $("rOv").addEventListener("click", (e) => { if (e.target.id === "rOv") fechar(); });
  document.addEventListener("keydown", function k(e) { if (!main.isConnected) return document.removeEventListener("keydown", k); if (e.key === "Escape") fechar(); });

  function exportar() {
    if (!window.XLSX) return alert("A planilha ainda está carregando. Tente de novo em alguns segundos.");
    const { L } = listaBoletos();
    const lin = L.map((t) => ({ Unidade: UNID[t.loja] || t.loja, "Cód. cliente": t.cliente, Cliente: nomeCli(t.cliente), Documento: t.doc, "Número": t.nrodoc, "Referência": t.referencia, "Emissão": dmy(t.emissao), Vencimento: dmy(t.vencimento), Pagamento: t.pagamento ? dmy(t.pagamento) : "", "Dias de atraso": !t.pagamento && t.vencimento < hoje ? diasEntre(t.vencimento, hoje) : "", Valor: +t.valor, "Valor pago": t.valor_pago != null ? +t.valor_pago : "", Vendedor: C.get(t.cliente)?.vendedor_ext || "" }));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(lin.length ? lin : [{ Aviso: "Sem títulos" }]), { atrasado: "Atrasados", aberto: "A vencer", pago: "Pagos" }[sub]);
    XLSX.writeFile(wb, `Contas a receber ${sub} ${hoje}.xlsx`);
  }

  const timer = setInterval(async () => {
    if (!main.isConnected) { clearInterval(timer); return; }
    if ($("rOv").classList.contains("on") || document.querySelector(".modal")) return;
    const foco = document.activeElement; if (foco && main.contains(foco) && /INPUT|SELECT|TEXTAREA/.test(foco.tagName)) return;
    try { await carregar(); SC = null; if (main.isConnected) render(); } catch (e) {}
  }, 300000);

  try { await carregar(); } catch (e) { $("rInfo").textContent = "Não foi possível carregar: " + (e.message || e); return; }
  if (!main.isConnected) return;
  render();
  if (!T.length) $("rInfo").textContent = "Ainda não há dados: falta rodar o SQL 45 e atualizar o servidor de sincronização.";
}
