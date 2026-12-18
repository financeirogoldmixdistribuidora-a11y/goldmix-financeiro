/* Conciliação (SQL 56) – regras sem tela: leitura do Excel do Itaú e casamento banco × Volpe.
   Separado da página para poder testar com os arquivos reais. */

export const norm = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
export const dig = (s) => String(s ?? "").replace(/\D/g, "");
const cent = (v) => Math.round((+v || 0) * 100);

// "16/12/2026" ou número de série do Excel → "2026-12-16"
export function dataISO(v) {
  if (v == null || v === "" || v === "-") return null;
  if (typeof v === "number") { const d = new Date(Math.round((v - 25569) * 864e5)); return d.toISOString().slice(0, 10); }
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const m = String(v).trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  const n = String(v).trim().match(/^(\d{4})-(\d{2})-(\d{2})/); return n ? n[0] : null;
}
const numBR = (v) => { if (typeof v === "number") return v; const s = String(v ?? "").replace(/[R$\s]/g, ""); if (!s || s === "-") return 0; const n = parseFloat(s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s); return isNaN(n) ? 0 : n; };

/* Excel "extrato a receber" do Itaú (Pix recebidos): cabeçalho com agência/conta/período e, abaixo, a tabela
   ("Tipo de Recebimento", "Identificador do Pagamento", …, "Nome do Pagador Efetivo", "Valor Restante"). */
export function lerExtratoItau(rows) {
  const info = {}; let h = -1;
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const r = rows[i] || [], k = norm(r[0]);
    if (k === "AGENCIA") info.agencia = dig(r[1]);
    else if (k === "CONTA CORRENTE") info.conta = dig(r[1]);
    else if (k.startsWith("PERIODO")) { const d = String(r[1] || "").match(/(\d{2}\/\d{2}\/\d{4}).*?(\d{2}\/\d{2}\/\d{4})/); if (d) { info.ini = dataISO(d[1]); info.fim = dataISO(d[2]); } }
    else if (k.startsWith("CPF/CNPJ DO RECEBEDOR")) info.recebedor = dig(r[1]);
    if (r.some((c) => norm(c) === "IDENTIFICADOR DO PAGAMENTO")) { h = i; break; }
  }
  if (h < 0) throw new Error('Não achei a coluna "Identificador do Pagamento". Use o Excel do Itaú "extrato a receber" (Pix recebidos).');
  const cab = rows[h].map(norm), col = (nome) => cab.findIndex((c) => c === nome || c.startsWith(nome));
  const C = { tipo: col("TIPO DE RECEBIMENTO"), e2e: col("IDENTIFICADOR DO PAGAMENTO"), recebido: col("VALOR RECEBIDO"), data: col("DATA DO PAGAMENTO"),
    hora: col("HORA DO PAGAMENTO"), tarifa: cab.indexOf("TARIFA"), contabil: col("DATA CONTABIL"), doc: col("CPF/CNPJ DO PAGADOR EFETIVO"),
    nome: col("NOME DO PAGADOR EFETIVO"), devolvido: col("VALOR DEVOLVIDO"), restante: col("VALOR RESTANTE"), chave: col("CHAVE PIX"), txid: col("IDENTIFICADOR DO QR CODE") };
  for (const k of ["e2e", "nome", "restante"]) if (C[k] < 0) throw new Error("O arquivo não tem a coluna " + { e2e: "Identificador do Pagamento", nome: "Nome do Pagador Efetivo", restante: "Valor Restante" }[k] + ".");
  const linhas = [];
  for (const r of rows.slice(h + 1)) {
    if (!r || !r.length) continue;
    const e2e = String(r[C.e2e] ?? "").trim(), tipo = String(r[C.tipo] ?? "").trim();
    if (!e2e || e2e === "-" || norm(tipo) === "TOTAL") continue;
    const data = dataISO(r[C.contabil]) || dataISO(r[C.data]); if (!data) continue;
    const t = (i) => (i < 0 || r[i] == null || String(r[i]).trim() === "-" ? null : String(r[i]).trim());
    linhas.push({ data, hora: t(C.hora), tipo, e2e, valor: numBR(r[C.restante]), recebido: numBR(r[C.recebido]), tarifa: numBR(r[C.tarifa]),
      devolvido: numBR(r[C.devolvido]), doc: dig(t(C.doc)) || null, nome: t(C.nome) || "", chave: t(C.chave), txid: t(C.txid) });
  }
  if (!info.ini && linhas.length) { const ds = linhas.map((l) => l.data).sort(); info.ini = ds[0]; info.fim = ds[ds.length - 1]; }
  return { ...info, linhas };
}

