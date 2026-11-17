// Reglas puras del pedido a caja-online. La base repite cada control
// (archivo 29): esto solo corta antes lo que esta mal armado.
import type { ItemPedido } from "./consultas.ts"

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MONTO = /^\d{1,10}(\.\d{1,2})?$/

export type Pedido =
  | { accion: "contexto" }
  | { accion: "cotizar"; items: ItemPedido[] }
  | { accion: "cobrar"; id: string; items: ItemPedido[]; efectivo: string }
  | { accion: "estado"; id: string }
  | { accion: "cancelar"; id: string }
  | { accion: "cobros" }

type Resultado = { ok: true; pedido: Pedido } | { ok: false; error: string }

function items(v: unknown): ItemPedido[] | string {
  if (!Array.isArray(v) || v.length === 0) return "El carrito está vacío."
  if (v.length > 100) return "Demasiados productos en un cobro."
  const salida: ItemPedido[] = []
  for (const e of v) {
    if (typeof e !== "object" || e === null) return "Producto inválido."
    const { product_id, quantity } = e as Record<string, unknown>
    if (typeof product_id !== "string" || !UUID.test(product_id)) return "Producto inválido."
    if (typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
      return "Cantidad inválida (de 1 a 100)."
    }
    // Solo producto y cantidad: precio, promocion e impuestos los pone la base.
    salida.push({ product_id: product_id.toLowerCase(), quantity })
  }
  return salida
}

function efectivo(v: unknown): string | null {
  if (v === undefined || v === null || v === "") return "0"
  const t = typeof v === "number" && Number.isFinite(v) ? String(v) : typeof v === "string" ? v.trim() : null
  return t !== null && MONTO.test(t) ? t : null
}

export function validarPedido(cuerpo: unknown): Resultado {
  if (typeof cuerpo !== "object" || cuerpo === null || Array.isArray(cuerpo)) {
    return { ok: false, error: "Pedido inválido." }
  }
  const c = cuerpo as Record<string, unknown>
  const id = typeof c.id === "string" && UUID.test(c.id) ? c.id.toLowerCase() : null
  switch (c.accion) {
    case "contexto":
    case "cobros":
      return { ok: true, pedido: { accion: c.accion } }
    case "cotizar": {
      const it = items(c.items)
      return typeof it === "string" ? { ok: false, error: it } : { ok: true, pedido: { accion: "cotizar", items: it } }
    }
    case "cobrar": {
      if (!id) return { ok: false, error: "Falta el id del cobro." }
      const it = items(c.items)
      if (typeof it === "string") return { ok: false, error: it }
      const ef = efectivo(c.efectivo)
      if (ef === null) return { ok: false, error: "Efectivo inválido." }
      return { ok: true, pedido: { accion: "cobrar", id, items: it, efectivo: ef } }
    }
    case "estado":
    case "cancelar":
      return id ? { ok: true, pedido: { accion: c.accion, id } } : { ok: false, error: "Falta el id del cobro." }
    default:
      return { ok: false, error: "Acción desconocida." }
  }
}
