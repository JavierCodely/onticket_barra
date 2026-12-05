// Flujo de pos-upload con una base falsa que imita lo necesario de
// Postgres: transacciones, SAVEPOINT, ON CONFLICT y codigos de error.
import { assert, assertEquals } from "jsr:@std/assert@1.0.13"
import type { Base, Fila, Tx } from "../_shared/db.ts"
import { cargarLlaveJwt, firmarToken, generarJwkPrivado, verificarToken } from "../_shared/jwt_pos.ts"
import { MAX_PAYLOAD, procesarLote, sqlInsert } from "./aplicar.ts"
import { crearHandler, MAX_CUERPO } from "./handler.ts"
import type { Contexto, Operacion } from "./validar.ts"

const CLUB = "c0000000-0000-0000-0000-00000000000a"
const JUAN = "30000000-0000-0000-0000-000000000001"
const AHORA = new Date("2026-11-16T23:00:00Z")
const llave = await cargarLlaveJwt(JSON.stringify(await generarJwkPrivado("k")))

function uuid(n: number) {
  return `60000000-0000-0000-0000-${String(n).padStart(12, "0")}`
}

type Estado = { filas: Map<string, Fila>; syncErrors: Fila[] }

// Base falsa. errores: id -> SQLSTATE con que falla su INSERT.
function baseFalsa(errores: Record<string, string> = {}, inicial?: Partial<Estado>) {
  let confirmado: Estado = { filas: new Map(), syncErrors: [], ...inicial }
  const sentencias: string[] = []
  const base: Base = {
    transaccion: async <T>(fn: (tx: Tx) => Promise<T>) => {
      const copia = (e: Estado): Estado => ({ filas: new Map(e.filas), syncErrors: e.syncErrors.map((f) => ({ ...f })) })
      let actual = copia(confirmado)
      const consulta = (texto: string, params: unknown[] = []): Promise<Fila[]> => {
        sentencias.push(texto)
        if (texto.startsWith("INSERT INTO public.\"")) {
          const fila = JSON.parse(params[0] as string) as Fila
          const id = String(fila.id)
          if (errores[id]) {
            actual.filas.set("basura:" + id, fila) // lo deshace la subtransaccion
            return Promise.reject(Object.assign(new Error(`falla ${errores[id]}`), { code: errores[id] }))
          }
          if (actual.filas.has(id)) return Promise.resolve([])
          actual.filas.set(id, fila)
          return Promise.resolve([{ id }])
        } else if (texto.includes("INSERT INTO public.sync_errors")) {
          actual.syncErrors.push({
            id: `se${actual.syncErrors.length}`, club_id: params[0], user_id: params[1], table_name: params[2],
            row_id: params[3], operation: params[4], error_code: params[5], error_message: params[6],
            payload: params[7], attempts: 1, created_at: AHORA.toISOString(), resolved_at: null,
          })
        } else if (texto.includes("SELECT id, attempts, created_at FROM public.sync_errors")) {
          return Promise.resolve(actual.syncErrors.filter((s) =>
            s.club_id === params[0] && s.table_name === params[1] && s.row_id === params[2] && s.error_code === "23503"
          ))
        } else if (texto.includes("UPDATE public.sync_errors")) {
          const s = actual.syncErrors.find((x) => x.id === params[0]) as Fila
          s.attempts = Number(s.attempts) + 1
          if (params[1]) s.error_message = params[1]
        }
        return Promise.resolve([])
      }
      const tx: Tx = {
        consulta,
        subtransaccion: async <U>(f: (t: Tx) => Promise<U>) => {
          const punto = copia(actual)
          try {
            return await f(tx)
          } catch (e) {
            actual = punto
            throw e
          }
        },
      }
      const r = await fn(tx) // si lanza, no se confirma nada
      confirmado = actual
      return r
    },
  }
  return { base, estado: () => confirmado, sentencias }
}

const CTX: Contexto = { clubId: CLUB, userId: JUAN, rol: "cashier", locationId: null, cashRegisterId: uuid(7) }
const venta = (n: number): Operacion => ({
  op: "PUT", tabla: "sales", id: uuid(n), datos: { ticket_number: `C1-${n}`, total: "5000.00" },
})
const item = (n: number, venta: number): Operacion => ({
  op: "PUT", tabla: "sale_items", id: uuid(n), datos: { sale_id: uuid(venta), quantity: 1 },
})

Deno.test("aplica, ignora repetidas y deja el error de negocio en sync_errors sin trabar el lote", async () => {
  const { base, estado } = baseFalsa({ [uuid(2)]: "23514" })
  const r = await procesarLote(base, CTX, [venta(1), venta(2), venta(1), venta(3)], AHORA)
  assertEquals(r, { estado: "ok", aplicadas: 2, repetidas: 1, con_error: 1 })
  assertEquals([...estado().filas.keys()].sort(), [uuid(1), uuid(3)], "la que fallo no deja nada")
  assertEquals(estado().syncErrors.length, 1)
  assertEquals(estado().syncErrors[0].error_code, "23514")
  assertEquals(estado().syncErrors[0].row_id, uuid(2))
  assertEquals(estado().syncErrors[0].user_id, JUAN)
})

