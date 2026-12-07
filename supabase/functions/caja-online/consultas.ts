// SQL de la Caja online (archivo 29). Lo usan caja-online y mp-webhook.
// Se prueba contra Postgres real en supabase/functions/integracion_test.ts.
//
// Precio, promocion, impuestos y costo los calcula la base
// (private.online_quote / online_charge_create): el aparato solo manda
// productos, cantidades y el efectivo. La venta la crea la base cuando
// Mercado Pago confirma el monto exacto (private.online_charge_settle).
import type { Base, Fila } from "../_shared/db.ts"
import type { OrdenMP } from "../_shared/mercadopago.ts"

export type Cajero = {
  authUserId: string
  userId: string
  clubId: string
  nombre: string
  club: string
  cajaId: string
  caja: string
  barraId: string
  barra: string
  posMp: string | null
  // Caja online RRPP (archivo 33): free y descuento; paga impuestos como la comun (archivo 34)
  esRrpp: boolean
}

export type ItemPedido = { product_id: string; quantity: number }

// Beneficio RRPP sobre todo el carrito. valor: el % o lo que se cobra (precio fijo).
export type BeneficioRrpp = { tipo: "free" | "percentage" | "total"; valor: string | null; motivo: string }

export type Cobro = {
  id: string
  estado: "pending" | "approved" | "canceled" | "expired" | "amount_mismatch"
  total: string
  efectivo: string
  mercadopago: string
  orden: string | null
  qr: string | null
  vence: string
  pagoTardio: boolean
  posMp: string | null
  creado: string
  ticket: string | null
  rrpp: BeneficioRrpp["tipo"] | null
  lineas: { nombre: string; cantidad: number; total: string }[]
}

export type Credenciales = { cuentaId: string; collectorId: string; liveMode: boolean; token: string; secreto: string }

const texto = (v: unknown) => (v === null || v === undefined ? null : String(v))
const iso = (v: unknown) => new Date(v as string).toISOString()

export async function cajeroDe(base: Base, authUserId: string): Promise<Cajero | null> {
  const f = await base.transaccion((tx) => tx.consulta("SELECT * FROM private.online_cashier($1)", [authUserId]))
  if (f.length !== 1) return null
  const r = f[0]
  return {
    authUserId,
    userId: String(r.user_id),
    clubId: String(r.club_id),
    nombre: String(r.full_name),
    club: String(r.club_name),
    cajaId: String(r.cash_register_id),
    caja: String(r.cash_register_name),
    barraId: String(r.location_id),
    barra: String(r.location_name),
    posMp: texto(r.mp_external_pos_id),
    esRrpp: r.is_rrpp === true,
  }
}

export async function credenciales(base: Base, clubId: string): Promise<Credenciales | null> {
  const f = await base.transaccion((tx) => tx.consulta("SELECT * FROM private.mp_credentials_for($1)", [clubId]))
  if (f.length !== 1 || !f[0].access_token || !f[0].webhook_secret) return null
  return {
    cuentaId: String(f[0].account_id),
    collectorId: String(f[0].collector_id),
    liveMode: Boolean(f[0].live_mode),
    token: String(f[0].access_token),
    secreto: String(f[0].webhook_secret),
  }
}

const COLUMNAS = `c.id, c.status, c.total::text AS total, c.cash_amount::text AS cash_amount,
  c.mp_amount::text AS mp_amount, c.mp_order_id, c.mp_qr_data, c.expires_at, c.late_payment,
  c.mp_external_pos_id, c.created_at, c.items, c.rrpp_kind, s.ticket_number`

function aCobro(r: Fila): Cobro {
  const items = Array.isArray(r.items) ? (r.items as Fila[]) : []
  return {
    id: String(r.id),
    estado: String(r.status) as Cobro["estado"],
    total: String(r.total),
    efectivo: String(r.cash_amount),
    mercadopago: String(r.mp_amount),
    orden: texto(r.mp_order_id),
    qr: texto(r.mp_qr_data),
    vence: iso(r.expires_at),
    pagoTardio: Boolean(r.late_payment),
    posMp: texto(r.mp_external_pos_id),
    creado: iso(r.created_at),
    ticket: texto(r.ticket_number),
    rrpp: texto(r.rrpp_kind) as Cobro["rrpp"],
    lineas: items.map((l) => ({
      nombre: String(l.product_name ?? ""),
      cantidad: Number(l.quantity),
      total: String(l.line_total ?? ""),
    })),
  }
}

