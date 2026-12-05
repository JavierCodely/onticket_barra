// Graficos del Dashboard (recharts). La noche comparada se dibuja PRIMERO
// (queda atras), apagada y con transparencia; la de esta noche va encima con
// el color de la paleta del club (--primary). Cada grafico tiene titulo y una
// tabla oculta con sus valores para lectores de pantalla.
// recharts 3 dibuja cada serie en el orden en que se monta: al activar
// Comparar el grafico se vuelve a montar entero (key) para que la comparada
// quede atras aunque llegue despues.
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react"
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Tooltip, XAxis, YAxis } from "recharts"
import { formatearMonto } from "@/lib/formato"
import { diferenciaMonto, formatearDiferenciaMonto, type PuntoGrafico } from "@/lib/dashboard"

export const COLOR_ACTUAL = "var(--primary)"
// Apagado: el gris del tema (claro y oscuro), con transparencia.
export const COLOR_COMPARADA = "var(--muted-foreground)"

// Ancho del contenedor: el grafico se adapta al ancho disponible (regla 28).
// Sin ResizeObserver (pruebas) usa un ancho fijo.
export function useAncho(inicial = 320): [RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement | null>(null)
  const [ancho, setAncho] = useState(inicial)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === "undefined") return
    const observador = new ResizeObserver((entradas) => {
      const w = Math.floor(entradas[0]?.contentRect.width ?? 0)
      if (w > 0) setAncho(w)
    })
    observador.observe(el)
    return () => observador.disconnect()
  }, [])
  return [ref, ancho]
}

// $12k / $1,2M en el eje (el detalle exacto va en el tooltip).
export function montoCorto(valor: number): string {
  const abs = Math.abs(valor)
  if (abs >= 1_000_000) return `$${(valor / 1_000_000).toLocaleString("es-AR", { maximumFractionDigits: 1 })}M`
  if (abs >= 1_000) return `$${(valor / 1_000).toLocaleString("es-AR", { maximumFractionDigits: 1 })}k`
  return `$${valor.toLocaleString("es-AR", { maximumFractionDigits: 0 })}`
}

type Leyendas = { actual: string; comparada: string | null }

function Leyenda({ leyendas }: { leyendas: Leyendas }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-hidden>
      {leyendas.comparada && (
        <span className="flex items-center gap-1.5">
          <span className="inline-block size-2.5 rounded-sm bg-muted-foreground/40" />
          {leyendas.comparada}
        </span>
      )}
      <span className="flex items-center gap-1.5">
        <span className="inline-block size-2.5 rounded-sm bg-primary" />
        {leyendas.actual}
      </span>
    </div>
  )
}

type CargaTooltip = { payload?: PuntoGrafico }

// Tooltip con los dos valores y la diferencia.
function TooltipComparado({
  active,
  payload,
  etiquetaX,
  leyendas,
}: {
  active?: boolean
  payload?: CargaTooltip[]
  etiquetaX: (minuto: number) => string
  leyendas: Leyendas
}) {
  const p = payload?.[0]?.payload
  if (!active || !p) return null
  const diferencia =
    p.actualTexto !== null && p.comparadaTexto !== null ? diferenciaMonto(p.actualTexto, p.comparadaTexto) : null
  return (
    <div className="grid min-w-40 gap-1 rounded-lg border border-border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md">
      <span className="font-medium">{etiquetaX(p.minuto)}</span>
      <span className="flex justify-between gap-3">
        <span>{leyendas.actual}</span>
        <span className="font-mono tabular-nums">{p.actualTexto !== null ? formatearMonto(p.actualTexto) : "—"}</span>
      </span>
      {leyendas.comparada && (
        <span className="flex justify-between gap-3 text-muted-foreground">
          <span>{leyendas.comparada}</span>
          <span className="font-mono tabular-nums">
            {p.comparadaTexto !== null ? formatearMonto(p.comparadaTexto) : "—"}
          </span>
        </span>
      )}
      {diferencia && (
        <span
          className={`flex justify-between gap-3 font-medium ${diferencia.signo < 0 ? "text-destructive" : "text-success"}`}
        >
          <span>Diferencia</span>
          <span className="font-mono tabular-nums">
            {formatearDiferenciaMonto(diferencia)}
            {diferencia.porcentaje ? ` (${diferencia.porcentaje})` : ""}
          </span>
        </span>
      )}
    </div>
  )
}

