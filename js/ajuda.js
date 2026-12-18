/* Ajuda em cada parte do sistema: um "i" ao lado dos títulos (h1/h2/h3) que têm explicação.
   Clicar abre um balão com o que é aquilo e como funciona. Os títulos são achados pelo texto (começo do título),
   então páginas novas ganham o "i" só acrescentando uma linha em AJUDA. Também vale data-ajuda="chave" em qualquer elemento. */

const AJUDA = [
  // ---------- Financeiro ----------
  ["Pagamentos do dia", "O lote de pagamentos do dia: títulos do Volpe que vencem hoje (e os vencidos em aberto), com os saldos dos bancos para saber se dá para pagar tudo. Os títulos vêm do Volpe a cada 30 min ou no ↻ Atualizar agora."],
  ["Saldos bancários", "Saldo de cada banco por empresa, lançado pelo financeiro de manhã (fica registrado quem atualizou e quando). O caixa interno vem do Volpe. <b>As caixinhas marcadas no alto de cada coluna são as contas consideradas no cálculo</b>: desmarcar uma conta (ex.: Bradesco) faz o saldo dela deixar de contar no total disponível e na coluna “Fica após o lote”. O <b>Limite</b> só entra se estiver marcado. Clique em Salvar saldos para gravar."],
  ["Dá para pagar o lote?", "Compara o total do lote com o saldo das contas marcadas em Saldos bancários, por empresa do título. Verde = sobra dinheiro; vermelho = falta, e mostra quanto."],
  ["O que vai ser pago", "Títulos do lote agrupados. Clique para ver cada título, copiar o código do boleto (quando o boleto chegou pelo e-mail) ou abrir o PDF."],
  ["Boletos do e-mail", "Boletos que chegaram no e-mail do financeiro e o sistema leu sozinho (linha digitável, valor e vencimento). Quando acha o título no Volpe (mesmo valor e vencimento parecido), liga os dois; os que não achou ficam aqui para ligar à mão ou descartar."],
  ["Vencidos ainda em aberto no Volpe", "Títulos com vencimento passado que ainda não têm baixa no Volpe: ou já foram pagos e falta baixar, ou estão realmente atrasados."],
  ["Contas a pagar", "Todos os títulos a pagar do Volpe (em aberto e pagos) com filtros por período, empresa, segmento e fornecedor. Os números seguem as regras do BI: sem juros de prorrogação e sem lançamentos entre as unidades (intercompany), a não ser que você marque."],
  ["Despesas fixas por segmento", "Despesas agrupadas pelos segmentos do guia (fixas e variáveis), com a média dos últimos 12 meses fechados e o percentual sobre as vendas."],
  ["Conciliação bancária", "Confere o banco com o Volpe. O dia fica OK quando o saldo do extrato (OFX/Excel de qualquer banco, aba Extratos) bate com o saldo CONCILIADO do Volpe. Pix: Excel \"extrato a receber\" do Itaú na aba Recebimentos, casados pelos pagadores mapeados. Cartões: extrato da Rede (aba pagamentos) na aba Cartões, casados pela autorização da maquininha; a diferença é a taxa a ajustar no Volpe. O Volpe atualiza a cada 30 min (ou no ↻ Atualizar agora)."],
  ["Adicionar mapeamento", "Diz ao sistema que um nome que aparece no banco paga por uma ótica (cliente do Volpe). Um mesmo pagador pode estar ligado a várias óticas. Quando você liga à mão um Pix a lançamentos de uma só ótica, o sistema aprende sozinho (origem \"Aprendido\")."],
  ["Contas a receber", "Boletos e títulos a receber do Volpe: o que os clientes devem, quem está atrasado, vouchers e a cobrança (WhatsApp, e-mail). O que foi pago só sai quando a baixa é feita no Volpe."],
  ["Fluxo de caixa", "Projeção semana a semana: saldo de hoje + entradas previstas (média de vendas) − saídas (títulos a pagar do Volpe, despesas estimadas, compras simuladas e projetos aprovados ainda não lançados)."],
  ["Premissas da projeção", "O que entra na conta da projeção. Cada caixa liga ou desliga uma parte (estimativas de despesas, projetos aprovados, compras simuladas) para ver o efeito no saldo."],
  ["Simular compra", "Teste uma compra antes de fazer: informe valor e parcelas e veja como o saldo das próximas semanas fica. A simulação não vai para o Volpe."],
  ["Endividamento", "Empréstimos e parcelamentos: quanto falta pagar, por credor e por mês, comparado ao limite de 30% das vendas definido pela diretoria."],
  ["Fechamento", "Resultado do período (mês, trimestre, semestre ou ano) comparado ao mesmo período do ano anterior: vendas, pagamentos e sobra de caixa."],
  ["DRE$", "Demonstração do resultado por competência (data de emissão): vendas menos custos e despesas pelo centro de custo. Os diretores podem comentar cada linha."],
  ["Segmentos$", "O guia de como lançar cada despesa no Volpe (segmento e referência) e a conferência dos lançamentos: aponta lançamento em segmento diferente do guia ou fornecedor em segmento incomum."],
  // ---------- Solicitações ----------
  ["Solicitações", "Pedidos ao financeiro: compras, pagamentos/reembolsos e uso do cartão. Valores até a alçada são aprovados na hora; acima disso, vão para aprovação. Acompanhe a situação e o que falta em cada OS (“Sua vez”)."],
  ["Vouchers", "Créditos de clientes (PIX antecipado ou PIX a mais). A loja registra; o financeiro confere no banco e lança no Volpe."],
  ["Análise de Crédito", "Pedido de liberação de crédito (compra a prazo) para um cliente: dados da empresa, documentos e as etapas até o cliente ficar liberado para comprar."],
  ["Solicitação de boletos", "Peça ao financeiro os boletos de um cliente que comprou a prazo (atacado): cliente, valor e parcelas. O financeiro gera no Volpe e anexa os PDFs aqui para você baixar."],
  ["Pedir boletos", "Digite o código do cliente no Volpe para o nome aparecer sozinho. As parcelas são montadas pelo número, 1º vencimento e intervalo; dá para mudar cada uma, mas a soma tem que dar o total."],
  ["Parcelas$", "Vencimento e valor de cada parcela. A soma das parcelas é sempre igual ao valor total."],
  ["Anexos", "Arquivos ligados a este pedido (fotos, PDFs). Clique para abrir. Os arquivos ficam guardados em pasta privada: só quem pode ver o pedido consegue abrir."],
  ["Histórico", "Tudo o que aconteceu, com quem fez e quando. Comentários também ficam aqui."],
  ["Etapas", "Os passos até concluir. O sistema marca quem fez cada passo e quando."],
  ["Alçadas de aprovação", "Até quanto cada pessoa aprova sozinha. Valores até a alçada automática são aprovados na hora; acima da alçada dupla, precisam de duas aprovações diferentes."],
  // ---------- Caixa e prestação ----------
  ["Caixa$", "Caixa das lojas: contagens de abertura e fechamento, sangrias (dinheiro que vai para o cofre) e suprimentos, com a conferência de quem recebe."],
  ["Prestação de Contas", "Dinheiro de despesas das lojas: o que foi gasto, com comprovante, e o saldo que fica com cada um. O financeiro lança no Volpe."],
  ["Sangrias aguardando confirmação", "Dinheiro tirado do caixa que ainda não foi confirmado por quem recebeu no cofre. Só some daqui quando a outra pessoa confirmar."],
  // ---------- Atendimento / fiscal ----------
  ["Atendimento$", "Pedidos do laboratório em andamento, com prazo e situação, vindos do Volpe."],
  ["Cobrança do laboratório", "Óticas com pedidos do laboratório para cobrar."],
  ["Fiscal · emissão", "Pedidos que precisam de nota fiscal ou cupom, decididos pelo sistema conforme o cliente e a forma de pagamento. Marque como feito depois de emitir."],
  ["Apuração de impostos", "ICMS, PIS e COFINS do mês por empresa, calculados como no BI Alfa: débito das vendas internas, crédito das importações e compras nacionais, saldo credor do mês anterior. Os percentuais ficam em Parâmetros."],
  ["Parâmetros", "Percentuais e ajustes usados no cálculo, com data de início. Mudar aqui muda o cálculo a partir daquela data."],
  // ---------- Gestão ----------
  ["Projetos$", "Orçamento de projetos e compras maiores: quem organiza cadastra os itens (e as cotações), os diretores aprovam, e o sistema compara o previsto com o que foi lançado no Volpe com o código do projeto na referência."],
  ["Itens de custo", "O orçamento do projeto, item por item. Item sem valor fica “a cotar”: abra Cotações embaixo dele, compare as empresas e clique em Escolher."],
  ["Realizado no Volpe", "Títulos a pagar do Volpe com o código do projeto na referência (em aberto e pagos). É assim que o sistema sabe quanto já foi gasto."],
  ["Falta lançar no Volpe", "Parte do orçamento aprovado que ainda não foi lançada no Volpe. Entra no Fluxo de caixa como saída prevista."],
  ["Atividades do financeiro", "Quanto cada pessoa do financeiro lança e baixa no Volpe, mês a mês, e o que faz no sistema. Baixa em dia = registrada até o dia útil seguinte ao pagamento."],
  ["Por pessoa", "Totais do período por pessoa. Clique no nome para ver mês a mês."],
  ["Prazo das baixas", "Dias úteis entre a data do pagamento e o registro da baixa no Volpe. Verde = no dia ou no dia seguinte."],
  // ---------- Geral ----------
  ["Comentários", "Pedidos e observações dos diretores. Quem executa marca como feito, e o diretor vê quando foi resolvido."],
  ["Sugestões", "Ideias e problemas do sistema. Escreva o que gostaria e acompanhe a resposta."],
  ["Manuais", "Manuais em PDF de cada parte do sistema. Só aparecem os manuais das páginas que você usa."],
  ["Administração", "Pessoas e acessos: o que cada um vê (módulos por unidade, Ver ou Ver e lançar), papéis nas lojas e “Ver como” para conferir o que a pessoa enxerga."],
];
const norm = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
// chave terminada em "$" = só o título exato (ex.: "Caixa$" não pega "Caixa × DRE"); as outras valem pelo começo do título
const MAPA = AJUDA.map(([k, t]) => { const ex = k.endsWith("$"); k = k.replace(/\$$/, ""); return [norm(k), k, t, ex]; }).sort((a, b) => b[0].length - a[0].length); // o mais específico primeiro

