-- SQL 63 · Conciliação: Pix copia e cola casado pelo identificador do QR Code (txid).
-- O lançamento do Volpe "Pagamento PIX - Referente ao registro N" aponta para o pedido N; o pedido tem o txid em LO_HISTORICOPIXCC.CD_TXID,
-- o mesmo que vem no Excel do Itaú (Identificador do QR Code). A sincronização grava esse txid em conc_volpe.txid.
-- Pode rodar de novo. Rodar ANTES de atualizar o servidor.
alter table public.conc_volpe add column if not exists txid text;
create index if not exists conc_volpe_txid on public.conc_volpe(txid) where txid is not null;
create index if not exists conc_banco_txid on public.conc_banco(txid) where txid is not null;
notify pgrst, 'reload schema';
