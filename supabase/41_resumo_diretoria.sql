-- 41 · Resumo da diretoria (tela inicial): módulo próprio. Administradores (Rodrigo, Marcelo, Liliane) já veem; Samuel recebe aqui.
-- Os dados vêm das tabelas que já existem (títulos, vendas, saldos), com as mesmas regras de leitura.
insert into public.modulos values ('resumo','Resumo da diretoria (tela inicial)') on conflict (codigo) do nothing;
insert into public.permissoes(usuario_id, modulo, empresa, pode_editar)
  select u.id, 'resumo', e.codigo, false from public.usuarios u cross join public.empresas e
  where u.nome = 'Samuel' and e.codigo in ('FOR','BEL','NAT','LAB')
  on conflict do nothing;
