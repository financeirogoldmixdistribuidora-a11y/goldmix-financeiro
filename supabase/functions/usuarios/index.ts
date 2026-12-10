// Função "usuarios": só administradores do sistema podem chamar.
// acoes: criar {nome,email,senha} | senha {id,senha} | ativo {id,ativo} | editar {id,nome,email}
import { createClient } from "npm:@supabase/supabase-js@2";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const resp = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = Deno.env.get("SUPABASE_URL")!, srv = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(url, srv, { auth: { persistSession: false } });
  const jwt = (req.headers.get("Authorization") || "").replace("Bearer ", "");
  const { data: u } = await admin.auth.getUser(jwt);
  if (!u?.user) return resp({ erro: "Faça login novamente." }, 401);
  const { data: me } = await admin.from("usuarios").select("admin,ativo").eq("id", u.user.id).maybeSingle();
  if (!me?.admin || !me?.ativo) return resp({ erro: "Somente administradores." }, 403);
  const b = await req.json().catch(() => ({}));
  const senhaOk = (s: string) => typeof s === "string" && s.length >= 8;
  if (b.acao === "criar") {
    const email = String(b.email || "").trim().toLowerCase(), nome = String(b.nome || "").trim();
    if (!email.includes("@") || !nome) return resp({ erro: "Informe nome e e-mail." }, 400);
    if (!senhaOk(b.senha)) return resp({ erro: "A senha provisória precisa de 8 caracteres ou mais." }, 400);
    const { data, error } = await admin.auth.admin.createUser({ email, password: b.senha, email_confirm: true, user_metadata: { nome } });
    if (error) return resp({ erro: error.message.includes("already") ? "Já existe um usuário com este e-mail." : error.message }, 400);
    const { error: e2 } = await admin.from("usuarios").insert({ id: data.user.id, nome, email, admin: !!b.admin, trocar_senha: true });
    if (e2) return resp({ erro: e2.message }, 400);
    return resp({ ok: true, id: data.user.id });
  }
  if (b.acao === "senha") {
    if (!senhaOk(b.senha)) return resp({ erro: "A senha provisória precisa de 8 caracteres ou mais." }, 400);
    const { error } = await admin.auth.admin.updateUserById(b.id, { password: b.senha });
    if (error) return resp({ erro: error.message }, 400);
    await admin.from("usuarios").update({ trocar_senha: true }).eq("id", b.id);
    return resp({ ok: true });
  }
  if (b.acao === "editar") {
    const email = String(b.email || "").trim().toLowerCase(), nome = String(b.nome || "").trim();
    if (!b.id || !email.includes("@") || !nome) return resp({ erro: "Informe nome e e-mail." }, 400);
    const { error } = await admin.auth.admin.updateUserById(b.id, { email, email_confirm: true, user_metadata: { nome } });
    if (error) return resp({ erro: /already|exists|registered/i.test(error.message) ? "Já existe um usuário com este e-mail." : error.message }, 400);
    const { error: e2 } = await admin.from("usuarios").update({ nome, email }).eq("id", b.id);
    if (e2) return resp({ erro: e2.message }, 400);
    return resp({ ok: true });
  }
  if (b.acao === "ativo") {
    if (b.id === u.user.id) return resp({ erro: "Você não pode desativar a si mesma." }, 400);
    await admin.from("usuarios").update({ ativo: !!b.ativo }).eq("id", b.id);
    await admin.auth.admin.updateUserById(b.id, { ban_duration: b.ativo ? "none" : "876000h" });
    return resp({ ok: true });
  }
  return resp({ erro: "Ação desconhecida." }, 400);
});
