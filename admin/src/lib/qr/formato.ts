// Formato OT1 del QR del ticket: constantes y cuerpo binario.
// Especificacion completa: qr/FORMATO.md. Cualquier cambio aca es un
// formato nuevo (OT2) y lleva vectores nuevos en qr/vectores.json.
import { ascii, bytesAUuid, concatenar, esUuid, uuidABytes, type Bytes } from "./bytes"

export const VERSION_QR = 1
export const PREFIJO_QR = "OT1."
export const ETIQUETA_FIRMA = "onticket-qr-v1/firma"
export const ETIQUETA_CIFRADO = "onticket-qr-v1/cifrado"

/** Ventana en la que una llave retirada sigue valiendo (regla 46). */
export const VENTANA_RETIRO_MS = 48 * 60 * 60 * 1000

export const MAX_ITEMS = 32
export const MAX_TICKET_BYTES = 32
/** numeric(12,2): 9.999.999.999,99 */
export const MAX_TOTAL_CENTAVOS = 999_999_999_999
export const MAX_CANTIDAD = 0xffff
const MAX_UINT48 = 2 ** 48 - 1

export const LARGO_FIRMA = 64
export const LARGO_CABECERA = 16 + 32 + 12 // id llave barra + efimera + nonce
export const LARGO_ETIQUETA_GCM = 16
const LARGO_FIJO_CUERPO = 16 * 4 + 6 + 6 // 4 uuid + created_at + total
const LARGO_ITEM = 16 + 2
export const MIN_CUERPO = LARGO_FIJO_CUERPO + 1 + 1 + 1 + LARGO_ITEM
export const MAX_CUERPO = LARGO_FIJO_CUERPO + 1 + MAX_TICKET_BYTES + 1 + MAX_ITEMS * LARGO_ITEM
export const MIN_SOBRE = LARGO_CABECERA + MIN_CUERPO + LARGO_FIRMA + LARGO_ETIQUETA_GCM
export const MAX_SOBRE = LARGO_CABECERA + MAX_CUERPO + LARGO_FIRMA + LARGO_ETIQUETA_GCM
/** Largo maximo del texto del QR (prefijo + Base45 del sobre mas grande). */
export const MAX_CARACTERES_QR =
  PREFIJO_QR.length + Math.floor(MAX_SOBRE / 2) * 3 + (MAX_SOBRE % 2) * 2

export interface ItemTicket {
  productId: string
  /** Unidades vendidas de ese producto (o combo), 1 a 65535. */
  quantity: number
}

/** Lo que la caja firma. Todo lo necesario para llenar bar_redemptions. */
export interface ContenidoTicket {
  /** qr_keys.id de la llave Ed25519 que firma (va adentro del cifrado). */
  signingKeyId: string
  clubId: string
  saleId: string
  cashRegisterId: string
  /** Etiqueta para personas, ej. C2-000123. ASCII visible, 1 a 32 bytes. */
  ticketNumber: string
  /** Total cobrado en centavos enteros (nunca float). */
  totalCentavos: number
  /** Hora del posnet (sales.created_at) en milisegundos desde 1970 UTC. */
  createdAtMs: number
  /** Una linea por producto distinto (la caja agrupa). */
  items: readonly ItemTicket[]
}

function uint48(n: number): Bytes {
  if (!Number.isSafeInteger(n) || n < 0 || n > MAX_UINT48) throw new Error("fuera de rango")
  const out = new Uint8Array(6)
  let v = n
  for (let i = 5; i >= 0; i--) {
    out[i] = v % 256
    v = Math.floor(v / 256)
  }
  return out
}

function leerUint48(b: Uint8Array, o: number): number {
  let v = 0
  for (let i = 0; i < 6; i++) v = v * 256 + b[o + i]
  return v
}

function ticketValido(t: string): boolean {
  return t.length >= 1 && t.length <= MAX_TICKET_BYTES && /^[\x21-\x7e]+$/.test(t)
}

