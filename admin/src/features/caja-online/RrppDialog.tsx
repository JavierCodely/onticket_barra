// Modal de la Caja online RRPP (archivo 33): antes de cobrar se elige el
// beneficio para TODO el carrito, con un motivo obligatorio.
//   * Free: se entrega sin cobrar. No pasa por el modal de pago: se confirma
//     manteniendo apretado "Entregar free" (con carga).
//   * Descuento %: el mismo % en cada producto.
//   * Precio fijo: lo que se cobra por todo el carrito.
//   Con descuento, el total lo cotiza la base (no baja del costo) y se sigue
//   al modal de pago de siempre (Efectivo, Mercado Pago o Mixto).
//   * Sin descuento: va directo al modal de pago.

import { useEffect, useState } from "react"
import { ArrowLeft, Gift, Percent, Tag, Wallet } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { formatearMonto } from "@/lib/formato"
import {
  aCentavos,
  type BeneficioRrpp,
  type Cotizacion,
  deCentavos,
  type Item,
  SesionVencida,
  type TipoBeneficio,
} from "./api"
import { BotonMantener } from "./BotonMantener"

const MAX_MOTIVO = 200

// "15", "12,5" o "12.5" -> "12.5". null si no es un % valido (mas de 0 y hasta 100).
export function porcentajeValido(texto: string): string | null {
  const t = texto.trim().replace(",", ".")
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return null
  const n = Number(t)
  return n > 0 && n <= 100 ? String(n) : null
}

// Precio fijo: un monto mayor a 0 (para $0 se usa Free). Devuelve "1500.00".
export function precioValido(texto: string): string | null {
  const c = aCentavos(texto)
  return c === null || c <= 0 ? null : deCentavos(c)
}

