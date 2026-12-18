-- 62 · Manual "Conciliação bancária" (18/12/2026): aparece em Manuais para quem tem o módulo conciliacao (e administradores).
-- Depois de rodar: em Manuais, no cartão "Conciliação bancária", envie o PDF do manual (baixado do documento como PDF).
-- Rodar inteiro no SQL Editor do Supabase. Pode rodar de novo.
insert into public.manuais(codigo, titulo, descricao, ordem) values
  ('conciliacao', 'Conciliação bancária', 'Extratos (OFX), Pix, cartões da Rede, conferência diária pelo saldo e backup no Drive', 8)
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
    or (m.codigo = 'conciliacao'  and tem_modulo('conciliacao'))
  ) $$;
grant execute on function public.manuais_visiveis() to authenticated;
