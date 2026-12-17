-- 55 · Manual "Solicitações ao financeiro" atualizado (17/12/2026): compras e pagamentos, vouchers, análise de crédito e boletos para clientes.
-- Passa a aparecer também para quem tem os módulos "credito" ou "boletos_sol" (além de quem tem papel nas lojas).
-- Depois de rodar: em Manuais, no cartão "Solicitações ao financeiro", envie o arquivo novo (Solicitacoes ao financeiro.pdf).
-- Rodar inteiro no SQL Editor do Supabase. Pode rodar de novo.
insert into public.manuais(codigo, titulo, descricao, ordem) values
  ('solicitacoes', 'Solicitações ao financeiro', 'Compras e pagamentos, cartão, vouchers, análise de crédito e boletos para clientes', 3)
  on conflict (codigo) do update set titulo = excluded.titulo, descricao = excluded.descricao;

create or replace function public.manuais_visiveis() returns setof text language sql stable security definer set search_path=public as $$
  select m.codigo from manuais m where eh_admin() or (
       (m.codigo = 'operadora'    and exists(select 1 from os_locais l where l.ativo and tem_papel('operadora', l.codigo)))
    or (m.codigo = 'gerente'      and exists(select 1 from os_locais l where l.ativo and tem_papel('gerente', l.codigo)))
    or (m.codigo = 'solicitacoes' and (exists(select 1 from os_locais l where l.ativo and tem_algum_papel(l.codigo)) or tem_modulo('solicitacoes') or tem_modulo('credito') or tem_modulo('boletos_sol')))
    or (m.codigo = 'laboratorio'  and (tem_modulo('atendimento') or tem_modulo('cobranca') or tem_modulo('credito')))
    or (m.codigo = 'financeiro'   and exists(select 1 from usuarios u where u.id = uid_efetivo() and u.ativo and (
          u.setor = 'Financeiro'
          or (u.setor is null
              and not exists(select 1 from os_locais l where l.ativo and (tem_papel('gerente', l.codigo) or tem_papel('operadora', l.codigo)))
              and exists(select 1 from permissoes p where p.usuario_id = u.id and p.pode_editar
                         and p.modulo in ('pagamentos','contas','solicitacoes','vouchers','caixa','prestacao'))))))
    or (m.codigo = 'diretoria'    and tem_modulo('os_aprovar'))
    or (m.codigo = 'receber'      and tem_modulo('receber'))
  ) $$;
grant execute on function public.manuais_visiveis() to authenticated;
