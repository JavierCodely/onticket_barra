import { assert, assertEquals } from "jsr:@std/assert@1.0.13"
import { crearHandler, type Dependencias, type Persona } from "./handler.ts"
import { validarEdicion } from "./validar.ts"

const CLUB = "c0000000-0000-0000-0000-00000000000a"
const OTRO_CLUB = "c0000000-0000-0000-0000-00000000000b"
const JUAN = "30000000-0000-0000-0000-000000000001"
const LOLA = "30000000-0000-0000-0000-000000000002"
const ENCARGADO = "30000000-0000-0000-0000-000000000004"
const OLGA = "30000000-0000-0000-0000-0000000000d1"
const RITA = "30000000-0000-0000-0000-0000000000e1"
const MARTA = "30000000-0000-0000-0000-0000000000f1"
const PAULA = "30000000-0000-0000-0000-0000000000f2"

const PERSONAS: Record<string, Persona> = {
  [JUAN]: { id: JUAN, full_name: "Juan", role: "cashier", active: true, username: "juan", email: null, auth_user_id: null },
  [LOLA]: { id: LOLA, full_name: "Lola", role: "cashier_rrpp", active: true, username: "lola", email: null, auth_user_id: null },
  [ENCARGADO]: {
    id: ENCARGADO,
    full_name: "Encargado",
    role: "club_admin",
    active: true,
    username: null,
    email: "enc@test.com",
    auth_user_id: "auth-encargado",
  },
  [OLGA]: {
    id: OLGA,
    full_name: "Olga",
    role: "cashier_online",
    active: true,
    username: null,
    email: "olga@test.com",
    auth_user_id: "auth-olga",
  },
  [RITA]: {
    id: RITA,
    full_name: "Rita",
    role: "cashier_online_rrpp",
    active: true,
    username: null,
    email: "rita@test.com",
    auth_user_id: "auth-rita",
  },
  [MARTA]: {
    id: MARTA,
    full_name: "Marta",
    role: "cashier_mobile",
    active: true,
    username: null,
    email: "marta@test.com",
    auth_user_id: "auth-marta",
  },
  [PAULA]: {
    id: PAULA,
    full_name: "Paula",
    role: "orders",
    active: true,
    username: null,
    email: "paula@test.com",
    auth_user_id: "auth-paula",
  },
}

function armar(cambios: Partial<Dependencias> = {}) {
  const reg = { updates: [] as unknown[], auditorias: [] as Record<string, unknown>[] }
  const deps: Dependencias = {
    usuarioDelToken: (token) =>
      Promise.resolve(token === "token-ana" ? "auth-ana" : token === "token-enc" ? "auth-encargado" : null),
    puedeGestionarClub: (_t, clubId) => Promise.resolve(clubId === CLUB),
    actorDelLlamante: () => Promise.resolve({ actor_type: "platform_admin", actor_id: "admin-ana" }),
    obtenerPersona: (clubId, userId) => Promise.resolve(clubId === CLUB ? (PERSONAS[userId] ?? null) : null),
    actualizarPersona: (_c, userId, c) => {
      reg.updates.push({ userId, ...c })
      return Promise.resolve({ ...PERSONAS[userId], ...c })
    },
    auditar: (e) => {
      reg.auditorias.push(e)
      return Promise.resolve({})
    },
    ...cambios,
  }
  return { handler: crearHandler(deps), reg }
}

function pedido(cuerpo: unknown, token: string | null = "token-ana") {
  const headers: Record<string, string> = { "Content-Type": "application/json" }
  if (token) headers.Authorization = `Bearer ${token}`
  return new Request("http://localhost/admin-update-user", { method: "POST", headers, body: JSON.stringify(cuerpo) })
}

Deno.test("edita nombre y rol de un cajero, solo lo que cambia, y audita", async () => {
  const { handler, reg } = armar()
  const res = await handler(pedido({ club_id: CLUB, user_id: JUAN, full_name: " Juan Perez ", role: "bartender", active: true }))
  assertEquals(res.status, 200)
  assertEquals(await res.json(), {
    id: JUAN, full_name: "Juan Perez", role: "bartender", active: true, username: "juan", email: null,
  })
  // active no cambio: no se manda
  assertEquals(reg.updates, [{ userId: JUAN, full_name: "Juan Perez", role: "bartender" }])
  assertEquals(reg.auditorias.length, 1)
  assertEquals(reg.auditorias[0].action, "user.updated")
  assertEquals(reg.auditorias[0].details, {
    full_name: { from: "Juan", to: "Juan Perez" },
    role: { from: "cashier", to: "bartender" },
  })
})

