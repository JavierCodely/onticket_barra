// Caja online RRPP (archivo 33): la misma pantalla que la Caja online; al
// tocar Cobrar se elige Free, Descuento % o Precio fijo para todo el carrito,
// con motivo. Free se entrega manteniendo apretado, sin modal de pago.
import { describe, expect, it, vi } from "vitest"
import { fireEvent, render as renderBase, screen, waitFor, within } from "@testing-library/react"
import type { ReactElement } from "react"
import userEvent from "@testing-library/user-event"
import { ThemeProvider } from "@/features/theme/ThemeProvider"
import { type ApiCajaOnline, type BeneficioRrpp, type Cobro, type ContextoCaja, RechazoCaja } from "./api"
import { CajaOnlineApp } from "./CajaOnlineApp"
import { porcentajeValido, precioValido } from "./RrppDialog"

const render = (ui: ReactElement) => renderBase(<ThemeProvider>{ui}</ThemeProvider>)

const HEINEKEN = "40000000-0000-0000-0000-000000000002"

const CTX: ContextoCaja = {
  rrpp: true,
  movil: false,
  persona: "Rita",
  club: "Club A",
  caja: "Caja 1",
  barra: "Barra A",
  noche_abierta: true,
  mercadopago: { conectado: true, caja_configurada: true, prueba: false },
  productos: [{ id: HEINEKEN, nombre: "Heineken", combo: false, precio: "7000.00", categoria: null, foto: null, stock: 50 }],
  categorias: [],
  pendiente: null,
  promociones: [],
}

function cobro(extra: Partial<Cobro> = {}): Cobro {
  return {
    id: "id-1",
    estado: "approved",
    total: "0.00",
    efectivo: "0.00",
    mercadopago: "0.00",
    orden: null,
    qr: null,
    vence: "2026-11-18T03:10:00.000Z",
    pagoTardio: false,
    creado: "2026-11-18T03:00:00.000Z",
    ticket: "OL-000001",
    rrpp: "free",
    lineas: [{ nombre: "Heineken", cantidad: 1, total: "0.00" }],
    ...extra,
  }
}

// Cotiza como la base: sin beneficio 7000 c/u; con % o precio fijo.
function apiFalsa(cambios: Partial<ApiCajaOnline> = {}): ApiCajaOnline {
  return {
    mesas: vi.fn(() => Promise.resolve([])),
    reservar: vi.fn(() => Promise.resolve([])),
    cancelarReserva: vi.fn(() => Promise.resolve([])),
    contexto: vi.fn(() => Promise.resolve(CTX)),
    cotizar: vi.fn((items: { product_id: string; quantity: number }[], rrpp?: BeneficioRrpp | null) => {
      const lista = items.reduce((s, i) => s + i.quantity * 7000, 0)
      const total =
        rrpp?.tipo === "percentage" ? lista * (1 - Number(rrpp.valor) / 100) : rrpp?.tipo === "total" ? Number(rrpp.valor) : lista
      return Promise.resolve({
        total: total.toFixed(2),
        lista: rrpp ? lista.toFixed(2) : null,
        lineas: items.map((i) => ({
          producto: i.product_id,
          nombre: "Heineken",
          cantidad: i.quantity,
          precio: "7000",
          descuento: "0",
          promocion: null,
          rrpp: rrpp?.tipo ?? null,
          total: String(i.quantity * 7000),
        })),
      })
    }),
    cobrar: vi.fn(() => Promise.resolve(cobro())),
    estado: vi.fn(() => Promise.resolve(cobro())),
    cancelar: vi.fn(() => Promise.resolve(cobro({ estado: "canceled" }))),
    cobros: vi.fn(() => Promise.resolve([cobro()])),
    ...cambios,
  }
}

type Usuario = ReturnType<typeof userEvent.setup>

async function abrirRrpp(user: Usuario) {
  await user.click(await screen.findByRole("button", { name: /Heineken/ }))
  const barra = screen.getByRole("region", { name: "Total y cobro" })
  await waitFor(() => expect(within(barra).getByRole("button", { name: "Cobrar" })).toBeEnabled())
  await user.click(within(barra).getByRole("button", { name: "Cobrar" }))
  return await screen.findByRole("dialog")
}

