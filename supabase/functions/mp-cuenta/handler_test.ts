import { assertEquals } from "jsr:@std/assert@1.0.13"
import { type ClienteMP, type DatosSucursal, ErrorMP, type SucursalMP } from "../_shared/mercadopago.ts"
import { codigoCajaMp, codigoMp, crearHandler, type Dependencias, sucursalAUsar, validarSucursal } from "./handler.ts"
import type { Actor } from "./consultas.ts"

const CLUB = "c0000000-0000-0000-0000-00000000000a"
const TOKEN = "APP_USR-1111111111111111-111111-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-123"
const SECRETO = "secretowebhook1234567890"

function armar(
  cuenta: ClienteMP["cuenta"] = () => Promise.resolve({ id: "123456", nickname: "CLUBA", siteId: "MLA", esPrueba: false }),
) {
  const instaladas: unknown[] = []
  const deps: Dependencias = {
    usuarioDelToken: (t) => Promise.resolve(t === "sesion" ? "auth-ana" : null),
    actor: (_a, club) => Promise.resolve(club === CLUB ? { tipo: "platform_admin", id: "a1" } : null),
    mp: () => ({ cuenta, cajaExiste: (id: string) => Promise.resolve(id === "CAJA1") }) as unknown as ClienteMP,
    instalar: (club, c, token, secreto, actor) => {
      instaladas.push({ club, c, token, secreto, actor })
      return Promise.resolve("cuenta-1")
    },
    desconectar: () => Promise.resolve(true),
    tokenDelClub: () => Promise.resolve(TOKEN),
    caja: () => Promise.resolve(null),
    urlWebhook: (club) => `https://x.supabase.co/functions/v1/mp-webhook?club=${club}`,
  }
  return { h: crearHandler(deps), instaladas }
}

const pedir = (h: (r: Request) => Promise<Response>, cuerpo: unknown, token = "sesion") =>
  h(new Request("http://x", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(cuerpo) }))

Deno.test("conectar: valida el token en Mercado Pago y guarda; nunca devuelve secretos", async () => {
  const { h, instaladas } = armar()
  const res = await pedir(h, { club_id: CLUB, accion: "conectar", access_token: TOKEN, webhook_secret: SECRETO })
  assertEquals(res.status, 200)
  const texto = await res.text()
  assertEquals(texto.includes(TOKEN) || texto.includes(SECRETO), false)
  const cuerpo = JSON.parse(texto)
  assertEquals(cuerpo.cuenta, { collector_id: "123456", nickname: "CLUBA", live_mode: true })
  assertEquals(cuerpo.webhook_url, `https://x.supabase.co/functions/v1/mp-webhook?club=${CLUB}`)
  assertEquals(instaladas.length, 1)
})

Deno.test("conectar: una cuenta de prueba segun Mercado Pago queda en prueba aunque digan produccion (M2)", async () => {
  const { h, instaladas } = armar(() => Promise.resolve({ id: "777", nickname: "TESTUSER", siteId: "MLA", esPrueba: true }))
  const res = await pedir(h, { club_id: CLUB, accion: "conectar", access_token: TOKEN, webhook_secret: SECRETO, prueba: false })
  assertEquals(res.status, 200)
  assertEquals((await res.json()).cuenta.live_mode, false)
  assertEquals((instaladas[0] as { c: { liveMode: boolean } }).c.liveMode, false)
})

Deno.test("conectar: credenciales de prueba (APP_USR- o TEST-) se guardan como prueba", async () => {
  for (const [token, prueba] of [[TOKEN, true], ["TEST-1111111111111111-111111-aaaaaaaaaaaaaaaaaaaaaaaa-1", false]] as const) {
    const { h, instaladas } = armar()
    const res = await pedir(h, { club_id: CLUB, accion: "conectar", access_token: token, webhook_secret: SECRETO, prueba })
    assertEquals((await res.json()).cuenta.live_mode, false)
    assertEquals((instaladas[0] as { c: { liveMode: boolean } }).c.liveMode, false)
  }
  const { h } = armar()
  const malo = { club_id: CLUB, accion: "conectar", access_token: TOKEN, webhook_secret: SECRETO, prueba: "si" }
  assertEquals((await pedir(h, malo)).status, 400)
})

