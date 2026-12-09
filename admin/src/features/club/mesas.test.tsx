// Mesas (archivo 37): crear pisos, dibujar el plano (mesas, sectores,
// escenario, DJ, baños), guardar el piso entero con su revision, precio e
// inicio de cada mesa, y ver y cancelar las mesas que vende el Cajero Movil.
import { fireEvent, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vitest"
import { crearClienteFalso, SESION_DE_PRUEBA, type RespuestaFalsa } from "@/test/supabaseFalso"
import { MesasPage } from "./MesasPage"

const CLUB = "club-1"
const ok = (data: unknown) => ({ data, error: null })
const PLANTA = { id: "p1", name: "Planta baja", sort_order: 0, width: 30, height: 20, outline: null, revision: 2 }
const TERRAZA = { id: "p2", name: "Terraza", sort_order: 1, width: 20, height: 10, outline: null, revision: 0 }
const MESA_1 = {
  id: "i1",
  floor_id: "p1",
  sector_id: null,
  kind: "table",
  shape: "circle",
  x: "2.00",
  y: "2.00",
  width: "1.20",
  height: "1.20",
  rotation: "0.0",
  label: "Rosa",
  table_number: 1,
  seats: 6,
}
const MESA_TERRAZA = { ...MESA_1, id: "i9", floor_id: "p2", label: null, table_number: 2 }
const NOCHE = { id: "n1", started_at: "2026-12-08T23:00:00Z", ended_at: null }

function cliente(extra: Record<string, RespuestaFalsa[]> = {}) {
  return crearClienteFalso(SESION_DE_PRUEBA, {
    venue_floors: [ok([PLANTA, TERRAZA]), ok([PLANTA, TERRAZA])],
    venue_sectors: [ok([]), ok([])],
    venue_items: [ok([MESA_1, MESA_TERRAZA]), ok([MESA_1, MESA_TERRAZA])],
    ...extra,
  })
}

describe("Mesas: plano del club", () => {
  it("sin pisos invita a crear el primero; el piso se crea con su tamaño", async () => {
    const falso = cliente({
      venue_floors: [ok([]), ok({ ...PLANTA, id: "nuevo", name: "Planta baja", revision: 0 })],
      venue_items: [ok([])],
    })
    render(<MesasPage client={falso.client} clubId={CLUB} nocheAbierta={null} />)
    await userEvent.click(await screen.findByRole("button", { name: /Crear el primer piso/ }))
    await userEvent.type(screen.getByLabelText("Nombre"), "  Planta baja ")
    await userEvent.clear(screen.getByLabelText("Ancho (m)"))
    await userEvent.type(screen.getByLabelText("Ancho (m)"), "3")
    await userEvent.click(screen.getByRole("button", { name: "Crear piso" }))
    expect(await screen.findByText("El tamaño va de 5 a 500 metros por lado.")).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText("Ancho (m)"), "0")
    await userEvent.click(screen.getByRole("button", { name: "Crear piso" }))
    expect(await screen.findByRole("tab", { name: "Planta baja" })).toHaveAttribute("aria-selected", "true")
    const alta = falso.escrituras.find((e) => e.tabla === "venue_floors" && e.operacion === "insert")
    expect(alta?.fila).toEqual({ club_id: CLUB, name: "Planta baja", width: 30, height: 25, sort_order: 0 })
  })

  it("agrega una mesa con el primer número libre del club (mira la terraza) y guarda el piso entero", async () => {
    const falso = cliente({ "rpc:venue_floor_save": [ok(3)] })
    render(<MesasPage client={falso.client} clubId={CLUB} nocheAbierta={null} />)
    const lista = await screen.findByRole("list", { name: "Elementos del piso" })
    expect(within(lista).getByText("Mesa 1 · Rosa")).toBeInTheDocument()

    await userEvent.click(screen.getByRole("button", { name: /Mesa redonda/ }))
    expect(within(lista).getByText("Mesa 3")).toBeInTheDocument() // la 2 esta en la Terraza
    await userEvent.type(screen.getByLabelText("Nombre de la mesa (opcional)"), "Cumple")
    await userEvent.click(screen.getByRole("button", { name: /Escenario/ }))
    await userEvent.click(screen.getByRole("button", { name: /^DJ$/ }))
    await userEvent.click(screen.getByRole("button", { name: /Baños/ }))
    await userEvent.click(screen.getByRole("button", { name: /Sector rectangular/ }))
    expect(screen.getByText("Cambios sin guardar")).toBeInTheDocument()

    await userEvent.click(screen.getByRole("button", { name: "Guardar plano" }))
    expect(await screen.findByText("Plano guardado.")).toBeInTheDocument()
    expect(falso.rpcs).toHaveLength(1)
    const args = falso.rpcs[0].args as {
      p_floor_id: string
      p_revision: number
      p_floor: unknown
      p_sectors: { name: string; color: string; points: unknown[] }[]
      p_items: { kind: string; table_number: number | null; label: string | null; x: number }[]
    }
    expect(falso.rpcs[0].nombre).toBe("venue_floor_save")
    expect(args.p_floor_id).toBe("p1")
    expect(args.p_revision).toBe(2)
    expect(args.p_floor).toEqual({ name: "Planta baja", width: 30, height: 20, outline: null })
    expect(args.p_items.map((i) => [i.kind, i.table_number])).toEqual([
      ["table", 1],
      ["table", 3],
      ["stage", null],
      ["dj", null],
      ["bathroom", null],
    ])
    expect(args.p_items[0]).toMatchObject({ label: "Rosa", x: 2 })
    expect(args.p_items[1].label).toBe("Cumple")
    expect(args.p_sectors).toHaveLength(1)
    expect(args.p_sectors[0]).toMatchObject({ name: "Sector 1", color: "#8b5cf6" })
    expect(args.p_sectors[0].points).toHaveLength(4)
  })

  it("número repetido (también en otro piso): avisa y no deja guardar", async () => {
    const falso = cliente()
    render(<MesasPage client={falso.client} clubId={CLUB} nocheAbierta={null} />)
    await userEvent.click(await screen.findByRole("button", { name: /Mesa cuadrada/ }))
    const numero = screen.getByLabelText("Número")
    await userEvent.clear(numero)
    await userEvent.type(numero, "2{Enter}")
    expect(await screen.findByText("Número de mesa repetido en el club: 2.")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Guardar plano" })).toBeDisabled()
  })

  it("deshacer y descartar vuelven al plano guardado", async () => {
    const falso = cliente()
    render(<MesasPage client={falso.client} clubId={CLUB} nocheAbierta={null} />)
    const lista = await screen.findByRole("list", { name: "Elementos del piso" })
    await userEvent.click(screen.getByRole("button", { name: /Escalera/ }))
    expect(within(lista).getByText("Escalera")).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: /Deshacer/ }))
    expect(within(lista).queryByText("Escalera")).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: /Rehacer/ }))
    expect(within(lista).getByText("Escalera")).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "Descartar" }))
    expect(within(lista).queryByText("Escalera")).not.toBeInTheDocument()
    expect(screen.getByText("Sin cambios")).toBeInTheDocument()
  })

  it("quitar una mesa y editar su tamaño desde las propiedades", async () => {
    const falso = cliente()
    render(<MesasPage client={falso.client} clubId={CLUB} nocheAbierta={null} />)
    const lista = await screen.findByRole("list", { name: "Elementos del piso" })
    await userEvent.click(within(lista).getByText("Mesa 1 · Rosa"))
    const ancho = screen.getByLabelText("Ancho (m)")
    await userEvent.clear(ancho)
    await userEvent.type(ancho, "2{Enter}")
    expect(screen.getByLabelText("Largo (m)")).toHaveValue("2") // redonda: sigue redonda
    await userEvent.click(screen.getByRole("button", { name: /^Quitar$/ }))
    expect(within(lista).queryByText("Mesa 1 · Rosa")).not.toBeInTheDocument()
  })

  it("dibujar un sector tocando el plano: hacen falta 3 puntos", async () => {
    const falso = cliente()
    render(<MesasPage client={falso.client} clubId={CLUB} nocheAbierta={null} />)
    await userEvent.click(await screen.findByRole("button", { name: /Dibujar sector/ }))
    const lienzo = screen.getByRole("img", { name: "Plano de Planta baja" })
    const terminar = screen.getByRole("button", { name: "Terminar" })
    fireEvent.pointerDown(lienzo, { clientX: 10, clientY: 10, pointerId: 1 })
    fireEvent.pointerDown(lienzo, { clientX: 40, clientY: 10, pointerId: 1 })
    expect(terminar).toBeDisabled()
    fireEvent.pointerDown(lienzo, { clientX: 40, clientY: 40, pointerId: 1 })
    expect(screen.getByText(/3 puntos/)).toBeInTheDocument()
    await userEvent.click(terminar)
    expect(screen.getByLabelText("Nombre del sector")).toHaveValue("Sector 1")
    await userEvent.click(screen.getByRole("button", { name: "Color #e11d48" }))
    expect(screen.getByRole("button", { name: "Color #e11d48" })).toHaveAttribute("aria-pressed", "true")
  })

  it("si otra persona guardó antes, lo dice y conserva los cambios", async () => {
    const falso = cliente({
      "rpc:venue_floor_save": [
        { data: null, error: { code: "23514", message: "Otra persona guardo este piso mientras lo editabas: volve a cargarlo" } },
      ],
    })
    render(<MesasPage client={falso.client} clubId={CLUB} nocheAbierta={null} />)
    await userEvent.click(await screen.findByRole("button", { name: /Entrada/ }))
    await userEvent.click(screen.getByRole("button", { name: "Guardar plano" }))
    expect(await screen.findByText(/Otra persona guardó este piso/)).toBeInTheDocument()
    expect(screen.getByText("Cambios sin guardar")).toBeInTheDocument()
  })

  it("con cambios sin guardar no se cambia de piso", async () => {
    const falso = cliente()
    render(<MesasPage client={falso.client} clubId={CLUB} nocheAbierta={null} />)
    await userEvent.click(await screen.findByRole("button", { name: /Barra/ }))
    await userEvent.click(screen.getByRole("tab", { name: "Terraza" }))
    expect(screen.getByText(/Guardá o descartá los cambios/)).toBeInTheDocument()
    expect(screen.getByRole("tab", { name: "Planta baja" })).toHaveAttribute("aria-selected", "true")
    await userEvent.click(screen.getByRole("button", { name: "Descartar" }))
    await userEvent.click(screen.getByRole("tab", { name: "Terraza" }))
    expect(screen.getByRole("tab", { name: "Terraza" })).toHaveAttribute("aria-selected", "true")
    expect(within(screen.getByRole("list", { name: "Elementos del piso" })).getByText("Mesa 2")).toBeInTheDocument()
  })
})

