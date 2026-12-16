-- 43 · Manual "Equipe do financeiro" só para o financeiro
-- Antes: aparecia para quem podia lançar em algum módulo financeiro, INCLUSIVE "fiscal" — e os gerentes (ex.: Alan, Belém)
-- lançam no Fiscal, então viam o manual do financeiro.
-- Agora: administradores + pessoas com setor "Financeiro" na Administração. Quem ainda não tem setor salvo só vê se
-- não for gerente nem operadora de loja e puder lançar em pagamentos/contas/OS do financeiro (o mesmo palpite da Administração).
-- Rodar inteiro no SQL Editor do Supabase. Pode rodar de novo.
create or replace function public.manuais_visiveis() returns setof text language sql stable security definer set search_path=public as $$
  select m.codigo from manuais m where eh_admin() or (
       (m.codigo = 'operadora'    and exists(select 1 from os_locais l where l.ativo and tem_papel('operadora', l.codigo)))
    or (m.codigo = 'gerente'      and exists(select 1 from os_locais l where l.ativo and tem_papel('gerente', l.codigo)))
    or (m.codigo = 'solicitacoes' and (exists(select 1 from os_locais l where l.ativo and tem_algum_papel(l.codigo)) or tem_modulo('solicitacoes')))
    or (m.codigo = 'laboratorio'  and (tem_modulo('atendimento') or tem_modulo('cobranca') or tem_modulo('credito')))
    or (m.codigo = 'financeiro'   and exists(select 1 from usuarios u where u.id = uid_efetivo() and u.ativo and (
          u.setor = 'Financeiro'
          or (u.setor is null
              and not exists(select 1 from os_locais l where l.ativo and (tem_papel('gerente', l.codigo) or tem_papel('operadora', l.codigo)))
              and exists(select 1 from permissoes p where p.usuario_id = u.id and p.pode_editar
                         and p.modulo in ('pagamentos','contas','solicitacoes','vouchers','caixa','prestacao'))))))
    or (m.codigo = 'diretoria'    and tem_modulo('os_aprovar'))
  ) $$;
grant execute on function public.manuais_visiveis() to authenticated;
