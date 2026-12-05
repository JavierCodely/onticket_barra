// Reglas puras del pedido a caja-online. La base repite cada control
// (archivo 29): esto solo corta antes lo que esta mal armado.
import type { BeneficioRrpp, ItemPedido } from "./consultas.ts"

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MONTO = /^\d{1,10}(\.\d{1,2})?$/

export type Pedido =
  | { accion: "contexto" }
  | { accion: "cotizar"; items: ItemPedido[]; rrpp: BeneficioRrpp | null }
  | { accion: "cobrar"; id: string; items: ItemPedido[]; efectivo: string; rrpp: BeneficioRrpp | null }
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

// Beneficio RRPP sobre todo el carrito (archivo 33): free, % o precio fijo
// (lo que se cobra por el carrito). El motivo se exige al cobrar. La base
// repite cada control (rol, costo, tope).
function rrpp(v: unknown, conMotivo: boolean): BeneficioRrpp | null | string {
  if (v === undefined || v === null) return null
  if (typeof v !== "object" || Array.isArray(v)) return "Beneficio RRPP inválido."
  const { tipo, valor, motivo } = v as Record<string, unknown>
  if (tipo !== "free" && tipo !== "percentage" && tipo !== "total") return "Beneficio RRPP inválido."
  let val: string | null = null
  if (tipo !== "free") {
    const t = typeof valor === "number" && Number.isFinite(valor)
      ? String(valor)
      : typeof valor === "string"
      ? valor.trim()
      : ""
    const malo = tipo === "percentage" ? "Porcentaje inválido (más de 0 y hasta 100)." : "Precio inválido."
    if (!MONTO.test(t) || Number(t) <= 0) return malo
    if (tipo === "percentage" && Number(t) > 100) return malo
    val = t
  }
  const m = typeof motivo === "string" ? motivo.trim() : ""
  if (m.length > 200) return "El motivo no puede pasar de 200 caracteres."
  if (conMotivo && m === "") return "Escribí el motivo."
  return { tipo, valor: val, motivo: m }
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
      if (typeof it === "string") return { ok: false, error: it }
      const r = rrpp(c.rrpp, false)
      if (typeof r === "string") return { ok: false, error: r }
      return { ok: true, pedido: { accion: "cotizar", items: it, rrpp: r } }
    }
    case "cobrar": {
      if (!id) return { ok: false, error: "Falta el id del cobro." }
      const it = items(c.items)
      if (typeof it === "string") return { ok: false, error: it }
      const ef = efectivo(c.efectivo)
      if (ef === null) return { ok: false, error: "Efectivo inválido." }
      const r = rrpp(c.rrpp, true)
      if (typeof r === "string") return { ok: false, error: r }
      if (r?.tipo === "free" && Number(ef) !== 0) return { ok: false, error: "Un free no lleva efectivo." }
      return { ok: true, pedido: { accion: "cobrar", id, items: it, efectivo: ef, rrpp: r } }
    }
    case "estado":
    case "cancelar":
      return id ? { ok: true, pedido: { accion: c.accion, id } } : { ok: false, error: "Falta el id del cobro." }
    default:
      return { ok: false, error: "Acción desconocida." }
  }
}
