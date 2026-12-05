// Caja RRPP (archivo 24, reglas 37 a 41): textos del panel para los
// descuentos y free de cada linea y para la vista de control v_rrpp_issues.
// Todo es puro: los montos los calcula la base; aca solo se formatean.
import { formatearMonto, formatearPorcentaje, type Monto } from "./formato"

export type TipoRrpp = "percentage" | "fixed" | "free"

export const TIPO_RRPP: Record<TipoRrpp, string> = {
  percentage: "Descuento por porcentaje",
  fixed: "Descuento fijo por unidad",
  free: "Free",
}

// Linea de una venta con descuento o free RRPP (sale_items).
export type LineaRrpp = {
  rrpp_kind: TipoRrpp | null
  rrpp_value: Monto | null
  rrpp_reason: string | null
  discount_amount: Monto
}

// "Free", "Descuento RRPP 10 %" o "Descuento RRPP $500,00 por unidad".
// Sin rrpp_kind, null (la linea no tiene beneficio RRPP).
export function describirDescuentoRrpp(linea: Pick<LineaRrpp, "rrpp_kind" | "rrpp_value">): string | null {
  switch (linea.rrpp_kind) {
    case "free":
      return "Free"
    case "percentage":
      return `Descuento RRPP ${formatearPorcentaje(linea.rrpp_value ?? "0")}`
    case "fixed":
      return `Descuento RRPP ${formatearMonto(linea.rrpp_value ?? "0")} por unidad`
    default:
      return null
  }
}

// ---------------------------------------------------------------------
// Totales por noche y Caja RRPP (v_rrpp_night_totals)
// ---------------------------------------------------------------------
export type TotalRrpp = {
  cashier_user_id: string
  cashier_name: string
  sales_count: number
  collected: Monto
  discount_lines: number
  discount_amount: Monto
  free_units: number
  free_cost: Monto
  free_list_value: Monto
  total_benefit: Monto
  night_limit: Monto | null
  excess_amount: Monto
  limit_exceeded: boolean
}

// ---------------------------------------------------------------------
// Control (v_rrpp_issues): alertas para el encargado
// ---------------------------------------------------------------------
export type CodigoProblemaRrpp =
  | "below_cost"
  | "wrong_amount"
  | "not_rrpp_sale"
  | "taxes_on_rrpp_sale"
  | "night_limit_exceeded"
  | "missing_taxes"
  | "inactive_cashier"

export const ETIQUETA_PROBLEMA_RRPP: Record<CodigoProblemaRrpp, string> = {
  below_cost: "Cobrado por debajo del costo",
  wrong_amount: "Descuento mal calculado",
  not_rrpp_sale: "Descuento RRPP de un cajero común",
  taxes_on_rrpp_sale: "Impuestos en venta RRPP",
  night_limit_exceeded: "Tope de la noche superado",
  missing_taxes: "Venta sin impuestos (cajero común)",
  inactive_cashier: "Caja RRPP inactiva",
}

export type ProblemaRrpp = {
  issue: string
  sale_id: string | null
  ticket_number: string | null
  sale_item_id: string | null
  cashier_user_id: string
  cashier_name: string
  product_name: string | null
  rrpp_kind: TipoRrpp | null
  rrpp_reason: string | null
  amount: Monto | null
  expected_amount: Monto | null
  occurred_at: string
}

export function etiquetaProblemaRrpp(issue: string): string {
  return ETIQUETA_PROBLEMA_RRPP[issue as CodigoProblemaRrpp] ?? issue
}

// Que significan amount y expected_amount en cada problema (archivo 24, F6).
// night_limit_exceeded no trae venta (sale_id, ticket y producto vacios);
// missing_taxes e inactive_cashier traen la venta pero no una linea.
export function detalleProblemaRrpp(p: Pick<ProblemaRrpp, "issue" | "amount" | "expected_amount">): string {
  const monto = formatearMonto(p.amount)
  const esperado = formatearMonto(p.expected_amount)
  switch (p.issue) {
    case "below_cost":
      return `Cobrado ${monto}; costo ${esperado}`
    case "wrong_amount":
      return `Descuento ${monto}; debía ser ${esperado}`
    case "not_rrpp_sale":
      return `Descuento ${monto}`
    case "taxes_on_rrpp_sale":
      return `Impuestos ${monto}`
    case "night_limit_exceeded":
      return `Beneficio ${monto}; tope ${esperado}`
    case "missing_taxes":
      return `Pagado con métodos con impuesto: ${monto}`
    case "inactive_cashier":
      return `Total de la venta: ${monto}`
    default:
      return monto
  }
}
