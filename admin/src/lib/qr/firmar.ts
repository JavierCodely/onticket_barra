// SOLO PARA PRUEBAS. Firma y cifra un ticket como lo hace la caja.
// La barra nunca firma (no tiene la privada de ninguna caja, regla 43).
// La implementacion de verdad vive en el posnet (Kotlin) y debe dar el
// mismo QR que esta funcion para los vectores de qr/vectores.json.
import { codificarBase45 } from "./base45"
import { ascii, base64urlABytes, concatenar, copia, llave32, uuidABytes, type Bytes } from "./bytes"
import { ETIQUETA_CIFRADO, ETIQUETA_FIRMA, PREFIJO_QR, codificarCuerpo, type ContenidoTicket } from "./formato"
import { importarPrivadaBarra } from "./llaves"

export interface LlavesCaja {
  /** Privada Ed25519 de la caja (importarPrivadaFirma). */
  firmaPrivada: CryptoKey
  /** qr_keys.id de la llave de barra vigente del club. */
  barraKeyId: string
  /** qr_keys.public_key de esa llave (base64url, 32 bytes). */
  barraPublica: string
}

/** Solo para reproducir vectores: efimera y nonce fijos. */
export interface FijosDePrueba {
  /** Escalar X25519 de la efimera, 32 bytes en base64url. */
  efimeraPrivada: string
  /** 12 bytes. */
  nonce: Uint8Array
}

async function efimera(fijos: FijosDePrueba | undefined): Promise<{ privada: CryptoKey; publica: Bytes }> {
  const s = globalThis.crypto.subtle
  if (fijos) {
    const privada = await importarPrivadaBarra(fijos.efimeraPrivada, true)
    const jwk = await s.exportKey("jwk", privada)
    const publica = jwk.x === undefined ? null : base64urlABytes(jwk.x)
    if (publica === null || publica.length !== 32) throw new Error("No se pudo obtener la publica efimera")
    return { privada, publica }
  }
  const par = (await s.generateKey({ name: "X25519" }, false, ["deriveBits"])) as CryptoKeyPair
  return { privada: par.privateKey, publica: new Uint8Array(await s.exportKey("raw", par.publicKey)) }
}

export async function firmarYCifrar(contenido: ContenidoTicket, llaves: LlavesCaja, fijos?: FijosDePrueba): Promise<string> {
  const s = globalThis.crypto.subtle
  const cuerpo = codificarCuerpo(contenido)
  const firma = new Uint8Array(await s.sign({ name: "Ed25519" }, llaves.firmaPrivada, concatenar(ascii(ETIQUETA_FIRMA), cuerpo)))
  const plano = concatenar(cuerpo, firma)

  const barraPublica = llave32(llaves.barraPublica)
  if (barraPublica === null) throw new Error("Llave publica de barra invalida")
  const ef = await efimera(fijos)
  const nonce = fijos ? copia(fijos.nonce) : globalThis.crypto.getRandomValues(new Uint8Array(12))
  if (nonce.length !== 12) throw new Error("El nonce tiene 12 bytes")

  const pubBarra = await s.importKey("raw", barraPublica, { name: "X25519" }, false, [])
  const secreto = new Uint8Array(await s.deriveBits({ name: "X25519", public: pubBarra }, ef.privada, 256))
  const ikm = await s.importKey("raw", secreto, "HKDF", false, ["deriveKey"])
  const clave = await s.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: concatenar(ascii(ETIQUETA_CIFRADO), ef.publica, barraPublica) },
    ikm,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  )
  const cabecera = concatenar(uuidABytes(llaves.barraKeyId), ef.publica, nonce)
  const cifrado = new Uint8Array(await s.encrypt({ name: "AES-GCM", iv: nonce, additionalData: cabecera, tagLength: 128 }, clave, plano))
  return PREFIJO_QR + codificarBase45(concatenar(cabecera, cifrado))
}
