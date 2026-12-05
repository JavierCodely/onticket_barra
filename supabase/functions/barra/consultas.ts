// SQL de la Edge Function barra: la PWA de barra lee y escribe siempre
// online (decidido por el duenio del proyecto el 2026-11-17: la barra ya no
// usa PowerSync). Se prueba contra Postgres real en
// supabase/functions/integracion_test.ts.
//
// Todo filtra por el club y la barra de la persona, que salen del JWT y de
// la base (nunca del cuerpo del pedido).
import type { Base, Fila, Tx } from "../_shared/db.ts"
import type { Pedido } from "./validar.ts"
import { sqlInsert } from "../pos-upload/aplicar.ts"
import { type Contexto as ContextoSubida, prepararFila } from "../pos-upload/validar.ts"
import { camposDelTicket, idLlaveFirma, verificarFirmado } from "../_shared/ticket_qr.ts"

export type Ctx = { clubId: string; userId: string; locationId: string }

// Persona que puede usar la barra: bartender activo, del club, con una
// barra activa asignada. Devuelve su barra (la de la base, no la del token:
// si la cambiaron de barra, vale la nueva).
export async function barraDeLaPersona(base: Base, userId: string, clubId: string): Promise<string | null> {
  const filas = await base.transaccion((tx) =>
    tx.consulta(
      `SELECT a.location_id
         FROM public.users u
         JOIN public.staff_assignments a ON a.user_id = u.id AND a.club_id = u.club_id
         JOIN public.inventory_locations l ON l.id = a.location_id AND l.club_id = u.club_id
        WHERE u.id = $1 AND u.club_id = $2 AND u.role = 'bartender' AND u.active AND u.deleted_at IS NULL
          AND l.kind = 'bar' AND l.active AND l.deleted_at IS NULL`,
      [userId, clubId],
    )
  )
  return filas.length === 0 ? null : String(filas[0].location_id)
}

const texto = (v: unknown) => (v === null || v === undefined ? null : String(v))
const numero = (v: unknown) => (v === null || v === undefined ? null : Number(v))

// Lo que la barra necesita para verificar y mostrar: llaves publicas,
// catalogo (sin costos), cajas, categorias y depositos.
export async function contexto(base: Base, c: Ctx) {
  return await base.transaccion(async (tx) => {
    const [barra, noche, llaves, productos, cajas, categorias, depositos] = await Promise.all([
      tx.consulta("SELECT name FROM public.inventory_locations WHERE id = $1 AND club_id = $2", [c.locationId, c.clubId]),
      tx.consulta("SELECT id FROM public.club_nights WHERE club_id = $1 AND ended_at IS NULL", [c.clubId]),
      tx.consulta(
        `SELECT id, club_id, purpose, cash_register_id, algorithm, public_key, active, retired_at
           FROM public.qr_keys WHERE club_id = $1`,
        [c.clubId],
      ),
      tx.consulta(
        `SELECT id, name, kind, price::text AS price, active, category_id, image_url, units_per_box
           FROM public.products WHERE club_id = $1 AND deleted_at IS NULL ORDER BY name`,
        [c.clubId],
      ),
      tx.consulta("SELECT id, name FROM public.cash_registers WHERE club_id = $1", [c.clubId]),
      tx.consulta(
        `SELECT id, name FROM public.product_categories
          WHERE club_id = $1 AND active AND deleted_at IS NULL ORDER BY sort_order, name`,
        [c.clubId],
      ),
      tx.consulta(
        `SELECT id, name FROM public.inventory_locations
          WHERE club_id = $1 AND kind = 'storage' AND active AND deleted_at IS NULL ORDER BY name`,
        [c.clubId],
      ),
    ])
    return {
      barra: barra.length ? String(barra[0].name) : null,
      noche_abierta: noche.length > 0,
      llaves: llaves.map((k) => ({
        id: String(k.id),
        club_id: String(k.club_id),
        purpose: String(k.purpose),
        cash_register_id: texto(k.cash_register_id),
        algorithm: String(k.algorithm),
        public_key: String(k.public_key),
        active: k.active ? 1 : 0,
        retired_at: k.retired_at ? new Date(k.retired_at as string).toISOString() : null,
      })),
      productos: productos.map((p) => ({
        id: String(p.id),
        name: String(p.name),
        kind: String(p.kind),
        price: String(p.price),
        active: p.active ? 1 : 0,
        category_id: texto(p.category_id),
        image_url: texto(p.image_url),
        units_per_box: numero(p.units_per_box),
      })),
      cajas: cajas.map((x) => ({ id: String(x.id), name: String(x.name) })),
      categorias: categorias.map((x) => ({ id: String(x.id), name: String(x.name) })),
      depositos: depositos.map((x) => ({ id: String(x.id), name: String(x.name) })),
    }
  })
}

