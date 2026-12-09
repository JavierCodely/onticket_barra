// Punto de entrada de pedidos: sesion de Supabase Auth y Postgres directo
// como service_role (funciones de private).
import { createClient } from "npm:@supabase/supabase-js@2.49.4"
import { claveSupabase, conectar, variable } from "../_shared/db.ts"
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
    atiende: (authUserId) => sql.atiendeDe(base, authUserId),
    noche: (a) => sql.noche(base, a),
    pedidos: (a) => sql.pedidos(base, a),
    entregar: (a, venta) => sql.entregar(base, a, venta),
    origen: Deno.env.get("PANEL_ORIGIN"),
  }),
)
