import { assertEquals, assertFalse } from "jsr:@std/assert@1.0.13"
import { generarParDeLlaves } from "../_shared/llaves_qr.ts"
import { crearHandler, type Dependencias } from "./handler.ts"
import { validarPedido } from "./validar.ts"

const CLUB = "c0000000-0000-0000-0000-00000000000a"
const OTRO = "c0000000-0000-0000-0000-00000000000b"
const CAJAS = ["20000000-0000-0000-0000-000000000001", "20000000-0000-0000-0000-000000000002"]

function armar(cambios: Partial<Dependencias> = {}) {
  const instaladas: { proposito: string; caja: string | null; rotar: boolean; privada: string; actor: unknown }[] = []
  const deps: Dependencias = {
    usuarioDelToken: (t) => Promise.resolve(t === "token-ana" ? "auth-ana" : null),
    puedeGestionarClub: (_t, club) => Promise.resolve(club === CLUB),
    actorDelLlamante: () => Promise.resolve({ actor_type: "platform_admin", actor_id: "admin-ana" }),
    cajasActivas: () => Promise.resolve(CAJAS),
    generar: generarParDeLlaves,
    instalar: (_club, proposito, caja, par, rotar, actor) => {
      instaladas.push({ proposito, caja, rotar, privada: par.privada, actor })
      return Promise.resolve({ key_id: `k${instaladas.length}`, created: true })
    },
    ...cambios,
  }
  return { handler: crearHandler(deps), instaladas }
}

function pedido(cuerpo: unknown, token: string | null = "token-ana") {
  const headers: Record<string, string> = { "Content-Type": "application/json" }
  if (token) headers.Authorization = `Bearer ${token}`
  return new Request("http://localhost/qr-keys", { method: "POST", headers, body: JSON.stringify(cuerpo) })
}

Deno.test("asegurar: llave de barra y una de firma por caja activa, sin devolver privadas", async () => {
  const { handler, instaladas } = armar()
  const res = await handler(pedido({ club_id: CLUB, accion: "asegurar" }))
  assertEquals(res.status, 200)
  const texto = await res.text()
  assertEquals(instaladas.map((i) => [i.proposito, i.caja, i.rotar]), [
    ["bar_encryption", null, false],
    ["register_signing", CAJAS[0], false],
    ["register_signing", CAJAS[1], false],
  ])
  for (const i of instaladas) assertFalse(texto.includes(i.privada), "la respuesta no trae llaves privadas")
  assertEquals(JSON.parse(texto).llaves.length, 3)
  assertEquals(instaladas[0].actor, { actor_type: "platform_admin", actor_id: "admin-ana" })
})

Deno.test("rotar: pide rotar cada lugar", async () => {
  const { handler, instaladas } = armar()
  assertEquals((await handler(pedido({ club_id: CLUB, accion: "rotar" }))).status, 200)
  assertEquals(instaladas.every((i) => i.rotar), true)
})

Deno.test("sin sesion 401, club ajeno 403, sin actor 403, datos malos 400: nada instalado", async () => {
  const casos: [Request, number, Partial<Dependencias>][] = [
    [pedido({ club_id: CLUB, accion: "asegurar" }, null), 401, {}],
    [pedido({ club_id: CLUB, accion: "asegurar" }, "token-falso"), 401, {}],
    [pedido({ club_id: OTRO, accion: "asegurar" }), 403, {}],
    [pedido({ club_id: CLUB, accion: "asegurar" }), 403, { actorDelLlamante: () => Promise.resolve(null) }],
    [pedido({ club_id: CLUB, accion: "borrar" }), 400, {}],
  ]
  for (const [req, status, cambios] of casos) {
    const { handler, instaladas } = armar(cambios)
    assertEquals((await handler(req)).status, status)
    assertEquals(instaladas.length, 0)
  }
})

Deno.test("validar: club_id y accion", () => {
  assertEquals(validarPedido({ club_id: CLUB, accion: "rotar" }), { ok: true, pedido: { club_id: CLUB, accion: "rotar" } })
  assertFalse(validarPedido({ club_id: "x", accion: "rotar" }).ok)
  assertFalse(validarPedido({ club_id: CLUB }).ok)
  assertFalse(validarPedido(null).ok)
})
