// pos-upload: recibe la cola del posnet (caja) y de la PWA de barra.
//
// Cuerpo: { operaciones: [{ op: "PUT", tabla, id, datos }] } en el orden
// de la cola de PowerSync. Respuestas:
//   200 -> lote procesado (lo que fallo por negocio quedo en sync_errors).
//          El aparato da el lote por subido.
//   401 -> token invalido o vencido: volver a hacer login.
//   400 -> lote mal armado (error de la app, no de negocio).
//   413 -> cuerpo de mas de 2 MB (la app parte la cola en lotes).
//   503 -> falta un registro padre todavia: reintentar mas tarde.
//   500 -> error transitorio: reintentar.
// Nunca 4xx por una regla de negocio (regla 15).
//
// club_id y user_id salen del JWT. El rol se lee de la BASE, no del
// claim: si cambio, manda el de hoy (CLAUDE.md, seccion 5).
import { corsHeaders, json, tokenBearer, conErrorInterno } from "../_shared/http.ts"
import type { ClaimsPos } from "../_shared/jwt_pos.ts"
import type { Resultado } from "./aplicar.ts"
import { type Contexto, type Operacion, type Rol, validarLote } from "./validar.ts"

export type Dependencias = {
  verificarToken: (token: string) => Promise<ClaimsPos | null>
  // Rol actual de la persona en ese club (aunque este inactiva: una venta
  // cobrada no se pierde). Null si no existe en el club.
  rolActual: (userId: string, clubId: string) => Promise<string | null>
  procesar: (ctx: Contexto, ops: Operacion[]) => Promise<Resultado>
  origen?: string
}

const ROLES: readonly string[] = ["cashier", "cashier_rrpp", "bartender"]

// Tope del cuerpo: 1000 operaciones de una venta comun entran holgadas.
export const MAX_CUERPO = 2 * 1024 * 1024

export function crearHandler(deps: Dependencias) {
  return conErrorInterno("pos-upload", deps.origen, async function handler(req: Request): Promise<Response> {
    const cors = corsHeaders(deps.origen, req)
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors })
    if (req.method !== "POST") return json({ error: "Metodo no permitido.", code: "metodo" }, 405, cors)

    const token = tokenBearer(req)
    const claims = token ? await deps.verificarToken(token) : null
    if (!claims) return json({ error: "Token invalido o vencido.", code: "sin_sesion" }, 401, cors)

    const demasiado = () => json({ error: "El lote es demasiado grande.", code: "demasiado_grande" }, 413, cors)
    if (Number(req.headers.get("content-length") ?? 0) > MAX_CUERPO) return demasiado()
    const texto = await req.text()
    if (texto.length > MAX_CUERPO) return demasiado()
    let cuerpo: unknown
    try {
      cuerpo = JSON.parse(texto)
    } catch {
      return json({ error: "El cuerpo no es JSON.", code: "invalido" }, 400, cors)
    }
    const lote = validarLote(cuerpo)
    if (!lote.ok) return json({ error: lote.error, code: "invalido" }, 400, cors)
    if (lote.operaciones.length === 0) {
      return json({ estado: "ok", aplicadas: 0, repetidas: 0, con_error: 0 }, 200, cors)
    }

    const rol = await deps.rolActual(claims.user_id, claims.club_id)
    if (!rol || !ROLES.includes(rol)) {
      return json({ error: "La persona ya no puede subir operaciones.", code: "sin_sesion" }, 401, cors)
    }

    const ctx: Contexto = {
      clubId: claims.club_id,
      userId: claims.user_id,
      rol: rol as Rol,
      locationId: claims.location_id ?? null,
      cashRegisterId: claims.cash_register_id ?? null,
    }

    try {
      const r = await deps.procesar(ctx, lote.operaciones)
      if (r.estado === "reintentar") {
        return json(
          { error: "Falta un registro anterior: reintentar.", code: "reintentar", tabla: r.tabla, id: r.id },
          503,
          { ...cors, "Retry-After": "30" },
        )
      }
      return json(r, 200, cors)
    } catch (e) {
      // Solo el codigo: nunca datos del lote.
      const codigo = typeof e === "object" && e !== null && "code" in e ? String((e as { code: unknown }).code) : "?"
      console.error("pos-upload: error transitorio", codigo)
      return json({ error: "Error temporal: reintentar.", code: "transitorio" }, 500, cors)
    }
  })
}
