import { describe, expect, it, vi } from "vitest"
import { fireEvent, render as renderBase, screen, waitFor, within } from "@testing-library/react"
import type { ReactElement } from "react"
import { ThemeProvider } from "@/features/theme/ThemeProvider"
import userEvent from "@testing-library/user-event"
import {
  aCentavos,
  crearApiCajaOnline,
  deCentavos,
  type ApiCajaOnline,
  type Cobro,
  type ContextoCaja,
  RechazoCaja,
  repartir,
  SesionVencida,
  SinConexion,
  sumar,
} from "./api"
import { CajaOnlineApp } from "./CajaOnlineApp"
import { vuelto } from "./api"
import { caminoQr } from "./QrPago"

const render = (ui: ReactElement) => renderBase(<ThemeProvider>{ui}</ThemeProvider>)

const HEINEKEN = "40000000-0000-0000-0000-000000000002"
const CORONA = "40000000-0000-0000-0000-000000000001"
const COMBO = "40000000-0000-0000-0000-0000000000c1"

const CTX: ContextoCaja = {
  rrpp: false,
  movil: false,
  persona: "Olga",
  club: "Club A",
  caja: "Caja 1",
  barra: "Barra A",
  noche_abierta: true,
  mercadopago: { conectado: true, caja_configurada: true, prueba: false },
  productos: [
    { id: HEINEKEN, nombre: "Heineken", combo: false, precio: "7000.00", categoria: null, foto: null, stock: 50 },
    { id: CORONA, nombre: "Corona", combo: false, precio: "5000.00", categoria: "cat-1", foto: null, stock: 50 },
    { id: COMBO, nombre: "Combo Fernet", combo: true, precio: "15000.00", categoria: "cat-2", foto: null, stock: 50 },
  ],
  categorias: [
    { id: "cat-1", nombre: "Cervezas" },
    { id: "cat-2", nombre: "Tragos" },
  ],
  pendiente: null,
  promociones: [
    {
      id: "pm-1",
      producto: CORONA,
      nombre: "2x1 Corona",
      tipo: "nxm",
      porcentaje: null,
      monto: null,
      lleva: 2,
      paga: 1,
    },
  ],
}

function cobro(extra: Partial<Cobro> = {}): Cobro {
  return {
    id: "id-1",
    estado: "pending",
    total: "14000.00",
    efectivo: "2000.00",
    mercadopago: "12000.00",
    orden: "ORD01",
    qr: "00020101021243650016COM.MERCADOLIBRE0201306",
    vence: "2026-11-17T03:10:00.000Z",
    pagoTardio: false,
    creado: "2026-11-17T03:00:00.000Z",
    ticket: null,
    lineas: [{ nombre: "Heineken", cantidad: 2, total: "14000.00" }],
    ...extra,
  }
}

function apiFalsa(cambios: Partial<ApiCajaOnline> = {}) {
  const api: ApiCajaOnline = {
    mesas: vi.fn(() => Promise.resolve([])),
    reservar: vi.fn(() => Promise.resolve([])),
    cancelarReserva: vi.fn(() => Promise.resolve([])),
    contexto: vi.fn(() => Promise.resolve(CTX)),
    cotizar: vi.fn((items) =>
      Promise.resolve({
        total: String(items.reduce((s: number, i: { quantity: number }) => s + i.quantity * 7000, 0)),
        lineas: items.map((i: { product_id: string; quantity: number }) => ({
          producto: i.product_id,
          nombre: "Heineken",
          cantidad: i.quantity,
          precio: "7000",
          descuento: "0",
          promocion: null,
          total: String(i.quantity * 7000),
        })),
      }),
    ),
    cobrar: vi.fn(() => Promise.resolve(cobro())),
    estado: vi.fn(() => Promise.resolve(cobro({ estado: "approved", ticket: "OL-000001" }))),
    cancelar: vi.fn(() => Promise.resolve(cobro({ estado: "canceled" }))),
    cobros: vi.fn(() => Promise.resolve([cobro({ estado: "approved", ticket: "OL-000001" })])),
    ...cambios,
  }
  return api
}

type Usuario = ReturnType<typeof userEvent.setup>

