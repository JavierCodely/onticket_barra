// Punto de entrada de mp-webhook (publico: lo llama Mercado Pago, sin sesion;
// se publica con --no-verify-jwt y valida la firma el mismo).
import { conectar, variable } from "../_shared/db.ts"
import { clienteMP } from "../_shared/mercadopago.ts"
import { aplicarOrden, credenciales } from "../caja-online/consultas.ts"
import { crearHandler } from "./handler.ts"

const base = conectar(variable("SUPABASE_DB_URL"))

// Credenciales por club en memoria 60 s (tambien "sin cuenta"), para que una
// rafaga de avisos falsos no descifre Vault en cada pedido (revision M1).
// Reemplazar la cuenta tarda como mucho 60 s en verse aca.
const CACHE_MS = 60_000
const CACHE_MAX = 500
const cache = new Map<string, { hasta: number; valor: { token: string; secreto: string } | null }>()

Deno.serve(
  crearHandler({
    credenciales: async (clubId) => {
      const ahora = Date.now()
      const guardado = cache.get(clubId)
      if (guardado && guardado.hasta > ahora) return guardado.valor
      const c = await credenciales(base, clubId)
      const valor = c ? { token: c.token, secreto: c.secreto } : null
      if (cache.size >= CACHE_MAX) cache.clear()
      cache.set(clubId, { hasta: ahora + CACHE_MS, valor })
      return valor
    },
    mp: (token) => clienteMP(token),
    aplicarOrden: (clubId, orden) => aplicarOrden(base, clubId, orden),
  }),
)