Deno.test("conectar: sin sesion 401, club ajeno 403, formato 400, token rechazado 400, otro pais 400, MP caido 502", async () => {
  const datos = { club_id: CLUB, accion: "conectar", access_token: TOKEN, webhook_secret: SECRETO }
  assertEquals((await pedir(armar().h, datos, "otro")).status, 401)
  assertEquals((await pedir(armar().h, { ...datos, club_id: "c0000000-0000-0000-0000-00000000000b" })).status, 403)
  assertEquals((await pedir(armar().h, { ...datos, access_token: "abc" })).status, 400)
  assertEquals((await pedir(armar().h, { ...datos, webhook_secret: "corto" })).status, 400)
  const rechazado = armar(() => Promise.reject(new ErrorMP(401, "unauthorized")))
  assertEquals((await pedir(rechazado.h, datos)).status, 400)
  assertEquals(rechazado.instaladas.length, 0)
  const brasil = armar(() => Promise.resolve({ id: "1", nickname: null, siteId: "MLB", esPrueba: false }))
  assertEquals((await pedir(brasil.h, datos)).status, 400)
  assertEquals(brasil.instaladas.length, 0)
  assertEquals((await pedir(armar(() => Promise.reject(new ErrorMP(0, "x"))).h, datos)).status, 502)
})

Deno.test("desconectar y verificar caja", async () => {
  const { h } = armar()
  assertEquals((await (await pedir(h, { club_id: CLUB, accion: "desconectar" })).json()).desconectada, true)
  assertEquals((await (await pedir(h, { club_id: CLUB, accion: "verificar_caja", external_pos_id: "CAJA1" })).json()).existe, true)
  assertEquals((await (await pedir(h, { club_id: CLUB, accion: "verificar_caja", external_pos_id: "CAJA9" })).json()).existe, false)
  assertEquals((await pedir(h, { club_id: CLUB, accion: "verificar_caja", external_pos_id: "con espacio" })).status, 400)
})

Deno.test("encargado: no conecta ni desconecta (403, no llama a Mercado Pago ni a la base), pero verifica la caja", async () => {
  const instaladas: unknown[] = []
  let desconexiones = 0
  let consultasMP = 0
  const h = crearHandler({
    usuarioDelToken: () => Promise.resolve("auth-encargado"),
    actor: () => Promise.resolve({ tipo: "user", id: "u4" }),
    mp: () => ({
      cuenta: () => (consultasMP++, Promise.resolve({ id: "999", nickname: "PROPIA", siteId: "MLA", esPrueba: false })),
      cajaExiste: () => Promise.resolve(true),
    }) as unknown as ClienteMP,
    instalar: (...a) => (instaladas.push(a), Promise.resolve("x")),
    desconectar: () => (desconexiones++, Promise.resolve(true)),
    tokenDelClub: () => Promise.resolve(TOKEN),
    caja: () => Promise.resolve(null),
    urlWebhook: () => "x",
  })
  const conectar = await pedir(h, { club_id: CLUB, accion: "conectar", access_token: TOKEN, webhook_secret: SECRETO })
  assertEquals(conectar.status, 403)
  assertEquals((await conectar.json()).code, "solo_administrador")
  assertEquals((await pedir(h, { club_id: CLUB, accion: "desconectar" })).status, 403)
  assertEquals([instaladas.length, desconexiones, consultasMP], [0, 0, 0])
  assertEquals((await (await pedir(h, { club_id: CLUB, accion: "verificar_caja", external_pos_id: "CAJA1" })).json()).existe, true)
})