export function RrppDialog({
  abierto,
  items,
  totalLista,
  cotizar,
  enviando,
  error,
  mantenerMs,
  esperaMs = 400,
  onCerrar,
  onSinDescuento,
  onContinuar,
  onFree,
}: {
  abierto: boolean
  items: Item[]
  // Total sin beneficio (con promociones), para mostrar arriba
  totalLista: string
  cotizar: (items: Item[], rrpp: BeneficioRrpp) => Promise<Cotizacion>
  enviando: boolean
  error: string | null
  mantenerMs?: number
  esperaMs?: number
  onCerrar: () => void
  onSinDescuento: () => void
  onContinuar: (beneficio: BeneficioRrpp, cotizacion: Cotizacion) => void
  onFree: (beneficio: BeneficioRrpp) => void
}) {
  const [tipo, setTipo] = useState<TipoBeneficio | null>(null)
  const [valor, setValor] = useState("")
  const [motivo, setMotivo] = useState("")
  const [cotizacion, setCotizacion] = useState<Cotizacion | null>(null)
  const [cotizando, setCotizando] = useState(false)
  const [errorCot, setErrorCot] = useState<string | null>(null)

  const valorOk = tipo === "percentage" ? porcentajeValido(valor) : tipo === "total" ? precioValido(valor) : null
  const motivoOk = motivo.trim().length > 0 && motivo.trim().length <= MAX_MOTIVO
  const clave = JSON.stringify(items)

  // Con descuento, la base calcula el total (y rechaza lo que baja del costo).
  useEffect(() => {
    setCotizacion(null)
    setErrorCot(null)
    if (!abierto || (tipo !== "percentage" && tipo !== "total") || !valorOk) {
      setCotizando(false)
      return
    }
    let activo = true
    setCotizando(true)
    const t = setTimeout(() => {
      cotizar(JSON.parse(clave) as Item[], { tipo, valor: valorOk, motivo: "" })
        .then((q) => activo && setCotizacion(q))
        .catch((e) => {
          if (!activo) return
          setErrorCot(
            e instanceof SesionVencida
              ? e.message
              : e instanceof Error
                ? e.message
                : "No se pudo calcular el descuento.",
          )
        })
        .finally(() => activo && setCotizando(false))
    }, esperaMs)
    return () => {
      activo = false
      clearTimeout(t)
    }
  }, [abierto, tipo, valorOk, clave, cotizar, esperaMs])

  function limpiar() {
    setTipo(null)
    setValor("")
    setMotivo("")
    setCotizacion(null)
    setErrorCot(null)
  }

  function cerrar() {
    if (enviando) return
    limpiar()
    onCerrar()
  }

  const titulo =
    tipo === "free" ? "Free" : tipo === "percentage" ? "Descuento %" : tipo === "total" ? "Precio fijo" : "Caja RRPP"

  const campoMotivo = (
    <div className="flex flex-col gap-1">
      <Label htmlFor="rrpp-motivo">Motivo</Label>
      <Input
        id="rrpp-motivo"
        placeholder="Ej: cumpleaños, invitado del DJ"
        value={motivo}
        maxLength={MAX_MOTIVO}
        onChange={(e) => setMotivo(e.target.value)}
        className="min-h-12"
      />
    </div>
  )

  let contenido: React.ReactNode
  if (tipo === null) {
    contenido = (
      <div className="grid gap-2" role="group" aria-label="Beneficio RRPP">
        <Opcion Icono={Gift} titulo="Free" detalle="Se entrega sin cobrar" onClick={() => setTipo("free")} />
        <Opcion
          Icono={Percent}
          titulo="Descuento %"
          detalle="El mismo % en todo el carrito"
          onClick={() => setTipo("percentage")}
        />
        <Opcion
          Icono={Tag}
          titulo="Precio fijo"
          detalle="Lo que se cobra por todo el carrito"
          onClick={() => setTipo("total")}
        />
        <Button
          variant="ghost"
          onClick={() => {
            limpiar()
            onSinDescuento()
          }}
          className="min-h-11"
        >
          <Wallet /> Cobrar sin descuento
        </Button>
      </div>
    )
  } else if (tipo === "free") {
    contenido = (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">
          Se entrega todo sin cobrar. En Ventas se registra a costo.
        </p>
        {campoMotivo}
        <BotonMantener
          ms={mantenerMs}
          disabled={!motivoOk}
          cargando={enviando}
          textoCargando="Entregando…"
          onConfirmar={() => onFree({ tipo: "free", valor: null, motivo: motivo.trim() })}
        >
          <Gift className="size-5" aria-hidden /> Entregar free
        </BotonMantener>
      </div>
    )
  } else {
    const esPct = tipo === "percentage"
    contenido = (
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor="rrpp-valor">{esPct ? "Porcentaje de descuento" : "Precio a cobrar por todo"}</Label>
          <Input
            id="rrpp-valor"
            inputMode="decimal"
            placeholder={esPct ? "Ej: 20" : "Ej: 10000"}
            value={valor}
            onChange={(e) => setValor(e.target.value)}
            className="min-h-12 text-lg tabular-nums"
            autoFocus
          />
          {valor.trim() !== "" && !valorOk && (
            <p className="text-sm text-destructive" role="status">
              {esPct ? "Escribí un porcentaje de más de 0 y hasta 100." : "Escribí un monto mayor a $0 (para $0 usá Free)."}
            </p>
          )}
        </div>
        {cotizando && <p className="text-sm text-muted-foreground">Calculando…</p>}
        {errorCot && (
          <p className="text-sm text-destructive" role="alert">
            {errorCot}
          </p>
        )}
        {cotizacion && !cotizando && (
          <div className="rounded-lg bg-muted p-3 text-center" role="status" aria-label="Total con descuento">
            <p className="text-sm text-muted-foreground">Total con descuento</p>
            <p className="text-3xl font-bold tabular-nums">{formatearMonto(cotizacion.total)}</p>
            {cotizacion.lista && (
              <p className="text-xs text-muted-foreground tabular-nums">
                antes {formatearMonto(cotizacion.lista)} · descuento{" "}
                {formatearMonto(deCentavos((aCentavos(cotizacion.lista) ?? 0) - (aCentavos(cotizacion.total) ?? 0)))}
              </p>
            )}
          </div>
        )}
        {campoMotivo}
        <Button
          onClick={() =>
            cotizacion && valorOk && onContinuar({ tipo, valor: valorOk, motivo: motivo.trim() }, cotizacion)
          }
          disabled={!cotizacion || cotizando || !motivoOk || enviando}
          className="min-h-12 text-base"
        >
          Continuar al cobro
        </Button>
      </div>
    )
  }

  return (
    <Dialog open={abierto} onOpenChange={(v) => !v && cerrar()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {tipo !== null && (
              <Button
                variant="ghost"
                size="icon"
                aria-label="Cambiar beneficio"
                disabled={enviando}
                onClick={() => {
                  setTipo(null)
                  setValor("")
                }}
                className="size-9"
              >
                <ArrowLeft />
              </Button>
            )}
            {titulo}
          </DialogTitle>
          <DialogDescription>Total del carrito</DialogDescription>
        </DialogHeader>
        <p className="text-center text-2xl font-bold tabular-nums" data-testid="total-rrpp">
          {formatearMonto(totalLista)}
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

function Opcion({
  Icono,
  titulo,
  detalle,
  onClick,
}: {
  Icono: typeof Gift
  titulo: string
  detalle: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-16 items-center gap-3 rounded-xl border-2 p-3 text-left hover:bg-muted"
    >
      <Icono className="size-7 shrink-0 text-primary" aria-hidden />
      <span className="flex min-w-0 flex-col">
        <span className="text-base font-bold">{titulo}</span>
        <span className="text-xs text-muted-foreground">{detalle}</span>
      </span>
    </button>
  )
}
