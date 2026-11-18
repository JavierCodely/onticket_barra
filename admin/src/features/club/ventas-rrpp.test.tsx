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
const VENTA_COMUN = {
  ...VENTA_RRPP,
  id: "v2",
  ticket_number: "C1-000001",
  cashier_user_id: "u1",
  cashier_name: "Juan",
  is_rrpp: false,
}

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
  {
    issue: "below_cost",
    amount: 800,
    expected_amount: 1000,
    ticket_number: "C2-000010",
    product_name: "Corona",
    rrpp_kind: "fixed",
    rrpp_reason: "Amigo del DJ",
  },
  {
    issue: "wrong_amount",
    amount: 600,
    expected_amount: 500,
    ticket_number: "C2-000011",
    product_name: "Fernet",
    rrpp_kind: "percentage",
    rrpp_reason: "Cumple",
  },
  {
    issue: "not_rrpp_sale",
    amount: 1000,
    expected_amount: null,
    ticket_number: "C1-000005",
    product_name: "Corona",
    rrpp_kind: "free",
    rrpp_reason: "Prueba",
  },
  {
    issue: "taxes_on_rrpp_sale",
    amount: 120,
    expected_amount: 0,
    ticket_number: "C2-000012",
    product_name: null,
    rrpp_kind: null,
    rrpp_reason: null,
  },
  {
    issue: "night_limit_exceeded",
    amount: 3500,
    expected_amount: 3000,
    ticket_number: null,
    product_name: null,
    rrpp_kind: null,
    rrpp_reason: null,
  },
  {
    issue: "missing_taxes",
    amount: 4000,
    expected_amount: null,
    ticket_number: "C1-000007",
    product_name: null,
    rrpp_kind: null,
    rrpp_reason: null,
    cashier_user_id: "u1",
    cashier_name: "Juan",
  },
  {
    issue: "inactive_cashier",
    amount: 8000,
    expected_amount: null,
    ticket_number: "C2-000013",
    product_name: null,
    rrpp_kind: null,
    rrpp_reason: null,
  },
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
    await userEvent.click(screen.getByRole("button", { name: /^Filtros/ }))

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
            {
              id: "i1",
              product_name: "Corona",
              quantity: 2,
              unit_price: 5000,
              line_total: 0,
              discount_amount: 10000,
              rrpp_kind: "free",
              rrpp_value: null,
              rrpp_reason: "Mesa del DJ",
            },
            {
              id: "i2",
              product_name: "Fernet",
              quantity: 1,
              unit_price: 8000,
              line_total: 7200,
              discount_amount: 800,
              rrpp_kind: "percentage",
              rrpp_value: 10,
              rrpp_reason: "Cumpleaños",
            },
            {
              id: "i3",
              product_name: "Gin",
              quantity: 2,
              unit_price: 9000,
              line_total: 17000,
              discount_amount: 1000,
              rrpp_kind: "fixed",
              rrpp_value: 500,
              rrpp_reason: "Lista VIP",
            },
            {
              id: "i4",
              product_name: "Agua",
              quantity: 1,
              unit_price: 2000,
              line_total: 2000,
              discount_amount: 0,
              rrpp_kind: null,
              rrpp_value: null,
              rrpp_reason: null,
            },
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

  it("las ventas de Caja RRPP van en la misma lista, con su borde propio; no hay sección ni tabla aparte", async () => {
    const falso = cliente()
    render(<VentasPage client={falso.client} clubId={CLUB} nocheAbierta={NOCHE} />)
    const rrpp = await screen.findByRole("button", { name: "Venta C2-000010" })
    const comun = screen.getByRole("button", { name: "Venta C1-000001" })
    expect(rrpp).toHaveAttribute("data-tipo", "rrpp")
    expect(rrpp.className).toContain("border-l-fuchsia-500")
    // La venta comun en efectivo tiene otro color
    expect(comun).toHaveAttribute("data-tipo", "cash")
    expect(comun.className).not.toContain("border-l-fuchsia-500")
    expect(
      within(screen.getByRole("list", { name: "Colores por tipo de venta" })).getByText("Caja RRPP"),
    ).toBeInTheDocument()
    expect(screen.queryByRole("heading", { name: "Caja RRPP de la noche" })).not.toBeInTheDocument()
    expect(screen.queryByRole("table", { name: "Totales de Caja RRPP" })).not.toBeInTheDocument()
    // Ni se pide el resumen ni las alertas RRPP
    expect(falso.consultas.some((c) => c.tabla === "v_rrpp_night_totals")).toBe(false)
    expect(falso.consultas.some((c) => c.tabla === "v_rrpp_issues")).toBe(false)
  })

  it("free de la Caja online RRPP: $0, marca Free y su costo en la fila y en el total de la lista", async () => {
    const free = {
      ...VENTA_RRPP,
      id: "v3",
      ticket_number: "OL-000004",
      total: "0.00",
      payment_methods: [],
      cash_amount: 0,
      status: "delivered",
      rrpp_free_cost: 4000,
      rrpp_discount: 0,
    }
    const falso = cliente({ v_sales_list: [{ data: [free, { ...VENTA_COMUN, rrpp_free_cost: 0 }], error: null }] })
    render(<VentasPage client={falso.client} clubId={CLUB} nocheAbierta={NOCHE} />)
    const fila = await screen.findByRole("button", { name: "Venta OL-000004" })
    expect(within(fila).getByText("Free")).toBeInTheDocument()
    expect(within(fila).getAllByText(/Free · costo \$\s?4\.000/).length).toBeGreaterThan(0)
    expect(within(screen.getByRole("button", { name: "Venta C1-000001" })).queryByText(/costo/)).not.toBeInTheDocument()
    expect(screen.getByText(/Free a costo:/)).toBeInTheDocument()
    const select = falso.consultas.find((c) => c.tabla === "v_sales_list" && c.metodo === "select")
    expect(String(select?.args[0])).toContain("rrpp_free_cost")
  })

  it("una base sin el archivo 33 (sin el costo del free) muestra la lista igual", async () => {
    const falso = cliente({
      v_sales_list: [
        { data: null, error: { code: "42703", message: "column v_sales_list.rrpp_free_cost does not exist" } },
        { data: [VENTA_RRPP], error: null },
      ],
    })
    render(<VentasPage client={falso.client} clubId={CLUB} nocheAbierta={NOCHE} />)
    expect(await screen.findByRole("button", { name: "Venta C2-000010" })).toBeInTheDocument()
    expect(screen.queryByText(/Free a costo/)).not.toBeInTheDocument()
  })
})
