-- SQL 61 · Conciliação de cartões (Rede): pagamentos da Rede × lançamentos de cartão do Volpe, pelo número da autorização.
-- O lançamento de cartão do Volpe (FI_MOVFIN, TG_ORIGEM = 'PV') aponta para o PDV (pv_financeiro.pk_id = FK_ORIGEM),
-- onde fica a autorização da maquininha (ds_autorizacao, sem zeros à esquerda). A Rede paga cada parcela com essa autorização.
-- Pode rodar de novo sem problema. Rodar ANTES de atualizar o servidor.

-- dados do PDV em cada lançamento do Volpe (vêm da sincronização)
alter table public.conc_volpe add column if not exists nropag text;          -- DS_NROPAG ("Nr. Pagto" na tela do Volpe)
alter table public.conc_volpe add column if not exists autorizacao text;     -- pv_financeiro.ds_autorizacao (sem zeros à esquerda)
alter table public.conc_volpe add column if not exists pdv_id bigint;        -- pv_financeiro.pk_id
alter table public.conc_volpe add column if not exists pdv_valor numeric(14,2);
alter table public.conc_volpe add column if not exists pdv_parcelas int;
alter table public.conc_volpe add column if not exists pdv_data date;        -- data da venda no PDV
create index if not exists conc_volpe_aut on public.conc_volpe(autorizacao) where autorizacao is not null;

-- importações também de cartão (extrato de pagamentos da Rede)
alter table public.conc_importacoes drop constraint if exists conc_importacoes_tipo_check;
alter table public.conc_importacoes add constraint conc_importacoes_tipo_check check (tipo in ('pix','extrato','cartao'));

-- estabelecimento da Rede → conta do Volpe onde o dinheiro cai (a conta intermediária da Rede não entra)
create table if not exists public.conc_rede_estab(
  estab text primary key, conta text not null references public.conc_contas(codigo), nome text,
  por uuid default auth.uid(), em timestamptz not null default now());

-- cada parcela paga pela Rede (aba "pagamentos" do extrato da Rede)
create table if not exists public.conc_cartao(
  id bigint generated always as identity primary key,
  conta text not null references public.conc_contas(codigo),
  data date not null,                      -- data do recebimento
  venda date, vencimento date,
  bruto numeric(14,2), taxa numeric(8,4), mdr numeric(14,2), liquido numeric(14,2) not null,
  nsu text, tid text, autorizacao text,    -- autorização sem zeros à esquerda
  lote text, estab text, estab_nome text, modalidade text, bandeira text,
  parcelas int, parcela int, status text,
  chave text not null,                     -- nsu|autorização|parcela|data (importar de novo não duplica)
  volpe_id bigint,                         -- lançamento do Volpe ligado (FI_MOVFIN.PK_ID)
  ligado_por uuid, ligado_em timestamptz, obs text,
  importacao_id bigint references public.conc_importacoes(id) on delete set null,
  criado_em timestamptz not null default now(),
  unique (conta, chave));
create index if not exists conc_cartao_dia on public.conc_cartao(conta, data);
create index if not exists conc_cartao_aut on public.conc_cartao(autorizacao);
create unique index if not exists conc_cartao_volpe on public.conc_cartao(volpe_id) where volpe_id is not null;

alter table public.conc_rede_estab enable row level security;
alter table public.conc_cartao enable row level security;
drop policy if exists ler on public.conc_rede_estab; drop policy if exists ler on public.conc_cartao;
create policy ler on public.conc_rede_estab for select to authenticated using (conc_ve(conta));
create policy ler on public.conc_cartao for select to authenticated using (conc_ve(conta));
grant select on public.conc_rede_estab, public.conc_cartao to authenticated;
grant all on public.conc_rede_estab, public.conc_cartao to service_role;

