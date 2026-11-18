import { useEffect, useState, type FormEvent } from "react"
import { MercadoPagoConfig } from "./MercadoPagoConfig"
import type { SupabaseClient } from "@supabase/supabase-js"
import { Check } from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { guardarPaleta, guardarTopeRrpp, obtenerConfiguracion } from "@/lib/datos"
import { formatearMonto, valorEditable } from "@/lib/formato"
import { validarTopeRrpp } from "@/lib/validaciones"
import { PALETAS, type CodigoPaleta } from "@/lib/paletas"
import { cn } from "@/lib/utils"

type Props = {
  client: SupabaseClient
  clubId: string
  paleta: CodigoPaleta
  // Avisa al panel para que cambie los colores en el momento.
  onCambio: (paleta: CodigoPaleta) => void
  // Administrador de plataforma: solo el conecta la cuenta de Mercado Pago (archivo 32).
  esAdministrador?: boolean
}

// Configuracion del club (club_settings): la paleta de colores del panel
// (al entrar a otro club, el panel toma la de ese club) y el tope por
// noche de cada Caja RRPP.
export function ConfiguracionPage({ client, clubId, paleta, onCambio, esAdministrador = false }: Props) {
  const [guardando, setGuardando] = useState<CodigoPaleta | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [guardada, setGuardada] = useState(false)

  async function elegir(codigo: CodigoPaleta) {
    if (codigo === paleta || guardando) return
    const anterior = paleta
    setError(null)
    setGuardada(false)
    setGuardando(codigo)
    onCambio(codigo) // se ve al instante; si falla, vuelve
    try {
      await guardarPaleta(client, clubId, codigo)
      setGuardada(true)
    } catch {
      onCambio(anterior)
      setError("No se pudo guardar la paleta. Intentá de nuevo.")
    } finally {
      setGuardando(null)
    }
  }

  return (
    <div className="flex w-full max-w-5xl flex-col gap-4">
      <div className="flex min-w-0 flex-col gap-0.5">
        <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Configuración</h1>
        <p className="text-sm text-muted-foreground">Preferencias de este club.</p>
      </div>

      <section
        aria-labelledby="config-paleta"
        className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-xs"
      >
        <div className="flex flex-col gap-0.5">
          <h2 id="config-paleta" className="text-base font-semibold">
            Paleta de colores
          </h2>
          <p className="text-sm text-muted-foreground">
            Los colores del panel mientras estás en este club. Cada club guarda la suya.
          </p>
        </div>

        <div role="radiogroup" aria-labelledby="config-paleta" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {PALETAS.map((p) => {
            const elegida = p.codigo === paleta
            return (
              <button
                key={p.codigo}
                type="button"
                role="radio"
                aria-checked={elegida}
                disabled={guardando !== null}
                onClick={() => void elegir(p.codigo)}
                className={cn(
                  "flex min-h-14 items-center gap-3 rounded-lg border p-3 text-left text-sm transition-colors hover:bg-muted/60 disabled:cursor-wait",
                  elegida ? "border-primary ring-2 ring-primary/30" : "border-border",
                )}
              >
                <span aria-hidden className="flex shrink-0 -space-x-1.5">
                  <span className="size-6 rounded-full border border-background" style={{ background: p.claro }} />
                  <span className="size-6 rounded-full border border-background" style={{ background: p.oscuro }} />
                </span>
                <span className="flex-1 font-medium">{p.nombre}</span>
                {elegida && <Check aria-hidden className="size-4 text-primary" />}
              </button>
            )
          })}
        </div>

        {error && (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {guardada && (
          <p role="status" className="text-sm text-success">
            Paleta guardada para este club.
          </p>
        )}
      </section>

      <TopeRrpp key={clubId} client={client} clubId={clubId} />
      <MercadoPagoConfig key={`mp-${clubId}`} client={client} clubId={clubId} puedeConectar={esAdministrador} />
    </div>
  )
}

// ---------------------------------------------------------------------
// Tope por noche de cada Caja RRPP (club_settings.rrpp_night_limit, regla
// 40). Vacio = sin tope. El posnet lo controla; el servidor no rechaza
// ventas: marca el exceso en Ventas. Cambiarlo queda en el Historial.
// ---------------------------------------------------------------------
function TopeRrpp({ client, clubId }: { client: SupabaseClient; clubId: string }) {
  const [texto, setTexto] = useState("")
  const [cargando, setCargando] = useState(true)
  const [errorCarga, setErrorCarga] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)
  const [guardado, setGuardado] = useState<string | null>(null)

  useEffect(() => {
    // Un TopeRrpp por club (key={clubId}): arranca cargando y sin error.
    let vigente = true
    obtenerConfiguracion(client, clubId)
      .then((c) => {
        if (vigente) setTexto(c.rrpp_night_limit === null ? "" : valorEditable(c.rrpp_night_limit))
      })
      .catch(() => vigente && setErrorCarga(true))
      .finally(() => vigente && setCargando(false))
    return () => {
      vigente = false
    }
  }, [client, clubId])

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setGuardado(null)
    const r = validarTopeRrpp(texto)
    if (!r.ok) {
      setError(r.errores)
      return
    }
    setError(null)
    setGuardando(true)
    try {
      await guardarTopeRrpp(client, clubId, r.valor)
      setTexto(r.valor ?? "")
      setGuardado(r.valor === null ? "Guardado: sin tope." : `Tope guardado: ${formatearMonto(r.valor)} por noche.`)
    } catch {
      setError("No se pudo guardar el tope. Intentá de nuevo.")
    } finally {
      setGuardando(false)
    }
  }

  return (
    <section
      aria-labelledby="config-rrpp"
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-xs"
    >
      <div className="flex flex-col gap-0.5">
        <h2 id="config-rrpp" className="text-base font-semibold">
          Caja RRPP
        </h2>
        <p className="text-sm text-muted-foreground">
          Cuánto puede dar cada Caja RRPP por noche entre descuentos y el costo de los free. Dejalo vacío para no poner
          tope. Si alguien lo supera, la venta no se rechaza: queda marcada en Ventas.
        </p>
      </div>

      {errorCarga && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>No se pudo leer el tope actual. Recargá la página para intentar de nuevo.</AlertDescription>
        </Alert>
      )}

      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex min-w-0 flex-1 flex-col gap-1 sm:max-w-xs">
          <label htmlFor="config-tope-rrpp" className="text-sm font-medium">
            Tope por noche de cada Caja RRPP ($)
          </label>
          <Input
            id="config-tope-rrpp"
            inputMode="decimal"
            placeholder="Sin tope"
            className="h-11 sm:h-9"
            value={texto}
            disabled={cargando || errorCarga}
            aria-invalid={error !== null}
            aria-describedby={error ? "config-tope-rrpp-error" : undefined}
            onChange={(e) => {
              setTexto(e.target.value)
              setGuardado(null)
            }}
          />
        </div>
        <Button type="submit" className="min-h-11 sm:min-h-9" disabled={cargando || errorCarga || guardando}>
          {guardando ? "Guardando..." : "Guardar tope"}
        </Button>
      </form>

      {error && (
        <p id="config-tope-rrpp-error" role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {guardado && (
        <p role="status" className="text-sm text-success">
          {guardado}
        </p>
      )}
    </section>
  )
}
