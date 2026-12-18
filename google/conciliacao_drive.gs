/**
 * Goldmix Financeiro · Conciliação bancária → backup no Google Drive (SQL 56)
 *
 * Roda na conta do financeiro (script.google.com), a cada 30 minutos:
 *   1. Mapeamento de pagadores: 1× por dia regrava a planilha "MAPEAMENTO DE PAGADORES (SISTEMA)",
 *      criada ao lado da planilha antiga de mapeamento (a antiga não é mexida – pode ser excluída depois).
 *   2. Extratos importados no sistema: cada importação nova é copiada para a planilha do banco no Drive
 *      "<ANO>/<UNIDADE>/ITAU - <UNIDADE>", aba "PIX RECEBIDOS" (criada se faltar). A aba CONTA não é mexida.
 *      Linha já copiada (mesmo Identificador do Pagamento) não é repetida.
 *
 * Instalação (uma vez) – pode ficar no MESMO projeto "Boletos no Drive" (usa a mesma SUPABASE_SECRET_KEY):
 *   1. No projeto, "+" ao lado de Arquivos → Script → nome "conciliacao_drive" → colar este arquivo inteiro → Salvar.
 *   2. Configurações (engrenagem) → Propriedades do script → acrescentar (os IDs ficam fora do código, que é público):
 *        CONC_MAPA_ANTIGO = ID da planilha antiga "MAPEAMENTO DE PAGADORES" (a nova é criada na mesma pasta)
 *        CONC_PASTA_2026  = ID da pasta "2026" dos extratos   ·   CONC_PASTA_2027 = ID da pasta "2027" (uma por ano)
 *        (o ID é o trecho do link depois de /folders/ ou de /d/)
 *        Projeto novo: também SUPABASE_SECRET_KEY = chave secreta do Supabase.
 *   3. Escolher a função "concInstalar" e clicar em Executar (autorizar o acesso ao Drive e às Planilhas).
 */

const CONC_SUPABASE_URL = 'https://cvvyncwkldfymbvqkrla.supabase.co';
const CONC_MAPA_NOME = 'MAPEAMENTO DE PAGADORES (SISTEMA)';
// IDs nas Propriedades do script: CONC_MAPA_ANTIGO (planilha antiga de mapeamento) e CONC_PASTA_<ANO> (pastas dos extratos)
function concProp_(k) { return (PropertiesService.getScriptProperties().getProperty(k) || '').trim(); }
const CONC_UNIDADES = { FOR: 'FORTALEZA', BEL: 'BELEM', NAT: 'NATAL', LAB: 'NEXT LAB' };
const CONC_ABA = 'PIX RECEBIDOS';
const CONC_CAB = ['UNIDADE', 'CONTA', 'DATA', 'HORA', 'TIPO', 'PAGADOR', 'CPF/CNPJ', 'VALOR RECEBIDO', 'TARIFA', 'DEVOLVIDO', 'VALOR', 'IDENTIFICADOR', 'IMPORTADO EM'];

function concInstalar() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'concRodar').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('concRodar').timeBased().everyMinutes(30).create();
  PropertiesService.getScriptProperties().deleteProperty('CONC_MAPA_DIA');   // faz o backup do mapeamento já agora
  concRodar();
  Logger.log('Pronto: vai rodar sozinho a cada 30 minutos.');
}

function concRodar() {
  const trava = LockService.getScriptLock();
  if (!trava.tryLock(1000)) return;
  try {
    concExtratos_();
    const p = PropertiesService.getScriptProperties(), hoje = Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'yyyy-MM-dd');
    if (p.getProperty('CONC_MAPA_DIA') !== hoje && concMapa_()) p.setProperty('CONC_MAPA_DIA', hoje);
  } finally { trava.releaseLock(); }
}

