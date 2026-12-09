// Validacion del pedido de cambio de contrasena de una persona que entra con
// email (Supabase Auth): encargado, Caja online, Caja online RRPP, Cajero
// Movil y Pedidos. Mismo minimo que el alta (admin-create-user) y el maximo
// que acepta Supabase Auth (bcrypt usa hasta 72 bytes).

export type PedidoCambioPassword = { club_id: string; user_id: string; password: string }

export type ResultadoValidacion =
  | { ok: true; pedido: PedidoCambioPassword }
  | { ok: false; errores: Record<string, string> }

export const LARGO_MINIMO_PASSWORD = 8
export const LARGO_MAXIMO_PASSWORD = 72

const REGEX_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CAMPOS = new Set(["club_id", "user_id", "password"])

// Una contrasena de un solo caracter repetido o una escalera (12345678,
// abcdefgh) se adivina enseguida.
export function esPasswordTrivial(p: string): boolean {
  if (/^(.)\1+$/.test(p)) return true
  const t = p.toLowerCase()
  let sube = true
  let baja = true
  for (let i = 1; i < t.length; i++) {
    const d = t.charCodeAt(i) - t.charCodeAt(i - 1)
    if (d !== 1) sube = false
    if (d !== -1) baja = false
  }
  return sube || baja
}

export function validarCambioPassword(cuerpo: unknown): ResultadoValidacion {
  if (typeof cuerpo !== "object" || cuerpo === null || Array.isArray(cuerpo)) {
    return { ok: false, errores: { body: "El cuerpo debe ser un objeto JSON." } }
  }
  const c = cuerpo as Record<string, unknown>
  const errores: Record<string, string> = {}

  // Nada de campos extra: ni email, ni rol, ni club nuevo.
  const extra = Object.keys(c).filter((k) => !CAMPOS.has(k))
  if (extra.length > 0) errores.body = `Campos no permitidos: ${extra.join(", ")}.`

  const club_id = typeof c.club_id === "string" ? c.club_id : ""
  const user_id = typeof c.user_id === "string" ? c.user_id : ""
  const password = typeof c.password === "string" ? c.password : ""
  if (!REGEX_UUID.test(club_id)) errores.club_id = "Club invalido."
  if (!REGEX_UUID.test(user_id)) errores.user_id = "Persona invalida."
  if (password.length < LARGO_MINIMO_PASSWORD) {
    errores.password = `La contrasena debe tener al menos ${LARGO_MINIMO_PASSWORD} caracteres.`
  } else if (new TextEncoder().encode(password).length > LARGO_MAXIMO_PASSWORD) {
    errores.password = `La contrasena puede tener hasta ${LARGO_MAXIMO_PASSWORD} caracteres.`
  } else if (password.trim() !== password) {
    errores.password = "La contrasena no puede empezar ni terminar con espacios."
  } else if (esPasswordTrivial(password)) {
    errores.password = "La contrasena es demasiado facil de adivinar."
  }

  if (Object.keys(errores).length > 0) return { ok: false, errores }
  return { ok: true, pedido: { club_id: club_id.toLowerCase(), user_id: user_id.toLowerCase(), password } }
}
