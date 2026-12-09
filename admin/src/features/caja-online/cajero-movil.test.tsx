// Cajero Movil (archivo 38): vende mesas del plano al precio del
// administrador y cobra pedidos de mesas vendidas con el inicio de
// consumicion (una vez por cobro; lo que sobra queda para el proximo).
import { describe, expect, it, vi } from "vitest"
import { fireEvent, render as renderBase, screen, waitFor, within } from "@testing-library/react"
import type { ReactElement } from "react"
import userEvent from "@testing-library/user-event"
import { ThemeProvider } from "@/features/theme/ThemeProvider"
import {
  type ApiCajaOnline,
  type Cobro,
  conInicio,
  type ContextoCaja,
  crearApiCajaOnline,
  type MesaMovil,
  SesionVencida,
} from "./api"
import { CajaOnlineApp } from "./CajaOnlineApp"

const render = (ui: ReactElement) => renderBase(<ThemeProvider>{ui}</ThemeProvider>)

const HEINEKEN = "40000000-0000-0000-0000-000000000002"
const MESA5 = "1e000000-0000-0000-0000-000000000005"
const MESA6 = "1e000000-0000-0000-0000-000000000006"
const RESERVA5 = "c1000000-0000-0000-0000-0000000000e5"

const CTX: ContextoCaja = {
  rrpp: false,
  movil: true,
  persona: "Marta",
  club: "Club A",
  caja: "Caja Mesas",
  barra: "Barra A",
  noche_abierta: true,
  mercadopago: { conectado: true, caja_configurada: true, prueba: false },
  productos: [{ id: HEINEKEN, nombre: "Heineken", combo: false, precio: "6000.00", categoria: null, foto: null, stock: 20 }],
  categorias: [],
  pendiente: null,
  promociones: [],
}

function mesa(extra: Partial<MesaMovil>): MesaMovil {
  return {
    id: MESA5,
    piso: "Planta baja",
    sector: "VIP",
    color: "#a855f7",
    numero: 5,
    nombre: "Rosa",
    lugares: 6,
    precio: "100000.00",
    inicio: "50000.00",
    reserva: null,
    vendidaA: null,
    vendidaPor: null,
    cliente: null,
    saldo: null,
    cobrandose: false,
    estado: "free",
    precioReserva: null,
    pagado: null,
    telefono: null,
    nocheAbierta: true,
    ...extra,
  }
}

const LIBRE = mesa({})
const VENDIDA = mesa({
  reserva: RESERVA5,
  vendidaPor: "Marta",
  cliente: "Familia Perez",
  saldo: "50000.00",
  estado: "sold",
  precioReserva: "100000.00",
  pagado: "100000.00",
})
const SIN_PRECIO = mesa({ id: MESA6, numero: 6, nombre: null, precio: null, inicio: null })

function cobro(extra: Partial<Cobro> = {}): Cobro {
  return {
    id: "id-1",
    estado: "approved",
    total: "100000.00",
    efectivo: "100000.00",
    mercadopago: "0.00",
    orden: null,
    qr: null,
    vence: "2026-12-08T03:10:00.000Z",
    pagoTardio: false,
    creado: "2026-12-08T03:00:00.000Z",
    ticket: "OL-000001",
    tipo: "table",
    mesa: 5,
    inicio: "0.00",
    lineas: [],
    ...extra,
  }
}

function apiFalsa(mesas: MesaMovil[], cambios: Partial<ApiCajaOnline> = {}): ApiCajaOnline {
  return {
    contexto: vi.fn(() => Promise.resolve(CTX)),
    mesas: vi.fn(() => Promise.resolve(mesas)),
    cotizar: vi.fn((items, _rrpp, reserva) =>
      Promise.resolve({
        total: String(items.reduce((s: number, i: { quantity: number }) => s + i.quantity * 6000, 0)),
        saldoInicio: reserva ? "50000.00" : null,
        lineas: items.map((i: { product_id: string; quantity: number }) => ({
          producto: i.product_id,
          nombre: "Heineken",
          cantidad: i.quantity,
          precio: "6000",
          descuento: "0",
          promocion: null,
          total: String(i.quantity * 6000),
        })),
      }),
    ),
    cobrar: vi.fn(() => Promise.resolve(cobro())),
    estado: vi.fn(() => Promise.resolve(cobro())),
    cancelar: vi.fn(() => Promise.resolve(cobro({ estado: "canceled" }))),
    cobros: vi.fn(() => Promise.resolve([])),
    reservar: vi.fn(() => Promise.resolve(mesas)),
    cancelarReserva: vi.fn(() => Promise.resolve(mesas)),
    ...cambios,
  }
}