// Abre el modal con Cobrar (abajo) y elige el metodo.
async function abrirCobro(user: Usuario, metodo: "Efectivo" | "Mercado Pago" | "Mixto") {
  const barra = screen.getByRole("region", { name: "Total y cobro" })
  await waitFor(() => expect(within(barra).getByRole("button", { name: "Cobrar" })).toBeEnabled())
  await user.click(within(barra).getByRole("button", { name: "Cobrar" }))
  const modal = await screen.findByRole("dialog")
  await user.click(within(modal).getByRole("button", { name: new RegExp(`^${metodo}`) }))
  return modal
}

// Mantiene apretado el boton Cobrar del modal hasta que se llena.
async function mantener(modal: HTMLElement) {
  const boton = within(modal)
    .getAllByRole("button")
    .find((b) => /Cobrar/.test(b.textContent ?? ""))!
  expect(boton).toBeEnabled()
  fireEvent.pointerDown(boton, { pointerId: 1 })
  await new Promise((r) => setTimeout(r, 120))
  fireEvent.pointerUp(boton, { pointerId: 1 })
}

describe("dinero en centavos y reparto del pago mixto", () => {
  it("lee montos con punto o coma y no usa coma flotante", () => {
    expect(aCentavos("2000")).toBe(200000)
    expect(aCentavos("2.000,50")).toBe(200050)
    expect(aCentavos("2000,5")).toBe(200050)
    expect(aCentavos("0.1")).toBe(10)
    expect(aCentavos("")).toBe(0)
    expect(aCentavos("-5")).toBeNull()
    expect(aCentavos("abc")).toBeNull()
    expect(deCentavos(200050)).toBe("2000.50")
  })

  it("el efectivo no supera el total y el resto va por Mercado Pago", () => {
    expect(repartir("14000.00", "2000")).toEqual({ ok: true, efectivo: 200000, mercadopago: 1200000 })
    expect(repartir("14000.00", "")).toEqual({ ok: true, efectivo: 0, mercadopago: 1400000 })
    expect(repartir("14000.00", "14000")).toEqual({ ok: true, efectivo: 1400000, mercadopago: 0 })
    expect(repartir("14000.00", "15000").ok).toBe(false)
    expect(repartir("14000.00", "x").ok).toBe(false)
    // Mercado Pago no acepta un QR de menos de $15: todo en efectivo, o al menos $15 al QR
    expect(repartir("6.00", "")).toEqual({
      ok: false,
      error: "Mercado Pago acepta cobros con QR desde $15. Cobrá todo en efectivo o dejá al menos $15 para el QR.",
    })
    expect(repartir("20.00", "10").ok).toBe(false)
    expect(repartir("20.00", "5")).toEqual({ ok: true, efectivo: 500, mercadopago: 1500 })
    expect(repartir("6.00", "6")).toEqual({ ok: true, efectivo: 600, mercadopago: 0 })
  })

  it("carrito: suma y quita, entre 0 y 100", () => {
    let c = sumar({}, "a", 1)
    c = sumar(c, "a", 200)
    expect(c).toEqual({ a: 100 })
    expect(sumar(c, "a", -100)).toEqual({})
  })
})

describe("cliente de caja-online", () => {
  const config = { supabaseUrl: "https://x.supabase.co", publishableKey: "sb_publishable_x", token: async () => "tok" }

  it("con vuelto manda pagaCon", async () => {
    const f = vi.fn(async (_u: string, _i: RequestInit) => new Response(JSON.stringify({ ok: true, cobro: cobro() })))
    const api = crearApiCajaOnline({ ...config, fetch: f as unknown as typeof fetch })
    await api.cobrar("id-1", [{ product_id: HEINEKEN, quantity: 2 }], "60000.00", null, null, "70000.00")
    expect(JSON.parse(String(f.mock.calls[0][1].body)).pagaCon).toBe("70000.00")
  })

  it("manda solo producto, cantidad y efectivo, con la sesion", async () => {
    const f = vi.fn(async (_u: string, _i: RequestInit) => new Response(JSON.stringify({ ok: true, cobro: cobro() })))
    const api = crearApiCajaOnline({ ...config, fetch: f as unknown as typeof fetch })
    await api.cobrar("id-1", [{ product_id: HEINEKEN, quantity: 2 }], "2000.00")
    const [url, init] = f.mock.calls[0]
    expect(url).toBe("https://x.supabase.co/functions/v1/caja-online")
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok")
    expect(JSON.parse(String(init.body))).toEqual({
      accion: "cobrar",
      id: "id-1",
      items: [{ product_id: HEINEKEN, quantity: 2 }],
      efectivo: "2000.00",
    })
  })

  it("401 -> sesion vencida; 422/502 -> mensaje; sin red -> sin conexion", async () => {
    const con = (status: number, cuerpo: unknown) =>
      crearApiCajaOnline({
        ...config,
        fetch: (async () => new Response(JSON.stringify(cuerpo), { status })) as unknown as typeof fetch,
      })
    await expect(con(401, {}).contexto()).rejects.toBeInstanceOf(SesionVencida)
    await expect(con(422, { error: "No hay una noche iniciada", code: "23514" }).contexto()).rejects.toThrow(
      "No hay una noche iniciada",
    )
    const e = await con(502, { error: "Mercado Pago no respondió.", code: "x" })
      .cobros()
      .catch((x) => x)
    expect(e).toBeInstanceOf(RechazoCaja)
    expect(e.status).toBe(502)
    const sinRed = crearApiCajaOnline({
      ...config,
      fetch: (() => Promise.reject(new TypeError())) as unknown as typeof fetch,
    })
    await expect(sinRed.contexto()).rejects.toBeInstanceOf(SinConexion)
    await expect(crearApiCajaOnline({ ...config, token: async () => null }).contexto()).rejects.toBeInstanceOf(
      SesionVencida,
    )
  })
})

