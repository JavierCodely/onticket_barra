import { assert, assertEquals } from "jsr:@std/assert@1.0.13"
import { type ClienteMP, type DatosSucursal, ErrorMP, type SucursalMP } from "../_shared/mercadopago.ts"
import { codigoCajaMp, codigoMp, crearHandler, type Dependencias, nombreCajaMp, sucursalAUsar, validarSucursal } from "./handler.ts"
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
    codigoDeOtraCaja: () => Promise.resolve(false),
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
    codigoDeOtraCaja: () => Promise.resolve(false),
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
// Codigo de la caja: nombre del club + nombre de la caja (letras y numeros).
const COD_CAJA = "CLUBCENTROBARRAVIPCAJA1"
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
  // Codigos de Mercado Pago que ya tienen guardados otras cajas.
  usados?: string[]
  editadas?: unknown[]
  // Ciudades de la provincia (lista publica de Mercado Libre).
  ciudades?: string[]
  provinciasPedidas?: string[]
}

function armarLocal(e: Partial<Estado> = {}, actor: Actor = { tipo: "user", id: "u4" }) {
  const est: Estado = { sucursales: [], cajas: [], creadas: [], cajasCreadas: [], usados: [], editadas: [], provinciasPedidas: [], ...e }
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
    editarSucursal: (uid: string, id: string, d: DatosSucursal) => {
      if (est.error) return Promise.reject(est.error)
      est.editadas!.push({ uid, id, d })
      return Promise.resolve({
        id,
        externalId: d.externalId,
        nombre: d.nombre,
        direccion: `${d.calle} ${d.numero}`,
        lugar: { calle: d.calle, numero: d.numero, ciudad: d.ciudad, provincia: d.provincia, latitud: d.latitud, longitud: d.longitud },
      })
    },
    ciudades: (p: string) => {
      est.provinciasPedidas!.push(p)
      return Promise.resolve(est.ciudades ?? [])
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
    caja: (club, id) =>
      Promise.resolve(club === CLUB && id === CAJA ? { id: CAJA, nombre: "Barra VIP Caja 1", club: "Club Centro" } : null),
    codigoDeOtraCaja: (codigo, id) => {
      assert(id === CAJA)
      return Promise.resolve(est.usados!.includes(codigo))
    },
    urlWebhook: () => "x",
  })
  return { h, est }
}

Deno.test("codigos fijos de Mercado Pago: OT + uuid sin guiones, de 34 letras y numeros", () => {
  assertEquals(codigoMp(CLUB), COD_CLUB)
})

