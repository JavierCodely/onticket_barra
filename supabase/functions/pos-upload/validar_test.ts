import { assert, assertEquals, assertFalse } from "jsr:@std/assert@1.0.13"
import {
  clasificarError,
  type Contexto,
  MAX_OPERACIONES,
  type Operacion,
  prepararFila,
  seAgotoLaEspera,
  validarLote,
} from "./validar.ts"

const CLUB = "c0000000-0000-0000-0000-00000000000a"
const OTRO_CLUB = "c0000000-0000-0000-0000-00000000000b"
const JUAN = "30000000-0000-0000-0000-000000000001"
const LOLA = "30000000-0000-0000-0000-0000000000ff"
const BARRA = "10000000-0000-0000-0000-00000000000a"
const ID = "60000000-0000-0000-0000-00000000000a"
const CAJA_TOKEN = "20000000-0000-0000-0000-000000000001"
const CAJA: Contexto = { clubId: CLUB, userId: JUAN, rol: "cashier", locationId: null, cashRegisterId: CAJA_TOKEN }
const BAR: Contexto = { clubId: CLUB, userId: JUAN, rol: "bartender", locationId: BARRA, cashRegisterId: null }

function op(tabla: string, datos: Record<string, unknown>, cambios: Partial<Operacion> = {}): Operacion {
  return { op: "PUT", tabla, id: ID, datos, ...cambios }
}

Deno.test("venta: club_id y cajero salen del token; lo que calcula el servidor se descarta", () => {
  const r = prepararFila(op("sales", {
    club_id: OTRO_CLUB, cashier_user_id: LOLA, is_rrpp: 1, status: "delivered", received_at: "2020-01-01",
    delivered_by_user_id: LOLA, cash_register_id: "c1", cash_shift_id: "s1", ticket_number: "C1-000001",
    total: "5000.00", created_at_device: "2026-11-16T23:00:00Z", night_id: null, token_cash_register_id: "c1",
  }), CAJA)
  assert(r.ok)
  assertEquals(r.fila, {
    id: ID, club_id: CLUB, cashier_user_id: JUAN, cash_register_id: "c1", cash_shift_id: "s1",
    ticket_number: "C1-000001", total: "5000.00", created_at_device: "2026-11-16T23:00:00Z", night_id: null,
    token_cash_register_id: CAJA_TOKEN,
  }, "la caja del token la pone el servidor; la que dice el aparato se guarda aparte para controlarla")
})

Deno.test("turno y linea: caja del token sellada; el costo del catalogo no lo manda el aparato", () => {
  const turno = prepararFila(op("cash_shifts", {
    cash_register_id: "c2", opened_at: "2026-11-16T22:00:00Z", opened_by_user_id: LOLA, token_cash_register_id: "c2",
  }), CAJA)
  assert(turno.ok)
  assertEquals(turno.fila, {
    id: ID, club_id: CLUB, cash_register_id: "c2", opened_at: "2026-11-16T22:00:00Z",
    opened_by_user_id: JUAN, token_cash_register_id: CAJA_TOKEN,
  })
  const linea = prepararFila(op("sale_items", { sale_id: "x", unit_cost: "0", catalog_unit_cost: "0" }), CAJA)
  assert(linea.ok)
  assertFalse("catalog_unit_cost" in linea.fila)
})

Deno.test("el id de la fila es el de la operacion, no el de los datos", () => {
  const r = prepararFila(op("sale_payments", { id: "otro", sale_id: "x", method: "pix", amount: "1" }), CAJA)
  assert(r.ok)
  assertEquals(r.fila.id, ID)
})

Deno.test("retiro de barra: barra y quien escanea salen del token; qr_items de texto a JSON", () => {
  const r = prepararFila(op("bar_redemptions", {
    scanned_by_user_id: LOLA, location_id: "otra", sale_id: "s", qr_items: '[{"product_id":"p","quantity":2}]',
    sale_known_at_scan: 0, received_at: "2020-01-01",
  }), BAR)
  assert(r.ok)
  assertEquals(r.fila.scanned_by_user_id, JUAN)
  assertEquals(r.fila.location_id, BARRA)
  assertEquals(r.fila.qr_items, [{ product_id: "p", quantity: 2 }])
  assertEquals(r.fila.sale_known_at_scan, 0)
  assertFalse("received_at" in r.fila)
})

Deno.test("sustitucion: autoriza quien sube, en su barra; las diferencias las calcula la base", () => {
  const r = prepararFila(op("sale_item_substitutions", {
    authorized_by_user_id: LOLA, price_difference: "-999", cost_difference: "0", quantity: 1,
  }), BAR)
  assert(r.ok)
  assertEquals(r.fila.authorized_by_user_id, JUAN)
  assertEquals(r.fila.location_id, BARRA)
  assertFalse("price_difference" in r.fila || "cost_difference" in r.fila)
})