// índice do mapeamento: CPF/CNPJ → clientes; nome → clientes
export function indicePagadores(pag) {
  const porDoc = new Map(), porNome = new Map();
  const add = (m, k, c) => { if (!k) return; if (!m.has(k)) m.set(k, new Set()); m.get(k).add(c); };
  for (const p of pag) { add(porDoc, p.doc, p.cliente); add(porNome, p.nome_norm || norm(p.nome), p.cliente); }
  return { porDoc, porNome, nomes: [...porNome.keys()].filter((k) => k.length >= 15) };
}

// clientes que podem ser deste pagamento: mapeamento (CPF/CNPJ, nome igual ou cortado) e cadastro do Volpe (CNPJ, razão, fantasia)
export function candidatos(b, idx, volpe) {
  const out = new Map(), nn = norm(b.nome), d = dig(b.doc);
  const pus = (c, por) => { if (c != null && !out.has(c)) out.set(c, por); };
  if (d) for (const c of idx.porDoc.get(d) || []) pus(c, "mapa");
  for (const c of idx.porNome.get(nn) || []) pus(c, "mapa");
  if (nn.length >= 15) for (const k of idx.nomes) if (k !== nn && (k.startsWith(nn) || nn.startsWith(k))) for (const c of idx.porNome.get(k)) pus(c, "mapa");
  const mei = (nn.match(/^(\d{2}[ .]?\d{3}[ .]?\d{3})\b/) || [])[1]; // "64.474.128 FULANO" = raiz do CNPJ do MEI
  for (const v of volpe) {
    if (v.cliente == null || out.has(v.cliente)) continue;
    const cn = dig(v.cnpj);
    if ((d && cn && cn === d) || (mei && cn.startsWith(dig(mei))) || (nn && (norm(v.razao) === nn || norm(v.cliente_nome) === nn))) pus(v.cliente, "cadastro");
  }
  return out;
}

// combinação de valores (centavos) que soma o alvo; poucos itens primeiro
function combinar(itens, alvo, max = 10) {
  const xs = itens.filter((x) => x.c > 0 && x.c <= alvo).sort((a, b) => b.c - a.c).slice(0, 18);
  for (let tam = 2; tam <= Math.min(max, xs.length); tam++) {
    const res = [];
    const dfs = (i, soma) => {
      if (res.length === tam) return soma === alvo;
      for (let j = i; j < xs.length; j++) {
        if (soma + xs[j].c > alvo) continue;
        res.push(xs[j]); if (dfs(j + 1, soma + xs[j].c)) return true; res.pop();
      }
      return false;
    };
    if (dfs(0, 0)) return res.map((x) => x.id);
  }
  return null;
}

/* Casamento do dia de uma conta. banco/volpe = linhas do dia ainda sem ligação salva.
   Devolve sugestões {b:[ids], v:[ids], forca:"mapa"|"valor", motivo} e avisos por linha do banco. */
