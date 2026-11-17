import { assert, assertEquals, assertFalse } from "jsr:@std/assert@1.0.13"
import bcrypt from "npm:bcryptjs@2.4.3"
import { cargarLlaveJwt, firmarToken, generarJwkPrivado, verificarToken } from "../_shared/jwt_pos.ts"
import { crearHandler, type Dependencias, type LlavePrivada, type Persona } from "./handler.ts"

const CLUB = "c0000000-0000-0000-0000-00000000000a"
const CAJA = "20000000-0000-0000-0000-000000000001"
const BARRA = "10000000-0000-0000-0000-00000000000a"
const PIN = "482913"
const HASH = bcrypt.hashSync(PIN, 4)
const AHORA = new Date("2026-11-16T23:00:00Z")
const llaveJwt = await cargarLlaveJwt(JSON.stringify(await generarJwkPrivado("prueba")))

function persona(cambios: Partial<Persona> = {}): Persona {
  return {
    id: "30000000-0000-0000-0000-000000000001",
    club_id: CLUB,
    club_name: "Club A",
    full_name: "Juan",
    role: "cashier",
    active: true,
    pin_hash: HASH,
    locked_until: null,
    cash_register_id: CAJA,
    location_id: null,
    ...cambios,
  }
}

const PEDRO = persona({
  id: "30000000-0000-0000-0000-000000000003",
  full_name: "Pedro",
  role: "bartender",
  cash_register_id: null,
  location_id: BARRA,
})

type Registro = {
  pasos: string[]
  intentos: { userId: string; acierto: boolean }[]
  llavesAseguradas: unknown[][]
  comparaciones: string[]
  logs: unknown[][]
}

function armar(encontrada: Persona | null, cambios: Partial<Dependencias> = {}) {
  const reg: Registro = { pasos: [], intentos: [], llavesAseguradas: [], comparaciones: [], logs: [] }
  const llaves: LlavePrivada[] = encontrada?.role === "bartender"
    ? [{ key_id: "k-barra", purpose: "bar_encryption", algorithm: "X25519", cash_register_id: null, private_key: "PRIV-BARRA", active: true }]
    : [{ key_id: "k-caja", purpose: "register_signing", algorithm: "Ed25519", cash_register_id: CAJA, private_key: "PRIV-CAJA", active: true }]
  const deps: Dependencias = {
    buscarPersona: () => Promise.resolve(encontrada),
    compararPin: (pin, hash) => {
      reg.pasos.push("comparar")
      reg.comparaciones.push(hash)
      return bcrypt.compare(pin, hash)
    },
    reservarIntento: () => {
      reg.pasos.push("reservar")
      return Promise.resolve(null)
    },
    registrarIntento: (userId, acierto) => {
      reg.pasos.push(acierto ? "acierto" : "fallo")
      reg.intentos.push({ userId, acierto })
      return Promise.resolve(null)
    },
    asegurarLlave: (...args) => {
      reg.llavesAseguradas.push(args)
      return Promise.resolve()
    },
    llavesPrivadas: () => Promise.resolve(llaves),
    firmarToken: (claims) => firmarToken(llaveJwt, claims, "onticket-powersync", AHORA),
    jwks: () => Promise.resolve(llaveJwt.jwks),
    hashSenuelo: bcrypt.hashSync("nadie-lo-sabe", 4),
    ahora: () => AHORA,
    ...cambios,
  }
  return { handler: crearHandler(deps), reg }
}

function login(cuerpo: unknown, metodo = "POST") {
  return new Request("http://localhost/pos-login", {
    method: metodo,
    headers: { "Content-Type": "application/json" },
    body: metodo === "POST" ? (typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo)) : undefined,
  })
}

const PEDIDO = { club: "club-a", usuario: "juan", pin: PIN }

// Captura console.* durante fn: nada del PIN ni de las llaves se loguea.
async function sinLogs<T>(fn: () => Promise<T>): Promise<{ r: T; logs: string }> {
  const originales = { log: console.log, error: console.error, warn: console.warn, info: console.info }
  const salida: string[] = []
  for (const k of Object.keys(originales) as (keyof typeof originales)[]) {
    console[k] = (...a: unknown[]) => salida.push(a.map(String).join(" "))
  }
  try {
    return { r: await fn(), logs: salida.join("\n") }
  } finally {
    Object.assign(console, originales)
  }
}

