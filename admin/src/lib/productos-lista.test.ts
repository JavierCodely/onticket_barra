import { describe, expect, it } from "vitest"
import { estadoStock, filtrarYOrdenar, margenDe, paraBuscar, STOCK_BAJO } from "./productos-lista"

const P = (id: string, name: string, price: string | number, cost: string | number, extra: object = {}) => ({
  id,
  name,
  sku: null as string | null,
  price,
  cost,
  active: true,
  ...extra,
})

describe("margen", () => {
  it("precio - costo y su % sobre el precio, en centavos", () => {
    expect(margenDe("1000.00", "400.00")).toEqual({ monto: "600.00", centavos: 60000n, porcentaje: "60 %" })
    // 0,1 + 0,2 en float daria 0,30000000000000004: en centavos no.
    expect(margenDe(0.3, 0.1).monto).toBe("0.20")
    expect(margenDe("1500", "1000.5").porcentaje).toBe("33,3 %")
    // Bajo el costo: margen negativo. Precio 0: sin porcentaje.
    expect(margenDe("100", "150").monto).toBe("-50.00")
    expect(margenDe("100", "150").porcentaje).toBe("-50 %")
    expect(margenDe("0", "0").porcentaje).toBeNull()
  })
})

describe("estado del stock", () => {
  it("sin (0 o negativo), bajo (menos de una caja o de STOCK_BAJO) y ok", () => {
    expect(estadoStock(0, null)).toBe("sin")
    expect(estadoStock(-3, 6)).toBe("sin")
    expect(estadoStock(STOCK_BAJO - 1, null)).toBe("bajo")
    expect(estadoStock(STOCK_BAJO, null)).toBe("ok")
    // Viene por caja de 24: con 20 sueltas falta una caja.
    expect(estadoStock(20, 24)).toBe("bajo")
    expect(estadoStock(24, 24)).toBe("ok")
  })
})

describe("buscar y ordenar", () => {
  const stock: Record<string, number> = { a: 10, b: -2, c: 3, d: 0 }
  const enDeposito = (id: string) => stock[id] ?? 0
  const lista = [
    P("a", "Fernét Branca", "3000", "1500", { sku: "FER-750" }),
    P("b", "agua", "500", "100"),
    P("c", "Cerveza", "1500", "1400"),
    P("d", "Vino", "3000", "2500", { active: false }),
  ]
  const base = { busqueda: "", orden: "nombre" as const, ocultarInhabilitados: false, enDeposito }
  const ids = (x: { id: string }[]) => x.map((p) => p.id)

  it("busca por nombre o SKU sin tildes ni mayusculas", () => {
    expect(paraBuscar("  Fernét ")).toBe("fernet")
    expect(ids(filtrarYOrdenar(lista, { ...base, busqueda: "FERNET" }))).toEqual(["a"])
    expect(ids(filtrarYOrdenar(lista, { ...base, busqueda: "fer-7" }))).toEqual(["a"])
    expect(ids(filtrarYOrdenar(lista, { ...base, busqueda: "zzz" }))).toEqual([])
  })

  it("oculta los inhabilitados solo si se pide", () => {
    expect(ids(filtrarYOrdenar(lista, base))).toContain("d")
    expect(ids(filtrarYOrdenar(lista, { ...base, ocultarInhabilitados: true }))).not.toContain("d")
  })

  it("ordena por nombre, stock (menos primero), precio y margen (mayor primero), con desempate por nombre", () => {
    expect(ids(filtrarYOrdenar(lista, base))).toEqual(["b", "c", "a", "d"])
    expect(ids(filtrarYOrdenar(lista, { ...base, orden: "stock" }))).toEqual(["b", "d", "c", "a"])
    // Fernet y Vino cuestan lo mismo: desempata el nombre.
    expect(ids(filtrarYOrdenar(lista, { ...base, orden: "precio" }))).toEqual(["a", "d", "c", "b"])
    expect(ids(filtrarYOrdenar(lista, { ...base, orden: "margen" }))).toEqual(["a", "d", "b", "c"])
  })

  it("no cambia la lista original", () => {
    const copia = [...lista]
    filtrarYOrdenar(lista, { ...base, orden: "precio" })
    expect(lista).toEqual(copia)
  })
})
