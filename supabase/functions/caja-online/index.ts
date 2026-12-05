// Punto de entrada de caja-online: sesion de Supabase Auth, Postgres directo
// como service_role (funciones de private) y la API de Mercado Pago con el
// Access Token del club (de Vault; nunca se loguea ni se devuelve).
import { createClient } from "npm:@supabase/supabase-js@2.49.4"
import { claveSupabase, conectar, variable } from "../_shared/db.ts"
import { clienteMP } from "../_shared/mercadopago.ts"
import * as sql from "./consultas.ts"
import { crearHandler } from "./handler.ts"

const base = conectar(variable("SUPABASE_DB_URL"))
const auth = createClient(variable("SUPABASE_URL"), claveSupabase("SUPABASE_SECRET_KEYS", "SUPABASE_SECRET_KEY"), {
  auth: { persistSession: false, autoRefreshToken: false },
})

Deno.serve(
  crearHandler({
    usuarioDelToken: async (token) => {
      const { data, error } = await auth.auth.getUser(token)
      return error || !data.user ? null : data.user.id
    },
    cajero: (authUserId) => sql.cajeroDe(base, authUserId),
    contexto: (c) => sql.contexto(base, c),
    cotizar: (c, items, rrpp) => sql.cotizar(base, c, items, rrpp),
    crearCobro: (c, id, items, efectivo, rrpp) => sql.crearCobro(base, c, id, items, efectivo, rrpp),
    leerCobro: (c, id) => sql.leerCobro(base, c.clubId, id, c.userId),
    adjuntarOrden: (c, id, orden, qr) => sql.adjuntarOrden(base, c, id, orden, qr),
    aplicarOrden: (clubId, orden) => sql.aplicarOrden(base, clubId, orden),
    cancelarCobro: (c, id) => sql.cancelarCobro(base, c, id),
    cobros: (c) => sql.cobrosDeLaNoche(base, c),
    tokenMP: async (clubId) => (await sql.credenciales(base, clubId))?.token ?? null,
    mp: (token) => clienteMP(token),
    origen: Deno.env.get("PANEL_ORIGIN"),
  }),
)