Deno.test("desactivar y reactivar", async () => {
  const { handler, reg } = armar()
  const res = await handler(pedido({ club_id: CLUB, user_id: JUAN, active: false }))
  assertEquals(res.status, 200)
  assertEquals((await res.json()).active, false)
  assertEquals(reg.updates, [{ userId: JUAN, active: false }])
})

Deno.test("sin cambios reales no escribe ni audita", async () => {
  const { handler, reg } = armar()
  const res = await handler(pedido({ club_id: CLUB, user_id: JUAN, full_name: "Juan" }))
  assertEquals(res.status, 200)
  assertEquals(reg.updates, [])
  assertEquals(reg.auditorias, [])
})

Deno.test("el rol de un encargado no se cambia", async () => {
  const { handler, reg } = armar()
  const res = await handler(pedido({ club_id: CLUB, user_id: ENCARGADO, role: "cashier" }))
  assertEquals(res.status, 400)
  assertEquals(reg.updates, [])
})

Deno.test("el rol de una Caja online no se cambia (ni a cajero ni a barra)", async () => {
  const { handler, reg } = armar()
  for (const role of ["cashier", "bartender"]) {
    const res = await handler(pedido({ club_id: CLUB, user_id: OLGA, role }))
    assertEquals(res.status, 400)
  }
  assertEquals(reg.updates, [])
  const nombre = await handler(pedido({ club_id: CLUB, user_id: OLGA, full_name: "Olga B" }))
  assertEquals(nombre.status, 200, "el nombre si se cambia")
})

Deno.test("el rol de una Caja online RRPP no se cambia", async () => {
  const { handler, reg } = armar()
  for (const role of ["cashier", "cashier_rrpp", "bartender"]) {
    assertEquals((await handler(pedido({ club_id: CLUB, user_id: RITA, role }))).status, 400)
  }
  assertEquals(reg.updates, [])
})

Deno.test("el rol de un Cajero Movil y de Pedidos no se cambia", async () => {
  const { handler, reg } = armar()
  for (const user_id of [MARTA, PAULA]) {
    for (const role of ["cashier", "bartender"]) {
      assertEquals((await handler(pedido({ club_id: CLUB, user_id, role }))).status, 400)
    }
  }
  assertEquals(reg.updates, [])
  assertEquals((await handler(pedido({ club_id: CLUB, user_id: MARTA, active: false }))).status, 200, "se desactiva")
})

Deno.test("nadie se desactiva a si mismo", async () => {
  const { handler, reg } = armar()
  const res = await handler(pedido({ club_id: CLUB, user_id: ENCARGADO, active: false }, "token-enc"))
  assertEquals(res.status, 400)
  assertEquals(reg.updates, [])
  // pero si puede cambiarse el nombre
  const ok = await handler(pedido({ club_id: CLUB, user_id: ENCARGADO, full_name: "Encargada" }, "token-enc"))
  assertEquals(ok.status, 200)
})

Deno.test("sin sesion 401, club ajeno 403, persona de otro club 404", async () => {
  const { handler, reg } = armar()
  assertEquals((await handler(pedido({ club_id: CLUB, user_id: JUAN, active: false }, null))).status, 401)
  assertEquals((await handler(pedido({ club_id: CLUB, user_id: JUAN, active: false }, "token-falso"))).status, 401)
  assertEquals((await handler(pedido({ club_id: OTRO_CLUB, user_id: JUAN, active: false }))).status, 403)
  const ajena = armar({ puedeGestionarClub: () => Promise.resolve(true) })
  assertEquals(
    (await ajena.handler(pedido({ club_id: OTRO_CLUB, user_id: JUAN, active: false }))).status,
    404,
    "la persona no es de ese club",
  )
  assertEquals(reg.updates, [])
})

Deno.test("no acepta campos extra (pin, pin_hash, username, club)", async () => {
  const { handler, reg } = armar()
  for (const extra of [{ pin: "482913" }, { pin_hash: "x" }, { username: "otro" }, { auth_user_id: "x" }]) {
    const res = await handler(pedido({ club_id: CLUB, user_id: JUAN, ...extra }))
    assertEquals(res.status, 400)
  }
  assertEquals(reg.updates, [])
})

