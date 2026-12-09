// Reglas puras de la Edge Function pedidos (archivo 38).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type Pedido =
  | { accion: "contexto" }
  | { accion: "pedidos" }
  | { accion: "entregar"; venta: string }

export type Resultado = { ok: true; pedido: Pedido } | { ok: false; error: string }

export function validarPedido(cuerpo: unknown): Resultado {
  if (typeof cuerpo !== "object" || cuerpo === null || Array.isArray(cuerpo)) {
    return { ok: false, error: "Pedido inválido." }
  }
  const c = cuerpo as Record<string, unknown>
  switch (c.accion) {
    case "contexto":
    case "pedidos":
      return { ok: true, pedido: { accion: c.accion } }
    case "entregar":
      if (typeof c.venta !== "string" || !UUID.test(c.venta)) return { ok: false, error: "Pedido inválido." }
      return { ok: true, pedido: { accion: "entregar", venta: c.venta.toLowerCase() } }
    default:
      return { ok: false, error: "Acción desconocida." }
  }
}
