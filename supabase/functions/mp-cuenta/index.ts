// Punto de entrada de mp-cuenta: sesion del panel (Supabase Auth) y
// Postgres directo como service_role (Vault por private.mp_account_install).
import { createClient } from "npm:@supabase/supabase-js@2.49.4"
import { claveSupabase, conectar, variable } from "../_shared/db.ts"
import { clienteMP } from "../_shared/mercadopago.ts"
import { credenciales } from "../caja-online/consultas.ts"
import { actorDe, cajaDelClub, codigoDeOtraCaja, desconectar, instalar } from "./consultas.ts"
import { crearHandler } from "./handler.ts"

const URL_SUPABASE = variable("SUPABASE_URL")
const base = conectar(variable("SUPABASE_DB_URL"))
const auth = createClient(URL_SUPABASE, claveSupabase("SUPABASE_SECRET_KEYS", "SUPABASE_SECRET_KEY"), {
  auth: { persistSession: false, autoRefreshToken: false },
})

Deno.serve(
  crearHandler({
    usuarioDelToken: async (token) => {
      const { data, error } = await auth.auth.getUser(token)
      return error || !data.user ? null : data.user.id
    },
    actor: (authUserId, clubId) => actorDe(base, authUserId, clubId),
    mp: (token) => clienteMP(token),
    instalar: (clubId, cuenta, accessToken, secreto, actor) => instalar(base, clubId, cuenta, accessToken, secreto, actor),
    desconectar: (clubId, actor) => desconectar(base, clubId, actor),
    tokenDelClub: async (clubId) => (await credenciales(base, clubId))?.token ?? null,
    caja: (clubId, cajaId) => cajaDelClub(base, clubId, cajaId),
    codigoDeOtraCaja: (codigo, cajaId) => codigoDeOtraCaja(base, codigo, cajaId),
    urlWebhook: (clubId) => `${URL_SUPABASE}/functions/v1/mp-webhook?club=${clubId}`,
    origen: Deno.env.get("PANEL_ORIGIN"),
  }),
)
