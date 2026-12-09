import { describe, expect, it } from "vitest"
import sql from "../../../supabase/sql/37_plano_y_mesas.sql?raw"
import {
  anguloDesdeManija,
  centroide,
  duplicarElemento,
  ELEMENTOS,
  historiaCambiar,
  historiaDeshacer,
  historiaNueva,
  historiaRehacer,
  imantar,
  montoDelPlano,
  moverElemento,
  moverPoligono,
  nombreElemento,
  normalizarAngulo,
  nuevoElemento,
  pedidoGuardar,
  problemasDelPlano,
  puntoEnPoligono,
  redimensionarDesdeCentro,
  rotarPunto,
  sectorDe,
  siguienteNumeroMesa,
  tamanioDesdeManija,
  type Elemento,
  type Plano,
  type Punto,
  type Sector,
} from "./plano"

const PISO = { width: 30, height: 20 }
const mesa = (extra: Partial<Elemento> = {}): Elemento => ({
  id: "m1",
  kind: "table",
  shape: "circle",
  x: 2,
  y: 2,
  width: 2,
  height: 2,
  rotation: 0,
  label: null,
  table_number: 1,
  seats: 4,
  ...extra,
})
const cuadrado: Punto[] = [
  [0, 0],
  [10, 0],
  [10, 10],
  [0, 10],
]
const sector = (id: string, points: Punto[], sort_order = 0): Sector => ({ id, name: id, color: "#e11d48", points, sort_order })

describe("geometria del plano", () => {
  it("punto en poligono, tambien en una L (mismo criterio que la base)", () => {
    expect(puntoEnPoligono([5, 5], cuadrado)).toBe(true)
    expect(puntoEnPoligono([15, 5], cuadrado)).toBe(false)
    const ele: Punto[] = [
      [0, 0],
      [10, 0],
      [10, 5],
      [5, 5],
      [5, 10],
      [0, 10],
    ]
    expect(puntoEnPoligono([8, 8], ele)).toBe(false)
    expect(puntoEnPoligono([2, 8], ele)).toBe(true)
    expect(puntoEnPoligono([1, 1], [[0, 0], [1, 1]])).toBe(false)
  })

  it("el sector de un elemento es el ultimo por orden que contiene su centro", () => {
    const grande = sector("Salon", cuadrado, 0)
    const vip = sector("VIP", [[0, 0], [5, 0], [5, 5], [0, 5]], 1)
    expect(sectorDe(mesa(), [grande, vip])?.id).toBe("VIP")
    expect(sectorDe(mesa({ x: 7, y: 7 }), [grande, vip])?.id).toBe("Salon")
    expect(sectorDe(mesa({ x: 20 }), [grande, vip])).toBeNull()
  })

  it("centroide de un rectangulo y de un poligono degenerado", () => {
    expect(centroide(cuadrado)).toEqual([5, 5])
    expect(centroide([[0, 0], [2, 0], [4, 0]])).toEqual([2, 0])
  })

  it("iman de 25 cm y rotacion de un punto", () => {
    expect(imantar(1.13, 0.25)).toBe(1.25)
    expect(imantar(1.12, 0.25)).toBe(1)
    const [x, y] = rotarPunto([1, 0], [0, 0], 90)
    expect(x).toBeCloseTo(0)
    expect(y).toBeCloseTo(1)
  })

  it("mover no saca al elemento del piso", () => {
    expect(moverElemento(mesa(), -5, 100, PISO)).toMatchObject({ x: 0, y: 18 })
    expect(moverElemento(mesa(), 3.333, 4.5, PISO)).toMatchObject({ x: 3.33, y: 4.5 })
  })

  it("cambiar el tamanio deja quieto el centro; la mesa redonda sigue redonda", () => {
    const r = redimensionarDesdeCentro(mesa({ shape: "rect" }), 4, 1)
    expect(r).toMatchObject({ width: 4, height: 1, x: 1, y: 2.5 })
    const c = redimensionarDesdeCentro(mesa(), 3, 1)
    expect(c).toMatchObject({ width: 3, height: 3 })
    expect(redimensionarDesdeCentro(mesa({ shape: "rect" }), 0, 0)).toMatchObject({ width: 0.3, height: 0.3 })
  })

  it("manijas: tamanio con el elemento girado y angulo de a 15 grados", () => {
    const girada = mesa({ shape: "rect", x: 0, y: 0, width: 4, height: 2, rotation: 90 })
    // Centro (2,1). Girada 90: su esquina (4,2) queda en (1,3).
    const t = tamanioDesdeManija(girada, [1, 3])
    expect(t.ancho).toBeCloseTo(4)
    expect(t.alto).toBeCloseTo(2)
    const e = mesa({ x: 0, y: 0, width: 2, height: 2 })
    expect(anguloDesdeManija(e, [1, -5])).toBe(0)
    expect(anguloDesdeManija(e, [5, 1])).toBe(90)
    expect(anguloDesdeManija(e, [5, 1.3])).toBe(90)
    expect(anguloDesdeManija(e, [-5, 1])).toBe(270)
    expect(normalizarAngulo(-15)).toBe(345)
    expect(normalizarAngulo(360)).toBe(0)
  })

  it("mover un sector no lo saca del piso", () => {
    expect(moverPoligono(cuadrado, 25, -3, PISO)).toEqual([
      [20, 0],
      [30, 0],
      [30, 10],
      [20, 10],
    ])
  })
})