create or replace function public.conc_importar_rede(p_conta text, p_arquivo text, p_estab text, p_estab_nome text, p_lembrar boolean, p_linhas jsonb) returns jsonb
language plpgsql security definer set search_path=public as $$
declare imp bigint; n int; tot int := jsonb_array_length(p_linhas); i date; f date;
begin
  if not conc_edita(p_conta) then raise exception 'Sem permissão para importar nesta conta.'; end if;
  select min((x->>'data')::date), max((x->>'data')::date) into i, f from jsonb_array_elements(p_linhas) x;
  insert into conc_importacoes(conta, tipo, arquivo, ini, fim, linhas, drive_em, drive_msg)
  values (p_conta, 'cartao', p_arquivo, i, f, tot, now(), 'cartões: sem backup no Drive') returning id into imp;
  insert into conc_cartao(conta, data, venda, vencimento, bruto, taxa, mdr, liquido, nsu, tid, autorizacao, lote, estab, estab_nome, modalidade, bandeira, parcelas, parcela, status, chave, importacao_id)
  select p_conta, (x->>'data')::date, nullif(x->>'venda','')::date, nullif(x->>'vencimento','')::date,
         nullif(x->>'bruto','')::numeric, nullif(x->>'taxa','')::numeric, nullif(x->>'mdr','')::numeric, (x->>'liquido')::numeric,
         nullif(x->>'nsu',''), nullif(x->>'tid',''), nullif(x->>'autorizacao',''), nullif(x->>'lote',''), nullif(x->>'estab',''), nullif(x->>'estab_nome',''),
         nullif(x->>'modalidade',''), nullif(x->>'bandeira',''), nullif(x->>'parcelas','')::int, nullif(x->>'parcela','')::int, nullif(x->>'status',''), x->>'chave', imp
  from jsonb_array_elements(p_linhas) x where coalesce(x->>'chave','') <> '' and x->>'liquido' is not null
  on conflict (conta, chave) do nothing;
  get diagnostics n = row_count;
  update conc_importacoes set novas = n where id = imp;
  if p_lembrar and coalesce(p_estab,'') <> '' then
    insert into conc_rede_estab(estab, conta, nome) values (p_estab, p_conta, p_estab_nome)
    on conflict (estab) do update set conta = excluded.conta, nome = excluded.nome, por = auth.uid(), em = now();
  end if;
  return jsonb_build_object('importacao', imp, 'linhas', tot, 'novas', n);
end $$;
revoke execute on function public.conc_importar_rede(text,text,text,text,boolean,jsonb) from anon, public;
grant execute on function public.conc_importar_rede(text,text,text,text,boolean,jsonb) to authenticated;

-- ligar / desligar parcelas da Rede a lançamentos do Volpe (p_pares = [{"id":…, "volpe_id":…}], volpe_id null = desligar)
create or replace function public.conc_cartao_ligar(p_pares jsonb, p_obs text default null) returns int
language plpgsql security definer set search_path=public as $$
declare x jsonb; c text; n int := 0; v bigint;
begin
  for x in select * from jsonb_array_elements(p_pares) loop
    select conta into c from conc_cartao where id = (x->>'id')::bigint;
    if c is null then raise exception 'Pagamento da Rede não encontrado.'; end if;
    if not conc_edita(c) then raise exception 'Sem permissão nesta conta.'; end if;
    v := nullif(x->>'volpe_id','')::bigint;
    if v is not null and exists(select 1 from conc_cartao where volpe_id = v and id <> (x->>'id')::bigint) then
      raise exception 'O lançamento % do Volpe já está ligado a outro pagamento da Rede.', v; end if;
    update conc_cartao set volpe_id = v, ligado_por = case when v is null then null else auth.uid() end,
           ligado_em = case when v is null then null else now() end, obs = coalesce(p_obs, obs)
     where id = (x->>'id')::bigint;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function public.conc_cartao_ligar(jsonb,text) from anon, public;
grant execute on function public.conc_cartao_ligar(jsonb,text) to authenticated;

notify pgrst, 'reload schema';
