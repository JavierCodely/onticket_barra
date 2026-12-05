import { describe, expect, it } from "vitest"
import { BARRA_VIP, CORONA, DEPOSITO, PEDRO, SESION, CLUB_A } from "@/test/barra"
import { armarRecarga, validarCantidad } from "./recarga"
import type { StockProducto } from "./repositorio"

const corona: StockProducto = {
  product_id: CORONA,
  name: "Corona",
  category_id: null,
  image_url: null,
  units_per_box: 6,
  en_barra: 3,
  en_deposito: 20,
  pendiente: 0,
}

describe("recarga de la barra", () => {
  it("recarga en unidades o en cajas (el libro guarda unidades)", () => {
    expect(validarCantidad("5", "unidades", "to_bar", corona)).toEqual({ ok: true, cantidad: 5 })
    expect(validarCantidad("3", "cajas", "to_bar", corona)).toEqual({ ok: true, cantidad: 18 })
  })

  it("no recarga más de lo que la barra ve en el depósito", () => {
    expect(validarCantidad("20", "unidades", "to_bar", corona).ok).toBe(true)
    expect(validarCantidad("21", "unidades", "to_bar", corona)).toEqual({ ok: false, error: "En el depósito hay 20." })
    expect(validarCantidad("4", "cajas", "to_bar", corona).ok).toBe(false)
    expect(validarCantidad("1", "unidades", "to_bar", { ...corona, en_deposito: null }).ok).toBe(false)
    expect(validarCantidad("1", "unidades", "to_bar", { ...corona, en_deposito: -2 })).toEqual({
      ok: false,
      error: "En el depósito hay 0.",
    })
  })

  it("no devuelve más de lo que hay en la barra", () => {
    expect(validarCantidad("3", "unidades", "to_storage", corona)).toEqual({ ok: true, cantidad: 3 })
    expect(validarCantidad("4", "unidades", "to_storage", corona)).toEqual({ ok: false, error: "En la barra hay 3." })
  })

  it("rechaza lo que no es un entero de 1 o más", () => {
    for (const t of ["", "0", "-1", "1.5", "abc", "2e3"]) {
      expect(validarCantidad(t, "unidades", "to_storage", corona).ok, t).toBe(false)
    }
    expect(validarCantidad("100001", "unidades", "to_bar", { ...corona, en_deposito: 1e9 }).ok).toBe(false)
  })

  it("la fila sale de la sesión: club, barra y quién; id generado en el aparato (regla 13)", () => {
    const fila = armarRecarga(SESION, DEPOSITO, CORONA, "to_bar", 12, new Date("2026-11-17T02:00:00Z"), () => "id-1")
    expect(fila).toEqual({
      id: "id-1",
      club_id: CLUB_A,
      location_id: BARRA_VIP,
      storage_location_id: DEPOSITO,
      product_id: CORONA,
      direction: "to_bar",
      quantity: 12,
      user_id: PEDRO,
      occurred_at: "2026-11-17T02:00:00.000Z",
    })
  })
})