// Un cobro del club; con userId, solo si es de esa persona.
const SQL_LEER_COBRO = `SELECT ${COLUMNAS}
   FROM public.online_charges c
   LEFT JOIN public.sales s ON s.id = c.sale_id AND s.club_id = c.club_id
  WHERE c.id = $1 AND c.club_id = $2 AND ($3::uuid IS NULL OR c.cashier_user_id = $3::uuid)`

export async function leerCobro(base: Base, clubId: string, id: string, userId?: string): Promise<Cobro | null> {
  const f = await base.transaccion((tx) => tx.consulta(SQL_LEER_COBRO, [id, clubId, userId ?? null]))
  return f.length ? aCobro(f[0]) : null
}

// Cambia el cobro y lo vuelve a leer en la misma transaccion, con las dos
// consultas enviadas juntas (sin esperar la primera): un solo viaje a la base
// en lugar de dos transacciones. La lectura va despues en la misma conexion,
// asi que ve lo que hizo la primera (tambien el numero de la venta). Si la
// primera falla, su error es el que sale (llega antes).
async function cambiarYLeer(base: Base, c: Cajero, id: string, texto: string, parametros: unknown[]): Promise<Cobro> {
  const [, f] = await base.transaccion((tx) =>
    Promise.all([tx.consulta(texto, parametros), tx.consulta(SQL_LEER_COBRO, [id, c.clubId, c.userId])])
  )
  return aCobro(f[0])
}

// Productos que vende la caja, con el precio de su barra. Sin costo.
export async function contexto(base: Base, c: Cajero) {
  return await base.transaccion(async (tx) => {
    const [noche, cuenta, productos, categorias, pendiente, promociones] = await Promise.all([
      tx.consulta("SELECT id FROM public.club_nights WHERE club_id = $1 AND ended_at IS NULL", [c.clubId]),
      tx.consulta("SELECT nickname, live_mode FROM public.mp_accounts WHERE club_id = $1 AND active", [c.clubId]),
      tx.consulta(
        `SELECT p.id, p.name, p.kind, COALESCE(plp.price, p.price)::text AS price, p.category_id, p.image_url,
                COALESCE(st.available, 0) AS stock
           FROM public.products p
           LEFT JOIN public.product_location_prices plp
                  ON plp.product_id = p.id AND plp.club_id = p.club_id AND plp.location_id = $2
           -- Disponible en la barra (archivo 30): saldo menos lo reservado por cobros pendientes
           LEFT JOIN private.online_bar_stock($1, $2) st ON st.product_id = p.id
          WHERE p.club_id = $1 AND p.active AND p.deleted_at IS NULL
          ORDER BY p.name`,
        [c.clubId, c.barraId],
      ),
      tx.consulta(
        `SELECT id, name FROM public.product_categories
          WHERE club_id = $1 AND active AND deleted_at IS NULL ORDER BY sort_order, name`,
        [c.clubId],
      ),
      tx.consulta(
        `SELECT c.id FROM public.online_charges c
          WHERE c.cash_register_id = $1 AND c.club_id = $2 AND c.status = 'pending'`,
        [c.cajaId, c.clubId],
      ),
      // Promociones vigentes ahora en la barra de esta caja: la misma regla
      // que aplica online_quote al cobrar (archivo 18, regla 35).
      tx.consulta(
        `SELECT pm.id, pm.product_id, pm.name, pm.kind, pm.percentage::text AS percentage,
                pm.fixed_amount::text AS fixed_amount, pm.buy_quantity, pm.pay_quantity
           FROM public.promotions pm
           JOIN public.clubs cl ON cl.id = pm.club_id
           JOIN public.products p ON p.id = pm.product_id AND p.club_id = pm.club_id AND p.active AND p.deleted_at IS NULL
          WHERE pm.club_id = $1 AND pm.active
            AND private.promotion_in_schedule(pm.starts_on, pm.ends_on, pm.weekdays, pm.start_time, pm.end_time,
                                              now() AT TIME ZONE cl.timezone, cl.business_day_start_hour)
            AND (NOT EXISTS (SELECT 1 FROM public.promotion_locations pl WHERE pl.promotion_id = pm.id)
                 OR EXISTS (SELECT 1 FROM public.promotion_locations pl
                             WHERE pl.promotion_id = pm.id AND pl.location_id = $2))
          ORDER BY pm.name, pm.id`,
        [c.clubId, c.barraId],
      ),
    ])
    return {
      persona: c.nombre,
      club: c.club,
      rrpp: c.esRrpp,
      caja: c.caja,
      barra: c.barra,
      noche_abierta: noche.length > 0,
      mercadopago: {
        conectado: cuenta.length > 0,
        caja_configurada: c.posMp !== null,
        prueba: cuenta.length > 0 && !cuenta[0].live_mode,
      },
      productos: productos.map((p) => ({
        id: String(p.id),
        nombre: String(p.name),
        combo: p.kind === "combo",
        precio: String(p.price),
        categoria: texto(p.category_id),
        foto: texto(p.image_url),
        stock: Number(p.stock),
      })),
      categorias: categorias.map((k) => ({ id: String(k.id), nombre: String(k.name) })),
      pendiente: pendiente.length ? String(pendiente[0].id) : null,
      promociones: promociones.map((pm) => ({
        id: String(pm.id),
        producto: String(pm.product_id),
        nombre: String(pm.name),
        tipo: String(pm.kind),
        porcentaje: texto(pm.percentage),
        monto: texto(pm.fixed_amount),
        lleva: pm.buy_quantity === null ? null : Number(pm.buy_quantity),
        paga: pm.pay_quantity === null ? null : Number(pm.pay_quantity),
      })),
    }
  })
}

