// Lecturas y escrituras del plano y de la venta de mesas (archivo 37).
// No se guardan en el cache de lib/datos.ts: el plano se edita en la misma
// pantalla y la venta de mesas cambia durante la noche.
import type { SupabaseClient } from "@supabase/supabase-js"
import { invalidarCache } from "@/lib/datos"
import { aNumero, type Elemento, type Piso, type Plano, type Punto, type Sector, pedidoGuardar } from "@/lib/plano"

const COLUMNAS_PISO = "id, name, sort_order, width, height, outline, revision"
const COLUMNAS_SECTOR = "id, floor_id, name, color, points, sort_order"
const COLUMNAS_ELEMENTO =
  "id, floor_id, sector_id, kind, shape, x, y, width, height, rotation, label, table_number, seats, price, consumption_amount"

type Fila = Record<string, unknown>

function puntos(v: unknown): Punto[] | null {
  if (!Array.isArray(v)) return null
  return v.map((p) => [aNumero((p as unknown[])[0]), aNumero((p as unknown[])[1])] as Punto)
}

function aPiso(f: Fila): Piso {
  return {
    id: String(f.id),
    name: String(f.name),
    sort_order: aNumero(f.sort_order),
    width: aNumero(f.width, 40),
    height: aNumero(f.height, 25),
    outline: puntos(f.outline),
    revision: aNumero(f.revision),
  }
}

function aSector(f: Fila): Sector {
  return {
    id: String(f.id),
    name: String(f.name),
    color: String(f.color),
    points: puntos(f.points) ?? [],
    sort_order: aNumero(f.sort_order),
  }
}

function aElemento(f: Fila): Elemento {
  return {
    id: String(f.id),
    kind: f.kind as Elemento["kind"],
    shape: (f.shape as Elemento["shape"]) ?? "rect",
    x: aNumero(f.x),
    y: aNumero(f.y),
    width: aNumero(f.width, 1),
    height: aNumero(f.height, 1),
    rotation: aNumero(f.rotation),
    label: (f.label as string | null) ?? null,
    table_number: f.table_number == null ? null : aNumero(f.table_number),
    seats: f.seats == null ? null : aNumero(f.seats),
    price: f.price == null ? null : Number(f.price).toFixed(2),
    consumption_amount: f.consumption_amount == null ? null : Number(f.consumption_amount).toFixed(2),
    sector_id: (f.sector_id as string | null) ?? null,
  }
}

// Mensajes de la base para personas.
export function mensajeDelPlano(error: { message?: string; code?: string } | null | undefined): string {
  const m = error?.message ?? ""
  if (m.includes("Otra persona guardo")) return "Otra persona guardó este piso mientras lo editabas. Volvé a cargarlo para ver sus cambios."
  if (m.includes("mismo numero") || m.includes("venue_items_table_number_unique"))
    return "Hay dos mesas con el mismo número en el club (puede estar en otro piso)."
  if (m.includes("uq_venue_floors_club_name")) return "Ya hay un piso con ese nombre."
  if (m.includes("esta vendida en la noche en curso") || m.includes("mesas vendidas en la noche en curso"))
    return "Hay mesas vendidas en la noche en curso: cancelá la venta antes de quitarlas."
  if (m.includes("venue_floors_size_check")) return "El tamaño del piso va de 5 a 500 metros por lado."
  if (m.includes("no es valido")) return "Hay un sector o un contorno con forma inválida."
  if (m.includes("venue_items_price_check")) return "El inicio de consumición de una mesa no puede superar su precio."
  if (m.includes("venue_floor_save") && (error?.code === "PGRST202" || m.includes("Could not find")))
    return "Falta aplicar el archivo 37 en la base."
  return "No se pudo guardar el plano."
}

export function mensajeDeMesa(error: { message?: string } | null | undefined): string {
  const m = error?.message ?? ""
  if (m.includes("uq_table_bookings_one") || m.includes("ya esta reservada o vendida"))
    return "Esa mesa ya está reservada o vendida."
  if (m.includes("nombre del cliente")) return "Escribí el nombre del cliente."
  if (m.includes("table_bookings_phone_check")) return "Teléfono inválido."
  if (m.includes("cobrandose") || m.includes("cobro pendiente")) return "Esa mesa se está cobrando en este momento."
  if (m.includes("noche no esta abierta")) return "La noche no está en curso: iniciala para vender mesas."
  if (m.includes("ya esta cancelada")) return "Esa venta ya estaba cancelada."
  if (m.includes("hace falta un motivo")) return "Escribí el motivo de la cancelación."
  if (m.includes("Solo se vende una mesa vigente")) return "Esa mesa ya no está en el plano."
  return "No se pudo guardar la reserva de la mesa."
}

export async function listarPisos(client: SupabaseClient, clubId: string): Promise<Piso[]> {
  const { data, error } = await client
    .from("venue_floors")
    .select(COLUMNAS_PISO)
    .eq("club_id", clubId)
    .is("deleted_at", null)
    .order("sort_order")
    .order("created_at")
  if (error) throw new Error(error.message)
  return ((data ?? []) as Fila[]).map(aPiso)
}

export async function crearPiso(
  client: SupabaseClient,
  clubId: string,
  valor: { name: string; width: number; height: number; sort_order: number },
): Promise<Piso> {
  invalidarCache(client)
  const { data, error } = await client
    .from("venue_floors")
    .insert({ club_id: clubId, name: valor.name.trim(), width: valor.width, height: valor.height, sort_order: valor.sort_order })
    .select(COLUMNAS_PISO)
    .single()
  if (error) throw new Error(mensajeDelPlano(error))
  return aPiso(data as Fila)
}

