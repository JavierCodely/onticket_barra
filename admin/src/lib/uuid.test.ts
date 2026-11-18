import { afterEach, describe, expect, it, vi } from "vitest"
import { nuevoUuid } from "./uuid"

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

afterEach(() => vi.unstubAllGlobals())

describe("nuevoUuid", () => {
  it("devuelve un UUID v4", () => {
    expect(nuevoUuid()).toMatch(V4)
  })

  it("funciona en una página http que no es localhost (sin crypto.randomUUID, como el celular en la red local)", () => {
    const original = globalThis.crypto
    vi.stubGlobal("crypto", { getRandomValues: original.getRandomValues.bind(original) })
    const ids = new Set(Array.from({ length: 200 }, () => nuevoUuid()))
    expect(ids.size).toBe(200)
    for (const id of ids) expect(id).toMatch(V4)
  })
})
