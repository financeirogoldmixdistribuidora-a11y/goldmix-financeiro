-- 39 · Comentários em células da DRE (linha + mês), além dos comentários sobre títulos do Volpe.
-- chave = 'dre:<AAAA-MM ou ano-AAAA>:<linha>' (ex.: 'dre:2026-06:I208005' = Serviços tomados em jun/2026)
alter table public.comentarios add column if not exists chave text;
create index if not exists comentarios_chave_idx on public.comentarios (chave) where chave is not null;