Deno.test("recarga de barra: barra y bartender salen del token; noche y saldo los pone la base", () => {
  const r = prepararFila(op("bar_stock_transfers", {
    location_id: "otra", user_id: LOLA, club_id: OTRO_CLUB, storage_location_id: "dep", product_id: "p",
    direction: "to_bar", quantity: 4, occurred_at: "2026-11-17T01:00:00Z",
    night_id: "n", source_balance: 999, received_at: "2020-01-01",
  }), BAR)
  assert(r.ok)
  assertEquals(r.fila.location_id, BARRA)
  assertEquals(r.fila.user_id, JUAN)
  assertEquals(r.fila.club_id, CLUB)
  assertEquals(r.fila.storage_location_id, "dep")
  assertEquals(r.fila.direction, "to_bar")
  assertEquals(r.fila.quantity, 4)
  for (const c of ["night_id", "source_balance", "received_at"]) assertFalse(c in r.fila, c)
  const caja = prepararFila(op("bar_stock_transfers", {}), CAJA)
  assert(!caja.ok && caja.codigo === "tabla_no_permitida", "la caja no recarga barras")
  const sinBarra = prepararFila(op("bar_stock_transfers", {}), { ...BAR, locationId: null })
  assert(!sinBarra.ok && sinBarra.codigo === "sin_barra")
})

Deno.test("cada rol sube solo lo suyo", () => {
  for (const tabla of ["bar_redemptions", "sale_item_substitutions", "sale_status_events", "users", "audit_log"]) {
    const r = prepararFila(op(tabla, {}), CAJA)
    assert(!r.ok && r.codigo === "tabla_no_permitida", `la caja no sube ${tabla}`)
  }
  for (const tabla of ["sales", "sale_items", "sale_payments", "sale_taxes", "cash_shifts", "sale_status_events"]) {
    const r = prepararFila(op(tabla, {}), BAR)
    assert(!r.ok && r.codigo === "tabla_no_permitida", `la barra no sube ${tabla}`)
  }
  assert(prepararFila(op("sales", {}), { ...CAJA, rol: "cashier_rrpp" }).ok, "cajaRRPP sube ventas")
})

Deno.test("solo PUT; id UUID; barra sin barra en el token", () => {
  for (const o of ["PATCH", "DELETE"] as const) {
    const r = prepararFila(op("sales", {}, { op: o }), CAJA)
    assert(!r.ok && r.codigo === "op_no_permitida")
  }
  const malId = prepararFila(op("sales", {}, { id: "1; DROP TABLE x" }), CAJA)
  assert(!malId.ok && malId.codigo === "id_invalido")
  const sinBarra = prepararFila(op("bar_redemptions", {}), { ...BAR, locationId: null })
  assert(!sinBarra.ok && sinBarra.codigo === "sin_barra")
})

Deno.test("validarLote: estructura y limite", () => {
  assert(validarLote({ operaciones: [{ op: "PUT", tabla: "sales", id: ID, datos: {} }] }).ok)
  assert(validarLote({ operaciones: [] }).ok)
  for (const malo of [null, [], {}, { operaciones: "x" }, { operaciones: [{ op: "UPSERT", tabla: "sales", id: ID }] },
    { operaciones: [{ op: "PUT", id: ID }] }, { operaciones: [{ op: "PUT", tabla: "sales", id: ID, datos: [] }] }]) {
    assertFalse(validarLote(malo).ok, JSON.stringify(malo))
  }
  const muchas = Array.from({ length: MAX_OPERACIONES + 1 }, () => ({ op: "PUT", tabla: "sales", id: ID }))
  assertFalse(validarLote({ operaciones: muchas }).ok)
})

Deno.test("clasificacion de errores de Postgres", () => {
  assertEquals(clasificarError("23503"), "falta_padre")
  for (const c of ["23514", "23505", "23502", "22P02", "22003", "P0001", "54000"]) {
    assertEquals(clasificarError(c), "negocio", `${c} falla igual en cada intento: no debe trabar la cola`)
  }
  for (const c of ["08006", "57P01", "40001", "40P01", "53300", "42501", null]) assertEquals(clasificarError(c), "transitorio")
})

Deno.test("espera del padre: 30 minutos o 20 intentos, con hora del servidor", () => {
  const desde = new Date("2026-11-16T23:00:00Z")
  assertFalse(seAgotoLaEspera(desde, 3, new Date("2026-11-16T23:29:00Z")))
  assert(seAgotoLaEspera(desde, 3, new Date("2026-11-16T23:30:00Z")))
  assert(seAgotoLaEspera(desde, 20, new Date("2026-11-16T23:01:00Z")))
})
