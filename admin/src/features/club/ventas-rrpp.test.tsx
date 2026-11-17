// Caja RRPP en Ventas (archivo 24, reglas 37 a 41): marca en la lista,
// filtro, descuentos y free con motivo en el detalle, totales de la noche
// por Caja RRPP con tope y exceso, y las alertas de control.
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vitest"
import { crearClienteFalso, SESION_DE_PRUEBA, type RespuestaFalsa } from "@/test/supabaseFalso"
import { VentasPage } from "./VentasPage"

const CLUB = "club-1"
const NOCHE = { id: "n1", started_at: "2026-11-13T23:00:00Z", ended_at: null }
const METODOS = [{ code: "cash", label: "Efectivo", active: true }]
const JUAN = { id: "u1", full_name: "Juan", role: "cashier", active: true, username: "juan", email: null }
const ROCIO = { id: "u4", full_name: "Rocío", role: "cashier_rrpp", active: true, username: "rocio", email: null }
const PEDRO = { id: "u2", full_name: "Pedro", role: "bartender", active: true, username: "pedro", email: null }

const VENTA_RRPP = {
  id: "v1",
  night_id: "n1",
  ticket_number: "C2-000010",
  total: "4000.00",
  status: "pending",
  created_at_device: "2026-11-14T02:10:00Z",
  delivered_at: null,
  cash_register_id: "c2",
  cash_register_name: "Caja 2",
  cashier_user_id: "u4",
  cashier_name: "Rocío",
  delivered_by_name: null,
  payment_methods: ["cash"],
  is_mixed: false,
  cash_amount: 4000,
  pix_amount: 0,
  transfer_amount: 0,
  outside_night: false,
  is_rrpp: true,
}
const VENTA_COMUN = { ...VENTA_RRPP, id: "v2", ticket_number: "C1-000001", cashier_user_id: "u1", cashier_name: "Juan", is_rrpp: false }

// Como los manda PostgREST: numeric como numero.
const TOTAL_ROCIO = {
  cashier_user_id: "u4",
  cashier_name: "Rocío",
  sales_count: 3,
  collected: 12000,
  discount_lines: 2,
  discount_amount: 1500,
  free_units: 2,
  free_cost: 2000,
  free_list_value: 10000,
  total_benefit: 3500,
  night_limit: 3000,
  excess_amount: 500,
  limit_exceeded: true,
}
const TOTAL_MICA = {
  ...TOTAL_ROCIO,
  cashier_user_id: "u5",
  cashier_name: "Mica",
  discount_lines: 1,
  total_benefit: 1000,
  excess_amount: 0,
  limit_exceeded: false,
}

const PROBLEMAS = [
  { issue: "below_cost", amount: 800, expected_amount: 1000, ticket_number: "C2-000010", product_name: "Corona", rrpp_kind: "fixed", rrpp_reason: "Amigo del DJ" },
  { issue: "wrong_amount", amount: 600, expected_amount: 500, ticket_number: "C2-000011", product_name: "Fernet", rrpp_kind: "percentage", rrpp_reason: "Cumple" },
  { issue: "not_rrpp_sale", amount: 1000, expected_amount: null, ticket_number: "C1-000005", product_name: "Corona", rrpp_kind: "free", rrpp_reason: "Prueba" },
  { issue: "taxes_on_rrpp_sale", amount: 120, expected_amount: 0, ticket_number: "C2-000012", product_name: null, rrpp_kind: null, rrpp_reason: null },
  { issue: "night_limit_exceeded", amount: 3500, expected_amount: 3000, ticket_number: null, product_name: null, rrpp_kind: null, rrpp_reason: null },
  { issue: "missing_taxes", amount: 4000, expected_amount: null, ticket_number: "C1-000007", product_name: null, rrpp_kind: null, rrpp_reason: null, cashier_user_id: "u1", cashier_name: "Juan" },
  { issue: "inactive_cashier", amount: 8000, expected_amount: null, ticket_number: "C2-000013", product_name: null, rrpp_kind: null, rrpp_reason: null },
].map((p, i) => ({
  sale_id: p.ticket_number ? `s${i}` : null,
  sale_item_id: p.product_name ? `i${i}` : null,
  cashier_user_id: "u4",
  cashier_name: "Rocío",
  occurred_at: "2026-11-14T02:30:00Z",
  ...p,
}))

function cliente(extra: Record<string, RespuestaFalsa[]> = {}) {
  return crearClienteFalso(SESION_DE_PRUEBA, {
    club_nights: [{ data: [NOCHE], error: null }],
    cash_registers: [{ data: [], error: null }],
    users: [{ data: [JUAN, ROCIO, PEDRO], error: null }],
    payment_methods: [{ data: METODOS, error: null }],
    v_sales_list: [{ data: [VENTA_RRPP, VENTA_COMUN], error: null }],
    v_night_register_summary: [{ data: [], error: null }],
    v_rrpp_night_totals: [{ data: [TOTAL_MICA, TOTAL_ROCIO], error: null }],
    v_rrpp_issues: [{ data: PROBLEMAS, error: null }],
    ...extra,
  })
}

