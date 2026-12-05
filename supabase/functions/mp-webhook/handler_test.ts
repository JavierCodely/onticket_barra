import { assertEquals } from "jsr:@std/assert@1.0.13"
import { hmacHex, manifiesto } from "../_shared/firma_mp.ts"
import { type ClienteMP, ErrorMP, type OrdenMP } from "../_shared/mercadopago.ts"
import { crearHandler, VENTANA_PASADO_MS } from "./handler.ts"

const CLUB = "c0000000-0000-0000-0000-00000000000a"
const SECRETO = "secretowebhook1234567890"
const ORDEN: OrdenMP = {
  id: "ORD01",
  status: "processed",
  statusDetail: "accredited",
  externalReference: "e0000000-0000-0000-0000-000000000001",
  totalAmount: "10000.00",
  userId: "1",
  externalPosId: "CAJA1",
  qrData: null,
  paymentId: "PAY1",
  paidAmount: "10000.00",
}

const TS = "1731800000"
const AHORA = 1731800000 * 1000 + 5_000

function armar(leer: (id: string) => Promise<OrdenMP> = () => Promise.resolve(ORDEN), aplicar?: () => Promise<unknown>) {
  const aplicadas: OrdenMP[] = []
  const leidas: string[] = []
  const pedidasCred: string[] = []
  const h = crearHandler({
    ahora: () => AHORA,
    credenciales: (club) => (pedidasCred.push(club),
      Promise.resolve(club === CLUB ? { token: "APP_USR-x", secreto: SECRETO } : null)),
    mp: () => ({ leerOrden: (id: string) => (leidas.push(id), leer(id)) }) as unknown as ClienteMP,
    aplicarOrden: (_club, o) => {
      aplicadas.push(o)
      return aplicar ? aplicar() : Promise.resolve({})
    },
  })
  return { h, aplicadas, leidas, pedidasCred }
}

async function aviso(
  h: (r: Request) => Promise<Response>,
  opciones: { dataId?: string; club?: string; secreto?: string; cuerpo?: unknown; firma?: string | null; ts?: string } = {},
) {
  const dataId = opciones.dataId ?? "ORD01"
  const ts = opciones.ts ?? TS
  const v1 = await hmacHex(opciones.secreto ?? SECRETO, manifiesto(dataId, "req-1", ts))
  const headers: Record<string, string> = { "x-request-id": "req-1" }
  const firma = opciones.firma === undefined ? `ts=${ts},v1=${v1}` : opciones.firma
  if (firma !== null) headers["x-signature"] = firma
  return h(
    new Request(`http://x/mp-webhook?club=${opciones.club ?? CLUB}&data.id=${dataId}&type=order`, {
      method: "POST",
      headers,
      // El cuerpo dice "pagado por 1 peso": no se usa.
      body: JSON.stringify(opciones.cuerpo ?? { type: "order", action: "order.processed", data: { id: dataId, total_amount: "1" } }),
    }),
  )
}

Deno.test("aviso firmado: lee la orden de la API (no el cuerpo) y la aplica", async () => {
  const { h, aplicadas, leidas } = armar()
  const res = await aviso(h)
  assertEquals(res.status, 200)
  assertEquals(leidas, ["ORD01"])
  assertEquals(aplicadas[0].paidAmount, "10000.00")
})

Deno.test("firma invalida, de otra clave, sin firma o club sin cuenta: 401 y no se lee nada", async () => {
  for (
    const o of [
      { secreto: "otra-clave-secreta-1234" },
      { firma: null },
      { firma: "ts=1,v1=abc" },
      { club: "c0000000-0000-0000-0000-00000000000b" },
    ]
  ) {
    const { h, leidas, aplicadas } = armar()
    assertEquals((await aviso(h, o)).status, 401, JSON.stringify(o))
    assertEquals([leidas.length, aplicadas.length], [0, 0])
  }
  const { h } = armar()
  assertEquals((await aviso(h, { club: "no-es-uuid" })).status, 400)
})

Deno.test("aviso de otro tipo o de una orden inexistente: 200 ignorado", async () => {
  const otro = armar()
  assertEquals((await aviso(otro.h, { cuerpo: { type: "payment", data: { id: "ORD01" } } })).status, 200)
  assertEquals(otro.leidas.length, 0)
  const inexistente = armar(() => Promise.reject(new ErrorMP(404, "not_found")))
  assertEquals((await aviso(inexistente.h)).status, 200)
  assertEquals(inexistente.aplicadas.length, 0)
})

Deno.test("Mercado Pago o la base caidos: 500 para que Mercado Pago reintente; regla de negocio: 200", async () => {
  const caido = armar(() => Promise.reject(new ErrorMP(0, "sin_conexion")))
  assertEquals((await aviso(caido.h)).status, 500)
  const base = armar(undefined, () => Promise.reject(Object.assign(new Error("conexion"), { code: "08006" })))
  assertEquals((await aviso(base.h)).status, 500)
  const regla = armar(undefined, () => Promise.reject(Object.assign(new Error("La orden no es la del cobro"), { code: "23514" })))
  assertEquals((await aviso(regla.h)).status, 200)
})

Deno.test("sin firma o con firma mal formada: 401 sin leer credenciales (no toca la base ni Vault)", async () => {
  for (const firma of [null, "ts=1,v1=abc", "basura", `ts=${TS}`]) {
    const { h, pedidasCred, leidas } = armar()
    assertEquals((await aviso(h, { firma })).status, 401, String(firma))
    assertEquals([pedidasCred.length, leidas.length], [0, 0], String(firma))
  }
})

Deno.test("ts fuera de la ventana: 200 ignorado sin leer credenciales; en milisegundos tambien vale", async () => {
  const viejo = String(Math.floor((AHORA - VENTANA_PASADO_MS - 60_000) / 1000))
  const futuro = String(Math.floor((AHORA + 11 * 60_000) / 1000))
  for (const ts of [viejo, futuro]) {
    const { h, pedidasCred, aplicadas } = armar()
    const res = await aviso(h, { ts })
    assertEquals(res.status, 200)
    assertEquals((await res.json()).ignorado, "vencido")
    assertEquals([pedidasCred.length, aplicadas.length], [0, 0])
  }
  // ts en milisegundos dentro de la ventana: se aplica
  const { h, aplicadas } = armar()
  assertEquals((await aviso(h, { ts: String(AHORA - 1000) })).status, 200)
  assertEquals(aplicadas.length, 1)
})
