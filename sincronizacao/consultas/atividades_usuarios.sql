-- Usuários do Volpe (nome e login) para o painel de atividades (SQL 50)
select u.PK_ID id, rtrim(u.DS_LOGIN) login, rtrim(coalesce(nullif(u.DS_NOME,''), u.DS_LOGIN)) nome from TS_USUARIOS u
