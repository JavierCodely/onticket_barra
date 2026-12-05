import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1.0.13"
import { SignJWT } from "npm:jose@5.9.6"
import { cargarLlaveJwt, firmarToken, generarJwkPrivado, jwkPublico, verificarToken } from "./jwt_pos.ts"

const AHORA = new Date("2026-11-16T23:00:00Z")
const AUD = "onticket-powersync"
const CLAIMS = {
  user_id: "30000000-0000-0000-0000-000000000001",
  club_id: "c0000000-0000-0000-0000-00000000000a",
  role: "cashier" as const,
  cash_register_id: "20000000-0000-0000-0000-000000000001",
}
const llave = await cargarLlaveJwt(JSON.stringify(await generarJwkPrivado("k1")))
const otra = await cargarLlaveJwt(JSON.stringify(await generarJwkPrivado("k2")))

Deno.test("firma y verifica; nunca mas de 1 hora", async () => {
  const { token, expira } = await firmarToken(llave, CLAIMS, AUD, AHORA, 24 * 3600)
  assertEquals(expira.getTime() - AHORA.getTime(), 3600 * 1000)
  assertEquals(await verificarToken(llave, token, AUD, AHORA), CLAIMS)
})

Deno.test("rechaza vencido, otra audiencia, otra llave y token alterado", async () => {
  const { token } = await firmarToken(llave, CLAIMS, AUD, AHORA)
  assertEquals(await verificarToken(llave, token, AUD, new Date(AHORA.getTime() + 3601 * 1000)), null)
  assertEquals(await verificarToken(llave, token, "otra", AHORA), null)
  assertEquals(await verificarToken(otra, token, AUD, AHORA), null)
  const [h, p, s] = token.split(".")
  const payload = JSON.parse(atob(p.replace(/-/g, "+").replace(/_/g, "/")))
  payload.club_id = "c0000000-0000-0000-0000-00000000000b"
  const alterado = [h, btoa(JSON.stringify(payload)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_"), s].join(".")
  assertEquals(await verificarToken(llave, alterado, AUD, AHORA), null)
})

Deno.test("rechaza alg none y HS256 (solo el alg de la llave)", async () => {
  const sinFirma = [
    btoa(JSON.stringify({ alg: "none", typ: "JWT" })).replace(/=+$/, ""),
    btoa(JSON.stringify({ ...CLAIMS, sub: CLAIMS.user_id, iss: "onticket-pos-login", aud: AUD, exp: 9999999999 })).replace(/=+$/, ""),
    "",
  ].join(".")
  assertEquals(await verificarToken(llave, sinFirma, AUD, AHORA), null)
  const hs = await new SignJWT({ ...CLAIMS }).setProtectedHeader({ alg: "HS256" }).setSubject(CLAIMS.user_id)
    .setIssuer("onticket-pos-login").setAudience(AUD).setExpirationTime("1h").sign(new TextEncoder().encode("x".repeat(32)))
  assertEquals(await verificarToken(llave, hs, AUD, AHORA), null)
})

Deno.test("rechaza claims de rol o ids invalidos", async () => {
  for (const malo of [{ role: "club_admin" }, { club_id: "no-uuid" }, { user_id: "x" }]) {
    const { token } = await firmarToken(llave, { ...CLAIMS, ...malo } as never, AUD, AHORA)
    assertEquals(await verificarToken(llave, token, AUD, AHORA), null)
  }
})

Deno.test("jwkPublico es lista blanca; un JSON roto no muestra la llave en el error", async () => {
  const raro = jwkPublico({ kty: "OKP", crv: "Ed25519", x: "X", d: "SECRETO", key_ops: ["sign"], propio: "z" } as never)
  assertEquals(raro as unknown, { kty: "OKP", crv: "Ed25519", x: "X", use: "sig" })
  let mensaje = ""
  try {
    await cargarLlaveJwt('{"kty":"RSA","d":"SECRETO-DE-LA-LLAVE"')
  } catch (e) {
    mensaje = String(e)
  }
  assertEquals(mensaje.includes("SECRETO"), false, mensaje)
  assertEquals(mensaje.includes("no es JSON valido"), true)
})

Deno.test("jwkPublico quita todo lo privado; cargar exige kid, privada y alg asimetrico", async () => {
  const privado = await generarJwkPrivado("k3")
  const publico = jwkPublico(privado) as unknown as Record<string, unknown>
  for (const campo of ["d", "p", "q", "dp", "dq", "qi"]) assert(!(campo in publico))
  assertEquals(publico.kid, "k3")
  await assertRejects(() => cargarLlaveJwt(JSON.stringify({ ...privado, kid: undefined })))
  await assertRejects(() => cargarLlaveJwt(JSON.stringify(publico)))
  await assertRejects(() => cargarLlaveJwt(JSON.stringify({ ...privado, alg: "HS256" })))
})
