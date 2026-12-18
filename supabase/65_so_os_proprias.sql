-- 65 · Cada pessoa vê só as próprias solicitações. Ver as de todos: só administradores e quem tem
--      setor "Financeiro" ou "Diretoria" na Administração (além do módulo/permissão que já era exigido).
--      Vale para: Ordens de Serviço (compras, pagamentos, cartão, vouchers, depósitos…), análise de crédito
--      e boletos para clientes. Gerente continua vendo os depósitos do próprio local (ele é quem deposita).
-- Rodar inteiro no SQL Editor do Supabase. Pode rodar de novo. No fim mostra quem deixou de ver as de todos.

create or replace function public.eh_fin_dir() returns boolean language sql stable security definer set search_path=public as $$
  select eh_admin() or exists(select 1 from usuarios u where u.id = uid_efetivo() and u.ativo and u.setor in ('Financeiro', 'Diretoria')) $$;
grant execute on function public.eh_fin_dir() to authenticated;

create or replace function public.os_ve(p_solicitante uuid, p_tipo text, p_empresa text, p_local text) returns boolean language sql stable security definer set search_path=public as $$
  select eh_admin() or p_solicitante = uid_efetivo()
    or (eh_fin_dir() and (pode_ver(os_modulo(p_tipo), p_empresa)
                          or (p_tipo in ('compra','pagamento','cartao') and pode_ver('os_aprovar', p_empresa))))
    or (p_tipo = 'deposito' and tem_papel('gerente', p_local)) $$;

create or replace function public.cred_ve_todas() returns boolean language sql stable security definer set search_path=public as $$
  select eh_admin() or (eh_fin_dir() and exists(select 1 from permissoes p join usuarios u on u.id = p.usuario_id
    where p.usuario_id = uid_efetivo() and u.ativo and p.modulo = 'credito' and p.pode_editar)) $$;

create or replace function public.boleto_sol_ve_linha(p_empresa text, p_criado uuid) returns boolean language sql stable security definer set search_path=public as $$
  select p_criado = uid_efetivo() or eh_admin()
    or (eh_fin_dir() and exists(select 1 from permissoes p where p.usuario_id = uid_efetivo() and p.modulo = 'boletos_sol' and p.empresa = p_empresa and p.pode_editar)) $$;

-- conferência: quem tem módulo que antes mostrava as solicitações de todos, mas não é Financeiro/Diretoria
-- (essas pessoas agora veem só as próprias; se alguém aqui for do financeiro, acerte o setor na Administração)
select u.nome, coalesce(u.setor, '(sem setor)') as setor, string_agg(distinct p.modulo, ', ') as modulos
  from usuarios u join permissoes p on p.usuario_id = u.id
 where u.ativo and not u.admin and coalesce(u.setor, '') not in ('Financeiro', 'Diretoria')
   and (p.modulo in ('solicitacoes','vouchers','os_aprovar','caixa','prestacao')
        or (p.modulo in ('credito','boletos_sol') and p.pode_editar))
 group by u.nome, u.setor order by u.nome;