// Con beneficio RRPP (archivo 33) cotiza private.online_rrpp_quote: lista
// de la barra sin promociones y el free, % o precio fijo en cada linea.
export async function cotizar(base: Base, c: Cajero, items: ItemPedido[], rrpp: BeneficioRrpp | null = null) {
  const f = await base.transaccion((tx) =>
    rrpp
      ? tx.consulta("SELECT private.online_rrpp_quote($1, $2, $3::text::jsonb, $4, $5::numeric) AS q", [
        c.clubId,
        c.cajaId,
        JSON.stringify(items),
        rrpp.tipo,
        rrpp.valor,
      ])
      : tx.consulta("SELECT private.online_quote($1, $2, $3::text::jsonb) AS q", [c.clubId, c.cajaId, JSON.stringify(items)])
  )
  const q = f[0].q as { lines: Fila[]; total: unknown; list_total?: unknown }
  return {
    total: String(q.total),
    lista: q.list_total === undefined ? null : String(q.list_total),
    lineas: q.lines.map((l) => ({
      rrpp: texto(l.rrpp_kind),
      producto: String(l.product_id),
      nombre: String(l.product_name),
      cantidad: Number(l.quantity),
      precio: String(l.unit_price),
      descuento: String(l.discount_amount),
      promocion: texto(l.promotion_name),
      total: String(l.line_total),
    })),
  }
}

// Crea el cobro (o devuelve el mismo si se reintenta con el mismo id).
export async function crearCobro(
  base: Base,
  c: Cajero,
  id: string,
  items: ItemPedido[],
  efectivo: string,
  rrpp: BeneficioRrpp | null = null,
) {
  return await cambiarYLeer(
    base,
    c,
    id,
    "SELECT x.id FROM private.online_charge_create($1, $2, $3::text::jsonb, $4::numeric, $5, $6::numeric, $7) x",
    [id, c.authUserId, JSON.stringify(items), efectivo, rrpp?.tipo ?? null, rrpp?.valor ?? null, rrpp?.motivo ?? null],
  )
}

export async function adjuntarOrden(base: Base, c: Cajero, id: string, orden: string, qr: string | null) {
  return await cambiarYLeer(base, c, id, "SELECT x.id FROM private.online_charge_attach_order($1, $2, $3, $4) x", [
    id,
    c.clubId,
    orden,
    qr,
  ])
}

