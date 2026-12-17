-- 52 · Segmentos: guia de lançamento (substitui a planilha "Segmentos - Contas a Pagar" do Drive) e classificação
--      Fixa / Variável de cada segmento (aba SEGM PAI da planilha DESPESAS), usada na análise de despesas fixas do Contas a pagar.
--   • segmentos              → um por código do Volpe (208003 PREDIAL…): tipo FIXA/VARIAVEL e ENTRADA/SAIDA
--   • segmentos_guia         → 1º, 2º e 3º segmento (descrição usada na referência do Volpe), código, CAF e detalhamento
--   • segmentos_insumos_lab  → insumos do laboratório × centro de custo (L-SUR / L-MON / L-INS)
--   • segmentos_rateios      → despesas rateadas entre as unidades (% FOR / BEL / NAT / LAB)
-- Módulo "segmentos": Ver = consulta · Ver e lançar = edita. Quem tem Contas a pagar também lê a classificação (para a análise).
-- Rodar inteiro no SQL Editor do Supabase. Pode rodar de novo (não apaga o que foi editado na página).

insert into public.modulos values ('segmentos','Segmentos · guia de lançamento e classificação') on conflict (codigo) do nothing;

-- edita o módulo em alguma unidade (fora do "Ver como")
create or replace function public.edita_modulo(p_modulo text) returns boolean language sql stable security definer set search_path=public as $$
  select ver_como() is null and (eh_admin() or exists(select 1 from permissoes p join usuarios u on u.id=p.usuario_id
    where p.usuario_id=auth.uid() and u.ativo and p.modulo=p_modulo and p.pode_editar)) $$;
revoke execute on function public.edita_modulo(text) from anon, public;
grant execute on function public.edita_modulo(text) to authenticated;

create table if not exists public.segmentos(
  codigo text primary key check (codigo ~ '^\d{6}$'), nome text not null,
  pai_cod text not null, pai_nome text,
  tipo text not null default 'VARIAVEL' check (tipo in ('FIXA','VARIAVEL')),
  movimento text not null default 'SAIDA' check (movimento in ('ENTRADA','SAIDA')),
  obs text, atualizado_por uuid references auth.users(id), atualizado_em timestamptz not null default now());

create table if not exists public.segmentos_guia(
  id bigint generated always as identity primary key, ordem int not null default 0,
  grupo text not null, segmento text not null, descricao text not null, codigo text, caf text, detalhamento text,
  atualizado_por uuid references auth.users(id), atualizado_em timestamptz not null default now());

create table if not exists public.segmentos_insumos_lab(
  id bigint generated always as identity primary key, ordem int not null default 0,
  descricao text not null, centro_custo text check (centro_custo in ('L-SUR','L-MON','L-INS')), percentual numeric(5,2), obs text,
  atualizado_por uuid references auth.users(id), atualizado_em timestamptz not null default now());

create table if not exists public.segmentos_rateios(
  id bigint generated always as identity primary key, item text not null,
  p_for numeric(5,2) not null default 0, p_bel numeric(5,2) not null default 0, p_nat numeric(5,2) not null default 0, p_lab numeric(5,2) not null default 0,
  obs text, atualizado_por uuid references auth.users(id), atualizado_em timestamptz not null default now());

-- quem alterou e quando (preenchido sozinho)
create or replace function public.segmentos_carimbo() returns trigger language plpgsql security definer set search_path=public as $$
begin new.atualizado_por := auth.uid(); new.atualizado_em := now(); return new; end $$;

