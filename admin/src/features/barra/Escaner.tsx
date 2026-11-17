import { useEffect, useRef, useState } from "react"
import { Camera } from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { iniciarLector, mensajeErrorCamara, type ErrorCamara, type Lector } from "./lector-qr"

type Props = {
  onLeer: (texto: string) => void
}

// Vista de la camara. Mientras esta en pantalla, la camara queda prendida;
// el mismo QR no se lee dos veces seguidas (lo filtra BarraApp).
export function Escaner({ onLeer }: Props) {
  const video = useRef<HTMLVideoElement>(null)
  const alLeer = useRef(onLeer)
  const [encendida, setEncendida] = useState(true)
  const [error, setError] = useState<ErrorCamara | null>(null)

  useEffect(() => {
    alLeer.current = onLeer
  }, [onLeer])

  useEffect(() => {
    if (!encendida || !video.current) return
    let lector: Lector | null = null
    let cancelado = false
    setError(null)
    void iniciarLector(
      video.current,
      (t) => alLeer.current(t),
      (e) => {
        if (!cancelado) {
          setError(e)
          setEncendida(false)
        }
      },
    ).then((l) => {
      if (cancelado) l.detener()
      else lector = l
    })
    return () => {
      cancelado = true
      lector?.detener()
    }
  }, [encendida])

  return (
    <div className="flex flex-col gap-3">
      <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-black sm:aspect-video">
        <video ref={video} className="size-full object-cover" playsInline muted aria-label="Cámara" />
        {encendida && !error && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="aspect-square w-2/3 max-w-72 rounded-2xl border-4 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
          </div>
        )}
        {!encendida && (
          <div className="absolute inset-0 flex items-center justify-center p-4">
            <Button type="button" className="h-12" onClick={() => setEncendida(true)}>
              <Camera aria-hidden="true" /> Prender la cámara
            </Button>
          </div>
        )}
      </div>
      {error && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{mensajeErrorCamara(error)}</AlertDescription>
        </Alert>
      )}
    </div>
  )
}