describe("mesas y elementos nuevos", () => {
  it("el numero de mesa es el primero libre del club (tambien mira otros pisos)", () => {
    expect(siguienteNumeroMesa([mesa({ table_number: 1 }), mesa({ table_number: 3 })])).toBe(2)
    expect(siguienteNumeroMesa([mesa({ table_number: 1 })], [2, 3])).toBe(4)
    expect(siguienteNumeroMesa([])).toBe(1)
  })

  it("un elemento nuevo aparece centrado con su tamanio; solo la mesa lleva numero y lugares", () => {
    const m = nuevoElemento("n1", "table", [15, 10], PISO, [mesa()])
    expect(m).toMatchObject({ kind: "table", table_number: 2, seats: 4, label: null, width: 1.2 })
    const dj = nuevoElemento("n2", "dj", [15, 10], PISO, [])
    expect(dj).toMatchObject({ kind: "dj", table_number: null, seats: null, label: "Cabina de DJ", x: 13.5, y: 9.25 })
    expect(Object.keys(ELEMENTOS).sort()).toEqual(["bar", "bathroom", "dj", "entrance", "stage", "stairs", "table"])
  })

  it("duplicar una mesa le da otro numero", () => {
    const copia = duplicarElemento(mesa(), "m2", PISO, [mesa()])
    expect(copia).toMatchObject({ id: "m2", table_number: 2, x: 2.5, y: 2.5 })
  })

  it("nombre que se ve", () => {
    expect(nombreElemento(mesa({ table_number: 5 }))).toBe("Mesa 5")
    expect(nombreElemento(mesa({ table_number: 5, label: "Rosa" }))).toBe("Mesa 5 · Rosa")
    expect(nombreElemento({ kind: "bathroom", label: null, table_number: null })).toBe("Baños")
  })
})

describe("guardar", () => {
  const plano: Plano = {
    name: " Planta baja ",
    width: 30,
    height: 20,
    outline: [[0, 0], [1, 1]],
    sectors: [sector("VIP", cuadrado, 7)],
    items: [mesa({ label: "  " }), { ...mesa({ id: "d", kind: "dj", table_number: 9, seats: 3 }) }],
  }

  it("pedido para venue_floor_save: limpio, orden de sectores y sin numero fuera de las mesas", () => {
    const p = pedidoGuardar(plano)
    expect(p.p_floor).toEqual({ name: "Planta baja", width: 30, height: 20, outline: null })
    expect(p.p_sectors[0]).toMatchObject({ id: "VIP", sort_order: 0, color: "#e11d48" })
    expect(p.p_items[0]).toMatchObject({ label: null, table_number: 1, seats: 4 })
    expect(p.p_items[1]).toMatchObject({ kind: "dj", table_number: null, seats: null })
  })

  it("el pedido usa exactamente los campos que lee la base", () => {
    const p = pedidoGuardar(plano)
    for (const campo of Object.keys(p.p_items[0])) expect(sql).toContain(`v_i ->> '${campo}'`)
    for (const campo of Object.keys(p.p_sectors[0])) expect(sql).toMatch(new RegExp(`v_s ->>? '${campo}'`))
    for (const campo of Object.keys(p.p_floor)) expect(sql).toMatch(new RegExp(`p_floor ->>? '${campo}'`))
    expect(sql).toMatch(/public\.venue_floor_save\(\s+p_floor_id uuid, p_revision integer, p_floor jsonb, p_sectors jsonb, p_items jsonb\)/)
  })

  it("los tipos y formas son los que acepta la base", () => {
    const tipos = /venue_items_kind_check\s+CHECK \(kind IN \(([^)]*)\)\)/.exec(sql)?.[1] ?? ""
    expect([...tipos.matchAll(/'([a-z]+)'/g)].map((m) => m[1]).sort()).toEqual(Object.keys(ELEMENTOS).sort())
  })

  it("problemas antes de guardar: numeros repetidos (tambien con otros pisos), sin nombre, tamanio", () => {
    expect(problemasDelPlano({ ...plano, name: "Ok" })).toEqual([])
    expect(problemasDelPlano({ ...plano, items: [mesa(), mesa({ id: "m2" })] })).toContain(
      "Número de mesa repetido en el club: 1.",
    )
    expect(problemasDelPlano(plano, [1])).toContain("Número de mesa repetido en el club: 1.")
    expect(problemasDelPlano({ ...plano, name: " ", width: 2 })).toEqual([
      "El piso necesita un nombre.",
      "El tamaño del piso va de 5 a 500 metros por lado.",
    ])
    expect(problemasDelPlano({ ...plano, sectors: [sector("", [[0, 0], [1, 1]])] })).toEqual([
      "Cada sector necesita un nombre.",
      "El sector «sin nombre» necesita al menos 3 puntos.",
    ])
    expect(problemasDelPlano({ ...plano, items: [mesa({ table_number: null })] })).toContain(
      "Cada mesa necesita un número de 1 a 9999.",
    )
  })
})

