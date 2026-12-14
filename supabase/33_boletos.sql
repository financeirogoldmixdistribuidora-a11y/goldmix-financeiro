-- 33 · Boletos recebidos no e-mail do financeiro (fase 1)
-- O servidor da sincronização lê os e-mails não lidos com PDF, tira a linha digitável (com os dígitos conferidos), valor e
-- vencimento, guarda o PDF numa pasta privada e chama boletos_casar() para ligar ao título do Volpe (mesma unidade,
-- valor e vencimento). No lote do Pagamentos do dia aparecem "Copiar código" e "Ver boleto". O que não casar vira pendência.
-- Rodar inteiro no SQL Editor do Supabase. Pode rodar de novo sem estragar nada.

create table if not exists public.boletos(
  id bigint generated always as identity primary key,
  origem text not null unique,                       -- id do e-mail + nome do anexo (não processa duas vezes)
  recebido_em timestamptz, remetente text, assunto text,
  arquivo text, arquivo_nome text,                   -- caminho na pasta privada "boletos"
  linha text,                                        -- só dígitos (47 bancário / 48 concessionária)
  tipo text check (tipo in ('bancario','arrecadacao')),
  linha_ok boolean not null default false,
  valor numeric(14,2), vencimento date, banco text, beneficiario text, cnpj_benef text,
  empresa text references public.empresas(codigo),
  volpe_id int,                                      -- título do Volpe ligado
  status text not null default 'pendente' check (status in ('vinculado','pendente','descartado')),
  motivo text,
  vinculado_por uuid references auth.users(id), vinculado_em timestamptz,   -- vinculado_por vazio = automático
  criado_em timestamptz not null default now());
create index if not exists boletos_volpe on public.boletos(volpe_id) where status = 'vinculado';
create index if not exists boletos_status on public.boletos(status);

-- ===== dígitos verificadores =====
create or replace function public.dv_mod10(s text) returns int language plpgsql immutable as $$
declare t int := 0; p int := 2; i int; x int;
begin
  for i in reverse length(s)..1 loop x := substr(s, i, 1)::int * p; t := t + (x / 10) + (x % 10); p := case p when 2 then 1 else 2 end; end loop;
  return (10 - t % 10) % 10;
end $$;
create or replace function public.dv_mod11_arrec(s text) returns int language plpgsql immutable as $$
declare t int := 0; p int := 2; i int; r int;
begin
  for i in reverse length(s)..1 loop t := t + substr(s, i, 1)::int * p; p := case p when 9 then 2 else p + 1 end; end loop;
  r := t % 11; return case when r in (0, 1) then 0 when r = 10 then 1 else 11 - r end;
end $$;
create or replace function public.dv_mod11_banco(s text) returns int language plpgsql immutable as $$
declare t int := 0; p int := 2; i int; r int;
begin
  for i in reverse length(s)..1 loop t := t + substr(s, i, 1)::int * p; p := case p when 9 then 2 else p + 1 end; end loop;
  r := 11 - (t % 11); return case when r in (0, 10, 11) then 1 else r end;
end $$;
-- linha digitável válida? (bancária 47 dígitos ou concessionária/tributo 48)
create or replace function public.linha_valida(l text) returns boolean language plpgsql immutable as $$
declare b text; m int;
begin
  l := regexp_replace(coalesce(l, ''), '\D', '', 'g');
  if length(l) = 47 then
    if dv_mod10(substr(l, 1, 9)) <> substr(l, 10, 1)::int or dv_mod10(substr(l, 11, 10)) <> substr(l, 21, 1)::int or dv_mod10(substr(l, 22, 10)) <> substr(l, 32, 1)::int then return false; end if;
    b := substr(l, 1, 4) || substr(l, 34, 14) || substr(l, 5, 5) || substr(l, 11, 10) || substr(l, 22, 10);   -- código de barras sem o DV geral
    return dv_mod11_banco(b) = substr(l, 33, 1)::int;
  elsif length(l) = 48 and substr(l, 1, 1) = '8' then
    m := substr(l, 3, 1)::int;
    for i in 0..3 loop
      if (case when m in (6, 7) then dv_mod10(substr(l, i * 12 + 1, 11)) else dv_mod11_arrec(substr(l, i * 12 + 1, 11)) end) <> substr(l, i * 12 + 12, 1)::int then return false; end if;
    end loop;
    return true;
  end if;
  return false;
end $$;

