// Utilidades de bytes del QR (formato OT1, qr/FORMATO.md).
// Sin criptografia: solo conversiones.

export type Bytes = Uint8Array<ArrayBuffer>

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export function esUuid(texto: string): boolean {
  return UUID_RE.test(texto.toLowerCase())
}

// UUID de texto -> 16 bytes en el orden del texto (big-endian, como
// java.util.UUID: los 8 bytes mas significativos primero).
export function uuidABytes(uuid: string): Bytes {
  const limpio = uuid.toLowerCase()
  if (!UUID_RE.test(limpio)) throw new Error("uuid invalido")
  return hexABytes(limpio.replaceAll("-", ""))
}

export function bytesAUuid(b: Uint8Array): string {
  if (b.length !== 16) throw new Error("uuid de 16 bytes")
  const h = bytesAHex(b)
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

export function bytesAHex(b: Uint8Array): string {
  let s = ""
  for (const x of b) s += x.toString(16).padStart(2, "0")
  return s
}

export function hexABytes(hex: string): Bytes {
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) throw new Error("hex invalido")
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return out
}

const B64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"

// base64url sin relleno (RFC 4648, seccion 5), como qr_keys.public_key.
export function bytesABase64url(b: Uint8Array): string {
  let s = ""
  let i = 0
  for (; i + 2 < b.length; i += 3) {
    const n = (b[i] << 16) | (b[i + 1] << 8) | b[i + 2]
    s += B64URL[(n >> 18) & 63] + B64URL[(n >> 12) & 63] + B64URL[(n >> 6) & 63] + B64URL[n & 63]
  }
  const resto = b.length - i
  if (resto === 1) {
    const n = b[i] << 16
    s += B64URL[(n >> 18) & 63] + B64URL[(n >> 12) & 63]
  } else if (resto === 2) {
    const n = (b[i] << 16) | (b[i + 1] << 8)
    s += B64URL[(n >> 18) & 63] + B64URL[(n >> 12) & 63] + B64URL[(n >> 6) & 63]
  }
  return s
}

// Devuelve null si no es base64url canonico sin relleno.
export function base64urlABytes(texto: string): Bytes | null {
  if (!/^[A-Za-z0-9_-]*$/.test(texto) || texto.length % 4 === 1) return null
  const largo = Math.floor((texto.length * 3) / 4)
  const out = new Uint8Array(largo)
  let acc = 0
  let bits = 0
  let j = 0
  for (const ch of texto) {
    acc = (acc << 6) | B64URL.indexOf(ch)
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out[j++] = (acc >> bits) & 0xff
    }
  }
  // Los bits sobrantes deben ser cero (codificacion canonica).
  if ((acc & ((1 << bits) - 1)) !== 0) return null
  return out
}

// 32 bytes crudos en base64url sin relleno (43 caracteres): el formato de
// las llaves publicas en qr_keys y de las privadas que entrega pos-login.
export function llave32(texto: string): Bytes | null {
  if (!/^[A-Za-z0-9_-]{43}$/.test(texto)) return null
  const b = base64urlABytes(texto)
  return b !== null && b.length === 32 ? b : null
}

export function concatenar(...partes: readonly Uint8Array[]): Bytes {
  const total = partes.reduce((n, p) => n + p.length, 0)
  const out = new Uint8Array(total)
  let o = 0
  for (const p of partes) {
    out.set(p, o)
    o += p.length
  }
  return out
}

export function ascii(texto: string): Bytes {
  const out = new Uint8Array(texto.length)
  for (let i = 0; i < texto.length; i++) {
    const c = texto.charCodeAt(i)
    if (c > 0x7f) throw new Error("solo ASCII")
    out[i] = c
  }
  return out
}

export function copia(b: Uint8Array): Bytes {
  const out = new Uint8Array(b.length)
  out.set(b)
  return out
}
