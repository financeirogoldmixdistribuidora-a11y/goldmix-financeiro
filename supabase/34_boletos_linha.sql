-- 34 · Boletos: linha digitada à mão já preenche valor, vencimento e banco (e tenta ligar ao título)
-- Pode rodar de novo sem problema.

-- valor / vencimento / banco que vêm dentro da própria linha digitável
create or replace function public.linha_dados(p_linha text, out valor numeric, out vencimento date, out banco text)
language plpgsql immutable set search_path=public as $$
declare l text := regexp_replace(coalesce(p_linha, ''), '\D', '', 'g'); f int; velho date; novo date; barras text;
begin
  if length(l) = 47 then
    f := substr(l, 34, 4)::int;
    valor := nullif(round(substr(l, 38, 10)::numeric / 100, 2), 0);
    if f >= 1000 then
      velho := date '1997-10-07' + f;
      novo := date '2025-02-22' + (f - 1000);          -- o fator reiniciou em 22/02/2025
      vencimento := case when abs(novo - current_date) < abs(velho - current_date) then novo else velho end;
    end if;
    banco := case substr(l, 1, 3) when '001' then 'Banco do Brasil' when '033' then 'Santander' when '104' then 'Caixa'
             when '237' then 'Bradesco' when '341' then 'Itaú' when '077' then 'Inter' when '748' then 'Sicredi' when '756' then 'Sicoob'
             when '004' then 'BNB' when '260' then 'Nubank' when '422' then 'Safra' when '208' then 'BTG' when '336' then 'C6'
             when '323' then 'Mercado Pago' else substr(l, 1, 3) end;
  elsif length(l) = 48 then
    barras := substr(l, 1, 11) || substr(l, 13, 11) || substr(l, 25, 11) || substr(l, 37, 11);
    if substr(l, 3, 1) in ('6', '8') then valor := nullif(round(substr(barras, 5, 11)::numeric / 100, 2), 0); end if;
  end if;
end $$;
grant execute on function public.linha_dados(text) to authenticated, service_role;

create or replace function public.boleto_linha(p_id bigint, p_linha text, p_valor numeric default null, p_venc date default null) returns void language plpgsql security definer set search_path=public as $$
declare l text := regexp_replace(coalesce(p_linha, ''), '\D', '', 'g'); d record;
begin
  if ver_como() is not null or not (eh_admin() or tem_modulo('pagamentos')) then raise exception 'Sem permissão.'; end if;
  if not linha_valida(l) then raise exception 'Linha digitável inválida: confira os números.'; end if;
  select * into d from linha_dados(l);
  update boletos set linha = l, linha_ok = true, tipo = case when length(l) = 48 then 'arrecadacao' else 'bancario' end,
         valor = coalesce(p_valor, d.valor, valor), vencimento = coalesce(p_venc, d.vencimento, vencimento),
         banco = coalesce(d.banco, banco), motivo = null where id = p_id;
  perform boletos_casar(p_id);
end $$;
grant execute on function public.boleto_linha(bigint,text,numeric,date) to authenticated;

-- acerta os que já foram digitados à mão (ficaram sem valor/vencimento) e tenta ligar de novo
update boletos b set valor = coalesce(b.valor, d.valor), vencimento = coalesce(b.vencimento, d.vencimento), banco = coalesce(b.banco, d.banco),
       motivo = case when b.motivo like 'Não encontrei%' or b.motivo like 'PDF protegido%' then null else b.motivo end
  from boletos x cross join lateral linha_dados(x.linha) d
 where b.id = x.id and b.linha_ok and b.status = 'pendente' and (b.valor is null or b.vencimento is null or b.motivo like 'Não encontrei%');
select boletos_casar();