// ---------------------------------------------------------------------
// Sucursal y caja de Mercado Pago desde el panel (sin terminal).
// ---------------------------------------------------------------------
const CAJA = "e0000000-0000-0000-0000-0000000000c1"
const COD_CLUB = "OTC" + "0".repeat(30) + "A"
// Codigo de la caja: su nombre (letras y numeros) + "OT" + 8 del uuid.
const COD_CAJA = "BARRAVIPCAJA1OTE0000000"
const LOCAL = {
  nombre: "Club A",
  calle: "Av. Siempre Viva",
  numero: "742",
  ciudad: "Iguazú",
  provincia: "Misiones",
  latitud: "-26,021917",
  longitud: -54.606702,
}

type Estado = {
  sucursales: SucursalMP[]
  cajas: string[]
  creadas: unknown[]
  cajasCreadas: unknown[]
  error?: ErrorMP
  token?: string | null
}

function armarLocal(e: Partial<Estado> = {}, actor: Actor = { tipo: "user", id: "u4" }) {
  const est: Estado = { sucursales: [], cajas: [], creadas: [], cajasCreadas: [], ...e }
  const cliente = {
    cuenta: () => Promise.resolve({ id: "123456", nickname: "CLUBA", siteId: "MLA", esPrueba: false }),
    cajaExiste: (id: string) => Promise.resolve(est.cajas.includes(id)),
    sucursales: (uid: string) => {
      assertEquals(uid, "123456")
      return Promise.resolve(est.sucursales)
    },
    crearSucursal: (_uid: string, d: DatosSucursal) => {
      if (est.error) return Promise.reject(est.error)
      est.creadas.push(d)
      return Promise.resolve({ id: "900", externalId: d.externalId, nombre: d.nombre, direccion: "Av. Siempre Viva 742" })
    },
    crearCaja: (d: unknown) => {
      if (est.error) return Promise.reject(est.error)
      est.cajasCreadas.push(d)
      return Promise.resolve()
    },
  } as unknown as ClienteMP
  const h = crearHandler({
    usuarioDelToken: () => Promise.resolve("auth-encargado"),
    actor: (_a, club) => Promise.resolve(club === CLUB ? actor : null),
    mp: () => cliente,
    instalar: () => Promise.resolve("x"),
    desconectar: () => Promise.resolve(true),
    tokenDelClub: () => Promise.resolve(est.token === undefined ? TOKEN : est.token),
    caja: (club, id) => Promise.resolve(club === CLUB && id === CAJA ? { id: CAJA, nombre: "Barra VIP Caja 1" } : null),
    urlWebhook: () => "x",
  })
  return { h, est }
}

Deno.test("codigos fijos de Mercado Pago: OT + uuid sin guiones, de 34 letras y numeros", () => {
  assertEquals(codigoMp(CLUB), COD_CLUB)
})

Deno.test("codigo de la caja en Mercado Pago: empieza con su nombre, para reconocerla", () => {
  assertEquals(codigoCajaMp("Barra VIP Caja 1", CAJA), COD_CAJA)
  assertEquals(codigoCajaMp("Caja 2", "8c4de734-05e6-45a1-b41f-f7a29f43d9a5"), "CAJA2OT8C4DE734")
  // Tildes, enie y simbolos fuera; minusculas a mayusculas.
  assertEquals(codigoCajaMp("Cañón Ñandú #3", CAJA), "CANONNANDU3OTE0000000")
  // Sin letras ni numeros: CAJA.
  assertEquals(codigoCajaMp("¡¡--!!", CAJA), "CAJAOTE0000000")
  // Nombre largo: se corta a 24 y el codigo no pasa de 40.
  const largo = codigoCajaMp("Barra principal del primer piso al fondo a la derecha", CAJA)
  assertEquals(largo, "BARRAPRINCIPALDELPRIMERPOTE0000000")
  assertEquals(/^[A-Za-z0-9]{1,40}$/.test(largo), true)
})

Deno.test("sucursal a usar: la del club; si no, la unica; con varias, ninguna", () => {
  const otra = { id: "1", externalId: "MICLUB", nombre: "Mi club", direccion: null }
  const delClub = { id: "2", externalId: COD_CLUB, nombre: "Club A", direccion: null }
  assertEquals(sucursalAUsar([], CLUB), null)
  assertEquals(sucursalAUsar([otra], CLUB), otra)
  assertEquals(sucursalAUsar([otra, { ...otra, id: "3" }], CLUB), null)
  assertEquals(sucursalAUsar([otra, delClub], CLUB), delClub)
})