/* ---------- 1. mapeamento ---------- */
function concMapa_() {
  const linhas = [];
  for (let i = 0; ; i += 1000) {
    const parte = concGet_('conc_pagadores?select=nome,doc,cliente_nome,cliente,empresa,data,origem&order=nome_norm,cliente&offset=' + i + '&limit=1000');
    parte.forEach(r => linhas.push([r.nome, r.doc || '', r.cliente_nome || '', r.cliente, r.empresa ? CONC_UNIDADES[r.empresa] : '—',
      r.data ? r.data.split('-').reverse().join('/') : '', { carga: 'Planilha', manual: 'Manual', sugestao: 'Aprendido' }[r.origem] || r.origem]));
    if (parte.length < 1000) break;
  }
  if (!linhas.length) { Logger.log('Mapeamento vazio no sistema: nada regravado.'); return false; }
  const p = PropertiesService.getScriptProperties();
  let ss = null;
  try { if (p.getProperty('CONC_MAPA_ID')) ss = SpreadsheetApp.openById(p.getProperty('CONC_MAPA_ID')); } catch (e) { ss = null; }
  if (!ss) {
    ss = SpreadsheetApp.create(CONC_MAPA_NOME);
    try { const pasta = DriveApp.getFileById(concProp_('CONC_MAPA_ANTIGO')).getParents().next(); DriveApp.getFileById(ss.getId()).moveTo(pasta); } catch (e) { Logger.log('Planilha criada na raiz do Drive: ' + e); }
    p.setProperty('CONC_MAPA_ID', ss.getId());
  }
  const sh = ss.getSheets()[0];
  sh.setName('Mapeamentos');
  sh.clearContents();
  const cab = ['Nome do Pagador', 'CPF/CNPJ', 'Ótica Referência', 'Cód. Cliente', 'Unidades', 'Data Mapeamento', 'Origem'];
  sh.getRange(1, 1, 1, cab.length).setValues([cab]).setFontWeight('bold');
  sh.getRange(2, 2, linhas.length, 1).setNumberFormat('@');   // CPF/CNPJ como texto (sem perder zeros)
  sh.getRange(2, 1, linhas.length, cab.length).setValues(linhas);
  sh.setFrozenRows(1);
  sh.getRange(1, cab.length + 2).setValue('Atualizado em ' + Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'dd/MM/yyyy HH:mm'));
  Logger.log(linhas.length + ' mapeamento(s) gravados em ' + ss.getUrl());
  return true;
}

/* ---------- 2. extratos importados ---------- */
function concExtratos_() {
  const fila = concRpc_('conc_drive_fila', { p_limite: 20 });
  const cache = {};
  fila.forEach(imp => {
    try {
      const n = concCopiar_(imp, cache);
      concRpc_('conc_drive_ok', { p_id: imp.id, p_msg: n + ' linha(s) copiadas para ' + CONC_ABA });
      Logger.log('Importação ' + imp.id + ': ' + n + ' linha(s) copiadas.');
    } catch (e) { Logger.log('Importação ' + imp.id + ': ' + e); }
  });
}

function concNorm_(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim(); }