Deno.test("error de la base: 400 si es regla, 500 si no; sin filtrar detalles", async () => {
  const regla = armar({ actualizarPersona: () => Promise.resolve({ error: { code: "23514", message: "detalle interno" } }) })
  const r1 = await regla.handler(pedido({ club_id: CLUB, user_id: JUAN, full_name: "X" }))
  assertEquals(r1.status, 400)
  assert(!(await r1.text()).includes("detalle interno"))
  const caida = armar({ actualizarPersona: () => Promise.resolve({ error: { code: "XX000", message: "caida" } }) })
  assertEquals((await caida.handler(pedido({ club_id: CLUB, user_id: JUAN, full_name: "X" }))).status, 500)
})

Deno.test("validacion", () => {
  assertEquals(validarEdicion({ club_id: CLUB, user_id: JUAN }).ok, false) // nada que cambiar
  assertEquals(validarEdicion({ club_id: CLUB, user_id: JUAN, role: "club_admin" }).ok, false)
  assertEquals(validarEdicion({ club_id: CLUB, user_id: JUAN, active: "no" }).ok, false)
  assertEquals(validarEdicion({ club_id: CLUB, user_id: JUAN, full_name: "  " }).ok, false)
  assertEquals(validarEdicion({ club_id: "x", user_id: JUAN, full_name: "Ok" }).ok, false)
  assertEquals(validarEdicion([]).ok, false)
})

Deno.test("cajero -> cajaRRPP: cambia el rol y audita antes y despues", async () => {
  const { handler, reg } = armar()
  const res = await handler(pedido({ club_id: CLUB, user_id: JUAN, role: "cashier_rrpp" }))
  assertEquals(res.status, 200)
  assertEquals((await res.json()).role, "cashier_rrpp")
  assertEquals(reg.updates, [{ userId: JUAN, role: "cashier_rrpp" }])
  assertEquals(reg.auditorias.length, 1)
  assertEquals(reg.auditorias[0].action, "user.updated")
  assertEquals(reg.auditorias[0].entity_id, JUAN)
  assertEquals(reg.auditorias[0].details, { role: { from: "cashier", to: "cashier_rrpp" } })
})

Deno.test("cajaRRPP -> cajero (vuelta) y cajaRRPP -> barra", async () => {
  for (const destino of ["cashier", "bartender"]) {
    const { handler, reg } = armar()
    const res = await handler(pedido({ club_id: CLUB, user_id: LOLA, role: destino }))
    assertEquals(res.status, 200)
    assertEquals((await res.json()).role, destino)
    assertEquals(reg.updates, [{ userId: LOLA, role: destino }])
    assertEquals(reg.auditorias[0].details, { role: { from: "cashier_rrpp", to: destino } })
  }
})

Deno.test("cajaRRPP -> cajaRRPP no escribe ni audita", async () => {
  const { handler, reg } = armar()
  const res = await handler(pedido({ club_id: CLUB, user_id: LOLA, role: "cashier_rrpp" }))
  assertEquals(res.status, 200)
  assertEquals(reg.updates, [])
  assertEquals(reg.auditorias, [])
})

Deno.test("cajaRRPP -> encargado (club_admin) se rechaza con 400 sin tocar la base", async () => {
  const { handler, reg } = armar()
  const res = await handler(pedido({ club_id: CLUB, user_id: LOLA, role: "club_admin" }))
  assertEquals(res.status, 400)
  const cuerpo = await res.json()
  assertEquals(cuerpo.errores.role, "Rol invalido: solo cashier, cashier_rrpp o bartender.")
  assertEquals(reg.updates, [])
  assertEquals(reg.auditorias, [])
})

Deno.test("el rol de un encargado tampoco pasa a cajaRRPP", async () => {
  const { handler, reg } = armar()
  const res = await handler(pedido({ club_id: CLUB, user_id: ENCARGADO, role: "cashier_rrpp" }))
  assertEquals(res.status, 400)
  assertEquals(reg.updates, [])
})

Deno.test("cambiar a cajaRRPP en un club ajeno: 403", async () => {
  const { handler, reg } = armar()
  const res = await handler(pedido({ club_id: OTRO_CLUB, user_id: JUAN, role: "cashier_rrpp" }))
  assertEquals(res.status, 403)
  assertEquals(reg.updates, [])
})
