// Validacion del pedido de login del posnet y de la PWA de barra.
// No revela si el club o el usuario existen: eso lo decide el handler
// con una sola respuesta para todo dato equivocado.

export type PedidoLogin = { club: string; usuario: string; pin: string }

export type ResultadoValidacion =
  | { ok: true; pedido: PedidoLogin }
  | { ok: false; errores: Record<string, string> }

// Mismas reglas que la base (clubs_slug_format) y que el alta de personal.
const REGEX_SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/
const REGEX_USUARIO = /^[a-z0-9][a-z0-9._-]{2,31}$/
// Mismo formato que el alta (admin-create-user/validar.ts): 6 a 12 letras o numeros.
const REGEX_PIN = /^[A-Za-z0-9]{6,12}$/

function texto(valor: unknown): string {
  return typeof valor === "string" ? valor : ""
}

export function validarPedido(cuerpo: unknown): ResultadoValidacion {
  if (typeof cuerpo !== "object" || cuerpo === null || Array.isArray(cuerpo)) {
    return { ok: false, errores: { body: "El cuerpo debe ser un objeto JSON." } }
  }
  const c = cuerpo as Record<string, unknown>
  const club = texto(c.club).trim().toLowerCase()
  const usuario = texto(c.usuario).trim().toLowerCase()
  const pin = texto(c.pin)
  const errores: Record<string, string> = {}
  if (club.length > 63 || !REGEX_SLUG.test(club)) errores.club = "Club invalido."
  if (!REGEX_USUARIO.test(usuario)) errores.usuario = "Usuario invalido."
  if (!REGEX_PIN.test(pin)) errores.pin = "El PIN tiene entre 6 y 12 letras o numeros."
  if (Object.keys(errores).length > 0) return { ok: false, errores }
  return { ok: true, pedido: { club, usuario, pin } }
}
