// Verificacion del ticket en el SERVIDOR (revision de seguridad A1, 2026-11-17).
//
// La PWA de barra descifra el QR (formato OT1, qr/FORMATO.md) y, al
// retirar, manda tambien el texto plano firmado: cuerpo || firma (base64url).
// Aca se verifica la firma Ed25519 con la llave PUBLICA de la caja
// (qr_keys) y se toman los datos del retiro del contenido firmado, nunca de
// lo que diga el aparato. Asi una barra adulterada no puede registrar un
// retiro sin un ticket firmado por una caja del club: para fabricarlo haria
// falta la privada de una caja, que la barra no tiene.
//
// No hace falta descifrar (ni leer Vault): el contenido firmado ya viene en
// claro desde la barra, y la firma cubre todo el cuerpo.
//
// Mismos controles que la barra desde el paso 6 de FORMATO.md, 5:
// cuerpo exacto, llave de firma del club, firma, club, caja y ventana de 48 h
// de una llave retirada (con la hora del servidor y la del ticket).
// Las pruebas usan qr/vectores.json (los mismos que TypeScript y Kotlin).
import { ed25519 } from "npm:@noble/curves@1.8.1/ed25519"

export const ETIQUETA_FIRMA = "onticket-qr-v1/firma"
export const VENTANA_RETIRO_MS = 48 * 60 * 60 * 1000
const LARGO_FIRMA = 64
const MAX_ITEMS = 32
const MAX_TICKET_BYTES = 32
const MAX_TOTAL_CENTAVOS = 999_999_999_999
const LARGO_ITEM = 18
const LARGO_FIJO = 16 * 4 + 6 + 6
const MIN_CUERPO = LARGO_FIJO + 1 + 1 + 1 + LARGO_ITEM
const MAX_CUERPO = LARGO_FIJO + 1 + MAX_TICKET_BYTES + 1 + MAX_ITEMS * LARGO_ITEM
// Base64url de cuerpo || firma, como mucho
export const MAX_FIRMADO_CARACTERES = Math.ceil(((MAX_CUERPO + LARGO_FIRMA) * 4) / 3)

export type MotivoServidor =
  | "formato"
  | "llave_desconocida"
  | "firma_invalida"
  | "otro_club"
  | "caja_distinta"
  | "llave_retirada"

export type LlaveFirma = {
  id: string
  cash_register_id: string | null
  public_key: string
  active: boolean
  retired_at: string | Date | null
}

export type TicketServidor = {
  signingKeyId: string
  clubId: string
  saleId: string
  cashRegisterId: string
  createdAtMs: number
  totalCentavos: number
  ticketNumber: string
  items: { productId: string; quantity: number }[]
}

export type ResultadoServidor = { ok: true; ticket: TicketServidor } | { ok: false; motivo: MotivoServidor }

export function base64urlABytes(texto: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(texto) || texto.length % 4 === 1) return null
  const b64 = texto.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((texto.length + 3) % 4)
  try {
    const bin = atob(b64)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  } catch {
    return null
  }
}