do $$ declare t text; begin
  foreach t in array array['segmentos','segmentos_guia','segmentos_insumos_lab','segmentos_rateios'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists ler on public.%I', t);
    execute format('drop policy if exists editar on public.%I', t);
    execute format('create policy ler on public.%I for select to authenticated using (tem_modulo(''segmentos'') or tem_modulo(''contas''))', t);
    execute format('create policy editar on public.%I for all to authenticated using (edita_modulo(''segmentos'')) with check (edita_modulo(''segmentos''))', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('drop trigger if exists carimbo on public.%I', t);
    execute format('create trigger carimbo before insert or update on public.%I for each row execute function public.segmentos_carimbo()', t);
  end loop;
end $$;

-- Contas a pagar passa a ler as vendas (% das despesas fixas sobre as vendas)
drop policy if exists ler on public.vendas_diarias;
create policy ler on public.vendas_diarias for select to authenticated
  using (pode_ver('fluxo',empresa) or pode_ver('endiv',empresa) or pode_ver('fechamento',empresa) or pode_ver('dre',empresa) or pode_ver('contas',empresa));

-- ===== carga inicial (das planilhas) =====
insert into public.segmentos(codigo,nome,pai_cod,pai_nome,tipo,movimento) values
  ('101001','RECEITAS COM VENDAS','101','RECEITAS OPERACIONAIS','VARIAVEL','ENTRADA'),
  ('102002','RECEITAS FINANCEIRAS','102','RECEITAS NAO OPERACIONAIS','VARIAVEL','ENTRADA'),
  ('102003','VENDA DE ATIVOS','102','RECEITAS NAO OPERACIONAIS','VARIAVEL','ENTRADA'),
  ('102004','ESTORNO / PRESTACAO DE CONTAS','102','RECEITAS NAO OPERACIONAIS','VARIAVEL','ENTRADA'),
  ('208001','KIT UNIFORME','208','DESPESAS ADM','VARIAVEL','SAIDA'),
  ('208002','MANUTENCOES','208','DESPESAS ADM','VARIAVEL','SAIDA'),
  ('208003','PREDIAL','208','DESPESAS ADM','FIXA','SAIDA'),
  ('208004','SEGUROS','208','DESPESAS ADM','FIXA','SAIDA'),
  ('208005','SERV TOMADOS','208','DESPESAS ADM','VARIAVEL','SAIDA'),
  ('208006','USO CONSUMO','208','DESPESAS ADM','FIXA','SAIDA'),
  ('208007','AGUA/ESGOTO','208','DESPESAS ADM','FIXA','SAIDA'),
  ('208008','ENERGIA','208','DESPESAS ADM','FIXA','SAIDA'),
  ('209001','COMBUSTIVEL','209','DESPESAS COM LOGISTICA','FIXA','SAIDA'),
  ('209002','ESTACIONAMENTO','209','DESPESAS COM LOGISTICA','FIXA','SAIDA'),
  ('209003','FRETE REPOSICAO','209','DESPESAS COM LOGISTICA','VARIAVEL','SAIDA'),
  ('209004','MANUT VEICULO','209','DESPESAS COM LOGISTICA','FIXA','SAIDA'),
  ('209005','VIAGENS ADM','209','DESPESAS COM LOGISTICA','VARIAVEL','SAIDA'),
  ('210001','BENEFICIOS','210','DESPESA COM PESSOAL','FIXA','SAIDA'),
  ('210002','ENCARGOS RESCISORIOS','210','DESPESA COM PESSOAL','FIXA','SAIDA'),
  ('210003','SALARIOS','210','DESPESA COM PESSOAL','FIXA','SAIDA'),
  ('211001','BRINDES','211','DESPESAS COM VENDAS','VARIAVEL','SAIDA'),
  ('211002','FRETE CLIENTES','211','DESPESAS COM VENDAS','VARIAVEL','SAIDA'),
  ('211003','MARKETING','211','DESPESAS COM VENDAS','FIXA','SAIDA'),
  ('211004','VIAGENS COMERCIAIS','211','DESPESAS COM VENDAS','VARIAVEL','SAIDA'),
  ('211005','DESP DIRETA VENDA','211','DESPESAS COM VENDAS','VARIAVEL','SAIDA'),
  ('212001','EMPRESTIMO CONTRATADO','212','DESPESAS FINANCEIRAS','VARIAVEL','SAIDA'),
  ('212002','JUROS','212','DESPESAS FINANCEIRAS','VARIAVEL','SAIDA'),
  ('212003','PARC IMPOSTOS','212','DESPESAS FINANCEIRAS','VARIAVEL','SAIDA'),
  ('212004','TARIFAS','212','DESPESAS FINANCEIRAS','FIXA','SAIDA'),
  ('212005','FINIMP/CAMBIO','212','DESPESAS FINANCEIRAS','VARIAVEL','SAIDA'),
  ('212006','TARIFAS FINIMP/CAMBIO','212','DESPESAS FINANCEIRAS','VARIAVEL','SAIDA'),
  ('213001','IMPOSTOS ESTADUAIS','213','DESPESAS TRIBUTARIAS','FIXA','SAIDA'),
  ('213002','IMPOSTOS FEDERAIS','213','DESPESAS TRIBUTARIAS','FIXA','SAIDA'),
  ('213003','IMPOSTOS MUNICIPAIS','213','DESPESAS TRIBUTARIAS','FIXA','SAIDA'),
  ('214001','CDB','214','INVEST FINANCEIRO','VARIAVEL','SAIDA'),
  ('214002','CONSORCIO','214','INVEST FINANCEIRO','VARIAVEL','SAIDA'),
  ('214003','TITULO CAPITALIZACAO','214','INVEST FINANCEIRO','VARIAVEL','SAIDA'),
  ('215001','MELHORIAS','215','MELHORIAS','VARIAVEL','SAIDA'),
  ('216001','DESP ASSES IMPORT','216','PRODUTOS REVENDA','VARIAVEL','SAIDA'),
  ('216002','INSUMOS','216','PRODUTOS REVENDA','VARIAVEL','SAIDA'),
  ('216003','INTERNACIONAIS','216','PRODUTOS REVENDA','VARIAVEL','SAIDA'),
  ('216004','MAO DE OBRA IND','216','PRODUTOS REVENDA','VARIAVEL','SAIDA'),
  ('216005','NACIONAIS','216','PRODUTOS REVENDA','VARIAVEL','SAIDA'),
  ('216006','MANUT IND','216','PRODUTOS REVENDA','VARIAVEL','SAIDA'),
  ('217001','PROVISAO ESPECIAL','217','PROVISAO ESPECIAL','FIXA','SAIDA'),
  ('218001','PRO LABORE','218','RET DIRETORIA','FIXA','SAIDA'),
  ('218002','DL','218','RET DIRETORIA','VARIAVEL','SAIDA'),
  ('218003','AQ COTAS','218','RET DIRETORIA','VARIAVEL','SAIDA'),
  ('218004','ADL','218','RET DIRETORIA','VARIAVEL','SAIDA'),
  ('219001','EDIFICACOES','219','IMOBILIZADO','VARIAVEL','SAIDA'),
  ('219002','MAQ E EQUIPAM','219','IMOBILIZADO','VARIAVEL','SAIDA'),
  ('219003','MOVEIS E UTENSILIOS','219','IMOBILIZADO','VARIAVEL','SAIDA'),
  ('219004','VEICULO','219','IMOBILIZADO','VARIAVEL','SAIDA'),
  ('220001','SOFTWARE','220','INTANGIVEL','FIXA','SAIDA'),
  ('221001','CONTRIB SOB LUCRO','221','IMPOSTO SOBRE LUCRO','FIXA','SAIDA'),
  ('221002','IMP RENDA PJ','221','IMPOSTO SOBRE LUCRO','FIXA','SAIDA'),
  ('402010','SAIDA - MOVIMENTAÇAO ENTRE C','402','MOVIMENTACAO ENTRE CONTAS','VARIAVEL','SAIDA'),
  ('402011','ENTRADA - MOV ENTRE CONTAS','402','MOVIMENTACAO ENTRE CONTAS','VARIAVEL','SAIDA')
on conflict (codigo) do nothing;  -- não apaga o que já foi ajustado na página

insert into public.segmentos_guia(ordem,grupo,segmento,descricao,codigo,caf,detalhamento)
select * from (values
  (10,'DESPESAS ADMINISTRATIVAS','MANUTENCOES','CIVIS','208002','ADM','Reparos em alvenaria, revestimentos, pisos, pinturas, e intervenções estruturais no edifício'),
  (20,'DESPESAS ADMINISTRATIVAS','MANUTENCOES','EQUIP ELETRONICO','208002','ADM','Reparos em computadores, impressoras, tv e etc'),
  (30,'DESPESAS ADMINISTRATIVAS','MANUTENCOES','DIVERSOS','208002','ADM','Manutenção maquina lab'),
  (40,'DESPESAS ADMINISTRATIVAS','MANUTENCOES','AR COND','208002','ADM','Reparos e manutenções de ar condicionados'),
  (50,'DESPESAS ADMINISTRATIVAS','MANUTENCOES','ELETRICIDADE','208002','ADM','Manutenções da rede elétrica'),
  (60,'DESPESAS ADMINISTRATIVAS','MANUTENCOES','HIDRAULICA','208002','ADM','Manutenções da rede hidráulica'),
  (70,'DESPESAS ADMINISTRATIVAS','MANUTENCOES','ESTOQUE','208002','ADM','Manutenções de estantes do estoque'),
  (80,'DESPESAS ADMINISTRATIVAS','MANUTENCOES','MOVEIS E UTENSILIOS','208002','ADM','Reparos em cadeiras, mesas, cafeteira e etc'),
  (90,'DESPESAS ADMINISTRATIVAS','PREDIAL','ALUGUEL','208003','ADM',null),
  (100,'DESPESAS ADMINISTRATIVAS','PREDIAL','CONDOM','208003','ADM',null),
  (110,'DESPESAS ADMINISTRATIVAS','PREDIAL','ENERGIA','208003','ADM',null),
  (120,'DESPESAS ADMINISTRATIVAS','PREDIAL','INTERNET','208003','ADM',null),
  (130,'DESPESAS ADMINISTRATIVAS','PREDIAL','TELEFONE','208003','ADM',null),
  (140,'DESPESAS ADMINISTRATIVAS','SEGUROS','SEG VIDA','208004','FINANCEIRO',null),
  (150,'DESPESAS ADMINISTRATIVAS','SEGUROS','SEG VEICULAR','208004','FINANCEIRO',null),
  (160,'DESPESAS ADMINISTRATIVAS','SEGUROS','SEG PATRIM','208004','FINANCEIRO',null),
  (170,'DESPESAS ADMINISTRATIVAS','SERVICOS TOMADOS','ASSES JURIDICA','208005','ADM','Serviços Advocatícios'),
  (180,'DESPESAS ADMINISTRATIVAS','SERVICOS TOMADOS','ASSES CONTABIL','208005','ADM','Serviços Contábeis'),
  (190,'DESPESAS ADMINISTRATIVAS','SERVICOS TOMADOS','ASSES ORGANIZACIONAL','208005','ADM','Assessoria de Processos'),
  (200,'DESPESAS ADMINISTRATIVAS','SERVICOS TOMADOS','ASSES FINANCEIRA','208005','ADM',null),
  (210,'DESPESAS ADMINISTRATIVAS','SERVICOS TOMADOS','ASSES TRIBUTARIA','208005','ADM',null),
  (220,'DESPESAS ADMINISTRATIVAS','SERVICOS TOMADOS','ASSES TI','208005','ADM','Lucas Montarroio'),
  (230,'DESPESAS ADMINISTRATIVAS','SERVICOS TOMADOS','SINDICATO','208005','ADM','Taxas dos sindicatos'),
  (240,'DESPESAS ADMINISTRATIVAS','SERVICOS TOMADOS','LIMPEZA','208005','ADM','Serviço de limpeza'),
  (250,'DESPESAS ADMINISTRATIVAS','SERVICOS TOMADOS','DIVERSOS','208005','ADM','Serviços diversos'),
  (260,'DESPESAS ADMINISTRATIVAS','USO CONSUMO','COPA','208006','ADM','Café, açúcar, água, biscoitos, bolos e etc'),
  (270,'DESPESAS ADMINISTRATIVAS','USO CONSUMO','MAT LIMPEZA','208006','ADM','Compra de materiais de limpeza'),
  (280,'DESPESAS ADMINISTRATIVAS','USO CONSUMO','MAT ESCRITORIO','208006','ADM','Compra de canetas, protocolos, grampo, durex e etc'),
  (290,'DESPESAS ADMINISTRATIVAS','USO CONSUMO','FESTAS','208006','ADM','Comemorações em geral'),
  (300,'DESPESAS ADMINISTRATIVAS','USO CONSUMO','UTENSILIOS','208006','ADM','Compra de utensílios diversos'),
  (310,'DESPESAS ADMINISTRATIVAS','KIT DE UNIFORME','FARDAMENTO','208001','ADM','Blusa e calça'),
  (320,'DESPESAS ADMINISTRATIVAS','KIT DE UNIFORME','CRACHAS','208001','ADM','Crachás'),
  (330,'DESPESAS ADMINISTRATIVAS','KIT DE UNIFORME','EPI','208001','ADM','Capacete, colete, bota e etc'),
  (340,'DESPESAS COM LOGISTICA','COMBUSTIVEL','COMBUSTIVEL','209001','LOGISTICA',null),
  (350,'DESPESAS COM LOGISTICA','VIAGENS ADM','VIAGENS ADM','209005','ADM','Viagens para as unidades'),
  (360,'DESPESAS COM LOGISTICA','ESTACIONAMENTO','ESTACIONAMENTO','209002','LOGISTICA',null),
  (370,'DESPESAS COM LOGISTICA','FRETE REPOSICAO','FRETE REPOSICAO','209003','LOGISTICA',null),
  (380,'DESPESAS COM LOGISTICA','MANUTENCAO VEICULO','MANUT VEICULO','209004','LOGISTICA',null),
  (390,'DESPESAS COM PESSOAL','BENEFICIOS','FGTS','210001','ADM','Fundo de Garantia por Tempo de Serviço'),
  (400,'DESPESAS COM PESSOAL','BENEFICIOS','INSS','210001','ADM','Previdência Social'),
  (410,'DESPESAS COM PESSOAL','BENEFICIOS','SEGURO ACIDENTE','210001','ADM','Custeado pela empresa, garante assistência em caso de acidentes durante o trabalho.'),
  (420,'DESPESAS COM PESSOAL','BENEFICIOS','VALE TRANSPORTE','210001','POR SETOR','Cobre o deslocamento do colaborador de casa para o trabalho.'),
  (430,'DESPESAS COM PESSOAL','BENEFICIOS','FERIAS 13','210001','POR SETOR','Ref adicional de férias do décimo terceiro'),
  (440,'DESPESAS COM PESSOAL','BENEFICIOS','CURSOS / TREINAMENTOS','210001','POR SETOR','Benefício destinado ao desenvolvimento educacional do colaborador.'),
  (450,'DESPESAS COM PESSOAL','BENEFICIOS','VALE ALIMENTACAO','210001','ADM','Auxílio para despesas com alimentação.'),
  (460,'DESPESAS COM PESSOAL','BENEFICIOS','PLANO SAUDE','210001','POR SETOR SE INDIVIDUAL, OU ADM SE GERAL','Cobertura médica, hospitalar para o colaborador e, em alguns casos, seus dependentes.'),
  (470,'DESPESAS COM PESSOAL','BENEFICIOS','PLANO ODONTO','210001','POR SETOR SE INDIVIDUAL, OU ADM SE GERAL','Cobertura exclusiva para tratamentos dentários.'),
  (480,'DESPESAS COM PESSOAL','BENEFICIOS','SEGURO DE VIDA','210001','ADM','Benefício que garante uma indenização em caso de morte ou invalidez do colaborador.'),
  (490,'DESPESAS COM PESSOAL','BENEFICIOS','AUX CRECHE','210001','POR SETOR SE INDIVIDUAL, OU ADM SE GERAL','Para colaboradores com filhos pequenos.'),
  (500,'DESPESAS COM PESSOAL','BENEFICIOS','PL','210001','POR SETOR','Participação no Lucro da empresa'),
  (510,'DESPESAS COM PESSOAL','BENEFICIOS','AJUDA DE CUSTO','210001','POR SETOR','Para cobrir desp como transporte, moradia ou deslocamento temporário.'),
  (520,'DESPESAS COM PESSOAL','BENEFICIOS','AUX HOME','210001','POR SETOR','Ajuda para cobrir despesas de trabalho remoto (energia, internet, etc.).'),
  (530,'DESPESAS COM PESSOAL','BENEFICIOS','BONUS','210001','POR SETOR','Pagam extra por desempenho, metas.'),
  (540,'DESPESAS COM PESSOAL','ENCARGOS RESCISORIOS','RESC - SALARIO','210002','POR SETOR',null),
  (550,'DESPESAS COM PESSOAL','ENCARGOS RESCISORIOS','RESC - FGTS','210002','POR SETOR',null),
  (560,'DESPESAS COM PESSOAL','ENCARGOS RESCISORIOS','RESC - FÉRIAS','210002','POR SETOR',null),
  (570,'DESPESAS COM PESSOAL','ENCARGOS RESCISORIOS','RESC - AVISO PREVIO IND','210002','POR SETOR',null),
  (580,'DESPESAS COM PESSOAL','ENCARGOS RESCISORIOS','RESC - 13 PROP','210002','POR SETOR',null),
  (590,'DESPESAS COM PESSOAL','SALARIOS','SALARIO','210003','POR SETOR','Salário e adiantamento de salário'),
  (600,'DESPESAS COM PESSOAL','SALARIOS','DECIMO TERCEIRO','210003','POR SETOR',null),
  (610,'DESPESAS COM PESSOAL','SALARIOS','HORA EXTRA','210003','POR SETOR',null),
  (620,'DESPESAS COM PESSOAL','SALARIOS','COMISSAO','210003','POR SETOR','Percentual pago ao colaborador com base nas vendas ou metas atingidas.'),
  (630,'DESPESAS COM PESSOAL','SALARIOS','FERIAS','210003','POR SETOR',null),
  (640,'DESPESAS COM PESSOAL','SALARIOS','ADICIONAIS','210003','POR SETOR','Adicionais de Insalubridade, periculosidade, noturno.'),
  (650,'DESPESAS COM VENDAS','VIAGENS COMERCIAIS','VIAGENS COMERCIAIS','211004','COMERCIAL','Viagens para capitação de clientes'),
  (660,'DESPESAS COM VENDAS','FRETE CLIENTES','FRETE CLIENTES','211002','COMERCIAL','Frete para envio a clientes'),
  (670,'DESPESAS COM VENDAS','BRINDES','BRINDES CLIENTES','211001','COMERCIAL','Brindes para clientes'),
  (680,'DESPESAS COM VENDAS','MARKETING','ANUNCIOS','211003','COMERCIAL','Propagandas de Facebook'),
  (690,'DESPESAS COM VENDAS','MARKETING','EVENTOS','211003','COMERCIAL','Ref eventos como Fenóptica, convenção e etc'),
  (700,'DESPESAS COM VENDAS','MARKETING','IMPRESSOES','211003','COMERCIAL',null),
  (710,'DESPESAS COM VENDAS','DESPESA DIRETA COM VENDAS','CERTIFICADO','211005','COMERCIAL',null),
  (720,'DESPESAS COM VENDAS','DESPESA DIRETA COM VENDAS','SACOLAS','211005','COMERCIAL',null),
  (730,'DESPESAS COM VENDAS','DESPESA DIRETA COM VENDAS','ADESIVOS','211005','COMERCIAL',null),
  (740,'DESPESAS COM VENDAS','DESPESA DIRETA COM VENDAS','CAIXA DE LENTES','211005','COMERCIAL',null),
  (750,'DESPESAS COM VENDAS','DESPESA DIRETA COM VENDAS','LIGAS','211005','COMERCIAL',null),
  (760,'DESPESAS FINANCEIRAS','EMPRESTIMO CONTRATADO','EMPRESTIMO ITAU','212001','FINANCEIRO',null),
  (770,'DESPESAS FINANCEIRAS','EMPRESTIMO CONTRATADO','EMPRESTIMO BRAD','212001','FINANCEIRO',null),
  (780,'DESPESAS FINANCEIRAS','EMPRESTIMO CONTRATADO','EMPRESTIMO BB','212001','FINANCEIRO',null),
  (790,'DESPESAS FINANCEIRAS','JUROS','JUROS','212002','FINANCEIRO','Ref a multas e juros por atrasos de pagamentos'),
  (800,'DESPESAS FINANCEIRAS','PARC IMPOSTOS','PARC IMPOSTOS','212003','FINANCEIRO',null),
  (810,'DESPESAS FINANCEIRAS','TARIFAS','TARIFA BANC','212004','FINANCEIRO',null),
  (820,'DESPESAS FINANCEIRAS','TARIFAS','TARIFA CARTAO','212004','FINANCEIRO',null),
  (830,'DESPESAS FINANCEIRAS','TARIFAS','MULTA DE TRANSITO','212004','FINANCEIRO',null),
  (840,'DESPESAS TRIBUTARIAS','IMPOSTOS ESTADUAIS','ICMS MENSAL','213001','FINANCEIRO',null),
  (850,'DESPESAS TRIBUTARIAS','IMPOSTOS ESTADUAIS','ICMS ANTEC','213001','FINANCEIRO',null),
  (860,'DESPESAS TRIBUTARIAS','IMPOSTOS FEDERAIS','COFINS','213002','FINANCEIRO',null),
  (870,'DESPESAS TRIBUTARIAS','IMPOSTOS FEDERAIS','PIS','213002','FINANCEIRO',null),
  (880,'DESPESAS TRIBUTARIAS','IMPOSTOS FEDERAIS','SIMPLES NACIONAL','213002','FINANCEIRO',null),
  (890,'DESPESAS TRIBUTARIAS','IMPOSTOS MUNICIPAIS','IPTU','213003','FINANCEIRO','Imposto predial'),
  (900,'DESPESAS TRIBUTARIAS','IMPOSTOS ESTADUAIS','IPVA','213001','FINANCEIRO','Imposto sobre veículos'),
  (910,'DESPESAS TRIBUTARIAS','IMPOSTOS MUNICIPAIS','LICENCA','213003','FINANCEIRO','Tx de licença de funcionamento, Vigilância sanitária, Fiscalização de anúncios'),
  (920,'DESPESAS TRIBUTARIAS','IMPOSTOS MUNICIPAIS','SERV PUBLICO','213003','FINANCEIRO','Tx de lixo, Iluminação, esgoto e saneamento'),
  (930,'DESPESAS TRIBUTARIAS','IMPOSTOS MUNICIPAIS','TAXA AMBIENTAL','213003','FINANCEIRO','Licenciamento Ambiental'),
  (940,'DESPESAS TRIBUTARIAS','IMPOSTOS MUNICIPAIS','TAXA CONSTRUCAO','213003','FINANCEIRO','Licença para construções, manutenção predial, demolição.'),
  (950,'IMOBILIZADO','EDIFICACOES','REFORMA','219001','FINANCEIRO','Reformas de fundações, adequação elétrica e hidráulica, reforço e manut estrutural'),
  (960,'IMOBILIZADO','EDIFICACOES','EXPANSAO','219001','FINANCEIRO','Construção de novas áreas (andares, blocos).
 Modificação de layout interno.'),
  (970,'IMOBILIZADO','EDIFICACOES','SUSTENTABILIDADE','219001','FINANCEIRO','Instalação de painéis solares e sistemas de eficiência energética. Sistemas de reuso de água.'),
  (980,'IMOBILIZADO','EDIFICACOES','SEGURANCA','219001','FINANCEIRO','Sistemas de combate a incêndio (sprinklers, extintores). Monitoramento e controle de acesso.'),
  (990,'IMOBILIZADO','EDIFICACOES','MANUTENCAO','219001','FINANCEIRO','Pintura e revestimento. Impermeabilização e reparos gerais.'),
  (1000,'IMOBILIZADO','EDIFICACOES','TECNOLOGIA','219001','FINANCEIRO','Automação predial. Redes de comunicação (cabeamento, Wi-Fi).'),
  (1010,'IMOBILIZADO','EDIFICACOES','CONFORTO / ACESSIBILIDADE','219001','FINANCEIRO','Climatização. Paisagismo e decoração. Adequações para acessibilidade (rampas, elevadores adaptados).'),
  (1020,'IMOBILIZADO','MAQUINAS E EQUIPAMENTOS','COMPRA EQUIP ELETR','219002','FINANCEIRO','Compra de computadores, monitores, teclados, mouses e outros periféricos. Aquisição de impressoras, leitores de códigos de barras e scanners.'),
  (1030,'IMOBILIZADO','MAQUINAS E EQUIPAMENTOS','COMPRA MAQ IND','219002','FINANCEIRO','Compra de maquinário industrial (laboratório)'),
  (1040,'IMOBILIZADO','MAQUINAS E EQUIPAMENTOS','ATUALIZACAO TECNOLOGICA','219002','FINANCEIRO','Upgrade de hardware (memória RAM, processadores) em computadores para aumentar o desempenho. Atualização de softwares e sistemas operacionais para garantir a eficiência e segurança.'),
  (1050,'IMOBILIZADO','MOVEIS','MOVEIS','219003','FINANCEIRO','Compra de móveis'),
  (1060,'IMOBILIZADO','VEICULO','COMPRA VEICULO','219004','FINANCEIRO',null),
  (1070,'IMPOSTO SOBRE LUCRO','CONTRIBUICAO SOBRE LUCRO','CSLL','221001','FINANCEIRO','Contribuição Social sobre o Lucro Líquido'),
  (1080,'IMPOSTO SOBRE LUCRO','IMP RENDA PJ','IRPJ','221002','FINANCEIRO','Imposto de Renda de Pessoa Jurídica'),
  (1090,'INTANGIVEL','SOFTWARE','CANVA','220001','COMERCIAL','Edição de imagens'),
  (1100,'INTANGIVEL','SOFTWARE','CAPCUT','220001','COMERCIAL','Editor de vídeos'),
  (1110,'INTANGIVEL','SOFTWARE','BITRIX','220001','ADM','Gestão geral'),
  (1120,'INTANGIVEL','SOFTWARE','SENHAS','220001','COMERCIAL','Senhas no atendimento'),
  (1130,'INTANGIVEL','SOFTWARE','MLABS','220001','COMERCIAL','Gestão de redes sociais'),
  (1140,'INTANGIVEL','SOFTWARE','MAILER LITE','220001','COMERCIAL','Envio de e-mails e sms'),
  (1150,'INTANGIVEL','SOFTWARE','MEMBERKIT','220001','COMERCIAL','Área de membros para clientes Goldmix'),
  (1160,'INTANGIVEL','SOFTWARE','NOUSTEC','220001','ADM','Servidor'),
  (1170,'INTANGIVEL','SOFTWARE','WHATSAPP','220001','COMERCIAL','Sistema de Whatsapp, contato com clientes'),
  (1180,'INTANGIVEL','SOFTWARE','VOLPE','220001','ADM','Sistema Adm Volpe'),
  (1190,'INTANGIVEL','SOFTWARE','GENYO','220001','ADM','Sistema de Ponto dos colaboradores'),
  (1200,'INVEST FINANCEIRO','CONSORCIO','CONSORCIO','214002','FINANCEIRO',null),
  (1210,'INVEST FINANCEIRO','TITULO DE CAPITALIZAÇAO','TITULO DE CAPITALIZAÇAO','214003','FINANCEIRO',null),
  (1220,'INVEST FINANCEIRO','CDB','CDB','214001','FINANCEIRO',null),
  (1230,'MELHORIAS','MELHORIAS','MELHORIAS','215001','COMERCIAL','Ref pagam de Merc para Revenda'),
  (1240,'PRODUTOS PARA REVENDA','DESP ASSES IMPORTACAO','IMPORT','216001','COMERCIAL','Despesas de Importações, Numerários e etc'),
  (1250,'PRODUTOS PARA REVENDA','INTERNACIONAIS','MERC REV','216003','COMERCIAL','Pagamentos de Merc Importadas'),
  (1260,'PRODUTOS PARA REVENDA','NACIONAIS','QUIT DIV - MERC REV','216005','COMERCIAL','Ref a pagam de Dívidas entre Unidades'),
  (1270,'PRODUTOS PARA REVENDA','NACIONAIS','MERC REV','216005','COMERCIAL','Pagamentos de Merc Nacionais'),
  (1280,'PRODUTOS PARA REVENDA','INSUMOS','MAT LAB','216002','COMERCIAL','Insumos em prod e venda de Lentes'),
  (1290,'PRODUTOS PARA REVENDA','MAO DE OBRA INDIRETA','SERV SURF','216004','COMERCIAL','Serv de surfasagem / montagem de terceiros'),
  (1300,'PRODUTOS PARA REVENDA','MAO DE OBRA INDIRETA','TRATAMENTO AR','216004','COMERCIAL',null),
  (1310,'PROVISAO ESPECIAL','PROVISAO ESPECIAL','PROVISAO ESPECIAL','217001','FINANCEIRO','Ref retirada de Lucro dos Sócios'),
  (1320,'RETIRADA DIRETORIA','PROLABORE','PROLABORE','218001','FINANCEIRO','Salario dos Sócios')
) v(ordem,grupo,segmento,descricao,codigo,caf,detalhamento)
where not exists (select 1 from public.segmentos_guia);  -- só na 1ª vez

insert into public.segmentos_insumos_lab(ordem,descricao,centro_custo,percentual)
select * from (values
  (10,'ALCOOL ISOPROPILICO 5L','L-INS',null),
  (20,'ANTI-ESPUMANTE','L-SUR',null),
  (30,'BLOCKING PAD','L-INS',null),
  (40,'BOBINA PRETA DE IMPRESSORA TERMICA','L-SUR',null),
  (50,'CERTIFICADO PVC','L-SUR',null),
  (60,'DIAMANTE REAFIADO 1X','L-SUR',null),
  (70,'DIAMANTE REAFIADO 2X','L-SUR',null),
  (80,'Ferramentas para tornear - Ingrave','L-SUR',null),
  (90,'Ferramentas para tornear - Ponta diamantada','L-SUR',null),
  (100,'FITA AZUL DE PROTEÇÃO DE LENTE C/FORRO 35M','L-SUR',null),
  (110,'FRESA','L-SUR',null),
  (120,'LIQUIDO POLIDOR POLY-PRO','L-SUR',null),
  (130,'OLEO REFRIGERADOR ORBIT LH305 PLUS','L-SUR',null),
  (140,'PAD EXTENDED RANGE','L-SUR',null),
  (150,'PAD HIGH LUSTER','L-SUR',null),
  (160,'PAPEL A4 CALCULO','L-INS',80.0),
  (170,'PAPEL A4 PEDIDO','L-INS',20.0),
  (180,'PAPEL INTERFOLHADO','L-INS',null),
  (190,'PCD','L-SUR',null),
  (200,'PLASTICO EMBALAGEM','L-INS',null),
  (210,'VERNIZ UV - XBT','L-SUR',null),
  (220,'CERTIFICADO PAPEL','L-MON',null)
) v(ordem,descricao,centro_custo,percentual)
where not exists (select 1 from public.segmentos_insumos_lab);

insert into public.segmentos_rateios(item,p_for,p_bel,p_nat,p_lab)
select * from (values
  ('NOUSTEC - SERVIDOR',70,20,10,0),
  ('DIVERSOS - WELLHUB',60,10,10,10)
) v(item,p_for,p_bel,p_nat,p_lab)
where not exists (select 1 from public.segmentos_rateios);
