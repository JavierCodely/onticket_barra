import { assertEquals } from "jsr:@std/assert@1.0.13"
import type { OrdenMP } from "../_shared/mercadopago.ts"
import { ordenNoCoincide } from "./consultas.ts"
import { mensajePublico } from "./handler.ts"

const ORDEN: OrdenMP = {
  id: "ORD1",
  status: "processed",
  statusDetail: "accredited",
  externalReference: "e0000000-0000-0000-0000-000000000001",
  totalAmount: "10000.00",
  userId: "123456",
  externalPosId: "CAJA1",
  qrData: null,
  paymentId: "PAY1",
  paidAmount: "10000.00",
}
const COBRO = { posExterno: "CAJA1", monto: "10000.00", collectorId: "123456" }

Deno.test("orden del cobro: misma caja, misma cuenta y mismo monto (tambien escrito distinto)", () => {
  assertEquals(ordenNoCoincide(ORDEN, COBRO), null)
  assertEquals(ordenNoCoincide({ ...ORDEN, totalAmount: "10000" }, COBRO), null)
  assertEquals(ordenNoCoincide({ ...ORDEN, totalAmount: "10000.0" }, COBRO), null)
})

Deno.test("orden que no es del cobro: otra caja, sin caja, otra cuenta, sin cuenta, otro monto o monto ilegible", () => {
  assertEquals(ordenNoCoincide({ ...ORDEN, externalPosId: "OTRA" }, COBRO), "caja")
  assertEquals(ordenNoCoincide({ ...ORDEN, externalPosId: null }, COBRO), "caja")
  assertEquals(ordenNoCoincide(ORDEN, { ...COBRO, posExterno: null }), "caja")
  assertEquals(ordenNoCoincide({ ...ORDEN, userId: "999" }, COBRO), "cuenta")
  assertEquals(ordenNoCoincide({ ...ORDEN, userId: null }, COBRO), "cuenta")
  assertEquals(ordenNoCoincide(ORDEN, { ...COBRO, collectorId: null }), "cuenta")
  assertEquals(ordenNoCoincide({ ...ORDEN, totalAmount: "9999.99" }, COBRO), "monto")
  assertEquals(ordenNoCoincide({ ...ORDEN, totalAmount: null }, COBRO), "monto")
  assertEquals(ordenNoCoincide({ ...ORDEN, totalAmount: "1e4" }, COBRO), "monto")
})

Deno.test("mensajes de error: los RAISE propios se muestran, los CHECK de tabla no", () => {
  const propio = { code: "23514", message: "Sin stock en la barra: Skyy (quedan 3)" }
  assertEquals(mensajePublico(propio, "23514"), "Sin stock en la barra: Skyy (quedan 3)")
  const check = {
    code: "23514",
    constraint_name: "online_charges_qr_check",
    message: 'new row for relation "online_charges" violates check constraint "online_charges_qr_check"',
  }
  assertEquals(mensajePublico(check, "23514"), "Dato inválido.")
  // Sin constraint_name pero con texto interno, tampoco
  assertEquals(mensajePublico({ message: 'violates check constraint "x"' }, "23514"), "Dato inválido.")
  assertEquals(mensajePublico({ message: "valor fuera de rango" }, "22003"), "Dato inválido.")
})
