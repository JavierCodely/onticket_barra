import { describe, expect, it } from "vitest"
import { enArgentina, leerCoordenadas, pareceClavePublica, textoCoordenadas } from "./coordenadas"

describe("coordenadas del local", () => {
  it("acepta lo que copia Google Maps, coma decimal y sin espacio", () => {
    expect(leerCoordenadas("-26.021917, -54.606702")).toEqual({ latitud: -26.021917, longitud: -54.606702 })
    expect(leerCoordenadas("(-26.02, -54.6)")).toEqual({ latitud: -26.02, longitud: -54.6 })
    expect(leerCoordenadas("-26,02 -54,61")).toEqual({ latitud: -26.02, longitud: -54.61 })
    expect(leerCoordenadas("-26.02,-54.6")).toEqual({ latitud: -26.02, longitud: -54.6 })
    expect(leerCoordenadas("-26.02; -54.6")).toEqual({ latitud: -26.02, longitud: -54.6 })
  })

  it("rechaza lo que no son dos números", () => {
    for (const t of ["", "-26.02", "a, b", "-26.02, -54.6, 3", "26°01'S 54°36'W", "-26,02,-54,6"]) {
      expect(leerCoordenadas(t)).toBeNull()
    }
  })

  it("Argentina: nota latitud y longitud invertidas o sin el signo menos", () => {
    expect(enArgentina({ latitud: -26.02, longitud: -54.6 })).toBe(true)
    expect(enArgentina({ latitud: -34.6, longitud: -58.38 })).toBe(true)
    expect(enArgentina({ latitud: -54.6, longitud: -26.02 })).toBe(false)
    expect(enArgentina({ latitud: 26.02, longitud: -54.6 })).toBe(false)
    expect(textoCoordenadas({ latitud: -26.0219171, longitud: -54.6 })).toBe("-26.021917, -54.600000")
  })

  it("distingue la Public Key del Access Token", () => {
    expect(pareceClavePublica("APP_USR-0a1b2c3d-1111-2222-3333-444455556666")).toBe(true)
    expect(pareceClavePublica("APP_USR-1111111111111111-111111-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-123")).toBe(false)
  })
})
