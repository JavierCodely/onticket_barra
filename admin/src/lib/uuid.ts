// UUID v4 para los ids que genera el aparato (regla 13: clave de
// idempotencia). crypto.randomUUID solo existe en paginas https o en
// localhost: en el celular por la red local (http://192.168...) no esta y
// la caja quedaba trabada en "Cobrando...". getRandomValues si esta siempre.
export function nuevoUuid(): string {
  const c = globalThis.crypto
  if (typeof c.randomUUID === "function") return c.randomUUID()
  const b = c.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("")
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}
