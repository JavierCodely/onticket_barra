import { assert, assertEquals } from "jsr:@std/assert@1.0.13"
import type { ClaimsPos } from "../_shared/jwt_pos.ts"
import { ErrorNegocio } from "./consultas.ts"
import { crearHandler, type Dependencias } from "./handler.ts"
import { validarPedido } from "./validar.ts"

const CLUB = "c0000000-0000-0000-0000-00000000000a"
const PEDRO = "30000000-0000-0000-0000-000000000003"
const BARRA_TOKEN = "10000000-0000-0000-0000-00000000000a"
const BARRA_BASE = "10000000-0000-0000-0000-0000000000bb"
const ID = "64000000-0000-0000-0000-000000000001"
const VENTA = "61000000-0000-0000-0000-000000000001"

const CLAIMS: ClaimsPos = { user_id: PEDRO, club_id: CLUB, role: "bartender", location_id: BARRA_TOKEN } as ClaimsPos

function deps(cambios: Partial<Dependencias> = {}) {
  const llamadas: unknown[] = []
  const d: Dependencias = {
    verificarToken: async (t) => (t === "bueno" ? CLAIMS : null),
    barraDeLaPersona: async () => BARRA_BASE,
    ejecutar: async (ctx, p) => {
      llamadas.push({ ctx, p })
      return { resultado: "retirado" }
    },
    ...cambios,
  }
  return { d, llamadas }
}

function pedido(cuerpo: unknown, token = "bueno") {
  return new Request("https://x/barra", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(cuerpo),
  })
}

Deno.test("barra: sin token o con uno vencido, 401", async () => {
  const { d } = deps()
  const h = crearHandler(d)
  assertEquals((await h(pedido({ accion: "contexto" }, "malo"))).status, 401)
})

Deno.test("barra: solo bartender; un token de caja no sirve", async () => {
  const { d } = deps({ verificarToken: async () => ({ ...CLAIMS, role: "cashier" }) as ClaimsPos })
  assertEquals((await crearHandler(d)(pedido({ accion: "contexto" }))).status, 401)
})

Deno.test("barra: persona inactiva o sin barra asignada, 401 (pedir el PIN)", async () => {
  const { d, llamadas } = deps({ barraDeLaPersona: async () => null })
  const r = await crearHandler(d)(pedido({ accion: "contexto" }))
  assertEquals(r.status, 401)
  assertEquals(llamadas.length, 0)
})

Deno.test("barra: club y persona del token, barra de la base (no la del token ni del cuerpo)", async () => {
  const { d, llamadas } = deps()
  const r = await crearHandler(d)(pedido({ accion: "retirar", id: ID, datos: { sale_id: VENTA }, club_id: "otro" }))
  assertEquals(r.status, 200)
  assertEquals(await r.json(), { ok: true, resultado: "retirado" })
  assertEquals((llamadas[0] as { ctx: unknown }).ctx, { clubId: CLUB, userId: PEDRO, locationId: BARRA_BASE })
})

Deno.test("barra: regla de negocio -> 422 con el mensaje; error de restriccion sin detalles", async () => {
  const negocio = deps({ ejecutar: async () => { throw new ErrorNegocio("tabla_no_permitida", "No se puede") } })
  const r1 = await crearHandler(negocio.d)(pedido({ accion: "recargar", id: ID, datos: {} }))
  assertEquals(r1.status, 422)
  assertEquals((await r1.json()).error, "No se puede")

  const trigger = deps({
    ejecutar: async () => { throw Object.assign(new Error("La recarga se hace en una barra"), { code: "23514" }) },
  })
  const r2 = await crearHandler(trigger.d)(pedido({ accion: "recargar", id: ID, datos: {} }))
  assertEquals([r2.status, (await r2.json()).error], [422, "La recarga se hace en una barra"])

  const fk = deps({ ejecutar: async () => { throw Object.assign(new Error("detalle interno fk_x"), { code: "23503" }) } })
  const r3 = await crearHandler(fk.d)(pedido({ accion: "recargar", id: ID, datos: {} }))
  assertEquals([r3.status, (await r3.json()).error], [422, "Dato invalido."])
})

Deno.test("barra: falla inesperada -> 500 con CORS, sin detalles", async () => {
  const { d } = deps({ ejecutar: async () => { throw new Error("se cayo la base: password=x") } })
  const r = await crearHandler(d)(pedido({ accion: "contexto" }))
  assertEquals(r.status, 500)
  assert(r.headers.get("Access-Control-Allow-Origin"))
  assert(!(await r.text()).includes("password"))
})

Deno.test("barra: pedidos mal armados -> 400", async () => {
  const { d } = deps()
  const h = crearHandler(d)
  for (const malo of [{}, { accion: "borrar" }, { accion: "retirar", id: "x", datos: {} }, { accion: "retirar", id: ID }]) {
    assertEquals((await h(pedido(malo))).status, 400, JSON.stringify(malo))
  }
  assertEquals((await h(new Request("https://x/barra", { method: "GET" }))).status, 405)
})

Deno.test("validarPedido: acciones y limites", () => {
  assert(validarPedido({ accion: "contexto" }).ok)
  assert(validarPedido({ accion: "retirar", id: ID, datos: { sale_id: VENTA } }).ok)
  assert(!validarPedido({ accion: "retirar", id: ID, datos: { sale_id: "no" } }).ok)
  assert(validarPedido({ accion: "items", sale_id: VENTA }).ok)
  assert(!validarPedido({ accion: "items" }).ok)
  assert(validarPedido({ accion: "stock", deposito_id: null }).ok)
  assert(!validarPedido({ accion: "stock", deposito_id: "x" }).ok)
  assertEquals(validarPedido({ accion: "historial" }), { ok: true, pedido: { accion: "historial", limite: 100 } })
  for (const l of [0, 501, 1.5, "10"]) assert(!validarPedido({ accion: "recargas", limite: l }).ok, String(l))
  assert(!validarPedido(null).ok && !validarPedido([]).ok)
})
