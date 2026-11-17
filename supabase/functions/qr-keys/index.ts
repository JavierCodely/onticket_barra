// Punto de entrada de qr-keys. Autoriza con supabase-js (JWT de quien
// llama) y escribe con Postgres directo como service_role, porque
// private.qr_key_install no esta en la Data API.
import { createClient } from "npm:@supabase/supabase-js@2.49.4"
import { claveSupabase, conectar, variable } from "../_shared/db.ts"
import { generarParDeLlaves } from "../_shared/llaves_qr.ts"
import { cajasActivas, instalar } from "./consultas.ts"
import { crearHandler } from "./handler.ts"

const URL_SUPABASE = variable("SUPABASE_URL")
const CLAVE_PUBLICABLE = claveSupabase("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_PUBLISHABLE_KEY")
const CLAVE_SECRETA = claveSupabase("SUPABASE_SECRET_KEYS", "SUPABASE_SECRET_KEY")
const base = conectar(variable("SUPABASE_DB_URL"))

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
  cajasActivas: (clubId) => cajasActivas(base, clubId),
  generar: generarParDeLlaves,
  instalar: (clubId, proposito, cajaId, par, rotar, actor) =>
    instalar(base, clubId, proposito, cajaId, par, rotar, actor),
  origen: Deno.env.get("PANEL_ORIGIN"),
})

Deno.serve(handler)
