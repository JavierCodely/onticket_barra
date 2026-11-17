// Validacion del pedido de cambio de PIN. Mismas reglas de PIN que el alta
// (admin-create-user/validar.ts): 6 a 8 digitos y no trivial, porque el
// hash viaja al posnet y un PIN corto se adivina rapido fuera de linea.
import { esPinTrivial } from "../admin-create-user/validar.ts"

export type PedidoCambioPin = { club_id: string; user_id: string; pin: string }

export type ResultadoValidacion =
  | { ok: true; pedido: PedidoCambioPin }
  | { ok: false; errores: Record<string, string> }

const REGEX_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const REGEX_PIN = /^\d{6,8}$/
const CAMPOS = new Set(["club_id", "user_id", "pin"])

export function validarCambioPin(cuerpo: unknown): ResultadoValidacion {
  if (typeof cuerpo !== "object" || cuerpo === null || Array.isArray(cuerpo)) {
    return { ok: false, errores: { body: "El cuerpo debe ser un objeto JSON." } }
  }
  const c = cuerpo as Record<string, unknown>
  const errores: Record<string, string> = {}

  // Nada de campos extra: ni pin_hash, ni rol, ni club nuevo.
  const extra = Object.keys(c).filter((k) => !CAMPOS.has(k))
  if (extra.length > 0) errores.body = `Campos no permitidos: ${extra.join(", ")}.`

  const club_id = typeof c.club_id === "string" ? c.club_id : ""
  const user_id = typeof c.user_id === "string" ? c.user_id : ""
  const pin = typeof c.pin === "string" ? c.pin : ""
  if (!REGEX_UUID.test(club_id)) errores.club_id = "Club invalido."
  if (!REGEX_UUID.test(user_id)) errores.user_id = "Persona invalida."
  if (!REGEX_PIN.test(pin)) errores.pin = "El PIN debe tener entre 6 y 8 digitos."
  else if (esPinTrivial(pin)) errores.pin = "El PIN es demasiado facil de adivinar."

  if (Object.keys(errores).length > 0) return { ok: false, errores }
  return { ok: true, pedido: { club_id, user_id, pin } }
}