describe("Mesas: precio e inicio de cada mesa (los usa el Cajero Movil)", () => {
  it("se cargan en las propiedades de la mesa, el inicio no supera el precio y se guardan con el piso", async () => {
    const falso = cliente({ "rpc:venue_floor_save": [ok(3)] })
    render(<MesasPage client={falso.client} clubId={CLUB} nocheAbierta={null} />)
    const lista = await screen.findByRole("list", { name: "Elementos del piso" })
    await userEvent.click(within(lista).getByRole("button", { name: "Mesa 1 · Rosa" }))
    const inicio = screen.getByRole("checkbox", { name: "Inicio de consumición" })
    expect(inicio).toBeDisabled() // sin precio no hay inicio
    await userEvent.type(screen.getByLabelText("Precio de la mesa"), "100.000{Enter}")
    expect(inicio).toBeEnabled()
    await userEvent.click(inicio)
    const monto = screen.getByLabelText("Monto del inicio")
    await userEvent.clear(monto)
    await userEvent.type(monto, "150000{Enter}")
    expect(await screen.findByText("El inicio de consumición de la mesa 1 supera su precio.")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Guardar plano" })).toBeDisabled()
    await userEvent.clear(screen.getByLabelText("Monto del inicio"))
    await userEvent.type(screen.getByLabelText("Monto del inicio"), "50000{Enter}")
    await userEvent.click(screen.getByRole("button", { name: "Guardar plano" }))
    expect(await screen.findByText("Plano guardado.")).toBeInTheDocument()
    const items = (falso.rpcs[0].args as { p_items: { id: string; price: string | null; consumption_amount: string | null }[] })
      .p_items
    expect(items.find((i) => i.id === "i1")).toMatchObject({ price: "100000.00", consumption_amount: "50000.00" })
  })
})

describe("Mesas: venta de mesas en la noche (la vende el Cajero Movil)", () => {
  const VENTA = {
    id: "v1",
    item_id: "i1",
    table_number: 1,
    table_label: "Rosa",
    price: "100000.00",
    consumption_amount: "50000.00",
    customer_name: "Familia Pérez",
    cash_register_name: "Caja Mesas",
    sold_by_name: "Marta",
    ticket_number: "OL-000007",
    created_at: "2026-12-09T01:30:00Z",
    cancelled_at: null,
    cancel_reason: null,
    consumption_used: "30000.00",
    consumption_left: "20000.00",
    status: "sold",
    paid_amount: "100000.00",
    customer_phone: null,
    expired_at: null,
  }

  it("sin noche en curso: la mesa sin precio pide cargarlo y no se reserva", async () => {
    const falso = cliente()
    render(<MesasPage client={falso.client} clubId={CLUB} nocheAbierta={null} />)
    await userEvent.click(await screen.findByRole("button", { name: "Venta de mesas" }))
    expect(await screen.findByText(/No hay una noche en curso/)).toBeInTheDocument()
    const mesas = screen.getByRole("list", { name: "Mesas del piso" })
    expect(within(mesas).getByText("Sin precio")).toBeInTheDocument()
    await userEvent.click(within(mesas).getByRole("button", { name: /Mesa 1/ }))
    expect(screen.getByText(/Sin precio: cargalo en Diseño/)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Reservar sin cobrar" })).not.toBeInTheDocument()
    expect(falso.escrituras).toEqual([])
  })

  it("sin noche: reserva una mesa con precio para la proxima noche (la noche la pone la base)", async () => {
    const reserva = {
      ...VENTA,
      id: "r1",
      status: "reserved",
      paid_amount: "0.00",
      cash_register_name: null,
      ticket_number: null,
      sold_by_name: "Ana",
      customer_name: "Gómez",
      customer_phone: "11 5555-0000",
      consumption_used: "0.00",
      consumption_left: "0.00",
    }
    const falso = cliente({
      venue_items: [ok([{ ...MESA_1, price: "100000.00" }, MESA_TERRAZA]), ok([{ ...MESA_1, price: "100000.00" }, MESA_TERRAZA])],
      v_table_bookings: [ok([]), ok(reserva)],
      table_bookings: [ok(null)],
    })
    render(<MesasPage client={falso.client} clubId={CLUB} nocheAbierta={null} />)
    await userEvent.click(await screen.findByRole("button", { name: "Venta de mesas" }))
    expect(await screen.findByText(/es para la próxima noche/)).toBeInTheDocument()
    const mesas = screen.getByRole("list", { name: "Mesas del piso" })
    await userEvent.click(within(mesas).getByRole("button", { name: /Mesa 1/ }))
    await userEvent.click(screen.getByRole("button", { name: "Reservar sin cobrar" }))
    expect(await screen.findByText("Escribí el nombre del cliente.")).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText("Cliente"), " Gómez ")
    await userEvent.type(screen.getByLabelText("Teléfono (opcional)"), "11 5555-0000")
    await userEvent.click(screen.getByRole("button", { name: "Reservar sin cobrar" }))
    expect(await within(mesas).findByText("Reservada")).toBeInTheDocument()
    const alta = falso.escrituras.find((e) => e.tabla === "table_bookings" && e.operacion === "insert")
    const fila = alta?.fila as Record<string, unknown>
    expect(Object.keys(fila).sort()).toEqual(["club_id", "customer_name", "customer_phone", "id", "item_id"])
    expect(fila).toMatchObject({ club_id: CLUB, item_id: "i1", customer_name: "Gómez", customer_phone: "11 5555-0000" })
    const elegida = screen.getByRole("complementary", { name: "Mesa elegida" })
    expect(elegida).toHaveTextContent(/Falta\$\s?100\.000/)
    expect(within(elegida).getByRole("button", { name: "Cancelar la reserva" })).toBeInTheDocument()
    expect(elegida).toHaveTextContent("Todavía no se cobró nada")
  })

  it("muestra quién la vendió, con qué caja y el inicio usado; se cancela con motivo y queda para devolver", async () => {
    const falso = cliente({
      v_table_bookings: [ok([VENTA]), ok({ ...VENTA, cancelled_at: "2026-12-09T02:00:00Z", cancel_reason: "Error" })],
      table_bookings: [ok(null)],
    })
    render(<MesasPage client={falso.client} clubId={CLUB} nocheAbierta={NOCHE} />)
    await userEvent.click(await screen.findByRole("button", { name: "Venta de mesas" }))
    const mesas = await screen.findByRole("list", { name: "Mesas del piso" })
    expect(await within(mesas).findByText("Vendida")).toBeInTheDocument()
    await userEvent.click(within(mesas).getByRole("button", { name: /Mesa 1/ }))
    const elegida = screen.getByRole("complementary", { name: "Mesa elegida" })
    expect(elegida).toHaveTextContent("Marta")
    expect(elegida).toHaveTextContent("Caja Mesas · OL-000007")
    expect(elegida).toHaveTextContent(/Usado\$\s?30\.000/)
    expect(elegida).toHaveTextContent(/Le queda\$\s?20\.000/)

    await userEvent.click(screen.getByRole("button", { name: "Cancelar la venta" }))
    expect(await screen.findByText("Escribí el motivo de la cancelación.")).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText("Motivo para cancelar"), "Error")
    await userEvent.click(screen.getByRole("button", { name: "Cancelar la venta" }))
    expect(await screen.findByText("La venta queda cobrada: devolvé la plata.")).toBeInTheDocument()
    const cancelar = falso.escrituras.find((e) => e.tabla === "table_bookings" && e.operacion === "update")
    expect(cancelar?.fila).toMatchObject({ cancel_reason: "Error" })
    expect(cancelar?.filtros).toContainEqual({ metodo: "eq", args: ["id", "v1"] })
    expect(falso.escrituras.some((e) => e.operacion === "insert")).toBe(false)
  })
})