async function mantener(boton: HTMLElement) {
  expect(boton).toBeEnabled()
  fireEvent.pointerDown(boton, { pointerId: 1 })
  await new Promise((r) => setTimeout(r, 120))
  fireEvent.pointerUp(boton, { pointerId: 1 })
}

describe("inicio de consumicion en el pedido", () => {
  it("se descuenta hasta el total; lo que sobra queda; sin usarlo se paga todo", () => {
    expect(conInicio("30000", "50000.00", true)).toEqual({ inicio: 3000000, aPagar: 0 })
    expect(conInicio("24000", "20000.00", true)).toEqual({ inicio: 2000000, aPagar: 400000 })
    expect(conInicio("24000", "20000.00", false)).toEqual({ inicio: 0, aPagar: 2400000 })
    expect(conInicio("24000", null, true)).toEqual({ inicio: 0, aPagar: 2400000 })
  })
})

describe("cliente de caja-online: Cajero Movil", () => {
  const config = { supabaseUrl: "https://x.supabase.co", publishableKey: "sb_publishable_x", token: async () => "tok" }

  it("vender una mesa manda la mesa sin productos; el pedido manda la venta de la mesa", async () => {
    const f = vi.fn(async (_u: string, _i: RequestInit) => new Response(JSON.stringify({ ok: true, cobro: cobro() })))
    const api = crearApiCajaOnline({ ...config, fetch: f as unknown as typeof fetch })
    await api.cobrar("id-1", [], "100000.00", null, { mesa: { id: MESA5, cliente: "Ana" } })
    await api.cobrar("id-2", [{ product_id: HEINEKEN, quantity: 1 }], "0.00", null, {
      consumo: { reserva: RESERVA5, usar: true },
    })
    await api.cotizar([{ product_id: HEINEKEN, quantity: 1 }], null, RESERVA5)
    const cuerpos = f.mock.calls.map(([, init]) => JSON.parse(String(init.body)))
    expect(cuerpos).toEqual([
      { accion: "cobrar", id: "id-1", items: [], efectivo: "100000.00", mesa: { id: MESA5, cliente: "Ana" } },
      {
        accion: "cobrar",
        id: "id-2",
        items: [{ product_id: HEINEKEN, quantity: 1 }],
        efectivo: "0.00",
        consumo: { reserva: RESERVA5, usar: true },
      },
      { accion: "cotizar", items: [{ product_id: HEINEKEN, quantity: 1 }], consumo: { reserva: RESERVA5 } },
    ])
  })
})

