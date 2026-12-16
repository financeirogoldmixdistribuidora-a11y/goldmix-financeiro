/* Contas a receber — regras sem tela (testadas fora do navegador): situação do título, score do cliente, mensagens de cobrança,
   linha digitável e código de barras do boleto (Interleaved 2 of 5). */

export const UNID = { 1: "Fortaleza", 2: "Fortaleza", 3: "Belém", 4: "Belém", 5: "Natal", 6: "Fortaleza", 7: "NextLab" };
const brl = (v) => "R$ " + (+v || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dmy = (s) => (s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : "–");
export const diasEntre = (a, b) => Math.round((Date.parse(b + "T12:00:00") - Date.parse(a + "T12:00:00")) / 864e5);

// situação: pago | atrasado (venceu e não foi pago) | aberto (a vencer, inclui vencendo hoje)
export function situacao(t, hoje) {
  if (t.pagamento) return "pago";
  return t.vencimento < hoje ? "atrasado" : "aberto";
}
export const juros = (t) => (t.pagamento && t.valor_pago != null ? Math.max(+t.valor_pago - +t.valor, 0) : 0);

/* Score de pagamento (0 a 1000), só com boletos — quanto maior, melhor:
   • parte do histórico dos últimos 12 meses (boletos pagos): −350 × fração paga com atraso; −8 por dia de atraso médio (até −250)
   • parte do que está aberto hoje: −6 por dia do boleto mais atrasado (até −300); −100 se tiver qualquer boleto atrasado
   Sem boleto nos últimos 12 meses e nada atrasado = sem histórico (null). Risco: ≥ 800 baixo · ≥ 550 moderado · abaixo, alto. */
export function score(tits, hoje) {
  const ano = new Date(Date.parse(hoje + "T12:00:00") - 365 * 864e5).toISOString().slice(0, 10);
  const pagos = tits.filter((t) => t.doc === "BO" && t.pagamento && t.vencimento >= ano && t.pagamento <= hoje);
  const atr = tits.filter((t) => situacao(t, hoje) === "atrasado");
  if (!pagos.length && !atr.length) return { score: null, risco: "Sem histórico", pagos: 0, emDia: 0, mediaAtraso: 0, maxAtraso: 0, atrasado: 0 };
  const late = pagos.map((t) => Math.max(diasEntre(t.vencimento, t.pagamento), 0));
  const atrasados = late.filter((d) => d > 1);                     // 1 dia de folga (compensação)
  const frac = pagos.length ? atrasados.length / pagos.length : 0;
  const media = atrasados.length ? atrasados.reduce((a, b) => a + b, 0) / atrasados.length : 0;
  const maxAtr = atr.reduce((m, t) => Math.max(m, diasEntre(t.vencimento, hoje)), 0);
  const vAtr = atr.reduce((a, t) => a + +t.valor, 0);
  let s = 1000 - 350 * frac - Math.min(250, media * 8) - Math.min(300, maxAtr * 6) - (atr.length ? 100 : 0);
  s = Math.max(0, Math.min(1000, Math.round(s)));
  return { score: s, risco: s >= 800 ? "Baixo" : s >= 550 ? "Moderado" : "Alto", pagos: pagos.length, emDia: pagos.length - atrasados.length, mediaAtraso: media, maxAtraso: maxAtr, atrasado: vAtr };
}

// linha digitável com pontos e espaços (47 dígitos)
export function linhaFmt(l) {
  const d = String(l || "").replace(/\D/g, "");
  if (d.length !== 47) return l || "";
  return `${d.slice(0, 5)}.${d.slice(5, 10)} ${d.slice(10, 15)}.${d.slice(15, 21)} ${d.slice(21, 26)}.${d.slice(26, 32)} ${d[32]} ${d.slice(33)}`;
}

// Interleaved 2 of 5: lista de larguras [barra, espaço, barra, espaço…] em unidades (fina = 1, grossa = 3)
const I25 = ["nnwwn", "wnnnw", "nwnnw", "wwnnn", "nnwnw", "wnwnn", "nwwnn", "nnnww", "wnnwn", "nwnwn"];
export function barrasI25(codigo) {
  const d = String(codigo || "").replace(/\D/g, "");
  if (d.length !== 44) return null;
  const w = (c) => (c === "w" ? 3 : 1), out = [1, 1, 1, 1];          // início: fina, fina, fina, fina
  for (let i = 0; i < d.length; i += 2) {
    const a = I25[+d[i]], b = I25[+d[i + 1]];
    for (let k = 0; k < 5; k++) out.push(w(a[k]), w(b[k]));          // barras do 1º dígito, espaços do 2º
  }
  out.push(3, 1, 1);                                                  // fim: grossa, fina, fina
  return out;
}

// mensagem de cobrança para o WhatsApp (o texto do Lucas, para um ou vários títulos)
export function mensagem({ remetente, cliente, titulos, hoje, comLinha, nomeCliente }) {
  const atrasados = titulos.filter((t) => situacao(t, hoje) === "atrasado"), varios = titulos.length > 1;
  const grupo = new Set(titulos.map((t) => t.cliente)).size > 1;   // grupo econômico: diz de qual loja é cada título
  const bloco = (t) => [...(grupo ? [`*Cliente:* ${nomeCliente ? nomeCliente(t.cliente) : t.cliente} (cód. ${t.cliente})`] : []), `*Unidade:* ${UNID[t.loja] || t.loja}`, `*Referência:* ${t.referencia || "-"}`, `*Número:* ${t.nrodoc || "-"}`,
    `*Vencimento:* ${dmy(t.vencimento)}`, `*Valor:* ${brl(t.valor)}`, ...(comLinha && t.linha ? [`*Linha digitável:* ${linhaFmt(t.linha)}`] : [])].join("\n");
  const corpo = titulos.map(bloco).join("\n\n") + (varios ? `\n\n*Total:* ${brl(titulos.reduce((a, t) => a + +t.valor, 0))}` : "");
  const ola = `${remetente ? `*${remetente}*\n\n` : ""}Olá, ${cliente}!\nTudo certo?\n\n`;
  if (atrasados.length)
    return ola + `Estou retornando sobre ${varios ? "os títulos abaixo" : "o título abaixo"} para saber se vocês já conseguiram verificar a previsão de pagamento:\n\n` + corpo +
      `\n\nSe o pagamento já tiver sido realizado, podem me enviar o comprovante para conferirmos a baixa.\n\nCaso ainda esteja programado, fico à disposição e agradeço se puderem me informar a previsão.`;
  return ola + `Passando para lembrar ${varios ? "dos títulos abaixo, que vencem" : "do título abaixo, que vence"} em breve:\n\n` + corpo +
    `\n\nSe precisar do boleto, é só me pedir que eu envio.\n\nObrigado!`;
}

// telefone para o link do WhatsApp (55 + DDD + número): prefere celular (11 dígitos com 9); null se não der para montar
export function foneWhats(...fones) {
  const nums = [];
  for (const f of fones) for (const parte of String(f || "").split(/[\/;,]| e /)) {
    let d = parte.replace(/\D/g, "");
    if (d.startsWith("55") && d.length >= 12) d = d.slice(2);
    if (d.startsWith("0")) d = d.slice(1);
    if (d.length === 10 || d.length === 11) nums.push(d);
  }
  const cel = nums.find((d) => d.length === 11 && d[2] === "9");
  return cel || nums[0] ? "55" + (cel || nums[0]) : null;
}
