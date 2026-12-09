// Validacion del pedido de alta de personal. Mismas reglas que los CHECK
// de public.users (archivo 01); la base vuelve a validar al insertar.

// Roles del posnet: entran con usuario + PIN (CLAUDE.md, seccion 3).
export type RolPosnet = "cashier" | "cashier_rrpp" | "bartender"
const ROLES_POSNET: readonly string[] = ["cashier", "cashier_rrpp", "bartender"]

export type PedidoPosnet = {
  club_id: string
  full_name: string
  role: RolPosnet
  username: string
  pin: string
}

// Encargado (panel), Caja online (cobra con QR de Mercado Pago, archivo
// 29) y Caja online RRPP (archivo 33: free y descuento): entran con email y
// contrasena de Supabase Auth.
// Cajero Movil (vende mesas y cobra pedidos de mesas) y Pedidos (entrega
// los pedidos de las mesas en su barra), archivo 38: tambien con email.
export type RolConEmail = "club_admin" | "cashier_online" | "cashier_online_rrpp" | "cashier_mobile" | "orders"
const ROLES_CON_EMAIL: readonly string[] = [
  "club_admin",
  "cashier_online",
  "cashier_online_rrpp",
  "cashier_mobile",
  "orders",
]

export type PedidoClubAdmin = {
  club_id: string
  full_name: string
  role: RolConEmail
  email: string
  password: string
}

export type Pedido = PedidoPosnet | PedidoClubAdmin

export type ResultadoValidacion =
  | { ok: true; pedido: Pedido }
  | { ok: false; errores: Record<string, string> }

const REGEX_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const REGEX_USERNAME = /^[a-z0-9][a-z0-9._-]{2,31}$/
const REGEX_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
// PIN de 6 a 12 letras o numeros (distingue mayusculas). El hash del PIN
// viaja al posnet para validar sin conexion, asi que un PIN corto se
// adivina rapido fuera de linea. Mismo formato en admin-reset-pin y pos-login.
export const REGEX_PIN = /^[A-Za-z0-9]{6,12}$/
export const MENSAJE_PIN = "El PIN debe tener entre 6 y 12 letras o numeros."
const LARGO_MINIMO_PASSWORD = 8

// "111111", "aaaaaa", "123456", "987654" o "abcdef": faciles de adivinar.
export function esPinTrivial(pin: string): boolean {
  const p = pin.toLowerCase()
  if (/^(.)\1+$/.test(p)) return true
  // Escaleras de numeros o de letras: 123456, 987654, abcdef, zyxwvu.
  if (!/^(\d+|[a-z]+)$/.test(p)) return false
  const codigos = [...p].map((c) => c.charCodeAt(0))
  const pasos = codigos.slice(1).map((c, i) => c - codigos[i])
  return pasos.every((x) => x === 1) || pasos.every((x) => x === -1)
}

function texto(valor: unknown): string {
  return typeof valor === "string" ? valor : ""
}

export function validarPedido(cuerpo: unknown): ResultadoValidacion {
  if (typeof cuerpo !== "object" || cuerpo === null || Array.isArray(cuerpo)) {
    return { ok: false, errores: { body: "El cuerpo debe ser un objeto JSON." } }
  }
  const c = cuerpo as Record<string, unknown>
  const errores: Record<string, string> = {}

  const club_id = texto(c.club_id).trim()
  const full_name = texto(c.full_name).trim()
  const role = texto(c.role)

  if (!REGEX_UUID.test(club_id)) errores.club_id = "club_id invalido."
  if (!full_name) errores.full_name = "Ingresa el nombre."
  if (full_name.length > 120) errores.full_name = "El nombre es demasiado largo."

  if (ROLES_POSNET.includes(role)) {
    const username = texto(c.username).trim().toLowerCase()
    const pin = texto(c.pin)
    if (!REGEX_USERNAME.test(username)) {
      errores.username = "Usuario: 3 a 32 caracteres; minusculas, numeros, punto, guion o guion bajo."
    }
    if (!REGEX_PIN.test(pin)) {
      errores.pin = MENSAJE_PIN
    } else if (esPinTrivial(pin)) {
      errores.pin = "El PIN es demasiado facil de adivinar."
    }
    if (Object.keys(errores).length > 0) return { ok: false, errores }
    return { ok: true, pedido: { club_id, full_name, role: role as RolPosnet, username, pin } }
  }

  if (ROLES_CON_EMAIL.includes(role)) {
    const email = texto(c.email).trim().toLowerCase()
    const password = texto(c.password)
    if (!REGEX_EMAIL.test(email)) errores.email = "Email invalido."
    if (password.length < LARGO_MINIMO_PASSWORD) {
      errores.password = `La contrasena debe tener al menos ${LARGO_MINIMO_PASSWORD} caracteres.`
    }
    if (Object.keys(errores).length > 0) return { ok: false, errores }
    return { ok: true, pedido: { club_id, full_name, role: role as RolConEmail, email, password } }
  }

  errores.role = "Rol invalido: cashier, cashier_rrpp, bartender, cashier_online, cashier_online_rrpp, cashier_mobile, orders o club_admin."
  return { ok: false, errores }
}
