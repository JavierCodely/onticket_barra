// Reglas de la sustitucion en la barra (regla 20).
import { describe, expect, it } from "vitest"
import { AGUA, COMBO, CORONA, FERNET, SESION, VENTA } from "@/test/barra"
import type { ItemVenta, ProductoLocal } from "./repositorio"
import { armarSustitucion, disponibles, validarSustitucion } from "./sustitucion"

const producto = (id: string, name: string, extra: Partial<ProductoLocal> = {}): ProductoLocal => ({
  id,
  name,
  kind: "product",
  price: "5000.00",
  active: 1,
  ...extra,
})

const comun: ItemVenta = {
  id: "item-1",
  product_id: CORONA,
  product_name: "Corona",
  quantity: 2,
  es_combo: false,
  sustituidas: 0,
  sustituidas_por_componente: {},
  componentes: [],
}

const combo: ItemVenta = {
  id: "item-2",
  product_id: COMBO,
  product_name: "Combo previa",
  quantity: 2,
  es_combo: true,
  sustituidas: 1,
  sustituidas_por_componente: { [FERNET]: 1 },
  componentes: [
    { product_id: FERNET, name: "Fernet con coca", quantity: 1 },
    { product_id: CORONA, name: "Corona", quantity: 2 },
  ],
}

describe("sustitucion en la barra", () => {
  const agua = producto(AGUA, "Agua")
  const base = { item: comun, componenteId: null, sustituto: agua, cantidad: 1, motivo: "out_of_stock" as const }

  it("cuantas unidades quedan: producto comun y cada producto del combo", () => {
    expect(disponibles(comun, null)).toBe(2)
    expect(disponibles({ ...comun, sustituidas: 2 }, null)).toBe(0)
    expect(disponibles(combo, FERNET)).toBe(1)
    expect(disponibles(combo, CORONA)).toBe(4)
    expect(disponibles(combo, AGUA)).toBe(0)
  })

  it("rechaza lo que la base rechazaria", () => {
    expect(validarSustitucion(base)).toBeNull()
    expect(validarSustitucion({ ...base, sustituto: null })).toMatch(/Elegí qué producto/)
    expect(validarSustitucion({ ...base, sustituto: producto(CORONA, "Corona") })).toMatch(/distinto/)
    expect(validarSustitucion({ ...base, sustituto: producto(COMBO, "Combo", { kind: "combo" }) })).toMatch(
      /no un combo/,
    )
    expect(validarSustitucion({ ...base, sustituto: producto(AGUA, "Agua", { active: 0 }) })).toMatch(/inhabilitado/)
    expect(validarSustitucion({ ...base, cantidad: 3 })).toBe("Como mucho 2 unidades.")
    expect(validarSustitucion({ ...base, cantidad: 0 })).toMatch(/1 o más/)
    expect(validarSustitucion({ ...base, item: combo, componenteId: null })).toMatch(/del combo/)
    expect(validarSustitucion({ ...base, item: combo, componenteId: FERNET, cantidad: 2 })).toBe("Como mucho 1 unidad.")
  })

  it("arma la fila: lo vendido, lo entregado, la barra y quien autoriza", () => {
    const fila = armarSustitucion(
      { ...base, item: combo, componenteId: CORONA, cantidad: 2 },
      VENTA,
      SESION,
      "s-1",
      new Date("2026-11-16T03:00:00Z"),
    )
    expect(fila).toEqual({
      id: "s-1",
      club_id: SESION.club.id,
      sale_id: VENTA,
      sale_item_id: "item-2",
      quantity: 2,
      reason: "out_of_stock",
      original_product_id: CORONA,
      original_product_name: "Corona",
      substitute_product_id: AGUA,
      substitute_product_name: "Agua",
      component_product_id: CORONA,
      location_id: SESION.barraId,
      authorized_by_user_id: SESION.persona.id,
      occurred_at: "2026-11-16T03:00:00.000Z",
    })
    expect(armarSustitucion(base, VENTA, SESION, "s-2", new Date()).component_product_id).toBeNull()
  })
})