describe("precio e inicio de consumicion de una mesa", () => {
  it("monto escrito: miles con punto, decimales con coma, vacio o 0 = sin monto", () => {
    expect(montoDelPlano("100.000")).toBe("100000.00")
    expect(montoDelPlano("100000")).toBe("100000.00")
    expect(montoDelPlano("1500,50")).toBe("1500.50")
    expect(montoDelPlano(" $ 50000 ")).toBe("50000.00")
    expect(montoDelPlano("")).toBeNull()
    expect(montoDelPlano("0")).toBeNull()
    expect(montoDelPlano("abc")).toBeUndefined()
    expect(montoDelPlano("1.5.0")).toBeUndefined()
  })

  it("el inicio necesita precio y no lo supera; se guarda solo en mesas", () => {
    const base: Plano = { name: "PB", width: 30, height: 20, outline: null, sectors: [], items: [] }
    const con = (price: string | null, consumption_amount: string | null) => ({
      ...base,
      items: [mesa({ price, consumption_amount })],
    })
    expect(problemasDelPlano(con("100000.00", "50000.00"))).toEqual([])
    expect(problemasDelPlano(con("100000.00", "100000.00"))).toEqual([])
    expect(problemasDelPlano(con("100000.00", "150000.00"))).toEqual(["El inicio de consumición de la mesa 1 supera su precio."])
    expect(problemasDelPlano(con(null, "5000.00"))).toEqual(["La mesa 1 tiene inicio de consumición pero no precio."])
    const p = pedidoGuardar({
      ...base,
      items: [
        mesa({ price: "100000.00", consumption_amount: "50000.00" }),
        mesa({ id: "d", kind: "dj", table_number: null, price: "1.00", consumption_amount: "1.00" }),
        mesa({ id: "m2", table_number: 2, price: null, consumption_amount: "5.00" }),
      ],
    })
    expect(p.p_items.map((i) => [i.price, i.consumption_amount])).toEqual([
      ["100000.00", "50000.00"],
      [null, null],
      [null, null],
    ])
    expect(nuevoElemento("n", "table", [5, 5], base, [])).toMatchObject({ price: null, consumption_amount: null })
  })
})

describe("deshacer y rehacer", () => {
  it("guarda el pasado, deshace, rehace y un cambio nuevo borra el futuro", () => {
    let h = historiaNueva(1)
    h = historiaCambiar(h, 2)
    h = historiaCambiar(h, 3)
    h = historiaDeshacer(h)
    expect(h.presente).toBe(2)
    h = historiaRehacer(h)
    expect(h.presente).toBe(3)
    h = historiaDeshacer(historiaDeshacer(h))
    expect(h.presente).toBe(1)
    expect(historiaDeshacer(h)).toBe(h)
    h = historiaCambiar(h, 9)
    expect(h.futuro).toEqual([])
    expect(historiaCambiar(h, 9)).toBe(h)
    let tope = historiaNueva(0)
    for (let i = 1; i <= 5; i++) tope = historiaCambiar(tope, i, 3)
    expect(tope.pasado).toEqual([2, 3, 4])
  })
})
