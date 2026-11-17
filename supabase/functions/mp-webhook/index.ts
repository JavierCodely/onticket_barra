// Punto de entrada de mp-webhook (publico: lo llama Mercado Pago, sin sesion;
// se publica con --no-verify-jwt y valida la firma el mismo).
import { conectar, variable } from "../_shared/db.ts"
import { clienteMP } from "../_shared/mercadopago.ts"
import { aplicarOrden, credenciales } from "../caja-online/consultas.ts"
import { crearHandler } from "./handler.ts"

const base = conectar(variable("SUPABASE_DB_URL"))

Deno.serve(
  crearHandler({
    credenciales: async (clubId) => {
      const c = await credenciales(base, clubId)
      return c ? { token: c.token, secreto: c.secreto } : null
    },
    mp: (token) => clienteMP(token),
    aplicarOrden: (clubId, orden) => aplicarOrden(base, clubId, orden),
  }),
)
