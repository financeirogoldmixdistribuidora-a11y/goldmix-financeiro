-- 37 · CNPJs das unidades (pagador do boleto → pasta da unidade no Drive antes de o título ser lançado no Volpe)
-- Pode rodar de novo sem problema.
insert into public.empresa_cnpjs(cnpj, empresa) values
  ('28917988000177', 'FOR'),   -- Goldmix Fortaleza (matriz)
  ('28917988000258', 'LAB'),   -- Next Lab (filial de Fortaleza)
  ('28917988',       'FOR'),   -- outras filiais da mesma raiz
  ('37683492000177', 'BEL'),   -- Goldmix Belém
  ('39472793000187', 'NAT')    -- Goldmix Natal
on conflict (cnpj) do update set empresa = excluded.empresa;
