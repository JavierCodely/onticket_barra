// barra: la PWA de barra lee y escribe siempre online (decidido por el
// duenio del proyecto el 2026-11-17; reemplaza a PowerSync en la barra).
//
// POST { accion, ... } con el JWT de pos-login. Respuestas:
//   200 -> { ok: true, ... }
//   400 -> pedido mal armado (error de la app)
//   401 -> token invalido o vencido, o la persona ya no es bartender activo
//          con una barra asignada: pedir el PIN otra vez
//   422 -> regla de negocio (ej. recarga de un combo): el mensaje se muestra
//   500 -> error transitorio
//
// club_id y user_id salen del JWT; la barra y el rol, de la base.
import { codigoError } from "../_shared/db.ts"
import { conErrorInterno, corsHeaders, json, tokenBearer } from "../_shared/http.ts"
import type { ClaimsPos } from "../_shared/jwt_pos.ts"
import type { Ctx } from "./consultas.ts"
import { type Pedido, validarPedido } from "./validar.ts"

export type Dependencias = {
  verificarToken: (token: string) => Promise<ClaimsPos | null>
  barraDeLaPersona: (userId: string, clubId: string) => Promise<string | null>
  ejecutar: (ctx: Ctx, pedido: Pedido) => Promise<Record<string, unknown>>
  origen?: string
}

export const MAX_CUERPO = 256 * 1024

// Errores de negocio de Postgres: se muestran a quien esta en la barra.
const NEGOCIO = /^(23|22|P0001)/

export function crearHandler(deps: Dependencias) {
  return conErrorInterno("barra", deps.origen, async function handler(req: Request): Promise<Response> {
    const cors = corsHeaders(deps.origen, req)
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors })
    if (req.method !== "POST") return json({ error: "Metodo no permitido.", code: "metodo" }, 405, cors)

    const token = tokenBearer(req)
    const claims = token ? await deps.verificarToken(token) : null
    if (!claims || claims.role !== "bartender") {
      return json({ error: "Token invalido o vencido.", code: "sin_sesion" }, 401, cors)
    }

    const texto = await req.text()
    if (texto.length > MAX_CUERPO) return json({ error: "Pedido demasiado grande.", code: "invalido" }, 400, cors)
    let cuerpo: unknown
    try {
      cuerpo = JSON.parse(texto)
    } catch {
      return json({ error: "El cuerpo no es JSON.", code: "invalido" }, 400, cors)
    }
    const v = validarPedido(cuerpo)
    if (!v.ok) return json({ error: v.error, code: "invalido" }, 400, cors)

    const barra = await deps.barraDeLaPersona(claims.user_id, claims.club_id)
    if (!barra) {
      return json({ error: "Ya no tenés una barra asignada o tu usuario está inactivo.", code: "sin_sesion" }, 401, cors)
    }

    try {
      const r = await deps.ejecutar({ clubId: claims.club_id, userId: claims.user_id, locationId: barra }, v.pedido)
      return json({ ok: true, ...r }, 200, cors)
    } catch (e) {
      if (e instanceof Error && e.name === "ErrorNegocio") {
        return json({ error: e.message, code: (e as Error & { codigo?: string }).codigo ?? "negocio" }, 422, cors)
      }
      const codigo = codigoError(e)
      if (codigo && NEGOCIO.test(codigo)) {
        // El mensaje de los triggers es para personas (ej. "La recarga se
        // hace en una barra"); el de una restriccion, no.
        const mensaje = codigo === "23514" || codigo === "P0001" ? (e as Error).message : "Dato invalido."
        return json({ error: mensaje, code: codigo }, 422, cors)
      }
      throw e
    }
  })
}
