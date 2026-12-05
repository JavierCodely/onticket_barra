import { assertEquals, assertRejects } from "jsr:@std/assert@1.0.13"
import {
  centavos,
  ciudadesDeProvincia,
  clienteMP,
  ErrorMP,
  interpretarOrden,
  mensajeDeError,
  montoDeCentavos,
  opcionesDelError,
} from "./mercadopago.ts"
import { firmaValida, hmacHex, manifiesto, partesFirma } from "./firma_mp.ts"

type Llamada = { url: string; init: RequestInit }

function fetchFalso(respuestas: { status: number; cuerpo: unknown }[]) {
  const llamadas: Llamada[] = []
  const f = ((url: string, init: RequestInit) => {
    llamadas.push({ url, init })
    const r = respuestas.shift() ?? { status: 500, cuerpo: {} }
    return Promise.resolve(new Response(JSON.stringify(r.cuerpo), { status: r.status }))
  }) as unknown as typeof fetch
  return { f, llamadas }
}

const ORDEN = {
  id: "ORD01JQ4S4KY8HWQ6NA5PXB65B3D3",
  type: "qr",
  external_reference: "e0000000-0000-0000-0000-000000000001",
  total_amount: "10000.00",
  status: "processed",
  status_detail: "accredited",
  user_id: "123456",
  config: { qr: { external_pos_id: "CAJA1", mode: "dynamic" } },
  type_response: { qr_data: "00020101021243650016COM.MERCADOLIBRE" },
  transactions: { payments: [{ id: "PAY01", amount: "10000.00", paid_amount: "10000.00", status: "processed" }] },
}

Deno.test("montos en centavos, sin errores de coma flotante", () => {
  assertEquals(centavos("10000"), 1000000)
  assertEquals(centavos("10000.5"), 1000050)
  assertEquals(centavos("0.10"), 10)
  assertEquals(centavos(19.99), 1999)
  assertEquals(centavos("1e5"), null)
  assertEquals(centavos("-1"), null)
  assertEquals(centavos("1.001"), null)
  assertEquals(montoDeCentavos(1000050), "10000.50")
  assertEquals(montoDeCentavos(5), "0.05")
})

Deno.test("interpreta la orden: estado, caja, QR y lo cobrado", () => {
  const o = interpretarOrden(ORDEN)
  assertEquals(o.status, "processed")
  assertEquals(o.externalReference, "e0000000-0000-0000-0000-000000000001")
  assertEquals(o.externalPosId, "CAJA1")
  assertEquals(o.qrData, "00020101021243650016COM.MERCADOLIBRE")
  assertEquals(o.paidAmount, "10000.00")
  assertEquals(o.paymentId, "PAY01")
  // Pago sin procesar: no hay nada cobrado
  const pendiente = interpretarOrden({ ...ORDEN, status: "created", transactions: { payments: [{ id: "P", amount: "1", status: "created" }] } })
  assertEquals(pendiente.paidAmount, null)
  // Una orden sin id valido no se acepta
  let fallo = false
  try {
    interpretarOrden({ id: "../otra" })
  } catch (e) {
    fallo = e instanceof ErrorMP
  }
  assertEquals(fallo, true)
})

Deno.test("crear orden: QR dinamico, idempotencia con el id del cobro y token solo en el header", async () => {
  const { f, llamadas } = fetchFalso([{ status: 201, cuerpo: { ...ORDEN, status: "created" } }])
  const mp = clienteMP("APP_USR-token-de-prueba", f)
  const o = await mp.crearOrdenQR({
    id: "e0000000-0000-0000-0000-000000000001",
    monto: "10000.00",
    posExterno: "CAJA1",
    descripcion: "Club A",
  })
  assertEquals(o.status, "created")
  const { url, init } = llamadas[0]
  assertEquals(url, "https://api.mercadopago.com/v1/orders")
  const h = init.headers as Record<string, string>
  assertEquals(h.Authorization, "Bearer APP_USR-token-de-prueba")
  assertEquals(h["X-Idempotency-Key"], "e0000000-0000-0000-0000-000000000001")
  const cuerpo = JSON.parse(String(init.body))
  assertEquals(cuerpo.type, "qr")
  assertEquals(cuerpo.config.qr, { external_pos_id: "CAJA1", mode: "dynamic" })
  assertEquals(cuerpo.total_amount, "10000.00")
  assertEquals(cuerpo.transactions.payments, [{ amount: "10000.00" }])
  assertEquals(cuerpo.external_reference, "e0000000-0000-0000-0000-000000000001")
  assertEquals(String(init.body).includes("APP_USR"), false)
})