function uuid(b: Uint8Array): string {
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("")
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

function uint48(b: Uint8Array, o: number): number {
  let v = 0
  for (let i = 0; i < 6; i++) v = v * 256 + b[o + i]
  return v
}

// Cuerpo exacto (FORMATO.md, 3.3). Null si sobra o falta un byte o algo se
// sale de los limites.
export function leerCuerpo(b: Uint8Array): TicketServidor | null {
  if (b.length < MIN_CUERPO || b.length > MAX_CUERPO) return null
  let o = 0
  const id = () => {
    const u = uuid(b.subarray(o, o + 16))
    o += 16
    return u
  }
  const signingKeyId = id()
  const clubId = id()
  const saleId = id()
  const cashRegisterId = id()
  const createdAtMs = uint48(b, o)
  o += 6
  const totalCentavos = uint48(b, o)
  o += 6
  if (totalCentavos > MAX_TOTAL_CENTAVOS) return null
  const largo = b[o++]
  if (largo < 1 || largo > MAX_TICKET_BYTES || o + largo + 1 > b.length) return null
  let ticketNumber = ""
  for (let i = 0; i < largo; i++) {
    const c = b[o + i]
    if (c < 0x21 || c > 0x7e) return null
    ticketNumber += String.fromCharCode(c)
  }
  o += largo
  const n = b[o++]
  if (n < 1 || n > MAX_ITEMS || b.length !== o + n * LARGO_ITEM) return null
  const items: { productId: string; quantity: number }[] = []
  const vistos = new Set<string>()
  for (let i = 0; i < n; i++) {
    const productId = id()
    const quantity = (b[o] << 8) | b[o + 1]
    o += 2
    if (quantity < 1 || vistos.has(productId)) return null
    vistos.add(productId)
    items.push({ productId, quantity })
  }
  return { signingKeyId, clubId, saleId, cashRegisterId, createdAtMs, totalCentavos, ticketNumber, items }
}

function instante(v: string | Date | null): number | null {
  if (v === null) return null
  const ms = v instanceof Date ? v.getTime() : Date.parse(v.includes("T") ? v : v.replace(" ", "T"))
  return Number.isNaN(ms) ? null : ms
}

// Llave retirada (active falso o retired_at): vale hasta retired_at + 48 h,
// con la hora del servidor y con la del ticket. Sin hora legible: no vale.
function fueraDeVentana(k: LlaveFirma, ahoraMs: number, ticketMs: number): boolean {
  if (k.active && k.retired_at === null) return false
  const r = instante(k.retired_at)
  if (r === null) return true
  const limite = r + VENTANA_RETIRO_MS
  return ahoraMs > limite || ticketMs > limite
}

// Id de la llave de firma (los primeros 16 bytes), para buscarla en qr_keys
// antes de verificar. Null si el texto no puede ser un ticket.
export function idLlaveFirma(firmadoB64: string): string | null {
  if (firmadoB64.length > MAX_FIRMADO_CARACTERES) return null
  const b = base64urlABytes(firmadoB64)
  if (!b || b.length < MIN_CUERPO + LARGO_FIRMA) return null
  return uuid(b.subarray(0, 16))
}

// llave: la fila de qr_keys con ese id, ya filtrada por club, proposito
// register_signing y algoritmo Ed25519 (null si no hay).
export function verificarFirmado(
  firmadoB64: string,
  llave: LlaveFirma | null,
  clubId: string,
  ahoraMs: number,
): ResultadoServidor {
  if (firmadoB64.length > MAX_FIRMADO_CARACTERES) return { ok: false, motivo: "formato" }
  const plano = base64urlABytes(firmadoB64)
  if (!plano || plano.length < MIN_CUERPO + LARGO_FIRMA) return { ok: false, motivo: "formato" }
  const cuerpo = plano.subarray(0, plano.length - LARGO_FIRMA)
  const firma = plano.subarray(plano.length - LARGO_FIRMA)
  const t = leerCuerpo(cuerpo)
  if (!t) return { ok: false, motivo: "formato" }
  if (!llave || llave.id.toLowerCase() !== t.signingKeyId) return { ok: false, motivo: "llave_desconocida" }
  const publica = base64urlABytes(llave.public_key)
  if (!publica || publica.length !== 32) return { ok: false, motivo: "llave_desconocida" }

  const etiqueta = new TextEncoder().encode(ETIQUETA_FIRMA)
  const mensaje = new Uint8Array(etiqueta.length + cuerpo.length)
  mensaje.set(etiqueta)
  mensaje.set(cuerpo, etiqueta.length)
  let valida = false
  try {
    valida = ed25519.verify(firma, mensaje, publica)
  } catch {
    valida = false
  }
  if (!valida) return { ok: false, motivo: "firma_invalida" }

  if (t.clubId !== clubId.toLowerCase()) return { ok: false, motivo: "otro_club" }
  if (!llave.cash_register_id || t.cashRegisterId !== llave.cash_register_id.toLowerCase()) {
    return { ok: false, motivo: "caja_distinta" }
  }
  if (fueraDeVentana(llave, ahoraMs, t.createdAtMs)) return { ok: false, motivo: "llave_retirada" }
  return { ok: true, ticket: t }
}

// Columnas qr_* de bar_redemptions a partir del ticket verificado.
export function camposDelTicket(t: TicketServidor) {
  const entero = Math.floor(t.totalCentavos / 100)
  const resto = String(t.totalCentavos % 100).padStart(2, "0")
  return {
    sale_id: t.saleId,
    qr_cash_register_id: t.cashRegisterId,
    qr_ticket_number: t.ticketNumber,
    qr_total: `${entero}.${resto}`,
    qr_created_at: new Date(t.createdAtMs).toISOString(),
    qr_items: t.items.map((i) => ({ product_id: i.productId, quantity: i.quantity })),
    qr_key_id: t.signingKeyId,
  }
}
