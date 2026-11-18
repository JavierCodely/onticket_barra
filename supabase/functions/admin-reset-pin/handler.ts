// admin-reset-pin: cambiar el PIN de un cajero, Caja RRPP o bartender
// desde el panel (CLAUDE.md, secciones 3 y 5).
//
// Reglas:
//   * Solo quien gestiona el club (can_manage_club con SU JWT).
//   * El hash (bcrypt) se calcula aca, en el servidor. El PIN y su hash
//     nunca se devuelven, se loguean ni se auditan.
//   * Un PIN nuevo levanta el bloqueo por intentos (contador a 0): el
//     encargado ya verifico a la persona en el club.
//   * Un encargado (club_admin) entra con email: no tiene PIN.
//   * Queda auditado ('user.pin_reset') con si se levanto un bloqueo.
//   * Un posnet sin conexion sigue aceptando el PIN viejo hasta que
//     sincroniza (el hash viaja por PowerSync).
import { corsHeaders, json, tokenBearer, conErrorInterno } from "../_shared/http.ts"
import { validarCambioPin } from "./validar.ts"

export type Actor = { actor_type: "platform_admin" | "user"; actor_id: string }
export type ErrorBase = { code: string; message: string }

export type Persona = {
  id: string
  role: string
  locked_until: string | null
}

export type DatosPin = {
  pin_hash: string
  pin_changed_at: string
  failed_attempts: 0
  locked_until: null
}

export type Dependencias = {
  usuarioDelToken: (token: string) => Promise<string | null>
  puedeGestionarClub: (token: string, clubId: string) => Promise<boolean>
  actorDelLlamante: (authUserId: string, clubId: string) => Promise<Actor | null>
  // La persona, solo si es de ESE club y no esta dada de baja.
  obtenerPersona: (clubId: string, userId: string) => Promise<Persona | null>
  hashPin: (pin: string) => Promise<string>
  guardarPin: (clubId: string, userId: string, datos: DatosPin) => Promise<{ error?: ErrorBase }>
  auditar: (entrada: {
    club_id: string
    actor_type: Actor["actor_type"]
    actor_id: string
    action: string
    entity_type: string
    entity_id: string
    details: Record<string, unknown>
  }) => Promise<{ error?: ErrorBase }>
  ahora: () => Date
  origenPanel?: string
}

const ROLES_CON_PIN: readonly string[] = ["cashier", "cashier_rrpp", "bartender"]

export function crearHandler(deps: Dependencias) {
  return conErrorInterno("admin-reset-pin", deps.origenPanel, async function handler(req: Request): Promise<Response> {
    const cors = corsHeaders(deps.origenPanel, req)

    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors })
    if (req.method !== "POST") return json({ error: "Metodo no permitido.", code: "metodo" }, 405, cors)

    const token = tokenBearer(req)
    if (!token) return json({ error: "Falta la sesion.", code: "sin_sesion" }, 401, cors)
    const authUserId = await deps.usuarioDelToken(token)
    if (!authUserId) return json({ error: "Sesion invalida.", code: "sin_sesion" }, 401, cors)

    let cuerpo: unknown
    try {
      cuerpo = await req.json()
    } catch {
      return json({ error: "El cuerpo no es JSON.", code: "invalido" }, 400, cors)
    }

    const validacion = validarCambioPin(cuerpo)
    if (!validacion.ok) {
      return json({ error: "Datos invalidos.", code: "invalido", errores: validacion.errores }, 400, cors)
    }
    const { club_id, user_id, pin } = validacion.pedido

    if (!(await deps.puedeGestionarClub(token, club_id))) {
      return json({ error: "No gestionas este club.", code: "prohibido" }, 403, cors)
    }
    const actor = await deps.actorDelLlamante(authUserId, club_id)
    if (!actor) return json({ error: "No gestionas este club.", code: "prohibido" }, 403, cors)

    const persona = await deps.obtenerPersona(club_id, user_id)
    if (!persona) return json({ error: "Esa persona no es de este club.", code: "no_encontrado" }, 404, cors)
    if (!ROLES_CON_PIN.includes(persona.role)) {
      return json(
        { error: "Un encargado entra con email y contraseña: no tiene PIN.", code: "invalido", errores: { user_id: "Sin PIN." } },
        400,
        cors,
      )
    }

    const ahora = deps.ahora()
    const bloqueada = persona.locked_until !== null && Date.parse(persona.locked_until) > ahora.getTime()

    const guardado = await deps.guardarPin(club_id, user_id, {
      pin_hash: await deps.hashPin(pin),
      pin_changed_at: ahora.toISOString(),
      failed_attempts: 0,
      locked_until: null,
    })
    if (guardado.error) {
      console.error("admin-reset-pin: no se pudo guardar", guardado.error.code)
      return json({ error: "No se pudo guardar.", code: "error_interno" }, 500, cors)
    }

    const auditoria = await deps.auditar({
      club_id,
      actor_type: actor.actor_type,
      actor_id: actor.actor_id,
      action: "user.pin_reset",
      entity_type: "user",
      entity_id: user_id,
      details: { unlocked: bloqueada },
    })
    if (auditoria.error) console.error("admin-reset-pin: fallo la auditoria", auditoria.error.code)

    return json({ ok: true, desbloqueado: bloqueada }, 200, cors)
  })
}
