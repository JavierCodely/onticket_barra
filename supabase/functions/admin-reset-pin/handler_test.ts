import { assert, assertEquals, assertFalse } from "jsr:@std/assert@1.0.13"
import { crearHandler, type Dependencias, type Persona } from "./handler.ts"
import { validarCambioPin } from "./validar.ts"

const CLUB = "c0000000-0000-0000-0000-00000000000a"
const OTRO_CLUB = "c0000000-0000-0000-0000-00000000000b"
const JUAN = "30000000-0000-0000-0000-000000000001"
const PEDRO = "30000000-0000-0000-0000-000000000003"
const ENCARGADO = "30000000-0000-0000-0000-000000000004"
const AHORA = new Date("2026-11-17T05:00:00.000Z")

const PERSONAS: Record<string, Persona> = {
  [JUAN]: { id: JUAN, role: "cashier", locked_until: null },
  [PEDRO]: { id: PEDRO, role: "bartender", locked_until: "2026-11-17T05:10:00.000Z" },
  [ENCARGADO]: { id: ENCARGADO, role: "club_admin", locked_until: null },
}

function armar(cambios: Partial<Dependencias> = {}) {
  const reg = { updates: [] as Record<string, unknown>[], auditorias: [] as Record<string, unknown>[], hashes: [] as string[] }
  const deps: Dependencias = {
    usuarioDelToken: (t) => Promise.resolve(t === "token-ana" ? "auth-ana" : null),
    puedeGestionarClub: (_t, clubId) => Promise.resolve(clubId === CLUB),
    actorDelLlamante: () => Promise.resolve({ actor_type: "platform_admin", actor_id: "admin-ana" }),
    obtenerPersona: (clubId, userId) => Promise.resolve(clubId === CLUB ? (PERSONAS[userId] ?? null) : null),
    hashPin: (pin) => {
      reg.hashes.push(pin)
      return Promise.resolve(`$2b$10$hash-de-${pin.length}-digitos`)
    },
    guardarPin: (clubId, userId, datos) => {
      reg.updates.push({ clubId, userId, ...datos })
      return Promise.resolve({})
    },
    auditar: (e) => {
      reg.auditorias.push(e)
      return Promise.resolve({})
    },
    ahora: () => AHORA,
    ...cambios,
  }
  return { handler: crearHandler(deps), reg }
}

function pedido(cuerpo: unknown, token: string | null = "token-ana", metodo = "POST") {
  const headers: Record<string, string> = { "Content-Type": "application/json" }
  if (token) headers.Authorization = `Bearer ${token}`
  return new Request("http://localhost/admin-reset-pin", {
    method: metodo,
    headers,
    body: metodo === "POST" ? JSON.stringify(cuerpo) : undefined,
  })
}

Deno.test("cambia el PIN: hash en el servidor, levanta el bloqueo, audita sin el PIN ni el hash", async () => {
  const { handler, reg } = armar()
  const res = await handler(pedido({ club_id: CLUB, user_id: PEDRO, pin: "583920" }))
  assertEquals(res.status, 200)
  const cuerpo = await res.json()
  assertEquals(cuerpo, { ok: true, desbloqueado: true })
  assertEquals(reg.hashes, ["583920"])
  assertEquals(reg.updates, [{
    clubId: CLUB,
    userId: PEDRO,
    pin_hash: "$2b$10$hash-de-6-digitos",
    pin_changed_at: AHORA.toISOString(),
    failed_attempts: 0,
    locked_until: null,
  }])
  assertEquals(reg.auditorias.length, 1)
  const a = reg.auditorias[0]
  assertEquals(a.action, "user.pin_reset")
  assertEquals(a.entity_id, PEDRO)
  assertEquals(a.club_id, CLUB)
  assertEquals(a.actor_id, "admin-ana")
  assertEquals(a.details, { unlocked: true })
  const todo = JSON.stringify({ cuerpo, auditorias: reg.auditorias })
  assertFalse(todo.includes("583920"), "el PIN no sale ni se audita")
  assertFalse(todo.includes("$2b$"), "el hash no sale ni se audita")
})

