// Dashboard de la noche (archivo 35). Todos los numeros salen de la base:
// cada serie es UNA consulta agregada (RPC dashboard_*). El navegador solo
// arma lo que ya viene sumado (une dos series por minuto, calcula la
// diferencia entre dos totales en centavos) y nunca suma ventas.
// Son datos vivos: nada de esto va al cache de lib/datos.ts.
import type { SupabaseClient } from "@supabase/supabase-js"
import { aTexto, formatearMonto, type Monto } from "./formato"

export type Alineacion = "start" | "clock"
export type Dimension = "method" | "register" | "bar" | "cashier" | "product"

export type NocheDashboard = {
  night_id: string
  started_at: string
  ended_at: string | null
  business_day: string // "AAAA-MM-DD", jornada del club (regla 27)
  business_weekday: number // 1 = lunes ... 7 = domingo
  duration_minutes: number
  tickets: number
  gross_total: Monto
  tax_total: Monto
  net_total: Monto
}

export type Kpis = {
  night_id: string
  is_open: boolean
  elapsed_minutes: number
  cut_minute: number | null
  tickets: number
  units: number
  gross_total: Monto
  tax_total: Monto
  net_total: Monto
  average_ticket: Monto
  cost_total: Monto
  net_margin: Monto
  promotion_discount: Monto
  rrpp_discount: Monto
  rrpp_free_cost: Monto
  cash_sales: Monto
  float_total: Monto
  expected_cash: Monto
  pending_pickups: number
  outside_night_count: number
  outside_night_total: Monto
}

export type PuntoSerie = {
  bucket_minute: number
  bucket_start: string
  tickets: number
  units: number
  gross_total: Monto
  net_total: Monto
  cumulative_tickets: number
  cumulative_gross: Monto
  cumulative_net: Monto
}

export type FilaDesglose = {
  item_key: string
  item_label: string
  item_kind: string | null
  tickets: number
  units: number | null
  gross_total: Monto
  tax_total: Monto
  net_total: Monto
  cost_total: Monto | null
  net_margin: Monto | null
}

export type StockBarraNoche = {
  location_id: string
  location_name: string
  product_id: string
  product_name: string
  opening_quantity: number
  refill_quantity: number
  sold_quantity: number
  current_quantity: number
  sold_last_hour: number | null
  minutes_left: number | null
  open_alert: boolean
}

export type ConteoAlerta = { alert: string; issues: number }

type Respuesta<T> = { data: T | null; error: { message: string } | null }

function sinError<T>(r: Respuesta<T>): T {
  if (r.error) throw new Error(r.error.message)
  return (r.data ?? []) as T
}

// ---------------------------------------------------------------------
// Lecturas (todas filtradas por el club elegido: regla 26)
// ---------------------------------------------------------------------
const COLUMNAS_NOCHE =
  "night_id, started_at, ended_at, business_day, business_weekday, duration_minutes, tickets, gross_total, tax_total, net_total"

export async function listarNochesDashboard(client: SupabaseClient, clubId: string): Promise<NocheDashboard[]> {
  return sinError<NocheDashboard[]>(
    await client
      .from("v_dashboard_nights")
      .select(COLUMNAS_NOCHE)
      .eq("club_id", clubId)
      .order("started_at", { ascending: false })
      .limit(120),
  )
}

// Las dos noches que mas vendieron (la mejor puede ser la que se mira).
export async function mejoresNoches(client: SupabaseClient, clubId: string): Promise<NocheDashboard[]> {
  return sinError<NocheDashboard[]>(
    await client
      .from("v_dashboard_nights")
      .select(COLUMNAS_NOCHE)
      .eq("club_id", clubId)
      .order("gross_total", { ascending: false })
      .limit(2),
  )
}

export async function kpisNoche(
  client: SupabaseClient,
  clubId: string,
  nocheId: string,
  alturaDe: string | null,
  alineacion: Alineacion,
): Promise<Kpis | null> {
  const filas = sinError<Kpis[]>(
    await client.rpc("dashboard_night_kpis", {
      p_club_id: clubId,
      p_night_id: nocheId,
      p_cut_like_night_id: alturaDe,
      p_align: alineacion,
    }),
  )
  return filas[0] ?? null
}

export async function serieNoche(
  client: SupabaseClient,
  clubId: string,
  nocheId: string,
  minutos: number,
  alineacion: Alineacion,
): Promise<PuntoSerie[]> {
  return sinError<PuntoSerie[]>(
    await client.rpc("dashboard_night_series", {
      p_club_id: clubId,
      p_night_id: nocheId,
      p_bucket_minutes: minutos,
      p_align: alineacion,
    }),
  )
}

export async function desgloseNoche(
  client: SupabaseClient,
  clubId: string,
  nocheId: string,
  dimension: Dimension,
  alturaDe: string | null,
  alineacion: Alineacion,
): Promise<FilaDesglose[]> {
  return sinError<FilaDesglose[]>(
    await client.rpc("dashboard_night_breakdown", {
      p_club_id: clubId,
      p_night_id: nocheId,
      p_dimension: dimension,
      p_cut_like_night_id: alturaDe,
      p_align: alineacion,
    }),
  )
}