describe("pantalla del Cajero Movil", () => {
  it("abre en Mesas: libres con su precio, vendidas con su saldo; una sin precio no se toca", async () => {
    render(<CajaOnlineApp api={apiFalsa([VENDIDA, SIN_PRECIO])} onSalir={() => {}} />)
    const lista = await screen.findByRole("region", { name: "Mesas" })
    await within(lista).findAllByRole("button", { name: /^Mesa 5/ })
    expect(within(lista).getByRole("button", { name: /Mesa 5 · Rosa, vendida, saldo \$\s?50\.000/ })).toBeEnabled()
    expect(within(lista).getByRole("button", { name: "Mesa 6, sin precio" })).toBeDisabled()
    expect(screen.getByRole("navigation", { name: "Secciones" })).toHaveTextContent(/Mesas.*Pedido.*Carrito.*Cobros/)
  })

  it("vende una mesa libre al precio del plano, con el cliente, en efectivo", async () => {
    const user = userEvent.setup()
    const api = apiFalsa([LIBRE])
    render(<CajaOnlineApp api={api} onSalir={() => {}} mantenerMs={60} nuevoId={() => "id-1"} />)
    await user.click(await screen.findByRole("button", { name: /Mesa 5 · Rosa, libre/ }))
    const dialogo = await screen.findByRole("dialog", { name: /Mesa 5 · Rosa · Libre/ })
    expect(dialogo).toHaveTextContent(/100\.000/)
    expect(dialogo).toHaveTextContent(/50\.000/)
    await user.type(within(dialogo).getByLabelText("Cliente"), "Familia Perez")
    await user.click(within(dialogo).getByRole("button", { name: /Vender · Cobrar/ }))
    const modal = await screen.findByRole("dialog", { name: "Cobrar" })
    await user.click(within(modal).getByRole("button", { name: /^Efectivo/ }))
    await user.type(within(modal).getByLabelText("Paga con"), "100000")
    const boton = within(modal)
      .getAllByRole("button")
      .find((b) => /Cobrar/.test(b.textContent ?? ""))!
    await mantener(boton)
    await waitFor(() =>
      expect(api.cobrar).toHaveBeenCalledWith("id-1", [], "100000.00", null, {
        mesa: { id: MESA5, cliente: "Familia Perez" },
      }),
    )
    expect(await screen.findByText("Mesa 5 · cobrado")).toBeInTheDocument()
  })

  it("pedido de una mesa vendida: usa el inicio y, si alcanza, se cobra manteniendo apretado", async () => {
    const user = userEvent.setup()
    const api = apiFalsa([VENDIDA], {
      cobrar: vi.fn(() =>
        Promise.resolve(
          cobro({ tipo: "products", total: "12000.00", efectivo: "0.00", inicio: "12000.00", lineas: [{ nombre: "Heineken", cantidad: 2, total: "12000" }] }),
        ),
      ),
    })
    render(<CajaOnlineApp api={api} onSalir={() => {}} mantenerMs={60} nuevoId={() => "id-2"} />)
    await user.click(await screen.findByRole("button", { name: /Mesa 5 · Rosa, vendida/ }))
    expect(await screen.findByRole("status", { name: "Mesa del pedido" })).toHaveTextContent("Pedido para Mesa 5 · Rosa")
    await user.click(screen.getByRole("button", { name: /^Heineken/ }))
    await user.click(screen.getByRole("button", { name: /^Heineken/ }))
    const barra = screen.getByRole("region", { name: "Total y cobro" })
    await waitFor(() => expect(api.cotizar).toHaveBeenLastCalledWith(expect.any(Array), null, RESERVA5))
    expect(await within(barra).findByLabelText("Usar el inicio de consumición")).toBeChecked()
    await waitFor(() => expect(within(barra).getByTestId("total")).toHaveTextContent(/\$\s?0/))
    await mantener(within(barra).getByRole("button", { name: /Cobrar con el inicio/ }))
    await waitFor(() =>
      expect(api.cobrar).toHaveBeenCalledWith("id-2", [{ product_id: HEINEKEN, quantity: 2 }], "0.00", null, {
        consumo: { reserva: RESERVA5, usar: true },
      }),
    )
    expect(await screen.findByText("Pagado · Mesa 5")).toBeInTheDocument()
    expect(screen.getByText(/Del inicio de consumición/)).toBeInTheDocument()
  })

  it("sin usar el inicio se cobra todo con el modal de pago", async () => {
    const user = userEvent.setup()
    const api = apiFalsa([VENDIDA])
    render(<CajaOnlineApp api={api} onSalir={() => {}} mantenerMs={60} nuevoId={() => "id-3"} />)
    await user.click(await screen.findByRole("button", { name: /Mesa 5 · Rosa, vendida/ }))
    await user.click(await screen.findByRole("button", { name: /^Heineken/ }))
    const barra = screen.getByRole("region", { name: "Total y cobro" })
    await waitFor(() => expect(within(barra).getByLabelText("Usar el inicio de consumición")).toBeInTheDocument())
    await user.click(within(barra).getByLabelText("Usar el inicio de consumición"))
    await waitFor(() => expect(within(barra).getByTestId("total")).toHaveTextContent(/6\.000/))
    await user.click(within(barra).getByRole("button", { name: "Cobrar" }))
    const modal = await screen.findByRole("dialog", { name: "Cobrar" })
    await user.click(within(modal).getByRole("button", { name: /^Efectivo/ }))
    await user.type(within(modal).getByLabelText("Paga con"), "6000")
    await mantener(
      within(modal)
        .getAllByRole("button")
        .find((b) => /Cobrar/.test(b.textContent ?? ""))!,
    )
    await waitFor(() =>
      expect(api.cobrar).toHaveBeenCalledWith("id-3", [{ product_id: HEINEKEN, quantity: 1 }], "6000.00", null, {
        consumo: { reserva: RESERVA5, usar: false },
      }),
    )
  })

  it("sin una mesa elegida no se cobra un pedido", async () => {
    const user = userEvent.setup()
    render(<CajaOnlineApp api={apiFalsa([LIBRE])} onSalir={() => {}} />)
    await screen.findByRole("region", { name: "Mesas" })
    await user.click(screen.getByRole("button", { name: /Pedido/ }))
    expect(screen.getByRole("status", { name: "Mesa del pedido" })).toHaveTextContent("Elegí una mesa vendida")
    await user.click(screen.getByRole("button", { name: /^Heineken/ }))
    const barra = screen.getByRole("region", { name: "Total y cobro" })
    await waitFor(() => expect(within(barra).getByTestId("total")).toHaveTextContent(/6\.000/))
    expect(within(barra).getByRole("button", { name: "Cobrar" })).toBeDisabled()
  })

  it("una sesion que no es de caja (Pedidos) pasa a quien llama", async () => {
    const onNoEsCaja = vi.fn()
    render(
      <CajaOnlineApp
        api={apiFalsa([], { contexto: vi.fn(() => Promise.reject(new SesionVencida())) })}
        onSalir={() => {}}
        onNoEsCaja={onNoEsCaja}
      />,
    )
    await waitFor(() => expect(onNoEsCaja).toHaveBeenCalled())
    expect(screen.queryByText("Sesión vencida")).not.toBeInTheDocument()
  })

  it("reserva una mesa libre sin cobrar, con nombre y telefono", async () => {
    const user = userEvent.setup()
    const reservada = mesa({ estado: "reserved", reserva: RESERVA5, cliente: "Gomez", pagado: "0.00", precioReserva: "100000.00" })
    const api = apiFalsa([LIBRE], { reservar: vi.fn(() => Promise.resolve([reservada])) })
    render(<CajaOnlineApp api={api} onSalir={() => {}} nuevoId={() => "res-1"} />)
    await user.click(await screen.findByRole("button", { name: /Mesa 5 · Rosa, libre/ }))
    const dialogo = await screen.findByRole("dialog", { name: /Mesa 5/ })
    const reservar = within(dialogo).getByRole("button", { name: "Reservar sin cobrar" })
    expect(reservar).toBeDisabled()
    await user.type(within(dialogo).getByLabelText("Cliente"), "Gomez")
    await user.type(within(dialogo).getByLabelText("Teléfono (opcional)"), "11 5555-0000")
    await user.click(reservar)
    await waitFor(() => expect(api.reservar).toHaveBeenCalledWith("res-1", MESA5, "Gomez", "11 5555-0000"))
    expect(await screen.findByRole("button", { name: /Mesa 5 · Rosa, reservada a Gomez/ })).toBeInTheDocument()
    expect(api.cobrar).not.toHaveBeenCalled()
  })

  it("sena una mesa libre con una parte del precio", async () => {
    const user = userEvent.setup()
    const api = apiFalsa([LIBRE])
    render(<CajaOnlineApp api={api} onSalir={() => {}} mantenerMs={60} nuevoId={() => "id-1"} />)
    await user.click(await screen.findByRole("button", { name: /Mesa 5 · Rosa, libre/ }))
    const dialogo = await screen.findByRole("dialog", { name: /Mesa 5/ })
    await user.type(within(dialogo).getByLabelText("Cliente"), "Gomez")
    await user.click(within(dialogo).getByLabelText("Cobrar una seña (una parte)"))
    await user.type(within(dialogo).getByLabelText("Monto de la seña"), "100000")
    expect(within(dialogo).getByText(/Más de \$0 y menos de/)).toBeInTheDocument()
    await user.clear(within(dialogo).getByLabelText("Monto de la seña"))
    await user.type(within(dialogo).getByLabelText("Monto de la seña"), "20000")
    await user.click(within(dialogo).getByRole("button", { name: /Cobrar \$\s?20\.000/ }))
    const modal = await screen.findByRole("dialog", { name: "Cobrar" })
    expect(modal).toHaveTextContent(/20\.000/)
    await user.click(within(modal).getByRole("button", { name: /^Efectivo/ }))
    await user.type(within(modal).getByLabelText("Paga con"), "20000")
    await mantener(within(modal).getAllByRole("button").find((b) => /Cobrar/.test(b.textContent ?? ""))!)
    await waitFor(() =>
      expect(api.cobrar).toHaveBeenCalledWith("id-1", [], "20000.00", null, {
        mesa: { id: MESA5, cliente: "Gomez", monto: "20000.00" },
      }),
    )
  })

  it("una mesa senada cobra lo que falta; una reservada sin plata se cancela con motivo", async () => {
    const user = userEvent.setup()
    const senada = mesa({ estado: "deposit", reserva: RESERVA5, cliente: "Gomez", pagado: "20000.00", precioReserva: "100000.00" })
    const otra = mesa({ id: MESA6, numero: 6, nombre: null, estado: "reserved", reserva: "c1000000-0000-0000-0000-0000000000e6", cliente: "Ruiz", pagado: "0.00", precioReserva: "80000.00" })
    const api = apiFalsa([senada, otra], { cancelarReserva: vi.fn(() => Promise.resolve([senada])) })
    render(<CajaOnlineApp api={api} onSalir={() => {}} mantenerMs={60} nuevoId={() => "id-1"} />)
    await user.click(await screen.findByRole("button", { name: /Mesa 5 · Rosa, señada, falta \$\s?80\.000/ }))
    let dialogo = await screen.findByRole("dialog", { name: /Mesa 5 · Rosa · Señada/ })
    expect(within(dialogo).queryByRole("button", { name: "Cancelar reserva" })).not.toBeInTheDocument()
    expect(dialogo).toHaveTextContent("la cancela el encargado")
    await user.click(within(dialogo).getByRole("button", { name: /Cobrar lo que falta/ }))
    const modal = await screen.findByRole("dialog", { name: "Cobrar" })
    await user.click(within(modal).getByRole("button", { name: /^Efectivo/ }))
    await user.type(within(modal).getByLabelText("Paga con"), "80000")
    await mantener(within(modal).getAllByRole("button").find((b) => /Cobrar/.test(b.textContent ?? ""))!)
    await waitFor(() =>
      expect(api.cobrar).toHaveBeenCalledWith("id-1", [], "80000.00", null, { mesa: { id: MESA5, cliente: null } }),
    )
    await user.click(await screen.findByRole("button", { name: "Volver a las mesas" }))
    await user.click(await screen.findByRole("button", { name: /Mesa 6, reservada a Ruiz/ }))
    dialogo = await screen.findByRole("dialog", { name: /Mesa 6 · Reservada/ })
    const cancelar = within(dialogo).getByRole("button", { name: "Cancelar reserva" })
    expect(cancelar).toBeDisabled()
    await user.type(within(dialogo).getByLabelText("Motivo para cancelar la reserva"), "No vino")
    await user.click(cancelar)
    await waitFor(() => expect(api.cancelarReserva).toHaveBeenCalledWith("c1000000-0000-0000-0000-0000000000e6", "No vino"))
  })

  it("sin noche: aviso, mesas para la proxima noche y sin pedidos", async () => {
    const user = userEvent.setup()
    const vendida = { ...VENDIDA, nocheAbierta: false }
    const api = apiFalsa([vendida], { contexto: vi.fn(() => Promise.resolve({ ...CTX, noche_abierta: false })) })
    render(<CajaOnlineApp api={api} onSalir={() => {}} />)
    expect(await screen.findByText("Todavía no se inició la noche")).toBeInTheDocument()
    expect(await screen.findByRole("heading", { name: "Mesas para la próxima noche" })).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: /Mesa 5 · Rosa, vendida/ }))
    const dialogo = await screen.findByRole("dialog", { name: /Mesa 5 · Rosa · Vendida/ })
    expect(within(dialogo).queryByRole("button", { name: "Pedido para esta mesa" })).not.toBeInTheDocument()
    expect(dialogo).toHaveTextContent("Los pedidos se cobran con la noche iniciada.")
  })
})
