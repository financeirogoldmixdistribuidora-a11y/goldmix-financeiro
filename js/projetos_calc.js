// Cálculos dos projetos (sem tela): usado pela página Projetos e pelo Fluxo de caixa.

const addM = (d, k) => {
  const [y, m, dd] = d.split("-").map(Number), x = new Date(Date.UTC(y, m - 1 + k, 1));
  const ult = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate();
  return `${x.getUTCFullYear()}-${String(x.getUTCMonth() + 1).padStart(2, "0")}-${String(Math.min(dd, ult)).padStart(2, "0")}`;
};

// parcelas mensais de um item (a última leva o arredondamento)
export function parcelasItem(it) {
  const n = Math.max(1, +it.parcelas || 1), tot = Math.round((+it.valor || 0) * 100), base = Math.floor(tot / n), out = [];
  for (let i = 0; i < n; i++) out.push({ data: addM(it.data_pagamento, i), valor: (i === n - 1 ? tot - base * (n - 1) : base) / 100, descricao: n > 1 ? `${it.descricao} (${i + 1}/${n})` : it.descricao });
  return out;
}

// cronograma do projeto (todas as parcelas de todos os itens, por data)
export const cronograma = (itens) => itens.flatMap(parcelasItem).sort((a, b) => a.data.localeCompare(b.data));

/* O que ainda falta lançar no Volpe: o valor já lançado (em aberto + pago, pelo código na referência)
   "consome" as parcelas mais antigas primeiro. Parcela com data passada e ainda não lançada vai para hoje. */
export function faltaLancar(itens, lancado, hoje) {
  let resto = Math.max(0, +lancado || 0);
  const out = [];
  for (const p of cronograma(itens)) {
    const usa = Math.min(resto, p.valor); resto = Math.round((resto - usa) * 100) / 100;
    const v = Math.round((p.valor - usa) * 100) / 100;
    if (v > 0.005) out.push({ ...p, valor: v, atrasada: p.data < hoje, data: p.data < hoje ? hoje : p.data });
  }
  return out;
}

// resumo do previsto × realizado
export function resumo(itens, volpe, hoje) {
  const previsto = itens.reduce((s, i) => s + (+i.valor || 0), 0);
  const pago = volpe.filter((v) => v.situacao === "pago").reduce((s, v) => s + (+v.valor || 0), 0);
  const aberto = volpe.filter((v) => v.situacao === "aberto").reduce((s, v) => s + (+v.valor || 0), 0);
  const lancado = pago + aberto, falta = faltaLancar(itens, lancado, hoje);
  return { previsto, pago, aberto, lancado, falta: falta.reduce((s, p) => s + p.valor, 0), parcelasFalta: falta, saldo: previsto - lancado, uso: previsto > 0 ? lancado / previsto : 0 };
}

// código sugerido a partir do nome: 5 letras da 1ª palavra + ano com 2 dígitos (Fenóptica 2027 → FENOP27)
export function sugerirCodigo(nome, inicio) {
  const s = String(nome || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
  const ano = (s.match(/\b(20\d\d)\b/) || [])[1] || (inicio ? inicio.slice(0, 4) : "");
  const pal = s.replace(/\b20\d\d\b/g, " ").split(/[^A-Z0-9]+/).filter((w) => w.length > 1 && !["DE", "DA", "DO", "DAS", "DOS", "E", "EM", "NA", "NO"].includes(w));
  let base = (pal[0] || "PROJ").slice(0, 5);
  if (base.length < 4 && pal[1]) base = (base + pal[1]).slice(0, 5);
  return (base + (ano ? ano.slice(2) : "")).slice(0, 15);
}

export const codigoValido = (c) => /^[A-Z0-9]{3,15}$/.test(c || "");
