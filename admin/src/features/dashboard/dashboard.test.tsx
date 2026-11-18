import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"
import { crearClienteFalso, SESION_DE_PRUEBA, type RespuestaFalsa } from "@/test/supabaseFalso"
import type { Kpis, NocheDashboard, PuntoSerie } from "@/lib/dashboard"
import type { Noche } from "@/lib/datos"
import { DashboardPage, ESPERA_REALTIME_MS, REINTENTO_CONEXION_MS } from "./DashboardPage"

const CLUB = { id: "club-1", timezone: "America/Argentina/Buenos_Aires", business_day_start_hour: 12 }

function nocheDash(
  id: string,
  dia: string,
  semana: number,
  inicio: string,
  fin: string | null,
  bruto = "0",
): NocheDashboard {
  return {
    night_id: id,
    started_at: inicio,
    ended_at: fin,
    business_day: dia,
    business_weekday: semana,
    duration_minutes: 300,
    tickets: 0,
    gross_total: bruto,
    tax_total: "0",
    net_total: bruto,
  }
}

// Jueves 19/11 en curso; jueves 12/11 (semana anterior); sabado 07/11 (la mejor).
const HOY = nocheDash("n-hoy", "2026-11-19", 4, "2026-11-20T02:00:00Z", null, "15000")
const SEMANA = nocheDash("n-semana", "2026-11-12", 4, "2026-11-13T02:00:00Z", "2026-11-13T08:00:00Z", "30000")
const MEJOR = nocheDash("n-mejor", "2026-11-07", 6, "2026-11-08T02:00:00Z", "2026-11-08T09:00:00Z", "90000")
const NOCHE_ABIERTA: Noche = { id: "n-hoy", started_at: HOY.started_at, ended_at: null }

function kpis(nocheId: string, bruto: string, neto: string, extra: Partial<Kpis> = {}): Kpis {
  return {
    night_id: nocheId,
    is_open: nocheId === "n-hoy",
    elapsed_minutes: 30,
    cut_minute: null,
    tickets: 3,
    units: 4,
    gross_total: bruto,
    tax_total: "1000.00",
    net_total: neto,
    average_ticket: "5000.00",
    cost_total: "4000.00",
    net_margin: "10000.00",
    promotion_discount: "0",
    rrpp_discount: "0",
    rrpp_free_cost: "0",
    cash_sales: "6000.00",
    float_total: "10000.00",
    expected_cash: "16000.00",
    pending_pickups: 1,
    outside_night_count: 0,
    outside_night_total: "0",
    ...extra,
  }
}

function serie(puntos: [number, string][]): PuntoSerie[] {
  return puntos.map(([minuto, acumulado]) => ({
    bucket_minute: minuto,
    bucket_start: "2026-11-20T02:00:00Z",
    tickets: 1,
    units: 1,
    gross_total: "1000",
    net_total: "1000",
    cumulative_tickets: 1,
    cumulative_gross: acumulado,
    cumulative_net: acumulado,
  }))
}

type Args = Record<string, unknown>
type Opciones = {
  noches?: NocheDashboard[]
  mejores?: NocheDashboard[]
  responder?: (nombre: string, args: Args) => RespuestaFalsa | undefined
}

