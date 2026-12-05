// Sustitucion en la barra (regla 20). Si falta un producto, la barra
// entrega otro. Lo cobrado no cambia; la diferencia de lista la absorbe el
// club. Nombre, precio y costo del entregado los copia la base del catalogo
// (archivo 27): aca solo se elige que y cuanto.
//
// Las mismas reglas las vuelve a controlar la base (archivo 17): esto es
// solo para que la pantalla no ofrezca lo que se va a rechazar.
import type { FilaSustitucion, ItemVenta, ProductoLocal } from "./repositorio"
import type { SesionBarra } from "./sesion"

export const MOTIVOS: { valor: FilaSustitucion["reason"]; texto: string }[] = [
  { valor: "out_of_stock", texto: "No hay stock" },
  { valor: "customer_request", texto: "Lo pidió el cliente" },
  { valor: "damaged", texto: "Producto dañado" },
  { valor: "other", texto: "Otro" },
]

export type PedidoSustitucion = {
  item: ItemVenta
  // En un combo: cual de sus productos se sustituye.
  componenteId: string | null
  sustituto: ProductoLocal | null
  cantidad: number
  motivo: FilaSustitucion["reason"]
}

// Cuantas unidades de ese producto (o de ese producto del combo) quedan
// por sustituir.
export function disponibles(item: ItemVenta, componenteId: string | null): number {
  if (!item.es_combo) return Math.max(0, item.quantity - item.sustituidas)
  const c = item.componentes.find((x) => x.product_id === componenteId)
  if (!c) return 0
  return Math.max(0, item.quantity * c.quantity - (item.sustituidas_por_componente[c.product_id] ?? 0))
}

export function original(item: ItemVenta, componenteId: string | null): { id: string; nombre: string } | null {
  if (!item.es_combo) return { id: item.product_id, nombre: item.product_name }
  const c = item.componentes.find((x) => x.product_id === componenteId)
  return c ? { id: c.product_id, nombre: c.name } : null
}

export function validarSustitucion(p: PedidoSustitucion): string | null {
  const orig = original(p.item, p.componenteId)
  if (!orig) return "Elegí qué producto del combo se cambia."
  if (!p.sustituto) return "Elegí qué producto se entrega."
  if (p.sustituto.kind === "combo") return "Se entrega un producto, no un combo."
  if (p.sustituto.active !== 1) return "Ese producto está inhabilitado."
  if (p.sustituto.id === orig.id) return "Elegí un producto distinto del vendido."
  if (!Number.isInteger(p.cantidad) || p.cantidad < 1) return "La cantidad tiene que ser 1 o más."
  const max = disponibles(p.item, p.componenteId)
  if (max === 0) return "Ya se sustituyeron todas las unidades."
  if (p.cantidad > max) return `Como mucho ${max} ${max === 1 ? "unidad" : "unidades"}.`
  return null
}

export function armarSustitucion(
  p: PedidoSustitucion,
  saleId: string,
  sesion: SesionBarra,
  id: string,
  ahora: Date,
): FilaSustitucion {
  const orig = original(p.item, p.componenteId)
  if (!orig || !p.sustituto) throw new Error("Sustitucion incompleta")
  return {
    id,
    club_id: sesion.club.id,
    sale_id: saleId,
    sale_item_id: p.item.id,
    quantity: p.cantidad,
    reason: p.motivo,
    original_product_id: orig.id,
    original_product_name: orig.nombre,
    substitute_product_id: p.sustituto.id,
    substitute_product_name: p.sustituto.name,
    component_product_id: p.item.es_combo ? orig.id : null,
    location_id: sesion.barraId,
    authorized_by_user_id: sesion.persona.id,
    occurred_at: ahora.toISOString(),
  }
}
