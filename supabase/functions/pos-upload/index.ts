// Punto de entrada de pos-upload: Postgres directo como service_role y
// verificacion del JWT de pos-login (mismo secreto POS_JWT_PRIVATE_JWK).
import { conectar, variable } from "../_shared/db.ts"
import { cargarLlaveJwt, verificarToken } from "../_shared/jwt_pos.ts"
import { procesarLote } from "./aplicar.ts"
import { rolActual } from "./consultas.ts"
import { crearHandler } from "./handler.ts"

const base = conectar(variable("SUPABASE_DB_URL"))
const llaveJwt = await cargarLlaveJwt(variable("POS_JWT_PRIVATE_JWK"))
const AUDIENCIA = Deno.env.get("POS_JWT_AUDIENCE") ?? "onticket-powersync"

const handler = crearHandler({
  verificarToken: (token) => verificarToken(llaveJwt, token, AUDIENCIA, new Date()),
  rolActual: (userId, clubId) => rolActual(base, userId, clubId),
  procesar: (ctx, ops) => procesarLote(base, ctx, ops, new Date()),
  origen: Deno.env.get("PANEL_ORIGIN"),
})

Deno.serve(handler)
