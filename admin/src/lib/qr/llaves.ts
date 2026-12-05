// Llaves del QR en WebCrypto (Ed25519 y X25519: Chrome 137+ y 133+,
// Node 20+). Nada de criptografia propia: solo se arma el contenedor
// PKCS#8 (RFC 8410) para importar los 32 bytes crudos.
import { concatenar, hexABytes, llave32 } from "./bytes"

/** Fila de qr_keys tal como llega por PowerSync (booleanos 0/1) o Supabase. */
export interface LlaveQrPublica {
  id: string
  club_id: string
  /** "register_signing" (Ed25519, una por caja) o "bar_encryption" (X25519, una por club). */
  purpose: string
  cash_register_id: string | null
  algorithm: string
  /** 32 bytes en base64url sin relleno (43 caracteres). */
  public_key: string
  active: boolean | number
  /** timestamptz: ISO 8601 o texto de Postgres ("2026-11-14 12:00:00+00"). */
  retired_at: string | null
}

/** Lo que la barra necesita para leer un QR. */
export interface LlavesBarra {
  /** Club de la sesion de la barra (claim club_id de pos-login). */
  clubId: string
  /** Filas de qr_keys del club (publicas: firma de cada caja y barra). */
  publicas: readonly LlaveQrPublica[]
  /** Privadas X25519 de barra por qr_keys.id (CryptoKey no extraible, regla 45). */
  privadasBarra: ReadonlyMap<string, CryptoKey>
}

// Prefijos DER de PrivateKeyInfo (RFC 8410, seccion 7): OID 1.3.101.112
// (Ed25519) y 1.3.101.110 (X25519), seguidos de los 32 bytes crudos.
const PKCS8_ED25519 = hexABytes("302e020100300506032b657004220420")
const PKCS8_X25519 = hexABytes("302e020100300506032b656e04220420")

function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle
  if (!s) throw new Error("WebCrypto no disponible (hace falta contexto seguro: https)")
  return s
}

/**
 * Importa la privada X25519 de barra que entrega pos-login (32 bytes del
 * escalar de RFC 7748 en base64url sin relleno). Queda NO extraible: se
 * puede guardar en IndexedDB pero nadie puede volver a leer sus bytes.
 */
export async function importarPrivadaBarra(base64url: string, extraible = false): Promise<CryptoKey> {
  const crudo = llave32(base64url)
  if (crudo === null) throw new Error("La llave privada de barra no tiene 32 bytes en base64url")
  return subtle().importKey("pkcs8", concatenar(PKCS8_X25519, crudo), { name: "X25519" }, extraible, ["deriveBits"])
}

/**
 * Importa la privada Ed25519 de una caja (semilla de RFC 8032, 32 bytes en
 * base64url). La barra NUNCA la tiene: solo se usa en pruebas.
 */
export async function importarPrivadaFirma(base64url: string): Promise<CryptoKey> {
  const crudo = llave32(base64url)
  if (crudo === null) throw new Error("La llave privada de firma no tiene 32 bytes en base64url")
  return subtle().importKey("pkcs8", concatenar(PKCS8_ED25519, crudo), { name: "Ed25519" }, false, ["sign"])
}

export function esPrivadaBarra(k: CryptoKey): boolean {
  return k.type === "private" && k.algorithm.name === "X25519" && k.usages.includes("deriveBits")
}

/**
 * Instante de un timestamptz en ms. Acepta ISO 8601 y el texto de Postgres
 * ("2026-11-14 12:00:00.123456+00", "+05:30", "Z"). Null si no se entiende
 * (quien llama lo trata como retirada hace mucho: falla cerrado).
 */
export function instanteMs(texto: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}(?::?\d{2})?)$/.exec(texto.trim())
  if (!m) return null
  const [, a, mes, d, h, mi, s, frac = "", zona] = m
  const ms = Number((frac + "000").slice(0, 3))
  let base = Date.UTC(Number(a), Number(mes) - 1, Number(d), Number(h), Number(mi), Number(s), ms)
  if (Number.isNaN(base)) return null
  if (zona !== "Z") {
    const signo = zona[0] === "-" ? -1 : 1
    const zh = Number(zona.slice(1, 3))
    const zm = zona.length > 3 ? Number(zona.slice(-2)) : 0
    base -= signo * (zh * 60 + zm) * 60_000
  }
  return base
}

/** Una llave esta retirada si active es falso o tiene retired_at. */
export function estaRetirada(k: LlaveQrPublica): boolean {
  return !k.active || k.retired_at !== null
}
