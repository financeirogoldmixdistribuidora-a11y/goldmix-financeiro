/**
 * Goldmix Financeiro · Boletos no Google Drive (fase 2)
 *
 * Roda na conta do financeiro (script.google.com), a cada 15 minutos:
 *   - boleto ainda sem título    → "00 BOLETOS A IDENTIFICAR" (dentro da pasta mãe)
 *   - boleto ligado a um título  → "<unidade>/<ano do vencimento>", nome "AAAA-MM-DD - Fornecedor - Valor.pdf"
 *   - boleto descartado          → "00 BOLETOS A IDENTIFICAR/Descartados" (nada é apagado)
 *
 * Instalação (uma vez):
 *   1. Projeto → Configurações (engrenagem) → Propriedades do script:
 *        SUPABASE_SECRET_KEY  = chave secreta do Supabase (nunca enviar em chat)
 *   2. Escolher a função "instalar" e clicar em Executar (autorizar o acesso ao Drive).
 */

const SUPABASE_URL = 'https://cvvyncwkldfymbvqkrla.supabase.co';
const PASTA_MAE = '1LnSgVE2uDVuWZkmA61BuF3RtulyoKoht';
const IDENTIFICAR = '00 BOLETOS A IDENTIFICAR';
const DESCARTADOS = 'Descartados';
// pasta de cada unidade dentro da pasta mãe: começa com o número e/ou contém a cidade
const UNIDADES = {
  FOR: { inicio: '01 ', cidade: 'FORTALEZA' },
  BEL: { inicio: '03 ', cidade: 'BELÉM' },
  NAT: { inicio: '05 ', cidade: 'NATAL' },
  LAB: { inicio: '01 ', cidade: 'FORTALEZA' },   // laboratório (filial) fica junto com Fortaleza (matriz)
};

function instalar() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'rodar').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('rodar').timeBased().everyMinutes(15).create();
  rodar();
  Logger.log('Pronto: vai rodar sozinho a cada 15 minutos.');
}

function rodar() {
  const trava = LockService.getScriptLock();
  if (!trava.tryLock(1000)) return;
  try {
    const fila = rpc_('boletos_drive_fila', { p_limite: 40 });
    const cache = {};
    let n = 0;
    for (const b of fila) {
      try { processar_(b, cache); n++; }
      catch (e) { Logger.log('Boleto ' + b.id + ': ' + e); }
    }
    Logger.log(n + ' de ' + fila.length + ' boleto(s) organizados no Drive.');
  } finally { trava.releaseLock(); }
}

function processar_(b, cache) {
  let destino = b.destino;
  let pasta = pastaDestino_(destino, b.ano, cache);
  if (!pasta) { destino = 'IDENT'; pasta = pastaDestino_('IDENT', b.ano, cache); }   // unidade sem pasta no Drive
  const nome = b.nome;

  let arq = null;
  if (b.drive_id) { try { arq = DriveApp.getFileById(b.drive_id); if (arq.isTrashed()) arq = null; } catch (e) { arq = null; } }
  if (!arq) {
    if (destino === 'DESC') { ok_(b.id, null, null, 'DESC', nome); return; }   // descartado e o arquivo já não existe
    const r = UrlFetchApp.fetch(cfg_().url + '/storage/v1/object/boletos/' + b.arquivo, { headers: cab_(), muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) throw new Error('não baixou o PDF (' + r.getResponseCode() + ')');
    arq = pasta.createFile(r.getBlob().setName(nome).setContentType('application/pdf'));
  } else {
    arq.moveTo(pasta);
    if (destino !== 'DESC') arq.setName(nome);
  }
  ok_(b.id, arq.getId(), arq.getUrl(), destino, destino === 'DESC' ? b.nome : nome);
}

function pastaDestino_(destino, ano, cache) {
  const chave = destino + '|' + ano;
  if (cache[chave]) return cache[chave];
  const mae = DriveApp.getFolderById(PASTA_MAE);
  let p = null;
  if (destino === 'IDENT' || destino === 'DESC') {
    p = filha_(mae, n => n.trim().toUpperCase() === IDENTIFICAR) || mae.createFolder(IDENTIFICAR);
    if (destino === 'DESC') p = filha_(p, n => n.trim() === DESCARTADOS) || p.createFolder(DESCARTADOS);
  } else {
    const u = UNIDADES[destino];
    if (!u) return null;
    const unid = filha_(mae, n => (u.inicio && n.startsWith(u.inicio)) || sem_(n).includes(sem_(u.cidade)));
    if (!unid) return null;
    p = filha_(unid, n => new RegExp('(^|\\D)' + ano + '(\\D|$)').test(n)) || unid.createFolder(ano + ' ' + u.cidade);
  }
  return (cache[chave] = p);
}

function filha_(pasta, teste) {
  const it = pasta.getFolders();
  while (it.hasNext()) { const f = it.next(); if (teste(f.getName())) return f; }
  return null;
}
const sem_ = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();

function ok_(id, driveId, url, destino, nome) {
  rpc_('boleto_drive_ok', { p_id: id, p_drive_id: driveId, p_url: url, p_destino: destino, p_nome: nome });
}

function cfg_() {
  const p = PropertiesService.getScriptProperties();
  const url = ((p.getProperty('SUPABASE_URL') || SUPABASE_URL) + '').trim().replace(/\/+$/, '');
  const key = (p.getProperty('SUPABASE_SECRET_KEY') || '').trim();
  if (!key) throw new Error('Falta SUPABASE_SECRET_KEY nas propriedades do script.');
  return { url, key };
}
function cab_() {
  const k = cfg_().key, h = { apikey: k };
  if (k.startsWith('eyJ')) h.Authorization = 'Bearer ' + k;   // chave antiga (service_role); a nova (sb_secret_) vai só no apikey
  return h;
}
function rpc_(nome, corpo) {
  const r = UrlFetchApp.fetch(cfg_().url + '/rest/v1/rpc/' + nome, {
    method: 'post', contentType: 'application/json', headers: cab_(), payload: JSON.stringify(corpo), muteHttpExceptions: true });
  if (r.getResponseCode() >= 300) throw new Error(nome + ': ' + r.getResponseCode() + ' ' + r.getContentText().slice(0, 300));
  const t = r.getContentText();
  return t ? JSON.parse(t) : null;
}
