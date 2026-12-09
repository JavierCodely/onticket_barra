import { assertEquals } from "jsr:@std/assert@1.0.13"
import type { Atiende } from "./consultas.ts"
import { crearHandler, type Dependencias } from "./handler.ts"
import { validarPedido } from "./validar.ts"

const VENTA = "c2000000-0000-0000-0000-000000000001"
const PAULA: Atiende = {
  authUserId: "eeeeeeee-0000-0000-0000-0000000000e3",
  userId: "30000000-0000-0000-0000-0000000000e3",
  clubId: "c0000000-0000-0000-0000-00000000000a",
  nombre: "Paula",
  club: "Club A",
  barraId: "10000000-0000-0000-0000-00000000000a",
  barra: "Barra A",
}

function armar(extra: Partial<Dependencias> = {}) {
  const llamadas: string[] = []
  const deps: Dependencias = {
    usuarioDelToken: (t) => Promise.resolve(t === "sesion" ? PAULA.authUserId : null),
    atiende: (id) => Promise.resolve(id === PAULA.authUserId ? PAULA : null),
    noche: () => Promise.resolve("d0000000-0000-0000-0000-0000000000e1"),
    pedidos: (a) => {
      llamadas.push(`pedidos ${a.barraId}`)
      return Promise.resolve([])
    },
    entregar: (a, v) => {
      llamadas.push(`entregar ${a.authUserId} ${v}`)
      return Promise.resolve("delivered")
    },
    ...extra,
  }
  return { handler: crearHandler(deps), llamadas }
}

const pedir = (h: (r: Request) => Promise<Response>, cuerpo: unknown, token: string | null = "sesion") =>
  h(
    new Request("http://x/pedidos", {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo),
    }),
  )

Deno.test("validar: acciones y venta como uuid", () => {
  assertEquals(validarPedido({ accion: "pedidos" }), { ok: true, pedido: { accion: "pedidos" } })
  assertEquals(validarPedido({ accion: "entregar", venta: VENTA.toUpperCase() }), {
    ok: true,
    pedido: { accion: "entregar", venta: VENTA },
  })
  for (const malo of [null, [], {}, { accion: "borrar" }, { accion: "entregar" }, { accion: "entregar", venta: "x" }]) {
    assertEquals(validarPedido(malo).ok, false, JSON.stringify(malo))
  }
})

Deno.test("sesion: sin token, token invalido o persona que no es Pedidos = 401", async () => {
  const { handler, llamadas } = armar()
  assertEquals((await pedir(handler, { accion: "pedidos" }, null)).status, 401)
  assertEquals((await pedir(handler, { accion: "pedidos" }, "otro")).status, 401)
  const noEs = armar({ atiende: () => Promise.resolve(null) })
  assertEquals((await pedir(noEs.handler, { accion: "pedidos" })).status, 401)
  assertEquals(llamadas, [])
})

Deno.test("pedidos y entregar: la barra y la persona salen de la sesion", async () => {
  const { handler, llamadas } = armar()
  const ctx = await (await pedir(handler, { accion: "contexto", barra: "otra" })).json()
  assertEquals([ctx.persona, ctx.barra], ["Paula", "Barra A"])
  assertEquals((await pedir(handler, { accion: "pedidos", barra: "otra" })).status, 200)
  const res = await pedir(handler, { accion: "entregar", venta: VENTA, por: "otro" })
  assertEquals((await res.json()).resultado, "delivered")
  assertEquals(llamadas, [`pedidos ${PAULA.barraId}`, `entregar ${PAULA.authUserId} ${VENTA}`])
})

Deno.test("entregar: regla de negocio = 422 con el mensaje; otro error = 500 con CORS", async () => {
  const negocio = armar({
    entregar: () => Promise.reject(Object.assign(new Error("El pedido no es de tu barra"), { code: "23514" })),
  })
  const r1 = await pedir(negocio.handler, { accion: "entregar", venta: VENTA })
  assertEquals(r1.status, 422)
  assertEquals((await r1.json()).error, "El pedido no es de tu barra")
  const roto = armar({ entregar: () => Promise.reject(new Error("conexion")) })
  const r2 = await pedir(roto.handler, { accion: "entregar", venta: VENTA })
  assertEquals(r2.status, 500)
  assertEquals(r2.headers.get("Access-Control-Allow-Origin"), "*")
  assertEquals((await pedir(negocio.handler, "{no")).status, 400)
})