Deno.test("cajero: token con su caja, llave de firma de su caja, intento correcto registrado", async () => {
  const { handler, reg } = armar(persona())
  const { r: res, logs } = await sinLogs(() => handler(login(PEDIDO)))
  assertEquals(res.status, 200)
  assertEquals(res.headers.get("Cache-Control"), "no-store")
  const cuerpo = await res.json()
  assertEquals(cuerpo.persona, { id: persona().id, full_name: "Juan", role: "cashier" })
  assertEquals(cuerpo.cash_register_id, CAJA)
  assertEquals(cuerpo.location_id, null)
  assertEquals(cuerpo.llaves_qr.map((l: LlavePrivada) => l.key_id), ["k-caja"])
  assertEquals(reg.intentos, [{ userId: persona().id, acierto: true }])
  assertEquals(reg.llavesAseguradas, [[CLUB, "register_signing", CAJA, persona().id]])
  const claims = await verificarToken(llaveJwt, cuerpo.token, "onticket-powersync", AHORA)
  assertEquals(claims, { user_id: persona().id, club_id: CLUB, role: "cashier", cash_register_id: CAJA })
  assertEquals(new Date(cuerpo.expira).getTime() - AHORA.getTime(), 3600 * 1000, "vence en 1 hora")
  const texto = JSON.stringify(cuerpo)
  assertFalse(texto.includes(PIN) || texto.includes(HASH), "ni el PIN ni su hash en la respuesta")
  assertFalse(logs.includes(PIN) || logs.includes("PRIV-"), "nada sensible en los logs")
})

Deno.test("cajaRRPP entra igual que un cajero", async () => {
  const { handler } = armar(persona({ role: "cashier_rrpp" }))
  const res = await handler(login(PEDIDO))
  assertEquals(res.status, 200)
  assertEquals((await res.json()).persona.role, "cashier_rrpp")
})

Deno.test("bartender: token con su barra y solo llaves de barra", async () => {
  const { handler, reg } = armar(PEDRO)
  const res = await handler(login({ ...PEDIDO, usuario: "pedro" }))
  assertEquals(res.status, 200)
  const cuerpo = await res.json()
  assertEquals(cuerpo.location_id, BARRA)
  assertEquals(cuerpo.cash_register_id, null)
  assertEquals(cuerpo.llaves_qr.map((l: LlavePrivada) => l.purpose), ["bar_encryption"])
  assertEquals(reg.llavesAseguradas, [[CLUB, "bar_encryption", null, PEDRO.id]])
  const claims = await verificarToken(llaveJwt, cuerpo.token, "onticket-powersync", AHORA)
  assertEquals(claims?.location_id, BARRA)
  assertEquals(claims?.role, "bartender")
})

Deno.test("sin barra o sin caja asignada: 403 y no se generan llaves", async () => {
  for (const p of [PEDRO, persona()]) {
    const sin = { ...p, location_id: null, cash_register_id: null }
    const { handler, reg } = armar(sin)
    const res = await handler(login(PEDIDO))
    assertEquals(res.status, 403)
    assertEquals((await res.json()).code, "sin_asignacion")
    assertEquals(reg.llavesAseguradas.length, 0)
  }
})

Deno.test("PIN incorrecto: 401, cuenta el intento, no hay token", async () => {
  const { handler, reg } = armar(persona())
  const res = await handler(login({ ...PEDIDO, pin: "999999" }))
  assertEquals(res.status, 401)
  const cuerpo = await res.json()
  assertEquals(cuerpo.code, "credenciales")
  assertEquals(cuerpo.token, undefined)
  assertEquals(reg.intentos, [{ userId: persona().id, acierto: false }])
})

Deno.test("el quinto fallo bloquea: 423 con la hora", async () => {
  const hasta = new Date(AHORA.getTime() + 15 * 60 * 1000)
  const { handler } = armar(persona(), { registrarIntento: () => Promise.resolve(hasta) })
  const res = await handler(login({ ...PEDIDO, pin: "999999" }))
  assertEquals(res.status, 423)
  assertEquals((await res.json()).hasta, hasta.toISOString())
})

Deno.test("bloqueado: 423 aunque el PIN sea correcto, sin comparar ni contar", async () => {
  const hasta = new Date(AHORA.getTime() + 60_000)
  const { handler, reg } = armar(persona({ locked_until: hasta }))
  const res = await handler(login(PEDIDO))
  assertEquals(res.status, 423)
  assertEquals(reg.intentos.length, 0)
  assertEquals(reg.comparaciones.length, 0)
})