const ctxSubida = (c: Ctx): ContextoSubida => ({
  clubId: c.clubId,
  userId: c.userId,
  rol: "bartender",
  locationId: c.locationId,
  cashRegisterId: null,
})

export class ErrorNegocio extends Error {
  readonly codigo: string
  constructor(codigo: string, mensaje: string) {
    super(mensaje)
    this.name = "ErrorNegocio"
    this.codigo = codigo
  }
}

// Inserta una fila de la barra con las mismas reglas que pos-upload: club,
// barra y quien salen del contexto; lo que calcula el servidor se descarta.
async function insertar(tx: Tx, c: Ctx, tabla: string, id: string, datos: Record<string, unknown>): Promise<boolean> {
  const p = prepararFila({ op: "PUT", tabla, id, datos }, ctxSubida(c))
  if (!p.ok) throw new ErrorNegocio(p.codigo, p.mensaje)
  const filas = await tx.consulta(sqlInsert(tabla, p.columnas), [JSON.stringify(p.fila)])
  return filas.length > 0
}

export type Previo = { occurred_at: string; barra: string | null; persona: string | null }
export type ResultadoRetiro =
  | { resultado: "ya_retirado"; previo: Previo; venta_conocida: boolean }
  | { resultado: "retirado" | "sin_conexion"; venta_conocida: boolean }

const iso = (v: unknown) => new Date(v as string).toISOString()

// Retiro atomico (reglas 18 y 42). Con el mismo candado por venta que usan
// los triggers del archivo 25, dos barras a la vez no retiran las dos:
//   - la venta ya tiene un retiro (de cualquier barra) -> ya_retirado, nada se registra
//   - la venta llego y ya esta entregada               -> ya_retirado
//   - la venta llego                                   -> retirado
//   - la venta no llego (la caja vendio sin internet)  -> sin_conexion: queda el retiro
//     con los datos del QR y la base lo aplica cuando la caja sincroniza
// Reintentar con el mismo id devuelve lo mismo (regla 13).
// El retiro se registra solo con un ticket firmado por una caja del club
// (revision de seguridad A1): la PWA manda qr_firmado (cuerpo || firma del
// QR, base64url) y el servidor verifica la firma con la llave publica de la
// caja. Los datos del retiro (venta, caja, numero, total, productos, llave)
// salen del contenido firmado, no de lo que diga el aparato.
export async function ticketVerificado(base: Base, c: Ctx, datos: Record<string, unknown>, ahoraMs = Date.now()) {
  const firmado = typeof datos.qr_firmado === "string" ? datos.qr_firmado : ""
  const idLlave = idLlaveFirma(firmado)
  const filas = idLlave
    ? await base.transaccion((tx) =>
      tx.consulta(
        `SELECT id, cash_register_id, public_key, active, retired_at
           FROM public.qr_keys
          WHERE id = $1 AND club_id = $2 AND purpose = 'register_signing' AND algorithm = 'Ed25519'`,
        [idLlave, c.clubId],
      )
    )
    : []
  const llave = filas.length
    ? {
      id: String(filas[0].id),
      cash_register_id: texto(filas[0].cash_register_id),
      public_key: String(filas[0].public_key),
      active: Boolean(filas[0].active),
      retired_at: (filas[0].retired_at as Date | string | null) ?? null,
    }
    : null
  const v = verificarFirmado(firmado, llave, c.clubId, ahoraMs)
  if (!v.ok) throw new ErrorNegocio("ticket_invalido", `Ticket inválido: ${v.motivo}.`)
  if (String(datos.sale_id ?? "").toLowerCase() !== v.ticket.saleId) {
    throw new ErrorNegocio("ticket_invalido", "Ticket inválido: la venta no coincide con el ticket firmado.")
  }
  return { ...camposDelTicket(v.ticket), occurred_at: datos.occurred_at }
}