export function casar({ banco, volpe, idx, volpeOutros = [], contaNome = (c) => c }) {
  const sug = [], usadoB = new Set(), usadoV = new Set(), avisos = new Map(), cand = new Map();
  for (const b of banco) cand.set(b.id, candidatos(b, idx, volpe.concat(volpeOutros)));
  const livresV = () => volpe.filter((v) => !usadoV.has(v.id));
  // 0. Pix copia e cola: o identificador do QR Code (txid) do banco é o mesmo gravado no pedido do Volpe — par exato
  const porTxid = new Map(volpe.filter((v) => v.txid).map((v) => [v.txid, v]));
  for (const b of banco) {
    const v = b.txid && porTxid.get(b.txid);
    if (v && !usadoV.has(v.id)) { sug.push({ b: [b.id], v: [v.id], forca: "mapa", motivo: "Pix copia e cola (mesmo identificador do QR Code)" }); usadoB.add(b.id); usadoV.add(v.id); }
  }
  // 1. pagador conhecido + mesmo valor
  for (const b of banco) {
    if (usadoB.has(b.id)) continue;
    const cs = cand.get(b.id); if (!cs.size) continue;
    const v = livresV().find((v) => cs.has(v.cliente) && cent(v.valor) === cent(b.valor));
    if (v) { sug.push({ b: [b.id], v: [v.id], forca: "mapa", motivo: cs.get(v.cliente) === "mapa" ? "pagador mapeado" : "CNPJ/nome do cadastro" }); usadoB.add(b.id); usadoV.add(v.id); }
  }
  // 2. um Pix pagando várias vendas do mesmo cliente
  for (const b of banco) {
    if (usadoB.has(b.id)) continue; const cs = cand.get(b.id); if (!cs.size) continue;
    const ids = combinar(livresV().filter((v) => cs.has(v.cliente)).map((v) => ({ id: v.id, c: cent(v.valor) })), cent(b.valor));
    if (ids) { sug.push({ b: [b.id], v: ids, forca: "mapa", motivo: `1 Pix para ${ids.length} lançamentos do cliente` }); usadoB.add(b.id); ids.forEach((i) => usadoV.add(i)); }
  }
  // 3. vários Pix para um lançamento do Volpe
  for (const v of volpe) {
    if (usadoV.has(v.id) || v.cliente == null) continue;
    const bs = banco.filter((b) => !usadoB.has(b.id) && cand.get(b.id).has(v.cliente));
    const ids = combinar(bs.map((b) => ({ id: b.id, c: cent(b.valor) })), cent(v.valor));
    if (ids) { sug.push({ b: ids, v: [v.id], forca: "mapa", motivo: `${ids.length} Pix para 1 lançamento` }); ids.forEach((i) => usadoB.add(i)); usadoV.add(v.id); }
  }
  // 4. só pelo valor, quando o valor aparece uma única vez dos dois lados (conferir antes de salvar)
  const porValor = (xs, usado) => { const m = new Map(); for (const x of xs) if (!usado.has(x.id)) { const k = cent(x.valor); m.set(k, (m.get(k) || []).concat(x)); } return m; };
  const mb = porValor(banco, usadoB), mv = porValor(volpe, usadoV);
  for (const [k, bs] of mb) {
    const vs = mv.get(k);
    if (bs.length === 1 && vs?.length === 1) { sug.push({ b: [bs[0].id], v: [vs[0].id], forca: "valor", motivo: "mesmo valor (pagador sem mapeamento)" }); usadoB.add(bs[0].id); usadoV.add(vs[0].id); }
  }
  // 5. valor repetido no dia (ex.: três Pix de 20,00 e três lançamentos de 20,00): forma pares pelo valor, primeiro onde o pagador
  //    pode ser o cliente. Para o saldo do dia o par exato não muda nada; o que sobrar de um lado é o que precisa de atenção.
  const mb2 = porValor(banco, usadoB), mv2 = porValor(volpe, usadoV);
  for (const [k, bs] of mb2) {
    const vs = [...(mv2.get(k) || [])]; if (!vs.length) continue;
    const ord = [...bs].sort((a, b) => (cand.get(b.id).size ? 1 : 0) - (cand.get(a.id).size ? 1 : 0));
    for (const b of ord) {
      if (!vs.length) break;
      const cs = cand.get(b.id), i = Math.max(0, vs.findIndex((v) => cs.has(v.cliente)));
      const v = vs.splice(i, 1)[0];
      sug.push({ b: [b.id], v: [v.id], forca: "valor", motivo: "mesmo valor (repetido no dia)" }); usadoB.add(b.id); usadoV.add(v.id);
    }
  }
  // avisos para o que sobrou no banco
  for (const b of banco) {
    if (usadoB.has(b.id)) continue; const cs = cand.get(b.id);
    const outro = volpeOutros.find((v) => cent(v.valor) === cent(b.valor) && cs.has(v.cliente));
    if (outro && outro.data === b.data && outro.conta !== b.conta) avisos.set(b.id, `Lançado em ${contaNome(outro.conta)} (${outro.cliente_nome || outro.cliente}) · dívida entre unidades?`);
    else if (outro) avisos.set(b.id, `No Volpe em ${outro.data.slice(8, 10)}/${outro.data.slice(5, 7)}${outro.conta !== b.conta ? " na " + contaNome(outro.conta) : ""} (${outro.cliente_nome || outro.cliente}) · ajustar a data da baixa?`);
    else if (!cs.size) avisos.set(b.id, "Pagador sem mapeamento");
    else avisos.set(b.id, "Pagador conhecido, mas sem lançamento com este valor no dia");
  }
  return { sug, avisos, cand };
}

