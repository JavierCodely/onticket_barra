// Sesion de la PWA de barra (CLAUDE.md, seccion 3 bis).
//
// El bartender entra con club + usuario + PIN contra la Edge Function
// pos-login, que devuelve un JWT propio (para la Edge Function barra) y las
// llaves privadas X25519 de barra del club (regla 45). Nunca obtiene una
// sesion de Supabase Auth.
//
// La sesion queda guardada en el aparato (almacen.ts): la barra sigue
// funcionando sin conexion aunque el token venza. El token solo hace falta
// para sincronizar; cuando vence, se pide el PIN otra vez.

import { urlFuncion } from "@/lib/region"
export type PedidoLoginBarra = { club: string; usuario: string; pin: string }

export type LlavePrivadaRecibida = {
  key_id: string
  purpose: string
  algorithm: string
  private_key: string
  active: boolean
}

export type SesionBarra = {
  token: string
  expira: string
  powersyncUrl: string | null
  persona: { id: string; nombre: string }
  club: { id: string; nombre: string; slug: string }
  usuario: string
  barraId: string
}

export type ResultadoLogin =
  { ok: true; sesion: SesionBarra; llaves: LlavePrivadaRecibida[] } | { ok: false; error: string }

// Mismas reglas que pos-login/validar.ts (la base y el alta de personal).
const REGEX_SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/
const REGEX_USUARIO = /^[a-z0-9][a-z0-9._-]{2,31}$/
const REGEX_PIN = /^[A-Za-z0-9]{6,12}$/

export const MENSAJES = {
  credenciales: "Club, usuario o PIN incorrectos.",
  noBarra: "Este usuario no es de barra. La caja usa el posnet y el panel se usa con email.",
  sinAsignacion: "No tenés una barra asignada. Pedile al encargado que te asigne una en Personal.",
  sinConexion: "Sin conexión. Para entrar hace falta internet; si ya estabas adentro, la barra sigue funcionando.",
  sinFuncion: "Falta desplegar pos-login en Supabase.",
  generico: "No se pudo entrar. Intentá de nuevo.",
} as const

export function normalizarPedido(p: PedidoLoginBarra): PedidoLoginBarra {
  return { club: p.club.trim().toLowerCase(), usuario: p.usuario.trim().toLowerCase(), pin: p.pin.trim() }
}

export function validarPedidoBarra(p: PedidoLoginBarra): Record<string, string> {
  const n = normalizarPedido(p)
  const errores: Record<string, string> = {}
  if (!REGEX_SLUG.test(n.club) || n.club.length > 63)
    errores.club = "Escribí el código del club (por ejemplo, club-demo)."
  if (!REGEX_USUARIO.test(n.usuario)) errores.usuario = "Escribí tu usuario."
  if (!REGEX_PIN.test(n.pin)) errores.pin = "El PIN tiene entre 6 y 12 letras o números."
  return errores
}

function horaLocal(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  return d.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })
}

export type ConfigLogin = {
  supabaseUrl: string
  publishableKey: string
  powersyncUrl?: string | null
  fetch?: typeof fetch
}

// Llama a pos-login. Nunca guarda ni loguea el PIN.
export async function loginBarra(config: ConfigLogin, pedido: PedidoLoginBarra): Promise<ResultadoLogin> {
  const p = normalizarPedido(pedido)
  const f = config.fetch ?? fetch
  let res: Response
  try {
    res = await f(urlFuncion(config.supabaseUrl, "pos-login"), {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: config.publishableKey },
      body: JSON.stringify(p),
      cache: "no-store",
    })
  } catch {
    return { ok: false, error: MENSAJES.sinConexion }
  }

  let cuerpo: Record<string, unknown> = {}
  try {
    cuerpo = (await res.json()) as Record<string, unknown>
  } catch {
    // sin cuerpo JSON
  }

  if (res.status === 401 || res.status === 400) return { ok: false, error: MENSAJES.credenciales }
  if (res.status === 423) {
    const hasta = typeof cuerpo.hasta === "string" ? horaLocal(cuerpo.hasta) : ""
    return {
      ok: false,
      error: `Usuario bloqueado por intentos fallidos${hasta ? ` hasta las ${hasta}` : ""}. Esperá o pedile al encargado.`,
    }
  }
  if (res.status === 403) return { ok: false, error: MENSAJES.sinAsignacion }
  if (res.status === 404) return { ok: false, error: MENSAJES.sinFuncion }
  if (!res.ok) return { ok: false, error: MENSAJES.generico }

  const persona = cuerpo.persona as { id?: string; full_name?: string; role?: string } | undefined
  const club = cuerpo.club as { id?: string; name?: string } | undefined
  const barraId = cuerpo.location_id
  if (persona?.role !== "bartender") return { ok: false, error: MENSAJES.noBarra }
  if (
    typeof cuerpo.token !== "string" ||
    typeof cuerpo.expira !== "string" ||
    !persona.id ||
    !club?.id ||
    typeof barraId !== "string"
  ) {
    return { ok: false, error: MENSAJES.generico }
  }

  const llaves = (Array.isArray(cuerpo.llaves_qr) ? cuerpo.llaves_qr : []) as LlavePrivadaRecibida[]
  const powersyncUrl =
    typeof cuerpo.powersync_url === "string" && cuerpo.powersync_url !== ""
      ? cuerpo.powersync_url
      : (config.powersyncUrl ?? null)

  return {
    ok: true,
    sesion: {
      token: cuerpo.token,
      expira: cuerpo.expira,
      powersyncUrl,
      persona: { id: persona.id, nombre: persona.full_name ?? p.usuario },
      club: { id: club.id, nombre: club.name ?? p.club, slug: p.club },
      usuario: p.usuario,
      barraId,
    },
    // Solo las de barra: la barra nunca guarda una llave de firma (regla 43).
    llaves: llaves.filter((l) => l.purpose === "bar_encryption" && l.algorithm === "X25519"),
  }
}

// Margen para renovar antes de que venza (el reloj del aparato no es exacto).
export const MARGEN_VENCIMIENTO_MS = 60_000

export function tokenVigente(sesion: Pick<SesionBarra, "expira">, ahora = Date.now()): boolean {
  const vence = Date.parse(sesion.expira)
  return Number.isFinite(vence) && vence - MARGEN_VENCIMIENTO_MS > ahora
}