Deno.test("reintento del mismo lote: nada se duplica", async () => {
  const { base, estado } = baseFalsa()
  await procesarLote(base, CTX, [venta(1), item(2, 1)], AHORA)
  const r = await procesarLote(base, CTX, [venta(1), item(2, 1)], AHORA)
  assertEquals(r, { estado: "ok", aplicadas: 0, repetidas: 2, con_error: 0 })
  assertEquals(estado().filas.size, 2)
})

Deno.test("falta el padre: se deshace TODO el lote, se anota el intento y se pide reintentar", async () => {
  const { base, estado } = baseFalsa({ [uuid(2)]: "23503" })
  const r = await procesarLote(base, CTX, [venta(1), item(2, 9), venta(3)], AHORA)
  assertEquals(r, { estado: "reintentar", tabla: "sale_items", id: uuid(2) })
  assertEquals(estado().filas.size, 0, "ni la venta anterior queda")
  assertEquals(estado().syncErrors.map((s) => [s.error_code, s.attempts]), [["23503", 1]])
  // Segundo intento: suma, no duplica
  await procesarLote(base, CTX, [venta(1), item(2, 9), venta(3)], AHORA)
  assertEquals(estado().syncErrors.map((s) => [s.error_code, s.attempts]), [["23503", 2]])
})

Deno.test("pasados 30 minutos sin padre: la operacion queda en sync_errors y el lote sigue", async () => {
  const viejo = {
    id: "se0", club_id: CLUB, user_id: JUAN, table_name: "sale_items", row_id: uuid(2), operation: "PUT",
    error_code: "23503", error_message: "x", payload: "{}", attempts: 3,
    created_at: new Date(AHORA.getTime() - 31 * 60 * 1000).toISOString(), resolved_at: null,
  }
  const { base, estado } = baseFalsa({ [uuid(2)]: "23503" }, { syncErrors: [viejo] })
  const r = await procesarLote(base, CTX, [venta(1), item(2, 9), venta(3)], AHORA)
  assertEquals(r, { estado: "ok", aplicadas: 2, repetidas: 0, con_error: 1 })
  assertEquals(estado().syncErrors.length, 1)
  assertEquals(estado().syncErrors[0].attempts, 4)
  assert(String(estado().syncErrors[0].error_message).startsWith("Descartada"))
})

Deno.test("error transitorio: se propaga y no queda nada", async () => {
  const { base, estado } = baseFalsa({ [uuid(2)]: "08006" })
  let fallo = false
  try {
    await procesarLote(base, CTX, [venta(1), venta(2)], AHORA)
  } catch {
    fallo = true
  }
  assert(fallo)
  assertEquals(estado().filas.size, 0)
  assertEquals(estado().syncErrors.length, 0)
})

Deno.test("op no permitida, tabla ajena e id invalido: a sync_errors sin tocar la base", async () => {
  const { base, estado, sentencias } = baseFalsa()
  const r = await procesarLote(base, CTX, [
    { op: "DELETE", tabla: "sales", id: uuid(1), datos: {} },
    { op: "PUT", tabla: "bar_redemptions", id: uuid(2), datos: {} },
    { op: "PUT", tabla: "sales", id: "no-uuid", datos: {} },
  ], AHORA)
  assertEquals(r, { estado: "ok", aplicadas: 0, repetidas: 0, con_error: 3 })
  assertEquals(estado().syncErrors.map((s) => s.error_code), ["op_no_permitida", "tabla_no_permitida", "id_invalido"])
  assertEquals(sentencias.filter((s) => s.startsWith('INSERT INTO public."')).length, 0)
})

Deno.test("sqlInsert solo acepta tablas y columnas conocidas", () => {
  const texto = sqlInsert("sales", ["id", "club_id", "total"])
  assert(texto.includes('INSERT INTO public."sales" ("id", "club_id", "total")'))
  assert(texto.includes("ON CONFLICT (id) DO NOTHING"))
  let fallos = 0
  for (const [t, c] of [["users", ["id"]], ["sales", ['id"; DROP TABLE x; --']]] as [string, string[]][]) {
    try {
      sqlInsert(t, c)
    } catch {
      fallos++
    }
  }
  assertEquals(fallos, 2)
})

// ---- handler -----------------------------------------------------------
async function tokenDe(claims: Parameters<typeof firmarToken>[1]) {
  return (await firmarToken(llave, claims, "onticket-powersync", AHORA)).token
}

function armar(rol: string | null = "cashier", procesar?: (ctx: Contexto, ops: Operacion[]) => Promise<never>) {
  const llamadas: { ctx: Contexto; ops: Operacion[] }[] = []
  const handler = crearHandler({
    verificarToken: (t) => verificarToken(llave, t, "onticket-powersync", AHORA),
    rolActual: () => Promise.resolve(rol),
    procesar: procesar ?? ((ctx, ops) => {
      llamadas.push({ ctx, ops })
      return Promise.resolve({ estado: "ok", aplicadas: ops.length, repetidas: 0, con_error: 0 })
    }),
  })
  return { handler, llamadas }
}