Deno.test("codigo de la caja en Mercado Pago: nombre del club + nombre de la caja, sin nada al azar", () => {
  assertEquals(codigoCajaMp("Club Centro", "Barra VIP Caja 1"), COD_CAJA)
  assertEquals(codigoCajaMp("Club Centro", "Caja 2"), "CLUBCENTROCAJA2")
  // Si ese codigo ya lo tiene otra caja, se le suma un numero.
  assertEquals(codigoCajaMp("Club Centro", "Caja 2", 2), "CLUBCENTROCAJA22")
  // Tildes, enie y simbolos fuera; minusculas a mayusculas.
  assertEquals(codigoCajaMp("Peña Ñandú", "Cañón #3"), "PENANANDUCANON3")
  // Sin letras ni numeros: CLUB / CAJA.
  assertEquals(codigoCajaMp("¡¡--!!", "¿?"), "CLUBCAJA")
  // Nombres largos: 18 de cada uno y el codigo no pasa de 40 (ni con numero).
  const largo = codigoCajaMp("Discoteca Gran Palacio del Rio", "Barra principal del primer piso", 50)
  assertEquals(largo, "DISCOTECAGRANPALACBARRAPRINCIPALDELP50")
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
  assertEquals(r.sucursales[1], { id: "2", nombre: "Club A", direccion: "Av. 1", del_club: true, lugar: null })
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

Deno.test("crear caja: si el codigo ya lo tiene otra caja, usa el siguiente con numero", async () => {
  const delClub = { id: "2", externalId: COD_CLUB, nombre: "Club A", direccion: null }
  const { h, est } = armarLocal({ sucursales: [delClub], usados: [COD_CAJA, COD_CAJA + "2"] })
  const r = await (await pedir(h, { club_id: CLUB, accion: "crear_caja", cash_register_id: CAJA })).json()
  assertEquals([r.external_pos_id, r.ya_existia], [COD_CAJA + "3", false])
  assertEquals((est.cajasCreadas[0] as { externalId: string }).externalId, COD_CAJA + "3")
})

Deno.test("crear caja: una caja de Mercado Pago que existe con el codigo de otra caja no se toma como propia", async () => {
  const delClub = { id: "2", externalId: COD_CLUB, nombre: "Club A", direccion: null }
  const { h, est } = armarLocal({ sucursales: [delClub], cajas: [COD_CAJA], usados: [COD_CAJA] })
  const r = await (await pedir(h, { club_id: CLUB, accion: "crear_caja", cash_register_id: CAJA })).json()
  assertEquals([r.external_pos_id, r.ya_existia, est.cajasCreadas.length], [COD_CAJA + "2", false, 1])
})

Deno.test("editar sucursal: corrige la que se usa con los datos nuevos, sin cambiar su codigo", async () => {
  const delClub = { id: "2", externalId: COD_CLUB, nombre: "Club A", direccion: "Mal 1" }
  const { h, est } = armarLocal({ sucursales: [{ id: "1", externalId: "X", nombre: "Otra", direccion: null }, delClub] })
  const res = await pedir(h, { club_id: CLUB, accion: "editar_sucursal", ...LOCAL })
  assertEquals(res.status, 200)
  const r = await res.json()
  assertEquals([r.sucursal.id, r.sucursal.del_club, r.sucursal.lugar.latitud], ["2", true, -26.021917])
  assertEquals(est.editadas!.length, 1)
  const e = est.editadas![0] as { uid: string; id: string; d: DatosSucursal }
  assertEquals([e.uid, e.id, e.d.ciudad, e.d.longitud], ["123456", "2", "Iguazú", -54.606702])
  assertEquals(est.creadas.length, 0)
})

Deno.test("editar sucursal: sin local 422, datos invalidos 400, ciudad rechazada 422 con opciones, club ajeno 403", async () => {
  const sin = await pedir(armarLocal().h, { club_id: CLUB, accion: "editar_sucursal", ...LOCAL })
  assertEquals([sin.status, (await sin.json()).code], [422, "sin_sucursal"])
  const delClub = { id: "2", externalId: COD_CLUB, nombre: "Club A", direccion: null }
  const malo = armarLocal({ sucursales: [delClub] })
  const r400 = await pedir(malo.h, { club_id: CLUB, accion: "editar_sucursal", ...LOCAL, latitud: -54.6, longitud: -26 })
  assertEquals([r400.status, (await r400.json()).campo, malo.est.editadas!.length], [400, "ubicacion", 0])
  const mensaje = "location.city_name was invalid, the valid values are: [Eldorado, Iguazú]"
  const rechazada = armarLocal({ sucursales: [delClub], error: new ErrorMP(400, "invalid_location", mensaje) })
  const r422 = await pedir(rechazada.h, { club_id: CLUB, accion: "editar_sucursal", ...LOCAL })
  const c = await r422.json()
  assertEquals([r422.status, c.campo, c.opciones], [422, "ciudad", ["Eldorado", "Iguazú"]])
  assertEquals(c.error.startsWith("Mercado Pago no aceptó los datos del local."), true)
  const ajeno = await pedir(malo.h, { club_id: "c0000000-0000-0000-0000-00000000000b", accion: "editar_sucursal", ...LOCAL })
  assertEquals(ajeno.status, 403)
})

Deno.test("ciudad rechazada sin la lista: se ofrecen las de la provincia (Puerto Esperanza -> Iguazu)", async () => {
  const delClub = { id: "2", externalId: COD_CLUB, nombre: "Club A", direccion: null }
  const ciudades = ["Eldorado", "Iguazú", "Posadas"]
  for (const accion of ["crear_sucursal", "editar_sucursal"]) {
    const { h, est } = armarLocal({
      sucursales: accion === "editar_sucursal" ? [delClub] : [],
      error: new ErrorMP(400, "invalid_location", "location.city_name was invalid."),
      ciudades,
    })
    const res = await pedir(h, { club_id: CLUB, accion, ...LOCAL, ciudad: "Puerto Esperanza" })
    const r = await res.json()
    assertEquals([res.status, r.campo, r.opciones], [422, "ciudad", ciudades])
    assertEquals(est.provinciasPedidas, ["Misiones"])
    assertEquals(/Elegí de la lista/.test(r.error), true)
  }
  // Si Mercado Pago ya manda la lista, no se busca otra.
  const conLista = armarLocal({
    error: new ErrorMP(400, "invalid_location", "location.city_name was invalid, the valid values are: [Iguazú]"),
    ciudades,
  })
  const r2 = await (await pedir(conLista.h, { club_id: CLUB, accion: "crear_sucursal", ...LOCAL })).json()
  assertEquals([r2.opciones, conLista.est.provinciasPedidas], [["Iguazú"], []])
  // Sin lista en ningun lado: sin opciones ni ayuda de mas.
  const sinLista = armarLocal({ error: new ErrorMP(400, "invalid_location", "location.city_name was invalid.") })
  const r3 = await (await pedir(sinLista.h, { club_id: CLUB, accion: "crear_sucursal", ...LOCAL })).json()
  assertEquals([r3.campo, r3.opciones, /Elegí de la lista/.test(r3.error)], ["ciudad", [], false])
})

Deno.test("nombre de la caja en Mercado Pago: sin tildes ni signos (Mercado Pago rechaza el formato)", () => {
  assertEquals(nombreCajaMp("Caja Señor Móvil"), "Caja Senor Movil")
  assertEquals(nombreCajaMp("  Caja  Ñandú #2 (VIP) "), "Caja Nandu 2 VIP")
  assertEquals(nombreCajaMp("!!!"), "Caja")
  assertEquals(nombreCajaMp("x".repeat(80)).length, 40)
})
