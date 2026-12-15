// Ao abrir o sistema: janela com as solicitações (OS) esperando a aprovação desta pessoa, dentro da alçada dela.
// Aparece uma vez por sessão (e de novo se chegarem pendências novas). As regras de verdade ficam no banco (SQL 40).
import { sb, ctx, VER_COMO } from "./app.js?v=20261215154559";
import { esc, brl, when } from "./util.js?v=20261215154559";
import { podeAprovarOS, TIPO } from "./os.js?v=20261215154559";

let NOMES = {}, LOCS = {};

export async function pendentesParaMim() {
  const { data } = await sb.from("os").select("id,tipo,local,empresa,solicitante,descricao,valor,status,aprovacao,aprov1_por,aprov1_em,criado_em,dados")
    .eq("status", "pendente").eq("aprovacao", "pendente").in("tipo", ["compra", "pagamento", "cartao"]).order("criado_em");
  return (data || []).map((o) => ({ ...o, valor: o.valor == null ? 0 : +o.valor })).filter(podeAprovarOS);
}

export async function avisarAprovacoes(forcar = false) {
  if (VER_COMO || !ctx.alcada) return;
  const L = await pendentesParaMim();
  const chave = "aprov_vistas", vistas = new Set(JSON.parse(sessionStorage.getItem(chave) || "[]"));
  if (!L.length || (!forcar && L.every((o) => vistas.has(o.id)))) return;
  sessionStorage.setItem(chave, JSON.stringify([...new Set([...vistas, ...L.map((o) => o.id)])]));
  const [n, lo] = await Promise.all([sb.rpc("nomes_usuarios"), sb.from("os_locais").select("codigo,nome")]);
  for (const r of n.data || []) NOMES[r.id] = r.nome;
  for (const r of lo.data || []) LOCS[r.codigo] = r.nome;
  mostrar(L);
}

function mostrar(L) {
  let ov = document.getElementById("ovAprov");
  if (!ov) {
    ov = document.createElement("div"); ov.id = "ovAprov"; ov.className = "ov"; ov.setAttribute("role", "dialog"); ov.setAttribute("aria-modal", "true"); ov.setAttribute("aria-labelledby", "apTit");
    document.body.appendChild(ov);
    ov.addEventListener("click", clique);
    ov.addEventListener("keydown", (e) => { if (e.key === "Escape") ov.classList.remove("on"); });
  }
  const tot = L.reduce((s, o) => s + o.valor, 0);
  ov.innerHTML = `<div class="pane" style="width:min(980px,100%);max-height:92vh;overflow:auto">
    <div class="ahead"><h2 id="apTit" style="margin:0">Aprovações pendentes <span class="tag warn">${L.length}</span></h2><button type="button" data-ap="fechar">Ver depois</button></div>
    <p class="mute" style="margin:6px 0 12px">Solicitações esperando a sua aprovação · total ${brl(tot)} · sua alçada: ${ctx.alcada === Infinity ? "sem limite" : "até " + brl(ctx.alcada)}</p>
    <div class="scroll"><table class="nosort aptab"><thead><tr><th>Nº</th><th class="l">Tipo · unidade</th><th class="l">Solicitante</th><th class="l">Descrição</th><th>Valor</th><th class="l"></th></tr></thead><tbody>
    ${L.map((o) => `<tr data-id="${o.id}"><td><a href="#/solicitacoes?os=${o.id}" data-ap="abrir">#${o.id}</a><div class="mute" style="font-size:12px">${when(o.criado_em)}</div></td>
      <td class="l">${esc(TIPO[o.tipo] || o.tipo)}<div class="mute" style="font-size:12px">${esc(LOCS[o.local] || o.local)}</div></td>
      <td class="l">${esc(NOMES[o.solicitante] || "—")}</td>
      <td class="l wrapcell">${esc(o.descricao || "")}${o.dados?.favorecido ? `<div class="mute" style="font-size:12px">Favorecido: ${esc(o.dados.favorecido)}</div>` : ""}${o.aprov1_por ? `<div style="font-size:12px"><span class="tag mp">1ª aprovação: ${esc((NOMES[o.aprov1_por] || "").split(" ")[0])}</span> falta a sua</div>` : ""}</td>
      <td><b>${brl(o.valor)}</b></td>
      <td class="l"><div class="apbt"><button type="button" class="pri" data-ap="aprovar">${o.aprov1_por ? "Dar a 2ª aprovação" : "Aprovar"}</button><button type="button" data-ap="recusar">Recusar</button><a href="#/solicitacoes?os=${o.id}" data-ap="abrir">ver detalhes e anexos</a></div><div class="msg" style="font-size:12px"></div></td></tr>`).join("")}
    </tbody></table></div></div>`;
  ov.classList.add("on");
  ov.querySelector("[data-ap=fechar]").focus();
}

async function clique(e) {
  const ov = document.getElementById("ovAprov");
  if (e.target === ov) return ov.classList.remove("on");
  const b = e.target.closest("[data-ap]"); if (!b) return;
  const a = b.dataset.ap;
  if (a === "fechar" || a === "abrir") { ov.classList.remove("on"); return; } // "abrir" segue o link para a OS
  const tr = b.closest("tr"), id = +tr.dataset.id, msg = tr.querySelector(".msg");
  let texto = null;
  if (a === "recusar") { texto = prompt(`Motivo da recusa da OS #${id}:`); if (!texto || !texto.trim()) return; }
  for (const x of tr.querySelectorAll("button")) x.disabled = true;
  const { error } = await sb.rpc("os_acao", { p_id: id, p_acao: a, p_texto: texto });
  if (error) { msg.textContent = error.message; msg.className = "msg err"; for (const x of tr.querySelectorAll("button")) x.disabled = false; return; }
  const { data: o } = await sb.from("os").select("aprovacao,aprov1_por").eq("id", id).maybeSingle();
  tr.querySelector(".apbt").innerHTML = a === "recusar" ? '<span class="tag hot">recusada</span>'
    : o && o.aprovacao === "pendente" && o.aprov1_por ? '<span class="tag mp">1ª aprovação registrada — falta a 2ª</span>' : '<span class="tag ok">✔ aprovada</span>';
  document.dispatchEvent(new CustomEvent("os-mudou"));
  const resta = ov.querySelectorAll("button[data-ap=aprovar]:not([disabled])").length;
  if (!resta) ov.querySelector("#apTit").innerHTML = "Aprovações pendentes <span class=\"tag ok\">tudo resolvido</span>";
}
