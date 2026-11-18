// Verificar y descifrar el QR del ticket en la barra (formato OT1,
// qr/FORMATO.md). Solo primitivas de WebCrypto: X25519, HKDF-SHA256,
// AES-256-GCM y Ed25519.
//
// Orden de los controles (FORMATO.md, 5): prefijo y version, Base45 y
// largo, llave de barra, descifrado, cuerpo, llave de firma, firma, club,
// caja y ventana de retiro. Nada del contenido se usa antes de verificar la
// firma salvo para elegir la llave.
import { decodificarBase45 } from "./base45"
import { ascii, bytesABase64url, bytesAUuid, concatenar, llave32, type Bytes } from "./bytes"
import {
  ETIQUETA_CIFRADO,
  ETIQUETA_FIRMA,
  LARGO_CABECERA,
  LARGO_FIRMA,
  MAX_CARACTERES_QR,
  MAX_SOBRE,
  MIN_SOBRE,
  PREFIJO_QR,
  VENTANA_RETIRO_MS,
  VERSION_QR,
  centavosATexto,
  leerCuerpo,
  type ContenidoTicket,
  type ItemTicket,
} from "./formato"
import { esPrivadaBarra, estaRetirada, instanteMs, type LlaveQrPublica, type LlavesBarra } from "./llaves"

export type MotivoRechazo =
  | "formato" // no es un QR OT bien formado (prefijo, Base45, largo, cuerpo)
  | "version" // es un QR de Onticket de una version que esta barra no conoce
  | "llave_desconocida" // la llave de barra o de firma no es del club, no esta o no es de ese tipo
  | "firma_invalida" // descifra pero la firma Ed25519 no verifica
  | "descifrado_fallido" // AES-GCM rechaza (alterado, truncado o cifrado para otra llave)
  | "otro_club" // firma valida, pero el contenido es de otro club
  | "caja_distinta" // la llave de una caja firma un ticket que dice ser de otra caja
  | "llave_retirada" // llave retirada hace mas de 48 h (FORMATO.md, 4)

export interface TicketVerificado extends ContenidoTicket {
  version: typeof VERSION_QR
  /** qr_keys.id de la llave X25519 de barra con que se cifro. */
  barKeyId: string
  /** Total como texto decimal para numeric(12,2), ej. "18500.00". */
  total: string
  /** createdAtMs en ISO 8601 UTC con milisegundos. */
  createdAt: string
  /**
   * Texto plano firmado (cuerpo || firma) en base64url. Va al servidor al
   * retirar: la Edge Function barra verifica la firma con la llave publica
   * de la caja y toma los datos del retiro de aca (revision de seguridad A1).
   */
  firmado: string
}

export type ResultadoQr = { ok: true; ticket: TicketVerificado } | { ok: false; motivo: MotivoRechazo; detalle: string }

export interface OpcionesVerificacion {
  /** Hora de la barra. Por defecto Date.now(). */
  ahora?: number | Date
  /** Ventana de una llave retirada. Por defecto 48 h (regla 46). */
  ventanaRetiroMs?: number
}

const rechazo = (motivo: MotivoRechazo, detalle: string): ResultadoQr => ({ ok: false, motivo, detalle })

/**
 * Regla de la ventana (FORMATO.md, 4). Una llave retirada en R vale
 * mientras ahora <= R + ventana y, si se conoce, la hora del ticket
 * <= R + ventana. Una llave inactiva sin retired_at legible falla cerrado.
 */
function fueraDeVentana(k: LlaveQrPublica, ahoraMs: number, ventanaMs: number, ticketMs: number | null): boolean {
  if (!estaRetirada(k)) return false
  const r = k.retired_at === null ? null : instanteMs(k.retired_at)
  if (r === null) return true
  const limite = r + ventanaMs
  return ahoraMs > limite || (ticketMs !== null && ticketMs > limite)
}

function buscar(llaves: LlavesBarra, id: string, purpose: string, algorithm: string): LlaveQrPublica | null {
  return (
    llaves.publicas.find(
      (k) =>
        k.id.toLowerCase() === id &&
        k.purpose === purpose &&
        k.algorithm === algorithm &&
        k.club_id.toLowerCase() === llaves.clubId.toLowerCase(),
    ) ?? null
  )
}

function todoCero(b: Uint8Array): boolean {
  let acc = 0
  for (const x of b) acc |= x
  return acc === 0
}

/** Descifra el sobre. Null si cualquier paso criptografico falla. */
async function descifrar(sobre: Bytes, privada: CryptoKey, barraPublica: Bytes): Promise<Bytes | null> {
  const s = globalThis.crypto.subtle
  const cabecera = sobre.subarray(0, LARGO_CABECERA)
  const efimera = sobre.subarray(16, 48)
  const nonce = sobre.subarray(48, 60)
  const cifrado = sobre.subarray(LARGO_CABECERA)
  try {
    const pubEfimera = await s.importKey("raw", efimera, { name: "X25519" }, false, [])
    const secreto = new Uint8Array(await s.deriveBits({ name: "X25519", public: pubEfimera }, privada, 256))
    // RFC 7748, 6.1: un punto de orden bajo da cero. WebCrypto ya lo
    // rechaza; se repite por si un navegador no lo hace.
    if (todoCero(secreto)) return null
    const ikm = await s.importKey("raw", secreto, "HKDF", false, ["deriveKey"])
    const clave = await s.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: new Uint8Array(0),
        info: concatenar(ascii(ETIQUETA_CIFRADO), efimera, barraPublica),
      },
      ikm,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"],
    )
    const plano = await s.decrypt(
      { name: "AES-GCM", iv: nonce, additionalData: cabecera, tagLength: 128 },
      clave,
      cifrado,
    )
    return new Uint8Array(plano)
  } catch {
    return null
  }
}

