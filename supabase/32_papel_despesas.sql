-- 32 · Papel "Lança despesas" (ex.: operadora que ajuda o gerente a lançar as despesas da loja)
-- Quem tem esse papel numa loja: lança despesas (com foto do recibo) na conta Despesas e vê só as despesas que ela lançou.
-- NÃO vê saldos do cofre, troco nem despesas, nem os lançamentos dos outros. Pode cancelar a própria despesa enquanto
-- não foi lançada no Volpe. Rodar inteiro no SQL Editor do Supabase. Pode rodar de novo sem estragar nada.

alter table public.os_papeis drop constraint if exists os_papeis_papel_check;
alter table public.os_papeis add constraint os_papeis_papel_check check (papel in ('operadora','gerente','solicitante','despesas'));

-- pode lançar despesa nesta loja: gerente / financeiro (edita_cofre) ou papel "despesas"
create or replace function public.pode_despesa(p_cofre text) returns boolean language sql stable security definer set search_path=public as $$
  select edita_cofre(p_cofre) or (ver_como() is null and tem_papel('despesas', p_cofre)) $$;
grant execute on function public.pode_despesa(text) to authenticated;

create or replace function public.pc_despesa(p_cofre text, p_valor numeric, p_descricao text, p_categoria text, p_anexo text, p_data date default null) returns bigint
language plpgsql security definer set search_path=public as $$
declare v_id bigint;
begin
  if not pode_despesa(p_cofre) then raise exception 'Sem permissão para lançar despesas nesta unidade.'; end if;
  if coalesce(p_valor,0) <= 0 then raise exception 'Informe o valor.'; end if;
  if coalesce(trim(p_descricao),'') = '' then raise exception 'Descreva a despesa.'; end if;
  if p_anexo is null or split_part(p_anexo, '/', 1) <> p_cofre or not exists(select 1 from storage.objects where bucket_id = 'pc-anexos' and name = p_anexo) then
    raise exception 'Anexe a foto do recibo.'; end if;
  if p_data is not null and (p_data > hoje_sp() or p_data < hoje_sp() - 60) then raise exception 'Data da despesa inválida.'; end if;
  insert into pc_mov(cofre, conta, sentido, valor, natureza, descricao, categoria, anexo, data)
    values (p_cofre, 'despesas', 'saida', p_valor, 'despesa', trim(p_descricao), nullif(trim(coalesce(p_categoria,'')),''), p_anexo, coalesce(p_data, hoje_sp()))
    returning id into v_id;
  return v_id;
end $$;

create or replace function public.pc_cancelar(p_id bigint, p_motivo text) returns void language plpgsql security definer set search_path=public as $$
declare m pc_mov;
begin
  select * into m from pc_mov where id = p_id for update; if not found then raise exception 'Lançamento não encontrado.'; end if;
  if m.status <> 'ativo' then raise exception 'Já está cancelado.'; end if;
  if coalesce(trim(p_motivo),'') = '' then raise exception 'Informe o motivo.'; end if;
  if m.natureza in ('sangria','suprimento','deposito','ajuste') and not fin_cofre(m.cofre) then raise exception 'Este lançamento só o financeiro cancela.'; end if;
  if not (edita_cofre(m.cofre) or (m.natureza = 'despesa' and m.criado_por = auth.uid() and pode_despesa(m.cofre))) then raise exception 'Sem permissão nesta unidade.'; end if;
  if m.volpe_em is not null then raise exception 'Já foi lançado no Volpe: peça ao financeiro para desfazer o lançamento primeiro.'; end if;
  update pc_mov set status='cancelado', motivo=p_motivo, cancelado_por=auth.uid(), cancelado_em=now() where id = p_id or (m.par_id is not null and id = m.par_id);
end $$;

-- leitura: quem tem o papel vê só as despesas que ela mesma lançou
drop policy if exists ler on public.pc_mov;
create policy ler on public.pc_mov for select to authenticated
  using (ve_cofre(cofre) or (natureza = 'despesa' and criado_por = uid_efetivo() and tem_papel('despesas', cofre)));

-- fotos dos recibos: envia na pasta da loja; vê as que ela mesma enviou
drop policy if exists pc_anexos_ler on storage.objects;
drop policy if exists pc_anexos_enviar on storage.objects;
create policy pc_anexos_ler on storage.objects for select to authenticated
  using (bucket_id = 'pc-anexos' and (public.ve_cofre((storage.foldername(name))[1]) or (owner = auth.uid() and public.tem_papel('despesas', (storage.foldername(name))[1]))));
create policy pc_anexos_enviar on storage.objects for insert to authenticated
  with check (bucket_id = 'pc-anexos' and public.pode_despesa((storage.foldername(name))[1]));