// Tabla oculta con los valores de la serie (accesibilidad).
function TablaOculta({
  titulo,
  puntos,
  etiquetaX,
  leyendas,
}: {
  titulo: string
  puntos: PuntoGrafico[]
  etiquetaX: (minuto: number) => string
  leyendas: Leyendas
}) {
  return (
    <table className="sr-only" data-testid="tabla-serie">
      <caption>{titulo}</caption>
      <thead>
        <tr>
          <th scope="col">Momento</th>
          {leyendas.comparada && <th scope="col">{leyendas.comparada}</th>}
          <th scope="col">{leyendas.actual}</th>
        </tr>
      </thead>
      <tbody>
        {puntos.map((p) => (
          <tr key={p.minuto} data-minuto={p.minuto}>
            <th scope="row">{etiquetaX(p.minuto)}</th>
            {leyendas.comparada && <td>{p.comparadaTexto !== null ? formatearMonto(p.comparadaTexto) : "—"}</td>}
            <td>{p.actualTexto !== null ? formatearMonto(p.actualTexto) : "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

type PropsSerie = {
  titulo: string
  puntos: PuntoGrafico[]
  etiquetaX: (minuto: number) => string
  leyendas: Leyendas
  alto?: number
}

// Ventas acumuladas (area). La comparada se ve completa; esta noche, hasta ahora.
export function GraficoAcumulado({ titulo, puntos, etiquetaX, leyendas, alto = 240 }: PropsSerie) {
  const [ref, ancho] = useAncho()
  const comparando = leyendas.comparada !== null
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Leyenda leyendas={leyendas} />
      <div ref={ref} className="w-full min-w-0 overflow-hidden" data-testid="grafico-acumulado">
        <AreaChart
          key={comparando ? "con" : "sin"}
          width={ancho}
          height={alto}
          data={puntos}
          margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
        >
          <CartesianGrid vertical={false} strokeDasharray="3 3" className="stroke-border" />
          <XAxis
            dataKey="minuto"
            type="number"
            domain={["dataMin", "dataMax"]}
            tickFormatter={etiquetaX}
            tickLine={false}
            axisLine={false}
            minTickGap={24}
          />
          <YAxis tickFormatter={montoCorto} tickLine={false} axisLine={false} width={56} />
          <Tooltip content={<TooltipComparado etiquetaX={etiquetaX} leyendas={leyendas} />} />
          {comparando && (
            <Area
              name="comparada"
              dataKey="comparada"
              type="monotone"
              stroke={COLOR_COMPARADA}
              strokeOpacity={0.55}
              fill={COLOR_COMPARADA}
              fillOpacity={0.18}
              strokeWidth={1.5}
              connectNulls
              isAnimationActive={false}
              className="serie-comparada"
            />
          )}
          <Area
            name="actual"
            dataKey="actual"
            type="monotone"
            stroke={COLOR_ACTUAL}
            fill={COLOR_ACTUAL}
            fillOpacity={0.25}
            strokeWidth={2.5}
            isAnimationActive={false}
            className="serie-actual"
          />
        </AreaChart>
      </div>
      <TablaOculta titulo={titulo} puntos={puntos} etiquetaX={etiquetaX} leyendas={leyendas} />
    </div>
  )
}

// Ritmo por franja (barras superpuestas: la comparada, mas ancha, atras).
export function GraficoRitmo({ titulo, puntos, etiquetaX, leyendas, alto = 220 }: PropsSerie) {
  const [ref, ancho] = useAncho()
  const comparando = leyendas.comparada !== null
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Leyenda leyendas={leyendas} />
      <div ref={ref} className="w-full min-w-0 overflow-hidden" data-testid="grafico-ritmo">
        <BarChart
          key={comparando ? "con" : "sin"}
          width={ancho}
          height={alto}
          data={puntos}
          margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
        >
          <CartesianGrid vertical={false} strokeDasharray="3 3" className="stroke-border" />
          <XAxis xAxisId="comparada" dataKey="minuto" hide />
          <XAxis
            xAxisId="actual"
            dataKey="minuto"
            tickFormatter={etiquetaX}
            tickLine={false}
            axisLine={false}
            minTickGap={16}
          />
          <YAxis tickFormatter={montoCorto} tickLine={false} axisLine={false} width={56} />
          <Tooltip
            cursor={{ fillOpacity: 0.3 }}
            content={<TooltipComparado etiquetaX={etiquetaX} leyendas={leyendas} />}
          />
          {comparando && (
            <Bar
              xAxisId="comparada"
              name="comparada"
              dataKey="comparada"
              fill={COLOR_COMPARADA}
              fillOpacity={0.3}
              radius={[3, 3, 0, 0]}
              isAnimationActive={false}
              className="serie-comparada"
            />
          )}
          <Bar
            xAxisId="actual"
            name="actual"
            dataKey="actual"
            fill={COLOR_ACTUAL}
            radius={[3, 3, 0, 0]}
            barSize={comparando ? 8 : undefined}
            isAnimationActive={false}
            className="serie-actual"
          />
        </BarChart>
      </div>
      <TablaOculta titulo={titulo} puntos={puntos} etiquetaX={etiquetaX} leyendas={leyendas} />
    </div>
  )
}

export type BarraDesglose = {
  clave: string
  etiqueta: string
  actual: number | null
  comparada: number | null
  actualTexto: string | null
  comparadaTexto: string | null
}

// Desglose en barras horizontales (metodo, caja, barra, cajero/a): neto de
// esta noche y, atras, el de la comparada a la misma altura.
export function GraficoDesglose({
  titulo,
  filas,
  leyendas,
  detalle,
}: {
  titulo: string
  filas: BarraDesglose[]
  leyendas: Leyendas
  detalle?: (clave: string) => ReactNode
}) {
  const [ref, ancho] = useAncho()
  const comparando = leyendas.comparada !== null
  const alto = 24 + filas.length * (comparando ? 40 : 32)
  const etiquetaX = (i: number) => filas[i]?.etiqueta ?? ""
  const puntos: PuntoGrafico[] = filas.map((f, i) => ({
    minuto: i,
    actual: f.actual,
    comparada: f.comparada,
    actualTexto: f.actualTexto,
    comparadaTexto: f.comparadaTexto,
  }))
  const datos = filas.map((f, i) => ({ ...puntos[i], etiqueta: f.etiqueta }))
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Leyenda leyendas={leyendas} />
      <div ref={ref} className="w-full min-w-0 overflow-hidden" data-testid="grafico-desglose">
        <BarChart
          key={comparando ? "con" : "sin"}
          layout="vertical"
          width={ancho}
          height={alto}
          data={datos}
          margin={{ top: 4, right: 8, bottom: 4, left: 0 }}
        >
          <XAxis type="number" hide />
          <YAxis yAxisId="comparada" type="category" dataKey="etiqueta" hide />
          <YAxis
            yAxisId="actual"
            type="category"
            dataKey="etiqueta"
            tickLine={false}
            axisLine={false}
            width={Math.min(120, Math.max(64, Math.floor(ancho * 0.32)))}
          />
          <Tooltip
            cursor={{ fillOpacity: 0.3 }}
            content={<TooltipComparado etiquetaX={etiquetaX} leyendas={leyendas} />}
          />
          {comparando && (
            <Bar
              yAxisId="comparada"
              dataKey="comparada"
              fill={COLOR_COMPARADA}
              fillOpacity={0.3}
              radius={[0, 3, 3, 0]}
              isAnimationActive={false}
              className="serie-comparada"
            />
          )}
          <Bar
            yAxisId="actual"
            dataKey="actual"
            fill={COLOR_ACTUAL}
            radius={[0, 3, 3, 0]}
            barSize={comparando ? 10 : 16}
            isAnimationActive={false}
            className="serie-actual"
          />
        </BarChart>
      </div>
      <table className="sr-only" data-testid="tabla-desglose">
        <caption>{titulo}</caption>
        <thead>
          <tr>
            <th scope="col">Nombre</th>
            {leyendas.comparada && <th scope="col">{leyendas.comparada}</th>}
            <th scope="col">{leyendas.actual}</th>
          </tr>
        </thead>
        <tbody>
          {filas.map((f) => (
            <tr key={f.clave}>
              <th scope="row">{f.etiqueta}</th>
              {leyendas.comparada && <td>{f.comparadaTexto !== null ? formatearMonto(f.comparadaTexto) : "—"}</td>}
              <td>{f.actualTexto !== null ? formatearMonto(f.actualTexto) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {detalle && (
        <ul className="grid gap-1 text-xs text-muted-foreground">
          {filas.map((f) => (
            <li key={f.clave} className="flex min-w-0 flex-wrap justify-between gap-x-3">
              <span className="min-w-0 truncate font-medium text-foreground">{f.etiqueta}</span>
              <span className="min-w-0">{detalle(f.clave)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
