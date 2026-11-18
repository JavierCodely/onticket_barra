import { describe, expect, it } from "vitest"
import html from "../../index.html?raw"
import { conCsp, politica, scriptsEnLinea } from "./csp"

// Hash de mentira: alcanza para ver que cada script en linea entra por su hash.
const falso = (c: string) => `H${c.length}`

describe("Content-Security-Policy del panel", () => {
  it("el único script en línea es el del tema, y entra solo por su hash (sin 'unsafe-inline' ni 'unsafe-eval')", () => {
    const enLinea = scriptsEnLinea(html)
    expect(enLinea).toHaveLength(1)
    expect(enLinea[0]).toContain("onticket-theme")
    const p = politica(html, "https://abc.supabase.co", falso)
    const scripts = p.split("; ").find((d) => d.startsWith("script-src"))!
    expect(scripts).toBe(`script-src 'self' 'sha256-H${enLinea[0].length}'`)
    expect(p).not.toMatch(/unsafe-eval/)
  })

  it("conecta solo con el propio sitio y el proyecto de Supabase (también Realtime por wss)", () => {
    const p = politica(html, "https://abc.supabase.co/", falso)
    expect(p).toContain("connect-src 'self' https://abc.supabase.co wss://abc.supabase.co")
    expect(p).toContain("img-src 'self' data: blob: https://abc.supabase.co")
    expect(p).toContain("object-src 'none'")
    expect(p).toContain("base-uri 'self'")
    // Sin URL: cualquier proyecto de Supabase, nunca cualquier sitio
    expect(politica(html, undefined, falso)).toContain("connect-src 'self' https://*.supabase.co wss://*.supabase.co")
  })

  it("va primero en el head, antes de cualquier script", () => {
    const salida = conCsp(html, "https://abc.supabase.co", falso)
    expect(salida.indexOf("Content-Security-Policy")).toBeLessThan(salida.indexOf("<script"))
  })
})
