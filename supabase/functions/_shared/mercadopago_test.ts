import { assertEquals, assertRejects } from "jsr:@std/assert@1.0.13"
import { centavos, clienteMP, ErrorMP, interpretarOrden, montoDeCentavos } from "./mercadopago.ts"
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