/**
 * Verifica y descifra el texto de un QR de ticket. No lanza: todo problema
 * es un rechazo tipado. La PWA muestra "Ticket invalido" ante cualquier
 * rechazo (CLAUDE.md, 3 bis) y no registra nada.
 */
export async function verificarYDescifrar(
  qr: string,
  llaves: LlavesBarra,
  opciones: OpcionesVerificacion = {},
): Promise<ResultadoQr> {
  const ahoraMs =
    opciones.ahora === undefined
      ? Date.now()
      : typeof opciones.ahora === "number"
        ? opciones.ahora
        : opciones.ahora.getTime()
  const ventanaMs = opciones.ventanaRetiroMs ?? VENTANA_RETIRO_MS

  // 1) Prefijo y version
  const version = /^OT(\d{1,3})\./.exec(qr)
  if (!version) return rechazo("formato", "No empieza con OT<version>.")
  if (version[0] !== PREFIJO_QR) return rechazo("version", `Version OT${version[1]} desconocida`)
  if (qr.length > MAX_CARACTERES_QR) return rechazo("formato", "QR demasiado largo")

  // 2) Base45 y largo del sobre
  const sobre = decodificarBase45(qr.slice(PREFIJO_QR.length))
  if (sobre === null) return rechazo("formato", "No es Base45")
  if (sobre.length < MIN_SOBRE || sobre.length > MAX_SOBRE) return rechazo("formato", "Largo fuera de rango")

  // 3) Llave de barra (id en claro)
  const barKeyId = bytesAUuid(sobre.subarray(0, 16))
  const filaBarra = buscar(llaves, barKeyId, "bar_encryption", "X25519")
  const privada = llaves.privadasBarra.get(barKeyId)
  const publicaBarra = filaBarra ? llave32(filaBarra.public_key) : null
  if (!filaBarra || !privada || !esPrivadaBarra(privada) || publicaBarra === null) {
    return rechazo("llave_desconocida", "La llave de barra no es de este club o no esta en este aparato")
  }
  if (fueraDeVentana(filaBarra, ahoraMs, ventanaMs, null)) {
    return rechazo("llave_retirada", "La llave de barra se retiro hace mas de 48 h")
  }

  // 4) Descifrado
  const plano = await descifrar(sobre, privada, publicaBarra)
  if (plano === null) return rechazo("descifrado_fallido", "No se pudo descifrar (alterado, truncado u otra llave)")

  // 5) Cuerpo
  const cuerpo = plano.subarray(0, plano.length - LARGO_FIRMA)
  const firma = plano.subarray(plano.length - LARGO_FIRMA)
  const contenido = leerCuerpo(cuerpo)
  if (contenido === null) return rechazo("formato", "Contenido mal formado")

  // 6) Llave de firma (id adentro)
  const filaFirma = buscar(llaves, contenido.signingKeyId, "register_signing", "Ed25519")
  const publicaFirma = filaFirma ? llave32(filaFirma.public_key) : null
  if (!filaFirma || publicaFirma === null) {
    return rechazo("llave_desconocida", "La llave de firma no es una llave de caja de este club")
  }

  // 7) Firma
  let firmaValida = false
  try {
    const s = globalThis.crypto.subtle
    const pub = await s.importKey("raw", publicaFirma, { name: "Ed25519" }, false, ["verify"])
    firmaValida = await s.verify({ name: "Ed25519" }, pub, firma, concatenar(ascii(ETIQUETA_FIRMA), cuerpo))
  } catch {
    firmaValida = false
  }
  if (!firmaValida) return rechazo("firma_invalida", "La firma no corresponde al contenido")

  // 8) Club y caja (ya con la firma verificada)
  if (contenido.clubId !== llaves.clubId.toLowerCase()) return rechazo("otro_club", "El ticket es de otro club")
  if (filaFirma.cash_register_id === null || contenido.cashRegisterId !== filaFirma.cash_register_id.toLowerCase()) {
    return rechazo("caja_distinta", "La llave de una caja firmo un ticket de otra caja")
  }

  // 9) Ventana de retiro con la hora del ticket
  if (fueraDeVentana(filaFirma, ahoraMs, ventanaMs, contenido.createdAtMs)) {
    return rechazo("llave_retirada", "La llave de firma se retiro hace mas de 48 h")
  }
  if (fueraDeVentana(filaBarra, ahoraMs, ventanaMs, contenido.createdAtMs)) {
    return rechazo("llave_retirada", "El ticket es posterior a la ventana de la llave de barra")
  }

  return {
    ok: true,
    ticket: {
      ...contenido,
      version: VERSION_QR,
      barKeyId,
      total: centavosATexto(contenido.totalCentavos),
      createdAt: new Date(contenido.createdAtMs).toISOString(),
      firmado: bytesABase64url(plano),
    },
  }
}

/** Columnas qr_* de bar_redemptions a partir de un ticket verificado. */
export function camposRetiro(t: TicketVerificado): {
  sale_id: string
  qr_cash_register_id: string
  qr_ticket_number: string
  qr_total: string
  qr_created_at: string
  qr_items: { product_id: string; quantity: number }[]
  qr_key_id: string
  qr_firmado: string
} {
  return {
    sale_id: t.saleId,
    qr_cash_register_id: t.cashRegisterId,
    qr_ticket_number: t.ticketNumber,
    qr_total: t.total,
    qr_created_at: t.createdAt,
    qr_items: t.items.map((i: ItemTicket) => ({ product_id: i.productId, quantity: i.quantity })),
    qr_key_id: t.signingKeyId,
    qr_firmado: t.firmado,
  }
}