describe("Ventas: Caja RRPP", () => {
  it("marca 'RRPP' solo en las ventas de una Caja RRPP y pide is_rrpp a v_sales_list", async () => {
    const falso = cliente()
    render(<VentasPage client={falso.client} clubId={CLUB} nocheAbierta={NOCHE} />)
    const rrpp = await screen.findByRole("button", { name: "Venta C2-000010" })
    expect(within(rrpp).getByText("RRPP")).toBeInTheDocument()
    expect(within(screen.getByRole("button", { name: "Venta C1-000001" })).queryByText("RRPP")).not.toBeInTheDocument()
    const select = falso.consultas.find((c) => c.tabla === "v_sales_list" && c.metodo === "select")
    expect(String(select?.args[0])).toContain("is_rrpp")
  })

  it("filtro 'Tipo de venta' (solo Caja RRPP o sin ella) y Cajero/a incluye a la Caja RRPP", async () => {
    const falso = cliente()
    render(<VentasPage client={falso.client} clubId={CLUB} nocheAbierta={NOCHE} />)
    await screen.findByRole("button", { name: "Venta C2-000010" })

    const cajeros = within(screen.getByLabelText("Cajero/a"))
      .getAllByRole("option")
      .map((o) => o.textContent)
    expect(cajeros).toEqual(["Todos", "Juan", "Rocío"]) // sin la barra

    await userEvent.selectOptions(screen.getByLabelText("Tipo de venta"), "si")
    expect(falso.consultas).toContainEqual({ tabla: "v_sales_list", metodo: "eq", args: ["is_rrpp", true] })
    await userEvent.selectOptions(screen.getByLabelText("Tipo de venta"), "no")
    expect(falso.consultas).toContainEqual({ tabla: "v_sales_list", metodo: "eq", args: ["is_rrpp", false] })
  })

  it("detalle: Free, descuento % y fijo por unidad con su monto y su motivo", async () => {
    const falso = cliente({
      sale_items: [
        {
          data: [
            { id: "i1", product_name: "Corona", quantity: 2, unit_price: 5000, line_total: 0, discount_amount: 10000, rrpp_kind: "free", rrpp_value: null, rrpp_reason: "Mesa del DJ" },
            { id: "i2", product_name: "Fernet", quantity: 1, unit_price: 8000, line_total: 7200, discount_amount: 800, rrpp_kind: "percentage", rrpp_value: 10, rrpp_reason: "Cumpleaños" },
            { id: "i3", product_name: "Gin", quantity: 2, unit_price: 9000, line_total: 17000, discount_amount: 1000, rrpp_kind: "fixed", rrpp_value: 500, rrpp_reason: "Lista VIP" },
            { id: "i4", product_name: "Agua", quantity: 1, unit_price: 2000, line_total: 2000, discount_amount: 0, rrpp_kind: null, rrpp_value: null, rrpp_reason: null },
          ],
          error: null,
        },
      ],
      sale_payments: [{ data: [{ method: "cash", amount: 26200 }], error: null }],
    })
    render(<VentasPage client={falso.client} clubId={CLUB} nocheAbierta={NOCHE} />)
    await userEvent.click(await screen.findByRole("button", { name: "Venta C2-000010" }))
    await screen.findByText("Corona")

    const free = screen.getByLabelText("RRPP de Corona")
    expect(within(free).getByText("Free")).toBeInTheDocument()
    expect(within(free).getByText("−$10.000,00")).toBeInTheDocument()
    expect(within(free).getByText("Motivo: Mesa del DJ")).toBeInTheDocument()

    const porcentaje = screen.getByLabelText("RRPP de Fernet")
    expect(within(porcentaje).getByText("Descuento RRPP 10 %")).toBeInTheDocument()
    expect(within(porcentaje).getByText("−$800,00")).toBeInTheDocument()
    expect(within(porcentaje).getByText("Motivo: Cumpleaños")).toBeInTheDocument()

    const fijo = screen.getByLabelText("RRPP de Gin")
    expect(within(fijo).getByText("Descuento RRPP $500,00 por unidad")).toBeInTheDocument()
    expect(within(fijo).getByText("−$1.000,00")).toBeInTheDocument()

    // Una linea sin beneficio RRPP no muestra nada de mas
    expect(screen.queryByLabelText("RRPP de Agua")).not.toBeInTheDocument()
    const pedido = falso.consultas.find((c) => c.tabla === "sale_items" && c.metodo === "select")
    expect(String(pedido?.args[0])).toMatch(/discount_amount, rrpp_kind, rrpp_value, rrpp_reason/)
  })

  it("resumen RRPP de la noche: por Caja RRPP, con tope y exceso resaltado", async () => {
    const falso = cliente()
    render(<VentasPage client={falso.client} clubId={CLUB} nocheAbierta={NOCHE} />)

    const tabla = await screen.findByRole("table", { name: "Totales de Caja RRPP" })
    const rocio = within(tabla).getByRole("row", { name: "Caja RRPP Rocío" })
    expect(within(rocio).getByText("Tope superado")).toBeInTheDocument()
    expect(rocio.className).toContain("bg-destructive/10")
    expect(within(rocio).getByText("$12.000,00")).toBeInTheDocument() // cobrado
    expect(within(rocio).getByText("2 líneas")).toBeInTheDocument()
    expect(within(rocio).getByText("2 u.")).toBeInTheDocument()
    expect(within(rocio).getByText("a costo $2.000,00")).toBeInTheDocument()
    expect(within(rocio).getByLabelText("Beneficio de Rocío: $3.500,00")).toBeInTheDocument()
    expect(within(rocio).getByText("$3.000,00")).toBeInTheDocument() // tope
    expect(within(rocio).getByLabelText("Exceso de Rocío: $500,00")).toBeInTheDocument()

    const mica = within(tabla).getByRole("row", { name: "Caja RRPP Mica" })
    expect(within(mica).queryByText("Tope superado")).not.toBeInTheDocument()
    expect(within(mica).getByText("1 línea")).toBeInTheDocument()

    // Siempre del club y la noche elegidos (regla 26)
    expect(falso.consultas).toContainEqual({ tabla: "v_rrpp_night_totals", metodo: "eq", args: ["club_id", CLUB] })
    expect(falso.consultas).toContainEqual({ tabla: "v_rrpp_night_totals", metodo: "eq", args: ["night_id", "n1"] })
    expect(falso.consultas).toContainEqual({ tabla: "v_rrpp_issues", metodo: "eq", args: ["club_id", CLUB] })
    expect(falso.consultas).toContainEqual({ tabla: "v_rrpp_issues", metodo: "eq", args: ["night_id", "n1"] })
  })

  it("responsive (regla 28): la tabla RRPP se desplaza dentro de su caja, nunca la página", async () => {
    const { client } = cliente()
    render(<VentasPage client={client} clubId={CLUB} nocheAbierta={NOCHE} />)
    const tabla = await screen.findByRole("table", { name: "Totales de Caja RRPP" })
    expect(tabla.parentElement?.className).toContain("overflow-x-auto")
    // Textos largos (motivo, producto) se cortan dentro de la tarjeta
    const alertas = screen.getByRole("region", { name: "Alertas de Caja RRPP" })
    expect(within(alertas).getByText("Motivo: Amigo del DJ").className).toContain("break-words")
  })

  it("sin tope configurado muestra 'Sin tope'", async () => {
    const { client } = cliente({
      v_rrpp_night_totals: [{ data: [{ ...TOTAL_MICA, night_limit: null }], error: null }],
      v_rrpp_issues: [{ data: [], error: null }],
    })
    render(<VentasPage client={client} clubId={CLUB} nocheAbierta={NOCHE} />)
    const fila = await screen.findByRole("row", { name: "Caja RRPP Mica" })
    expect(within(fila).getByText("Sin tope")).toBeInTheDocument()
    expect(screen.queryByRole("region", { name: "Alertas de Caja RRPP" })).not.toBeInTheDocument()
  })

  it("alertas para el encargado, con un texto en castellano por cada problema", async () => {
    const { client } = cliente()
    render(<VentasPage client={client} clubId={CLUB} nocheAbierta={NOCHE} />)
    const alertas = await screen.findByRole("region", { name: "Alertas de Caja RRPP" })
    expect(within(alertas).getByText("Alertas para el encargado (7)")).toBeInTheDocument()
    expect(within(alertas).getByText("Cobrado por debajo del costo")).toBeInTheDocument()
    expect(within(alertas).getByText("Cobrado $800,00; costo $1.000,00")).toBeInTheDocument()
    expect(within(alertas).getByText("Descuento mal calculado")).toBeInTheDocument()
    expect(within(alertas).getByText("Descuento $600,00; debía ser $500,00")).toBeInTheDocument()
    expect(within(alertas).getByText("Descuento RRPP de un cajero común")).toBeInTheDocument()
    expect(within(alertas).getByText("Impuestos en venta RRPP")).toBeInTheDocument()
    expect(within(alertas).getByText("Impuestos $120,00")).toBeInTheDocument()
    expect(within(alertas).getByText("Tope de la noche superado")).toBeInTheDocument()
    expect(within(alertas).getByText("Beneficio $3.500,00; tope $3.000,00")).toBeInTheDocument()
    expect(within(alertas).getByText("Motivo: Amigo del DJ")).toBeInTheDocument()
    expect(within(alertas).getByText(/Ticket C2-000010 · Corona · Descuento fijo por unidad/)).toBeInTheDocument()
  })

  it("tope superado (sin venta), venta sin impuestos y Caja RRPP inactiva (sin línea) se muestran bien", async () => {
    const { client } = cliente()
    render(<VentasPage client={client} clubId={CLUB} nocheAbierta={NOCHE} />)
    const alertas = await screen.findByRole("region", { name: "Alertas de Caja RRPP" })
    const item = (texto: string) => within(alertas).getByText(texto).closest("li") as HTMLElement

    // night_limit_exceeded: sale_id, ticket y producto vacios -> solo quien
    const tope = item("Tope de la noche superado")
    expect(within(tope).getByText("Rocío")).toBeInTheDocument()
    expect(tope).not.toHaveTextContent("Ticket")
    expect(tope).not.toHaveTextContent("null")
    expect(tope).not.toHaveTextContent("Motivo")

    const sinImpuestos = item("Venta sin impuestos (cajero común)")
    expect(within(sinImpuestos).getByText("Juan · Ticket C1-000007")).toBeInTheDocument()
    expect(within(sinImpuestos).getByText("Pagado con métodos con impuesto: $4.000,00")).toBeInTheDocument()
    expect(sinImpuestos).not.toHaveTextContent("null")

    const inactiva = item("Caja RRPP inactiva")
    expect(within(inactiva).getByText("Rocío · Ticket C2-000013")).toBeInTheDocument()
    expect(within(inactiva).getByText("Total de la venta: $8.000,00")).toBeInTheDocument()
  })

  it("las alertas se ven aunque la noche no tenga ventas RRPP (venta común sin impuestos)", async () => {
    const { client } = cliente({
      v_rrpp_night_totals: [{ data: [], error: null }],
      v_rrpp_issues: [{ data: PROBLEMAS.filter((p) => p.issue === "missing_taxes"), error: null }],
    })
    render(<VentasPage client={client} clubId={CLUB} nocheAbierta={NOCHE} />)
    const alertas = await screen.findByRole("region", { name: "Alertas de Caja RRPP" })
    expect(within(alertas).getByText("Venta sin impuestos (cajero común)")).toBeInTheDocument()
    expect(screen.getByText("No hubo ventas de Caja RRPP en esta noche.")).toBeInTheDocument()
  })

  it("noche sin ventas RRPP: lo dice, sin tabla ni alertas", async () => {
    const { client } = cliente({ v_rrpp_night_totals: [{ data: [], error: null }], v_rrpp_issues: [{ data: [], error: null }] })
    render(<VentasPage client={client} clubId={CLUB} nocheAbierta={NOCHE} />)
    expect(await screen.findByText("No hubo ventas de Caja RRPP en esta noche.")).toBeInTheDocument()
    expect(screen.queryByRole("table", { name: "Totales de Caja RRPP" })).not.toBeInTheDocument()
  })

  it("si el resumen RRPP falla (permiso o red), avisa sin perder la lista de ventas", async () => {
    const { client } = cliente({
      v_rrpp_night_totals: [{ data: null, error: { code: "42501", message: "permission denied for view v_rrpp_night_totals" } }],
    })
    render(<VentasPage client={client} clubId={CLUB} nocheAbierta={NOCHE} />)
    expect(await screen.findByText("No se pudo cargar el resumen de Caja RRPP.")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Venta C2-000010" })).toBeInTheDocument()
    expect(screen.queryByText("No se pudieron cargar las ventas.")).not.toBeInTheDocument()
  })

  it("con 'Todas las noches' no pide el resumen RRPP (es por noche)", async () => {
    const falso = cliente()
    render(<VentasPage client={falso.client} clubId={CLUB} nocheAbierta={NOCHE} />)
    await screen.findByRole("table", { name: "Totales de Caja RRPP" })
    const antes = falso.consultas.filter((c) => c.tabla === "v_rrpp_night_totals" && c.metodo === "select").length
    await userEvent.selectOptions(screen.getByLabelText("Noche"), "")
    await screen.findByText("No hay ventas con estos filtros.")
    expect(falso.consultas.filter((c) => c.tabla === "v_rrpp_night_totals" && c.metodo === "select").length).toBe(antes)
    expect(screen.queryByRole("heading", { name: "Caja RRPP de la noche" })).not.toBeInTheDocument()
  })
})
