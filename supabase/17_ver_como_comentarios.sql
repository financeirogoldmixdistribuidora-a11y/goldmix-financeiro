-- 17 · "Ver como" (a administradora confere a tela de outro usuário) + comentários visíveis a quem tem o módulo Comentários
--
-- Ver como: o site manda o cabeçalho x-ver-como: <id do usuário>. O banco SÓ aceita esse cabeçalho se quem está logado
-- for administradora ativa; para qualquer outra pessoa ele é ignorado. Com ele, todas as regras de leitura (pode_ver,
-- tem_modulo, eh_admin…) passam a responder como se fosse o usuário escolhido — é o próprio banco filtrando, não o site.
-- Nesse modo nada pode ser gravado: pode_editar responde "não" e o site bloqueia qualquer gravação.

create or replace function public.ver_como() returns uuid language plpgsql stable security definer set search_path=public as $$
declare h text; v uuid;
begin
  h := nullif(current_setting('request.headers', true), '')::json->>'x-ver-como';
  if h is null or h = '' then return null; end if;
  begin v := h::uuid; exception when others then return null; end;
  if not exists(select 1 from usuarios where id = auth.uid() and admin and ativo) then return null; end if;
  return v;
end $$;

create or replace function public.uid_efetivo() returns uuid language sql stable security definer set search_path=public as $$
  select coalesce(ver_como(), auth.uid()) $$;

create or replace function public.eh_admin() returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from usuarios where id=uid_efetivo() and admin and ativo) $$;
create or replace function public.pode_ver(p_modulo text, p_empresa text) returns boolean language sql stable security definer set search_path=public as $$
  select eh_admin() or exists(select 1 from permissoes p join usuarios u on u.id=p.usuario_id
    where p.usuario_id=uid_efetivo() and u.ativo and p.modulo=p_modulo and p.empresa=p_empresa) $$;
create or replace function public.pode_editar(p_modulo text, p_empresa text) returns boolean language sql stable security definer set search_path=public as $$
  select ver_como() is null and (eh_admin() or exists(select 1 from permissoes p join usuarios u on u.id=p.usuario_id
    where p.usuario_id=auth.uid() and u.ativo and p.modulo=p_modulo and p.empresa=p_empresa and p.pode_editar)) $$;
create or replace function public.tem_modulo(p_modulo text) returns boolean language sql stable security definer set search_path=public as $$
  select eh_admin() or exists(select 1 from permissoes p join usuarios u on u.id=p.usuario_id
    where p.usuario_id=uid_efetivo() and u.ativo and p.modulo=p_modulo) $$;
create or replace function public.ve_fluxo() returns boolean language sql stable security definer set search_path=public as $$
  select eh_admin() or exists(select 1 from permissoes p join usuarios u on u.id=p.usuario_id where p.usuario_id=uid_efetivo() and u.ativo and p.modulo='fluxo') $$;
create or replace function public.edita_fluxo() returns boolean language sql stable security definer set search_path=public as $$
  select ver_como() is null and (eh_admin() or exists(select 1 from permissoes p join usuarios u on u.id=p.usuario_id where p.usuario_id=auth.uid() and u.ativo and p.modulo='fluxo' and p.pode_editar)) $$;
grant execute on function public.ver_como(), public.uid_efetivo() to authenticated;

-- o site precisa ler o cadastro e as permissões do usuário escolhido
drop policy if exists ler on public.usuarios;
create policy ler on public.usuarios for select to authenticated using (id = auth.uid() or id = uid_efetivo() or eh_admin());
drop policy if exists ler on public.permissoes;
create policy ler on public.permissoes for select to authenticated using (usuario_id = auth.uid() or usuario_id = uid_efetivo() or eh_admin());
drop policy if exists ler on public.aprovacoes;
create policy ler on public.aprovacoes for select to authenticated using (eh_admin() or exists(select 1 from permissoes where usuario_id = uid_efetivo() and modulo = 'pagamentos'));
drop policy if exists ler on public.sugestoes;
create policy ler on public.sugestoes for select to authenticated using ((criado_por = uid_efetivo() and tem_modulo('sugestoes')) or eh_admin());

-- Comentários: quem tem o módulo Comentários vê e executa os comentários das unidades liberadas,
-- não importa em qual página o comentário foi feito (o financeiro trabalha em equipe).
drop policy if exists ler on public.comentarios;
create policy ler on public.comentarios for select to authenticated
  using (eh_admin() or pode_ver('comentarios', empresa) or pode_ver(modulo, empresa) or criado_por = uid_efetivo());
drop policy if exists criar on public.comentarios;
create policy criar on public.comentarios for insert to authenticated
  with check (ver_como() is null and criado_por = auth.uid() and status = 'aberto' and (eh_admin() or pode_ver(modulo, empresa) or pode_ver('comentarios', empresa)));
drop policy if exists executar on public.comentarios;
create policy executar on public.comentarios for update to authenticated
  using (ver_como() is null and (eh_admin() or pode_editar(modulo, empresa) or pode_ver('comentarios', empresa)))
  with check (ver_como() is null and (eh_admin() or pode_editar(modulo, empresa) or pode_ver('comentarios', empresa)));

-- Busca geral por valor: compara o total do título (somando os rateios). security invoker = respeita as permissões de quem busca.
create or replace function public.buscar_valor(v numeric) returns table(volpe_id int) language sql stable security invoker set search_path=public as $$
  (select volpe_id from titulos_pagar group by volpe_id, empresa, vencimento having abs(sum(valor) - v) < 0.01
   union
   select volpe_id from titulos_pagos group by volpe_id, empresa, pagamento having abs(sum(valor) - v) < 0.01 or abs(sum(coalesce(valor_pago, valor)) - v) < 0.01)
  limit 500 $$;
grant execute on function public.buscar_valor(numeric) to authenticated;