export async function retirar(base: Base, c: Ctx, id: string, recibido: Record<string, unknown>): Promise<ResultadoRetiro> {
  const datos = await ticketVerificado(base, c, recibido)
  const saleId = datos.sale_id
  return await base.transaccion(async (tx) => {
    await tx.consulta("SELECT pg_advisory_xact_lock(hashtextextended('sale_redemption:' || $1::text, 0))", [saleId])
    const venta = await tx.consulta(
      "SELECT status, delivered_at FROM public.sales WHERE id = $1::uuid AND club_id = $2",
      [saleId, c.clubId],
    )
    const conocida = venta.length > 0
    const previos = await tx.consulta(
      `SELECT r.id, r.occurred_at, r.sale_known_at_scan, l.name AS barra, u.full_name AS persona
         FROM public.bar_redemptions r
         LEFT JOIN public.inventory_locations l ON l.id = r.location_id
         LEFT JOIN public.users u ON u.id = r.scanned_by_user_id
        WHERE r.club_id = $1 AND r.sale_id = $2::uuid
        ORDER BY r.received_at, r.id`,
      [c.clubId, saleId],
    )
    const mismo = previos.find((r) => String(r.id) === id)
    if (mismo) {
      return { resultado: mismo.sale_known_at_scan ? "retirado" : "sin_conexion", venta_conocida: conocida }
    }
    if (previos.length > 0) {
      const p = previos[0]
      return {
        resultado: "ya_retirado",
        previo: { occurred_at: iso(p.occurred_at), barra: texto(p.barra), persona: texto(p.persona) },
        venta_conocida: conocida,
      }
    }
    if (conocida && venta[0].status === "delivered") {
      return {
        resultado: "ya_retirado",
        previo: { occurred_at: iso(venta[0].delivered_at ?? new Date()), barra: null, persona: null },
        venta_conocida: true,
      }
    }
    await insertar(tx, c, "bar_redemptions", id, { ...datos, sale_known_at_scan: conocida })
    return { resultado: conocida ? "retirado" : "sin_conexion", venta_conocida: conocida }
  })
}

// Items de una venta para sustituir (null si la venta no llego).
export async function itemsDeVenta(base: Base, c: Ctx, saleId: string) {
  return await base.transaccion(async (tx) => {
    const venta = await tx.consulta("SELECT id FROM public.sales WHERE id = $1::uuid AND club_id = $2", [saleId, c.clubId])
    if (venta.length === 0) return null
    const [items, sustituciones, componentes] = await Promise.all([
      tx.consulta(
        `SELECT si.id, si.product_id, si.product_name, si.quantity, p.kind
           FROM public.sale_items si LEFT JOIN public.products p ON p.id = si.product_id
          WHERE si.sale_id = $1::uuid AND si.club_id = $2 ORDER BY si.product_name`,
        [saleId, c.clubId],
      ),
      tx.consulta(
        `SELECT sale_item_id, component_product_id, SUM(quantity)::int AS cantidad
           FROM public.sale_item_substitutions WHERE sale_id = $1::uuid AND club_id = $2
          GROUP BY sale_item_id, component_product_id`,
        [saleId, c.clubId],
      ),
      // Composicion de los combos vendidos (la foto del momento de la venta).
      tx.consulta(
        `SELECT c.sale_item_id, c.product_id, c.product_name AS name, c.quantity
           FROM public.sale_item_components c JOIN public.sale_items si ON si.id = c.sale_item_id
          WHERE si.sale_id = $1::uuid AND c.club_id = $2 ORDER BY c.product_name`,
        [saleId, c.clubId],
      ),
    ])
    return items.map((i) => {
      const propias = sustituciones.filter((s) => String(s.sale_item_id) === String(i.id))
      const porComponente: Record<string, number> = {}
      for (const s of propias) if (s.component_product_id) porComponente[String(s.component_product_id)] = Number(s.cantidad)
      return {
        id: String(i.id),
        product_id: String(i.product_id),
        product_name: String(i.product_name),
        quantity: Number(i.quantity),
        es_combo: i.kind === "combo",
        sustituidas: propias.reduce((t, s) => t + Number(s.cantidad), 0),
        sustituidas_por_componente: porComponente,
        componentes: componentes
          .filter((x) => String(x.sale_item_id) === String(i.id))
          .map((x) => ({ product_id: String(x.product_id), name: String(x.name), quantity: Number(x.quantity) })),
      }
    })
  })
}

export async function sustituir(base: Base, c: Ctx, id: string, datos: Record<string, unknown>): Promise<void> {
  await base.transaccion((tx) => insertar(tx, c, "sale_item_substitutions", id, datos))
}