Deno.test("el intento se reserva ANTES de comparar el PIN (pedidos simultaneos)", async () => {
  const { handler, reg } = armar(persona())
  assertEquals((await handler(login({ ...PEDIDO, pin: "999999" }))).status, 401)
  assertEquals(reg.pasos, ["reservar", "comparar", "fallo"])
})

Deno.test("la reserva encuentra el bloqueo (lo puso otro pedido): 423 sin comparar el PIN", async () => {
  const hasta = new Date(AHORA.getTime() + 15 * 60 * 1000)
  const { handler, reg } = armar(persona(), { reservarIntento: () => Promise.resolve(hasta) })
  const res = await handler(login(PEDIDO))
  assertEquals(res.status, 423)
  assertEquals((await res.json()).hasta, hasta.toISOString())
  assertEquals(reg.comparaciones.length, 0, "no compara: el PIN correcto no sirve mientras esta bloqueado")
  assertEquals(reg.intentos.length, 0)
})

Deno.test("bloqueo vencido: entra", async () => {
  const { handler } = armar(persona({ locked_until: new Date(AHORA.getTime() - 1000) }))
  assertEquals((await handler(login(PEDIDO))).status, 200)
})

Deno.test("usuario inexistente, inactivo, encargado o sin PIN: la misma respuesta 401 y se compara el señuelo", async () => {
  const casos: (Persona | null)[] = [
    null,
    persona({ active: false }),
    persona({ role: "club_admin", pin_hash: null }),
    persona({ role: "club_admin" }),
    persona({ pin_hash: null }),
  ]
  for (const caso of casos) {
    const { handler, reg } = armar(caso)
    const res = await handler(login(PEDIDO))
    assertEquals(res.status, 401)
    assertEquals(await res.json(), { error: "Club, usuario o PIN incorrectos.", code: "credenciales" })
    assertEquals(reg.comparaciones.length, 1, "compara contra el señuelo para tardar lo mismo")
    assertEquals(reg.intentos.length, 0)
  }
})

Deno.test("datos invalidos: 400 sin buscar a nadie", async () => {
  let buscadas = 0
  const { handler } = armar(persona(), {
    buscarPersona: () => {
      buscadas++
      return Promise.resolve(persona())
    },
  })
  for (const cuerpo of [{ ...PEDIDO, pin: "12" }, { ...PEDIDO, club: "Club A!" }, { ...PEDIDO, usuario: "" }, "no json", []]) {
    assertEquals((await handler(login(cuerpo))).status, 400)
  }
  assertEquals(buscadas, 0)
})

Deno.test("GET devuelve el JWKS sin la parte privada", async () => {
  const { handler } = armar(persona())
  const res = await handler(login(null, "GET"))
  assertEquals(res.status, 200)
  const jwks = await res.json()
  assertEquals(jwks.keys.length, 1)
  assertEquals(jwks.keys[0].kid, "prueba")
  for (const campo of ["d", "p", "q", "dp", "dq", "qi"]) assert(!(campo in jwks.keys[0]), `JWKS con ${campo}`)
})

Deno.test("otros metodos: 405; OPTIONS: 204", async () => {
  const { handler } = armar(persona())
  assertEquals((await handler(new Request("http://localhost/pos-login", { method: "DELETE" }))).status, 405)
  assertEquals((await handler(new Request("http://localhost/pos-login", { method: "OPTIONS" }))).status, 204)
})

// En Supabase, crear la llave de barra tiraba "NotSupportedError" y la
// funcion se caia sin CORS: el navegador lo veia como "Sin conexion".
Deno.test("una falla inesperada responde 500 con CORS, sin detalles ni secretos", async () => {
  const { handler } = armar(persona(), {
    asegurarLlave: () => Promise.reject(new DOMException("Not implemented", "NotSupportedError")),
  })
  const { r: res, logs } = await sinLogs(() => handler(login(PEDIDO)))
  assertEquals(res.status, 500)
  assertEquals(res.headers.get("Access-Control-Allow-Origin"), "*")
  const cuerpo = await res.json()
  assertEquals(cuerpo.code, "error_interno")
  assertFalse(JSON.stringify(cuerpo).includes("Not implemented"))
  assertFalse(logs.includes(PIN), "el PIN no se loguea")
})
