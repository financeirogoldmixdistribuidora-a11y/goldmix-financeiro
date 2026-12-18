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
  // 1. pagador conhecido + mesmo valor
  for (const b of banco) {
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