Deno.test("errores de Mercado Pago y sin red, sin filtrar el token", async () => {
  const { f } = fetchFalso([{ status: 401, cuerpo: { error: "unauthorized" } }])
  const e = await assertRejects(() => clienteMP("APP_USR-secreto", f).leerOrden("ORD1"), ErrorMP)
  assertEquals(e.status, 401)
  assertEquals(e.message.includes("secreto"), false)
  const sinRed = (() => Promise.reject(new TypeError("network"))) as unknown as typeof fetch
  const e2 = await assertRejects(() => clienteMP("x", sinRed).leerOrden("ORD1"), ErrorMP)
  assertEquals(e2.status, 0)
  // Un id con barras no arma otra URL
  await assertRejects(() => clienteMP("x", sinRed).leerOrden("ORD1/../../users/me"), ErrorMP)
})

Deno.test("error de la API de Orders: toma el codigo y el detalle de errors[]", async () => {
  const cuerpo = {
    errors: [{ code: "property_value", message: "invalid value", details: ["config.qr.mode must be one of static, dynamic, hybrid"] }],
  }
  const { f } = fetchFalso([{ status: 400, cuerpo }])
  const e = await assertRejects(() => clienteMP("APP_USR-secreto", f).leerOrden("ORD1"), ErrorMP)
  assertEquals(e.status, 400)
  assertEquals(e.codigo, "property_value: config.qr.mode must be one of static, dynamic, hybrid")
  assertEquals(e.codigo.length <= 200, true)
})

Deno.test("cuenta de prueba: Mercado Pago la marca con el tag test_user (M2)", async () => {
  const { f } = fetchFalso([
    { status: 200, cuerpo: { id: 1, nickname: "TESTUSER1", site_id: "MLA", tags: ["normal", "test_user"] } },
    { status: 200, cuerpo: { id: 2, nickname: "CLUB", site_id: "MLA", tags: "test_user" } },
  ])
  const mp = clienteMP("t", f)
  assertEquals((await mp.cuenta()).esPrueba, true)
  // tags con otra forma: no se adivina (no es prueba por eso)
  assertEquals((await mp.cuenta()).esPrueba, false)
})

Deno.test("cuenta y caja de Mercado Pago", async () => {
  const { f, llamadas } = fetchFalso([
    { status: 200, cuerpo: { id: 123456, nickname: "CLUBA", site_id: "MLA" } },
    { status: 200, cuerpo: { results: [{ id: 1, external_id: "CAJA1" }] } },
    { status: 200, cuerpo: { results: [] } },
  ])
  const mp = clienteMP("t", f)
  assertEquals(await mp.cuenta(), { id: "123456", nickname: "CLUBA", siteId: "MLA", esPrueba: false })
  assertEquals(await mp.cajaExiste("CAJA1"), true)
  assertEquals(llamadas[1].url, "https://api.mercadopago.com/pos?external_id=CAJA1")
  assertEquals(await mp.cajaExiste("CAJA2"), false)
  assertEquals(await mp.cajaExiste("con espacio"), false)
})

Deno.test("firma del webhook: manifiesto, partes y verificacion", async () => {
  assertEquals(manifiesto("ORD01ABC", "req-1", "1700000000"), "id:ord01abc;request-id:req-1;ts:1700000000;")
  assertEquals(manifiesto(null, null, "1"), "ts:1;")
  const secreto = "secretowebhook1234567890"
  const v1 = await hmacHex(secreto, "id:ord01abc;request-id:req-1;ts:1700000000;")
  assertEquals(partesFirma(`ts=1700000000,v1=${v1}`), { ts: "1700000000", v1 })
  assertEquals(partesFirma("ts=abc,v1=zz"), null)
  const base = { xSignature: `ts=1700000000,v1=${v1}`, xRequestId: "req-1", dataId: "ORD01ABC", secreto }
  assertEquals(await firmaValida(base), true)
  assertEquals(await firmaValida({ ...base, secreto: "otro-secreto-123456789" }), false)
  assertEquals(await firmaValida({ ...base, dataId: "ORD02" }), false)
  assertEquals(await firmaValida({ ...base, xRequestId: "req-2" }), false)
  assertEquals(await firmaValida({ ...base, xSignature: null }), false)
  assertEquals(await firmaValida({ ...base, secreto: "" }), false)
})

Deno.test("vector conocido de HMAC-SHA256 (RFC 4231, caso 2)", async () => {
  assertEquals(
    await hmacHex("Jefe", "what do ya want for nothing?"),
    "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
  )
})

