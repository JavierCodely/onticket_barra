// Pedidos (archivo 38): ve los pedidos de las mesas de su barra y los entrega.
import { describe, expect, it, vi } from "vitest"
import { fireEvent, render as renderBase, screen, waitFor, within } from "@testing-library/react"
import type { ReactElement } from "react"
import userEvent from "@testing-library/user-event"
import { ThemeProvider } from "@/features/theme/ThemeProvider"
import { SesionVencida } from "@/features/caja-online/api"
import { type ApiPedidos, comoSePago, crearApiPedidos, type PedidoMesa } from "./api"
import { PedidosApp } from "./PedidosApp"

const render = (ui: ReactElement) => renderBase(<ThemeProvider>{ui}</ThemeProvider>)

function pedido(extra: Partial<PedidoMesa> = {}): PedidoMesa {
  return {
    venta: "c2000000-0000-0000-0000-000000000001",
    ticket: "OL-000002",
    mesa: 5,
    nombreMesa: "Rosa",
    estado: "pending",
    total: "30000.00",
    efectivo: "0.00",
    mercadopago: "0.00",
    inicio: "30000.00",
    cajero: "Marta",
    creado: "2026-12-08T03:00:00.000Z",
    entregado: null,
    entregadoPor: null,
    lineas: [{ nombre: "Heineken", cantidad: 5 }],
    ...extra,
  }
}

function apiFalsa(lista: PedidoMesa[], cambios: Partial<ApiPedidos> = {}): ApiPedidos {
  return {
    contexto: vi.fn(() => Promise.resolve({ persona: "Paula", club: "Club A", barra: "Barra A", noche: "n1" })),
    pedidos: vi.fn(() => Promise.resolve(lista)),
    entregar: vi.fn(() => Promise.resolve("delivered" as const)),
    ...cambios,
  }
}

describe("cliente de pedidos", () => {
  it("entregar manda solo la venta, con la sesion; 401 = sesion vencida", async () => {
    const f = vi.fn(async (_u: string, _i: RequestInit) => new Response(JSON.stringify({ ok: true, resultado: "already" })))
    const api = crearApiPedidos({
      supabaseUrl: "https://x.supabase.co",
      publishableKey: "k",
      token: async () => "tok",
      fetch: f as unknown as typeof fetch,
    })
    expect(await api.entregar("v1")).toBe("already")
    const [url, init] = f.mock.calls[0]
    expect(url).toBe("https://x.supabase.co/functions/v1/pedidos")
    expect(JSON.parse(String(init.body))).toEqual({ accion: "entregar", venta: "v1" })
    const vencida = crearApiPedidos({
      supabaseUrl: "https://x.supabase.co",
      publishableKey: "k",
      token: async () => "tok",
      fetch: (async () => new Response("{}", { status: 401 })) as unknown as typeof fetch,
    })
    await expect(vencida.pedidos()).rejects.toBeInstanceOf(SesionVencida)
  })

  it("como se pago: inicio, efectivo y Mercado Pago", () => {
    const m = (v: string) => `$${Number(v)}`
    expect(comoSePago({ inicio: "20000", efectivo: "4000", mercadopago: "0" }, m)).toBe("Inicio $20000 · Efectivo $4000")
    expect(comoSePago({ inicio: "0", efectivo: "0", mercadopago: "6000" }, m)).toBe("Mercado Pago $6000")
  })
})