// O Excel do Itaú grava a dimensão da planilha errada (só o cabeçalho): recalcula pelo que existe antes de ler.
export function linhasPlanilha(XLSX, ws) {
  let maxR = 0, maxC = 0;
  for (const k of Object.keys(ws)) { if (k[0] === "!") continue; const a = XLSX.utils.decode_cell(k); if (a.r > maxR) maxR = a.r; if (a.c > maxC) maxC = a.c; }
  ws["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: maxR, c: maxC } });
  return XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null });
}

/* ---------- extrato completo de qualquer banco ---------- */
const SALDO_RE = /^(SALDO|S A L D O)\b/;
const ehSaldo = (h) => SALDO_RE.test(norm(h));
const chaveLinha = (cont, d, h, v) => { const k = `${d}|${norm(h).slice(0, 80)}|${cent(v)}`; const n = (cont.get(k) || 0) + 1; cont.set(k, n); return `${k}|${n}`; };
function numExt(v) {   // "1.234,56 D", "-R$ 11.760,65", "R$ -", 1234.5
  if (typeof v === "number") return v;
  let s = String(v ?? "").trim(); if (!s) return null;
  const neg = /^-|-$|\bD$/i.test(s.replace(/\s/g, "")) || /^\(.*\)$/.test(s);
  s = s.replace(/[R$\s()CD+]/gi, "").replace(/-/g, "");
  if (!s) return 0;
  const n = parseFloat(s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s);
  return isNaN(n) ? null : neg ? -n : n;
}
// saldo do fim de cada dia: linha "SALDO … DIA" do banco; senão o saldo da última linha do dia; senão saldo anterior + movimentos
function saldosDoDia(linhas, saldoLinhas, saldoAnterior, desc) {
  const out = new Map();
  for (const s of saldoLinhas) if (s.dia) out.set(s.data, s.saldo);
  const ord = desc ? [...linhas].reverse() : linhas;
  for (const l of ord) if (l.saldo != null && !saldoLinhas.some((s) => s.dia && s.data === l.data)) out.set(l.data, l.saldo);
  if (!out.size && saldoAnterior != null) {
    let s = saldoAnterior; const porDia = new Map();
    for (const l of [...linhas].sort((a, b) => a.data.localeCompare(b.data))) porDia.set(l.data, (porDia.get(l.data) || 0) + l.valor);
    for (const [d, v] of [...porDia].sort()) { s += v; out.set(d, Math.round(s * 100) / 100); }
  }
  return [...out].map(([data, saldo]) => ({ data, saldo })).sort((a, b) => a.data.localeCompare(b.data));
}

