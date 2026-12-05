import { describe, expect, it } from "vitest"
import { lecturaEstable, type EstadoSync } from "./motor"

const BASE: EstadoSync = {
  conectado: true,
  conectando: false,
  sincronizado: true,
  ultimaSync: null,
  pendientes: 0,
  errorSubida: null,
}

describe("lecturaEstable", () => {
  it("mismo objeto mientras los valores no cambian; uno nuevo cuando cambian", () => {
    let actual = { ...BASE }
    const leer = lecturaEstable(() => ({ ...actual }))
    const a = leer()
    expect(leer()).toBe(a)
    actual = { ...BASE, pendientes: 2 }
    const b = leer()
    expect(b).not.toBe(a)
    expect(b.pendientes).toBe(2)
    expect(leer()).toBe(b)
  })
})
