import { assert, assertEquals, assertNotEquals } from "jsr:@std/assert@1.0.13"
import { generarParDeLlaves, type ParDeLlaves, publicaDe } from "./llaves_qr.ts"

function aBytes(b64url: string): Uint8Array<ArrayBuffer> {
  const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/") + "="
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
}

Deno.test("Ed25519: 32 bytes en base64url, y la privada firma lo que la publica verifica", async () => {
  const par = await generarParDeLlaves("register_signing")
  assert(/^[A-Za-z0-9_-]{43}$/.test(par.publica) && /^[A-Za-z0-9_-]{43}$/.test(par.privada))
  assertEquals(aBytes(par.privada).length, 32)
  const privada = await crypto.subtle.importKey("jwk", { kty: "OKP", crv: "Ed25519", d: par.privada, x: par.publica },
    { name: "Ed25519" }, false, ["sign"])
  const publica = await crypto.subtle.importKey("raw", aBytes(par.publica), { name: "Ed25519" }, false, ["verify"])
  const datos = new TextEncoder().encode("C1-000001")
  const firma = await crypto.subtle.sign({ name: "Ed25519" }, privada, datos)
  assert(await crypto.subtle.verify({ name: "Ed25519" }, publica, firma, datos))
})

Deno.test("X25519: dos partes llegan al mismo secreto", async () => {
  const barra = await generarParDeLlaves("bar_encryption")
  const efimera = await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"]) as CryptoKeyPair
  const publicaBarra = await crypto.subtle.importKey("raw", aBytes(barra.publica), { name: "X25519" }, false, [])
  const privadaBarra = await crypto.subtle.importKey("jwk", { kty: "OKP", crv: "X25519", d: barra.privada, x: barra.publica },
    { name: "X25519" }, false, ["deriveBits"])
  const a = await crypto.subtle.deriveBits({ name: "X25519", public: publicaBarra }, efimera.privateKey, 256)
  const b = await crypto.subtle.deriveBits({ name: "X25519", public: efimera.publicKey }, privadaBarra, 256)
  assertEquals(new Uint8Array(a), new Uint8Array(b))
})

Deno.test("cada llamada genera una llave distinta", async () => {
  const a = await generarParDeLlaves("register_signing")
  const b = await generarParDeLlaves("register_signing")
  assertNotEquals(a.privada, b.privada)
})

// Supabase Edge Runtime no implementa exportKey de X25519 ("NotSupportedError:
// Not implemented"): pos-login se caia al crear la primera llave de barra.
// La generacion no puede depender de WebCrypto para estas curvas.
Deno.test("genera las dos llaves aunque WebCrypto no tenga Ed25519 ni X25519 (Supabase)", async () => {
  const subtle = crypto.subtle as unknown as Record<string, unknown>
  const originales = { generateKey: subtle.generateKey, exportKey: subtle.exportKey }
  const noImplementado = () => Promise.reject(new DOMException("Not implemented", "NotSupportedError"))
  subtle.generateKey = noImplementado
  subtle.exportKey = noImplementado
  let firma: ParDeLlaves, barra: ParDeLlaves
  try {
    firma = await generarParDeLlaves("register_signing")
    barra = await generarParDeLlaves("bar_encryption")
  } finally {
    subtle.generateKey = originales.generateKey
    subtle.exportKey = originales.exportKey
  }
  for (const par of [firma, barra]) {
    assert(/^[A-Za-z0-9_-]{43}$/.test(par.publica) && /^[A-Za-z0-9_-]{43}$/.test(par.privada))
  }
})

// Vectores de los RFC: la publica que se calcula es la correcta.
Deno.test("la publica sale de la privada como dicen RFC 8032 (Ed25519) y RFC 7748 (X25519)", () => {
  const hex = (h: string) => Uint8Array.from(h.match(/../g)!.map((b) => parseInt(b, 16)))
  // RFC 8032, 7.1, TEST 1
  assertEquals(
    publicaDe("register_signing", hex("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60")),
    hex("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a"),
  )
  // RFC 7748, 6.1 (Alice)
  assertEquals(
    publicaDe("bar_encryption", hex("77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a")),
    hex("8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a"),
  )
})
