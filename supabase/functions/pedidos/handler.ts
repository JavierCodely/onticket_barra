// pedidos: la pantalla Pedidos ve los pedidos que los Cajeros Moviles cobran
// para las mesas y los marca entregados (archivo 38).
//
// POST { accion, ... } con la sesion de Supabase Auth (email y contrasena).
// Solo una persona con rol orders, activa y con una barra activa asignada:
// club y barra salen de la base, nunca del pedido.
//
//   contexto  persona, club, barra y si hay noche abierta
//   pedidos   los de su barra en la noche abierta (pendientes primero)
//   entregar  { venta }: Pendiente -> Entregado (idempotente)
//
// 200 ok; 400 pedido mal armado; 401 sin sesion o no es Pedidos activa;
// 422 regla de negocio (otra barra, no es un pedido); 500 interno.
import { codigoError } from "../_shared/db.ts"
import { conErrorInterno, corsHeaders, json, tokenBearer } from "../_shared/http.ts"
import type { Atiende, PedidoMesa } from "./consultas.ts"
import { validarPedido } from "./validar.ts"

export type Dependencias = {
  usuarioDelToken: (token: string) => Promise<string | null>
  atiende: (authUserId: string) => Promise<Atiende | null>
  noche: (a: Atiende) => Promise<string | null>
  pedidos: (a: Atiende) => Promise<PedidoMesa[]>
  entregar: (a: Atiende, venta: string) => Promise<"delivered" | "already">
  origen?: string
}

const MAX_CUERPO = 4_096

export function crearHandler(deps: Dependencias) {
  return conErrorInterno("pedidos", deps.origen, async (req: Request): Promise<Response> => {
    const cors = corsHeaders(deps.origen, req)
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors })
    if (req.method !== "POST") return json({ error: "Metodo no permitido.", code: "metodo" }, 405, cors)

    const token = tokenBearer(req)
    const authUserId = token ? await deps.usuarioDelToken(token) : null
    const a = authUserId ? await deps.atiende(authUserId) : null
    if (!a) {
      return json({ error: "Sesión vencida, o no sos Pedidos activo con una barra asignada.", code: "sin_sesion" }, 401, cors)
    }

    const textoCuerpo = await req.text()
    if (textoCuerpo.length > MAX_CUERPO) return json({ error: "Pedido demasiado grande.", code: "invalido" }, 400, cors)
    let cuerpo: unknown
    try {
      cuerpo = JSON.parse(textoCuerpo)
    } catch {
      return json({ error: "El cuerpo no es JSON.", code: "invalido" }, 400, cors)
    }
    const v = validarPedido(cuerpo)
    if (!v.ok) return json({ error: v.error, code: "invalido" }, 400, cors)
    const p = v.pedido

    try {
      switch (p.accion) {
        case "contexto":
          return json({
            ok: true,
            persona: a.nombre,
            club: a.club,
            barra: a.barra,
            noche: await deps.noche(a),
          }, 200, cors)
        case "pedidos":
          return json({ ok: true, pedidos: await deps.pedidos(a) }, 200, cors)
        case "entregar":
          return json({ ok: true, resultado: await deps.entregar(a, p.venta) }, 200, cors)
      }
    } catch (e) {
      // Los RAISE de order_deliver son para personas ("no es de tu barra").
      const codigo = codigoError(e)
      if (codigo === "23514" || codigo === "P0001") {
        const msg = (e as { message?: unknown }).message
        return json({ error: typeof msg === "string" ? msg.slice(0, 300) : "Dato inválido.", code: "negocio" }, 422, cors)
      }
      throw e
    }
  })
}
