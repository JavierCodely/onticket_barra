import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { SlidersHorizontal } from "lucide-react"
import type { SupabaseClient } from "@supabase/supabase-js"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Selector } from "@/features/club/Selector"
import {
  FILTROS_VACIOS,
  LIMITE_VENTAS,
  agregarCambio,
  detalleDeVenta,
  impuestosDeNoche,
  listarCajas,
  listarMetodosPago,
  listarNoches,
  listarPersonal,
  listarVentas,
  resumenDeNoche,
  suscribirCambios,
  type Caja,
  type DetalleVenta,
  type FiltrosVentas,
  type ImpuestoMetodo,
  type MetodoPago,
  type Noche,
  type Persona,
  type ResumenCaja,
  type Venta,
} from "@/lib/datos"
import { formatearFechaHora, formatearHora, formatearMonto, sumarMontos } from "@/lib/formato"
import { esRolDeCaja } from "@/lib/roles"
import { describirDescuentoRrpp } from "@/lib/rrpp"
import { cn } from "@/lib/utils"
import { validarCambio } from "@/lib/validaciones"

type Props = {
  client: SupabaseClient
  clubId: string
  nocheAbierta: Noche | null
}

export const ESTADO_VENTA = { pending: "Pendiente", delivered: "Retirado" } as const