-- ===== liga boletos pendentes aos títulos do Volpe =====
-- Regra: mesmo valor (até R$ 0,05), vencimento até 3 dias de diferença (sem vencimento: próximos 60 dias),
-- título ainda sem outro boleto. Um só candidato → liga. Vários → desempata pelo nome do fornecedor × beneficiário.
create or replace function public.boletos_casar(p_id bigint default null) returns int language plpgsql security definer set search_path=public as $$
declare b record; c record; n int; melhor int; pts int; mp int; empatou boolean; ligados int := 0;
begin
  for b in select * from boletos where status = 'pendente' and linha_ok and valor > 0 and (p_id is null or id = p_id) loop
    n := 0; melhor := null; mp := -1; empatou := false;
    for c in
      select t.volpe_id, t.empresa, max(t.fornecedor) fornecedor
        from titulos_pagar t
       where (b.empresa is null or t.empresa = b.empresa)
         and (case when b.vencimento is not null then t.vencimento between b.vencimento - 3 and b.vencimento + 3
                   else t.vencimento between current_date - 5 and current_date + 60 end)
         and not exists (select 1 from boletos x where x.volpe_id = t.volpe_id and x.status = 'vinculado')
       group by t.volpe_id, t.empresa
      having abs(sum(t.valor) - b.valor) <= 0.05
    loop
      n := n + 1;
      -- palavras do fornecedor (4+ letras) que aparecem no beneficiário
      select count(*) into pts from regexp_split_to_table(upper(coalesce(c.fornecedor, '')), '[^A-Z0-9À-Ú]+') w
       where length(w) >= 4 and upper(coalesce(b.beneficiario, '') || ' ' || coalesce(b.remetente, '') || ' ' || coalesce(b.assunto, '')) like '%' || w || '%';
      if pts > mp then mp := pts; melhor := c.volpe_id; empatou := false; elsif pts = mp then empatou := true; end if;
    end loop;
    if n = 1 or (n > 1 and not empatou and mp > 0) then
      update boletos set volpe_id = melhor, status = 'vinculado', motivo = null, vinculado_por = null, vinculado_em = now(),
             empresa = coalesce(empresa, (select empresa from titulos_pagar where volpe_id = melhor limit 1)) where id = b.id;
      ligados := ligados + 1;
    else
      update boletos set motivo = case when n = 0 then 'Nenhum título no Volpe com este valor e vencimento (ainda não lançado ou valor diferente)'
                                       else n || ' títulos possíveis com este valor e vencimento: escolha o certo' end where id = b.id;
    end if;
  end loop;
  return ligados;
end $$;

-- ===== ações do financeiro (tela de pendências) =====
create or replace function public.boleto_vincular(p_id bigint, p_volpe int) returns void language plpgsql security definer set search_path=public as $$
declare e text;
begin
  select empresa into e from titulos_pagar where volpe_id = p_volpe limit 1;
  if e is null then raise exception 'Título % não está em aberto no Volpe.', p_volpe; end if;
  if ver_como() is not null or not pode_editar('pagamentos', e) then raise exception 'Sem permissão.'; end if;
  if exists(select 1 from boletos where volpe_id = p_volpe and status = 'vinculado' and id <> p_id) then raise exception 'Este título já tem outro boleto.'; end if;
  update boletos set volpe_id = p_volpe, empresa = e, status = 'vinculado', motivo = null, vinculado_por = auth.uid(), vinculado_em = now() where id = p_id;
end $$;
create or replace function public.boleto_desvincular(p_id bigint) returns void language plpgsql security definer set search_path=public as $$
begin
  if ver_como() is not null or not exists(select 1 from boletos b where b.id = p_id and (eh_admin() or pode_editar('pagamentos', coalesce(b.empresa, 'FOR')))) then raise exception 'Sem permissão.'; end if;
  update boletos set volpe_id = null, status = 'pendente', motivo = 'Desvinculado manualmente', vinculado_por = auth.uid(), vinculado_em = now() where id = p_id;
end $$;
create or replace function public.boleto_descartar(p_id bigint, p_motivo text) returns void language plpgsql security definer set search_path=public as $$
begin
  if ver_como() is not null or not (eh_admin() or tem_modulo('pagamentos')) then raise exception 'Sem permissão.'; end if;
  update boletos set status = 'descartado', volpe_id = null, motivo = coalesce(nullif(trim(p_motivo), ''), 'Descartado'), vinculado_por = auth.uid(), vinculado_em = now() where id = p_id;
end $$;
-- linha digitada à mão (PDF escaneado / leitura errada): só aceita se os dígitos conferem
create or replace function public.boleto_linha(p_id bigint, p_linha text, p_valor numeric default null, p_venc date default null) returns void language plpgsql security definer set search_path=public as $$
declare l text := regexp_replace(coalesce(p_linha, ''), '\D', '', 'g');
begin
  if ver_como() is not null or not (eh_admin() or tem_modulo('pagamentos')) then raise exception 'Sem permissão.'; end if;
  if not linha_valida(l) then raise exception 'Linha digitável inválida: confira os números.'; end if;
  update boletos set linha = l, linha_ok = true, tipo = case when length(l) = 48 then 'arrecadacao' else 'bancario' end,
         valor = coalesce(p_valor, valor), vencimento = coalesce(p_venc, vencimento) where id = p_id;
  perform boletos_casar(p_id);
end $$;

-- ===== travas =====
alter table public.boletos enable row level security;
drop policy if exists ler on public.boletos;
create policy ler on public.boletos for select to authenticated
  using (eh_admin() or (empresa is not null and pode_ver('pagamentos', empresa)) or (empresa is null and tem_modulo('pagamentos')));
revoke insert, update, delete on public.boletos from authenticated;
grant select on public.boletos to authenticated;
grant all on public.boletos to service_role;
grant execute on function public.linha_valida(text), public.dv_mod10(text), public.dv_mod11_arrec(text), public.dv_mod11_banco(text) to authenticated, service_role;
grant execute on function public.boleto_vincular(bigint,int), public.boleto_desvincular(bigint), public.boleto_descartar(bigint,text), public.boleto_linha(bigint,text,numeric,date) to authenticated;
grant execute on function public.boletos_casar(bigint) to authenticated, service_role;

-- PDFs em pasta privada (só o servidor grava; quem vê o Pagamentos do dia abre)
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
  values ('boletos','boletos', false, 15728640, array['application/pdf']) on conflict (id) do nothing;
drop policy if exists boletos_ler on storage.objects;
create policy boletos_ler on storage.objects for select to authenticated using (bucket_id = 'boletos' and (public.eh_admin() or public.tem_modulo('pagamentos')));

-- tempo real: o lote atualiza sozinho quando chega boleto
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'boletos') then
    alter publication supabase_realtime add table public.boletos; end if;
end $$;
