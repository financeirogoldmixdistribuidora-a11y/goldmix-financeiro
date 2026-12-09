// Endereço e chave PÚBLICA do Supabase (feita para ficar no navegador).
// A proteção dos dados está nas regras (RLS) do banco: sem login e sem permissão, nada é entregue.
export const SUPABASE_URL = "https://cvvyncwkldfymbvqkrla.supabase.co";
export const SUPABASE_KEY = "sb_publishable_XKivbBctHLMe2dVVLCMcEA_ALZYbQD-";

export const EMP = [["FOR", "GOLDMIX FORTALEZA"], ["BEL", "GOLDMIX BELEM"], ["NAT", "GOLDMIX NATAL"], ["LAB", "LAB NEXT"]];
export const BCO = ["Itaú", "Bradesco", "Inter", "Caixa interno"];
export const CARD = { AM: "AMERICAN EXPRES", C2: "ELO FILIAL", CB: "CT BRAD", CI: "CARTAO INTER", CM: "CARTAO MATRIZ", CR: "VISA FILIAL" };
export const PESSOAL = "DESPESA COM PESSOAL";
export const IMP = ["DESPESAS TRIBUTARIAS", "IMPOSTO SOBRE LUCRO"];
export const MODULOS = [["pagamentos", "Pagamentos do dia"], ["contas", "Contas a pagar"], ["fluxo", "Fluxo de caixa"], ["endiv", "Endividamento"], ["fechamento", "Fechamento"], ["dre", "DRE"], ["sugestoes", "Sugestões"]];
// Toda página nova precisa de um módulo próprio aqui (e em supabase/: insert into modulos + regras de leitura).
