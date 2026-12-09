import { act, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vitest"
import { crearClienteFalso, SESION_DE_PRUEBA } from "@/test/supabaseFalso"
import { VentasPage } from "./VentasPage"

const CLUB = "club-1"
const NOCHE = { id: "n1", started_at: "2026-11-13T23:00:00Z", ended_at: null }
const METODOS = [
  { code: "pix", label: "PIX", active: true },
  { code: "transfer", label: "Transferencia", active: true },
  { code: "cash", label: "Efectivo", active: true },
  { code: "card", label: "Tarjeta", active: false },
]
const JUAN = { id: "u1", full_name: "Juan", role: "cashier", active: true, username: "juan", email: null }
const PEDRO = { id: "u2", full_name: "Pedro", role: "bartender", active: true, username: "pedro", email: null }
const CAJA1 = { id: "c1", name: "Caja 1", inventory_location_id: "l1", active: true }

const MIXTA = {
  id: "v1",
  night_id: "n1",
  ticket_number: "C1-000001",
  total: "5000.00",
  status: "delivered",
  created_at_device: "2026-11-14T02:10:00Z",
  delivered_at: "2026-11-14T02:15:00Z",
  cash_register_id: "c1",
  cash_register_name: "Caja 1",
  cashier_user_id: "u1",
  cashier_name: "Juan",
  delivered_by_name: "Pedro",
  payment_methods: ["pix", "cash"],
  is_mixed: true,
  cash_amount: "3000.00",
  pix_amount: "2000.00",
  transfer_amount: "0",
  outside_night: false,
}
const PENDIENTE = {
  ...MIXTA,
  id: "v2",
  ticket_number: "C1-000002",
  total: "6000.00",
  status: "pending",
  delivered_at: null,
  delivered_by_name: null,
  payment_methods: ["transfer"],
  is_mixed: false,
  cash_amount: "0",
  pix_amount: "0",
  transfer_amount: "6000.00",
}
const RESUMEN_CAJA1 = {
  cash_register_id: "c1",
  cash_register_name: "Caja 1",
  opening_float: "10000.00",
  added_float: "5000.00",
  float_total: "15000.00",
  tickets: 2,
  sales_total: "11000.00",
  cash_sales: "3000.00",
  pix_sales: "2000.00",
  transfer_sales: "6000.00",
  expected_cash: "18000.00",
}

function clienteVentas(extra: Record<string, { data: unknown; error: unknown }[]> = {}) {
  return crearClienteFalso(SESION_DE_PRUEBA, {
    club_nights: [{ data: [NOCHE], error: null }],
    cash_registers: [{ data: [CAJA1], error: null }],
    users: [{ data: [JUAN, PEDRO], error: null }],
    payment_methods: [{ data: METODOS, error: null }],
    v_sales_list: [{ data: [MIXTA, PENDIENTE], error: null }],
    v_night_register_summary: [{ data: [RESUMEN_CAJA1], error: null }],
    ...extra,
  })
}

describe("VentasPage", () => {
  it("lista cajero, metodo (mixto), monto y estado de cada venta, de la noche en curso", async () => {
    const falso = clienteVentas()
    render(<VentasPage client={falso.client} clubId={CLUB} nocheAbierta={NOCHE} />)

    const mixta = await screen.findByRole("button", { name: "Venta C1-000001" })
    expect(within(mixta).getAllByText("Juan").length).toBeGreaterThan(0)
    expect(within(mixta).getByText("Mixto")).toBeInTheDocument()
    expect(within(mixta).getByText("PIX + Efectivo")).toBeInTheDocument()
    expect(within(mixta).getAllByText("$5.000,00").length).toBeGreaterThan(0)
    expect(within(mixta).getByText("Retirado")).toBeInTheDocument()

    const pendiente = screen.getByRole("button", { name: "Venta C1-000002" })
    expect(within(pendiente).getByText("Transferencia")).toBeInTheDocument()
    expect(within(pendiente).getByText("Pendiente")).toBeInTheDocument()

    // por defecto muestra la noche en curso
    expect(falso.consultas).toContainEqual({ tabla: "v_sales_list", metodo: "eq", args: ["night_id", "n1"] })
    expect(falso.consultas).toContainEqual({ tabla: "v_sales_list", metodo: "eq", args: ["club_id", CLUB] })
  })

  it("resumen: el efectivo suma las ventas en efectivo y el cambio dado a la caja", async () => {
    const { client } = clienteVentas()
    render(<VentasPage client={client} clubId={CLUB} nocheAbierta={NOCHE} />)

    expect(await screen.findByLabelText("Efectivo en caja: $18.000,00")).toBeInTheDocument()
    expect(screen.getByText("Ventas $3.000,00 + cambio $15.000,00")).toBeInTheDocument()
    expect(screen.getByLabelText("PIX: $2.000,00")).toBeInTheDocument()
    expect(screen.getByLabelText("Transferencia: $6.000,00")).toBeInTheDocument()
    expect(screen.getByLabelText("Efectivo en Caja 1: $18.000,00")).toBeInTheDocument()
    expect(screen.getByText("inicial $10.000,00 + $5.000,00")).toBeInTheDocument()
    // Sin cobros de Mercado Pago no se muestra el desglose
    expect(screen.queryByText(/Mercado Pago/)).toBeNull()
  })

  it("resumen: lo cobrado con QR de Mercado Pago entra en Transferencia, con el desglose", async () => {
    const { client } = clienteVentas({
      v_night_register_summary: [
        { data: [{ ...RESUMEN_CAJA1, sales_total: "14000.00", mercadopago_sales: "3000.00" }], error: null },
      ],
    })
    render(<VentasPage client={client} clubId={CLUB} nocheAbierta={NOCHE} />)
    expect(await screen.findByLabelText("Transferencia: $9.000,00")).toBeInTheDocument()
    expect(screen.getByText("Transferencia $6.000,00 + Mercado Pago $3.000,00")).toBeInTheDocument()
    expect(screen.getByLabelText("Transferencia en Caja 1: $9.000,00")).toBeInTheDocument()
  })

  it("resumen con impuestos: cada método muestra el neto y en rojo cada impuesto con su total", async () => {
    const { client } = clienteVentas({
      v_night_tax_by_method: [
        {
          data: [
            { cash_register_id: "c1", tax_id: "t1", tax_name: "Tasa fija", method: "cash", amount: "50.00" },
            { cash_register_id: "c1", tax_id: "t2", tax_name: "Ingresos brutos", method: "cash", amount: "90.00" },
            { cash_register_id: "c1", tax_id: "t3", tax_name: "Comision PIX", method: "pix", amount: "60.00" },
            {
              cash_register_id: "c1",
              tax_id: "t4",
              tax_name: "Debitos y creditos",
              method: "transfer",
              amount: "72.00",
            },
          ],
          error: null,
        },
      ],
    })
    render(<VentasPage client={client} clubId={CLUB} nocheAbierta={NOCHE} />)

    // Efectivo en caja es la plata fisica (no cambia); se ve el neto de las ventas y los dos impuestos con su total
    expect(await screen.findByLabelText("Efectivo en caja: $18.000,00")).toBeInTheDocument()
    expect(await screen.findByText("Ventas en efectivo sin impuestos $2.860,00")).toBeInTheDocument()
    const efectivo = screen.getByRole("list", { name: "Impuestos de Efectivo en caja" })
    expect(within(efectivo).getByText("Ingresos brutos")).toBeInTheDocument()
    expect(within(efectivo).getByText("−$90,00")).toBeInTheDocument()
    expect(within(efectivo).getByText("Tasa fija")).toBeInTheDocument()
    expect(within(efectivo).getByText("Total impuestos")).toBeInTheDocument()
    expect(within(efectivo).getByText("−$140,00")).toBeInTheDocument()

    // PIX y transferencia: el numero grande ya es sin impuestos; un solo impuesto, sin "Total impuestos"
    expect(screen.getByLabelText("PIX: $1.940,00")).toBeInTheDocument()
    const pix = screen.getByRole("list", { name: "Impuestos de PIX" })
    expect(within(pix).getByText("Comision PIX")).toBeInTheDocument()
    expect(within(pix).queryByText("Total impuestos")).toBeNull()
    expect(screen.getByLabelText("Transferencia: $5.928,00")).toBeInTheDocument()

    // Total vendido neto: 11000 - 272
    expect(screen.getByLabelText("Total vendido: $10.728,00")).toBeInTheDocument()
    expect(
      within(screen.getByRole("list", { name: "Impuestos de Total vendido" })).getByText("−$272,00"),
    ).toBeInTheDocument()
    expect(screen.getByLabelText("Impuestos de Caja 1: $272,00")).toHaveTextContent("−$272,00")
  })

  it("sin la vista de impuestos por método (archivo 31 sin aplicar) el resumen se ve igual", async () => {
    const { client } = clienteVentas({
      v_night_tax_by_method: [{ data: null, error: { message: "relation does not exist", code: "42P01" } }],
    })
    render(<VentasPage client={client} clubId={CLUB} nocheAbierta={NOCHE} />)
    expect(await screen.findByLabelText("PIX: $2.000,00")).toBeInTheDocument()
    expect(screen.queryByRole("list", { name: /Impuestos de/ })).toBeNull()
  })

  it("los filtros están ocultos y se abren con el botón Filtros, que cuenta los activos", async () => {
    const falso = clienteVentas()
    render(<VentasPage client={falso.client} clubId={CLUB} nocheAbierta={NOCHE} />)
    await screen.findByRole("button", { name: "Venta C1-000001" })
    const boton = screen.getByRole("button", { name: /^Filtros/ })
    expect(boton).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByLabelText("Método de pago")).not.toBeInTheDocument()
    expect(screen.getByText("Noche en curso")).toBeInTheDocument()

    await userEvent.click(boton)
    expect(boton).toHaveAttribute("aria-expanded", "true")
    await userEvent.selectOptions(screen.getByLabelText("Método de pago"), "pix")
    await userEvent.selectOptions(screen.getByLabelText("Estado"), "pending")
    expect(screen.getByLabelText("2 filtros activos")).toBeInTheDocument()

    // Cerrar no borra los filtros; Limpiar si (la noche queda)
    await userEvent.click(boton)
    expect(screen.queryByLabelText("Método de pago")).not.toBeInTheDocument()
    expect(screen.getByLabelText("2 filtros activos")).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "Limpiar" }))
    expect(screen.queryByLabelText(/filtros activos/)).not.toBeInTheDocument()
    expect(screen.getByText("Noche en curso")).toBeInTheDocument()
  })

  it("resumen: lo pagado con el inicio de una mesa no se suma dos veces al total vendido", async () => {
    // Mesa $10.000 en efectivo (con inicio) + pedido de $4.000 pagado con el inicio
    const { client } = clienteVentas({
      v_night_register_summary: [
        { data: [{ ...RESUMEN_CAJA1, sales_total: "15000.00", table_credit_sales: "4000.00" }], error: null },
      ],
      v_sales_list: [
        {
          data: [
            { ...PENDIENTE, id: "v9", ticket_number: "OL-000009", total: "4000.00", payment_methods: ["table_credit"], table_credit_amount: "4000.00" },
            { ...PENDIENTE, id: "v8", ticket_number: "OL-000008", total: "11000.00", payment_methods: ["cash"], table_credit_amount: "0.00" },
          ],
          error: null,
        },
      ],
    })
    render(<VentasPage client={client} clubId={CLUB} nocheAbierta={NOCHE} />)
    expect(await screen.findByLabelText("Total vendido: $11.000,00")).toBeInTheDocument()
    expect(screen.getAllByText(/Consumo de mesa \$4\.000,00 \(ya cobrado con la mesa\)/).length).toBeGreaterThan(0)
    // El Total de la caja y el de la lista tampoco suman el consumo de mesa
    const tablaCajas = screen.getAllByRole("table")[0]
    const columnas = within(tablaCajas).getAllByRole("columnheader").map((c) => c.textContent)
    const filaCaja = within(tablaCajas).getAllByRole("row")[1]
    const celdas = within(filaCaja).getAllByRole("cell").map((c) => c.textContent)
    expect(celdas[columnas.indexOf("Total")]).toBe("$11.000,00")
    expect(screen.getByText(/Total de la lista:/).textContent).toContain("Total de la lista: $11.000,00")
    const fila = await screen.findByRole("button", { name: "Venta OL-000009" })
    expect(fila).toHaveAttribute("data-tipo", "mesa")
    expect(fila.className).toContain("border-l-violet-400")
  })

  it("cada tipo de venta tiene su borde de color: Mercado Pago amarillo, mixto, efectivo, PIX y transferencia", async () => {
    const mp = { ...PENDIENTE, id: "v3", ticket_number: "OL-000001", payment_methods: ["mercadopago"] }
    const efectivo = { ...PENDIENTE, id: "v4", ticket_number: "C1-000004", payment_methods: ["cash"] }
    const pix = { ...PENDIENTE, id: "v5", ticket_number: "C1-000005", payment_methods: ["pix"] }
    const falso = clienteVentas({ v_sales_list: [{ data: [MIXTA, PENDIENTE, mp, efectivo, pix], error: null }] })
    render(<VentasPage client={falso.client} clubId={CLUB} nocheAbierta={NOCHE} />)
    const fila = async (ticket: string) => screen.findByRole("button", { name: `Venta ${ticket}` })
    const casos: [string, string, string][] = [
      ["OL-000001", "mercadopago", "border-l-yellow-400"],
      ["C1-000001", "mixto", "border-l-orange-500"],
      ["C1-000002", "transfer", "border-l-blue-500"],
      ["C1-000004", "cash", "border-l-emerald-500"],
      ["C1-000005", "pix", "border-l-cyan-500"],
    ]
    for (const [ticket, tipo, clase] of casos) {
      const f = await fila(ticket)
      expect(f).toHaveAttribute("data-tipo", tipo)
      expect(f.className).toContain(clase)
    }
    const leyenda = within(screen.getByRole("list", { name: "Colores por tipo de venta" }))
    for (const e of ["Mercado Pago", "Mixto", "Transferencia", "Efectivo", "PIX"]) {
      expect(leyenda.getByText(e)).toBeInTheDocument()
    }
    // Solo los tipos que hay en la lista
    expect(leyenda.queryByText("Caja RRPP")).not.toBeInTheDocument()
  })

  it("filtra por metodo, cajero, estado y fechas (el hasta incluye todo el dia)", async () => {
    const falso = clienteVentas()
    render(<VentasPage client={falso.client} clubId={CLUB} nocheAbierta={NOCHE} />)
    await screen.findByRole("button", { name: "Venta C1-000001" })
    await userEvent.click(screen.getByRole("button", { name: /^Filtros/ }))

    // solo los metodos activos, mas Mixto
    const opcionesMetodo = within(screen.getByLabelText("Método de pago"))
      .getAllByRole("option")
      .map((o) => o.textContent)
    expect(opcionesMetodo).toEqual(["Todos", "PIX", "Transferencia", "Efectivo", "Mixto"])
    // en Cajero/a solo aparecen cajeros
    const opcionesCajero = within(screen.getByLabelText("Cajero/a"))
      .getAllByRole("option")
      .map((o) => o.textContent)
    expect(opcionesCajero).toEqual(["Todos", "Juan"])

    await userEvent.selectOptions(screen.getByLabelText("Método de pago"), "pix")
    expect(falso.consultas).toContainEqual({
      tabla: "v_sales_list",
      metodo: "contains",
      args: ["payment_methods", ["pix"]],
    })
    await userEvent.selectOptions(screen.getByLabelText("Método de pago"), "mixto")
    expect(falso.consultas).toContainEqual({ tabla: "v_sales_list", metodo: "eq", args: ["is_mixed", true] })
    await userEvent.selectOptions(screen.getByLabelText("Cajero/a"), "u1")
    expect(falso.consultas).toContainEqual({ tabla: "v_sales_list", metodo: "eq", args: ["cashier_user_id", "u1"] })
    await userEvent.selectOptions(screen.getByLabelText("Estado"), "pending")
    expect(falso.consultas).toContainEqual({ tabla: "v_sales_list", metodo: "eq", args: ["status", "pending"] })
    await userEvent.type(screen.getByLabelText("Hasta"), "2026-11-14")
    expect(falso.consultas).toContainEqual({
      tabla: "v_sales_list",
      metodo: "lt",
      args: ["created_at_device", "2026-11-15"],
    })
  })

  it("al tocar una venta muestra productos, cantidades y cuanto se pago con cada metodo", async () => {
    const falso = clienteVentas({
      sale_items: [
        {
          data: [{ id: "i1", product_name: "Corona", quantity: 1, unit_price: "5000.00", line_total: "5000.00" }],
          error: null,
        },
      ],
      sale_payments: [
        {
          data: [
            { method: "pix", amount: "2000.00" },
            { method: "cash", amount: "3000.00" },
          ],
          error: null,
        },
      ],
      sale_item_substitutions: [
        { data: [{ sale_item_id: "i1", quantity: 1, substitute_product_name: "Heineken" }], error: null },
      ],
      sale_taxes: [
        {
          data: [
            { tax_name: "Comision PIX", amount: "60.00" },
            { tax_name: "Tasa fija", amount: "50.00" },
          ],
          error: null,
        },
      ],
    })
    render(<VentasPage client={falso.client} clubId={CLUB} nocheAbierta={NOCHE} />)
    await userEvent.click(await screen.findByRole("button", { name: "Venta C1-000001" }))

    expect(await screen.findByText("Ticket C1-000001")).toBeInTheDocument()
    expect(await screen.findByText("Corona")).toBeInTheDocument()
    expect(screen.getByText("Pago mixto")).toBeInTheDocument()
    const pagos = screen.getByRole("region", { name: "Pagos" })
    expect(within(pagos).getByLabelText("PIX: $2.000,00")).toBeInTheDocument()
    expect(within(pagos).getByLabelText("Efectivo: $3.000,00")).toBeInTheDocument()
    expect(screen.getByText("Se entregó 1 × Heineken en su lugar")).toBeInTheDocument()
    const imp = screen.getByRole("region", { name: "Impuestos" })
    expect(within(imp).getByLabelText("Comision PIX: $60,00")).toHaveTextContent("−$60,00")
    expect(within(imp).getByLabelText("Tasa fija: $50,00")).toBeInTheDocument()
    expect(within(imp).getByLabelText("Neto: $4.890,00")).toBeInTheDocument()
    expect(screen.getByText(/por Pedro/)).toBeInTheDocument()
    expect(falso.consultas).toContainEqual({ tabla: "sale_items", metodo: "eq", args: ["sale_id", "v1"] })
  })

  it("vuelto en efectivo: la lista, el detalle (pago con, vuelto y hora) y el filtro Solo con vuelto", async () => {
    const conVuelto = {
      ...PENDIENTE,
      id: "v7",
      ticket_number: "OL-000007",
      total: "60000.00",
      payment_methods: ["cash"],
      is_mixed: false,
      cash_amount: "60000.00",
      cash_tendered: "70000.00",
      cash_change: "10000.00",
    }
    const falso = clienteVentas({
      v_sales_list: [{ data: [conVuelto, PENDIENTE], error: null }],
      sale_items: [{ data: [], error: null }],
      sale_payments: [{ data: [{ method: "cash", amount: "60000.00" }], error: null }],
    })
    render(<VentasPage client={falso.client} clubId={CLUB} nocheAbierta={NOCHE} />)
    const fila = await screen.findByRole("button", { name: "Venta OL-000007" })
    expect(within(fila).getAllByText("Vuelto $10.000,00").length).toBeGreaterThan(0)
    expect(within(screen.getByRole("button", { name: "Venta C1-000002" })).queryByText(/Vuelto/)).toBeNull()
    expect(screen.getByText(/Total de la lista:/).textContent).toContain("Vuelto dado: $10.000,00")

    await userEvent.click(fila)
    const pagos = await screen.findByRole("region", { name: "Pagos" })
    expect(within(pagos).getByLabelText("Pagó con: $70.000,00")).toBeInTheDocument()
    expect(within(pagos).getByLabelText("Vuelto: $10.000,00")).toBeInTheDocument()
    expect(within(pagos).getByText(/salió de la caja a las \d\d:\d\d/)).toBeInTheDocument()
  })

  it("filtro Solo con vuelto", async () => {
    const falso = clienteVentas()
    render(<VentasPage client={falso.client} clubId={CLUB} nocheAbierta={NOCHE} />)
    await screen.findByRole("button", { name: "Venta C1-000001" })
    await userEvent.click(screen.getByRole("button", { name: /^Filtros/ }))
    await userEvent.selectOptions(screen.getByLabelText("Vuelto en efectivo"), "si")
    expect(falso.consultas).toContainEqual({ tabla: "v_sales_list", metodo: "gt", args: ["cash_change", 0] })
    expect(screen.getByLabelText("1 filtros activos")).toBeInTheDocument()
  })

  it("en tiempo real: una venta nueva o un retiro vuelven a leer la lista", async () => {
    const nueva = { ...PENDIENTE, id: "v3", ticket_number: "C1-000003" }
    const falso = clienteVentas({
      v_sales_list: [
        { data: [MIXTA], error: null },
        { data: [nueva, MIXTA], error: null },
      ],
    })
    render(<VentasPage client={falso.client} clubId={CLUB} nocheAbierta={NOCHE} />)
    await screen.findByRole("button", { name: "Venta C1-000001" })
    expect(screen.getByText("En vivo")).toBeInTheDocument()
    expect(
      falso.canales.some((c) => ["sales", "sale_payments", "cash_register_floats"].every((t) => c.tablas.includes(t))),
    ).toBe(true)

    await act(async () => {
      falso.emitir("sales")
      await new Promise((r) => setTimeout(r, 350))
    })
    expect(await screen.findByRole("button", { name: "Venta C1-000003" })).toBeInTheDocument()
  })

  it("agregar cambio a una caja durante la noche (refuerzo)", async () => {
    const falso = clienteVentas()
    render(<VentasPage client={falso.client} clubId={CLUB} nocheAbierta={NOCHE} />)
    await userEvent.click(await screen.findByRole("button", { name: "Agregar cambio a Caja 1" }))
    await userEvent.type(screen.getByLabelText("Monto ($)"), "5000")
    await userEvent.type(screen.getByLabelText("Nota (opcional)"), "Refuerzo 1 AM")
    await userEvent.click(screen.getByRole("button", { name: "Guardar cambio" }))

    expect(falso.inserciones).toContainEqual({
      tabla: "cash_register_floats",
      fila: {
        club_id: CLUB,
        night_id: "n1",
        cash_register_id: "c1",
        kind: "top_up",
        amount: "5000",
        note: "Refuerzo 1 AM",
      },
    })
  })

  it("sin noche en curso avisa que los posnets no venden y no ofrece agregar cambio", async () => {
    const cerrada = { ...NOCHE, ended_at: "2026-11-14T06:00:00Z" }
    const { client } = clienteVentas({ club_nights: [{ data: [cerrada], error: null }] })
    render(<VentasPage client={client} clubId={CLUB} nocheAbierta={null} />)
    expect(await screen.findByText(/los posnets no venden/)).toBeInTheDocument()
    await screen.findByRole("button", { name: "Venta C1-000001" })
    expect(screen.queryByRole("button", { name: /Agregar cambio/ })).not.toBeInTheDocument()
  })

  it("marca las ventas hechas fuera de una noche abierta", async () => {
    const { client } = clienteVentas({ v_sales_list: [{ data: [{ ...PENDIENTE, outside_night: true }], error: null }] })
    render(<VentasPage client={client} clubId={CLUB} nocheAbierta={NOCHE} />)
    const fila = await screen.findByRole("button", { name: "Venta C1-000002" })
    expect(within(fila).getByText("Fuera de noche")).toBeInTheDocument()
  })
})
