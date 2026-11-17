import { describe, expect, it } from "vitest"
import sql from "../../../supabase/sql/24_caja_rrpp.sql?raw"
import {
  describirDescuentoRrpp,
  detalleProblemaRrpp,
  ETIQUETA_PROBLEMA_RRPP,
  etiquetaProblemaRrpp,
  TIPO_RRPP,
} from "./rrpp"

describe("Caja RRPP: textos", () => {
  it("Free, descuento % y fijo por unidad (numeric llega como número o texto)", () => {
    expect(describirDescuentoRrpp({ rrpp_kind: "free", rrpp_value: null })).toBe("Free")
    expect(describirDescuentoRrpp({ rrpp_kind: "percentage", rrpp_value: "12.50" })).toBe("Descuento RRPP 12,5 %")
    expect(describirDescuentoRrpp({ rrpp_kind: "percentage", rrpp_value: 10 })).toBe("Descuento RRPP 10 %")
    expect(describirDescuentoRrpp({ rrpp_kind: "fixed", rrpp_value: 1500 })).toBe("Descuento RRPP $1.500,00 por unidad")
    expect(describirDescuentoRrpp({ rrpp_kind: null, rrpp_value: null })).toBeNull()
  })

  it("cada problema de v_rrpp_issues tiene su texto en castellano", () => {
    // Los codigos que arma la vista (archivo 24, F6)
    // Codigos de la vista: los literales de "THEN 'x'", "ELSE 'x'" y "SELECT 'x',"
    const inicio = sql.indexOf("CREATE VIEW public.v_rrpp_issues")
    const vista = sql.slice(inicio, sql.indexOf("COMMENT ON VIEW public.v_rrpp_issues", inicio))
    const enBase = [
      ...new Set([...vista.matchAll(/(?:THEN|ELSE|SELECT)\s+'([a-z_]+)'/g)].map((m) => m[1])),
    ].sort()
    expect(enBase).toContain("missing_taxes")
    expect(enBase).toContain("inactive_cashier")
    expect(Object.keys(ETIQUETA_PROBLEMA_RRPP).sort()).toEqual(enBase)
    expect(etiquetaProblemaRrpp("below_cost")).toBe("Cobrado por debajo del costo")
    expect(etiquetaProblemaRrpp("wrong_amount")).toBe("Descuento mal calculado")
    expect(etiquetaProblemaRrpp("not_rrpp_sale")).toBe("Descuento RRPP de un cajero común")
    expect(etiquetaProblemaRrpp("taxes_on_rrpp_sale")).toBe("Impuestos en venta RRPP")
    expect(etiquetaProblemaRrpp("night_limit_exceeded")).toBe("Tope de la noche superado")
    expect(etiquetaProblemaRrpp("missing_taxes")).toBe("Venta sin impuestos (cajero común)")
    expect(etiquetaProblemaRrpp("inactive_cashier")).toBe("Caja RRPP inactiva")
    expect(etiquetaProblemaRrpp("nuevo")).toBe("nuevo")
  })

  it("el detalle usa amount y expected_amount según el problema", () => {
    expect(detalleProblemaRrpp({ issue: "below_cost", amount: 800, expected_amount: "1000.00" })).toBe(
      "Cobrado $800,00; costo $1.000,00",
    )
    expect(detalleProblemaRrpp({ issue: "wrong_amount", amount: "600", expected_amount: 500 })).toBe(
      "Descuento $600,00; debía ser $500,00",
    )
    expect(detalleProblemaRrpp({ issue: "not_rrpp_sale", amount: 1000, expected_amount: null })).toBe("Descuento $1.000,00")
    expect(detalleProblemaRrpp({ issue: "taxes_on_rrpp_sale", amount: 120, expected_amount: 0 })).toBe("Impuestos $120,00")
    expect(detalleProblemaRrpp({ issue: "night_limit_exceeded", amount: 3500, expected_amount: 3000 })).toBe(
      "Beneficio $3.500,00; tope $3.000,00",
    )
    expect(detalleProblemaRrpp({ issue: "missing_taxes", amount: 4000, expected_amount: null })).toBe(
      "Pagado con métodos con impuesto: $4.000,00",
    )
    expect(detalleProblemaRrpp({ issue: "inactive_cashier", amount: "8000.00", expected_amount: null })).toBe(
      "Total de la venta: $8.000,00",
    )
  })

  it("los tipos coinciden con el CHECK de sale_items (percentage, fixed, free)", () => {
    for (const tipo of Object.keys(TIPO_RRPP)) expect(sql).toContain(`rrpp_kind = '${tipo}'`)
  })
})
