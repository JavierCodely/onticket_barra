// Punto de entrada de la Edge Function admin-reset-pin.
// Clave publicable para actuar como quien llama (can_manage_club con su JWT);
// clave secreta solo para escribir en users, que el panel no puede. bcrypt
// con el mismo costo que el alta (admin-create-user).
import { createClient } from "npm:@supabase/supabase-js@2.49.4"
import bcrypt from "npm:bcryptjs@2.4.3"
import { crearHandler, type Persona } from "./handler.ts"

function clave(variableJson: string, variableSimple: string): string {
  const crudo = Deno.env.get(variableJson)
  if (crudo) {
    const porNombre = JSON.parse(crudo) as Record<string, string>
    if (porNombre.default) return porNombre.default
  }
  const simple = Deno.env.get(variableSimple)
  if (simple) return simple
  throw new Error(`Falta la variable ${variableJson} o ${variableSimple}`)
}

const URL_SUPABASE = Deno.env.get("SUPABASE_URL") ?? ""
const CLAVE_PUBLICABLE = clave("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_PUBLISHABLE_KEY")
const CLAVE_SECRETA = clave("SUPABASE_SECRET_KEYS", "SUPABASE_SECRET_KEY")
const COSTO_BCRYPT = 10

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
      .select("id, role, locked_until")
      .eq("id", userId)
      .eq("club_id", clubId)
      .is("deleted_at", null)
      .maybeSingle()
    return (data as Persona | null) ?? null
  },
  hashPin: (pin) => bcrypt.hash(pin, COSTO_BCRYPT),
  guardarPin: async (clubId, userId, datos) => {
    const { error } = await admin.from("users").update(datos).eq("id", userId).eq("club_id", clubId)
    return error ? { error: { code: error.code ?? "", message: error.message } } : {}
  },
  auditar: async (entrada) => {
    const { error } = await admin.from("audit_log").insert(entrada)
    return error ? { error: { code: error.code ?? "", message: error.message } } : {}
  },
  ahora: () => new Date(),
  origenPanel: Deno.env.get("PANEL_ORIGIN"),
})

Deno.serve(handler)