describe("pantalla Pedidos", () => {
  it("muestra la mesa, lo que lleva y como se pago; entrega manteniendo apretado", async () => {
    const api = apiFalsa([pedido(), pedido({ venta: "v-2", mesa: 8, nombreMesa: null, estado: "delivered", entregado: "2026-12-08T03:05:00.000Z", entregadoPor: "Paula" })])
    render(<PedidosApp api={api} onSalir={() => {}} mantenerMs={60} refrescoMs={60_000} />)
    const pendientes = await screen.findByRole("list", { name: "Pedidos pendientes" })
    const item = within(pendientes).getByRole("listitem", { name: "Mesa 5, OL-000002" })
    expect(item).toHaveTextContent("5 × Heineken")
    expect(item).toHaveTextContent(/Inicio \$\s?30\.000/)
    expect(screen.getByRole("button", { name: "Pendientes (1)" })).toBeInTheDocument()
    const boton = within(item).getByRole("button", { name: /Entregado/ })
    fireEvent.pointerDown(boton, { pointerId: 1 })
    await new Promise((r) => setTimeout(r, 120))
    fireEvent.pointerUp(boton, { pointerId: 1 })
    await waitFor(() => expect(api.entregar).toHaveBeenCalledWith("c2000000-0000-0000-0000-000000000001"))
  })

  it("entregados: con la hora y quien entrego", async () => {
    const user = userEvent.setup()
    const api = apiFalsa([pedido({ estado: "delivered", entregado: "2026-12-08T03:05:00.000Z", entregadoPor: "Paula" })])
    render(<PedidosApp api={api} onSalir={() => {}} refrescoMs={60_000} />)
    expect(await screen.findByText("No hay pedidos pendientes.")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Entregados (1)" }))
    expect(screen.getByRole("list", { name: "Pedidos entregados" })).toHaveTextContent(/Entregado .* por Paula/)
  })

  it("sin noche avisa; sesion vencida pide volver a entrar", async () => {
    const sinNoche = apiFalsa([], {
      contexto: vi.fn(() => Promise.resolve({ persona: "Paula", club: "Club A", barra: "Barra A", noche: null })),
    })
    const { unmount } = render(<PedidosApp api={sinNoche} onSalir={() => {}} refrescoMs={60_000} />)
    expect(await screen.findByText("No hay una noche iniciada")).toBeInTheDocument()
    unmount()
    render(
      <PedidosApp
        api={apiFalsa([], { pedidos: vi.fn(() => Promise.reject(new SesionVencida())) })}
        onSalir={() => {}}
        refrescoMs={60_000}
      />,
    )
    expect(await screen.findByText("Sesión vencida")).toBeInTheDocument()
  })
})

// La linea del pedido (li de primer nivel) que empieza con ese texto.
async function lineaCon(inicio: string): Promise<HTMLElement> {
  return waitFor(() => {
    const li = screen.getAllByRole("listitem").find((e) => e.textContent?.startsWith(inicio))
    if (!li) throw new Error(`Sin la linea ${inicio}`)
    return li
  })
}

describe("Pedidos: detalle de cada linea", () => {
  it("muestra la cantidad y si es normal, combo (con lo que lleva) o promocion", async () => {
    const api = apiFalsa([
      pedido({
        lineas: [
          { nombre: "Heineken", cantidad: 1, tipo: "normal", promocion: null, componentes: [] },
          {
            nombre: "Combo Fernet",
            cantidad: 2,
            tipo: "combo",
            promocion: null,
            componentes: [
              { nombre: "Fernet", cantidad: 2 },
              { nombre: "Coca-Cola", cantidad: 4 },
            ],
          },
          { nombre: "Corona", cantidad: 2, tipo: "promocion", promocion: "2x1 Corona", componentes: [] },
        ],
      }),
    ])
    render(<PedidosApp api={api} onSalir={() => {}} refrescoMs={60_000} />)
    const heineken = await lineaCon("1 × Heineken")
    expect(within(heineken).getByText("Normal")).toBeInTheDocument()
    const combo = await lineaCon("2 × Combo Fernet")
    expect(within(combo).getByText("Combo")).toBeInTheDocument()
    const lleva = within(combo).getByRole("list", { name: "Lleva Combo Fernet" })
    expect(within(lleva).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["2 × Fernet", "4 × Coca-Cola"])
    const corona = await lineaCon("2 × Corona")
    expect(within(corona).getByText("Promo · 2x1 Corona")).toBeInTheDocument()
    expect(corona.textContent).toContain("2 × Corona")
  })

  it("con la funcion anterior (sin tipo) muestra la linea como antes", async () => {
    render(<PedidosApp api={apiFalsa([pedido()])} onSalir={() => {}} refrescoMs={60_000} />)
    const li = await lineaCon("5 × Heineken")
    expect(li.textContent).toContain("5 × Heineken")
  })
})
