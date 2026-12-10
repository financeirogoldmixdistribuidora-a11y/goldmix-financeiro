-- 20 · Setor de cada pessoa (só para organizar a lista na Administração: Diretoria, Financeiro, Atendimento, Gerentes, Operadores de caixa, Outros)
-- Não dá nem tira acesso: quem define o acesso continuam sendo os módulos e os papéis nas lojas.
alter table public.usuarios add column if not exists setor text;
