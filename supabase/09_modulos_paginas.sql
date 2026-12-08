-- 09 · Cada página tem a sua permissão: Fechamento e Sugestões viram módulos próprios.
-- Regra daqui para frente: toda página nova = um módulo novo aqui + uma linha em MODULOS (js/config.js).
-- Ninguém ganha acesso automaticamente: a administradora libera em Administração.

insert into public.modulos values ('fechamento','Fechamento'), ('sugestoes','Sugestões') on conflict (codigo) do nothing;

-- tem o módulo em alguma unidade? (para páginas que não dependem de empresa, como Sugestões)
create or replace function public.tem_modulo(p_modulo text) returns boolean language sql stable security definer set search_path=public as $$
  select eh_admin() or exists(select 1 from permissoes p join usuarios u on u.id=p.usuario_id
    where p.usuario_id=auth.uid() and u.ativo and p.modulo=p_modulo) $$;
grant execute on function public.tem_modulo(text) to authenticated;

-- Fechamento lê títulos pagos e vendas (só das unidades liberadas)
drop policy if exists ler on public.titulos_pagos;
create policy ler on public.titulos_pagos for select to authenticated
  using (pode_ver('contas',empresa) or pode_ver('fluxo',empresa) or pode_ver('endiv',empresa) or pode_ver('fechamento',empresa));
drop policy if exists ler on public.vendas_diarias;
create policy ler on public.vendas_diarias for select to authenticated
  using (pode_ver('fluxo',empresa) or pode_ver('endiv',empresa) or pode_ver('fechamento',empresa));

-- Sugestões: só quem tem o módulo envia e vê as próprias; a administradora vê e responde todas
drop policy if exists ler on public.sugestoes;
drop policy if exists criar on public.sugestoes;
create policy ler on public.sugestoes for select to authenticated using ((criado_por = auth.uid() and tem_modulo('sugestoes')) or eh_admin());
create policy criar on public.sugestoes for insert to authenticated
  with check (tem_modulo('sugestoes') and criado_por = auth.uid() and status = 'Nova' and resposta is null);