Deno.test("sucursales: lista la cuenta; sin sucursales (404) es una lista vacia", async () => {
  const { f, llamadas } = fetchFalso([
    {
      status: 200,
      cuerpo: {
        results: [
          { id: 5678, name: "Club Centro", external_id: "OTC1", location: { address_line: "Av. 1 742, Córdoba" } },
          { id: "x", name: "invalida" },
        ],
      },
    },
    { status: 404, cuerpo: { message: "not found" } },
  ])
  const mp = clienteMP("APP_USR-t", f)
  assertEquals(await mp.sucursales("123456"), [
    { id: "5678", externalId: "OTC1", nombre: "Club Centro", direccion: "Av. 1 742, Córdoba" },
  ])
  assertEquals(llamadas[0].url, "https://api.mercadopago.com/users/123456/stores/search")
  assertEquals(await mp.sucursales("123456"), [])
  await assertRejects(() => mp.sucursales("../otra"), ErrorMP)
})

Deno.test("crear sucursal y caja: cuerpo como el asistente, con idempotencia y token solo en el header", async () => {
  const { f, llamadas } = fetchFalso([
    { status: 201, cuerpo: { id: 5678, name: "Club A", external_id: "OTC1", location: { street_name: "Av. 1", street_number: "742", city_name: "Iguazú", state_name: "Misiones" } } },
    { status: 201, cuerpo: { id: 1 } },
    { status: 201, cuerpo: { id: 2 } },
  ])
  const mp = clienteMP("APP_USR-t", f)
  const s = await mp.crearSucursal("123456", {
    externalId: "OTC1",
    nombre: "Club A",
    calle: "Av. 1",
    numero: "742",
    ciudad: "Iguazú",
    provincia: "Misiones",
    latitud: -26.02,
    longitud: -54.6,
  })
  assertEquals(s, {
    id: "5678",
    externalId: "OTC1",
    nombre: "Club A",
    direccion: "Av. 1 742, Iguazú, Misiones",
    lugar: { calle: "Av. 1", numero: "742", ciudad: "Iguazú", provincia: "Misiones", latitud: null, longitud: null },
  })
  assertEquals(llamadas[0].url, "https://api.mercadopago.com/users/123456/stores")
  const cuerpo = JSON.parse(String(llamadas[0].init.body))
  assertEquals(cuerpo.external_id, "OTC1")
  assertEquals(cuerpo.location.city_name, "Iguazú")
  assertEquals(cuerpo.location.latitude, -26.02)
  assertEquals(typeof (llamadas[0].init.headers as Record<string, string>)["X-Idempotency-Key"], "string")
  await mp.crearCaja({ externalId: "OTCAJA1", nombre: "Caja 1", sucursal: s })
  assertEquals(llamadas[1].url, "https://api.mercadopago.com/v2/pos")
  assertEquals(JSON.parse(String(llamadas[1].init.body)), {
    name: "Caja 1",
    external_store_id: "OTC1",
    external_id: "OTCAJA1",
    config: { qr: { operating_mode: "pdv" } },
  })
  // Sucursal sin codigo: se usa su id.
  await mp.crearCaja({ externalId: "OTCAJA2", nombre: "Caja 2", sucursal: { ...s, externalId: null } })
  assertEquals(JSON.parse(String(llamadas[2].init.body)).store_id, "5678")
  for (const l of llamadas) assertEquals(String(l.init.body).includes("APP_USR-t"), false)
  await assertRejects(() => mp.crearCaja({ externalId: "con espacio", nombre: "x", sucursal: s }), ErrorMP)
})

