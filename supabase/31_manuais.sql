-- 31 · Manuais do sistema (PDF) por cargo
--   • cada pessoa só vê os manuais do cargo dela; o PDF abre dentro do sistema
--   • os PDFs ficam numa pasta privada do Supabase (Storage "manuais"); só a administradora envia ou troca
--   • quem vê qual manual sai dos papéis nas lojas e dos módulos liberados em Administração (nada para cadastrar à parte)
-- Rodar inteiro no SQL Editor do Supabase. Pode rodar de novo.

create table if not exists public.manuais(
  codigo text primary key,            -- nome do arquivo na pasta: <codigo>.pdf
  titulo text not null, descricao text, ordem int not null default 0);
insert into public.manuais(codigo, titulo, descricao, ordem) values
  ('operadora',    'Operadora de caixa',                  'Caixa, vouchers e emissão de NF e cupom', 1),
  ('gerente',      'Gerente de loja',                     'Sangrias, prestação de contas, depósitos e cofre', 2),
  ('solicitacoes', 'Solicitações ao financeiro',          'Pedir compra, pagamento ou uso do cartão', 3),
  ('laboratorio',  'Atendimento e cobrança do laboratório','Atendimento, cobrança e análise de crédito', 4),
  ('financeiro',   'Equipe do financeiro',                'Rotina, pagamentos do dia, ordens de serviço e fiscal', 5),
  ('diretoria',    'Diretoria',                           'Aprovar pedidos e acompanhar os números', 6)
  on conflict (codigo) do update set titulo = excluded.titulo, descricao = excluded.descricao, ordem = excluded.ordem;
alter table public.manuais enable row level security;
drop policy if exists ler on public.manuais;
create policy ler on public.manuais for select to authenticated using (true);
grant select on public.manuais to authenticated;

-- quais manuais a pessoa pode ver (a administradora vê todos)
create or replace function public.manuais_visiveis() returns setof text language sql stable security definer set search_path=public as $$
  select m.codigo from manuais m where eh_admin() or (
       (m.codigo = 'operadora'    and exists(select 1 from os_locais l where l.ativo and tem_papel('operadora', l.codigo)))
    or (m.codigo = 'gerente'      and exists(select 1 from os_locais l where l.ativo and tem_papel('gerente', l.codigo)))
    or (m.codigo = 'solicitacoes' and (exists(select 1 from os_locais l where l.ativo and tem_algum_papel(l.codigo)) or tem_modulo('solicitacoes')))
    or (m.codigo = 'laboratorio'  and (tem_modulo('atendimento') or tem_modulo('cobranca') or tem_modulo('credito')))
    or (m.codigo = 'financeiro'   and not eh_operadora() and exists(select 1 from permissoes p join usuarios u on u.id = p.usuario_id
          where p.usuario_id = uid_efetivo() and u.ativo and p.pode_editar and p.modulo in ('pagamentos','contas','solicitacoes','vouchers','caixa','prestacao','fiscal')))
    or (m.codigo = 'diretoria'    and tem_modulo('os_aprovar'))
  ) $$;
grant execute on function public.manuais_visiveis() to authenticated;

-- pasta privada dos PDFs
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
  values ('manuais', 'manuais', false, 20971520, array['application/pdf'])
  on conflict (id) do nothing;
drop policy if exists manuais_ler on storage.objects;
drop policy if exists manuais_enviar on storage.objects;
drop policy if exists manuais_trocar on storage.objects;
drop policy if exists manuais_apagar on storage.objects;
create policy manuais_ler on storage.objects for select to authenticated
  using (bucket_id = 'manuais' and split_part(name, '.', 1) in (select public.manuais_visiveis()));
create policy manuais_enviar on storage.objects for insert to authenticated
  with check (bucket_id = 'manuais' and public.eh_admin() and public.ver_como() is null);
create policy manuais_trocar on storage.objects for update to authenticated
  using (bucket_id = 'manuais' and public.eh_admin() and public.ver_como() is null);
create policy manuais_apagar on storage.objects for delete to authenticated
  using (bucket_id = 'manuais' and public.eh_admin() and public.ver_como() is null);
