// Consultas de la Edge Function pedidos (archivo 38), como service_role.
import type { Base } from "../_shared/db.ts"

export type Atiende = {
  authUserId: string
  userId: string
  clubId: string
  nombre: string
  club: string
  barraId: string
  barra: string
}

export type LineaPedido = {
  nombre: string
  cantidad: number
  // Combo: lo que lleva (cantidad total = por combo x combos). Promocion: su nombre.
  tipo: "normal" | "combo" | "promocion"
  promocion: string | null
  componentes: { nombre: string; cantidad: number }[]
}

export type PedidoMesa = {
  venta: string
  ticket: string
  mesa: number
  nombreMesa: string | null
  estado: "pending" | "delivered"
  total: string
  efectivo: string
  mercadopago: string
  inicio: string
  cajero: string
  creado: string
  entregado: string | null
  entregadoPor: string | null
  lineas: LineaPedido[]
}

const texto = (v: unknown) => (v === null || v === undefined ? null : String(v))
const iso = (v: unknown) => (v === null || v === undefined ? null : new Date(v as string).toISOString())

export async function atiendeDe(base: Base, authUserId: string): Promise<Atiende | null> {
  const f = await base.transaccion((tx) => tx.consulta("SELECT * FROM private.orders_staff($1)", [authUserId]))
  const r = f[0]
  if (!r) return null
  return {
    authUserId,
    userId: String(r.user_id),
    clubId: String(r.club_id),
    nombre: String(r.full_name),
    club: String(r.club_name),
    barraId: String(r.location_id),
    barra: String(r.location_name),
  }
}

export async function noche(base: Base, a: Atiende): Promise<string | null> {
  const f = await base.transaccion((tx) =>
    tx.consulta(
      "SELECT id FROM public.club_nights WHERE club_id = $1 AND ended_at IS NULL",
      [a.clubId],
    )
  )
  return texto(f[0]?.id)
}

// Pedidos de las mesas para su barra en la noche abierta: pendientes primero.
export async function pedidos(base: Base, a: Atiende): Promise<PedidoMesa[]> {
  const f = await base.transaccion((tx) =>
    tx.consulta(
      `SELECT o.sale_id, o.ticket_number, o.table_number, o.table_label, o.status, o.total::text AS total,
              o.cash_amount::text AS cash_amount, o.mp_amount::text AS mp_amount,
              o.credit_amount::text AS credit_amount, o.cashier_name, o.created_at, o.delivered_at,
              o.delivered_by_name, li.lineas
         FROM public.v_mobile_orders o
         JOIN public.club_nights n ON n.id = o.night_id AND n.club_id = o.club_id AND n.ended_at IS NULL
         -- Lo vendido (foto de la venta): promocion y, en un combo, sus productos.
         LEFT JOIN LATERAL (
               SELECT jsonb_agg(jsonb_build_object(
                          'nombre', si.product_name,
                          'cantidad', si.quantity,
                          'promocion', si.promotion_name,
                          'componentes', COALESCE((
                              SELECT jsonb_agg(jsonb_build_object('nombre', sc.product_name,
                                                                  'cantidad', sc.quantity * si.quantity)
                                               ORDER BY sc.product_name)
                                FROM public.sale_item_components sc
                               WHERE sc.sale_item_id = si.id AND sc.club_id = si.club_id), '[]'::jsonb))
                          ORDER BY si.received_at, si.product_name) AS lineas
                 FROM public.sale_items si
                WHERE si.sale_id = o.sale_id AND si.club_id = o.club_id
             ) li ON true
        WHERE o.club_id = $1 AND o.location_id = $2
        ORDER BY (o.status = 'pending') DESC, o.created_at
        LIMIT 200`,
      [a.clubId, a.barraId],
    )
  )
  return f.map((r) => {
    const items = (Array.isArray(r.lineas) ? r.lineas : []) as Record<string, unknown>[]
    return {
      venta: String(r.sale_id),
      ticket: String(r.ticket_number),
      mesa: Number(r.table_number),
      nombreMesa: texto(r.table_label),
      estado: r.status === "delivered" ? "delivered" : "pending",
      total: String(r.total),
      efectivo: String(r.cash_amount),
      mercadopago: String(r.mp_amount),
      inicio: String(r.credit_amount),
      cajero: String(r.cashier_name),
      creado: iso(r.created_at)!,
      entregado: iso(r.delivered_at),
      entregadoPor: texto(r.delivered_by_name),
      lineas: items.map(lineaDe),
    }
  })
}

export function lineaDe(l: Record<string, unknown>): LineaPedido {
  const componentes = (Array.isArray(l.componentes) ? l.componentes : []) as Record<string, unknown>[]
  const promocion = texto(l.promocion)
  return {
    nombre: String(l.nombre ?? ""),
    cantidad: Number(l.cantidad),
    tipo: componentes.length > 0 ? "combo" : promocion ? "promocion" : "normal",
    promocion,
    componentes: componentes.map((c) => ({ nombre: String(c.nombre ?? ""), cantidad: Number(c.cantidad) })),
  }
}

// 'delivered' o 'already' (ya estaba entregado; entregar dos veces no hace nada).
export async function entregar(base: Base, a: Atiende, venta: string): Promise<"delivered" | "already"> {
  const f = await base.transaccion((tx) =>
    tx.consulta("SELECT private.order_deliver($1, $2) AS r", [venta, a.authUserId])
  )
  return f[0]?.r === "already" ? "already" : "delivered"
}
