import { assert, assertEquals } from "jsr:@std/assert@1.0.13"
import { crearHandler, type Actor, type Dependencias, type Persona } from "./handler.ts"

const CLUB = "c0000000-0000-0000-0000-00000000000a"
const OTRO_CLUB = "c0000000-0000-0000-0000-00000000000b"
const PEDIDOS = "30000000-0000-0000-0000-000000000001"
const CAJERO = "30000000-0000-0000-0000-000000000002"
const ENCARGADO = "30000000-0000-0000-0000-000000000003"
const SIN_CUENTA = "30000000-0000-0000-0000-000000000004"
const CLAVE = "Noche-2026!"

const PERSONAS: Record<string, Persona> = {
  [PEDIDOS]: { id: PEDIDOS, role: "orders", auth_user_id: "auth-pedidos" },
  [CAJERO]: { id: CAJERO, role: "cashier", auth_user_id: null },
  [ENCARGADO]: { id: ENCARGADO, role: "club_admin", auth_user_id: "auth-encargado" },
  [SIN_CUENTA]: { id: SIN_CUENTA, role: "cashier_mobile", auth_user_id: null },
}

function armar(cambios: Partial<Dependencias> = {}, actor: Actor = { actor_type: "platform_admin", actor_id: "admin-ana" }) {
  const reg = { cambios: [] as { authUserId: string; password: string }[], auditorias: [] as Record<string, unknown>[] }
  const deps: Dependencias = {
    usuarioDelToken: (t) => Promise.resolve(t === "token-ana" ? "auth-ana" : null),
    puedeGestionarClub: (_t, clubId) => Promise.resolve(clubId === CLUB),
    actorDelLlamante: () => Promise.resolve(actor),
    obtenerPersona: (clubId, userId) => Promise.resolve(clubId === CLUB ? (PERSONAS[userId] ?? null) : null),
    cambiarPassword: (authUserId, password) => {
      reg.cambios.push({ authUserId, password })
      return Promise.resolve({})
    },
    auditar: (e) => {
      reg.auditorias.push(e)
      return Promise.resolve({})
    },
    ...cambios,
  }
  return { handler: crearHandler(deps), reg }
}

function pedido(cuerpo: unknown, token: string | null = "token-ana", metodo = "POST") {
  const headers: Record<string, string> = { "Content-Type": "application/json" }
  if (token) headers.Authorization = `Bearer ${token}`
  return new Request("http://localhost/admin-reset-password", {
    method: metodo,
    headers,
    body: metodo === "POST" ? JSON.stringify(cuerpo) : undefined,
  })
}

Deno.test("cambia la contrasena en Auth y audita sin la contrasena", async () => {
  const { handler, reg } = armar()
  const res = await handler(pedido({ club_id: CLUB, user_id: PEDIDOS, password: CLAVE }))
  assertEquals(res.status, 200)
  const texto = await res.text()
  assertEquals(JSON.parse(texto), { ok: true })
  assert(!texto.includes(CLAVE), "la respuesta no trae la contrasena")
  assertEquals(reg.cambios, [{ authUserId: "auth-pedidos", password: CLAVE }])
  assertEquals(reg.auditorias, [{
    club_id: CLUB,
    actor_type: "platform_admin",
    actor_id: "admin-ana",
    action: "user.password_reset",
    entity_type: "user",
    entity_id: PEDIDOS,
    details: {},
  }])
  assert(!JSON.stringify(reg.auditorias).includes(CLAVE), "la auditoria no trae la contrasena")
})

Deno.test("sin sesion o con sesion invalida: 401 y no cambia nada", async () => {
  const { handler, reg } = armar()
  assertEquals((await handler(pedido({ club_id: CLUB, user_id: PEDIDOS, password: CLAVE }, null))).status, 401)
  assertEquals((await handler(pedido({ club_id: CLUB, user_id: PEDIDOS, password: CLAVE }, "otro"))).status, 401)
  assertEquals(reg.cambios.length, 0)
})

Deno.test("club ajeno: 403; persona de otro club: 404", async () => {
  const { handler, reg } = armar()
  assertEquals((await handler(pedido({ club_id: OTRO_CLUB, user_id: PEDIDOS, password: CLAVE }))).status, 403)
  const sinActor = armar({ actorDelLlamante: () => Promise.resolve(null) })
  assertEquals((await sinActor.handler(pedido({ club_id: CLUB, user_id: PEDIDOS, password: CLAVE }))).status, 403)
  assertEquals(
    (await handler(pedido({ club_id: CLUB, user_id: "30000000-0000-0000-0000-0000000000ff", password: CLAVE }))).status,
    404,
  )
  assertEquals(reg.cambios.length + sinActor.reg.cambios.length, 0)
})

Deno.test("quien entra con PIN o no tiene cuenta de email: 400", async () => {
  const { handler, reg } = armar()
  for (const id of [CAJERO, SIN_CUENTA]) {
    const res = await handler(pedido({ club_id: CLUB, user_id: id, password: CLAVE }))
    assertEquals(res.status, 400)
  }
  assertEquals(reg.cambios.length, 0)
})

Deno.test("un encargado no cambia la de otro encargado; el administrador si", async () => {
  const encargado = armar({}, { actor_type: "user", actor_id: "otro-encargado" })
  const res = await encargado.handler(pedido({ club_id: CLUB, user_id: ENCARGADO, password: CLAVE }))
  assertEquals(res.status, 403)
  assertEquals(encargado.reg.cambios.length, 0)
  // El encargado si cambia la de Pedidos
  assertEquals((await encargado.handler(pedido({ club_id: CLUB, user_id: PEDIDOS, password: CLAVE }))).status, 200)
  const admin = armar()
  assertEquals((await admin.handler(pedido({ club_id: CLUB, user_id: ENCARGADO, password: CLAVE }))).status, 200)
})

Deno.test("datos invalidos: 400 sin tocar Auth", async () => {
  const { handler, reg } = armar()
  const res = await handler(pedido({ club_id: CLUB, user_id: PEDIDOS, password: "12345678" }))
  assertEquals(res.status, 400)
  assertEquals((await res.json()).code, "invalido")
  assertEquals(reg.cambios.length, 0)
})

Deno.test("Auth la rechaza por debil o filtrada: 400; otro error: 500 sin detalles ni auditoria", async () => {
  const debil = armar({ cambiarPassword: () => Promise.resolve({ error: { code: "weak_password", message: "", debil: true } }) })
  const r1 = await debil.handler(pedido({ club_id: CLUB, user_id: PEDIDOS, password: CLAVE }))
  assertEquals(r1.status, 400)
  assertEquals(debil.reg.auditorias.length, 0)
  const caido = armar({ cambiarPassword: () => Promise.resolve({ error: { code: "500", message: "detalle interno" } }) })
  const r2 = await caido.handler(pedido({ club_id: CLUB, user_id: PEDIDOS, password: CLAVE }))
  assertEquals(r2.status, 500)
  assert(!(await r2.text()).includes("detalle interno"))
  assertEquals(caido.reg.auditorias.length, 0)
})

Deno.test("solo POST; OPTIONS responde CORS", async () => {
  const { handler } = armar()
  assertEquals((await handler(pedido(null, "token-ana", "GET"))).status, 405)
  assertEquals((await handler(pedido(null, "token-ana", "OPTIONS"))).status, 204)
})
