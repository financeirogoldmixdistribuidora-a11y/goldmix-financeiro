// Bolinhas de pendência no menu: quantas coisas esperam pela pessoa em cada página (e a soma no título do grupo).
// Cada contagem usa as mesmas regras da página e só o que a pessoa pode ver (as regras de leitura do banco).
// Atualiza ao abrir o sistema, ao trocar de página e a cada minuto.
import { sb, ctx, podeVer, podeEditar, ehOperadora } from "./app.js?v=20261218164752";
import { ymd } from "./util.js?v=20261218164752";
import { minhaVez } from "./os.js?v=20261218164752";

const tem = (k) => !!document.querySelector(`[data-nb="${k}"]`);
const papel = (p, local) => ctx.papeis.some((r) => r.papel === p && (!local || r.local === local));
const conta = async (q) => { const { count, error } = await q; return error ? 0 : count || 0; };

// cada página: título da bolinha (passar o mouse) e a contagem
const REGRAS = {
  // saldos bancários não atualizados hoje (quem lança os saldos)
  pagamentos: ["saldos bancários ainda não atualizados hoje", async () => {
    if (!ctx.perfil.admin && !ctx.perms.some((p) => p.modulo === "pagamentos" && p.pode_editar)) return 0;
    const { data } = await sb.from("saldos_bancarios").select("atualizado_em").order("atualizado_em", { ascending: false }).limit(1);
    const u = data?.[0]?.atualizado_em; return !u || ymd(new Date(u)) < ymd(new Date()) ? 1 : 0;
  }],
  // Atendimento (lab) e Cobrança (lab): sem bolinha, a pedido da Liliane (as próprias páginas já mostram os atrasados)
  projetos: ["projetos esperando por você (aprovar ou ajustar)", async () => {
    const dir = ctx.perms.filter((p) => p.modulo === "projetos_aprovar").map((p) => p.empresa);
    const { data } = await sb.from("projetos").select("status,empresa,responsavel").in("status", ["em_analise", "ajustar"]);
    return (data || []).filter((p) => (p.status === "em_analise" && dir.includes(p.empresa)) || (p.status === "ajustar" && p.responsavel === ctx.user.id)).length;
  }],
  boletos_sol: ["pedidos de boleto esperando", async () => {
    if (!(ctx.perfil.admin || ctx.perms.some((p) => p.modulo === "boletos_sol" && p.pode_editar))) { // quem pede: boletos gerados nos últimos 3 dias
      const d = new Date(Date.now() - 3 * 864e5).toISOString();
      return conta(sb.from("boleto_sol").select("id", { count: "exact", head: true }).eq("criado_por", ctx.user.id).eq("status", "gerado").gte("concluido_em", d));
    }
    return conta(sb.from("boleto_sol").select("id", { count: "exact", head: true }).eq("status", "aberta"));
  }],
  credito: ["solicitações de crédito em aberto", () => conta(sb.from("cred_solicitacoes").select("id", { count: "exact", head: true }).in("status", ["pendente", "andamento"]))],
  fiscal: ["pedidos para emitir NF ou cupom", () => {
    const d = new Date(), ini = ymd(new Date(d.getFullYear(), d.getMonth(), 1));
    return conta(sb.from("fiscal_pedidos").select("pk", { count: "exact", head: true }).gte("dt_pedido", ini).in("destino", ["EMITIR_NF", "EMITIR_CUPOM"]).or("marca.is.null,marca.neq.feito"));
  }],
  caixa: ["sangrias ou suprimentos esperando sua confirmação", async () => {
    if (!ctx.papeis.some((p) => p.papel === "operadora" || p.papel === "gerente")) return 0;
    const { data } = await sb.from("caixa_mov").select("tipo,local,cofre").eq("status", "pendente");
    return (data || []).filter((x) => (x.tipo === "suprimento" && papel("operadora", x.local)) || (x.tipo === "sangria" && papel("gerente", x.cofre))).length;
  }],
  prestacao: ["depósitos para registrar ou conferir", async () => {
    const { data } = await sb.from("os").select("local,depositado_em,banco_em").eq("tipo", "deposito").eq("status", "em_processamento");
    const loc = (await locais());
    return (data || []).filter((o) => (!o.depositado_em && papel("gerente", o.local)) || (o.depositado_em && !o.banco_em && !ehOperadora() && podeEditar("prestacao", loc[o.local]))).length;
  }],
};
let LOC = null;
async function locais() { if (!LOC) { const { data } = await sb.from("os_locais").select("codigo,empresa"); LOC = Object.fromEntries((data || []).map((l) => [l.codigo, l.empresa])); } return LOC; }

// Solicitações e Vouchers: o que está "Para mim" (mesma regra da aba da página)
async function contarOS() {
  if (!tem("solicitacoes") && !tem("vouchers")) return {};
  const { data } = await sb.from("os").select("*").in("status", ["pendente", "devolvida", "em_processamento"]).in("tipo", ["compra", "pagamento", "cartao", "voucher"]).limit(3000);
  const L = (data || []).filter((o) => { try { return !!minhaVez(o); } catch { return false; } });
  return { solicitacoes: L.filter((o) => o.tipo !== "voucher").length, vouchers: L.filter((o) => o.tipo === "voucher").length };
}

let rodando = false;
export async function atualizarAlertas() {
  if (rodando || !ctx.perfil || !document.querySelector("[data-nb]")) return;
  rodando = true;
  try {
    const n = {}, os = contarOS().catch(() => ({}));
    await Promise.all(Object.entries(REGRAS).filter(([k]) => tem(k)).map(async ([k, [, f]]) => { try { n[k] = await f(); } catch { n[k] = 0; } }));
    Object.assign(n, await os);
    for (const el of document.querySelectorAll("[data-nb]")) {
      const k = el.dataset.nb, v = n[k] || 0, tit = (REGRAS[k] || [k === "vouchers" || k === "solicitacoes" ? "esperando por você" : ""])[0];
      el.textContent = k === "pagamentos" ? "!" : v > 99 ? "99+" : v; el.hidden = !v; el.dataset.v = v; el.title = v ? `${k === "pagamentos" ? "" : v + " "}${tit}` : "";
    }
    // soma no título de cada grupo (inclui Comentários/Sugestões quando estiverem num grupo)
    for (const g of document.querySelectorAll("nav details.grupo")) {
      const s = [...g.querySelectorAll("[data-nb]")].reduce((a, el) => a + (+el.dataset.v || 0), 0), b = g.querySelector("[data-nbg]");
      if (b) { b.textContent = s > 99 ? "99+" : s; b.hidden = !s; b.title = s ? `${s} pendências neste grupo` : ""; }
    }
  } finally { rodando = false; }
}
setInterval(() => { if (document.visibilityState === "visible") atualizarAlertas().catch(() => {}); }, 60000);