export function VentasPage({ client, clubId, nocheAbierta }: Props) {
  const [noches, setNoches] = useState<Noche[]>([])
  const [cajas, setCajas] = useState<Caja[]>([])
  const [cajeros, setCajeros] = useState<Persona[]>([])
  const [metodos, setMetodos] = useState<MetodoPago[]>([])
  const [filtros, setFiltros] = useState<FiltrosVentas | null>(null)
  const [ventas, setVentas] = useState<Venta[]>([])
  const [resumen, setResumen] = useState<ResumenCaja[]>([])
  const [impuestos, setImpuestos] = useState<ImpuestoMetodo[]>([])
  const [verFiltros, setVerFiltros] = useState(false)
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [enVivo, setEnVivo] = useState(false)
  const [ventaElegida, setVentaElegida] = useState<Venta | null>(null)
  const [cambioPara, setCambioPara] = useState<ResumenCaja | null>(null)

  // Catalogos para los filtros. Por defecto se muestra la noche en curso
  // (o la ultima).
  useEffect(() => {
    let vigente = true
    Promise.all([
      listarNoches(client, clubId),
      listarCajas(client, clubId),
      listarPersonal(client, clubId),
      listarMetodosPago(client),
    ])
      .then(([n, c, p, m]) => {
        if (!vigente) return
        setNoches(n)
        setCajas(c)
        // Venden: cajeros y Caja RRPP
        setCajeros(p.filter((x) => esRolDeCaja(x.role)))
        setMetodos(m)
        setFiltros((actual) => actual ?? { ...FILTROS_VACIOS, nocheId: n[0]?.id ?? "" })
      })
      .catch(() => {
        if (!vigente) return
        setError("No se pudieron cargar los filtros.")
        setFiltros((actual) => actual ?? FILTROS_VACIOS)
      })
    return () => {
      vigente = false
    }
  }, [client, clubId])

  // Si se inicia una noche nueva, se agrega a la lista y pasa a ser la vista.
  useEffect(() => {
    if (!nocheAbierta) return
    setNoches((prev) => (prev.some((n) => n.id === nocheAbierta.id) ? prev : [nocheAbierta, ...prev]))
    setFiltros((actual) =>
      actual && actual.nocheId !== nocheAbierta.id ? { ...actual, nocheId: nocheAbierta.id } : actual,
    )
  }, [nocheAbierta])

  const recargar = useCallback(async () => {
    if (!filtros) return
    const nocheId = filtros.nocheId
    // Impuestos por metodo (archivo 31) aparte: sin la vista, el resumen se ve igual.
    const impuestosListos = (nocheId ? impuestosDeNoche(client, nocheId) : Promise.resolve([]))
      .then(setImpuestos)
      .catch(() => setImpuestos([]))
    try {
      const [v, r] = await Promise.all([
        listarVentas(client, clubId, filtros),
        filtros.nocheId ? resumenDeNoche(client, filtros.nocheId) : Promise.resolve([]),
      ])
      setVentas(v)
      setResumen(r)
      setError(null)
    } catch {
      setError("No se pudieron cargar las ventas.")
    } finally {
      setCargando(false)
    }
    await impuestosListos
  }, [client, clubId, filtros])

  useEffect(() => {
    void recargar()
  }, [recargar])

  // Tiempo real: una venta nueva, un pago, un retiro (la barra escanea el
  // QR) o un cambio de caja vuelven a leer la lista y el resumen.
  const ultimoRecargar = useRef(recargar)
  useEffect(() => {
    ultimoRecargar.current = recargar
  }, [recargar])
  useEffect(() => {
    let espera: ReturnType<typeof setTimeout> | undefined
    const desuscribir = suscribirCambios(
      client,
      clubId,
      ["sales", "sale_payments", "cash_register_floats"],
      () => {
        clearTimeout(espera)
        espera = setTimeout(() => void ultimoRecargar.current(), 300)
      },
      setEnVivo,
    )
    return () => {
      clearTimeout(espera)
      desuscribir()
    }
  }, [client, clubId])

  const etiquetaMetodo = useCallback((code: string) => metodos.find((m) => m.code === code)?.label ?? code, [metodos])

  if (!filtros) return <p className="text-sm text-muted-foreground">Cargando ventas...</p>

  const nocheElegida = noches.find((n) => n.id === filtros.nocheId) ?? null
  const nocheEnCurso = nocheElegida !== null && nocheAbierta?.id === nocheElegida.id
  const resumenVisible = filtros.cajaId ? resumen.filter((r) => r.cash_register_id === filtros.cajaId) : resumen
  const impuestosVisibles = filtros.cajaId ? impuestos.filter((i) => i.cash_register_id === filtros.cajaId) : impuestos

  return (
    <div className="flex w-full max-w-6xl flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Ventas</h1>
          <p className="text-sm text-muted-foreground">En tiempo real, con el resumen de caja de la noche.</p>
        </div>
        <Badge variant={enVivo ? "default" : "secondary"} aria-live="polite">
          {enVivo ? "En vivo" : "Sin conexión en vivo"}
        </Badge>
      </div>

      {!nocheAbierta && (
        <Alert>
          <AlertDescription>
            No hay una noche en curso: los posnets no venden hasta que se presione "Iniciar noche".
          </AlertDescription>
        </Alert>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant={verFiltros ? "secondary" : "outline"}
          className="min-h-11 sm:min-h-9"
          aria-expanded={verFiltros}
          aria-controls="filtros-ventas"
          onClick={() => setVerFiltros((v) => !v)}
        >
          <SlidersHorizontal aria-hidden />
          Filtros
          {filtrosActivos(filtros) > 0 && (
            <Badge className="ml-1" aria-label={`${filtrosActivos(filtros)} filtros activos`}>
              {filtrosActivos(filtros)}
            </Badge>
          )}
        </Button>
        <span className="min-w-0 truncate text-sm text-muted-foreground">
          {nocheElegida
            ? nocheEnCurso
              ? "Noche en curso"
              : `Noche del ${formatearFechaHora(nocheElegida.started_at)}`
            : "Todas las noches"}
        </span>
        {filtrosActivos(filtros) > 0 && (
          <Button
            variant="ghost"
            className="min-h-11 sm:min-h-9"
            onClick={() => setFiltros({ ...FILTROS_VACIOS, nocheId: filtros.nocheId })}
          >
            Limpiar
          </Button>
        )}
      </div>

      {verFiltros && (
        <Filtros
          filtros={filtros}
          onCambiar={setFiltros}
          noches={noches}
          nocheAbiertaId={nocheAbierta?.id ?? null}
          cajas={cajas}
          cajeros={cajeros}
          metodos={metodos.filter((m) => m.active)}
        />
      )}

      {error && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {nocheElegida && (
        <ResumenNoche
          resumen={resumenVisible}
          impuestos={impuestosVisibles}
          enCurso={nocheEnCurso}
          onAgregarCambio={(caja) => setCambioPara(caja)}
        />
      )}

      <ListaVentas ventas={ventas} cargando={cargando} etiquetaMetodo={etiquetaMetodo} onElegir={setVentaElegida} />

      <DetalleVentaSheet
        client={client}
        venta={ventaElegida}
        etiquetaMetodo={etiquetaMetodo}
        onCerrar={() => setVentaElegida(null)}
      />

      {nocheElegida && (
        <AgregarCambioDialog
          client={client}
          clubId={clubId}
          nocheId={nocheElegida.id}
          caja={cambioPara}
          onCerrar={() => setCambioPara(null)}
          onGuardado={async () => {
            setCambioPara(null)
            await recargar()
          }}
        />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------
// Filtros: noche, fechas, metodo, cajero, caja y estado. Ocultos detras
// del boton Filtros (cuenta los activos; la noche no cuenta: siempre hay una
// elegida y se ve al lado del boton).
// ---------------------------------------------------------------------
export function filtrosActivos(f: FiltrosVentas): number {
  return [f.desde, f.hasta, f.metodo, f.cajeroId, f.cajaId, f.estado, f.rrpp, f.vuelto ?? ""].filter((v) => v !== "").length
}

function Filtros({
  filtros,
  onCambiar,
  noches,
  nocheAbiertaId,
  cajas,
  cajeros,
  metodos,
}: {
  filtros: FiltrosVentas
  onCambiar: (f: FiltrosVentas) => void
  noches: Noche[]
  nocheAbiertaId: string | null
  cajas: Caja[]
  cajeros: Persona[]
  metodos: MetodoPago[]
}) {
  const poner = (cambio: Partial<FiltrosVentas>) => onCambiar({ ...filtros, ...cambio })
  const etiquetaNoche = (n: Noche) =>
    n.id === nocheAbiertaId
      ? `En curso (desde ${formatearFechaHora(n.started_at)})`
      : `${formatearFechaHora(n.started_at)} a ${n.ended_at ? formatearHora(n.ended_at) : "…"}`

  return (
    <Card id="filtros-ventas" role="region" aria-label="Filtros de ventas">
      <CardContent className="grid gap-3 pt-4 sm:grid-cols-2 lg:grid-cols-4">
        <FiltroCampo id="f-noche" etiqueta="Noche">
          <Selector
            id="f-noche"
            value={filtros.nocheId}
            onChange={(v) => poner({ nocheId: v })}
            vacio="Todas las noches"
            opciones={noches.map((n) => ({ value: n.id, label: etiquetaNoche(n) }))}
          />
        </FiltroCampo>
        <FiltroCampo id="f-desde" etiqueta="Desde">
          <Input
            id="f-desde"
            type="date"
            className="h-11 sm:h-9"
            value={filtros.desde}
            onChange={(e) => poner({ desde: e.target.value })}
          />
        </FiltroCampo>
        <FiltroCampo id="f-hasta" etiqueta="Hasta">
          <Input
            id="f-hasta"
            type="date"
            className="h-11 sm:h-9"
            value={filtros.hasta}
            onChange={(e) => poner({ hasta: e.target.value })}
          />
        </FiltroCampo>
        <FiltroCampo id="f-metodo" etiqueta="Método de pago">
          <Selector
            id="f-metodo"
            value={filtros.metodo}
            onChange={(v) => poner({ metodo: v })}
            vacio="Todos"
            opciones={[...metodos.map((m) => ({ value: m.code, label: m.label })), { value: "mixto", label: "Mixto" }]}
          />
        </FiltroCampo>
        <FiltroCampo id="f-cajero" etiqueta="Cajero/a">
          <Selector
            id="f-cajero"
            value={filtros.cajeroId}
            onChange={(v) => poner({ cajeroId: v })}
            vacio="Todos"
            opciones={cajeros.map((c) => ({ value: c.id, label: c.full_name }))}
          />
        </FiltroCampo>
        <FiltroCampo id="f-caja" etiqueta="Caja">
          <Selector
            id="f-caja"
            value={filtros.cajaId}
            onChange={(v) => poner({ cajaId: v })}
            vacio="Todas"
            opciones={cajas.map((c) => ({ value: c.id, label: c.name }))}
          />
        </FiltroCampo>
        <FiltroCampo id="f-rrpp" etiqueta="Tipo de venta">
          <Selector
            id="f-rrpp"
            value={filtros.rrpp}
            onChange={(v) => poner({ rrpp: v as FiltrosVentas["rrpp"] })}
            vacio="Todas"
            opciones={[
              { value: "si", label: "Solo Caja RRPP" },
              { value: "no", label: "Sin Caja RRPP" },
            ]}
          />
        </FiltroCampo>
        <FiltroCampo id="f-vuelto" etiqueta="Vuelto en efectivo">
          <Selector
            id="f-vuelto"
            value={filtros.vuelto ?? ""}
            onChange={(v) => poner({ vuelto: v as FiltrosVentas["vuelto"] })}
            vacio="Todas"
            opciones={[{ value: "si", label: "Solo con vuelto" }]}
          />
        </FiltroCampo>
        <FiltroCampo id="f-estado" etiqueta="Estado">
          <Selector
            id="f-estado"
            value={filtros.estado}
            onChange={(v) => poner({ estado: v as FiltrosVentas["estado"] })}
            vacio="Todos"
            opciones={[
              { value: "pending", label: ESTADO_VENTA.pending },
              { value: "delivered", label: ESTADO_VENTA.delivered },
            ]}
          />
        </FiltroCampo>
        <div className="flex items-end">
          <Button
            variant="outline"
            className="min-h-11 w-full sm:min-h-9"
            onClick={() => onCambiar({ ...FILTROS_VACIOS, nocheId: filtros.nocheId })}
          >
            Limpiar filtros
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

function FiltroCampo({ id, etiqueta, children }: { id: string; etiqueta: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">
        {etiqueta}
      </label>
      {children}
    </div>
  )
}

// ---------------------------------------------------------------------
// Resumen de la noche. Efectivo = ventas en efectivo + cambio dado.
// Los totales los calcula la base (v_night_register_summary); aca solo se
// suman las filas de cada caja, en centavos.
// ---------------------------------------------------------------------
// Impuestos de un grupo de metodos, por nombre (mayor primero).
function impuestosDe(lista: ImpuestoMetodo[], metodos: string[] | null) {
  const porNombre = new Map<string, string[]>()
  for (const i of lista) {
    if (metodos && !metodos.includes(i.method)) continue
    porNombre.set(i.tax_name, [...(porNombre.get(i.tax_name) ?? []), String(i.amount)])
  }
  const filas = [...porNombre.entries()]
    .map(([nombre, montos]) => ({ nombre, monto: sumarMontos(montos) }))
    .filter((f) => Number(f.monto) !== 0)
    .sort((a, b) => Number(b.monto) - Number(a.monto))
  return { filas, total: sumarMontos(filas.map((f) => f.monto)) }
}

function restar(a: string, b: string): string {
  return sumarMontos([a, b.startsWith("-") ? b.slice(1) : `-${b}`])
}

function ResumenNoche({
  resumen,
  impuestos,
  enCurso,
  onAgregarCambio,
}: {
  resumen: ResumenCaja[]
  impuestos: ImpuestoMetodo[]
  enCurso: boolean
  onAgregarCambio: (caja: ResumenCaja) => void
}) {
  const total = (campo: keyof ResumenCaja) => sumarMontos(resumen.map((r) => r[campo] as string))
  const tickets = resumen.reduce((t, r) => t + Number(r.tickets), 0)
  const impEfectivo = impuestosDe(impuestos, ["cash"])
  const impPix = impuestosDe(impuestos, ["pix"])
  const impTransf = impuestosDe(impuestos, ["transfer", "mercadopago"])
  const impTodos = impuestosDe(impuestos, null)
  const transferBruto = sumarMontos([total("transfer_sales"), total("mercadopago_sales")])
  // Lo pagado con el inicio de una mesa ya se cobro con la mesa: no se suma dos veces.
  const consumoMesa = total("table_credit_sales")
  const vendido = restar(total("sales_total"), consumoMesa)
  const tarjetas = [
    {
      // Plata fisica en la caja: los impuestos no la cambian (se muestran aparte)
      titulo: "Efectivo en caja",
      valor: total("expected_cash"),
      detalle: `Ventas ${formatearMonto(total("cash_sales"))} + cambio ${formatearMonto(total("float_total"))}`,
      neto:
        impEfectivo.filas.length > 0
          ? `Ventas en efectivo sin impuestos ${formatearMonto(restar(total("cash_sales"), impEfectivo.total))}`
          : null,
      imp: impEfectivo,
    },
    {
      titulo: "PIX",
      valor: restar(total("pix_sales"), impPix.total),
      detalle: impPix.filas.length > 0 ? `Cobrado ${formatearMonto(total("pix_sales"))}` : null,
      neto: null,
      imp: impPix,
    },
    {
      titulo: "Transferencia",
      valor: restar(transferBruto, impTransf.total),
      detalle:
        [
          impTransf.filas.length > 0 ? `Cobrado ${formatearMonto(transferBruto)}` : null,
          Number(total("mercadopago_sales")) > 0
            ? `Transferencia ${formatearMonto(total("transfer_sales"))} + Mercado Pago ${formatearMonto(total("mercadopago_sales"))}`
            : null,
        ]
          .filter(Boolean)
          .join(" · ") || null,
      neto: null,
      imp: impTransf,
    },
    {
      titulo: "Total vendido",
      valor: restar(vendido, impTodos.total),
      detalle: [
        `${impTodos.filas.length > 0 ? `Cobrado ${formatearMonto(vendido)} · ` : ""}${tickets} ticket${tickets === 1 ? "" : "s"}`,
        Number(consumoMesa) > 0 ? `Consumo de mesa ${formatearMonto(consumoMesa)} (ya cobrado con la mesa)` : null,
      ]
        .filter(Boolean)
        .join(" · "),
      neto: null,
      imp: impTodos,
    },
  ]
  const impuestosDeCaja = (id: string) =>
    sumarMontos(impuestos.filter((i) => i.cash_register_id === id).map((i) => String(i.amount)))

  return (
    <section className="flex flex-col gap-3" aria-label="Resumen de la noche">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {tarjetas.map((t) => (
          <Card key={t.titulo}>
            <CardHeader className="pb-2">
              <CardDescription>{t.titulo}</CardDescription>
              <CardTitle className="numero-display text-2xl sm:text-[1.75rem]" aria-label={`${t.titulo}: ${formatearMonto(t.valor)}`}>
                {formatearMonto(t.valor)}
              </CardTitle>
            </CardHeader>
            {(t.detalle || t.neto || t.imp.filas.length > 0) && (
              <CardContent className="flex flex-col gap-1 pt-0 text-xs">
                {t.detalle && <p className="text-muted-foreground">{t.detalle}</p>}
                {t.neto && <p className="text-muted-foreground">{t.neto}</p>}
                {t.imp.filas.length > 0 && (
                  <ul className="flex flex-col gap-0.5 text-destructive" aria-label={`Impuestos de ${t.titulo}`}>
                    {t.imp.filas.map((f) => (
                      <li key={f.nombre} className="flex justify-between gap-2">
                        <span className="truncate">{f.nombre}</span>
                        <span className="tabular-nums">−{formatearMonto(f.monto)}</span>
                      </li>
                    ))}
                    {t.imp.filas.length > 1 && (
                      <li className="flex justify-between gap-2 border-t border-destructive/30 pt-0.5 font-semibold">
                        <span>Total impuestos</span>
                        <span className="tabular-nums">−{formatearMonto(t.imp.total)}</span>
                      </li>
                    )}
                  </ul>
                )}
              </CardContent>
            )}
          </Card>
        ))}
      </div>

      {resumen.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-xs">
          <table className="w-full min-w-[40rem] text-sm">
            <thead className="bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="p-3 font-medium">Caja</th>
                <th className="p-3 text-right font-medium">Cambio</th>
                <th className="p-3 text-right font-medium">Efectivo ventas</th>
                <th className="p-3 text-right font-medium">Efectivo en caja</th>
                <th className="p-3 text-right font-medium">PIX</th>
                <th className="p-3 text-right font-medium">Transferencia</th>
                <th className="p-3 text-right font-medium">Impuestos</th>
                <th className="p-3 text-right font-medium">Total</th>
                {enCurso && (
                  <th className="p-3 font-medium">
                    <span className="sr-only">Acciones</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {resumen.map((r) => (
                <tr key={r.cash_register_id} className="border-t border-border transition-colors hover:bg-muted/30">
                  <td className="p-3 font-medium">{r.cash_register_name}</td>
                  <td className="p-3 text-right tabular-nums">
                    {formatearMonto(r.float_total)}
                    {Number(r.added_float) !== 0 && (
                      <div className="text-xs text-muted-foreground">
                        inicial {formatearMonto(r.opening_float)} + {formatearMonto(r.added_float)}
                      </div>
                    )}
                  </td>
                  <td className="p-3 text-right tabular-nums">{formatearMonto(r.cash_sales)}</td>
                  <td
                    className="p-3 text-right font-semibold tabular-nums"
                    aria-label={`Efectivo en ${r.cash_register_name}: ${formatearMonto(r.expected_cash)}`}
                  >
                    {formatearMonto(r.expected_cash)}
                  </td>
                  <td className="p-3 text-right tabular-nums">{formatearMonto(r.pix_sales)}</td>
                  <td
                    className="p-3 text-right tabular-nums"
                    aria-label={`Transferencia en ${r.cash_register_name}: ${formatearMonto(sumarMontos([r.transfer_sales, r.mercadopago_sales]))}`}
                  >
                    {formatearMonto(sumarMontos([r.transfer_sales, r.mercadopago_sales]))}
                    {Number(r.mercadopago_sales ?? 0) > 0 && (
                      <div className="text-xs text-muted-foreground">MP {formatearMonto(r.mercadopago_sales!)}</div>
                    )}
                  </td>
                  <td
                    className="p-3 text-right text-destructive tabular-nums"
                    aria-label={`Impuestos de ${r.cash_register_name}: ${formatearMonto(impuestosDeCaja(r.cash_register_id))}`}
                  >
                    {Number(impuestosDeCaja(r.cash_register_id)) > 0
                      ? `−${formatearMonto(impuestosDeCaja(r.cash_register_id))}`
                      : "—"}
                  </td>
                  {/* Sin el consumo de mesa: ya entro con la venta de la mesa */}
                  <td className="p-3 text-right tabular-nums">
                    {formatearMonto(restar(String(r.sales_total), String(r.table_credit_sales ?? 0)))}
                  </td>
                  {enCurso && (
                    <td className="p-3">
                      <Button
                        variant="outline"
                        className="min-h-11 sm:min-h-8"
                        aria-label={`Agregar cambio a ${r.cash_register_name}`}
                        onClick={() => onAgregarCambio(r)}
                      >
                        Agregar cambio
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

// ---------------------------------------------------------------------
// Tipo de venta y su color (borde izquierdo de cada fila). La Caja RRPP
// manda sobre el metodo: una venta RRPP siempre se ve con su color.
// ---------------------------------------------------------------------
export type TipoVenta = "rrpp" | "mercadopago" | "cash" | "pix" | "transfer" | "mesa" | "mixto" | "otro"

export function tipoDeVenta(v: Pick<Venta, "is_rrpp" | "is_mixed" | "payment_methods">): TipoVenta {
  if (v.is_rrpp) return "rrpp"
  if (v.is_mixed) return "mixto"
  const m = v.payment_methods[0]
  if (m === "table_credit") return "mesa"
  return m === "mercadopago" || m === "cash" || m === "pix" || m === "transfer" ? m : "otro"
}

export const COLOR_TIPO: Record<TipoVenta, { borde: string; punto: string; etiqueta: string }> = {
  rrpp: { borde: "border-l-fuchsia-500", punto: "bg-fuchsia-500", etiqueta: "Caja RRPP" },
  mercadopago: { borde: "border-l-yellow-400", punto: "bg-yellow-400", etiqueta: "Mercado Pago" },
  cash: { borde: "border-l-emerald-500", punto: "bg-emerald-500", etiqueta: "Efectivo" },
  pix: { borde: "border-l-cyan-500", punto: "bg-cyan-500", etiqueta: "PIX" },
  transfer: { borde: "border-l-blue-500", punto: "bg-blue-500", etiqueta: "Transferencia" },
  mesa: { borde: "border-l-violet-400", punto: "bg-violet-400", etiqueta: "Consumo de mesa" },
  mixto: { borde: "border-l-orange-500", punto: "bg-orange-500", etiqueta: "Mixto" },
  otro: { borde: "border-l-muted-foreground/40", punto: "bg-muted-foreground/40", etiqueta: "Otro" },
}

function LeyendaTipos({ ventas }: { ventas: Venta[] }) {
  const presentes = new Set(ventas.map(tipoDeVenta))
  const tipos = (Object.keys(COLOR_TIPO) as TipoVenta[]).filter((t) => presentes.has(t))
  return (
    <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground" aria-label="Colores por tipo de venta">
      {tipos.map((t) => (
        <li key={t} className="flex items-center gap-1">
          <span aria-hidden className={cn("size-2.5 rounded-full", COLOR_TIPO[t].punto)} />
          {COLOR_TIPO[t].etiqueta}
        </li>
      ))}
    </ul>
  )
}

// ---------------------------------------------------------------------
// Lista de ventas: una fila tocable por venta (en telefono, dos lineas).
// ---------------------------------------------------------------------
function ListaVentas({
  ventas,
  cargando,
  etiquetaMetodo,
  onElegir,
}: {
  ventas: Venta[]
  cargando: boolean
  etiquetaMetodo: (code: string) => string
  onElegir: (v: Venta) => void
}) {
  // Lo pagado con el inicio de una mesa ya entro con la mesa: no se suma dos veces.
  const consumoMesaLista = useMemo(() => sumarMontos(ventas.map((v) => v.table_credit_amount ?? "0")), [ventas])
  const totalLista = useMemo(
    () => restar(sumarMontos(ventas.map((v) => v.total)), consumoMesaLista),
    [ventas, consumoMesaLista],
  )
  // Free de la Caja RRPP (archivo 33): se cobran $0 y se registran a costo.
  const costoFree = useMemo(() => sumarMontos(ventas.map((v) => v.rrpp_free_cost ?? "0")), [ventas])
  const hayFree = ventas.some((v) => tieneFree(v))
  // Vuelto: plata que salio de la caja (para controlarlo con la camara).
  const vueltoLista = useMemo(() => sumarMontos(ventas.map((v) => v.cash_change ?? "0")), [ventas])
  if (cargando) return <p className="text-sm text-muted-foreground">Cargando ventas...</p>
  if (ventas.length === 0) {
    return <p className="text-sm text-muted-foreground">No hay ventas con estos filtros.</p>
  }
  return (
    <section className="flex flex-col gap-2" aria-labelledby="titulo-ventas">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="titulo-ventas" className="text-lg font-semibold">
          {ventas.length} venta{ventas.length === 1 ? "" : "s"}
        </h2>
        <span className="text-sm text-muted-foreground">
          Total de la lista: <span className="font-medium tabular-nums">{formatearMonto(totalLista)}</span>
          {ventas.length >= LIMITE_VENTAS && ` (se muestran las ${LIMITE_VENTAS} más recientes)`}
          {Number(consumoMesaLista) > 0 && (
            <>
              {" · "}Consumo de mesa{" "}
              <span className="font-medium tabular-nums">{formatearMonto(consumoMesaLista)}</span> (ya cobrado con la mesa)
            </>
          )}
          {hayFree && (
            <>
              {" · "}Free a costo: <span className="font-medium tabular-nums">{formatearMonto(costoFree)}</span>
            </>
          )}
          {Number(vueltoLista) > 0 && (
            <>
              {" · "}Vuelto dado: <span className="font-medium tabular-nums">{formatearMonto(vueltoLista)}</span>
            </>
          )}
        </span>
      </div>
      <LeyendaTipos ventas={ventas} />
      <div className="hidden grid-cols-[5rem_6rem_1fr_7rem_1fr_7rem_6rem] gap-2 px-3 text-xs font-medium text-muted-foreground lg:grid">
        <span>Hora</span>
        <span>Ticket</span>
        <span>Cajero/a</span>
        <span>Caja</span>
        <span>Método</span>
        <span className="text-right">Monto</span>
        <span>Estado</span>
      </div>
      <ul
        className="flex flex-col divide-y divide-border overflow-hidden rounded-xl border border-border bg-card shadow-xs"
        aria-label="Ventas"
      >
        {ventas.map((v) => (
          <li key={v.id}>
            <button
              type="button"
              onClick={() => onElegir(v)}
              aria-label={`Venta ${v.ticket_number}`}
              data-tipo={tipoDeVenta(v)}
              className={cn(
                "grid min-h-11 w-full grid-cols-[1fr_auto] gap-x-2 gap-y-1 border-l-4 px-3 py-2 text-left text-sm hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none lg:grid-cols-[5rem_6rem_1fr_7rem_1fr_7rem_6rem] lg:items-center",
                COLOR_TIPO[tipoDeVenta(v)].borde,
              )}
            >
              <span className="text-muted-foreground tabular-nums lg:order-none">
                {formatearHora(v.created_at_device)}
              </span>
              <span className="text-right font-semibold tabular-nums lg:hidden">
                {formatearMonto(v.total)}
                <CostoFree venta={v} />
                <VueltoVenta venta={v} />
              </span>
              <span className="font-medium">{v.ticket_number}</span>
              <span className="hidden lg:inline">{v.cashier_name}</span>
              <span className="text-right lg:text-left">
                <span className="lg:hidden">{v.cashier_name} · </span>
                {v.cash_register_name}
              </span>
              <span className="flex flex-wrap items-center gap-1">
                <MetodosVenta venta={v} etiquetaMetodo={etiquetaMetodo} />
              </span>
              <span className="hidden text-right font-semibold tabular-nums lg:inline">
                {formatearMonto(v.total)}
                <CostoFree venta={v} />
                <VueltoVenta venta={v} />
              </span>
              <span className="flex flex-wrap items-center justify-end gap-1 lg:justify-start">
                <Badge variant={v.status === "delivered" ? "success" : "outline"}>{ESTADO_VENTA[v.status]}</Badge>
                {v.is_rrpp && <Badge variant="secondary">RRPP</Badge>}
                {v.outside_night && <Badge variant="destructive">Fuera de noche</Badge>}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

// La venta tiene productos free (la Caja RRPP los registra a costo).
export function tieneFree(v: Pick<Venta, "rrpp_free_cost">): boolean {
  return Number(v.rrpp_free_cost ?? 0) > 0
}

function CostoFree({ venta }: { venta: Venta }) {
  if (!tieneFree(venta)) return null
  return (
    <span className="block text-xs font-normal text-fuchsia-700 dark:text-fuchsia-300">
      Free · costo {formatearMonto(venta.rrpp_free_cost ?? "0")}
    </span>
  )
}

// Vuelto en efectivo: lo que salio de la caja en esta venta.
export function tieneVuelto(v: Pick<Venta, "cash_change">): boolean {
  return Number(v.cash_change ?? 0) > 0
}

function VueltoVenta({ venta }: { venta: Venta }) {
  if (!tieneVuelto(venta)) return null
  return (
    <span className="block text-xs font-normal text-amber-700 dark:text-amber-300">
      Vuelto {formatearMonto(venta.cash_change ?? "0")}
    </span>
  )
}

function MetodosVenta({ venta, etiquetaMetodo }: { venta: Venta; etiquetaMetodo: (c: string) => string }) {
  if (venta.is_mixed) {
    return (
      <>
        <Badge variant="secondary">Mixto</Badge>
        <span className="text-xs text-muted-foreground">{venta.payment_methods.map(etiquetaMetodo).join(" + ")}</span>
      </>
    )
  }
  if (venta.payment_methods.length === 0) {
    return tieneFree(venta) ? (
      <Badge variant="secondary">Free</Badge>
    ) : (
      <span className="text-xs text-muted-foreground">Sin pago</span>
    )
  }
  return <Badge variant="secondary">{etiquetaMetodo(venta.payment_methods[0])}</Badge>
}

// ---------------------------------------------------------------------
// Detalle: productos, cantidades, sustituciones y cuanto se pago con cada
// metodo (pago mixto).
// ---------------------------------------------------------------------
function DetalleVentaSheet({
  client,
  venta,
  etiquetaMetodo,
  onCerrar,
}: {
  client: SupabaseClient
  venta: Venta | null
  etiquetaMetodo: (code: string) => string
  onCerrar: () => void
}) {
  const [detalle, setDetalle] = useState<DetalleVenta | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    if (!venta) return
    let vigente = true
    setDetalle(null)
    setError(false)
    detalleDeVenta(client, venta.id)
      .then((d) => vigente && setDetalle(d))
      .catch(() => vigente && setError(true))
    return () => {
      vigente = false
    }
  }, [client, venta])

  return (
    <Sheet open={venta !== null} onOpenChange={(v) => !v && onCerrar()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        {venta && (
          <>
            <SheetHeader>
              <SheetTitle>Ticket {venta.ticket_number}</SheetTitle>
              <SheetDescription>
                {formatearFechaHora(venta.created_at_device)} · {venta.cash_register_name} · {venta.cashier_name}
              </SheetDescription>
            </SheetHeader>
            <div className="flex flex-col gap-5 px-4 pb-6">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={venta.status === "delivered" ? "success" : "outline"}>
                  {ESTADO_VENTA[venta.status]}
                </Badge>
                {venta.status === "delivered" && venta.delivered_at && (
                  <span className="text-sm text-muted-foreground">
                    {formatearHora(venta.delivered_at)}
                    {venta.delivered_by_name ? ` por ${venta.delivered_by_name}` : ""}
                  </span>
                )}
                {venta.is_rrpp && <Badge variant="secondary">RRPP</Badge>}
                {venta.outside_night && <Badge variant="destructive">Fuera de noche</Badge>}
              </div>

              {error && <p className="text-sm text-destructive">No se pudo cargar el detalle.</p>}
              {!detalle && !error && <p className="text-sm text-muted-foreground">Cargando detalle...</p>}

              {detalle && (
                <>
                  <section aria-label="Productos">
                    <h3 className="mb-2 text-sm font-semibold">Productos</h3>
                    <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-xl border border-border bg-card text-sm shadow-xs">
                      {detalle.items.map((it) => {
                        const sust = detalle.sustituciones.filter((s) => s.sale_item_id === it.id)
                        const beneficio = describirDescuentoRrpp(it)
                        return (
                          <li key={it.id} className="flex flex-col gap-1 p-3">
                            <div className="flex justify-between gap-2">
                              <span>
                                <span className="font-medium tabular-nums">{it.quantity} ×</span> {it.product_name}
                              </span>
                              <span className="tabular-nums">{formatearMonto(it.line_total)}</span>
                            </div>
                            <span className="text-xs text-muted-foreground">{formatearMonto(it.unit_price)} c/u</span>
                            {beneficio && (
                              <div
                                className="flex flex-col gap-0.5 rounded-md bg-muted/50 p-2 text-xs"
                                aria-label={`RRPP de ${it.product_name}`}
                              >
                                <span className="flex flex-wrap justify-between gap-2">
                                  <span className="font-medium">{beneficio}</span>
                                  <span className="tabular-nums">−{formatearMonto(it.discount_amount)}</span>
                                </span>
                                {it.rrpp_reason && (
                                  <span className="break-words text-muted-foreground">Motivo: {it.rrpp_reason}</span>
                                )}
                              </div>
                            )}
                            {sust.map((s, i) => (
                              <span key={i} className="text-xs text-muted-foreground">
                                Se entregó {s.quantity} × {s.substitute_product_name} en su lugar
                              </span>
                            ))}
                          </li>
                        )
                      })}
                    </ul>
                  </section>

                  <section aria-label="Pagos">
                    <h3 className="mb-2 text-sm font-semibold">Pago{venta.is_mixed ? " mixto" : ""}</h3>
                    <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-xl border border-border bg-card text-sm shadow-xs">
                      {detalle.pagos.map((p, i) => (
                        <li key={i} className="flex justify-between gap-2 p-3">
                          <span>{etiquetaMetodo(p.method)}</span>
                          <span
                            className="tabular-nums"
                            aria-label={`${etiquetaMetodo(p.method)}: ${formatearMonto(p.amount)}`}
                          >
                            {formatearMonto(p.amount)}
                          </span>
                        </li>
                      ))}
                      <li className="flex justify-between gap-2 p-3 font-semibold">
                        <span>Total</span>
                        <span className="tabular-nums">{formatearMonto(venta.total)}</span>
                      </li>
                      {tieneVuelto(venta) && (
                        <>
                          <li className="flex justify-between gap-2 p-3">
                            <span>Pagó con</span>
                            <span className="tabular-nums" aria-label={`Pagó con: ${formatearMonto(venta.cash_tendered ?? "0")}`}>
                              {formatearMonto(venta.cash_tendered ?? "0")}
                            </span>
                          </li>
                          <li className="flex justify-between gap-2 p-3 font-semibold text-amber-700 dark:text-amber-300">
                            <span>Vuelto (salió de la caja a las {formatearHora(venta.created_at_device)})</span>
                            <span className="tabular-nums" aria-label={`Vuelto: ${formatearMonto(venta.cash_change ?? "0")}`}>
                              {formatearMonto(venta.cash_change ?? "0")}
                            </span>
                          </li>
                        </>
                      )}
                    </ul>
                  </section>

                  {detalle.impuestos.length > 0 && (
                    <section aria-label="Impuestos">
                      <h3 className="mb-2 text-sm font-semibold">Impuestos</h3>
                      <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-xl border border-border bg-card text-sm shadow-xs">
                        {detalle.impuestos.map((t) => (
                          <li key={t.tax_name} className="flex justify-between gap-2 p-3 text-destructive">
                            <span>{t.tax_name}</span>
                            <span className="tabular-nums" aria-label={`${t.tax_name}: ${formatearMonto(t.amount)}`}>
                              −{formatearMonto(t.amount)}
                            </span>
                          </li>
                        ))}
                        <li className="flex justify-between gap-2 p-3 font-semibold">
                          <span>Neto (sin impuestos)</span>
                          <span
                            className="tabular-nums"
                            aria-label={`Neto: ${formatearMonto(restar(String(venta.total), sumarMontos(detalle.impuestos.map((t) => String(t.amount)))))}`}
                          >
                            {formatearMonto(
                              restar(String(venta.total), sumarMontos(detalle.impuestos.map((t) => String(t.amount)))),
                            )}
                          </span>
                        </li>
                      </ul>
                    </section>
                  )}
                </>
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}

// ---------------------------------------------------------------------
// Refuerzo de cambio durante la noche
// ---------------------------------------------------------------------
function AgregarCambioDialog({
  client,
  clubId,
  nocheId,
  caja,
  onCerrar,
  onGuardado,
}: {
  client: SupabaseClient
  clubId: string
  nocheId: string
  caja: ResumenCaja | null
  onCerrar: () => void
  onGuardado: () => Promise<void>
}) {
  const [monto, setMonto] = useState("")
  const [nota, setNota] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)

  function cerrar() {
    setMonto("")
    setNota("")
    setError(null)
    onCerrar()
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!caja) return
    const r = validarCambio(monto, true)
    if (!r.ok) {
      setError(r.errores)
      return
    }
    setGuardando(true)
    setError(null)
    try {
      await agregarCambio(client, clubId, nocheId, caja.cash_register_id, r.valor, nota.trim() || null)
      setMonto("")
      setNota("")
      await onGuardado()
    } catch (err) {
      const mensaje = err instanceof Error ? err.message : ""
      setError(mensaje.includes("no esta abierta") ? "La noche ya se paró." : "No se pudo guardar el cambio.")
    } finally {
      setGuardando(false)
    }
  }

  return (
    <Dialog open={caja !== null} onOpenChange={(v) => !v && cerrar()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Agregar cambio{caja ? ` a ${caja.cash_register_name}` : ""}</DialogTitle>
          <DialogDescription>
            Efectivo que se le entrega a la caja durante la noche. Suma al efectivo en caja.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
          <label htmlFor="cambio-monto" className="text-sm font-medium">
            Monto ($)
          </label>
          <Input id="cambio-monto" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} />
          <label htmlFor="cambio-nota" className="text-sm font-medium">
            Nota (opcional)
          </label>
          <Input id="cambio-nota" value={nota} onChange={(e) => setNota(e.target.value)} />
          {error && (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={cerrar}>
              Cancelar
            </Button>
            <Button type="submit" disabled={guardando}>
              Guardar cambio
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