Deno.test("editar sucursal: PUT con nombre y ubicacion, sin cambiar su codigo ni mandar el token en el cuerpo", async () => {
  const { f, llamadas } = fetchFalso([
    {
      status: 200,
      cuerpo: {
        id: 5678,
        name: "Club Centro",
        external_id: "OTC1",
        location: { street_name: "San Martín", street_number: "10", city_name: "Iguazú", state_name: "Misiones", latitude: "-25.6", longitude: -54.57 },
      },
    },
    { status: 200, cuerpo: {} },
  ])
  const mp = clienteMP("APP_USR-t", f)
  const datos = {
    externalId: "OTC1",
    nombre: "Club Centro",
    calle: "San Martín",
    numero: "10",
    ciudad: "Iguazú",
    provincia: "Misiones",
    latitud: -25.6,
    longitud: -54.57,
  }
  const s = await mp.editarSucursal("123456", "5678", datos)
  assertEquals(llamadas[0].url, "https://api.mercadopago.com/users/123456/stores/5678")
  assertEquals(llamadas[0].init.method, "PUT")
  const cuerpo = JSON.parse(String(llamadas[0].init.body))
  assertEquals(cuerpo.name, "Club Centro")
  assertEquals("external_id" in cuerpo, false)
  assertEquals([cuerpo.location.latitude, cuerpo.location.longitude, cuerpo.location.city_name], [-25.6, -54.57, "Iguazú"])
  assertEquals(String(llamadas[0].init.body).includes("APP_USR-t"), false)
  assertEquals(s.lugar, { calle: "San Martín", numero: "10", ciudad: "Iguazú", provincia: "Misiones", latitud: -25.6, longitud: -54.57 })
  // Respuesta sin la sucursal: se arma con lo enviado.
  const armada = await mp.editarSucursal("123456", "5678", datos)
  assertEquals([armada.id, armada.nombre, armada.lugar?.latitud], ["5678", "Club Centro", -25.6])
  await assertRejects(() => mp.editarSucursal("123456", "../x", datos), ErrorMP)
  await assertRejects(() => mp.editarSucursal("abc", "5678", datos), ErrorMP)
})

Deno.test("mensaje del error con tildes y opciones validas", async () => {
  const cuerpo = { message: "location.city_name was invalid, valid values: [Eldorado, Iguazú, \"Puerto Libertad\"]", error: "bad_request" }
  assertEquals(mensajeDeError(cuerpo), cuerpo.message)
  assertEquals(mensajeDeError({ errors: [{ code: "x", details: ["uno", "dos"] }] }), "uno; dos")
  assertEquals(mensajeDeError({ cause: [{ code: 1, description: "Ciudad inválida" }] }), "Ciudad inválida")
  assertEquals(mensajeDeError(null), "")
  assertEquals(opcionesDelError(cuerpo.message), ["Eldorado", "Iguazú", "Puerto Libertad"])
  assertEquals(opcionesDelError("sin lista"), [])
  const { f } = fetchFalso([{ status: 400, cuerpo }])
  const e = await assertRejects(() => clienteMP("APP_USR-t", f).cajaExiste("X").then(() => clienteMP("APP_USR-t", f).cuenta()), ErrorMP)
  assertEquals((e as ErrorMP).mensaje.includes("Iguazú"), true)
})

Deno.test("ciudades de la provincia: lista publica de Mercado Libre, sin token, sin tildes para buscar la provincia", async () => {
  const { f, llamadas } = fetchFalso([
    { status: 200, cuerpo: { states: [{ id: "TUxBUE1JU3MzNjIx", name: "Misiones" }, { id: "X1", name: "Córdoba" }] } },
    { status: 200, cuerpo: { cities: [{ name: "Posadas" }, { name: "Iguazú" }, { name: "Eldorado" }, { name: "Iguazú" }, { name: "" }] } },
    { status: 200, cuerpo: { states: [{ id: "X1", name: "Córdoba" }] } },
    { status: 200, cuerpo: { cities: [{ name: "Capital" }] } },
  ])
  assertEquals(await ciudadesDeProvincia("Misiones", f), ["Eldorado", "Iguazú", "Posadas"])
  assertEquals(llamadas[0].url, "https://api.mercadolibre.com/classified_locations/countries/AR")
  assertEquals(llamadas[1].url, "https://api.mercadolibre.com/classified_locations/states/TUxBUE1JU3MzNjIx")
  assertEquals(JSON.stringify(llamadas[0].init.headers).includes("Authorization"), false)
  // "cordoba" sin tilde encuentra "Córdoba".
  assertEquals(await ciudadesDeProvincia("cordoba", f), ["Capital"])
})

Deno.test("ciudades de la provincia: provincia desconocida, error o sin red = lista vacia", async () => {
  const desconocida = fetchFalso([{ status: 200, cuerpo: { states: [{ id: "X1", name: "Misiones" }] } }])
  assertEquals(await ciudadesDeProvincia("Atlantida", desconocida.f), [])
  assertEquals(desconocida.llamadas.length, 1)
  assertEquals(await ciudadesDeProvincia("Misiones", fetchFalso([{ status: 500, cuerpo: {} }]).f), [])
  const sinRed = (() => Promise.reject(new TypeError("red"))) as unknown as typeof fetch
  assertEquals(await ciudadesDeProvincia("Misiones", sinRed), [])
  assertEquals(await ciudadesDeProvincia("  ", sinRed), [])
})
