// JWT propio del posnet y de la PWA de barra (CLAUDE.md, seccion 3).
//
// pos-login lo firma con una llave privada (secreto POS_JWT_PRIVATE_JWK,
// un JWK con "kid" y "alg"; RS256 por defecto) y publica la parte publica
// como JWKS para que PowerSync lo valide. pos-upload lo verifica con la
// misma llave. Vence en 1 hora como mucho.
import {
  exportJWK,
  importJWK,
  type JWK,
  jwtVerify,
  type KeyLike,
  SignJWT,
} from "npm:jose@5.9.6"

export const EMISOR = "onticket-pos-login"
export const DURACION_MAXIMA_S = 3600

export type RolToken = "cashier" | "cashier_rrpp" | "bartender"

export type ClaimsPos = {
  user_id: string
  club_id: string
  role: RolToken
  // Cajero y Caja RRPP: su caja. Bartender: su barra.
  cash_register_id?: string
  location_id?: string
}

// Campos publicos de un JWK (RSA, EC y OKP). Lista blanca: cualquier otro
// campo (d, p, q, key_ops, uno propio...) nunca sale en el JWKS.
const CAMPOS_PUBLICOS = ["kty", "kid", "alg", "n", "e", "crv", "x", "y"]

export function jwkPublico(privado: JWK): JWK {
  const publico: Record<string, unknown> = {}
  for (const campo of CAMPOS_PUBLICOS) {
    const valor = (privado as unknown as Record<string, unknown>)[campo]
    if (valor !== undefined) publico[campo] = valor
  }
  publico.use = "sig"
  return publico as unknown as JWK
}

export type LlaveJwt = {
  kid: string
  alg: string
  privada: KeyLike | Uint8Array
  publica: KeyLike | Uint8Array
  jwks: { keys: JWK[] }
}

// Lee el JWK privado (texto JSON). Exige kid y alg asimetrico.
export async function cargarLlaveJwt(jwkTexto: string): Promise<LlaveJwt> {
  let jwk: JWK
  try {
    jwk = JSON.parse(jwkTexto) as JWK
  } catch {
    // Sin el error original: su mensaje trae un pedazo del texto (la llave).
    throw new Error("POS_JWT_PRIVATE_JWK no es JSON valido")
  }
  if (!jwk.kid) throw new Error("POS_JWT_PRIVATE_JWK sin kid")
  const alg = jwk.alg ?? "RS256"
  if (!/^(RS|PS|ES)(256|384|512)$|^EdDSA$/.test(alg)) throw new Error("POS_JWT_PRIVATE_JWK con alg no asimetrico")
  if (!jwk.d) throw new Error("POS_JWT_PRIVATE_JWK no es una llave privada")
  const publicoJwk = jwkPublico({ ...jwk, alg })
  return {
    kid: jwk.kid,
    alg,
    privada: await importJWK({ ...jwk, alg }, alg),
    publica: await importJWK(publicoJwk, alg),
    jwks: { keys: [publicoJwk] },
  }
}

export async function firmarToken(
  llave: LlaveJwt,
  claims: ClaimsPos,
  audiencia: string,
  ahora: Date,
  duracionS = DURACION_MAXIMA_S,
): Promise<{ token: string; expira: Date }> {
  const iat = Math.floor(ahora.getTime() / 1000)
  const exp = iat + Math.min(duracionS, DURACION_MAXIMA_S)
  const token = await new SignJWT({ ...claims })
    .setProtectedHeader({ alg: llave.alg, kid: llave.kid, typ: "JWT" })
    .setSubject(claims.user_id)
    .setIssuer(EMISOR)
    .setAudience(audiencia)
    .setIssuedAt(iat)
    .setExpirationTime(exp)
    .sign(llave.privada)
  return { token, expira: new Date(exp * 1000) }
}

const REGEX_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ROLES: readonly string[] = ["cashier", "cashier_rrpp", "bartender"]

// Verifica firma, emisor, audiencia y vencimiento. Null si no sirve.
export async function verificarToken(
  llave: LlaveJwt,
  token: string,
  audiencia: string,
  ahora: Date,
): Promise<ClaimsPos | null> {
  try {
    const { payload } = await jwtVerify(token, llave.publica, {
      issuer: EMISOR,
      audience: audiencia,
      algorithms: [llave.alg],
      currentDate: ahora,
    })
    const p = payload as Record<string, unknown>
    if (typeof p.user_id !== "string" || !REGEX_UUID.test(p.user_id)) return null
    if (typeof p.club_id !== "string" || !REGEX_UUID.test(p.club_id)) return null
    if (p.sub !== p.user_id) return null
    if (typeof p.role !== "string" || !ROLES.includes(p.role)) return null
    const claims: ClaimsPos = { user_id: p.user_id, club_id: p.club_id, role: p.role as RolToken }
    if (typeof p.cash_register_id === "string" && REGEX_UUID.test(p.cash_register_id)) {
      claims.cash_register_id = p.cash_register_id
    }
    if (typeof p.location_id === "string" && REGEX_UUID.test(p.location_id)) claims.location_id = p.location_id
    return claims
  } catch {
    return null
  }
}

// Para el script de alta y las pruebas: genera un JWK privado nuevo.
export async function generarJwkPrivado(kid: string, alg = "RS256"): Promise<JWK> {
  const { generateKeyPair } = await import("npm:jose@5.9.6")
  const { privateKey } = await generateKeyPair(alg, { extractable: true })
  return { ...(await exportJWK(privateKey)), kid, alg }
}
