// Recarga (deposito -> barra) y devolucion (barra -> deposito) hechas por
// el bartender (archivo 28). Funcionan sin internet: la fila queda en la
// base local y sube por pos-upload. El servidor la acepta aunque el
// deposito no alcance (regla 15) y la marca; aca se frena antes, con lo
// que la barra ve.
import type { DireccionRecarga, FilaRecarga, StockProducto } from "./repositorio"
import type { SesionBarra } from "./sesion"
import { nuevoUuid } from "@/lib/uuid"

export const MAX_CANTIDAD = 100000

export type Unidad = "unidades" | "cajas"

export type CantidadValida = { ok: true; cantidad: number } | { ok: false; error: string }

// Cantidad en unidades (el libro guarda siempre unidades, regla 10). Con
// "cajas" se multiplica por las unidades que trae cada caja.
export function validarCantidad(
  texto: string,
  unidad: Unidad,
  direccion: DireccionRecarga,
  producto: StockProducto,
): CantidadValida {
  const limpio = texto.trim()
  if (!/^\d+$/.test(limpio)) return { ok: false, error: "Escribí un número entero." }
  const n = Number(limpio)
  if (n < 1) return { ok: false, error: "Tiene que ser 1 o más." }
  const porCaja = unidad === "cajas" ? (producto.units_per_box ?? 1) : 1
  const cantidad = n * porCaja
  if (cantidad > MAX_CANTIDAD) return { ok: false, error: `Como mucho ${MAX_CANTIDAD} unidades.` }
  if (direccion === "to_bar") {
    if (producto.en_deposito === null) return { ok: false, error: "No hay un depósito para recargar." }
    if (cantidad > producto.en_deposito) {
      return { ok: false, error: `En el depósito hay ${Math.max(producto.en_deposito, 0)}.` }
    }
  } else if (cantidad > producto.en_barra) {
    return { ok: false, error: `En la barra hay ${Math.max(producto.en_barra, 0)}.` }
  }
  return { ok: true, cantidad }
}

export function armarRecarga(
  sesion: SesionBarra,
  depositoId: string,
  productId: string,
  direccion: DireccionRecarga,
  cantidad: number,
  ahora: Date,
  nuevoId: () => string = nuevoUuid,
): FilaRecarga {
  return {
    id: nuevoId(),
    club_id: sesion.club.id,
    location_id: sesion.barraId,
    storage_location_id: depositoId,
    product_id: productId,
    direction: direccion,
    quantity: cantidad,
    user_id: sesion.persona.id,
    occurred_at: ahora.toISOString(),
  }
}