function subir(token: string | null, cuerpo: unknown) {
  const headers: Record<string, string> = { "Content-Type": "application/json" }
  if (token) headers.Authorization = `Bearer ${token}`
  return new Request("http://localhost/pos-upload", { method: "POST", headers, body: JSON.stringify(cuerpo) })
}

const LOTE = { operaciones: [venta(1)] }

Deno.test("handler: el contexto sale del token y el rol de la base (no del claim)", async () => {
  const { handler, llamadas } = armar("cashier_rrpp")
  const token = await tokenDe({ user_id: JUAN, club_id: CLUB, role: "cashier", cash_register_id: uuid(7) })
  const res = await handler(subir(token, LOTE))
  assertEquals(res.status, 200)
  assertEquals(llamadas[0].ctx, { clubId: CLUB, userId: JUAN, rol: "cashier_rrpp", locationId: null, cashRegisterId: uuid(7) })
})

Deno.test("handler: bartender lleva su barra del token", async () => {
  const { handler, llamadas } = armar("bartender")
  const token = await tokenDe({ user_id: JUAN, club_id: CLUB, role: "bartender", location_id: uuid(8) })
  await handler(subir(token, LOTE))
  assertEquals(llamadas[0].ctx.locationId, uuid(8))
})

Deno.test("handler: sin token, token ajeno o persona que ya no es del posnet -> 401", async () => {
  const otra = await cargarLlaveJwt(JSON.stringify(await generarJwkPrivado("otra")))
  const falso = (await firmarToken(otra, { user_id: JUAN, club_id: CLUB, role: "cashier" }, "onticket-powersync", AHORA)).token
  const valido = await tokenDe({ user_id: JUAN, club_id: CLUB, role: "cashier" })
  for (const [token, rol] of [[null, "cashier"], [falso, "cashier"], [valido, null], [valido, "club_admin"]] as const) {
    const { handler, llamadas } = armar(rol)
    assertEquals((await handler(subir(token, LOTE))).status, 401)
    assertEquals(llamadas.length, 0)
  }
})

Deno.test("handler: lote mal armado 400; lote vacio 200 sin tocar la base", async () => {
  const { handler, llamadas } = armar()
  const token = await tokenDe({ user_id: JUAN, club_id: CLUB, role: "cashier" })
  assertEquals((await handler(subir(token, { operaciones: "x" }))).status, 400)
  assertEquals((await handler(subir(token, { operaciones: [] }))).status, 200)
  assertEquals(llamadas.length, 0)
})

Deno.test("handler: un cuerpo de mas de 2 MB -> 413 sin tocar la base", async () => {
  const { handler, llamadas } = armar()
  const token = await tokenDe({ user_id: JUAN, club_id: CLUB, role: "cashier" })
  const enorme = { operaciones: [{ ...venta(1), datos: { ...venta(1).datos, relleno: "x".repeat(MAX_CUERPO) } }] }
  const res = await handler(subir(token, enorme))
  assertEquals(res.status, 413)
  assertEquals((await res.json()).code, "demasiado_grande")
  assertEquals(llamadas.length, 0)
})

Deno.test("sync_errors guarda como mucho 2 KB de cada operacion", async () => {
  const { base, estado } = baseFalsa({ [uuid(1)]: "23514" })
  const grande = { ...venta(1), datos: { ...venta(1).datos, relleno: "x".repeat(50_000) } }
  await procesarLote(base, CTX, [grande], AHORA)
  const guardado = String(estado().syncErrors[0].payload)
  assert(guardado.length <= MAX_PAYLOAD, `guardo ${guardado.length} caracteres`)
})

Deno.test("handler: reintentar -> 503 con Retry-After; error transitorio -> 500 sin datos en el log", async () => {
  const token = await tokenDe({ user_id: JUAN, club_id: CLUB, role: "cashier" })
  const reintento = crearHandler({
    verificarToken: (t) => verificarToken(llave, t, "onticket-powersync", AHORA),
    rolActual: () => Promise.resolve("cashier"),
    procesar: () => Promise.resolve({ estado: "reintentar", tabla: "sale_items", id: uuid(2) }),
  })
  const r503 = await reintento(subir(token, LOTE))
  assertEquals(r503.status, 503)
  assertEquals(r503.headers.get("Retry-After"), "30")

  const logs: string[] = []
  const original = console.error
  console.error = (...a: unknown[]) => logs.push(a.map(String).join(" "))
  try {
    const { handler } = armar("cashier", () => Promise.reject(Object.assign(new Error("C1-000001 secreto"), { code: "08006" })))
    assertEquals((await handler(subir(token, LOTE))).status, 500)
  } finally {
    console.error = original
  }
  assertEquals(logs, ["pos-upload: error transitorio 08006"])
})