// Excel, CSV ou texto colado do banco: acha a linha de títulos (data, histórico/descrição/lançamento, valor ou crédito/débito, saldo)
export function lerExtrato(rows) {
  const info = {}; let h = -1, C = null;
  const col = (cab, ...nomes) => { for (const n of nomes) { const i = cab.findIndex((c) => c === n); if (i >= 0) return i; } for (const n of nomes) { const i = cab.findIndex((c) => c.startsWith(n)); if (i >= 0) return i; } return -1; };
  for (let i = 0; i < Math.min(rows.length, 60); i++) {
    const r = rows[i] || [], k = norm(r[0]);
    const tx = norm(r.filter((x) => x != null).join(" "));
    const ag = tx.match(/AGENCIA\s*:?\s*(\d[\d-]*)/), ct = tx.match(/CONTA(?: CORRENTE)?\s*:?\s*(\d[\d.-]*)/);
    if (ag && !info.agencia) info.agencia = dig(ag[1]); if (ct && !info.conta) info.conta = dig(ct[1]);
    const cab = r.map(norm);
    const c = { data: col(cab, "DATA", "DATA LANCAMENTO", "DATA MOV", "DT"), hist: col(cab, "DESCRICAO", "HISTORICO", "LANCAMENTO", "LANCAMENTOS", "DETALHAMENTO", "MEMO"),
      cpf: col(cab, "CPF/CNPJ", "CPF", "CNPJ"), ag: col(cab, "AGENCIA"), ct: col(cab, "CONTA"),
      valor: col(cab, "VALOR", "VALOR (R$)", "VALOR R$"), cred: col(cab, "CREDITO", "CREDITO (R$)", "ENTRADA"), deb: col(cab, "DEBITO", "DEBITO (R$)", "SAIDA"),
      saldo: col(cab, "SALDO", "SALDO (R$)", "SALDO TOTAL"), doc: col(cab, "DOCUMENTO", "DOC", "DCTO", "N DOCUMENTO", "NUMERO DOCUMENTO"), razao: col(cab, "RAZAO SOCIAL", "NOME", "FAVORECIDO") };
    if (c.hist >= 0 && c.hist === c.razao) c.razao = -1;
    if (c.data >= 0 && c.hist >= 0 && (c.valor >= 0 || c.cred >= 0 || c.deb >= 0)) { h = i; C = c; break; }
  }
  if (h < 0) {   // colado sem títulos: data · histórico · valor · (saldo)
    const r0 = rows.find((r) => r && dataISO(r[0]));
    if (!r0) throw new Error("Não achei as colunas do extrato (Data, Histórico/Lançamento, Valor). Confira o arquivo ou cole com essas colunas.");
    h = rows.indexOf(r0) - 1; C = { data: 0, hist: 1, valor: 2, cred: -1, deb: -1, cpf: -1, ag: -1, ct: -1, saldo: rows.some((r) => r && r.length > 3 && String(r[3] ?? "").trim()) ? 3 : -1, doc: -1, razao: -1 };
  }
  const linhas = [], saldoLinhas = [], cont = new Map(); let ult = null, saldoAnterior = null;
  const cabTxt = (rows[h] || []).map(norm).join("|");
  for (const r of rows.slice(h + 1)) {
    if (!r || !r.some((x) => x != null && String(x).trim() !== "")) continue;
    if (r.map(norm).join("|") === cabTxt) continue;                                  // título repetido
    const d0 = String(r[C.data] ?? "").trim();
    if (d0 && !dataISO(r[C.data])) { if (/^TOTAL/.test(norm(d0))) break; continue; }  // "Total" do Bradesco: fim dos lançamentos (o resto são "últimos lançamentos" e saldos de aplicação)
    if (C.ag >= 0 && !info.agencia && r[C.ag]) info.agencia = dig(r[C.ag]);
    if (C.ct >= 0 && !info.conta && r[C.ct]) info.conta = dig(r[C.ct]);
    let data = dataISO(r[C.data]); if (!data) data = ult; if (!data) continue; ult = data;
    const razao = C.razao >= 0 && r[C.razao] && String(r[C.razao]).trim() !== "-" ? String(r[C.razao]).trim() : "", cpf = C.cpf >= 0 ? dig(r[C.cpf]) : "";
    let hist = String(r[C.hist] ?? "").trim(); if (razao && !norm(hist).includes(norm(razao))) hist += " · " + razao;
    const vl = C.valor >= 0 ? numExt(r[C.valor]) : (numExt(r[C.cred]) || 0) - Math.abs(numExt(r[C.deb]) || 0);
    const sd = C.saldo >= 0 ? numExt(r[C.saldo]) : null;
    if (ehSaldo(hist)) {
      const v = sd ?? vl; if (v == null) continue;
      if (/ANTERIOR/.test(norm(hist))) saldoAnterior = v; else saldoLinhas.push({ data, saldo: v, dia: true });
      continue;
    }
    if (vl == null || (vl === 0 && !hist)) continue;
    linhas.push({ data, historico: hist || "(sem histórico)", documento: C.doc >= 0 && r[C.doc] != null ? String(r[C.doc]).trim() || null : null, valor: Math.round(vl * 100) / 100, saldo: sd, chave: chaveLinha(cont, data, hist, vl), nome: razao || null, doc: cpf || null });
  }
  const ds = linhas.map((l) => l.data).concat(saldoLinhas.map((s) => s.data)).sort();
  const desc = linhas.length > 1 && linhas[0].data > linhas[linhas.length - 1].data;
  return { ...info, ini: ds[0], fim: ds[ds.length - 1], linhas, saldos: saldosDoDia(linhas, saldoLinhas, saldoAnterior, desc) };
}