describe("Mesas: anchos de pantalla (regla 28)", () => {
  it.each([375, 768, 1280])("a %i px: barras que bajan de línea, lienzo que no desborda y botones de 44 px", async (ancho) => {
    window.innerWidth = ancho
    const falso = cliente()
    render(<MesasPage client={falso.client} clubId={CLUB} nocheAbierta={null} />)
    await screen.findByRole("list", { name: "Elementos del piso" })
    for (const barra of screen.getAllByRole("toolbar")) expect(barra.className).toContain("flex-wrap")
    expect(screen.getByRole("tablist", { name: "Pisos" }).className).toContain("flex-wrap")
    const lienzo = screen.getByRole("img", { name: "Plano de Planta baja" })
    expect(lienzo.parentElement?.className).toMatch(/w-full/)
    expect(lienzo.parentElement?.className).toMatch(/overflow-hidden/)
    // La grilla de dos columnas solo desde escritorio; en el telefono las propiedades van debajo.
    expect(lienzo.parentElement?.parentElement?.className).toContain("lg:grid-cols-")
    // Los botones HTML (las mesas del dibujo se eligen tambien desde la lista).
    const botones = screen.getAllByRole("button").filter((b) => !(b instanceof SVGElement))
    expect(botones.length).toBeGreaterThan(15)
    for (const b of botones) expect(b.className).toMatch(/\bh-11\b|size-11|min-h-11/)
  })
})
