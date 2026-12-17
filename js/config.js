// Endereço e chave PÚBLICA do Supabase (feita para ficar no navegador).
// A proteção dos dados está nas regras (RLS) do banco: sem login e sem permissão, nada é entregue.
export const SUPABASE_URL = "https://cvvyncwkldfymbvqkrla.supabase.co";
export const SUPABASE_KEY = "sb_publishable_XKivbBctHLMe2dVVLCMcEA_ALZYbQD-";

export const EMP = [["FOR", "GOLDMIX FORTALEZA"], ["BEL", "GOLDMIX BELEM"], ["NAT", "GOLDMIX NATAL"], ["LAB", "LAB NEXT"]];
export const BCO = ["Itaú", "Bradesco", "Inter", "BNB", "Caixa interno"];
export const CARD = { AM: "CT AM 7422", C2: "CT ELO 7125", CB: "CT ANT 6979", CI: "CT INTER 9301", CM: "CT ANT MARCELO", CR: "CT VISA 7287" }; // nomes iguais ao cadastro de Documentos do Volpe
export const PESSOAL = "DESPESA COM PESSOAL";
export const IMP = ["DESPESAS TRIBUTARIAS", "IMPOSTO SOBRE LUCRO"];
export const MODULOS = [["resumo", "Resumo da diretoria (tela inicial)"], ["pagamentos", "Pagamentos do dia"], ["contas", "Contas a pagar"], ["receber", "Contas a receber · Cobrança"], ["fluxo", "Fluxo de caixa"], ["endiv", "Endividamento"], ["fechamento", "Fechamento"], ["dre", "DRE"], ["segmentos", "Segmentos (Ver = consulta o guia · Ver e lançar = edita guia e fixas/variáveis)"], ["atendimento", "Atendimento (lab)"], ["cobranca", "Cobrança (lab)"], ["comentarios", "Comentários (executar pedidos dos diretores)"], ["sugestoes", "Sugestões"], ["os_aprovar", "OS · Aprovar solicitações (vê as OS de todos)"], ["solicitacoes", "OS · Solicitações – só financeiro (vê as OS de todos)"], ["vouchers", "OS · Vouchers – só financeiro (vê os de todos)"], ["caixa", "OS · Caixa – só financeiro (vê todos os caixas)"], ["prestacao", "OS · Prestação de contas – só financeiro"], ["fiscal", "Fiscal · Emissão de NF e cupom"], ["fiscal_apuracao", "Fiscal · Apuração de impostos (só financeiro)"], ["credito", "Análise de crédito (Ver = abre e acompanha as próprias · Ver e lançar = financeiro)"], ["boletos_sol", "Solicitação de boletos (Ver = pede e acompanha as próprias · Ver e lançar = financeiro gera)"], ["projetos", "Projetos (Ver = acompanha · Ver e lançar = cadastra projetos)"], ["projetos_aprovar", "Projetos · Aprovar (só diretores)"], ["atividades", "Atividades do financeiro (financeiro e diretores)"]];
// Toda página nova precisa de um módulo próprio aqui (e em supabase/: insert into modulos + regras de leitura).