describe("QR", () => {
  it("arma el QR con margen y modulos", () => {
    const { tamano, d } = caminoQr("00020101021243650016COM.MERCADOLIBRE")
    expect(tamano).toBeGreaterThan(21 + 7)
    expect(d.length).toBeGreaterThan(100)
  })
})

describe("pantalla de la Caja online", () => {
  it("cobro mixto: QR por la parte de Mercado Pago y, al pagarse, Pagado · Entregá", async () => {
    const api = apiFalsa()
    const user = userEvent.setup()
    render(<CajaOnlineApp api={api} onSalir={() => {}} intervaloMs={400} mantenerMs={60} nuevoId={() => "id-1"} />)
    await user.click(await screen.findByRole("button", { name: /Heineken/ }))
    // El detalle, el +/- y el efectivo estan en la pestana Carrito
    await user.click(screen.getByRole("button", { name: /^Carrito/ }))
    await user.click(await screen.findByRole("button", { name: /Sumar uno de Heineken/ }))
    await waitFor(() => expect(screen.getByTestId("total")).toHaveTextContent("14.000"))
    const modal = await abrirCobro(user, "Mixto")
    await user.type(within(modal).getByLabelText("Parte en efectivo"), "2000")
    expect(within(modal).getByText("Por Mercado Pago")).toBeInTheDocument()
    await mantener(modal)
    await waitFor(() =>
      expect(api.cobrar).toHaveBeenCalledWith("id-1", [{ product_id: HEINEKEN, quantity: 2 }], "2000.00"),
    )
    expect(await screen.findByRole("img", { name: /QR de Mercado Pago/ })).toBeInTheDocument()
    expect(screen.getByText(/en efectivo/)).toBeInTheDocument()
    expect(await screen.findByText("Pagado · Entregá")).toBeInTheDocument()
    expect(screen.getByText(/OL-000001/)).toBeInTheDocument()
  })

  it("cobro mixto con vuelto: paga con en la parte en efectivo; falta = no cobra; vuelto va al servidor", async () => {
    const api = apiFalsa()
    const user = userEvent.setup()
    render(<CajaOnlineApp api={api} onSalir={() => {}} intervaloMs={400} mantenerMs={60} nuevoId={() => "id-1"} />)
    await user.click(await screen.findByRole("button", { name: /Heineken/ }))
    await user.click(screen.getByRole("button", { name: /^Carrito/ }))
    await user.click(await screen.findByRole("button", { name: /Sumar uno de Heineken/ }))
    await waitFor(() => expect(screen.getByTestId("total")).toHaveTextContent("14.000"))
    const modal = await abrirCobro(user, "Mixto")
    await user.type(within(modal).getByLabelText("Parte en efectivo"), "2000")
    // Paga con menos que la parte en efectivo: no deja cobrar
    await user.type(within(modal).getByLabelText("Paga con (opcional)"), "1000")
    expect(within(modal).getByText("Falta $1.000,00 de la parte en efectivo")).toBeInTheDocument()
    expect(within(modal).getByRole("button", { name: /Cobrar con QR/ })).toBeDisabled()
    await user.clear(within(modal).getByLabelText("Paga con (opcional)"))
    await user.type(within(modal).getByLabelText("Paga con (opcional)"), "5000")
    expect(within(modal).getByLabelText("Vuelto")).toHaveTextContent("$3.000,00")
    await mantener(modal)
    await waitFor(() =>
      expect(api.cobrar).toHaveBeenCalledWith("id-1", [{ product_id: HEINEKEN, quantity: 2 }], "2000.00", null, null, "5000.00"),
    )
  })

  it("en el celular por http (sin crypto.randomUUID) cobra igual y no queda trabada en Cobrando", async () => {
    const original = globalThis.crypto
    vi.stubGlobal("crypto", { getRandomValues: original.getRandomValues.bind(original) })
    try {
      const api = apiFalsa()
      const user = userEvent.setup()
      render(<CajaOnlineApp api={api} onSalir={() => {}} intervaloMs={400} mantenerMs={60} />)
      await user.click(await screen.findByRole("button", { name: /Heineken/ }))
      await waitFor(() => expect(screen.getByTestId("total")).toHaveTextContent("7.000"))
      const modal = await abrirCobro(user, "Mercado Pago")
      await mantener(modal)
      await waitFor(() => expect(api.cobrar).toHaveBeenCalled())
      expect(vi.mocked(api.cobrar).mock.calls[0][0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4/)
      expect(await screen.findByRole("img", { name: /QR de Mercado Pago/ })).toBeInTheDocument()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("sin Mercado Pago listo solo cobra en efectivo", async () => {
    const api = apiFalsa({
      contexto: vi.fn(() =>
        Promise.resolve({ ...CTX, mercadopago: { conectado: false, caja_configurada: false, prueba: false } }),
      ),
    })
    const user = userEvent.setup()
    render(<CajaOnlineApp api={api} onSalir={() => {}} mantenerMs={60} />)
    expect(await screen.findByText("Mercado Pago no está listo")).toBeInTheDocument()
    await user.click(await screen.findByRole("button", { name: /Heineken/ }))
    await waitFor(() => expect(screen.getByTestId("total")).toHaveTextContent("7.000"))
    await user.click(
      within(screen.getByRole("region", { name: "Total y cobro" })).getByRole("button", { name: "Cobrar" }),
    )
    const modal = await screen.findByRole("dialog")
    expect(within(modal).getByRole("button", { name: /^Mercado Pago/ })).toBeDisabled()
    expect(within(modal).getByRole("button", { name: /^Mixto/ })).toBeDisabled()
    await user.click(within(modal).getByRole("button", { name: /^Efectivo/ }))
    await user.type(within(modal).getByLabelText("Paga con"), "7000")
    await mantener(modal)
    await waitFor(() => expect(api.cobrar).toHaveBeenCalledWith(expect.any(String), expect.anything(), "7000.00"))
  })

  it("Mercado Pago no respondio: al reintentar usa el mismo id (no cobra dos veces)", async () => {
    let n = 0
    const ids: string[] = []
    const api = apiFalsa({
      cobrar: vi.fn((id: string) => {
        ids.push(id)
        n++
        return n === 1 ? Promise.reject(new RechazoCaja("Mercado Pago no respondió.", 502)) : Promise.resolve(cobro())
      }),
    })
    let siguiente = 0
    const user = userEvent.setup()
    render(
      <CajaOnlineApp
        api={api}
        onSalir={() => {}}
        intervaloMs={60_000}
        mantenerMs={60}
        nuevoId={() => `id-${++siguiente}`}
      />,
    )
    await user.click(await screen.findByRole("button", { name: /Heineken/ }))
    await waitFor(() => expect(screen.getByTestId("total")).toHaveTextContent("7.000"))
    const modal = await abrirCobro(user, "Mercado Pago")
    await mantener(modal)
    expect(await within(modal).findByText("Mercado Pago no respondió.")).toBeInTheDocument()
    await mantener(modal)
    await waitFor(() => expect(ids).toEqual(["id-1", "id-1"]))
  })

  it("cancelar un cobro pendiente: no entregar", async () => {
    const api = apiFalsa({ estado: vi.fn(() => Promise.resolve(cobro())) })
    const user = userEvent.setup()
    render(<CajaOnlineApp api={api} onSalir={() => {}} intervaloMs={60_000} mantenerMs={60} />)
    await user.click(await screen.findByRole("button", { name: /Heineken/ }))
    await mantener(await abrirCobro(user, "Mercado Pago"))
    await user.click(await screen.findByRole("button", { name: "Cancelar cobro" }))
    expect(await screen.findByText(/Cobro cancelado. No entregues./)).toBeInTheDocument()
  })

  it("monto distinto: no entregar y avisar al encargado", async () => {
    const api = apiFalsa({
      contexto: vi.fn(() => Promise.resolve({ ...CTX, pendiente: "id-1" })),
      estado: vi.fn(() => Promise.resolve(cobro({ estado: "amount_mismatch" }))),
    })
    render(<CajaOnlineApp api={api} onSalir={() => {}} />)
    expect(await screen.findByText(/No entregues: avisá al encargado/)).toBeInTheDocument()
  })

  it("al volver a abrir con un cobro pendiente, muestra su QR", async () => {
    const api = apiFalsa({
      contexto: vi.fn(() => Promise.resolve({ ...CTX, pendiente: "id-1" })),
      estado: vi.fn(() => Promise.resolve(cobro())),
    })
    render(<CajaOnlineApp api={api} onSalir={() => {}} intervaloMs={60_000} />)
    expect(await screen.findByRole("img", { name: /QR de Mercado Pago/ })).toBeInTheDocument()
  })

  it("sin noche no deja cobrar; sesion vencida pide salir", async () => {
    const sinNoche = apiFalsa({ contexto: vi.fn(() => Promise.resolve({ ...CTX, noche_abierta: false })) })
    const user = userEvent.setup()
    const { unmount } = render(<CajaOnlineApp api={sinNoche} onSalir={() => {}} />)
    expect(await screen.findByText("No hay una noche iniciada")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: /Heineken/ }))
    await waitFor(() => expect(screen.getByTestId("total")).toHaveTextContent("7.000"))
    expect(
      within(screen.getByRole("region", { name: "Total y cobro" })).getByRole("button", { name: "Cobrar" }),
    ).toBeDisabled()
    unmount()

    const onSalir = vi.fn()
    render(
      <CajaOnlineApp
        api={apiFalsa({ contexto: vi.fn(() => Promise.reject(new SesionVencida())) })}
        onSalir={onSalir}
      />,
    )
    await user.click(await screen.findByRole("button", { name: "Salir" }))
    expect(onSalir).toHaveBeenCalled()
  })

  it("pestaña Cobros: los de la noche con su estado", async () => {
    const user = userEvent.setup()
    render(<CajaOnlineApp api={apiFalsa()} onSalir={() => {}} />)
    await user.click(await screen.findByRole("button", { name: /Cobros/ }))
    const lista = await screen.findByRole("region", { name: "Cobros de la noche" })
    expect(await within(lista).findByText("Pagado")).toBeInTheDocument()
    expect(within(lista).getByText(/OL-000001/)).toBeInTheDocument()
  })

  it("productos con foto en 3 columnas; pestañas Cobrar, Carrito y Cobros; abajo solo total y Cobrar", async () => {
    const FOTO = "https://x.supabase.co/storage/v1/object/public/product-images/club/heineken.webp"
    const conFoto = apiFalsa({
      contexto: vi.fn(() =>
        Promise.resolve({
          ...CTX,
          productos: CTX.productos.map((p) => (p.id === HEINEKEN ? { ...p, foto: FOTO } : p)),
        }),
      ),
    })
    const user = userEvent.setup()
    const { container } = render(<CajaOnlineApp api={conFoto} onSalir={() => {}} />)
    const cervezas = await screen.findByRole("list", { name: "Productos" })
    expect(cervezas).toHaveClass("grid-cols-3")
    expect(container.querySelector(`img[src="${FOTO}"]`)).not.toBeNull()
    // Sin foto: icono (no una imagen rota)
    expect(container.querySelectorAll("img")).toHaveLength(1)

    const pestanas = within(screen.getByRole("navigation", { name: "Secciones" })).getAllByRole("button")
    expect(pestanas.map((b) => b.textContent)).toEqual(["Cobrar", "Carrito", "Cobros"])
    expect(screen.queryByRole("region", { name: "Total y cobro" })).toBeNull()

    await user.click(screen.getByRole("button", { name: /^Heineken/ }))
    await user.click(screen.getByRole("button", { name: /^Heineken/ }))
    const barra = screen.getByRole("region", { name: "Total y cobro" })
    await waitFor(() => expect(within(barra).getByTestId("total")).toHaveTextContent("14.000"))
    expect(within(barra).getByRole("button", { name: "Cobrar" })).toBeEnabled()
    expect(screen.queryByLabelText(/Efectivo/)).toBeNull()
    expect(screen.getByRole("button", { name: /^Carrito/ })).toHaveTextContent("2")

    await user.click(screen.getByRole("button", { name: /^Carrito/ }))
    const carrito = screen.getByRole("region", { name: "Carrito" })
    expect(within(carrito).getByText("Heineken")).toBeInTheDocument()
    expect(screen.getByRole("region", { name: "Total y cobro" })).toBeInTheDocument()
    await user.click(within(carrito).getByRole("button", { name: "Vaciar carrito" }))
    expect(await screen.findByText(/El carrito está vacío/)).toBeInTheDocument()
    expect(screen.queryByRole("region", { name: "Total y cobro" })).toBeNull()
  })

  it("arriba Combos y Promociones (con su cantidad); abajo Todas y cada categoría", async () => {
    const user = userEvent.setup()
    render(<CajaOnlineApp api={apiFalsa()} onSalir={() => {}} />)
    const destacados = await screen.findByRole("group", { name: "Destacados" })
    expect(within(destacados).getByRole("button", { name: /Combos/ })).toHaveTextContent("Combos1")
    expect(within(destacados).getByRole("button", { name: /Promociones/ })).toHaveTextContent("Promociones1")

    // Categorias: Todas y las del club con productos (Tragos solo tiene el combo: no aparece)
    const chips = within(screen.getByRole("group", { name: "Categorías" })).getAllByRole("button")
    expect(chips.map((b) => b.textContent)).toEqual(["Todas", "Cervezas", "Sin categoría"])
    expect(chips[0]).toHaveAttribute("aria-pressed", "true")

    // Todas: todos los productos juntos, sin el combo; la promocion se marca
    const todos = screen.getByRole("list", { name: "Productos" })
    expect(within(todos).getByText("Heineken")).toBeInTheDocument()
    expect(within(todos).getByText("Corona")).toBeInTheDocument()
    expect(within(todos).getByText("2x1")).toBeInTheDocument()
    expect(within(todos).queryByText("Combo Fernet")).toBeNull()

    await user.click(screen.getByRole("button", { name: "Cervezas" }))
    const cervezas = screen.getByRole("list", { name: "Cervezas" })
    expect(within(cervezas).getByText("Corona")).toBeInTheDocument()
    expect(within(cervezas).queryByText("Heineken")).toBeNull()

    await user.click(within(destacados).getByRole("button", { name: /Combos/ }))
    expect(within(destacados).getByRole("button", { name: /Combos/ })).toHaveAttribute("aria-pressed", "true")
    expect(within(screen.getByRole("list", { name: "Combos" })).getByText("Combo Fernet")).toBeInTheDocument()

    await user.click(within(destacados).getByRole("button", { name: /Promociones/ }))
    const promos = screen.getByRole("list", { name: "Promociones" })
    expect(within(promos).getByText("Corona")).toBeInTheDocument()
    expect(within(promos).queryByText("Heineken")).toBeNull()

    await user.click(screen.getByRole("button", { name: "Todas" }))
    expect(screen.getByRole("list", { name: "Productos" })).toBeInTheDocument()
  })

  it("búsqueda; sin promociones vigentes lo dice", async () => {
    const user = userEvent.setup()
    render(
      <CajaOnlineApp
        api={apiFalsa({ contexto: vi.fn(() => Promise.resolve({ ...CTX, promociones: [] })) })}
        onSalir={() => {}}
      />,
    )
    await user.type(await screen.findByLabelText("Buscar producto"), "hein")
    const todos = screen.getByRole("list", { name: "Productos" })
    expect(within(todos).getByText("Heineken")).toBeInTheDocument()
    expect(within(todos).queryByText("Corona")).toBeNull()

    await user.clear(screen.getByLabelText("Buscar producto"))
    const promos = screen.getByRole("button", { name: /Promociones/ })
    expect(promos).toHaveTextContent("Promociones0")
    await user.click(promos)
    expect(screen.getByText("No hay promociones vigentes en esta barra.")).toBeInTheDocument()
  })

  it("stock de la barra: muestra cuántos quedan, no deja sumar de más y sin stock no se puede elegir", async () => {
    const SKYY = "40000000-0000-0000-0000-0000000000e1"
    const conStock = apiFalsa({
      contexto: vi.fn(() =>
        Promise.resolve({
          ...CTX,
          productos: [
            ...CTX.productos.map((p) => (p.id === CORONA ? { ...p, stock: 2 } : p)),
            { id: SKYY, nombre: "Skyy", combo: false, precio: "3000.00", categoria: null, foto: null, stock: 0 },
          ],
        }),
      ),
    })
    const user = userEvent.setup()
    render(<CajaOnlineApp api={conStock} onSalir={() => {}} />)
    const skyy = await screen.findByRole("button", { name: /^Skyy/ })
    expect(skyy).toBeDisabled()
    expect(skyy).toHaveTextContent("Sin stock")

    const corona = screen.getByRole("button", { name: /^Corona/ })
    expect(corona).toHaveTextContent("Quedan 2")
    await user.click(corona)
    await user.click(corona)
    expect(corona).toBeDisabled()
    await user.click(corona) // no suma
    await user.click(screen.getByRole("button", { name: /^Carrito/ }))
    expect(screen.getByRole("button", { name: /^Carrito/ })).toHaveTextContent("2")
    expect(await screen.findByRole("button", { name: "Sumar uno de Heineken" })).toBeDisabled() // la cotizacion falsa nombra todo Heineken
    expect(screen.getByRole("button", { name: "Quitar uno de Heineken" })).toBeEnabled()
  })

  it("si al cobrar el servidor dice que no hay stock, lo muestra y vuelve a leer la caja", async () => {
    const contexto = vi.fn(() => Promise.resolve(CTX))
    const api = apiFalsa({
      contexto,
      cobrar: vi.fn(() => Promise.reject(new RechazoCaja("Sin stock en la barra: Heineken (quedan 0)", 422))),
    })
    const user = userEvent.setup()
    render(<CajaOnlineApp api={api} onSalir={() => {}} mantenerMs={60} />)
    await user.click(await screen.findByRole("button", { name: /^Heineken/ }))
    const modal = await abrirCobro(user, "Mercado Pago")
    const antes = contexto.mock.calls.length
    await mantener(modal)
    expect(await screen.findByText("Sin stock en la barra: Heineken (quedan 0)")).toBeInTheDocument()
    await waitFor(() => expect(contexto.mock.calls.length).toBeGreaterThan(antes))
  })

  it("si se vacía el carrito mientras se calcula, no queda calculando", async () => {
    const user = userEvent.setup()
    render(<CajaOnlineApp api={apiFalsa()} onSalir={() => {}} />)
    await user.click(await screen.findByRole("button", { name: /^Heineken/ }))
    await user.click(screen.getByRole("button", { name: /^Carrito/ }))
    const quitar = await screen.findByRole("button", { name: "Quitar uno de Heineken" })
    await user.click(screen.getByRole("button", { name: "Sumar uno de Heineken" }))
    // Sin esperar el nuevo calculo: dos menos dejan el carrito vacio
    await user.click(quitar)
    await user.click(quitar)
    expect(await screen.findByText(/El carrito está vacío/)).toBeInTheDocument()
    expect(screen.queryByText("Calculando…")).toBeNull()
  })

  it("vuelto: justo, de más o falta", () => {
    expect(vuelto("14000.00", "")).toEqual({ estado: "vacio", centavos: 0 })
    expect(vuelto("14000.00", "14000")).toEqual({ estado: "justo", centavos: 0 })
    expect(vuelto("14000.00", "20.000")).toEqual({ estado: "vuelto", centavos: 600000 })
    expect(vuelto("14000.00", "10000")).toEqual({ estado: "falta", centavos: 400000 })
    expect(vuelto("14000.00", "abc")).toEqual({ estado: "invalido", centavos: 0 })
  })

  it("Cobrar abre Efectivo / Mercado Pago / Mixto; en efectivo, total arriba y vuelto si da de más", async () => {
    const api = apiFalsa({
      cobrar: vi.fn(() =>
        Promise.resolve(
          cobro({
            estado: "approved",
            efectivo: "7000.00",
            mercadopago: "0.00",
            total: "7000.00",
            ticket: "OL-000002",
          }),
        ),
      ),
    })
    const user = userEvent.setup()
    render(<CajaOnlineApp api={api} onSalir={() => {}} mantenerMs={60} />)
    await user.click(await screen.findByRole("button", { name: /^Heineken/ }))
    const barra = screen.getByRole("region", { name: "Total y cobro" })
    await waitFor(() => expect(within(barra).getByRole("button", { name: "Cobrar" })).toBeEnabled())
    await user.click(within(barra).getByRole("button", { name: "Cobrar" }))
    const modal = await screen.findByRole("dialog")
    const metodos = within(within(modal).getByRole("group", { name: "Método de pago" })).getAllByRole("button")
    expect(metodos.map((b) => b.textContent?.split(/QR|Una|No /)[0])).toEqual(["Efectivo", "Mercado Pago", "Mixto"])

    await user.click(within(modal).getByRole("button", { name: /^Efectivo/ }))
    expect(within(modal).getByTestId("total-modal")).toHaveTextContent("7.000")
    const cobrarBtn = within(modal)
      .getAllByRole("button")
      .find((b) => /Cobrar/.test(b.textContent ?? ""))!
    expect(cobrarBtn).toBeDisabled() // sin escribir con cuanto paga

    // Justo: sin vuelto
    await user.click(within(modal).getByRole("button", { name: "Monto justo" }))
    expect(within(modal).queryByLabelText("Vuelto")).toBeNull()
    expect(cobrarBtn).toBeEnabled()

    // Falta
    await user.clear(within(modal).getByLabelText("Paga con"))
    await user.type(within(modal).getByLabelText("Paga con"), "5000")
    expect(within(modal).getByText("Falta $2.000,00")).toBeInTheDocument()
    expect(cobrarBtn).toBeDisabled()

    // De mas: vuelto
    await user.clear(within(modal).getByLabelText("Paga con"))
    await user.type(within(modal).getByLabelText("Paga con"), "10000")
    expect(within(modal).getByLabelText("Vuelto")).toHaveTextContent("$3.000,00")

    // Un toque no cobra: hay que mantener
    fireEvent.pointerDown(cobrarBtn, { pointerId: 1 })
    fireEvent.pointerUp(cobrarBtn, { pointerId: 1 })
    await new Promise((r) => setTimeout(r, 120))
    expect(api.cobrar).not.toHaveBeenCalled()

    await mantener(modal)
    // Se cobra el total (no lo que dio) y se manda con cuanto pago: el panel ve el vuelto en Ventas
    await waitFor(() =>
      expect(api.cobrar).toHaveBeenCalledWith(expect.any(String), expect.anything(), "7000.00", null, null, "10000.00"),
    )
    expect(await screen.findByText("Pagado · Entregá")).toBeInTheDocument()
    expect(screen.getByLabelText("Vuelto $3.000,00")).toBeInTheDocument()
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("Mixto: no deja todo en efectivo ni nada en efectivo", async () => {
    const user = userEvent.setup()
    render(<CajaOnlineApp api={apiFalsa()} onSalir={() => {}} mantenerMs={60} />)
    await user.click(await screen.findByRole("button", { name: /^Heineken/ }))
    const modal = await abrirCobro(user, "Mixto")
    const cobrarBtn = within(modal)
      .getAllByRole("button")
      .find((b) => /Cobrar/.test(b.textContent ?? ""))!
    expect(cobrarBtn).toBeDisabled()
    await user.type(within(modal).getByLabelText("Parte en efectivo"), "7000")
    expect(within(modal).getByText("Es todo el total: elegí Efectivo.")).toBeInTheDocument()
    expect(cobrarBtn).toBeDisabled()
    await user.click(within(modal).getByRole("button", { name: "Cambiar método" }))
    expect(within(modal).getByRole("group", { name: "Método de pago" })).toBeInTheDocument()
  })

  it("detecta sola la noche iniciada, sin recargar", async () => {
    let noche = false
    const contexto = vi.fn(() => Promise.resolve({ ...CTX, noche_abierta: noche }))
    render(
      <CajaOnlineApp api={apiFalsa({ contexto })} onSalir={() => {}} refrescoSinNocheMs={50} refrescoMs={60_000} />,
    )
    expect(await screen.findByText("No hay una noche iniciada")).toBeInTheDocument()
    noche = true // el encargado inicia la noche
    await waitFor(() => expect(screen.queryByText("No hay una noche iniciada")).toBeNull())
    const llamadas = contexto.mock.calls.length
    // Con noche, ya no consulta seguido
    await new Promise((r) => setTimeout(r, 200))
    expect(contexto.mock.calls.length).toBe(llamadas)
  })
})
