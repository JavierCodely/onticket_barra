import { CheckCircle2, CircleAlert, History, WifiOff } from "lucide-react"
import { Button } from "@/components/ui/button"
import { formatearHora, formatearMonto } from "@/lib/formato"
import { cn } from "@/lib/utils"
import type { ResultadoEscaneo as Resultado, ResumenTicket } from "./escaneo"

type Props = {
  resultado: Resultado
  onSustituir?: () => void
  onCerrar: () => void
}

const ESTILO = {
  retirado: "border-emerald-600 bg-emerald-600 text-white",
  sin_conexion: "border-amber-500 bg-amber-400 text-amber-950",
  ya_retirado: "border-sky-700 bg-sky-700 text-white",
  invalido: "border-red-700 bg-red-600 text-white",
} as const

function Titulo({ r }: { r: Resultado }) {
  switch (r.tipo) {
    case "retirado":
      return (
        <>
          <CheckCircle2 aria-hidden="true" className="size-9" /> Retirado
        </>
      )
    case "sin_conexion":
      return (
        <>
          <WifiOff aria-hidden="true" className="size-9" /> Retirado · Sin conexión
        </>
      )
    case "ya_retirado":
      return (
        <>
          <History aria-hidden="true" className="size-9" /> Ya retirado
        </>
      )
    default:
      return (
        <>
          <CircleAlert aria-hidden="true" className="size-9" /> Ticket inválido
        </>
      )
  }
}

function Detalle({ t }: { t: ResumenTicket }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm opacity-90">
        Ticket <span className="font-semibold">{t.numero}</span>
        {t.caja ? ` · ${t.caja}` : ""} · {formatearHora(t.creadoEn)} · {formatearMonto(t.total)}
      </p>
      <ul className="flex flex-col gap-1 rounded-lg bg-black/15 p-3" aria-label="Productos del ticket">
        {t.items.map((i) => (
          <li key={i.productId} className="flex items-baseline justify-between gap-3 text-lg font-semibold">
            <span className="min-w-0 break-words">{i.nombre}</span>
            <span className="shrink-0 tabular-nums">x {i.cantidad}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function ResultadoEscaneo({ resultado: r, onSustituir, onCerrar }: Props) {
  return (
    <section
      role="status"
      aria-live="assertive"
      aria-label="Resultado del escaneo"
      data-resultado={r.tipo}
      className={cn("flex flex-col gap-4 rounded-xl border-2 p-4 shadow-lg", ESTILO[r.tipo])}
    >
      <h2 className="flex items-center gap-2 text-2xl font-bold sm:text-3xl">
        <Titulo r={r} />
      </h2>

      {r.tipo === "invalido" && <p className="text-base">{r.mensaje} No entregues nada.</p>}
      {r.tipo === "sin_conexion" && (
        <p className="text-sm">
          La caja vendió sin internet y la venta todavía no llegó. El retiro quedó guardado con los datos del ticket y
          se confirma solo cuando la caja sincronice. Podés entregar.
        </p>
      )}
      {r.tipo === "ya_retirado" && (
        <p className="text-base font-medium">
          Retirado a las {formatearHora(r.previo.occurred_at)}
          {r.previo.barra ? ` en ${r.previo.barra}` : ""}
          {r.previo.persona ? ` por ${r.previo.persona}` : ""}. No entregues de nuevo.
        </p>
      )}
      {r.tipo !== "invalido" && <Detalle t={r.ticket} />}

      <div className="flex flex-col gap-2 sm:flex-row">
        {onSustituir && (
          <Button type="button" variant="secondary" className="h-12 flex-1" onClick={onSustituir}>
            Sustituir un producto
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          className="h-12 flex-1 bg-white/90 text-black hover:bg-white"
          onClick={onCerrar}
        >
          Escanear otro
        </Button>
      </div>
    </section>
  )
}