async function mantener(boton: HTMLElement) {
  expect(boton).toBeEnabled()
  fireEvent.pointerDown(boton, { pointerId: 1 })
  await new Promise((r) => setTimeout(r, 120))
  fireEvent.pointerUp(boton, { pointerId: 1 })
}

describe("valores del beneficio RRPP", () => {
  it("porcentaje de más de 0 y hasta 100; precio fijo mayor a 0", () => {
    expect(porcentajeValido("20")).toBe("20")
    expect(porcentajeValido("12,5")).toBe("12.5")
    expect(porcentajeValido("100")).toBe("100")
    expect(porcentajeValido("0")).toBeNull()
    expect(porcentajeValido("101")).toBeNull()
    expect(porcentajeValido("abc")).toBeNull()
    expect(precioValido("10.000")).toBe("10000.00")
    expect(precioValido("0")).toBeNull()
    expect(precioValido("x")).toBeNull()
  })
})

describe("pantalla de la Caja online RRPP", () => {
  it("Cobrar abre el beneficio: Free, Descuento %, Precio fijo y Cobrar sin descuento", async () => {
    const user = userEvent.setup()
    render(<CajaOnlineApp api={apiFalsa()} onSalir={() => {}} mantenerMs={60} />)
    const modal = await abrirRrpp(user)
    for (const nombre of [/^Free/, /^Descuento %/, /^Precio fijo/, /Cobrar sin descuento/]) {
      expect(within(modal).getByRole("button", { name: nombre })).toBeInTheDocument()
    }
    expect(within(modal).queryByRole("button", { name: /^Efectivo/ })).not.toBeInTheDocument()
  })

  it("Free: pide motivo, se entrega manteniendo apretado y no pasa por el modal de pago", async () => {
    const api = apiFalsa()
    const user = userEvent.setup()
    render(<CajaOnlineApp api={api} onSalir={() => {}} mantenerMs={60} nuevoId={() => "id-1"} />)
    const modal = await abrirRrpp(user)
    await user.click(within(modal).getByRole("button", { name: /^Free/ }))
    const entregar = within(modal).getByRole("button", { name: /Entregar free/ })
    expect(entregar).toBeDisabled()
    await user.type(within(modal).getByLabelText("Motivo"), " Cumpleaños ")
    // Un toque no entrega
    await user.click(entregar)
    expect(api.cobrar).not.toHaveBeenCalled()
    await mantener(entregar)
    await waitFor(() =>
      expect(api.cobrar).toHaveBeenCalledWith("id-1", [{ product_id: HEINEKEN, quantity: 1 }], "0.00", {
        tipo: "free",
        valor: null,
        motivo: "Cumpleaños",
      }),
    )
    expect(await screen.findByText("Free · Entregá")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /^Efectivo/ })).not.toBeInTheDocument()
  })

  it("Free: mientras se entrega muestra la carga", async () => {
    let resolver: (c: Cobro) => void = () => {}
    const api = apiFalsa({ cobrar: vi.fn(() => new Promise<Cobro>((r) => (resolver = r))) })
    const user = userEvent.setup()
    render(<CajaOnlineApp api={api} onSalir={() => {}} mantenerMs={60} />)
    const modal = await abrirRrpp(user)
    await user.click(within(modal).getByRole("button", { name: /^Free/ }))
    await user.type(within(modal).getByLabelText("Motivo"), "DJ")
    await mantener(within(modal).getByRole("button", { name: /Entregar free/ }))
    expect(await within(modal).findByText("Entregando…")).toBeInTheDocument()
    resolver(cobro())
    expect(await screen.findByText("Free · Entregá")).toBeInTheDocument()
  })

  it("Descuento %: la base calcula el total y sigue al modal de pago con ese total", async () => {
    const api = apiFalsa({
      cobrar: vi.fn(() => Promise.resolve(cobro({ rrpp: "percentage", total: "5600.00", efectivo: "5600.00" }))),
    })
    const user = userEvent.setup()
    render(<CajaOnlineApp api={api} onSalir={() => {}} mantenerMs={60} nuevoId={() => "id-1"} />)
    const modal = await abrirRrpp(user)
    await user.click(within(modal).getByRole("button", { name: /^Descuento %/ }))
    await user.type(within(modal).getByLabelText("Porcentaje de descuento"), "20")
    const total = await within(modal).findByRole("status", { name: "Total con descuento" })
    expect(total).toHaveTextContent("5.600")
    expect(api.cotizar).toHaveBeenLastCalledWith([{ product_id: HEINEKEN, quantity: 1 }], {
      tipo: "percentage",
      valor: "20",
      motivo: "",
    })
    const continuar = within(modal).getByRole("button", { name: "Continuar al cobro" })
    expect(continuar).toBeDisabled()
    await user.type(within(modal).getByLabelText("Motivo"), "Mesa VIP")
    await user.click(continuar)

    // El modal de pago de siempre, con el total con descuento
    const pago = await screen.findByRole("dialog")
    expect(within(pago).getByTestId("total-modal")).toHaveTextContent("5.600")
    await user.click(within(pago).getByRole("button", { name: /^Efectivo/ }))
    await user.click(within(pago).getByRole("button", { name: "Monto justo" }))
    await mantener(within(pago).getAllByRole("button").find((b) => /Cobrar/.test(b.textContent ?? ""))!)
    await waitFor(() =>
      expect(api.cobrar).toHaveBeenCalledWith("id-1", [{ product_id: HEINEKEN, quantity: 1 }], "5600.00", {
        tipo: "percentage",
        valor: "20",
        motivo: "Mesa VIP",
      }),
    )
    expect(await screen.findByText("Pagado · Entregá")).toBeInTheDocument()
  })

  it("Precio fijo por debajo del costo: muestra el motivo de la base y no deja seguir", async () => {
    const api = apiFalsa({
      cotizar: vi.fn((_i, rrpp?: BeneficioRrpp | null) =>
        rrpp
          ? Promise.reject(new RechazoCaja("El precio fijo no puede ser menor que el costo del carrito ($2000.00)", 422))
          : Promise.resolve({ total: "7000.00", lineas: [] }),
      ),
    })
    const user = userEvent.setup()
    render(<CajaOnlineApp api={api} onSalir={() => {}} mantenerMs={60} />)
    const modal = await abrirRrpp(user)
    await user.click(within(modal).getByRole("button", { name: /^Precio fijo/ }))
    await user.type(within(modal).getByLabelText("Precio a cobrar por todo"), "1000")
    await user.type(within(modal).getByLabelText("Motivo"), "Amigo")
    expect(await within(modal).findByRole("alert")).toHaveTextContent("menor que el costo")
    expect(within(modal).getByRole("button", { name: "Continuar al cobro" })).toBeDisabled()
  })

  it("Cobrar sin descuento va al modal de pago con el total normal", async () => {
    const api = apiFalsa({ cobrar: vi.fn(() => Promise.resolve(cobro({ rrpp: null, total: "7000.00" }))) })
    const user = userEvent.setup()
    render(<CajaOnlineApp api={api} onSalir={() => {}} mantenerMs={60} nuevoId={() => "id-1"} />)
    const modal = await abrirRrpp(user)
    await user.click(within(modal).getByRole("button", { name: /Cobrar sin descuento/ }))
    const pago = await screen.findByRole("dialog")
    expect(within(pago).getByTestId("total-modal")).toHaveTextContent("7.000")
    await user.click(within(pago).getByRole("button", { name: /^Efectivo/ }))
    await user.click(within(pago).getByRole("button", { name: "Monto justo" }))
    await mantener(within(pago).getAllByRole("button").find((b) => /Cobrar/.test(b.textContent ?? ""))!)
    await waitFor(() =>
      expect(api.cobrar).toHaveBeenCalledWith("id-1", [{ product_id: HEINEKEN, quantity: 1 }], "7000.00"),
    )
  })

  it("pestaña Cobros: marca los free", async () => {
    const user = userEvent.setup()
    render(<CajaOnlineApp api={apiFalsa()} onSalir={() => {}} />)
    await screen.findByRole("button", { name: /Heineken/ })
    await user.click(screen.getByRole("button", { name: /^Cobros/ }))
    const lista = await screen.findByRole("region", { name: "Cobros de la noche" })
    expect(await within(lista).findByText("Free")).toBeInTheDocument()
  })
})