Deno.test("validar sucursal: campos, coma decimal y coordenadas fuera de Argentina", () => {
  const ok = validarSucursal(LOCAL, CLUB)
  assertEquals("datos" in ok && ok.datos.latitud, -26.021917)
  assertEquals("datos" in ok && ok.datos.externalId, COD_CLUB)
  assertEquals("datos" in ok && ok.datos.ciudad, "Iguazú")
  for (const [campo, valor] of [["nombre", ""] as [string, unknown], ["calle", "  "], ["numero", "12345678901"], ["ciudad", "<script>"], ["provincia", 3]] as [string, unknown][]) {
    const v = validarSucursal({ ...LOCAL, [campo]: valor }, CLUB)
    assertEquals("error" in v && v.campo, campo)
  }
  // Latitud y longitud invertidas, o sin el signo menos: no es Argentina.
  const invertida = validarSucursal({ ...LOCAL, latitud: -54.6, longitud: -26.02 }, CLUB)
  assertEquals("error" in invertida && invertida.campo, "ubicacion")
  assertEquals("error" in validarSucursal({ ...LOCAL, latitud: "26.02" }, CLUB), true)
  assertEquals("error" in validarSucursal({ ...LOCAL, longitud: "abc" }, CLUB), true)
})

Deno.test("sucursales: lista la cuenta y dice cual se usa; sin cuenta 422; club ajeno 403", async () => {
  const delClub = { id: "2", externalId: COD_CLUB, nombre: "Club A", direccion: "Av. 1" }
  const { h } = armarLocal({ sucursales: [{ id: "1", externalId: "X", nombre: "Otra", direccion: null }, delClub] })
  const r = await (await pedir(h, { club_id: CLUB, accion: "sucursales" })).json()
  assertEquals(r.usada, "2")
  assertEquals(r.sucursales[1], { id: "2", nombre: "Club A", direccion: "Av. 1", del_club: true })
  assertEquals(r.sucursales[0].del_club, false)
  assertEquals((await pedir(armarLocal({ token: null }).h, { club_id: CLUB, accion: "sucursales" })).status, 422)
  const ajeno = await pedir(h, { club_id: "c0000000-0000-0000-0000-00000000000b", accion: "sucursales" })
  assertEquals(ajeno.status, 403)
})

Deno.test("crear sucursal: el encargado la crea con el codigo del club; repetir no duplica", async () => {
  const { h, est } = armarLocal()
  const res = await pedir(h, { club_id: CLUB, accion: "crear_sucursal", ...LOCAL })
  assertEquals(res.status, 200)
  const r = await res.json()
  assertEquals([r.sucursal.id, r.ya_existia], ["900", false])
  assertEquals((est.creadas[0] as DatosSucursal).externalId, COD_CLUB)
  const repetida = armarLocal({ sucursales: [{ id: "900", externalId: COD_CLUB, nombre: "Club A", direccion: null }] })
  const r2 = await (await pedir(repetida.h, { club_id: CLUB, accion: "crear_sucursal", ...LOCAL })).json()
  assertEquals([r2.ya_existia, repetida.est.creadas.length], [true, 0])
})

Deno.test("crear sucursal: datos invalidos 400 sin llamar a Mercado Pago", async () => {
  const { h, est } = armarLocal()
  const res = await pedir(h, { club_id: CLUB, accion: "crear_sucursal", ...LOCAL, calle: "" })
  assertEquals(res.status, 400)
  assertEquals((await res.json()).campo, "calle")
  assertEquals(est.creadas.length, 0)
})

