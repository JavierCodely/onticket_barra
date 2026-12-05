// Generacion de llaves del QR (CLAUDE.md, reglas 43 a 46).
//
// Ed25519 para firmar (una por caja) y X25519 para cifrar a la barra
// (una por club). Se entregan como 32 bytes crudos en base64url sin
// relleno (43 caracteres): para Ed25519 la semilla de RFC 8032, para
// X25519 el escalar de RFC 7748. Es el "d" y el "x" de su JWK.
// La privada va a Vault (private.qr_key_install); nunca a un log.
//
// Se generan con @noble/curves (auditada, sin dependencias) y no con
// WebCrypto: Supabase Edge Runtime no implementa exportKey de X25519
// ("NotSupportedError: Not implemented") y pos-login se caia al crear la
// primera llave de barra. Los bytes al azar salen de crypto.getRandomValues.
import { ed25519, x25519 } from "npm:@noble/curves@1.8.1/ed25519"

export type PropositoLlave = "register_signing" | "bar_encryption"

export type ParDeLlaves = { publica: string; privada: string }

function aBase64Url(bytes: Uint8Array): string {
  let bin = ""
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

// Publica (32 bytes) a partir de la privada: semilla Ed25519 o escalar X25519.
export function publicaDe(proposito: PropositoLlave, privada: Uint8Array): Uint8Array {
  if (privada.length !== 32) throw new Error("La llave privada no tiene 32 bytes")
  return proposito === "register_signing" ? ed25519.getPublicKey(privada) : x25519.getPublicKey(privada)
}

export function generarParDeLlaves(proposito: PropositoLlave): Promise<ParDeLlaves> {
  const privada = crypto.getRandomValues(new Uint8Array(32))
  try {
    const publica = publicaDe(proposito, privada)
    return Promise.resolve({ publica: aBase64Url(publica), privada: aBase64Url(privada) })
  } finally {
    privada.fill(0)
  }
}
