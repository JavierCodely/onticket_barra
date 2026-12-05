// Encabezados de seguridad del panel publicado en Vercel (docs/SEGURIDAD.md, T2).
// La CSP del index.html (lib/csp.ts) no puede llevar frame-ancestors: va aca.
import { describe, expect, it } from "vitest"
import texto from "../../vercel.json?raw"

type Regla = { source: string; headers: { key: string; value: string }[] }
const config = JSON.parse(texto) as { headers: Regla[]; rewrites?: unknown; redirects?: unknown }
const deTodo = Object.fromEntries(
  (config.headers.find((r) => r.source === "/(.*)")?.headers ?? []).map((h) => [h.key.toLowerCase(), h.value]),
)

describe("vercel.json: encabezados de seguridad", () => {
  it("nadie puede meter el panel dentro de otra página", () => {
    expect(deTodo["content-security-policy"]).toBe("frame-ancestors 'none'")
    expect(deTodo["x-frame-options"]).toBe("DENY")
  })

  it("nosniff, referrer acotado y HTTPS forzado por dos años", () => {
    expect(deTodo["x-content-type-options"]).toBe("nosniff")
    expect(deTodo["referrer-policy"]).toBe("strict-origin-when-cross-origin")
    expect(deTodo["strict-transport-security"]).toMatch(/max-age=63072000/)
  })

  it("cámara (escáner de la barra) y ubicación (local de Mercado Pago) solo para el propio sitio; micrófono no", () => {
    const permisos = deTodo["permissions-policy"]
    expect(permisos).toContain("camera=(self)")
    expect(permisos).toContain("microphone=()")
    expect(permisos).toContain("geolocation=(self)")
  })

  it("el service worker y el index.html no quedan en caché (la versión nueva llega a los teléfonos)", () => {
    const cache = (source: string) =>
      config.headers.find((r) => r.source === source)?.headers.find((h) => h.key === "Cache-Control")?.value
    expect(cache("/sw.js")).toMatch(/no-cache/)
    expect(cache("/index.html")).toMatch(/no-cache/)
  })

  it("sin reescrituras ni redirecciones: la navegación es por #/", () => {
    expect(config.rewrites).toBeUndefined()
    expect(config.redirects).toBeUndefined()
  })
})
