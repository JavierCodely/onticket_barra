// pos-login: login con usuario + PIN del posnet (cajero, Caja RRPP) y de
// la PWA de barra (bartender). CLAUDE.md, secciones 3 y 3 bis, reglas 45.
//
//   POST {club, usuario, pin} -> JWT propio para PowerSync y pos-upload,
//        con club_id, user_id, role y la caja o la barra asignada, mas
//        las llaves privadas del QR que le corresponden.
//   GET  -> JWKS publico (PowerSync valida los tokens con esto).
//
// Reglas:
//   * Una sola respuesta (401) para club, usuario o PIN equivocados, y el
//     hash se compara igual aunque el usuario no exista: no se puede
//     averiguar quien existe.
//   * 5 fallos seguidos bloquean 15 minutos. El intento se RESERVA en la
//     base antes de comparar el PIN (private.pos_login_reserve): cien
//     pedidos a la vez no pasan todos el control; como mucho 5 comparan.
//   * Sin caja (cajero) o sin barra (bartender) asignada y activa: 403.
//   * Si la caja o el club todavia no tienen su llave del QR, se crea
//     (privada a Vault). Dos logins a la vez no crean dos.
//   * Nunca se loguea ni se devuelve el PIN o su hash. Las llaves privadas
//     solo viajan en la respuesta del propio login.
import { corsHeaders, json, conErrorInterno } from "../_shared/http.ts"
import type { ClaimsPos, RolToken } from "../_shared/jwt_pos.ts"
import type { PropositoLlave } from "../_shared/llaves_qr.ts"
import { validarPedido } from "./validar.ts"

export type Persona = {
  id: string
  club_id: string
  club_name: string
  full_name: string
  role: string
  active: boolean
  pin_hash: string | null
  locked_until: Date | null
  // Asignacion vigente: caja activa (cajero) o barra activa (bartender).
  cash_register_id: string | null
  location_id: string | null
}

export type LlavePrivada = {
  key_id: string
  purpose: PropositoLlave
  algorithm: "Ed25519" | "X25519"
  cash_register_id: string | null
  private_key: string
  active: boolean
}

export type Dependencias = {
  buscarPersona: (club: string, usuario: string) => Promise<Persona | null>
  compararPin: (pin: string, hash: string) => Promise<boolean>
  // Reserva un intento antes de comparar. Devuelve el bloqueo vigente
  // (null = puede comparar).
  reservarIntento: (userId: string) => Promise<Date | null>
  // Resultado del intento reservado. Devuelve el bloqueo vigente.
  registrarIntento: (userId: string, acierto: boolean) => Promise<Date | null>
  // Crea la llave que falte (sin rotar). Actor = la persona que entra.
  asegurarLlave: (
    clubId: string,
    proposito: PropositoLlave,
    cajaId: string | null,
    actorUserId: string,
  ) => Promise<void>
  llavesPrivadas: (clubId: string, userId: string) => Promise<LlavePrivada[]>
  firmarToken: (claims: ClaimsPos) => Promise<{ token: string; expira: Date }>
  jwks: () => Promise<unknown>
  // Hash bcrypt de un valor que nadie conoce, con el mismo costo que los
  // reales: se compara cuando el usuario no existe, para tardar lo mismo.
  hashSenuelo: string
  ahora: () => Date
  origen?: string
  powersyncUrl?: string
}

const ROLES: readonly string[] = ["cashier", "cashier_rrpp", "bartender"]

export function crearHandler(deps: Dependencias) {
  return conErrorInterno("pos-login", deps.origen, async function handler(req: Request): Promise<Response> {
    const cors = corsHeaders(deps.origen, req)
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors })
    if (req.method === "GET") return json(await deps.jwks(), 200, { ...cors, "Cache-Control": "public, max-age=300" })
    if (req.method !== "POST") return json({ error: "Metodo no permitido.", code: "metodo" }, 405, cors)

    let cuerpo: unknown
    try {
      cuerpo = await req.json()
    } catch {
      return json({ error: "El cuerpo no es JSON.", code: "invalido" }, 400, cors)
    }
    const validacion = validarPedido(cuerpo)
    if (!validacion.ok) {
      return json({ error: "Datos invalidos.", code: "invalido", errores: validacion.errores }, 400, cors)
    }
    const { club, usuario, pin } = validacion.pedido
    const credencialesMal = () =>
      json({ error: "Club, usuario o PIN incorrectos.", code: "credenciales" }, 401, cors)

    const persona = await deps.buscarPersona(club, usuario)
    const usable = persona !== null && persona.active && persona.pin_hash !== null && ROLES.includes(persona.role)
    if (!usable) {
      await deps.compararPin(pin, deps.hashSenuelo)
      return credencialesMal()
    }

    const ahora = deps.ahora()
    const bloqueado = (hasta: Date) =>
      json({ error: "Usuario bloqueado por intentos fallidos.", code: "bloqueado", hasta: hasta.toISOString() }, 423, cors)
    // Atajo: ya se sabe que esta bloqueado. La regla la hace la reserva.
    if (persona.locked_until && persona.locked_until > ahora) return bloqueado(persona.locked_until)
    const reservado = await deps.reservarIntento(persona.id)
    if (reservado) return bloqueado(reservado)

    if (!(await deps.compararPin(pin, persona.pin_hash as string))) {
      const bloqueo = await deps.registrarIntento(persona.id, false)
      if (bloqueo && bloqueo > ahora) return bloqueado(bloqueo)
      return credencialesMal()
    }
    await deps.registrarIntento(persona.id, true)

    const role = persona.role as RolToken
    const claims: ClaimsPos = { user_id: persona.id, club_id: persona.club_id, role }
    if (role === "bartender") {
      if (!persona.location_id) {
        return json({ error: "No tenes una barra asignada. Pedile al encargado.", code: "sin_asignacion" }, 403, cors)
      }
      claims.location_id = persona.location_id
      await deps.asegurarLlave(persona.club_id, "bar_encryption", null, persona.id)
    } else {
      if (!persona.cash_register_id) {
        return json({ error: "No tenes una caja asignada. Pedile al encargado.", code: "sin_asignacion" }, 403, cors)
      }
      claims.cash_register_id = persona.cash_register_id
      await deps.asegurarLlave(persona.club_id, "register_signing", persona.cash_register_id, persona.id)
    }

    const llaves = await deps.llavesPrivadas(persona.club_id, persona.id)
    const { token, expira } = await deps.firmarToken(claims)

    return json(
      {
        token,
        expira: expira.toISOString(),
        powersync_url: deps.powersyncUrl ?? null,
        persona: { id: persona.id, full_name: persona.full_name, role },
        club: { id: persona.club_id, name: persona.club_name },
        cash_register_id: claims.cash_register_id ?? null,
        location_id: claims.location_id ?? null,
        llaves_qr: llaves.map((l) => ({
          key_id: l.key_id,
          purpose: l.purpose,
          algorithm: l.algorithm,
          cash_register_id: l.cash_register_id,
          private_key: l.private_key,
          active: l.active,
        })),
      },
      200,
      { ...cors, "Cache-Control": "no-store" },
    )
  })
}