// Respuestas de la base segun la RPC y sus argumentos.
function respuestaPorDefecto(nombre: string, args: Args): RespuestaFalsa {
  const id = args.p_night_id as string
  const altura = args.p_cut_like_night_id as string | null
  switch (nombre) {
    case "dashboard_night_kpis":
      if (id === "n-hoy") return { data: [kpis("n-hoy", "15000.00", "14000.00")], error: null }
      if (altura) return { data: [kpis(id, "12000.00", "12000.00", { cut_minute: 30, tickets: 2 })], error: null }
      return { data: [kpis(id, "30000.00", "28000.00")], error: null }
    case "dashboard_night_series":
      if (id === "n-hoy")
        return {
          data: serie([
            [0, "5000"],
            [15, "9000"],
            [30, "15000"],
          ]),
          error: null,
        }
      return {
        data: serie([
          [0, "4000"],
          [15, "8000"],
          [30, "12000"],
          [45, "20000"],
          [60, "30000"],
        ]),
        error: null,
      }
    case "dashboard_night_breakdown":
      if (args.p_dimension === "method") {
        return {
          data: [
            {
              item_key: "cash",
              item_label: "Efectivo",
              item_kind: null,
              tickets: 2,
              units: null,
              gross_total: id === "n-hoy" ? "9000.00" : "7000.00",
              tax_total: "0",
              net_total: id === "n-hoy" ? "9000.00" : "7000.00",
              cost_total: null,
              net_margin: null,
            },
          ],
          error: null,
        }
      }
      if (args.p_dimension === "product") {
        return {
          data: [
            {
              item_key: "p1",
              item_label: "Heineken",
              item_kind: "product",
              tickets: 2,
              units: id === "n-hoy" ? 3 : 2,
              gross_total: "18000.00",
              tax_total: "0",
              net_total: "18000.00",
              cost_total: "6000.00",
              net_margin: "12000.00",
            },
          ],
          error: null,
        }
      }
      return { data: [], error: null }
    case "dashboard_bar_stock":
      return {
        data: [
          {
            location_id: "b1",
            location_name: "Barra VIP",
            product_id: "p2",
            product_name: "Corona",
            opening_quantity: 5,
            refill_quantity: 0,
            sold_quantity: 6,
            current_quantity: -1,
            sold_last_hour: 4,
            minutes_left: 0,
            open_alert: true,
          },
        ],
        error: null,
      }
    case "dashboard_alert_counts":
      return {
        data: [
          { alert: "stock_alerts", issues: 1 },
          { alert: "sync_errors", issues: 0 },
        ],
        error: null,
      }
    default:
      return { data: [], error: null }
  }
}

function crearCliente(opciones: Opciones = {}) {
  const noches = opciones.noches ?? [HOY, SEMANA, MEJOR]
  const mejores = opciones.mejores ?? [MEJOR, HOY]
  const lecturas: RespuestaFalsa[] = []
  // listar y mejores se piden juntos; se preparan varias rondas.
  for (let i = 0; i < 6; i++) lecturas.push({ data: noches, error: null }, { data: mejores, error: null })
  const falso = crearClienteFalso(SESION_DE_PRUEBA, { v_dashboard_nights: lecturas })
  const llamadas: { nombre: string; args: Args }[] = []
  Object.assign(falso.client, {
    rpc: (nombre: string, args: Args) => {
      llamadas.push({ nombre, args })
      return Promise.resolve(opciones.responder?.(nombre, args) ?? respuestaPorDefecto(nombre, args))
    },
  })
  return { ...falso, llamadas }
}

const kpisPedidos = (llamadas: { nombre: string; args: Args }[]) =>
  llamadas.filter((l) => l.nombre === "dashboard_night_kpis")

afterEach(() => {
  vi.useRealTimers()
})

