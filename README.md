# Goldmix Financeiro

Sistema web do financeiro do Grupo Goldmix (Pagamentos do dia, Fluxo de caixa).

- Site estático (GitHub Pages) + Supabase (login, banco e regras de acesso por pessoa, módulo e empresa).
- A chave em `js/config.js` é a chave **pública** do Supabase; a proteção dos dados está nas regras (RLS) do banco.
- Os dados do ERP Volpe chegam pelo script `sincronizar.py`, que roda no computador da empresa com acesso só de leitura ao SQL Server. Nenhuma senha fica neste repositório.