// Stock de su barra y del deposito elegido (si es un deposito del club).
export async function stock(base: Base, c: Ctx, depositoId: string | null) {
  const filas = await base.transaccion((tx) =>
    tx.consulta(
      `WITH dep AS (
         SELECT id FROM public.inventory_locations
          WHERE id = $3::uuid AND club_id = $1 AND kind = 'storage'
       )
       SELECT p.id AS product_id, p.name, p.category_id, p.image_url, p.units_per_box,
              COALESCE(b.quantity, 0) AS en_barra,
              CASE WHEN (SELECT id FROM dep) IS NULL THEN NULL ELSE COALESCE(d.quantity, 0) END AS en_deposito
         FROM public.products p
         LEFT JOIN public.inventory_balances b ON b.location_id = $2 AND b.product_id = p.id
         LEFT JOIN public.inventory_balances d ON d.location_id = (SELECT id FROM dep) AND d.product_id = p.id
        WHERE p.club_id = $1 AND p.kind <> 'combo' AND p.active AND p.deleted_at IS NULL
        ORDER BY p.name`,
      [c.clubId, c.locationId, depositoId],
    )
  )
  return filas.map((f: Fila) => ({
    product_id: String(f.product_id),
    name: String(f.name),
    category_id: texto(f.category_id),
    image_url: texto(f.image_url),
    units_per_box: numero(f.units_per_box),
    en_barra: Number(f.en_barra),
    en_deposito: numero(f.en_deposito),
    pendiente: 0,
  }))
}

export async function recargar(base: Base, c: Ctx, id: string, datos: Record<string, unknown>): Promise<void> {
  await base.transaccion((tx) => insertar(tx, c, "bar_stock_transfers", id, datos))
}

// Recargas y devoluciones de su barra en la noche abierta.
export async function recargas(base: Base, c: Ctx, limite: number) {
  const filas = await base.transaccion((tx) =>
    tx.consulta(
      `SELECT t.id, p.name AS product_name, t.direction, t.quantity, u.full_name AS persona, t.occurred_at
         FROM public.bar_stock_transfers t
         LEFT JOIN public.products p ON p.id = t.product_id
         LEFT JOIN public.users u ON u.id = t.user_id
        WHERE t.club_id = $1 AND t.location_id = $2
          AND t.night_id IN (SELECT id FROM public.club_nights WHERE club_id = $1 AND ended_at IS NULL)
        ORDER BY t.occurred_at DESC LIMIT $3`,
      [c.clubId, c.locationId, limite],
    )
  )
  return filas.map((f) => ({
    id: String(f.id),
    product_name: String(f.product_name ?? "Producto"),
    direction: f.direction === "to_storage" ? "to_storage" : "to_bar",
    quantity: Number(f.quantity),
    persona: texto(f.persona),
    occurred_at: iso(f.occurred_at),
    por_subir: false,
  }))
}

// Escaneos de todas las barras en la noche abierta, con su estado.
export async function historial(base: Base, c: Ctx, limite: number) {
  const filas = await base.transaccion((tx) =>
    tx.consulta(
      `SELECT r.id, r.qr_ticket_number AS ticket_number, r.location_id, l.name AS barra,
              u.full_name AS persona, r.occurred_at, e.id AS evento, e.is_duplicate
         FROM public.bar_redemptions r
         LEFT JOIN public.inventory_locations l ON l.id = r.location_id
         LEFT JOIN public.users u ON u.id = r.scanned_by_user_id
         LEFT JOIN public.sale_status_events e ON e.id = r.id
        WHERE r.club_id = $1
          AND r.night_id IN (SELECT id FROM public.club_nights WHERE club_id = $1 AND ended_at IS NULL)
        ORDER BY r.occurred_at DESC LIMIT $2`,
      [c.clubId, limite],
    )
  )
  return filas.map((f) => ({
    id: String(f.id),
    ticket_number: String(f.ticket_number),
    location_id: String(f.location_id),
    barra: texto(f.barra),
    persona: texto(f.persona),
    occurred_at: iso(f.occurred_at),
    estado: f.evento == null ? "esperando_venta" : f.is_duplicate ? "duplicado" : "retirado",
  }))
}

// Despacho de cada accion.
export function ejecutar(base: Base) {
  return async (c: Ctx, p: Pedido): Promise<Record<string, unknown>> => {
    switch (p.accion) {
      case "contexto":
        return await contexto(base, c)
      case "retirar":
        return await retirar(base, c, p.id, p.datos)
      case "items":
        return { items: await itemsDeVenta(base, c, p.sale_id) }
      case "sustituir":
        await sustituir(base, c, p.id, p.datos)
        return {}
      case "stock":
        return { stock: await stock(base, c, p.deposito_id) }
      case "recargar":
        await recargar(base, c, p.id, p.datos)
        return {}
      case "recargas":
        return { recargas: await recargas(base, c, p.limite) }
      case "historial":
        return { escaneos: await historial(base, c, p.limite) }
    }
  }
}
