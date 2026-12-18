-- 57 · OS de cartão conciliada com VÁRIOS lançamentos do Volpe
--   O valor da OS pode ser a soma de vários comprovantes do cartão; o Lucas lança cada um separado no Volpe (e no extrato do
--   cartão também vêm separados). Agora a OS guarda todos os nºs do Volpe que somam o valor dela.
--   • os_volpe (os_id, volpe_id): um lançamento do Volpe só pode estar em uma OS. os.volpe_id continua = o 1º (compatível).
--   • os_conciliar_varios(p_id, p_ids): concilia de uma vez (usa as mesmas regras do os_acao 'conciliar').
--   • os_sugerir_conciliacao: agora traz também lançamentos MENORES que a OS (partes), para marcar vários.
--   • Desfazer conciliação (ou editar a OS) limpa todos os nºs.
-- Rodar inteiro no SQL Editor do Supabase. Pode rodar de novo.

create table if not exists public.os_volpe(
  os_id bigint not null references public.os(id) on delete cascade,
  volpe_id int not null unique,
  por uuid references auth.users(id), em timestamptz not null default now(),
  primary key (os_id, volpe_id));
alter table public.os_volpe enable row level security;
drop policy if exists ler on public.os_volpe;
create policy ler on public.os_volpe for select to authenticated using (os_pode_ver(os_id));
grant select on public.os_volpe to authenticated;
grant all on public.os_volpe to service_role;

-- os.volpe_id (o 1º nº) mantém os_volpe em dia: zerou → limpa todos; preencheu → garante a linha
create or replace function public.os_volpe_sinc() returns trigger language plpgsql security definer set search_path=public as $$
begin
  if new.volpe_id is not distinct from old.volpe_id then return null; end if;
  if new.volpe_id is null then delete from os_volpe where os_id = new.id;
  else
    insert into os_volpe(os_id, volpe_id, por) values (new.id, new.volpe_id, auth.uid()) on conflict do nothing;
  end if;
  return null;
end $$;
drop trigger if exists os_volpe_sinc on public.os;
create trigger os_volpe_sinc after update on public.os for each row execute function public.os_volpe_sinc();

-- conciliações antigas (um nº só)
insert into public.os_volpe(os_id, volpe_id, por, em)
select id, volpe_id, volpe_por, coalesce(volpe_em, now()) from public.os where volpe_id is not null
on conflict do nothing;

create or replace function public.os_conciliar_varios(p_id bigint, p_ids int[]) returns void
language plpgsql security definer set search_path=public as $$
declare ids int[]; o os; i int;
begin
  select array_agg(distinct x order by x) into ids from unnest(p_ids) x where x is not null;
  if ids is null or array_length(ids,1) = 0 then raise exception 'Escolha pelo menos um lançamento do Volpe.'; end if;
  select * into o from os where id = p_id;
  if not found then raise exception 'OS não encontrada.'; end if;
  if o.volpe_id is not null then raise exception 'Esta OS já está conciliada. Desfaça a conciliação para trocar os lançamentos.'; end if;
  select x into i from unnest(ids) x
   where exists(select 1 from os_volpe v where v.volpe_id = x and v.os_id <> p_id) or exists(select 1 from os where volpe_id = x and id <> p_id) limit 1;
  if i is not null then raise exception 'O lançamento % do Volpe já foi conciliado com outra OS.', i; end if;
  -- o 1º passa pelo os_acao (permissão, uso registrado, histórico, finaliza a OS)
  perform os_acao(p_id, 'conciliar', ids[1]::text);
  insert into os_volpe(os_id, volpe_id, por) select p_id, x, auth.uid() from unnest(ids) x on conflict do nothing;
  if array_length(ids,1) > 1 then
    update os_eventos set texto = 'Lançamentos Volpe nº ' || array_to_string(ids, ', ')
     where id = (select max(id) from os_eventos where os_id = p_id and acao = 'conciliar');
  end if;
end $$;
revoke execute on function public.os_conciliar_varios(bigint, int[]) from anon, public;
grant execute on function public.os_conciliar_varios(bigint, int[]) to authenticated;

-- sugestões: lançamentos do mesmo cartão até o valor da OS (inteiros ou partes), emissão até 7 dias do uso
create or replace function public.os_sugerir_conciliacao(p_id bigint) returns table(volpe_id int, empresa text, emissao date, vencimento date,
  fornecedor text, referencia text, valor numeric, diferenca numeric, ja_usado boolean)
language plpgsql stable security definer set search_path=public as $$
declare o os; base numeric; dia date;
begin
  select * into o from os where id = p_id;
  if not found or o.tipo <> 'cartao' or not (eh_admin() or os_pode_executar(o.tipo, o.empresa)) then return; end if;
  base := coalesce(o.valor_real, o.valor); dia := coalesce(o.uso_em, o.entregue_em, o.criado_em)::date;
  return query
  with t as (
    select tp.volpe_id, tp.empresa, max(tp.emissao) emissao, min(tp.vencimento) vencimento, max(tp.fornecedor) fornecedor, max(tp.referencia) referencia, sum(tp.valor) valor
      from titulos_pagar tp where tp.tipo_doc = o.cartao group by tp.volpe_id, tp.empresa
    union all
    select pg.volpe_id, pg.empresa, max(pg.emissao), min(pg.vencimento), max(pg.fornecedor), max(pg.referencia), sum(pg.valor)
      from titulos_pagos pg where pg.tipo_doc = o.cartao and pg.vencimento >= dia - 10 group by pg.volpe_id, pg.empresa)
  select t.volpe_id, t.empresa, t.emissao, t.vencimento, t.fornecedor, t.referencia, t.valor, round(t.valor - base, 2),
         exists(select 1 from os_volpe x where x.volpe_id = t.volpe_id and x.os_id <> p_id) or exists(select 1 from os x where x.volpe_id = t.volpe_id and x.id <> p_id)
    from t
   where t.valor <= base + greatest(1, base * 0.02)
     and (t.emissao is null or t.emissao between dia - 7 and dia + 7)
   order by abs(t.valor - base) <= greatest(1, base * 0.02) desc, abs(coalesce(t.emissao, dia) - dia), t.valor desc
   limit 40;
end $$;
revoke execute on function public.os_sugerir_conciliacao(bigint) from anon, public;
grant execute on function public.os_sugerir_conciliacao(bigint) to authenticated;
