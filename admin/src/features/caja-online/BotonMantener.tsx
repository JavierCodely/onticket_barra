// Boton que se confirma manteniendolo apretado (como en Mercado Pago): se
// llena en `ms` milisegundos y recien ahi cobra. Soltar antes lo cancela,
// asi un toque sin querer no cobra. Funciona con el dedo, el mouse y el
// teclado (Espacio o Enter mantenidos).

import { useEffect, useRef, useState } from "react"
import { Loader2 } from "lucide-react"

export function BotonMantener({
  onConfirmar,
  ms = 3000,
  disabled = false,
  cargando = false,
  textoCargando = "Cobrando…",
  children,
}: {
  onConfirmar: () => void
  ms?: number
  disabled?: boolean
  cargando?: boolean
  textoCargando?: string
  children: React.ReactNode
}) {
  const [progreso, setProgreso] = useState(0)
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)
  const inicio = useRef(0)

  function parar() {
    if (timer.current) clearInterval(timer.current)
    timer.current = null
    setProgreso(0)
  }

  function empezar() {
    if (disabled || cargando || timer.current) return
    inicio.current = Date.now()
    setProgreso(0.001)
    timer.current = setInterval(() => {
      const p = Math.min(1, (Date.now() - inicio.current) / ms)
      setProgreso(p)
      if (p >= 1) {
        if (timer.current) clearInterval(timer.current)
        timer.current = null
        setProgreso(0)
        onConfirmar()
      }
    }, 30)
  }

  useEffect(() => parar, [])
  // Si se deshabilita mientras se mantiene (por ejemplo, cambia el monto), se corta.
  useEffect(() => {
    if (disabled) parar()
  }, [disabled])

  const manteniendo = progreso > 0
  return (
    <button
      type="button"
      disabled={disabled || cargando}
      aria-describedby="ayuda-mantener"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture?.(e.pointerId)
        empezar()
      }}
      onPointerUp={parar}
      onPointerCancel={parar}
      onKeyDown={(e) => {
        if ((e.key === " " || e.key === "Enter") && !e.repeat) {
          e.preventDefault()
          empezar()
        }
      }}
      onKeyUp={(e) => {
        if (e.key === " " || e.key === "Enter") parar()
      }}
      onContextMenu={(e) => e.preventDefault()}
      className="relative flex min-h-14 w-full touch-none items-center justify-center overflow-hidden rounded-xl bg-primary px-4 text-base font-semibold text-primary-foreground select-none disabled:opacity-50"
    >
      <span
        aria-hidden
        className="absolute inset-y-0 left-0 bg-primary-foreground/25"
        style={{ width: `${progreso * 100}%` }}
      />
      <span className="relative flex items-center gap-2">
        {cargando ? (
          <>
            <Loader2 className="size-5 animate-spin" aria-hidden /> {textoCargando}
          </>
        ) : manteniendo ? (
          "Mantené apretado…"
        ) : (
          children
        )}
      </span>
      <span id="ayuda-mantener" className="sr-only">
        Mantené apretado unos segundos para confirmar.
      </span>
    </button>
  )
}