// Nome e CPF/CNPJ dentro do histórico do banco. Itaú: "PIX RECEBIDO TATIANA01/12 TATIANA POMPEU DE ALMEIDA ME 04.245.691/0001-44"
// (nome cortado + data, depois o nome completo e o documento) ou "RECEBIMENTOS OPTICA IZAC LTDA 55.749.270/0001-91".
const DOC_FIM = /\s(\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}|\d{3}\.\d{3}\.\d{3}-\d{2})\s*$/;
const PREFIXOS = /^(PIX RECEBIDO|PIX ENVIADO|PIX DEVOLVIDO|RECEBIMENTOS?|PAGAMENTOS?|BOLETO PAGO|TAR\/CUSTAS COBRANCA|TED RECEBIDA|TED ENVIADA|DOC RECEBIDO|TRANSFERENCIA RECEBIDA|TRANSFERENCIA ENVIADA)\s+/i;
export function nomeDoHistorico(h) {
  const s = String(h || "").replace(/\s+/g, " ").trim(), m = s.match(DOC_FIM);
  if (!m) return { nome: null, doc: null };
  let r = s.slice(0, m.index).trim();
  const dt = r.match(/\d{2}\/\d{2}\s+/);   // nome cortado + data do Pix: o nome completo vem depois
  if (dt && dt.index < 40) r = r.slice(dt.index + dt[0].length);
  else if (PREFIXOS.test(r)) r = r.replace(PREFIXOS, "");
  else return { nome: null, doc: dig(m[1]) };
  r = r.replace(/\s\d{11}$/, "").trim();   // CPF do MEI colado no fim do nome
  return { nome: r || null, doc: dig(m[1]) };
}

// OFX (todos os bancos exportam): lançamentos, conta e saldos. O Itaú manda "SALDO ANTERIOR" e
// "SALDO TOTAL DISPONÍVEL DIA" como se fossem lançamentos: viram saldo, não entram nos lançamentos.
export function lerOFX(txt) {
  const tag = (b, t) => { const m = b.match(new RegExp(`<${t}>([^<\\r\\n]*)`, "i")); return m ? m[1].trim() : null; };
  const d8 = (s) => (s && /^\d{8}/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : null);
  const num = (s) => { const t = String(s ?? "").trim(); if (!t) return null; const n = parseFloat(t.includes(",") && !t.includes(".") ? t.replace(",", ".") : t.replace(/,/g, "")); return isNaN(n) ? null : n; };
  const info = { agencia: dig(tag(txt, "BRANCHID")), conta: dig(tag(txt, "ACCTID")) };
  // Itaú não manda BRANCHID: o ACCTID é agência (4) + conta
  if (!info.agencia && info.conta && info.conta.length >= 9 && dig(tag(txt, "BANKID")).replace(/^0+/, "") === "341") { info.agencia = info.conta.slice(0, 4); info.conta = info.conta.slice(4); }
  const linhas = [], saldoLinhas = [], cont = new Map(); let saldoAnterior = null;
  for (const b of txt.split(/<STMTTRN>/i).slice(1)) {
    const data = d8(tag(b, "DTPOSTED")), v = num(tag(b, "TRNAMT")); if (!data || v == null) continue;
    const hist = [tag(b, "MEMO"), tag(b, "NAME")].filter(Boolean).join(" ").replace(/\s+/g, " ").trim(), fit = tag(b, "FITID");
    if (ehSaldo(hist)) { if (/ANTERIOR/.test(norm(hist))) saldoAnterior = v; else saldoLinhas.push({ data, saldo: v, dia: true }); continue; }
    const { nome, doc } = nomeDoHistorico(hist);
    linhas.push({ data, historico: hist || "(sem histórico)", documento: fit || tag(b, "CHECKNUM") || tag(b, "REFNUM"), valor: Math.round(v * 100) / 100, saldo: null,
      chave: fit ? `OFX|${fit}|${data}|${cent(v)}` : chaveLinha(cont, data, hist, v), nome, doc });
  }
  let saldos = saldosDoDia(linhas, saldoLinhas, saldoLinhas.length ? null : saldoAnterior, false);
  // saldo final do arquivo (LEDGERBAL) só quando o banco não manda o saldo de cada dia
  const bal = txt.match(/<LEDGERBAL>([\s\S]*?)(<\/LEDGERBAL>|<AVAILBAL>|$)/i);
  if (bal && !saldoLinhas.length) { const d = d8(tag(bal[1], "DTASOF")), v = num(tag(bal[1], "BALAMT")); if (d && v != null) saldos = saldos.filter((s) => s.data !== d).concat({ data: d, saldo: v }).sort((a, b) => a.data.localeCompare(b.data)); }
  const ds = linhas.map((l) => l.data).concat(saldoLinhas.map((s) => s.data)).sort();
  return { ...info, ini: ds[0], fim: ds[ds.length - 1], linhas, saldos, saldoAnterior };
}