function textoDe(el) {
  if (el.dataset.ajuda) { const a = MAPA.find(([k]) => k === norm(el.dataset.ajuda)); return a ? [a[1], a[2]] : null; }
  const t = norm([...el.childNodes].filter((n) => n.nodeType === 3 || (n.nodeType === 1 && !n.classList.contains("ajudai"))).map((n) => n.textContent).join(" "));
  const m = MAPA.find(([k, , , ex]) => (ex ? t === k : t.startsWith(k)));
  return m ? [m[1], m[2]] : null;
}

let balao = null;
function fecharBalao() { if (balao) { balao.remove(); balao = null; } }
function abrirBalao(btn, tit, txt) {
  fecharBalao();
  balao = document.createElement("div"); balao.className = "ajudab"; balao.setAttribute("role", "dialog"); balao.setAttribute("aria-label", tit);
  balao.innerHTML = `<div class="ajudah"><b>${tit}</b><button type="button" aria-label="Fechar">×</button></div><div>${txt}</div>`;
  document.body.appendChild(balao);
  const r = btn.getBoundingClientRect(), w = Math.min(360, window.innerWidth - 24);
  balao.style.width = w + "px";
  balao.style.left = Math.max(12, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 12)) + "px";
  const h = balao.offsetHeight, embaixo = r.bottom + 8 + h < window.innerHeight;
  balao.style.top = (embaixo ? r.bottom + 8 : Math.max(8, r.top - h - 8)) + window.scrollY + "px";
  balao.querySelector("button").onclick = fecharBalao;
  balao.querySelector("button").focus();
}

function marcar(raiz) {
  for (const el of raiz.querySelectorAll("h1, h2, h3, [data-ajuda]")) {
    if (el.querySelector(":scope > .ajudai") || el.closest(".ajudab, .tutov")) continue;
    const a = textoDe(el); if (!a) continue;
    const b = document.createElement("button");
    b.type = "button"; b.className = "ajudai"; b.textContent = "i"; b.title = "O que é isto?"; b.setAttribute("aria-label", `Ajuda: ${a[0]}`);
    b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); if (balao && balao.dataset.k === a[0]) return fecharBalao(); abrirBalao(b, a[0], a[1]); balao.dataset.k = a[0]; };
    el.appendChild(b);
  }
}

let ligado = false;
export function ligarAjuda() {
  if (ligado) return; ligado = true;
  marcar(document.body);
  let t = null;
  new MutationObserver(() => { clearTimeout(t); t = setTimeout(() => marcar(document.body), 120); }).observe(document.body, { childList: true, subtree: true });
  document.addEventListener("click", (e) => { if (balao && !e.target.closest(".ajudab,.ajudai")) fecharBalao(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && balao) { fecharBalao(); e.stopPropagation(); } }, true);
  window.addEventListener("hashchange", fecharBalao);
}