describe("Dashboard de la noche", () => {
  it("al entrar carga sola la noche en curso, en vivo", async () => {
    const falso = crearCliente()
    render(<DashboardPage client={falso.client} club={CLUB} nocheAbierta={NOCHE_ABIERTA} />)

    expect(await screen.findByTestId("kpi-net_total")).toHaveTextContent("$14.000,00")
    expect(screen.getByTestId("kpi-gross_total")).toHaveTextContent("$15.000,00")
    expect(screen.getByText("En vivo")).toBeInTheDocument()
    expect(screen.getByText(/^Actualizado \d\d:\d\d:\d\d$/)).toBeInTheDocument()
    expect(screen.getByLabelText("Noche")).toHaveValue("n-hoy")
    expect(kpisPedidos(falso.llamadas)[0].args).toEqual({
      p_club_id: "club-1",
      p_night_id: "n-hoy",
      p_cut_like_night_id: null,
      p_align: "start",
    })
    // Realtime sobre ventas, pagos y cambio, filtrado por el club
    expect(falso.canales.find((c) => !c.cerrado)?.tablas).toEqual(["sales", "sale_payments", "cash_register_floats"])
    // Stock en riesgo y alertas
    expect(screen.getByText("Corona")).toBeInTheDocument()
    expect(screen.getByText("Stock negativo (alertas abiertas)")).toBeInTheDocument()
    // Solo lee
    expect(falso.escrituras).toEqual([])
  })

  it("sin noche en curso muestra la ultima cerrada con el aviso y el boton para elegir otra", async () => {
    const falso = crearCliente({ noches: [SEMANA, MEJOR], mejores: [MEJOR, SEMANA] })
    render(<DashboardPage client={falso.client} club={CLUB} nocheAbierta={null} />)

    expect(await screen.findByText(/No hay una noche en curso/)).toBeInTheDocument()
    expect(screen.getByLabelText("Noche")).toHaveValue("n-semana")
    expect(screen.getByText("Noche cerrada")).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "Elegir otra noche" }))
    expect(screen.getByLabelText("Fecha (jornada)")).toHaveFocus()
    // Una noche cerrada no se escucha en vivo
    expect(falso.canales.filter((c) => !c.cerrado)).toEqual([])
  })

  it("al cambiar la fecha carga la noche de esa jornada", async () => {
    const falso = crearCliente()
    render(<DashboardPage client={falso.client} club={CLUB} nocheAbierta={NOCHE_ABIERTA} />)
    await screen.findByTestId("kpi-net_total")

    const fecha = screen.getByLabelText("Fecha (jornada)")
    await userEvent.clear(fecha)
    await userEvent.type(fecha, "2026-11-07")
    await waitFor(() => expect(screen.getByLabelText("Noche")).toHaveValue("n-mejor"))
    await waitFor(() => expect(kpisPedidos(falso.llamadas).some((l) => l.args.p_night_id === "n-mejor")).toBe(true))
    expect(await screen.findByText("Noche cerrada")).toBeInTheDocument()
  })

  it("Comparar todo: la semana anterior completa atras, alineada por minuto, y los indicadores a la misma altura", async () => {
    const falso = crearCliente()
    render(<DashboardPage client={falso.client} club={CLUB} nocheAbierta={NOCHE_ABIERTA} />)
    await screen.findByTestId("kpi-net_total")

    await userEvent.click(screen.getByRole("switch", { name: "Comparar todo el Dashboard" }))

    // Indicadores: la comparada cortada a la altura de esta noche, y su total final
    await waitFor(() =>
      expect(kpisPedidos(falso.llamadas)).toContainEqual({
        nombre: "dashboard_night_kpis",
        args: { p_club_id: "club-1", p_night_id: "n-semana", p_cut_like_night_id: "n-hoy", p_align: "start" },
      }),
    )
    expect(kpisPedidos(falso.llamadas)).toContainEqual({
      nombre: "dashboard_night_kpis",
      args: { p_club_id: "club-1", p_night_id: "n-semana", p_cut_like_night_id: null, p_align: "start" },
    })
    const delta = await screen.findByTestId("delta-net_total")
    expect(delta).toHaveTextContent("+$2.000,00 (+16,7 %)")
    expect(delta.className).toContain("text-success")
    const tarjeta = delta.parentElement as HTMLElement
    expect(within(tarjeta).getByText(/a esta altura: \$12\.000,00/)).toBeInTheDocument()
    expect(within(tarjeta).getByText("Total final: $28.000,00")).toBeInTheDocument()
    // Impuestos: igual, sin color
    expect(screen.getByTestId("delta-tax_total")).toHaveTextContent("$0,00")
    // Proyeccion del cierre: 15000 + (30000 - 12000)
    expect(screen.getByTestId("proyeccion")).toHaveTextContent("Cierre estimado: $33.000,00 bruto")
    expect(screen.getByTestId("proyeccion")).toHaveTextContent("Es una estimación")

    // Acumulado: leyenda, comparada atras (se dibuja primero) y tabla por minuto
    const acumulado = screen.getByRole("region", { name: "Ventas acumuladas (bruto)" })
    expect(within(acumulado).getAllByText("jue 12/11 (comparada)").length).toBeGreaterThan(0)
    expect(within(acumulado).getAllByText("Esta noche (en vivo)").length).toBeGreaterThan(0)
    const grafico = within(acumulado).getByTestId("grafico-acumulado")
    const comparada = grafico.querySelector(".serie-comparada")
    const propia = grafico.querySelector(".serie-actual")
    expect(comparada).not.toBeNull()
    expect(propia).not.toBeNull()
    expect(comparada?.compareDocumentPosition(propia as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    const filas = within(within(acumulado).getByTestId("tabla-serie")).getAllByRole("row").slice(1)
    expect(filas.map((f) => f.getAttribute("data-minuto"))).toEqual(["0", "15", "30", "45", "60"])
    // Minuto 30: los dos; minuto 60: solo la comparada (esta noche todavia no llego)
    expect(filas[2]).toHaveTextContent("$12.000,00$15.000,00")
    expect(filas[4]).toHaveTextContent("$30.000,00—")
    // Los graficos de desglose tambien comparan (a la misma altura)
    const metodo = screen.getByRole("region", { name: "Por método de pago (neto)" })
    expect(within(metodo).getByTestId("tabla-desglose")).toHaveTextContent("Efectivo$7.000,00$9.000,00")
    expect(falso.escrituras).toEqual([])
  })

  it("Comparar en un solo grafico, con la mejor noche, y alinear por la hora del reloj", async () => {
    const falso = crearCliente()
    render(<DashboardPage client={falso.client} club={CLUB} nocheAbierta={NOCHE_ABIERTA} />)
    await screen.findByTestId("kpi-net_total")

    const ritmo = screen.getByRole("region", { name: "Ritmo cada 15 minutos (bruto)" })
    await userEvent.click(within(ritmo).getByRole("button", { name: "Comparar" }))
    await userEvent.selectOptions(within(ritmo).getByLabelText("Comparar con"), "mejor")
    await waitFor(() => expect(within(ritmo).getAllByText("sáb 07/11 (comparada)").length).toBeGreaterThan(0))
    // Los demas no comparan
    expect(screen.queryByTestId("delta-net_total")).not.toBeInTheDocument()

    await userEvent.selectOptions(screen.getByLabelText("Alinear"), "clock")
    await waitFor(() =>
      expect(falso.llamadas.some((l) => l.nombre === "dashboard_night_series" && l.args.p_align === "clock")).toBe(
        true,
      ),
    )
  })

  it("un aviso de Realtime vuelve a leer los agregados una sola vez, despues de la espera", async () => {
    const falso = crearCliente()
    render(<DashboardPage client={falso.client} club={CLUB} nocheAbierta={NOCHE_ABIERTA} />)
    await screen.findByTestId("kpi-net_total")
    const antes = kpisPedidos(falso.llamadas).length

    vi.useFakeTimers()
    act(() => {
      falso.emitir("sales")
      falso.emitir("sale_payments")
      falso.emitir("sales")
    })
    await act(() => vi.advanceTimersByTimeAsync(ESPERA_REALTIME_MS - 200))
    expect(kpisPedidos(falso.llamadas).length).toBe(antes)
    await act(() => vi.advanceTimersByTimeAsync(400))
    expect(kpisPedidos(falso.llamadas).length).toBe(antes + 1)
  })

  it("al perder la conexion en vivo avisa y reintenta", async () => {
    const falso = crearCliente()
    render(<DashboardPage client={falso.client} club={CLUB} nocheAbierta={NOCHE_ABIERTA} />)
    await screen.findByTestId("kpi-net_total")
    const canalesAntes = falso.canales.length

    vi.useFakeTimers()
    act(() => falso.cambiarEstado("CHANNEL_ERROR"))
    expect(screen.getByRole("alert")).toHaveTextContent("Se perdió la conexión en vivo. Reintentando")
    expect(screen.getByText("Sin conexión en vivo")).toBeInTheDocument()

    const lecturasAntes = kpisPedidos(falso.llamadas).length
    await act(() => vi.advanceTimersByTimeAsync(REINTENTO_CONEXION_MS + 10))
    // Se abrio un canal nuevo (el falso conecta enseguida) y se volvio a leer
    expect(falso.canales.length).toBe(canalesAntes + 1)
    expect(falso.canales.filter((c) => !c.cerrado)).toHaveLength(1)
    expect(screen.queryByText(/Se perdió la conexión en vivo/)).not.toBeInTheDocument()
    expect(screen.getByText("En vivo")).toBeInTheDocument()
    expect(kpisPedidos(falso.llamadas).length).toBeGreaterThan(lecturasAntes)
  })

  it("sin ventas todavia: estado vacio", async () => {
    const falso = crearCliente({
      responder: (nombre, args) => {
        if (nombre === "dashboard_night_kpis") {
          return { data: [kpis(args.p_night_id as string, "0", "0", { tickets: 0, units: 0 })], error: null }
        }
        if (nombre === "dashboard_night_series" || nombre === "dashboard_night_breakdown")
          return { data: [], error: null }
        return undefined
      },
    })
    render(<DashboardPage client={falso.client} club={CLUB} nocheAbierta={NOCHE_ABIERTA} />)
    expect((await screen.findAllByText("Todavía no hay ventas esta noche.")).length).toBeGreaterThan(1)
  })

  it("mientras carga muestra el esqueleto; si falla, el error con Reintentar", async () => {
    let fallar = true
    const falso = crearCliente({
      responder: (nombre) =>
        fallar && nombre === "dashboard_night_kpis" ? { data: null, error: { message: "fetch failed" } } : undefined,
    })
    render(<DashboardPage client={falso.client} club={CLUB} nocheAbierta={NOCHE_ABIERTA} />)
    expect(screen.getByLabelText("Cargando el Dashboard")).toBeInTheDocument()
    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo cargar el Dashboard")

    fallar = false
    await userEvent.click(screen.getByRole("button", { name: "Reintentar" }))
    expect(await screen.findByTestId("kpi-net_total")).toHaveTextContent("$14.000,00")
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("sin el archivo 35 aplicado lo dice", async () => {
    const falso = crearCliente({
      responder: (nombre) =>
        nombre === "dashboard_night_kpis"
          ? {
              data: null,
              error: { message: "Could not find the function public.dashboard_night_kpis in the schema cache" },
            }
          : undefined,
    })
    render(<DashboardPage client={falso.client} club={CLUB} nocheAbierta={NOCHE_ABIERTA} />)
    expect(await screen.findByRole("alert")).toHaveTextContent("Falta aplicar en Supabase el archivo 35")
  })

  it("ventas fuera de noche se informan aparte", async () => {
    const falso = crearCliente({
      responder: (nombre, args) =>
        nombre === "dashboard_night_kpis" && args.p_night_id === "n-hoy"
          ? {
              data: [kpis("n-hoy", "15000.00", "14000.00", { outside_night_count: 2, outside_night_total: "7000.00" })],
              error: null,
            }
          : undefined,
    })
    render(<DashboardPage client={falso.client} club={CLUB} nocheAbierta={NOCHE_ABIERTA} />)
    expect(await screen.findByText(/2 ventas fuera de noche \(\s*\$7\.000,00\)/)).toBeInTheDocument()
  })

  it.each([375, 768, 1280])("a %i px no hay scroll horizontal de la pagina", async (ancho) => {
    window.innerWidth = ancho
    window.dispatchEvent(new Event("resize"))
    const falso = crearCliente()
    render(<DashboardPage client={falso.client} club={CLUB} nocheAbierta={NOCHE_ABIERTA} />)
    await screen.findByTestId("kpi-net_total")

    const raiz = screen.getByTestId("dashboard")
    expect(raiz.className).toContain("w-full")
    expect(raiz.className).toContain("min-w-0")
    // KPI en dos columnas en telefono; graficos uno debajo del otro
    expect(screen.getByTestId("kpis").className).toMatch(/(^| )grid-cols-2( |$)/)
    // Ningun grafico mas ancho que la pantalla
    for (const svg of raiz.querySelectorAll("svg.recharts-surface")) {
      expect(Number(svg.getAttribute("width"))).toBeLessThanOrEqual(ancho)
    }
    // Las tablas anchas se desplazan dentro de su contenedor, nunca la pagina
    for (const tabla of raiz.querySelectorAll("table:not(.sr-only)")) {
      expect(tabla.parentElement?.className).toContain("overflow-x-auto")
    }
    // Areas tactiles de 44 px en telefono
    for (const boton of within(raiz).getAllByRole("button")) {
      expect(boton.className).toMatch(/min-h-11|size-11|h-11/)
    }
  })
})