export async function darDeBajaPiso(client: SupabaseClient, pisoId: string): Promise<void> {
  invalidarCache(client)
  const { error } = await client.from("venue_floors").update({ deleted_at: new Date().toISOString() }).eq("id", pisoId)
  if (error) throw new Error(mensajeDelPlano(error))
}

// Sectores y elementos vigentes de todos los pisos del club (los numeros de
// mesa son unicos por club: el editor necesita ver los de los otros pisos).
export async function leerContenido(
  client: SupabaseClient,
  clubId: string,
): Promise<{ sectores: (Sector & { floor_id: string })[]; elementos: (Elemento & { floor_id: string })[] }> {
  const [s, e] = await Promise.all([
    client.from("venue_sectors").select(COLUMNAS_SECTOR).eq("club_id", clubId).is("deleted_at", null).order("sort_order"),
    client.from("venue_items").select(COLUMNAS_ELEMENTO).eq("club_id", clubId).is("deleted_at", null),
  ])
  if (s.error) throw new Error(s.error.message)
  if (e.error) throw new Error(e.error.message)
  return {
    sectores: ((s.data ?? []) as Fila[]).map((f) => ({ ...aSector(f), floor_id: String(f.floor_id) })),
    elementos: ((e.data ?? []) as Fila[]).map((f) => ({ ...aElemento(f), floor_id: String(f.floor_id) })),
  }
}

// Guarda el piso entero en una transaccion; devuelve la revision nueva.
export async function guardarPlano(
  client: SupabaseClient,
  pisoId: string,
  revision: number,
  plano: Plano,
): Promise<number> {
  invalidarCache(client)
  const { data, error } = await client.rpc("venue_floor_save", {
    p_floor_id: pisoId,
    p_revision: revision,
    ...pedidoGuardar(plano),
  })
  if (error) throw new Error(mensajeDelPlano(error))
  return aNumero(data, revision + 1)
}

// ---- Venta de mesas por noche (archivo 38) ------------------------------
// La vende el Cajero Movil (Edge Function caja-online) al precio del plano.
// El panel lee v_table_bookings (estado, lo cobrado, quien, con que caja,
// cuanto del inicio se uso), reserva sin cobrar (con o sin noche: sin noche
// es para la proxima) y cancela con motivo: lo cobrado queda y se marca en
// v_table_booking_issues para devolver la plata. Cobrar lo hace el Cajero Movil.
export type EstadoReserva = "reserved" | "deposit" | "sold"
export type VentaMesa = {
  id: string
  item_id: string
  table_number: number
  table_label: string | null
  price: string
  consumption_amount: string
  customer_name: string | null
  cash_register_name: string | null
  sold_by_name: string
  ticket_number: string | null
  created_at: string
  cancelled_at: string | null
  cancel_reason: string | null
  consumption_used: string
  consumption_left: string
  status: EstadoReserva
  paid_amount: string
  customer_phone: string | null
  expired_at: string | null
}

const COLUMNAS_VENTA_MESA =
  "id, item_id, table_number, table_label, price, consumption_amount, customer_name, cash_register_name, sold_by_name, ticket_number, created_at, cancelled_at, cancel_reason, consumption_used, consumption_left, status, paid_amount, customer_phone, expired_at"

// nocheId null = las reservas para la proxima noche (todavia sin noche).
export async function listarVentasMesa(
  client: SupabaseClient,
  clubId: string,
  nocheId: string | null,
): Promise<VentaMesa[]> {
  const base = client.from("v_table_bookings").select(COLUMNAS_VENTA_MESA).eq("club_id", clubId)
  const { data, error } = await (nocheId ? base.eq("night_id", nocheId) : base.is("night_id", null)).order(
    "created_at",
    { ascending: false },
  )
  if (error) throw new Error(error.message)
  return (data ?? []) as VentaMesa[]
}

// Reserva una mesa sin cobrar. La noche (la abierta o ninguna), la foto del
// precio y quien la hizo los pone la base.
export async function reservarMesa(
  client: SupabaseClient,
  clubId: string,
  itemId: string,
  cliente: string,
  telefono: string | null,
): Promise<VentaMesa> {
  const id = crypto.randomUUID()
  const { error } = await client.from("table_bookings").insert({
    id,
    club_id: clubId,
    item_id: itemId,
    customer_name: cliente.trim(),
    customer_phone: telefono?.trim() || null,
  })
  if (error) throw new Error(mensajeDeMesa(error))
  const { data, error: e2 } = await client.from("v_table_bookings").select(COLUMNAS_VENTA_MESA).eq("id", id).single()
  if (e2) throw new Error(e2.message)
  return data as VentaMesa
}

// Cancela y vuelve a leer la venta desde la vista (con el saldo actualizado).
export async function cancelarVentaMesa(client: SupabaseClient, ventaId: string, motivo: string): Promise<VentaMesa> {
  const { error } = await client
    .from("table_bookings")
    .update({ cancelled_at: new Date().toISOString(), cancel_reason: motivo.trim() })
    .eq("id", ventaId)
  if (error) throw new Error(mensajeDeMesa(error))
  const { data, error: e2 } = await client.from("v_table_bookings").select(COLUMNAS_VENTA_MESA).eq("id", ventaId).single()
  if (e2) throw new Error(e2.message)
  return data as VentaMesa
}