export async function cancelarCobro(base: Base, c: Cajero, id: string) {
  return await cambiarYLeer(base, c, id, "SELECT x.id FROM private.online_charge_cancel($1, $2) x", [id, c.authUserId])
}

// Estados de Mercado Pago que cambian algo. created / at_terminal /
// action_required: todavia no hay nada que aplicar.
const ESTADOS_FINALES = new Set(["processed", "canceled", "expired", "refunded"])

// Aplica la orden LEIDA DE LA API de Mercado Pago (nunca el cuerpo de un
// aviso). El cobro es el de external_reference, del club. null si no cambia.
// Por que una orden no corresponde a su cobro (null = corresponde).
export function ordenNoCoincide(
  orden: OrdenMP,
  cobro: { posExterno: string | null; monto: string | null; collectorId: string | null },
): string | null {
  if (!orden.externalPosId || !cobro.posExterno || orden.externalPosId !== cobro.posExterno) return "caja"
  if (!orden.userId || !cobro.collectorId || orden.userId !== cobro.collectorId) return "cuenta"
  const c1 = enCentavos(orden.totalAmount)
  const c2 = enCentavos(cobro.monto)
  if (c1 === null || c2 === null || c1 !== c2) return "monto"
  return null
}

function enCentavos(v: string | null): number | null {
  if (!v || !/^\d{1,10}(\.\d{1,2})?$/.test(v)) return null
  const [e, d = ""] = v.split(".")
  return Number(e) * 100 + Number(d.padEnd(2, "0"))
}

export async function aplicarOrden(base: Base, clubId: string, orden: OrdenMP): Promise<Cobro | null> {
  const id = orden.externalReference
  if (!id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null
  if (!ESTADOS_FINALES.has(orden.status)) return null
  const f = await base.transaccion((tx) =>
    tx.consulta(
      `SELECT c.mp_external_pos_id, c.mp_amount::text AS mp_amount, a.collector_id
         FROM public.online_charges c
         LEFT JOIN public.mp_accounts a ON a.club_id = c.club_id AND a.active
        WHERE c.id = $1 AND c.club_id = $2`,
      [id, clubId],
    )
  )
  if (!f.length) return null
  // La orden tiene que ser del cobro de verdad (revision de seguridad B1):
  // de la caja de Mercado Pago del cobro, por el monto del QR y de la cuenta
  // conectada del club. Sin alguno de esos datos no se aplica (el cobro queda
  // pendiente y aparece en v_online_charge_issues como stale_pending).
  const motivo = ordenNoCoincide(orden, {
    posExterno: texto(f[0].mp_external_pos_id),
    monto: texto(f[0].mp_amount),
    collectorId: texto(f[0].collector_id),
  })
  if (motivo) {
    console.error("caja-online: orden que no coincide con su cobro", motivo)
    return null
  }
  await base.transaccion((tx) =>
    tx.consulta("SELECT x.id FROM private.online_charge_settle($1, $2, $3, $4, $5, $6, $7::numeric) x", [
      id,
      clubId,
      orden.id,
      orden.status,
      orden.statusDetail || null,
      orden.paymentId,
      orden.paidAmount,
    ])
  )
  return await leerCobro(base, clubId, id)
}

// Cobros de la noche en curso de esta caja (los ultimos 50).
export async function cobrosDeLaNoche(base: Base, c: Cajero): Promise<Cobro[]> {
  const f = await base.transaccion((tx) =>
    tx.consulta(
      `SELECT ${COLUMNAS}
         FROM public.online_charges c
         JOIN public.club_nights n ON n.id = c.night_id AND n.club_id = c.club_id AND n.ended_at IS NULL
         LEFT JOIN public.sales s ON s.id = c.sale_id AND s.club_id = c.club_id
        WHERE c.club_id = $1 AND c.cash_register_id = $2
        ORDER BY c.created_at DESC
        LIMIT 50`,
      [c.clubId, c.cajaId],
    )
  )
  return f.map(aCobro)
}
