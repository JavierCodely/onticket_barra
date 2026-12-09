// admin-reset-password: cambiar la contrasena de una persona del club que
// entra con email (Supabase Auth) desde el panel (CLAUDE.md, secciones 3 y 5).
//
// Reglas:
//   * Solo quien gestiona el club (can_manage_club con SU JWT).
//   * Solo personas del club con cuenta de email: encargado, Caja online,
//     Caja online RRPP, Cajero Movil y Pedidos. Cajero, Caja RRPP y barra
//     tienen PIN (admin-reset-pin).
//   * Un encargado no cambia la contrasena de otro encargado ni la propia
//     (eso lo hace el administrador de plataforma).
//   * La contrasena la cambia Supabase Auth (clave secreta, en el servidor).
//     Nunca se devuelve, se loguea ni se audita.
//   * Supabase Auth cierra todas las sesiones de la persona al cambiar la
//     contrasena por la API de administracion (GoTrue: UpdatePassword sin
//     sesion = Logout de todas): un celular perdido deja de entrar cuando
//     vence su token (no se puede renovar).
//   * Queda auditado ('user.password_reset').
import { conErrorInterno, corsHeaders, json, tokenBearer } from "../_shared/http.ts"
import { validarCambioPassword } from "./validar.ts"

export type Actor = { actor_type: "platform_admin" | "user"; actor_id: string }
export type ErrorBase = { code: string; message: string }

export type Persona = {
  id: string
  role: string
  auth_user_id: string | null
}

export type Dependencias = {
  usuarioDelToken: (token: string) => Promise<string | null>
  puedeGestionarClub: (token: string, clubId: string) => Promise<boolean>
  actorDelLlamante: (authUserId: string, clubId: string) => Promise<Actor | null>
  // La persona, solo si es de ESE club y no esta dada de baja.
  obtenerPersona: (clubId: string, userId: string) => Promise<Persona | null>
  // Cambia la contrasena en Supabase Auth. error.debil = la rechazo por
  // debil o filtrada (proteccion de Supabase Auth).
  cambiarPassword: (authUserId: string, password: string) => Promise<{ error?: ErrorBase & { debil?: boolean } }>
  auditar: (entrada: {
    club_id: string
    actor_type: Actor["actor_type"]
    actor_id: string
    action: string
    entity_type: string
    entity_id: string
    details: Record<string, unknown>
  }) => Promise<{ error?: ErrorBase }>
  origenPanel?: string
}

export const ROLES_CON_EMAIL: readonly string[] = [
  "club_admin",
  "cashier_online",
  "cashier_online_rrpp",
  "cashier_mobile",
  "orders",
]

export function crearHandler(deps: Dependencias) {
  return conErrorInterno("admin-reset-password", deps.origenPanel, async function handler(req: Request): Promise<Response> {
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

    const validacion = validarCambioPassword(cuerpo)
    if (!validacion.ok) {
      return json({ error: "Datos invalidos.", code: "invalido", errores: validacion.errores }, 400, cors)
    }
    const { club_id, user_id, password } = validacion.pedido

    if (!(await deps.puedeGestionarClub(token, club_id))) {
      return json({ error: "No gestionas este club.", code: "prohibido" }, 403, cors)
    }
    const actor = await deps.actorDelLlamante(authUserId, club_id)
    if (!actor) return json({ error: "No gestionas este club.", code: "prohibido" }, 403, cors)

    const persona = await deps.obtenerPersona(club_id, user_id)
    if (!persona) return json({ error: "Esa persona no es de este club.", code: "no_encontrado" }, 404, cors)
    if (!ROLES_CON_EMAIL.includes(persona.role) || !persona.auth_user_id) {
      return json(
        {
          error: "Esta persona entra con PIN: cambiale el PIN.",
          code: "invalido",
          errores: { user_id: "Sin contrasena." },
        },
        400,
        cors,
      )
    }
    if (actor.actor_type === "user" && persona.role === "club_admin") {
      return json(
        { error: "La contrasena de un encargado la cambia el administrador del club.", code: "prohibido" },
        403,
        cors,
      )
    }

    const cambio = await deps.cambiarPassword(persona.auth_user_id, password)
    if (cambio.error) {
      if (cambio.error.debil) {
        return json(
          {
            error: "Supabase rechazó la contraseña por débil o filtrada. Elegí otra.",
            code: "invalido",
            errores: { password: "Contrasena debil o filtrada." },
          },
          400,
          cors,
        )
      }
      console.error("admin-reset-password: no se pudo cambiar", cambio.error.code)
      return json({ error: "No se pudo cambiar la contraseña.", code: "error_interno" }, 500, cors)
    }

    const auditoria = await deps.auditar({
      club_id,
      actor_type: actor.actor_type,
      actor_id: actor.actor_id,
      action: "user.password_reset",
      entity_type: "user",
      entity_id: user_id,
      details: {},
    })
    if (auditoria.error) console.error("admin-reset-password: fallo la auditoria", auditoria.error.code)

    return json({ ok: true }, 200, cors)
  })
}
