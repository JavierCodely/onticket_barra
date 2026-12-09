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

// Access Token por club en memoria 60 s: cada cobro lo pide (a la vez que
// crea el cobro) y asi no descifra Vault en cada venta. Solo se guarda un
// token encontrado: recien conectada la cuenta, se ve al instante. Reemplazar
// o desconectar la cuenta tarda como mucho 60 s en verse aca; una orden de
// la cuenta vieja no se aplica (regla 57: la cuenta tiene que coincidir).
const CACHE_MS = 60_000
const CACHE_MAX = 500
const tokens = new Map<string, { hasta: number; token: string }>()

async function tokenDelClub(clubId: string): Promise<string | null> {
  const ahora = Date.now()
  const guardado = tokens.get(clubId)
  if (guardado && guardado.hasta > ahora) return guardado.token
  const token = (await sql.credenciales(base, clubId))?.token ?? null
  if (token) {
    if (tokens.size >= CACHE_MAX) tokens.clear()
    tokens.set(clubId, { hasta: ahora + CACHE_MS, token })
  } else {
    tokens.delete(clubId)
  }
  return token
}

Deno.serve(
  crearHandler({
    usuarioDelToken: async (token) => {
      const { data, error } = await auth.auth.getUser(token)
      return error || !data.user ? null : data.user.id
    },
    cajero: (authUserId) => sql.cajeroDe(base, authUserId),
    contexto: (c) => sql.contexto(base, c),
    cotizar: (c, items, rrpp, reserva) => sql.cotizar(base, c, items, rrpp, reserva),
    crearCobro: (c, id, items, efectivo, rrpp, movil, pagaCon) =>
      sql.crearCobro(base, c, id, items, efectivo, rrpp, movil, pagaCon),
    leerCobro: (c, id) => sql.leerCobro(base, c.clubId, id, c.userId),
    adjuntarOrden: (c, id, orden, qr) => sql.adjuntarOrden(base, c, id, orden, qr),
    aplicarOrden: (clubId, orden) => sql.aplicarOrden(base, clubId, orden),
    cancelarCobro: (c, id) => sql.cancelarCobro(base, c, id),
    cobros: (c) => sql.cobrosDeLaNoche(base, c),
    mesas: (c) => sql.mesas(base, c),
    reservar: (c, id, mesa, cliente, telefono) => sql.reservarMesa(base, c, id, mesa, cliente, telefono),
    cancelarReserva: (c, reserva, motivo) => sql.cancelarReserva(base, c, reserva, motivo),
    tokenMP: tokenDelClub,
    mp: (token) => clienteMP(token),
    origen: Deno.env.get("PANEL_ORIGIN"),
  }),
)
