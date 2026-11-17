import { AlertTriangle } from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { formatearFechaHora, formatearMonto } from "@/lib/formato"
import {
  detalleProblemaRrpp,
  etiquetaProblemaRrpp,
  TIPO_RRPP,
  type ProblemaRrpp,
  type TotalRrpp,
} from "@/lib/rrpp"
import { cn } from "@/lib/utils"

// ---------------------------------------------------------------------
// Caja RRPP de la noche elegida (archivo 24, reglas 37 a 41). Los montos
// los calcula la base (v_rrpp_night_totals); aca solo se muestran. Abajo,
// las alertas de control (v_rrpp_issues) para el encargado: nada se
// rechaza en el servidor (regla 15), se marca.
// ---------------------------------------------------------------------
export function ResumenRrpp({
  totales,
  problemas,
  error,
}: {
  totales: TotalRrpp[]
  problemas: ProblemaRrpp[]
  error: boolean
}) {
  return (
    <section className="flex flex-col gap-3" aria-labelledby="titulo-rrpp">
      <div className="flex min-w-0 flex-col gap-0.5">
        <h2 id="titulo-rrpp" className="text-lg font-semibold">
          Caja RRPP de la noche
        </h2>
        <p className="text-sm text-muted-foreground">
          Descuentos y free dados por cada Caja RRPP. El beneficio suma los descuentos y el costo de los free: es lo
          que cuenta para el tope.
        </p>
      </div>

      {error ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>No se pudo cargar el resumen de Caja RRPP.</AlertDescription>
        </Alert>
      ) : totales.length === 0 ? (
        <p className="text-sm text-muted-foreground">No hubo ventas de Caja RRPP en esta noche.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-xs">
          <table className="w-full min-w-[52rem] text-sm" aria-label="Totales de Caja RRPP">
            <thead className="bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="p-3 font-medium">Caja RRPP</th>
                <th className="p-3 text-right font-medium">Ventas</th>
                <th className="p-3 text-right font-medium">Cobrado</th>
                <th className="p-3 text-right font-medium">Descuentos</th>
                <th className="p-3 text-right font-medium">Free</th>
                <th className="p-3 text-right font-medium">Beneficio total</th>
                <th className="p-3 text-right font-medium">Tope</th>
                <th className="p-3 text-right font-medium">Exceso</th>
              </tr>
            </thead>
            <tbody>
              {totales.map((t) => (
                <tr
                  key={t.cashier_user_id}
                  aria-label={`Caja RRPP ${t.cashier_name}`}
                  className={cn(
                    "border-t border-border transition-colors hover:bg-muted/30",
                    t.limit_exceeded && "bg-destructive/10 hover:bg-destructive/15",
                  )}
                >
                  <td className="p-3 font-medium">
                    <span className="flex flex-wrap items-center gap-2">
                      {t.cashier_name}
                      {t.limit_exceeded && <Badge variant="destructive">Tope superado</Badge>}
                    </span>
                  </td>
                  <td className="p-3 text-right tabular-nums">{t.sales_count}</td>
                  <td className="p-3 text-right tabular-nums">{formatearMonto(t.collected)}</td>
                  <td className="p-3 text-right tabular-nums">
                    {formatearMonto(t.discount_amount)}
                    <div className="text-xs text-muted-foreground">
                      {t.discount_lines} línea{Number(t.discount_lines) === 1 ? "" : "s"}
                    </div>
                  </td>
                  <td className="p-3 text-right tabular-nums">
                    {t.free_units} u.
                    <div className="text-xs text-muted-foreground">a costo {formatearMonto(t.free_cost)}</div>
                  </td>
                  <td
                    className="p-3 text-right font-semibold tabular-nums"
                    aria-label={`Beneficio de ${t.cashier_name}: ${formatearMonto(t.total_benefit)}`}
                  >
                    {formatearMonto(t.total_benefit)}
                  </td>
                  <td className="p-3 text-right tabular-nums">
                    {t.night_limit === null ? (
                      <span className="text-muted-foreground">Sin tope</span>
                    ) : (
                      formatearMonto(t.night_limit)
                    )}
                  </td>
                  <td
                    className={cn("p-3 text-right tabular-nums", t.limit_exceeded && "font-semibold text-destructive")}
                    aria-label={`Exceso de ${t.cashier_name}: ${formatearMonto(t.excess_amount)}`}
                  >
                    {formatearMonto(t.excess_amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!error && problemas.length > 0 && (
        <div className="flex flex-col gap-2" role="region" aria-label="Alertas de Caja RRPP">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <AlertTriangle aria-hidden className="size-4 text-destructive" />
            Alertas para el encargado ({problemas.length})
          </h3>
          <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-xl border border-destructive/40 bg-card text-sm shadow-xs">
            {problemas.map((p, i) => (
              <li key={`${p.issue}-${p.sale_item_id ?? p.sale_id ?? p.cashier_user_id}-${i}`} className="flex flex-col gap-1 p-3">
                <span className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{etiquetaProblemaRrpp(p.issue)}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">{formatearFechaHora(p.occurred_at)}</span>
                </span>
                <span className="break-words text-muted-foreground">
                  {[
                    p.cashier_name,
                    p.ticket_number ? `Ticket ${p.ticket_number}` : null,
                    p.product_name,
                    p.rrpp_kind ? TIPO_RRPP[p.rrpp_kind] : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                <span className="tabular-nums">{detalleProblemaRrpp(p)}</span>
                {p.rrpp_reason && <span className="break-words text-xs text-muted-foreground">Motivo: {p.rrpp_reason}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