export async function stockBarrasNoche(
  client: SupabaseClient,
  clubId: string,
  nocheId: string,
): Promise<StockBarraNoche[]> {
  return sinError<StockBarraNoche[]>(
    await client.rpc("dashboard_bar_stock", { p_club_id: clubId, p_night_id: nocheId }),
  )
}

export async function alertasControl(client: SupabaseClient, clubId: string): Promise<ConteoAlerta[]> {
  return sinError<ConteoAlerta[]>(await client.rpc("dashboard_alert_counts", { p_club_id: clubId }))
}

// ---------------------------------------------------------------------
// Diferencias exactas (centavos en BigInt, nunca float)
// ---------------------------------------------------------------------
export function aCentavos(monto: Monto | null | undefined): bigint {
  const texto = aTexto(monto)
  const negativo = texto.startsWith("-")
  const [entero, decimales = ""] = texto.replace("-", "").split(".")
  const valor = BigInt(entero || "0") * 100n + BigInt((decimales + "00").slice(0, 2))
  return negativo ? -valor : valor
}

export function desdeCentavos(centavos: bigint): string {
  const negativo = centavos < 0n
  const abs = negativo ? -centavos : centavos
  return `${negativo ? "-" : ""}${abs / 100n}.${(abs % 100n).toString().padStart(2, "0")}`
}

export type Diferencia = {
  valor: string // "1500.00" (monto) o "3" (cantidad)
  porcentaje: string | null // "12,5 %"; null si la comparada es 0
  signo: -1 | 0 | 1
}

// Porcentaje con un decimal, redondeado lejos de cero.
function porcentaje(diferencia: bigint, base: bigint): string | null {
  if (base === 0n) return null
  const absBase = base < 0n ? -base : base
  const num = diferencia * 1000n
  const absNum = num < 0n ? -num : num
  const decimas = (absNum * 2n + absBase) / (2n * absBase)
  const negativo = num < 0n && decimas !== 0n
  return `${negativo ? "-" : "+"}${decimas / 10n},${decimas % 10n} %`
}

function signo(d: bigint): -1 | 0 | 1 {
  return d > 0n ? 1 : d < 0n ? -1 : 0
}

export function diferenciaMonto(actual: Monto, comparada: Monto): Diferencia {
  const a = aCentavos(actual)
  const b = aCentavos(comparada)
  const d = a - b
  return { valor: desdeCentavos(d), porcentaje: porcentaje(d, b), signo: signo(d) }
}

export function diferenciaCantidad(actual: number, comparada: number): Diferencia {
  const d = BigInt(Math.trunc(actual)) - BigInt(Math.trunc(comparada))
  return { valor: d.toString(), porcentaje: porcentaje(d, BigInt(Math.trunc(comparada))), signo: signo(d) }
}

// "+$1.500,00" / "-$200,00" / "$0,00"
export function formatearDiferenciaMonto(d: Diferencia): string {
  return `${d.signo > 0 ? "+" : ""}${formatearMonto(d.valor)}`
}

export function formatearDiferenciaCantidad(d: Diferencia): string {
  return `${d.signo > 0 ? "+" : ""}${d.valor}`
}

// Cierre estimado: lo vendido hasta ahora + lo que la noche comparada vendio
// desde esta misma altura hasta su cierre. Es una estimacion.
export function proyeccionCierre(actual: Monto, comparadaFinal: Monto, comparadaAltura: Monto): string {
  return desdeCentavos(aCentavos(actual) + aCentavos(comparadaFinal) - aCentavos(comparadaAltura))
}

// ---------------------------------------------------------------------
// Noche para comparar
// ---------------------------------------------------------------------
export type Criterio = "semana" | "mejor" | `noche:${string}`

function restarDias(fecha: string, dias: number): string {
  const [a, m, d] = fecha.split("-").map(Number)
  return new Date(Date.UTC(a, m - 1, d - dias)).toISOString().slice(0, 10)
}

// Por defecto la misma noche de la semana anterior (jornada - 7 dias); si no
// hubo, la ultima anterior del mismo dia de la semana; si no, la anterior.
export function nocheSemanaAnterior(noches: NocheDashboard[], actual: NocheDashboard): NocheDashboard | null {
  const anteriores = noches
    .filter((n) => n.night_id !== actual.night_id && n.started_at < actual.started_at)
    .sort((x, y) => y.started_at.localeCompare(x.started_at))
  const objetivo = restarDias(actual.business_day, 7)
  return (
    anteriores.find((n) => n.business_day === objetivo) ??
    anteriores.find((n) => n.business_weekday === actual.business_weekday) ??
    anteriores[0] ??
    null
  )
}

