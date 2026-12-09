// Reglas puras del pedido a caja-online. La base repite cada control
// (archivo 29): esto solo corta antes lo que esta mal armado.
import type { BeneficioRrpp, ItemPedido, Movil } from "./consultas.ts"

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MONTO = /^\d{1,10}(\.\d{1,2})?$/

export type Pedido =
  | { accion: "contexto" }
  | { accion: "cotizar"; items: ItemPedido[]; rrpp: BeneficioRrpp | null; reserva: string | null }
  | {
    accion: "cobrar"
    id: string
    items: ItemPedido[]
    efectivo: string
    rrpp: BeneficioRrpp | null
    movil: Movil | null
    // Con cuanto pago el cliente en efectivo (solo si hubo vuelto).
    pagaCon: string | null
  }
  | { accion: "estado"; id: string }
  | { accion: "cancelar"; id: string }
  | { accion: "cobros" }
  | { accion: "mesas" }
  | { accion: "reservar"; id: string; mesa: string; cliente: string; telefono: string | null }
  | { accion: "cancelar_reserva"; reserva: string; motivo: string }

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

function centavosDe(v: string): number {
  const [e, d = ""] = v.split(".")
  return Number(e) * 100 + Number(d.padEnd(2, "0"))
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

// Cajero Movil (archivo 38): { mesa: {id, cliente, monto?} } para cobrar una
// mesa (venderla, senarla con un monto menor o pagar lo que falta de una
// reserva) o { consumo: {reserva, usar} } para cobrar un pedido de una mesa.
const TELEFONO = /^[0-9+() -]{1,30}$/
function movil(c: Record<string, unknown>): Movil | null | string {
  const { mesa, consumo } = c
  if (mesa !== undefined && mesa !== null && consumo !== undefined && consumo !== null) {
    return "Elegí vender la mesa o cobrarle un pedido, no las dos."
  }
  if (mesa !== undefined && mesa !== null) {
    if (typeof mesa !== "object" || Array.isArray(mesa)) return "Mesa inválida."
    const { id, cliente, monto } = mesa as Record<string, unknown>
    if (typeof id !== "string" || !UUID.test(id)) return "Mesa inválida."
    const nombre = typeof cliente === "string" ? cliente.trim() : ""
    if (nombre.length > 80) return "El nombre del cliente puede tener hasta 80 caracteres."
    let m: string | null = null
    if (monto !== undefined && monto !== null && monto !== "") {
      const t = typeof monto === "number" && Number.isFinite(monto) ? String(monto) : typeof monto === "string" ? monto.trim() : ""
      if (!MONTO.test(t) || Number(t) <= 0) return "Monto de la mesa inválido."
      m = t
    }
    return { mesa: id.toLowerCase(), cliente: nombre || null, monto: m }
  }
  if (consumo !== undefined && consumo !== null) {
    if (typeof consumo !== "object" || Array.isArray(consumo)) return "Mesa inválida."
    const { reserva, usar } = consumo as Record<string, unknown>
    if (typeof reserva !== "string" || !UUID.test(reserva)) return "Mesa inválida."
    return { reserva: reserva.toLowerCase(), usar: usar === true }
  }
  return null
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
    case "mesas":
      return { ok: true, pedido: { accion: c.accion } }
    case "cotizar": {
      const it = items(c.items)
      if (typeof it === "string") return { ok: false, error: it }
      const r = rrpp(c.rrpp, false)
      if (typeof r === "string") return { ok: false, error: r }
      const m = movil(c)
      if (typeof m === "string") return { ok: false, error: m }
      const reserva = m && "reserva" in m ? m.reserva : null
      return { ok: true, pedido: { accion: "cotizar", items: it, rrpp: r, reserva } }
    }
    case "cobrar": {
      if (!id) return { ok: false, error: "Falta el id del cobro." }
      const m = movil(c)
      if (typeof m === "string") return { ok: false, error: m }
      // La venta de una mesa no lleva productos: el precio es el del plano.
      const sinItems = m !== null && "mesa" in m
      if (sinItems && Array.isArray(c.items) && c.items.length > 0) {
        return { ok: false, error: "La venta de una mesa no lleva productos." }
      }
      const it = sinItems ? [] : items(c.items)
      if (typeof it === "string") return { ok: false, error: it }
      const ef = efectivo(c.efectivo)
      if (ef === null) return { ok: false, error: "Efectivo inválido." }
      const r = rrpp(c.rrpp, true)
      if (typeof r === "string") return { ok: false, error: r }
      if (r?.tipo === "free" && Number(ef) !== 0) return { ok: false, error: "Un free no lleva efectivo." }
      if (r && m) return { ok: false, error: "El Cajero Móvil no da beneficios RRPP." }
      // Paga con: mas que el efectivo a cobrar (si es igual, no hubo vuelto).
      let pagaCon: string | null = null
      if (c.pagaCon !== undefined && c.pagaCon !== null && c.pagaCon !== "") {
        const pc = efectivo(c.pagaCon)
        if (pc === null) return { ok: false, error: "Paga con inválido." }
        if (Number(ef) <= 0) return { ok: false, error: "Paga con solo va con efectivo." }
        if (centavosDe(pc) < centavosDe(ef)) return { ok: false, error: "Paga con no puede ser menos que el efectivo." }
        if (centavosDe(pc) > centavosDe(ef)) pagaCon = pc
      }
      return { ok: true, pedido: { accion: "cobrar", id, items: it, efectivo: ef, rrpp: r, movil: m, pagaCon } }
    }
    case "estado":
    case "cancelar":
      return id ? { ok: true, pedido: { accion: c.accion, id } } : { ok: false, error: "Falta el id del cobro." }
    case "reservar": {
      if (!id) return { ok: false, error: "Falta el id de la reserva." }
      if (typeof c.mesa !== "string" || !UUID.test(c.mesa)) return { ok: false, error: "Mesa inválida." }
      const cliente = typeof c.cliente === "string" ? c.cliente.trim() : ""
      if (cliente === "") return { ok: false, error: "Escribí el nombre del cliente." }
      if (cliente.length > 80) return { ok: false, error: "El nombre del cliente puede tener hasta 80 caracteres." }
      const tel = typeof c.telefono === "string" ? c.telefono.trim() : ""
      if (tel !== "" && !TELEFONO.test(tel)) return { ok: false, error: "Teléfono inválido." }
      return {
        ok: true,
        pedido: { accion: "reservar", id, mesa: c.mesa.toLowerCase(), cliente, telefono: tel || null },
      }
    }
    case "cancelar_reserva": {
      if (typeof c.reserva !== "string" || !UUID.test(c.reserva)) return { ok: false, error: "Reserva inválida." }
      const motivo = typeof c.motivo === "string" ? c.motivo.trim() : ""
      if (motivo === "") return { ok: false, error: "Escribí el motivo." }
      if (motivo.length > 200) return { ok: false, error: "El motivo no puede pasar de 200 caracteres." }
      return { ok: true, pedido: { accion: "cancelar_reserva", reserva: c.reserva.toLowerCase(), motivo } }
    }
    default:
      return { ok: false, error: "Acción desconocida." }
  }
}
