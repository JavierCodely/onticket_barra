// Lista de Productos: buscar, ordenar, margen y estado del stock. Cuentas en
// centavos (BigInt), nunca con float (regla 6). Solo muestra: el stock lo
// suma la base (regla 10) y los precios no se recalculan aca.
import { aCentavos, deCentavos, porcentaje } from "./combos"
import type { Monto } from "./formato"

export type OrdenProductos = "nombre" | "stock" | "precio" | "margen"

export const OPCIONES_ORDEN: { value: OrdenProductos; label: string }[] = [
  { value: "nombre", label: "Nombre (A-Z)" },
  { value: "stock", label: "Menos stock primero" },
  { value: "precio", label: "Mayor precio primero" },
  { value: "margen", label: "Mayor margen primero" },
]

// Margen antes de impuestos: precio general - costo, y su % sobre el precio.
// Los impuestos dependen del metodo de pago (se ven en la vista previa).
export function margenDe(price: Monto, cost: Monto): { monto: string; centavos: bigint; porcentaje: string | null } {
  const c = aCentavos(price) - aCentavos(cost)
  return { monto: deCentavos(c), centavos: c, porcentaje: porcentaje(c, aCentavos(price)) }
}

// Stock del deposito: "sin" (0 o negativo), "bajo" (menos que una caja si
// viene por caja; si no, menos de STOCK_BAJO unidades) o "ok".
export const STOCK_BAJO = 6
export type EstadoStock = "sin" | "bajo" | "ok"
export function estadoStock(cantidad: number, unidadesPorCaja: number | null): EstadoStock {
  if (cantidad <= 0) return "sin"
  return cantidad < (unidadesPorCaja ?? STOCK_BAJO) ? "bajo" : "ok"
}

// Sin tildes ni mayusculas, para buscar "fernet" y encontrar "Fernét".
export function paraBuscar(texto: string): string {
  return texto.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim()
}

type Fila = { id: string; name: string; sku: string | null; price: Monto; cost: Monto; active: boolean }

export function filtrarYOrdenar<P extends Fila>(
  productos: P[],
  o: { busqueda: string; orden: OrdenProductos; ocultarInhabilitados: boolean; enDeposito: (id: string) => number },
): P[] {
  const q = paraBuscar(o.busqueda)
  const lista = productos.filter(
    (p) =>
      (!o.ocultarInhabilitados || p.active) &&
      (!q || paraBuscar(p.name).includes(q) || (p.sku !== null && paraBuscar(p.sku).includes(q))),
  )
  const porNombre = (a: P, b: P) => a.name.localeCompare(b.name, "es")
  const comparar = (a: bigint, b: bigint) => (a < b ? -1 : a > b ? 1 : 0)
  return lista.sort((a, b) => {
    let r = 0
    if (o.orden === "stock") r = o.enDeposito(a.id) - o.enDeposito(b.id)
    else if (o.orden === "precio") r = comparar(aCentavos(b.price), aCentavos(a.price))
    else if (o.orden === "margen") r = comparar(margenDe(b.price, b.cost).centavos, margenDe(a.price, a.cost).centavos)
    return r || porNombre(a, b)
  })
}