export function resolverCriterio(
  criterio: Criterio,
  noches: NocheDashboard[],
  mejores: NocheDashboard[],
  actual: NocheDashboard | null,
): NocheDashboard | null {
  if (!actual) return null
  if (criterio === "semana") return nocheSemanaAnterior(noches, actual)
  if (criterio === "mejor") return mejores.find((n) => n.night_id !== actual.night_id) ?? null
  const id = criterio.slice("noche:".length)
  if (id === actual.night_id) return null
  return noches.find((n) => n.night_id === id) ?? null
}

// ---------------------------------------------------------------------
// Series alineadas por minuto (desde el inicio, o desde el inicio de la
// jornada local si se alinea por reloj). La comparada va completa; la de
// esta noche llega hasta ahora.
// ---------------------------------------------------------------------
export type CampoSerie = "cumulative_gross" | "cumulative_net" | "gross_total" | "net_total"

export type PuntoGrafico = {
  minuto: number
  actual: number | null
  comparada: number | null
  actualTexto: string | null
  comparadaTexto: string | null
}

// Para dibujar se pasa el texto a numero (solo para la escala del grafico);
// el tooltip y la tabla usan el texto exacto.
function aNumero(m: Monto): number {
  return Number(aTexto(m))
}

export function unirSeries(actual: PuntoSerie[], comparada: PuntoSerie[] | null, campo: CampoSerie): PuntoGrafico[] {
  const puntos = new Map<number, PuntoGrafico>()
  const punto = (minuto: number) => {
    let p = puntos.get(minuto)
    if (!p) {
      p = { minuto, actual: null, comparada: null, actualTexto: null, comparadaTexto: null }
      puntos.set(minuto, p)
    }
    return p
  }
  for (const s of comparada ?? []) {
    const p = punto(s.bucket_minute)
    p.comparada = aNumero(s[campo])
    p.comparadaTexto = aTexto(s[campo])
  }
  for (const s of actual) {
    const p = punto(s.bucket_minute)
    p.actual = aNumero(s[campo])
    p.actualTexto = aTexto(s[campo])
  }
  return [...puntos.values()].sort((a, b) => a.minuto - b.minuto)
}

// Desglose de esta noche junto al de la comparada (a la misma altura).
export type FilaComparada = {
  clave: string
  etiqueta: string
  tipo: string | null
  actual: FilaDesglose | null
  comparada: FilaDesglose | null
}

export function unirDesgloses(actual: FilaDesglose[], comparada: FilaDesglose[] | null): FilaComparada[] {
  const filas = new Map<string, FilaComparada>()
  for (const f of actual) {
    filas.set(f.item_key, { clave: f.item_key, etiqueta: f.item_label, tipo: f.item_kind, actual: f, comparada: null })
  }
  for (const f of comparada ?? []) {
    const fila = filas.get(f.item_key)
    if (fila) fila.comparada = f
    else
      filas.set(f.item_key, {
        clave: f.item_key,
        etiqueta: f.item_label,
        tipo: f.item_kind,
        actual: null,
        comparada: f,
      })
  }
  // La base ya ordena por lo vendido: primero las de esta noche, en su orden.
  return [...filas.values()]
}

// ---------------------------------------------------------------------
// Etiquetas
// ---------------------------------------------------------------------
// Minutos desde el inicio: "0 min", "45 min", "+1 h 30 min".
export function etiquetaMinutos(minutos: number): string {
  if (minutos < 60) return `${minutos} min`
  const h = Math.floor(minutos / 60)
  const m = minutos % 60
  return m === 0 ? `${h} h` : `${h} h ${m} min`
}

// Hora local del club ("23:45").
export function horaDelClub(iso: string, zona: string): string {
  const formato = (z: string) =>
    new Intl.DateTimeFormat("es-AR", { timeZone: z, hour: "2-digit", minute: "2-digit", hour12: false }).format(
      new Date(iso),
    )
  try {
    return formato(zona)
  } catch {
    return formato("UTC")
  }
}

export function horaConSegundosDelClub(fecha: Date, zona: string): string {
  const formato = (z: string) =>
    new Intl.DateTimeFormat("es-AR", {
      timeZone: z,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(fecha)
  try {
    return formato(zona)
  } catch {
    return formato("UTC")
  }
}

// Con alineacion por reloj, el minuto se cuenta desde el inicio de la
// jornada (business_day_start_hour, hora local): 660 = 23:00 si arranca a las 12.
export function horaDeMinutoJornada(minuto: number, horaInicio: number): string {
  const total = (((horaInicio * 60 + minuto) % 1440) + 1440) % 1440
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`
}

const DIAS = ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"]

// "vie 13/11" (jornada de la noche).
export function etiquetaJornada(noche: Pick<NocheDashboard, "business_day" | "business_weekday">): string {
  const [, m, d] = noche.business_day.split("-")
  return `${DIAS[(noche.business_weekday - 1 + 7) % 7]} ${d}/${m}`
}
