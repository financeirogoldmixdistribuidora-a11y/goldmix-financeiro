-- 48 · Manual "Contas a receber · Cobrança" (PDF) na página Manuais — aparece para quem tem o módulo "receber"
-- Depois de rodar: em Manuais, no cartão "Contas a receber · Cobrança", envie o arquivo receber.pdf.
-- Rodar inteiro no SQL Editor do Supabase (depois do 43). Pode rodar de novo.
insert into public.manuais(codigo, titulo, descricao, ordem) values
  ('receber', 'Contas a receber · Cobrança', 'Boletos, cobrança pelo WhatsApp e e-mail, clientes, grupos e vouchers', 7)
  on conflict (codigo) do update set titulo = excluded.titulo, descricao = excluded.descricao, ordem = excluded.ordem;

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
    or (m.codigo = 'receber'      and tem_modulo('receber'))
  ) $$;
grant execute on function public.manuais_visiveis() to authenticated;