function concPlanilha_(imp, cache) {
  const und = CONC_UNIDADES[imp.empresa] || imp.empresa, chave = imp.ano + '|' + und;
  if (cache[chave]) return cache[chave];
  // pasta do ano (as conhecidas ou uma pasta com o nome do ano ao lado delas)
  let ano = null;
  if (concProp_('CONC_PASTA_' + imp.ano)) ano = DriveApp.getFolderById(concProp_('CONC_PASTA_' + imp.ano));
  else {
    const ref = Object.keys(PropertiesService.getScriptProperties().getProperties()).find(k => /^CONC_PASTA_\d{4}$/.test(k));
    if (!ref) throw new Error('Falta a propriedade CONC_PASTA_' + imp.ano + ' (ID da pasta do ano).');
    const mae = DriveApp.getFolderById(concProp_(ref)).getParents().next(), it = mae.getFoldersByName(imp.ano);
    ano = it.hasNext() ? it.next() : mae.createFolder(imp.ano);
  }
  // pasta da unidade (o nome pode ter espaço sobrando ou acento)
  let pasta = null; const fs = ano.getFolders();
  while (fs.hasNext()) { const f = fs.next(); if (concNorm_(f.getName()) === und) { pasta = f; break; } }
  if (!pasta) pasta = ano.createFolder(und);
  // planilha do Itaú da unidade (não a de garantia)
  let arq = null; const as = pasta.getFilesByType(MimeType.GOOGLE_SHEETS);
  while (as.hasNext()) { const a = as.next(), n = concNorm_(a.getName()); if (n.indexOf('ITAU') === 0 && n.indexOf('GARANTIA') < 0) { arq = a; break; } }
  let ss;
  if (arq) ss = SpreadsheetApp.openById(arq.getId());
  else { ss = SpreadsheetApp.create('ITAU - ' + und); DriveApp.getFileById(ss.getId()).moveTo(pasta); }
  let sh = ss.getSheetByName(CONC_ABA);
  if (!sh) {
    sh = ss.insertSheet(CONC_ABA);
    sh.getRange(1, 1, 1, CONC_CAB.length).setValues([CONC_CAB]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange('G:G').setNumberFormat('@'); sh.getRange('L:L').setNumberFormat('@');
  }
  const ult = sh.getLastRow(), ja = new Set(ult > 1 ? sh.getRange(2, 12, ult - 1, 1).getValues().map(r => String(r[0])) : []);
  return (cache[chave] = { sh, ja, und });
}

function concCopiar_(imp, cache) {
  const linhas = imp.linhas || [];
  if (!linhas.length) return 0;
  const p = concPlanilha_(imp, cache), agora = Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'dd/MM/yyyy HH:mm');
  const novas = linhas.filter(l => !p.ja.has(String(l.e2e))).map(l => [
    p.und, imp.conta, l.data.split('-').reverse().join('/'), l.hora || '', l.tipo || '', l.nome || '', l.doc || '',
    Number(l.recebido || 0), Number(l.tarifa || 0), Number(l.devolvido || 0), Number(l.valor || 0), String(l.e2e), agora]);
  if (!novas.length) return 0;
  p.sh.getRange(p.sh.getLastRow() + 1, 1, novas.length, CONC_CAB.length).setValues(novas);
  novas.forEach(r => p.ja.add(r[11]));
  return novas.length;
}

/* ---------- Supabase ---------- */
function concCfg_() {
  const p = PropertiesService.getScriptProperties();
  const key = (p.getProperty('SUPABASE_SECRET_KEY') || '').trim();
  if (!key) throw new Error('Falta SUPABASE_SECRET_KEY nas propriedades do script.');
  const h = { apikey: key }; if (key.indexOf('eyJ') === 0) h.Authorization = 'Bearer ' + key;
  return { url: ((p.getProperty('SUPABASE_URL') || CONC_SUPABASE_URL) + '').trim().replace(/\/+$/, ''), h };
}
function concRpc_(nome, corpo) {
  const c = concCfg_(), r = UrlFetchApp.fetch(c.url + '/rest/v1/rpc/' + nome, { method: 'post', contentType: 'application/json', headers: c.h, payload: JSON.stringify(corpo), muteHttpExceptions: true });
  if (r.getResponseCode() >= 300) throw new Error(nome + ': ' + r.getResponseCode() + ' ' + r.getContentText().slice(0, 300));
  const t = r.getContentText(); return t ? JSON.parse(t) : null;
}
function concGet_(caminho) {
  const c = concCfg_(), r = UrlFetchApp.fetch(c.url + '/rest/v1/' + caminho, { headers: c.h, muteHttpExceptions: true });
  if (r.getResponseCode() >= 300) throw new Error(caminho + ': ' + r.getResponseCode() + ' ' + r.getContentText().slice(0, 300));
  return JSON.parse(r.getContentText() || '[]');
}
