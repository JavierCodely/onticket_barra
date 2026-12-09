// Punto de entrada de la Edge Function admin-reset-password.
// Clave publicable para actuar como quien llama (can_manage_club con su JWT);
// clave secreta para leer users y cambiar la contrasena en Supabase Auth.
import { createClient } from "npm:@supabase/supabase-js@2.49.4"
import { claveSupabase } from "../_shared/db.ts"
import { crearHandler, type Persona } from "./handler.ts"

const URL_SUPABASE = Deno.env.get("SUPABASE_URL") ?? ""
const CLAVE_PUBLICABLE = claveSupabase("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_PUBLISHABLE_KEY")
const CLAVE_SECRETA = claveSupabase("SUPABASE_SECRET_KEYS", "SUPABASE_SECRET_KEY")

const admin = createClient(URL_SUPABASE, CLAVE_SECRETA, {
  auth: { persistSession: false, autoRefreshToken: false },
})

function comoLlamante(token: string) {
  return createClient(URL_SUPABASE, CLAVE_PUBLICABLE, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

const handler = crearHandler({
  usuarioDelToken: async (token) => {
    const { data, error } = await admin.auth.getUser(token)
    return error || !data.user ? null : data.user.id
  },
  puedeGestionarClub: async (token, clubId) => {
    const { data, error } = await comoLlamante(token).rpc("can_manage_club", { p_club_id: clubId })
    return !error && data === true
  },
  actorDelLlamante: async (authUserId, clubId) => {
    const { data: adminFila } = await admin
      .from("platform_admins")
      .select("id")
      .eq("auth_user_id", authUserId)
      .eq("active", true)
      .is("deleted_at", null)
      .maybeSingle()
    if (adminFila) return { actor_type: "platform_admin", actor_id: adminFila.id }
    const { data: usuario } = await admin
      .from("users")
      .select("id")
      .eq("auth_user_id", authUserId)
      .eq("club_id", clubId)
      .eq("role", "club_admin")
      .eq("active", true)
      .is("deleted_at", null)
      .maybeSingle()
    return usuario ? { actor_type: "user", actor_id: usuario.id } : null
  },
  obtenerPersona: async (clubId, userId) => {
    const { data } = await admin
      .from("users")
      .select("id, role, auth_user_id")
      .eq("id", userId)
      .eq("club_id", clubId)
      .is("deleted_at", null)
      .maybeSingle()
    return (data as Persona | null) ?? null
  },
  cambiarPassword: async (authUserId, password) => {
    const { error } = await admin.auth.admin.updateUserById(authUserId, { password })
    if (!error) return {}
    const code = (error as { code?: string }).code ?? String(error.status ?? "")
    return { error: { code, message: "", debil: code === "weak_password" } }
  },
  auditar: async (entrada) => {
    const { error } = await admin.from("audit_log").insert(entrada)
    return error ? { error: { code: error.code ?? "", message: error.message } } : {}
  },
  origenPanel: Deno.env.get("PANEL_ORIGIN"),
})

Deno.serve(handler)
