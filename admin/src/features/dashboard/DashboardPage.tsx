// Dashboard de la noche: como viene, contra que y donde actuar.
// * Al entrar carga la noche en curso; sin noche abierta, la ultima cerrada.
// * Con la noche en curso se actualiza solo (Realtime sobre ventas, pagos y
//   cambio): ante un aviso vuelve a leer los agregados con una espera de
//   1,5 s, agrupando avisos seguidos. Nunca suma en el navegador.
// * Cada grafico tiene "Comparar" con otra noche del club: la comparada se
//   dibuja completa, atras y apagada; esta noche, encima y con el color de la
//   paleta. "Comparar todo" la activa en todo el Dashboard a la vez.
// * Alineadas por el tiempo desde el inicio (minuto 0 = inicio de la noche)
//   o por la hora del reloj del club.
// * Solo lee: no escribe nada en la base.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import type { SupabaseClient } from "@supabase/supabase-js"
import { RefreshCw } from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { Selector } from "@/features/club/Selector"
import type { SeccionClub } from "@/features/navegacion/menus"
import { suscribirCambios, totalesRrppDeNoche, type Club, type Noche } from "@/lib/datos"
import { formatearMonto, type Monto } from "@/lib/formato"
import type { TotalRrpp } from "@/lib/rrpp"
import {
  alertasControl,
  desgloseNoche,
  diferenciaCantidad,
  diferenciaMonto,
  etiquetaJornada,
  etiquetaMinutos,
  formatearDiferenciaCantidad,
  formatearDiferenciaMonto,
  horaConSegundosDelClub,
  horaDeMinutoJornada,
  horaDelClub,
  kpisNoche,
  listarNochesDashboard,
  mejoresNoches,
  proyeccionCierre,
  resolverCriterio,
  serieNoche,
  stockBarrasNoche,
  unirDesgloses,
  unirSeries,
  type Alineacion,
  type ConteoAlerta,
  type Criterio,
  type Diferencia,
  type Dimension,
  type FilaDesglose,
  type Kpis,
  type NocheDashboard,
  type PuntoSerie,
  type StockBarraNoche,
} from "@/lib/dashboard"
import { GraficoAcumulado, GraficoDesglose, GraficoRitmo, type BarraDesglose } from "./Graficos"

// Espera antes de volver a leer tras un aviso de Realtime (agrupa avisos).
export const ESPERA_REALTIME_MS = 1500
// Reintento de la conexion en vivo al perderla.
export const REINTENTO_CONEXION_MS = 5000
// Con la noche en curso, aunque no lleguen avisos, la "altura" avanza.
export const REFRESCO_PERIODICO_MS = 60_000

const TABLAS_EN_VIVO = ["sales", "sale_payments", "cash_register_floats"]
const DIMENSIONES: Dimension[] = ["method", "register", "bar", "cashier", "product"]
const SECCIONES = ["kpis", "acumulado", "ritmo", "method", "register", "bar", "cashier", "product"] as const
type Seccion = (typeof SECCIONES)[number]
type Comparaciones = Record<Seccion, Criterio | null>

const SIN_COMPARAR: Comparaciones = {
  kpis: null,
  acumulado: null,
  ritmo: null,
  method: null,
  register: null,
  bar: null,
  cashier: null,
  product: null,
}

type DatosNoche = {
  kpis: Kpis | null
  acumulado: PuntoSerie[]
  ritmo: PuntoSerie[]
  desgloses: Record<Dimension, FilaDesglose[]>
}
type DatosActual = DatosNoche & { stock: StockBarraNoche[]; rrpp: TotalRrpp[]; alertas: ConteoAlerta[] }
// kpis y desgloses: a la misma altura que esta noche. kpisFinal: la noche completa.
type DatosComparada = DatosNoche & { kpisFinal: Kpis | null }

type Props = {
  client: SupabaseClient
  club: Pick<Club, "id" | "timezone" | "business_day_start_hour">
  nocheAbierta: Noche | null
  onIrA?: (seccion: SeccionClub) => void
}

function mensajeDeError(e: unknown): string {
  const texto = e instanceof Error ? e.message : ""
  if (/dashboard_|v_dashboard_nights/.test(texto) && /(function|relation|schema cache|does not exist)/i.test(texto)) {
    return "Falta aplicar en Supabase el archivo 35 de la base (Dashboard)."
  }
  return "No se pudo cargar el Dashboard. Revisá la conexión y probá de nuevo."
}

