// Modal de cobro de la Caja online: Efectivo, Mercado Pago o Mixto.
//   * Efectivo: total arriba, "Paga con" y, si da de mas, el vuelto.
//   * Mercado Pago: todo por QR.
//   * Mixto: una parte en efectivo y el resto por QR; "Paga con" opcional
//     para la parte en efectivo (vuelto).
// Se confirma manteniendo apretado Cobrar (BotonMantener).

import { useState } from "react"
import { ArrowLeft, Banknote, QrCode, Shuffle } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { formatearMonto } from "@/lib/formato"
import { aCentavos, deCentavos, repartir, vuelto } from "./api"
import { BotonMantener } from "./BotonMantener"

export type Metodo = "efectivo" | "mercadopago" | "mixto"

export function CobrarDialog({
  abierto,
  total,
  mpListo,
  enviando,
  error,
  mantenerMs,
  onCerrar,
  onCobrar,
}: {
  abierto: boolean
  total: string
  mpListo: boolean
  enviando: boolean
  error: string | null
  mantenerMs?: number
  onCerrar: () => void
  // efectivo en centavos (0 = todo por Mercado Pago); vuelto a mostrar despues
  onCobrar: (efectivo: number, vueltoCentavos: number) => void
}) {
  const [metodo, setMetodo] = useState<Metodo | null>(null)
  const [pagaCon, setPagaCon] = useState("")
  const [parteEfectivo, setParteEfectivo] = useState("")
  const [pagaConMixto, setPagaConMixto] = useState("")

  function cerrar() {
    if (enviando) return
    setMetodo(null)
    setPagaCon("")
    setParteEfectivo("")
    setPagaConMixto("")
    onCerrar()
  }

  const totalC = aCentavos(total) ?? 0
  const titulo =
    metodo === "efectivo"
      ? "Efectivo"
      : metodo === "mercadopago"
        ? "Mercado Pago"
        : metodo === "mixto"
          ? "Mixto"
          : "Cobrar"

  let contenido: React.ReactNode
  if (metodo === null) {
    contenido = (
      <div className="grid gap-2" role="group" aria-label="Método de pago">
        <OpcionMetodo Icono={Banknote} titulo="Efectivo" onClick={() => setMetodo("efectivo")} />
        <OpcionMetodo
          Icono={QrCode}
          titulo="Mercado Pago"
          detalle={mpListo ? "QR por el total" : "No está configurado en esta caja"}
          disabled={!mpListo}
          onClick={() => setMetodo("mercadopago")}
        />
        <OpcionMetodo
          Icono={Shuffle}
          titulo="Mixto"
          detalle={mpListo ? "Una parte en efectivo y el resto por QR" : "No está configurado en esta caja"}
          disabled={!mpListo}
          onClick={() => setMetodo("mixto")}
        />
      </div>
    )
  } else if (metodo === "efectivo") {
    const v = vuelto(total, pagaCon)
    contenido = (
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor="paga-con">Paga con</Label>
          <Input
            id="paga-con"
            inputMode="decimal"
            placeholder={deCentavos(totalC).replace(/\.00$/, "")}
            value={pagaCon}
            onChange={(e) => setPagaCon(e.target.value)}
            className="min-h-12 text-lg tabular-nums"
            autoFocus
          />
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPagaCon(deCentavos(totalC))}
            className="min-h-10 self-start"
          >
            Monto justo
          </Button>
        </div>
        {v.estado === "falta" && (
          <p className="text-sm font-medium text-destructive" role="status">
            Falta {formatearMonto(deCentavos(v.centavos))}
          </p>
        )}
        {v.estado === "invalido" && (
          <p className="text-sm text-destructive" role="status">
            Escribí el monto (por ejemplo 20000 o 20.000).
          </p>
        )}
        {v.estado === "vuelto" && (
          <div className="rounded-lg bg-muted p-3 text-center" role="status" aria-label="Vuelto">
            <p className="text-sm text-muted-foreground">Vuelto</p>
            <p className="text-3xl font-bold tabular-nums">{formatearMonto(deCentavos(v.centavos))}</p>
          </div>
        )}
        <BotonMantener
          ms={mantenerMs}
          disabled={v.estado !== "justo" && v.estado !== "vuelto"}
          cargando={enviando}
          onConfirmar={() => onCobrar(totalC, v.estado === "vuelto" ? v.centavos : 0)}
        >
          <Banknote className="size-5" aria-hidden /> Cobrar {formatearMonto(total)}
        </BotonMantener>
      </div>
    )
  } else if (metodo === "mercadopago") {
    const r = repartir(total, "0")
    contenido = (
      <div className="flex flex-col gap-3">
        {!r.ok && <p className="text-sm text-destructive">{r.error}</p>}
        <BotonMantener ms={mantenerMs} disabled={!r.ok} cargando={enviando} onConfirmar={() => onCobrar(0, 0)}>
          <QrCode className="size-5" aria-hidden /> Cobrar con QR
        </BotonMantener>
      </div>
    )
  } else {
    const r = repartir(total, parteEfectivo)
    // Paga con (opcional) contra la parte en efectivo: vacio = monto justo.
    const vm = r.ok && r.efectivo > 0 ? vuelto(deCentavos(r.efectivo), pagaConMixto) : null
    const pagaConOk = vm === null || vm.estado === "vacio" || vm.estado === "justo" || vm.estado === "vuelto"
    const valido = r.ok && r.efectivo > 0 && r.mercadopago > 0 && pagaConOk
    contenido = (
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor="parte-efectivo">Parte en efectivo</Label>
          <Input
            id="parte-efectivo"
            inputMode="decimal"
            placeholder="0"
            value={parteEfectivo}
            onChange={(e) => setParteEfectivo(e.target.value)}
            className="min-h-12 text-lg tabular-nums"
            autoFocus
          />
        </div>
        {r.ok ? (
          r.efectivo > 0 &&
          (r.mercadopago > 0 ? (
            <div className="grid grid-cols-2 gap-2 text-center" role="status">
              <div className="rounded-lg bg-muted p-2">
                <p className="text-xs text-muted-foreground">Efectivo</p>
                <p className="font-semibold tabular-nums">{formatearMonto(deCentavos(r.efectivo))}</p>
              </div>
              <div className="rounded-lg bg-muted p-2">
                <p className="text-xs text-muted-foreground">Por Mercado Pago</p>
                <p className="font-semibold tabular-nums">{formatearMonto(deCentavos(r.mercadopago))}</p>
              </div>
            </div>
          ) : (
            <p className="text-sm text-destructive">Es todo el total: elegí Efectivo.</p>
          ))
        ) : (
          <p className="text-sm text-destructive">{r.error}</p>
        )}
        {r.ok && r.efectivo > 0 && r.mercadopago > 0 && (
          <div className="flex flex-col gap-1">
            <Label htmlFor="paga-con-mixto">Paga con (opcional)</Label>
            <Input
              id="paga-con-mixto"
              inputMode="decimal"
              placeholder={deCentavos(r.efectivo).replace(/\.00$/, "")}
              value={pagaConMixto}
              onChange={(e) => setPagaConMixto(e.target.value)}
              className="min-h-12 text-lg tabular-nums"
            />
          </div>
        )}
        {vm?.estado === "falta" && (
          <p className="text-sm font-medium text-destructive" role="status">
            Falta {formatearMonto(deCentavos(vm.centavos))} de la parte en efectivo
          </p>
        )}
        {vm?.estado === "invalido" && (
          <p className="text-sm text-destructive" role="status">
            Escribí el monto (por ejemplo 20000 o 20.000).
          </p>
        )}
        {vm?.estado === "vuelto" && (
          <div className="rounded-lg bg-muted p-3 text-center" role="status" aria-label="Vuelto">
            <p className="text-sm text-muted-foreground">Vuelto</p>
            <p className="text-3xl font-bold tabular-nums">{formatearMonto(deCentavos(vm.centavos))}</p>
          </div>
        )}
        <BotonMantener
          ms={mantenerMs}
          disabled={!valido}
          cargando={enviando}
          onConfirmar={() => r.ok && onCobrar(r.efectivo, vm?.estado === "vuelto" ? vm.centavos : 0)}
        >
          <QrCode className="size-5" aria-hidden /> Cobrar con QR
        </BotonMantener>
      </div>
    )
  }

  return (
    <Dialog open={abierto} onOpenChange={(v) => !v && cerrar()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {metodo !== null && (
              <Button
                variant="ghost"
                size="icon"
                aria-label="Cambiar método"
                disabled={enviando}
                onClick={() => setMetodo(null)}
                className="size-9"
              >
                <ArrowLeft />
              </Button>
            )}
            {titulo}
          </DialogTitle>
          <DialogDescription>Total a cobrar</DialogDescription>
        </DialogHeader>
        <p className="text-center text-4xl font-bold tabular-nums" data-testid="total-modal">
          {formatearMonto(total)}
        </p>
        {contenido}
        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  )
}

function OpcionMetodo({
  Icono,
  titulo,
  detalle,
  disabled,
  onClick,
}: {
  Icono: typeof Banknote
  titulo: string
  detalle?: string
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex min-h-16 items-center gap-3 rounded-xl border-2 p-3 text-left hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
    >
      <Icono className="size-7 shrink-0 text-primary" aria-hidden />
      <span className="flex min-w-0 flex-col">
        <span className="text-base font-bold">{titulo}</span>
        {detalle && <span className="text-xs text-muted-foreground">{detalle}</span>}
      </span>
    </button>
  )
}