Deno.test("persona sin bloqueo vigente: desbloqueado = false", async () => {
  const { handler, reg } = armar()
  const res = await handler(pedido({ club_id: CLUB, user_id: JUAN, pin: "583920" }))
  assertEquals(await res.json(), { ok: true, desbloqueado: false })
  assertEquals(reg.auditorias[0].details, { unlocked: false })
  // Un bloqueo ya vencido tampoco cuenta como desbloqueo
  const vencido = armar({
    obtenerPersona: () => Promise.resolve({ id: JUAN, role: "cashier", locked_until: "2026-11-17T04:00:00.000Z" }),
  })
  const r2 = await vencido.handler(pedido({ club_id: CLUB, user_id: JUAN, pin: "583920" }))
  assertEquals(await r2.json(), { ok: true, desbloqueado: false })
})

Deno.test("sin sesion o con sesion invalida: 401 y no toca nada", async () => {
  const { handler, reg } = armar()
  assertEquals((await handler(pedido({ club_id: CLUB, user_id: JUAN, pin: "583920" }, null))).status, 401)
  assertEquals((await handler(pedido({ club_id: CLUB, user_id: JUAN, pin: "583920" }, "token-falso"))).status, 401)
  assertEquals(reg.updates.length + reg.hashes.length, 0)
})

Deno.test("club ajeno: 403; persona de otro club o inexistente: 404", async () => {
  const { handler, reg } = armar()
  assertEquals((await handler(pedido({ club_id: OTRO_CLUB, user_id: JUAN, pin: "583920" }))).status, 403)
  const sinActor = armar({ actorDelLlamante: () => Promise.resolve(null) })
  assertEquals((await sinActor.handler(pedido({ club_id: CLUB, user_id: JUAN, pin: "583920" }))).status, 403)
  const res = await handler(pedido({ club_id: CLUB, user_id: "30000000-0000-0000-0000-0000000000ff", pin: "583920" }))
  assertEquals(res.status, 404)
  assertEquals(reg.updates.length, 0)
})

Deno.test("un encargado entra con email: no tiene PIN", async () => {
  const { handler, reg } = armar()
  const res = await handler(pedido({ club_id: CLUB, user_id: ENCARGADO, pin: "583920" }))
  assertEquals(res.status, 400)
  assertEquals(reg.updates.length, 0)
})

Deno.test("PIN invalido o trivial: 400 sin calcular el hash", async () => {
  const { handler, reg } = armar()
  for (const pin of ["12345", "123456789", "abcdef", "111111", "123456", "987654"]) {
    const res = await handler(pedido({ club_id: CLUB, user_id: JUAN, pin }))
    assertEquals(res.status, 400, pin)
    const cuerpo = await res.json()
    assert(cuerpo.errores?.pin, pin)
    assertFalse(JSON.stringify(cuerpo).includes(pin), "el PIN no vuelve en la respuesta")
  }
  assertEquals(reg.hashes.length, 0)
})

Deno.test("error al guardar: 500 sin detalles y sin auditar", async () => {
  const { handler, reg } = armar({ guardarPin: () => Promise.resolve({ error: { code: "08006", message: "caida" } }) })
  const res = await handler(pedido({ club_id: CLUB, user_id: JUAN, pin: "583920" }))
  assertEquals(res.status, 500)
  assertFalse(JSON.stringify(await res.json()).includes("caida"))
  assertEquals(reg.auditorias.length, 0)
})

Deno.test("metodo y CORS", async () => {
  const { handler } = armar()
  assertEquals((await handler(pedido(null, "token-ana", "GET"))).status, 405)
  const opt = await handler(new Request("http://localhost/admin-reset-pin", { method: "OPTIONS" }))
  assertEquals(opt.status, 204)
})

Deno.test("validacion: campos exactos, ids UUID, nada de extras", () => {
  assert(validarCambioPin({ club_id: CLUB, user_id: JUAN, pin: "583920" }).ok)
  assert(validarCambioPin({ club_id: CLUB, user_id: JUAN, pin: "58392017" }).ok)
  const extra = validarCambioPin({ club_id: CLUB, user_id: JUAN, pin: "583920", pin_hash: "x", role: "club_admin" })
  assertFalse(extra.ok)
  assertFalse(validarCambioPin({ club_id: "x", user_id: JUAN, pin: "583920" }).ok)
  assertFalse(validarCambioPin({ club_id: CLUB, user_id: "x", pin: "583920" }).ok)
  assertFalse(validarCambioPin({ club_id: CLUB, user_id: JUAN, pin: 583920 }).ok)
  assertFalse(validarCambioPin([]).ok)
})
