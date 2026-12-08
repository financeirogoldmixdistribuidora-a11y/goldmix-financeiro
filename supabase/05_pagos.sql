insert into public.modulos values ('contas','Contas a pagar') on conflict (codigo) do nothing;
create table if not exists public.titulos_pagos(
  rateio_id int primary key, volpe_id int not null, vencimento date not null, pagamento date not null,
  empresa text not null references public.empresas(codigo), seg_pai text, segmento text, tipo_doc text,
  fornecedor text, referencia text, centro_custo text, valor numeric(14,2) not null, valor_pago numeric(14,2),
  sincronizado_em timestamptz not null default now());
create index if not exists titulos_pagos_venc on public.titulos_pagos(vencimento, empresa);
alter table public.titulos_pagos enable row level security;
drop policy if exists ler on public.titulos_pagos;
create policy ler on public.titulos_pagos for select to authenticated using (pode_ver('contas',empresa));
grant select on public.titulos_pagos to authenticated;
grant all on public.titulos_pagos to service_role;
-- títulos em aberto também visíveis para quem tem só Contas a pagar
drop policy if exists ler on public.titulos_pagar;
create policy ler on public.titulos_pagar for select to authenticated using (pode_ver('pagamentos',empresa) or pode_ver('fluxo',empresa) or pode_ver('contas',empresa));