// texto colado (Ctrl+C do site do banco ou da planilha) → linhas e colunas
export const colado = (txt) => String(txt || "").split(/\r?\n/).map((l) => l.split("\t")).filter((r) => r.some((c) => c.trim()));

// extrato × Volpe pelo valor (crédito com C, débito com D): pares de mesmo valor e o que sobra de cada lado
export function casarValores(extrato, volpe) {
  const livres = new Map(), par = new Map();
  for (const v of volpe) { const k = (v.movto === "D" ? -1 : 1) * cent(v.valor); livres.set(k, (livres.get(k) || []).concat(v.id)); }
  for (const e of extrato) { const k = cent(e.valor), l = livres.get(k); if (l && l.length) { const v = l.shift(); par.set("e" + e.id, v); par.set("v" + v, e.id); } }
  return par;
}

// CSV do banco: acentos em UTF-8 ou Windows-1252 (BNB), separador ; ou , e aspas
export function textoArquivo(buf) {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(buf); } catch { return new TextDecoder("windows-1252").decode(buf); }
}
export function csvLinhas(txt) {
  const l1 = txt.split(/\r\n|\n|\r/)[0] || "", sep = (l1.match(/;/g) || []).length >= (l1.match(/,/g) || []).length ? ";" : ",";
  const rows = []; let r = [], c = "", q = false;
  for (let i = 0; i < txt.length; i++) {
    const ch = txt[i];
    if (q) { if (ch === '"') { if (txt[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch; continue; }
    if (ch === '"') q = true;
    else if (ch === sep) { r.push(c); c = ""; }
    else if (ch === "\r" || ch === "\n") { if (ch === "\r" && txt[i + 1] === "\n") i++; r.push(c); rows.push(r); r = []; c = ""; }
    else c += ch;
  }
  if (c || r.length) { r.push(c); rows.push(r); }
  return rows;
}
// Pix recebidos que vêm com nome/CPF no extrato completo (ex.: Itaú Belém) → linhas para os Recebimentos (Pix)
export function pixDoExtrato(linhas) {
  return linhas.filter((l) => { const h = norm(l.historico); return l.valor > 0 && l.nome && !/GOLDMIX/.test(norm(l.nome)) && !/REDE|REDECARD|CIELO/.test(h) && (/PIX/.test(h) && /RECEB/.test(h) || /^RECEBIMENTOS /.test(h)); })
    .map((l) => ({ data: l.data, tipo: "Extrato", e2e: "EXT|" + l.chave, valor: l.valor, recebido: l.valor, tarifa: 0, devolvido: 0, doc: l.doc, nome: l.nome }));
}

/* ---------- cartões: extrato da Rede (aba "pagamentos") ---------- */
const semZeros = (s) => { const t = String(s ?? "").trim(); return t && t !== "-" ? t.replace(/^0+(?=.)/, "") : null; };
const txt = (v) => { const t = String(v ?? "").trim(); return t && t !== "-" ? t : null; };
// rows = linhas da aba "pagamentos" (sheet_to_json header:1). Títulos na 1ª linha que tiver "data do recebimento".
export function lerRede(rows) {
  const h = rows.findIndex((r) => (r || []).some((c) => norm(c) === "DATA DO RECEBIMENTO"));
  if (h < 0) throw new Error('Não achei a aba "pagamentos" do extrato da Rede (coluna "data do recebimento").');
  const cab = rows[h].map(norm), c = (n) => cab.indexOf(n);
  const C = { data: c("DATA DO RECEBIMENTO"), venda: c("DATA ORIGINAL DA VENDA"), venc: c("DATA ORIGINAL DE VENCIMENTO"), bruto: c("VALOR BRUTO DA PARCELA ORIGINAL"),
    brutoAt: c("VALOR BRUTO DA PARCELA ATUALIZADA"), taxa: c("TAXA MDR"), mdr: c("VALOR MDR DESCONTADO"), liq: c("VALOR LIQUIDO DA PARCELA"), nsu: c("NSU/CV"), tid: c("TID"),
    aut: c("NUMERO DA AUTORIZACAO"), lote: c("RESUMO DE VENDAS/NUMERO DO LOTE"), estabNome: c("NOME DO ESTABELECIMENTO"), estab: c("ESTABELECIMENTO"),
    mod: c("MODALIDADE"), band: c("BANDEIRA"), nparc: c("NUMERO DE PARCELAS"), parc: c("PARCELA"), status: c("STATUS") };
  if (C.data < 0 || C.liq < 0 || C.aut < 0) throw new Error("Extrato da Rede sem as colunas esperadas (data do recebimento, valor líquido da parcela, número da autorização).");
  const n = (v) => { if (v == null || v === "" || v === "-") return null; return typeof v === "number" ? v : numExt(v); };
  const linhas = [];
  for (const r of rows.slice(h + 1)) {
    if (!r) continue;
    const data = dataISO(r[C.data]), liq = n(r[C.liq]); if (!data || liq == null) continue;
    const aut = semZeros(r[C.aut]), nsu = txt(r[C.nsu]), parcela = parseInt(r[C.parc]) || 1;
    const taxa = C.taxa >= 0 ? (typeof r[C.taxa] === "number" ? r[C.taxa] : (n(String(r[C.taxa] || "").replace("%", "")) ?? 0) / (/%/.test(String(r[C.taxa])) ? 100 : 1)) : null;
    linhas.push({ data, venda: dataISO(r[C.venda]), vencimento: dataISO(r[C.venc]), bruto: n(r[C.brutoAt]) ?? n(r[C.bruto]), taxa, mdr: n(r[C.mdr]), liquido: Math.round(liq * 100) / 100,
      nsu, tid: txt(r[C.tid]), autorizacao: aut, lote: txt(r[C.lote]), estab: txt(r[C.estab]), estab_nome: txt(r[C.estabNome]), modalidade: txt(r[C.mod]), bandeira: txt(r[C.band]),
      parcelas: parseInt(r[C.nparc]) || 1, parcela, status: txt(r[C.status]), chave: `${nsu || ""}|${aut || ""}|${parcela}|${data}|${cent(liq)}` });
  }
  const ds = linhas.map((l) => l.data).sort(), estabs = [...new Set(linhas.map((l) => l.estab).filter(Boolean))];
  return { linhas, ini: ds[0], fim: ds[ds.length - 1], estab: estabs[0] || null, estabs, estab_nome: linhas.find((l) => l.estab_nome)?.estab_nome || null };
}

// pagamentos da Rede × lançamentos de cartão do Volpe pela autorização: valor igual; senão o mais próximo entre as parcelas ainda livres
// (o Volpe lança cada parcela com a taxa estimada, então o líquido da Rede costuma diferir alguns centavos/reais)
export function casarCartoes(rede, volpe) {
  const porAut = new Map();
  for (const v of volpe) if (v.autorizacao) porAut.set(v.autorizacao, (porAut.get(v.autorizacao) || []).concat(v));
  const usados = new Set(rede.filter((r) => r.volpe_id).map((r) => +r.volpe_id)), sug = new Map();
  const ordem = [...rede].filter((r) => !r.volpe_id).sort((a, b) => (a.parcela || 1) - (b.parcela || 1));
  for (const pass of ["exato", "perto"]) for (const r of ordem) {
    if (sug.has(r.id) || !r.autorizacao) continue;
    const cs = (porAut.get(r.autorizacao) || []).filter((v) => !usados.has(+v.id) && v.movto === "C");
    if (!cs.length) continue;
    let v = cs.find((v) => cent(v.valor) === cent(r.liquido));
    if (!v && pass === "perto") v = cs.filter((v) => !v.dconc).concat(cs.filter((v) => v.dconc)).sort((a, b) => Math.abs(a.valor - r.liquido) - Math.abs(b.valor - r.liquido))[0];
    if (v) { sug.set(r.id, { volpe: v, exato: cent(v.valor) === cent(r.liquido) }); usados.add(+v.id); }
  }
  // autorização que não está no PDV (ex.: "NJBXFR"): lançamento de cartão pendente da mesma venda (data) com valor parecido (até 5%)
  for (const r of ordem) {
    if (sug.has(r.id) || !r.venda) continue;
    const cs = volpe.filter((v) => !usados.has(+v.id) && !v.dconc && v.movto === "C" && v.pdv_id && v.pdv_data === r.venda && Math.abs(v.valor - r.liquido) <= r.liquido * 0.05)
      .sort((a, b) => Math.abs(a.valor - r.liquido) - Math.abs(b.valor - r.liquido));
    if (cs[0]) { sug.set(r.id, { volpe: cs[0], exato: false, porData: true }); usados.add(+cs[0].id); }
  }
  return sug;
}