export function DashboardPage({ client, club, nocheAbierta, onIrA }: Props) {
  const [noches, setNoches] = useState<NocheDashboard[]>([])
  const [mejores, setMejores] = useState<NocheDashboard[]>([])
  const [cargandoNoches, setCargandoNoches] = useState(true)
  const [nocheId, setNocheId] = useState("")
  const [fecha, setFecha] = useState("")
  const [alineacion, setAlineacion] = useState<Alineacion>("start")
  const [comparaciones, setComparaciones] = useState<Comparaciones>(SIN_COMPARAR)
  const [criterioGeneral, setCriterioGeneral] = useState<Criterio>("semana")
  const [actual, setActual] = useState<DatosActual | null>(null)
  const [comparadas, setComparadas] = useState<Record<string, DatosComparada>>({})
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [enVivo, setEnVivo] = useState(false)
  const [conexionPerdida, setConexionPerdida] = useState(false)
  const [intentoConexion, setIntentoConexion] = useState(0)
  const [actualizado, setActualizado] = useState<Date | null>(null)
  const eleccionManual = useRef(false)
  const campoFecha = useRef<HTMLInputElement | null>(null)

  // ---- Noches del club ----------------------------------------------
  const leerNoches = useCallback(async () => {
    const [lista, top] = await Promise.all([listarNochesDashboard(client, club.id), mejoresNoches(client, club.id)])
    setNoches(lista)
    setMejores(top)
    return lista
  }, [client, club.id])

  // Al entrar y cuando se inicia o se para la noche (en esta u otra pantalla):
  // si nadie eligio otra, se muestra la noche en curso (o la ultima).
  const idAbierta = nocheAbierta?.id ?? null
  useEffect(() => {
    let vigente = true
    leerNoches()
      .then((lista) => {
        if (!vigente || eleccionManual.current) return
        const elegida = lista.find((n) => n.ended_at === null) ?? lista[0] ?? null
        setNocheId(elegida?.night_id ?? "")
        setFecha(elegida?.business_day ?? "")
      })
      .catch((e: unknown) => vigente && setError(mensajeDeError(e)))
      .finally(() => vigente && setCargandoNoches(false))
    return () => {
      vigente = false
    }
  }, [leerNoches, idAbierta])

  const noche = noches.find((n) => n.night_id === nocheId) ?? null
  const enCurso = noche !== null && noche.ended_at === null
  const nochesDeLaFecha = useMemo(
    () => (fecha ? noches.filter((n) => n.business_day === fecha) : noches),
    [noches, fecha],
  )

  // ---- Que noche compara cada seccion -------------------------------
  const comparadaDe = useCallback(
    (seccion: Seccion): NocheDashboard | null => {
      const criterio = comparaciones[seccion]
      return criterio ? resolverCriterio(criterio, noches, mejores, noche) : null
    },
    [comparaciones, noches, mejores, noche],
  )
  const idsComparadas = useMemo(() => {
    const ids = new Set<string>()
    for (const s of SECCIONES) {
      const n = comparadaDe(s)
      if (n) ids.add(n.night_id)
    }
    return [...ids].sort()
  }, [comparadaDe])
  const claveComparadas = idsComparadas.join(",")

  // ---- Lectura de los agregados (en paralelo) -----------------------
  const generacion = useRef(0)
  const refrescar = useCallback(async () => {
    if (!nocheId) {
      setActual(null)
      return
    }
    const gen = ++generacion.current
    setCargando(true)
    const ids = claveComparadas ? claveComparadas.split(",") : []
    const leerNoche = async (id: string, alturaDe: string | null): Promise<DatosNoche> => {
      const [kpis, acumulado, ritmo, ...desgloses] = await Promise.all([
        kpisNoche(client, club.id, id, alturaDe, alineacion),
        serieNoche(client, club.id, id, 5, alineacion),
        serieNoche(client, club.id, id, 15, alineacion),
        ...DIMENSIONES.map((d) => desgloseNoche(client, club.id, id, d, alturaDe, alineacion)),
      ])
      return {
        kpis,
        acumulado,
        ritmo,
        desgloses: Object.fromEntries(DIMENSIONES.map((d, i) => [d, desgloses[i]])) as Record<
          Dimension,
          FilaDesglose[]
        >,
      }
    }
    try {
      const [propia, stock, rrpp, alertas, ...otras] = await Promise.all([
        leerNoche(nocheId, null),
        stockBarrasNoche(client, club.id, nocheId),
        totalesRrppDeNoche(client, club.id, nocheId).catch(() => [] as TotalRrpp[]),
        alertasControl(client, club.id).catch(() => [] as ConteoAlerta[]),
        ...ids.map(async (id): Promise<[string, DatosComparada]> => {
          const [altura, kpisFinal] = await Promise.all([
            leerNoche(id, nocheId),
            kpisNoche(client, club.id, id, null, alineacion),
          ])
          return [id, { ...altura, kpisFinal }]
        }),
      ])
      if (gen !== generacion.current) return
      setActual({ ...propia, stock, rrpp, alertas })
      setComparadas(Object.fromEntries(otras))
      setActualizado(new Date())
      setError(null)
    } catch (e) {
      if (gen === generacion.current) setError(mensajeDeError(e))
    } finally {
      if (gen === generacion.current) setCargando(false)
    }
  }, [client, club.id, nocheId, alineacion, claveComparadas])

  useEffect(() => {
    void refrescar()
  }, [refrescar])

  const refrescarRef = useRef(refrescar)
  useEffect(() => {
    refrescarRef.current = refrescar
  }, [refrescar])

  // ---- Tiempo real (solo con la noche en curso) ---------------------
  useEffect(() => {
    if (!enCurso) {
      setEnVivo(false)
      setConexionPerdida(false)
      return
    }
    let activo = true
    let espera: ReturnType<typeof setTimeout> | undefined
    let reintento: ReturnType<typeof setTimeout> | undefined
    let perdida = false
    const quitar = suscribirCambios(
      client,
      club.id,
      TABLAS_EN_VIVO,
      () => {
        if (!activo) return
        clearTimeout(espera)
        espera = setTimeout(() => void refrescarRef.current(), ESPERA_REALTIME_MS)
      },
      (ok) => {
        if (!activo) return
        setEnVivo(ok)
        if (ok) {
          setConexionPerdida(false)
          // Al volver, lo que paso mientras tanto: se vuelve a leer.
          if (perdida || intentoConexion > 0) void refrescarRef.current()
          perdida = false
        } else {
          perdida = true
          setConexionPerdida(true)
          clearTimeout(reintento)
          reintento = setTimeout(() => activo && setIntentoConexion((n) => n + 1), REINTENTO_CONEXION_MS)
        }
      },
    )
    const periodico = setInterval(() => void refrescarRef.current(), REFRESCO_PERIODICO_MS)
    return () => {
      activo = false
      clearTimeout(espera)
      clearTimeout(reintento)
      clearInterval(periodico)
      quitar()
    }
  }, [client, club.id, enCurso, intentoConexion])

  // ---- Acciones -----------------------------------------------------
  function elegirNoche(id: string) {
    eleccionManual.current = true
    setNocheId(id)
  }

  function cambiarFecha(valor: string) {
    eleccionManual.current = true
    setFecha(valor)
    const primera = (valor ? noches.filter((n) => n.business_day === valor) : noches)[0]
    setNocheId(primera?.night_id ?? "")
  }

  const compararTodo = SECCIONES.every((s) => comparaciones[s] !== null)
  function cambiarCompararTodo(activar: boolean) {
    setComparaciones(Object.fromEntries(SECCIONES.map((s) => [s, activar ? criterioGeneral : null])) as Comparaciones)
  }
  function cambiarCriterioGeneral(criterio: Criterio) {
    setCriterioGeneral(criterio)
    setComparaciones((c) => Object.fromEntries(SECCIONES.map((s) => [s, c[s] ? criterio : null])) as Comparaciones)
  }
  function cambiarComparacion(seccion: Seccion, criterio: Criterio | null) {
    setComparaciones((c) => ({ ...c, [seccion]: criterio }))
  }

  // ---- Etiquetas ----------------------------------------------------
  const etiquetaX = useCallback(
    (minuto: number) =>
      alineacion === "clock" ? horaDeMinutoJornada(minuto, club.business_day_start_hour) : etiquetaMinutos(minuto),
    [alineacion, club.business_day_start_hour],
  )
  const etiquetaActual = enCurso ? "Esta noche (en vivo)" : noche ? `${etiquetaJornada(noche)}` : "Esta noche"
  const opcionesComparar = useMemo(
    () => [
      { value: "semana", label: "Misma noche, semana anterior" },
      { value: "mejor", label: "La mejor noche" },
      ...noches
        .filter((n) => n.night_id !== nocheId)
        .map((n) => ({
          value: `noche:${n.night_id}`,
          label: `${etiquetaJornada(n)} · ${horaDelClub(n.started_at, club.timezone)}`,
        })),
    ],
    [noches, nocheId, club.timezone],
  )

  // Datos de la seccion: la noche comparada (si hay) y sus datos.
  const comparacionDe = (seccion: Seccion) => {
    const n = comparadaDe(seccion)
    const datos = n ? (comparadas[n.night_id] ?? null) : null
    return {
      noche: n,
      datos,
      leyenda: n ? `${etiquetaJornada(n)} (comparada)` : null,
      sinNoche: comparaciones[seccion] !== null && n === null,
    }
  }

  const controlComparar = (seccion: Seccion) => (
    <ControlComparar
      id={`comparar-${seccion}`}
      criterio={comparaciones[seccion]}
      opciones={opcionesComparar}
      sinNoche={comparacionDe(seccion).sinNoche}
      onCambiar={(c) => cambiarComparacion(seccion, c)}
      porDefecto={criterioGeneral}
    />
  )

  // ---- Render -------------------------------------------------------
  const kpis = actual?.kpis ?? null
  const sinVentas = kpis !== null && kpis.tickets === 0
  const vacio = enCurso ? "Todavía no hay ventas esta noche." : "Esta noche no tuvo ventas."

  return (
    <div className="flex w-full max-w-6xl min-w-0 flex-col gap-4" data-testid="dashboard">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Dashboard</h1>
          <p className="text-sm text-muted-foreground">
            Cómo viene la noche, contra qué y dónde actuar. Los montos con impuestos incluidos se indican como bruto.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2" aria-live="polite">
          {enCurso ? (
            <Badge variant={enVivo ? "default" : "destructive"}>{enVivo ? "En vivo" : "Sin conexión en vivo"}</Badge>
          ) : (
            noche && <Badge variant="secondary">Noche cerrada</Badge>
          )}
          {actualizado && (
            <span className="text-xs text-muted-foreground">
              Actualizado {horaConSegundosDelClub(actualizado, club.timezone)}
            </span>
          )}
          <Button
            variant="outline"
            className="min-h-11 sm:min-h-8"
            onClick={() => void refrescar()}
            disabled={!nocheId || cargando}
          >
            <RefreshCw aria-hidden className={cargando ? "animate-spin" : undefined} />
            Actualizar
          </Button>
        </div>
      </div>

      {enCurso && conexionPerdida && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>
            Se perdió la conexión en vivo. Reintentando… Mientras tanto los números pueden estar atrasados.
          </AlertDescription>
        </Alert>
      )}

      {!cargandoNoches && !nocheAbierta && noche && (
        <Alert>
          <AlertDescription className="flex flex-wrap items-center gap-2">
            <span>No hay una noche en curso. Se muestra la del {etiquetaJornada(noche)}.</span>
            <Button variant="outline" className="min-h-11 sm:min-h-8" onClick={() => campoFecha.current?.focus()}>
              Elegir otra noche
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {/* Controles: noche, comparar todo y alineacion */}
      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          <span className="font-medium">Fecha (jornada)</span>
          <Input
            ref={campoFecha}
            id="dashboard-fecha"
            type="date"
            className="h-11 sm:h-9"
            value={fecha}
            onChange={(e) => cambiarFecha(e.target.value)}
          />
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          <span className="font-medium">Noche</span>
          <Selector
            id="dashboard-noche"
            value={nocheId}
            onChange={elegirNoche}
            vacio={nochesDeLaFecha.length === 0 ? "Sin noches en esta fecha" : undefined}
            opciones={nochesDeLaFecha.map((n) => ({
              value: n.night_id,
              label: `${etiquetaJornada(n)} · ${horaDelClub(n.started_at, club.timezone)}${n.ended_at ? "" : " (en curso)"}`,
            }))}
          />
        </label>
        <div className="flex min-w-0 flex-col gap-1 text-sm">
          <label htmlFor="dashboard-comparar-todo" className="font-medium">
            Comparar todo
          </label>
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex min-h-11 shrink-0 items-center sm:min-h-9">
              <Switch
                id="dashboard-comparar-todo"
                checked={compararTodo}
                onCheckedChange={(v) => cambiarCompararTodo(v)}
                aria-label="Comparar todo el Dashboard"
              />
            </span>
            <div className="min-w-0 flex-1">
              <Selector
                id="dashboard-comparar-con"
                value={criterioGeneral}
                onChange={(v) => cambiarCriterioGeneral(v as Criterio)}
                opciones={opcionesComparar}
              />
            </div>
          </div>
        </div>
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          <span className="font-medium">Alinear</span>
          <Selector
            id="dashboard-alinear"
            value={alineacion}
            onChange={(v) => setAlineacion(v === "clock" ? "clock" : "start")}
            opciones={[
              { value: "start", label: "Desde el inicio de la noche" },
              { value: "clock", label: "Por la hora del reloj" },
            ]}
          />
        </label>
      </div>

      {error && (
        <Alert variant="destructive" role="alert">
          <AlertDescription className="flex flex-wrap items-center gap-2">
            <span>{error}</span>
            <Button variant="outline" className="min-h-11 sm:min-h-8" onClick={() => void refrescar()}>
              Reintentar
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {!cargandoNoches && noches.length === 0 && !error ? (
        <Alert>
          <AlertDescription>Todavía no se inició ninguna noche. Iniciala con el botón de la cabecera.</AlertDescription>
        </Alert>
      ) : !actual ? (
        cargandoNoches || cargando ? (
          <Esqueleto />
        ) : null
      ) : (
        <>
          {kpis && kpis.outside_night_count > 0 && (
            <Alert>
              <AlertDescription>
                {kpis.outside_night_count === 1 ? "1 venta" : `${kpis.outside_night_count} ventas`} fuera de noche (
                {formatearMonto(kpis.outside_night_total)}) no se cuentan en la noche: el posnet vendió después de parar
                o sin noche. Están en Ventas, marcadas "Fuera de noche".
              </AlertDescription>
            </Alert>
          )}

          <SeccionKpis
            kpis={kpis}
            comparacion={comparacionDe("kpis")}
            enCurso={enCurso}
            control={controlComparar("kpis")}
          />

          <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
            {(["acumulado", "ritmo"] as const).map((seccion) => {
              const c = comparacionDe(seccion)
              const serieActual = seccion === "acumulado" ? actual.acumulado : actual.ritmo
              const serieComparada = c.datos ? (seccion === "acumulado" ? c.datos.acumulado : c.datos.ritmo) : null
              const titulo = seccion === "acumulado" ? "Ventas acumuladas (bruto)" : "Ritmo cada 15 minutos (bruto)"
              const puntos = unirSeries(
                serieActual,
                serieComparada,
                seccion === "acumulado" ? "cumulative_gross" : "gross_total",
              )
              return (
                <Panel
                  key={seccion}
                  id={`dashboard-${seccion}`}
                  titulo={titulo}
                  descripcion={
                    seccion === "acumulado"
                      ? "Lo vendido desde el inicio, cada 5 minutos."
                      : "Cuánto se vendió en cada franja: muestra a qué hora se corta el ritmo."
                  }
                  control={controlComparar(seccion)}
                >
                  {sinVentas && !c.datos ? (
                    <Vacio texto={vacio} />
                  ) : seccion === "acumulado" ? (
                    <GraficoAcumulado
                      titulo={titulo}
                      puntos={puntos}
                      etiquetaX={etiquetaX}
                      leyendas={{ actual: etiquetaActual, comparada: c.datos ? c.leyenda : null }}
                    />
                  ) : (
                    <GraficoRitmo
                      titulo={titulo}
                      puntos={puntos}
                      etiquetaX={etiquetaX}
                      leyendas={{ actual: etiquetaActual, comparada: c.datos ? c.leyenda : null }}
                    />
                  )}
                </Panel>
              )
            })}

            {(["method", "register", "bar", "cashier"] as const).map((dimension) => {
              const c = comparacionDe(dimension)
              const titulo = TITULO_DESGLOSE[dimension]
              const filas = unirDesgloses(actual.desgloses[dimension], c.datos?.desgloses[dimension] ?? null)
              return (
                <Panel
                  key={dimension}
                  id={`dashboard-${dimension}`}
                  titulo={titulo}
                  descripcion={DESCRIPCION_DESGLOSE[dimension]}
                  control={controlComparar(dimension)}
                >
                  {filas.length === 0 ? (
                    <Vacio texto={vacio} />
                  ) : (
                    <GraficoDesglose
                      titulo={titulo}
                      filas={filas.map(aBarra)}
                      leyendas={{ actual: etiquetaActual, comparada: c.datos ? `${c.leyenda} a esta altura` : null }}
                      detalle={(clave) => {
                        const f = filas.find((x) => x.clave === clave)?.actual
                        if (!f) return "Sin ventas esta noche"
                        return `${f.tickets} ${f.tickets === 1 ? "venta" : "ventas"} · bruto ${formatearMonto(f.gross_total)} · impuestos ${formatearMonto(f.tax_total)}`
                      }}
                    />
                  )}
                </Panel>
              )
            })}
          </div>

          <TopProductos
            filas={unirDesgloses(actual.desgloses.product, comparacionDe("product").datos?.desgloses.product ?? null)}
            comparada={comparacionDe("product").datos ? comparacionDe("product").leyenda : null}
            control={controlComparar("product")}
            vacio={vacio}
          />

          <StockBarras filas={actual.stock} enCurso={enCurso} onIrA={onIrA} />

          <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
            <RrppNoche totales={actual.rrpp} />
            <AlertasDeControl alertas={actual.alertas} onIrA={onIrA} />
          </div>
        </>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------
// Piezas
// ---------------------------------------------------------------------
function Esqueleto() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Cargando el Dashboard">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className="h-24" />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Skeleton className="h-64" />
        <Skeleton className="h-64" />
      </div>
    </div>
  )
}

function Vacio({ texto }: { texto: string }) {
  return <p className="py-8 text-center text-sm text-muted-foreground">{texto}</p>
}

function Panel({
  id,
  titulo,
  descripcion,
  control,
  children,
}: {
  id: string
  titulo: string
  descripcion?: string
  control?: ReactNode
  children: ReactNode
}) {
  return (
    <section
      aria-labelledby={`${id}-titulo`}
      className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-3 text-card-foreground sm:p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id={`${id}-titulo`} className="text-base font-semibold">
            {titulo}
          </h2>
          {descripcion && <p className="text-xs text-muted-foreground">{descripcion}</p>}
        </div>
        {control}
      </div>
      {children}
    </section>
  )
}

function ControlComparar({
  id,
  criterio,
  opciones,
  sinNoche,
  porDefecto,
  onCambiar,
}: {
  id: string
  criterio: Criterio | null
  opciones: { value: string; label: string }[]
  sinNoche: boolean
  porDefecto: Criterio
  onCambiar: (criterio: Criterio | null) => void
}) {
  const activo = criterio !== null
  return (
    <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto">
      <Button
        variant={activo ? "secondary" : "outline"}
        className="min-h-11 sm:min-h-8"
        aria-pressed={activo}
        aria-controls={activo ? id : undefined}
        onClick={() => onCambiar(activo ? null : porDefecto)}
      >
        Comparar
      </Button>
      {activo && (
        <div className="min-w-0 flex-1 sm:w-52 sm:flex-none">
          <label htmlFor={id} className="sr-only">
            Comparar con
          </label>
          <Selector id={id} value={criterio} onChange={(v) => onCambiar(v as Criterio)} opciones={opciones} />
        </div>
      )}
      {activo && sinNoche && <span className="text-xs text-muted-foreground">No hay otra noche para comparar.</span>}
    </div>
  )
}

const TITULO_DESGLOSE: Record<Exclude<Dimension, "product">, string> = {
  method: "Por método de pago (neto)",
  register: "Por caja (neto)",
  bar: "Por barra (neto)",
  cashier: "Por cajero/a (neto)",
}

const DESCRIPCION_DESGLOSE: Record<Exclude<Dimension, "product">, string> = {
  method: "Neto = cobrado − impuestos. Un pago mixto se reparte entre sus métodos.",
  register: "Qué caja vende más y cuál menos.",
  bar: "Lo vendido por las cajas de cada barra.",
  cashier: "Incluye Caja RRPP y Caja online.",
}

function aNumero(m: Monto | null | undefined): number | null {
  return m === null || m === undefined ? null : Number(m)
}

function aBarra(f: ReturnType<typeof unirDesgloses>[number]): BarraDesglose {
  return {
    clave: f.clave,
    etiqueta: f.etiqueta,
    actual: aNumero(f.actual?.net_total),
    comparada: aNumero(f.comparada?.net_total),
    actualTexto: f.actual ? String(f.actual.net_total) : null,
    comparadaTexto: f.comparada ? String(f.comparada.net_total) : null,
  }
}

// ---- Indicadores ------------------------------------------------------
type DefKpi = {
  campo: keyof Kpis
  titulo: string
  ayuda?: string
  tipo: "monto" | "cantidad"
  // Para costos (impuestos, frees, retiros pendientes) subir es peor.
  inverso?: boolean
}

const KPIS: DefKpi[] = [
  { campo: "net_total", titulo: "Vendido neto", ayuda: "Cobrado − impuestos", tipo: "monto" },
  { campo: "gross_total", titulo: "Vendido bruto", ayuda: "Con impuestos incluidos", tipo: "monto" },
  { campo: "tax_total", titulo: "Impuestos", tipo: "monto", inverso: true },
  { campo: "tickets", titulo: "Tickets", tipo: "cantidad" },
  { campo: "average_ticket", titulo: "Ticket promedio", ayuda: "Bruto por ticket", tipo: "monto" },
  { campo: "units", titulo: "Unidades", tipo: "cantidad" },
  { campo: "net_margin", titulo: "Margen después de impuestos", ayuda: "Bruto − impuestos − costo", tipo: "monto" },
  { campo: "rrpp_free_cost", titulo: "Free a costo", ayuda: "Lo regalado por RRPP", tipo: "monto", inverso: true },
  { campo: "rrpp_discount", titulo: "Descuentos RRPP", tipo: "monto", inverso: true },
  {
    campo: "expected_cash",
    titulo: "Efectivo esperado en caja",
    ayuda: "Cambio + ventas en efectivo",
    tipo: "monto",
  },
  {
    campo: "pending_pickups",
    titulo: "Retiros pendientes",
    ayuda: "Tickets sin retirar en barra",
    tipo: "cantidad",
    inverso: true,
  },
]

function SeccionKpis({
  kpis,
  comparacion,
  enCurso,
  control,
}: {
  kpis: Kpis | null
  comparacion: { noche: NocheDashboard | null; datos: DatosComparada | null; leyenda: string | null }
  enCurso: boolean
  control: ReactNode
}) {
  const altura = comparacion.datos?.kpis ?? null
  const final = comparacion.datos?.kpisFinal ?? null
  const fechaComparada = comparacion.noche ? etiquetaJornada(comparacion.noche) : ""
  return (
    <Panel
      id="dashboard-kpis"
      titulo="Indicadores de la noche"
      descripcion={
        altura
          ? `Comparados con el ${fechaComparada} a la misma altura de la noche${altura.cut_minute !== null ? ` (${etiquetaMinutos(altura.cut_minute)})` : ""}.`
          : "Tocá Comparar para verlos contra otra noche a la misma altura."
      }
      control={control}
    >
      {!kpis ? (
        <Vacio texto="Sin datos de esta noche." />
      ) : (
        <div className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 lg:grid-cols-4" data-testid="kpis">
          {KPIS.map((def, i) => (
            <TarjetaKpi
              key={def.campo}
              destacado={i === 0}
              def={def}
              valor={kpis[def.campo]}
              altura={altura ? altura[def.campo] : null}
              final={final ? final[def.campo] : null}
              fecha={fechaComparada}
            />
          ))}
        </div>
      )}
      {kpis && altura && final && enCurso && (
        <div className="rounded-lg border border-dashed border-border p-3 text-sm" data-testid="proyeccion">
          <p className="font-medium">
            Cierre estimado: {formatearMonto(proyeccionCierre(kpis.gross_total, final.gross_total, altura.gross_total))}{" "}
            bruto · {formatearMonto(proyeccionCierre(kpis.net_total, final.net_total, altura.net_total))} neto
          </p>
          <p className="text-xs text-muted-foreground">
            Es una estimación: lo vendido hasta ahora más lo que el {fechaComparada} vendió desde esta misma altura
            hasta su cierre.
          </p>
        </div>
      )}
    </Panel>
  )
}

function textoValor(tipo: DefKpi["tipo"], valor: Kpis[keyof Kpis]): string {
  if (tipo === "monto") return formatearMonto(valor as Monto)
  return String(valor ?? 0)
}

function TarjetaKpi({
  def,
  valor,
  altura,
  final,
  fecha,
  destacado = false,
}: {
  destacado?: boolean
  def: DefKpi
  valor: Kpis[keyof Kpis]
  altura: Kpis[keyof Kpis] | null
  final: Kpis[keyof Kpis] | null
  fecha: string
}) {
  let diferencia: Diferencia | null = null
  if (altura !== null) {
    diferencia =
      def.tipo === "monto"
        ? diferenciaMonto(valor as Monto, altura as Monto)
        : diferenciaCantidad(Number(valor ?? 0), Number(altura ?? 0))
  }
  const bueno = diferencia ? (def.inverso ? diferencia.signo < 0 : diferencia.signo > 0) : false
  const malo = diferencia ? (def.inverso ? diferencia.signo > 0 : diferencia.signo < 0) : false
  return (
    <div
      className={
        "flex min-w-0 flex-col gap-0.5 rounded-xl p-2.5 ring-1 sm:p-3.5 " +
        (destacado
          ? "bg-[linear-gradient(135deg,color-mix(in_oklch,var(--primary)_22%,transparent),color-mix(in_oklch,var(--primary)_6%,transparent))] ring-primary/35"
          : "bg-foreground/[0.025] ring-foreground/[0.07]")
      }
    >
      <p className={"truncate text-xs " + (destacado ? "font-medium text-primary" : "text-muted-foreground")}>{def.titulo}</p>
      <p className="numero-display truncate text-lg font-semibold sm:text-2xl" data-testid={`kpi-${def.campo}`}>
        {textoValor(def.tipo, valor)}
      </p>
      {def.ayuda && <p className="truncate text-[11px] text-muted-foreground">{def.ayuda}</p>}
      {diferencia && altura !== null && (
        <div className="mt-1 flex min-w-0 flex-col gap-0.5 border-t border-border pt-1 text-[11px]">
          <span className="truncate text-muted-foreground">
            {fecha} a esta altura: {textoValor(def.tipo, altura)}
          </span>
          <span
            className={`truncate font-medium ${bueno ? "text-success" : malo ? "text-destructive" : "text-muted-foreground"}`}
            data-testid={`delta-${def.campo}`}
          >
            {def.tipo === "monto" ? formatearDiferenciaMonto(diferencia) : formatearDiferenciaCantidad(diferencia)}
            {diferencia.porcentaje ? ` (${diferencia.porcentaje})` : ""}
          </span>
          {final !== null && (
            <span className="truncate text-muted-foreground">Total final: {textoValor(def.tipo, final)}</span>
          )}
        </div>
      )}
    </div>
  )
}

// ---- Top productos ----------------------------------------------------
function TopProductos({
  filas,
  comparada,
  control,
  vacio,
}: {
  filas: ReturnType<typeof unirDesgloses>
  comparada: string | null
  control: ReactNode
  vacio: string
}) {
  const top = filas.filter((f) => f.actual).slice(0, 10)
  return (
    <Panel
      id="dashboard-product"
      titulo="Productos y combos más vendidos"
      descripcion="Los 10 que más vendieron: unidades, neto (cobrado − impuestos) y margen después de impuestos."
      control={control}
    >
      {top.length === 0 ? (
        <Vacio texto={vacio} />
      ) : (
        <div className="w-full overflow-x-auto">
          <table className="w-full min-w-[480px] text-sm">
            <caption className="sr-only">Productos y combos más vendidos</caption>
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-1.5 pr-2 font-medium">
                  Producto
                </th>
                <th scope="col" className="px-2 py-1.5 text-right font-medium">
                  Unid.
                </th>
                <th scope="col" className="px-2 py-1.5 text-right font-medium">
                  Neto
                </th>
                <th scope="col" className="px-2 py-1.5 text-right font-medium">
                  Margen
                </th>
                {comparada && (
                  <th scope="col" className="py-1.5 pl-2 text-right font-medium">
                    {comparada}: unid. a esta altura
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {top.map((f) => {
                const a = f.actual as FilaDesglose
                const dif = f.comparada ? diferenciaCantidad(a.units ?? 0, f.comparada.units ?? 0) : null
                return (
                  <tr key={f.clave} className="border-t border-border">
                    <td className="py-1.5 pr-2">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate">{f.etiqueta}</span>
                        {f.tipo === "combo" && <Badge variant="outline">Combo</Badge>}
                      </span>
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{a.units ?? 0}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{formatearMonto(a.net_total)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{formatearMonto(a.net_margin)}</td>
                    {comparada && (
                      <td className="py-1.5 pl-2 text-right tabular-nums">
                        {f.comparada ? (f.comparada.units ?? 0) : 0}
                        {dif && dif.signo !== 0 && (
                          <span className={dif.signo > 0 ? "text-success" : "text-destructive"}>
                            {" "}
                            ({formatearDiferenciaCantidad(dif)})
                          </span>
                        )}
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  )
}

// ---- Stock por barra ----------------------------------------------------
// En riesgo: sin stock, con alerta abierta, o que a este ritmo se acaba en
// menos de 2 horas.
function enRiesgo(f: StockBarraNoche): boolean {
  return f.current_quantity <= 0 || f.open_alert || (f.minutes_left !== null && f.minutes_left <= 120)
}

function StockBarras({
  filas,
  enCurso,
  onIrA,
}: {
  filas: StockBarraNoche[]
  enCurso: boolean
  onIrA?: (s: SeccionClub) => void
}) {
  const [verTodos, setVerTodos] = useState(false)
  const barras = useMemo(() => {
    const porBarra = new Map<string, { nombre: string; filas: StockBarraNoche[] }>()
    for (const f of filas) {
      const b = porBarra.get(f.location_id) ?? { nombre: f.location_name, filas: [] }
      b.filas.push(f)
      porBarra.set(f.location_id, b)
    }
    return [...porBarra.entries()]
  }, [filas])
  const hayRiesgo = filas.some(enRiesgo)
  return (
    <Panel
      id="dashboard-stock"
      titulo="Stock en cada barra"
      descripcion={
        enCurso
          ? "Lo que se está por acabar: saldo, recargas de la noche y cuánto dura al ritmo de la última hora."
          : "Inicio, recargas, vendido y cierre de la noche."
      }
      control={
        <div className="flex flex-wrap gap-2">
          <Button
            variant={verTodos ? "secondary" : "outline"}
            className="min-h-11 sm:min-h-8"
            aria-pressed={verTodos}
            onClick={() => setVerTodos((v) => !v)}
          >
            {verTodos ? "Solo en riesgo" : "Ver todos"}
          </Button>
          {onIrA && (
            <Button variant="ghost" className="min-h-11 sm:min-h-8" onClick={() => onIrA("stock_barra")}>
              Ir a Stock en barra
            </Button>
          )}
        </div>
      }
    >
      {barras.length === 0 ? (
        <Vacio texto="Sin stock cargado en las barras." />
      ) : (
        <div className="flex min-w-0 flex-col gap-4">
          {!verTodos && !hayRiesgo && (
            <p className="text-sm text-muted-foreground">Ningún producto se está por acabar en las barras.</p>
          )}
          {barras.map(([id, b]) => {
            const visibles = (verTodos ? b.filas : b.filas.filter(enRiesgo)).sort(
              (x, y) =>
                (x.minutes_left ?? Number.MAX_SAFE_INTEGER) - (y.minutes_left ?? Number.MAX_SAFE_INTEGER) ||
                x.current_quantity - y.current_quantity,
            )
            if (visibles.length === 0) return null
            return (
              <div key={id} className="flex min-w-0 flex-col gap-1">
                <h3 className="text-sm font-medium">{b.nombre}</h3>
                <div className="w-full overflow-x-auto">
                  <table className="w-full min-w-[520px] text-sm">
                    <caption className="sr-only">Stock de {b.nombre}</caption>
                    <thead className="text-left text-xs text-muted-foreground">
                      <tr>
                        <th scope="col" className="py-1 pr-2 font-medium">
                          Producto
                        </th>
                        <th scope="col" className="px-2 py-1 text-right font-medium">
                          Inicio
                        </th>
                        <th scope="col" className="px-2 py-1 text-right font-medium">
                          Recarga
                        </th>
                        <th scope="col" className="px-2 py-1 text-right font-medium">
                          Vendido
                        </th>
                        <th scope="col" className="px-2 py-1 text-right font-medium">
                          {enCurso ? "Quedan" : "Cierre"}
                        </th>
                        {enCurso && (
                          <th scope="col" className="py-1 pl-2 text-right font-medium">
                            Se acaba en
                          </th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {visibles.map((f) => (
                        <tr key={f.product_id} className="border-t border-border">
                          <td className="py-1 pr-2">
                            <span className="flex min-w-0 items-center gap-1.5">
                              <span className="truncate">{f.product_name}</span>
                              {f.open_alert && <Badge variant="destructive">Alerta</Badge>}
                            </span>
                          </td>
                          <td className="px-2 py-1 text-right tabular-nums">{f.opening_quantity}</td>
                          <td className="px-2 py-1 text-right tabular-nums">{f.refill_quantity}</td>
                          <td className="px-2 py-1 text-right tabular-nums">{f.sold_quantity}</td>
                          <td
                            className={`px-2 py-1 text-right tabular-nums ${f.current_quantity <= 0 ? "font-medium text-destructive" : ""}`}
                          >
                            {f.current_quantity <= 0 && enCurso
                              ? `Sin stock (${f.current_quantity})`
                              : f.current_quantity}
                          </td>
                          {enCurso && (
                            <td className="py-1 pl-2 text-right tabular-nums">
                              {f.minutes_left !== null
                                ? `~${etiquetaMinutos(f.minutes_left)} (${f.sold_last_hour} por hora)`
                                : "—"}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </Panel>
  )
}

// ---- Caja RRPP ----------------------------------------------------------
function RrppNoche({ totales }: { totales: TotalRrpp[] }) {
  return (
    <Panel
      id="dashboard-rrpp"
      titulo="Caja RRPP y Caja online RRPP"
      descripcion="Free (a costo) y descuentos de cada persona contra su tope de la noche."
    >
      {totales.length === 0 ? (
        <Vacio texto="Sin free ni descuentos RRPP en esta noche." />
      ) : (
        <ul className="flex flex-col gap-2 text-sm">
          {totales.map((t) => (
            <li key={t.cashier_user_id} className="flex min-w-0 flex-col gap-0.5 rounded-lg border border-border p-2.5">
              <span className="flex min-w-0 items-center justify-between gap-2">
                <span className="truncate font-medium">{t.cashier_name}</span>
                {t.limit_exceeded && <Badge variant="destructive">Pasó el tope</Badge>}
              </span>
              <span className="text-xs text-muted-foreground">
                Free a costo {formatearMonto(t.free_cost)} · descuentos {formatearMonto(t.discount_amount)} · total{" "}
                {formatearMonto(t.total_benefit)}
                {t.night_limit !== null ? ` de un tope de ${formatearMonto(t.night_limit)}` : " (sin tope)"}
                {t.limit_exceeded ? ` · exceso ${formatearMonto(t.excess_amount)}` : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

// ---- Alertas de control (seccion 8): solo cuantas hay -------------------
const ALERTAS: Record<string, { texto: string; seccion?: SeccionClub }> = {
  stock_alerts: { texto: "Stock negativo (alertas abiertas)", seccion: "stock_barra" },
  sync_errors: { texto: "Errores de sincronización del posnet sin resolver" },
  sale_tax_issues: { texto: "Impuestos mal calculados", seccion: "ventas" },
  sale_promotion_issues: { texto: "Promociones mal aplicadas", seccion: "ventas" },
  rrpp_issues: { texto: "Alertas de Caja RRPP", seccion: "ventas" },
  sales_integrity_issues: { texto: "Ventas con totales que no cierran", seccion: "ventas" },
  ticket_number_conflicts: { texto: "Números de ticket repetidos", seccion: "ventas" },
  bar_redemption_issues: { texto: "Retiros de barra para revisar", seccion: "ventas" },
  pos_upload_issues: { texto: "Datos del posnet para revisar", seccion: "ventas" },
  bar_stock_transfer_issues: { texto: "Recargas de barra para revisar", seccion: "inicio_cierre" },
  online_charge_issues: { texto: "Cobros de la Caja online para revisar", seccion: "ventas" },
}

function AlertasDeControl({ alertas, onIrA }: { alertas: ConteoAlerta[]; onIrA?: (s: SeccionClub) => void }) {
  const conProblemas = alertas.filter((a) => Number(a.issues) > 0)
  return (
    <Panel
      id="dashboard-alertas"
      titulo="Alertas de control"
      descripcion="Lo que el encargado tiene que revisar en el club."
    >
      {conProblemas.length === 0 ? (
        <Vacio texto="Sin alertas de control." />
      ) : (
        <ul className="flex flex-col gap-1.5 text-sm">
          {conProblemas.map((a) => {
            const def = ALERTAS[a.alert] ?? { texto: a.alert }
            return (
              <li key={a.alert} className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-2">
                  <Badge variant="destructive">{a.issues}</Badge>
                  <span className="min-w-0">{def.texto}</span>
                </span>
                {def.seccion && onIrA && (
                  <Button
                    variant="ghost"
                    className="min-h-11 sm:min-h-8"
                    onClick={() => def.seccion && onIrA(def.seccion)}
                  >
                    Ver
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </Panel>
  )
}