/** Motivo por el que un contenido no se puede codificar, o null si sirve. */
export function problemaDelContenido(c: ContenidoTicket): string | null {
  for (const [nombre, id] of [
    ["signingKeyId", c.signingKeyId],
    ["clubId", c.clubId],
    ["saleId", c.saleId],
    ["cashRegisterId", c.cashRegisterId],
  ] as const) {
    if (!esUuid(id)) return `${nombre} no es un uuid`
  }
  if (!ticketValido(c.ticketNumber)) return "ticketNumber: 1 a 32 caracteres ASCII visibles"
  if (!Number.isSafeInteger(c.totalCentavos) || c.totalCentavos < 0 || c.totalCentavos > MAX_TOTAL_CENTAVOS)
    return "totalCentavos fuera de rango"
  if (!Number.isSafeInteger(c.createdAtMs) || c.createdAtMs < 0 || c.createdAtMs > MAX_UINT48)
    return "createdAtMs fuera de rango"
  if (c.items.length < 1 || c.items.length > MAX_ITEMS) return `items: 1 a ${MAX_ITEMS} productos distintos`
  const vistos = new Set<string>()
  for (const it of c.items) {
    if (!esUuid(it.productId)) return "productId no es un uuid"
    const id = it.productId.toLowerCase()
    if (vistos.has(id)) return "producto repetido: la caja agrupa las lineas"
    vistos.add(id)
    if (!Number.isInteger(it.quantity) || it.quantity < 1 || it.quantity > MAX_CANTIDAD) return "quantity: 1 a 65535"
  }
  return null
}

/** Cuerpo binario del ticket (FORMATO.md, 3.3). Lanza si no es valido. */
export function codificarCuerpo(c: ContenidoTicket): Bytes {
  const problema = problemaDelContenido(c)
  if (problema !== null) throw new Error(problema)
  const ticket = ascii(c.ticketNumber)
  const partes: Uint8Array[] = [
    uuidABytes(c.signingKeyId),
    uuidABytes(c.clubId),
    uuidABytes(c.saleId),
    uuidABytes(c.cashRegisterId),
    uint48(c.createdAtMs),
    uint48(c.totalCentavos),
    Uint8Array.of(ticket.length),
    ticket,
    Uint8Array.of(c.items.length),
  ]
  for (const it of c.items) {
    partes.push(uuidABytes(it.productId), Uint8Array.of(it.quantity >> 8, it.quantity & 0xff))
  }
  return concatenar(...partes)
}

/** Lee el cuerpo. Null si no respeta el formato exacto (sin bytes de mas). */
export function leerCuerpo(b: Uint8Array): ContenidoTicket | null {
  if (b.length < MIN_CUERPO || b.length > MAX_CUERPO) return null
  let o = 0
  const uuid = (): string => {
    const u = bytesAUuid(b.subarray(o, o + 16))
    o += 16
    return u
  }
  const signingKeyId = uuid()
  const clubId = uuid()
  const saleId = uuid()
  const cashRegisterId = uuid()
  const createdAtMs = leerUint48(b, o)
  o += 6
  const totalCentavos = leerUint48(b, o)
  o += 6
  const largoTicket = b[o++]
  if (largoTicket < 1 || largoTicket > MAX_TICKET_BYTES || o + largoTicket + 1 > b.length) return null
  let ticketNumber = ""
  for (let i = 0; i < largoTicket; i++) ticketNumber += String.fromCharCode(b[o + i])
  o += largoTicket
  const cantidadItems = b[o++]
  if (cantidadItems < 1 || cantidadItems > MAX_ITEMS) return null
  if (b.length !== o + cantidadItems * LARGO_ITEM) return null
  const items: ItemTicket[] = []
  for (let i = 0; i < cantidadItems; i++) {
    const productId = uuid()
    const quantity = (b[o] << 8) | b[o + 1]
    o += 2
    items.push({ productId, quantity })
  }
  const c: ContenidoTicket = { signingKeyId, clubId, saleId, cashRegisterId, ticketNumber, totalCentavos, createdAtMs, items }
  return problemaDelContenido(c) === null ? c : null
}

/** Centavos enteros -> texto decimal para numeric(12,2): 1850000 -> "18500.00". */
export function centavosATexto(centavos: number): string {
  const entero = Math.floor(centavos / 100)
  const resto = centavos % 100
  return `${entero}.${resto.toString().padStart(2, "0")}`
}