Deno.test("crear sucursal: ciudad rechazada -> 422 con las opciones de Mercado Pago, con tildes", async () => {
  const mensaje = "location.city_name was invalid, the valid values are: [Eldorado, Iguazú, Puerto Libertad]"
  const { h } = armarLocal({ error: new ErrorMP(400, "invalid_location", mensaje) })
  const res = await pedir(h, { club_id: CLUB, accion: "crear_sucursal", ...LOCAL, ciudad: "Puerto Esperanza" })
  assertEquals(res.status, 422)
  const r = await res.json()
  assertEquals(r.campo, "ciudad")
  assertEquals(r.opciones, ["Eldorado", "Iguazú", "Puerto Libertad"])
  assertEquals(JSON.stringify(r).includes(TOKEN), false)
})

Deno.test("crear sucursal: token rechazado 422, Mercado Pago caido 502", async () => {
  const rechazado = armarLocal({ error: new ErrorMP(401, "unauthorized") })
  const r1 = await pedir(rechazado.h, { club_id: CLUB, accion: "crear_sucursal", ...LOCAL })
  assertEquals([r1.status, (await r1.json()).code], [422, "token_rechazado"])
  const caido = armarLocal({ error: new ErrorMP(0, "sin_conexion") })
  assertEquals((await pedir(caido.h, { club_id: CLUB, accion: "crear_sucursal", ...LOCAL })).status, 502)
})

Deno.test("crear caja: la crea en la sucursal del club con su codigo fijo y el nombre de la caja", async () => {
  const delClub = { id: "2", externalId: COD_CLUB, nombre: "Club A", direccion: null }
  const { h, est } = armarLocal({ sucursales: [delClub] })
  const res = await pedir(h, { club_id: CLUB, accion: "crear_caja", cash_register_id: CAJA })
  assertEquals(res.status, 200)
  assertEquals(await res.json(), { ok: true, external_pos_id: COD_CAJA, ya_existia: false })
  assertEquals(est.cajasCreadas, [{ externalId: COD_CAJA, nombre: "Barra VIP Caja 1", sucursal: delClub }])
})

Deno.test("crear caja: si ya existe devuelve el mismo codigo sin crear otra", async () => {
  const { h, est } = armarLocal({ cajas: [COD_CAJA] })
  const r = await (await pedir(h, { club_id: CLUB, accion: "crear_caja", cash_register_id: CAJA })).json()
  assertEquals([r.external_pos_id, r.ya_existia, est.cajasCreadas.length], [COD_CAJA, true, 0])
})

Deno.test("crear caja: sin sucursal o con varias ajenas 422; caja de otro club 404; sin caja 400", async () => {
  const sin = await pedir(armarLocal().h, { club_id: CLUB, accion: "crear_caja", cash_register_id: CAJA })
  assertEquals([sin.status, (await sin.json()).code], [422, "sin_sucursal"])
  const varias = armarLocal({
    sucursales: [{ id: "1", externalId: "A", nombre: "A", direccion: null }, { id: "3", externalId: "B", nombre: "B", direccion: null }],
  })
  const rv = await pedir(varias.h, { club_id: CLUB, accion: "crear_caja", cash_register_id: CAJA })
  assertEquals([rv.status, (await rv.json()).code, varias.est.cajasCreadas.length], [422, "varias_sucursales", 0])
  const ajena = await pedir(armarLocal().h, {
    club_id: CLUB,
    accion: "crear_caja",
    cash_register_id: "e0000000-0000-0000-0000-0000000000ff",
  })
  assertEquals(ajena.status, 404)
  assertEquals((await pedir(armarLocal().h, { club_id: CLUB, accion: "crear_caja" })).status, 400)
})

Deno.test("crear caja: la unica sucursal de la cuenta (creada con el asistente) sirve", async () => {
  const unica = { id: "7", externalId: "MICLUB", nombre: "Mi club", direccion: null }
  const { h, est } = armarLocal({ sucursales: [unica] }, { tipo: "platform_admin", id: "a1" })
  assertEquals((await pedir(h, { club_id: CLUB, accion: "crear_caja", cash_register_id: CAJA })).status, 200)
  assertEquals((est.cajasCreadas[0] as { sucursal: unknown }).sucursal, unica)
})
