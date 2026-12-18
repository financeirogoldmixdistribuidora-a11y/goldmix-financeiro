-- SQL 64 · Conciliação: observação do dia (motivo da diferença), no "i" do cartão Diferença das abas Recebimentos e Extratos.
-- Uma observação por conta e dia. Pode rodar de novo.
create table if not exists public.conc_notas(
  conta text not null references public.conc_contas(codigo), data date not null,
  texto text not null, por uuid default auth.uid(), em timestamptz not null default now(),
  primary key (conta, data));
alter table public.conc_notas enable row level security;
drop policy if exists ler on public.conc_notas;
create policy ler on public.conc_notas for select to authenticated using (conc_ve(conta));
grant select on public.conc_notas to authenticated;
grant all on public.conc_notas to service_role;

create or replace function public.conc_nota_salvar(p_conta text, p_data date, p_texto text) returns void
language plpgsql security definer set search_path=public as $$
begin
  if not conc_edita(p_conta) then raise exception 'Sem permissão nesta conta.'; end if;
  if nullif(trim(coalesce(p_texto, '')), '') is null then delete from conc_notas where conta = p_conta and data = p_data; return; end if;
  insert into conc_notas(conta, data, texto) values (p_conta, p_data, trim(p_texto))
  on conflict (conta, data) do update set texto = excluded.texto, por = auth.uid(), em = now();
end $$;
revoke execute on function public.conc_nota_salvar(text,date,text) from anon, public;
grant execute on function public.conc_nota_salvar(text,date,text) to authenticated;
notify pgrst, 'reload schema';
