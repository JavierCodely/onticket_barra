import { useEffect, useState, type FormEvent } from "react"
import type { SupabaseClient } from "@supabase/supabase-js"
import { Copy } from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { pareceClavePublica } from "@/lib/coordenadas"
import { conectarMp, desconectarMp, obtenerCuentaMp, urlWebhookMp, type CuentaMp } from "@/lib/datos"
import { formatearFechaHora } from "@/lib/formato"
import { supabaseUrl as urlPorDefecto } from "@/lib/supabase"
import { MercadoPagoLocal } from "./MercadoPagoLocal"

// Cuenta de Mercado Pago del club para la Caja online (archivo 29;
// docs/MERCADO_PAGO.md). El Access Token y la clave secreta del webhook se
// escriben aca, van a Supabase Vault por la Edge Function mp-cuenta y nunca
// se vuelven a mostrar: los campos se vacian al guardar.
// Conectar, reemplazar y desconectar la cuenta lo hace solo el administrador
// de plataforma (archivo 32): el encargado ve el estado y la URL del webhook.
// Ocultar el formulario no es seguridad (regla 3): lo frenan mp-cuenta y la base.
type Props = { client: SupabaseClient; clubId: string; supabaseUrl?: string; puedeConectar?: boolean }

export function MercadoPagoConfig({ client, clubId, supabaseUrl = urlPorDefecto, puedeConectar = false }: Props) {
  const [cuenta, setCuenta] = useState<CuentaMp | null>(null)
  const [cargando, setCargando] = useState(true)
  const [token, setToken] = useState("")
  const [secreto, setSecreto] = useState("")
  const [prueba, setPrueba] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [confirmarBaja, setConfirmarBaja] = useState(false)
  const webhook = urlWebhookMp(supabaseUrl, clubId)

  useEffect(() => {
    let vigente = true
    obtenerCuentaMp(client, clubId)
      .then((c) => vigente && setCuenta(c))
      .catch(() => vigente && setError("No se pudo leer la cuenta de Mercado Pago."))
      .finally(() => vigente && setCargando(false))
    return () => {
      vigente = false
    }
  }, [client, clubId])

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError(null)
    setAviso(null)
    if (!token.trim() || !secreto.trim()) {
      setError("Pegá el Access Token y la clave secreta del webhook.")
      return
    }
    if (pareceClavePublica(token)) {
      setError(
        "Eso es la Public Key, no el Access Token. En Credenciales de Mercado Pago copiá el que dice «Access Token» (es más largo).",
      )
      return
    }
    setEnviando(true)
    try {
      await conectarMp(client, clubId, token.trim(), secreto.trim(), prueba)
      setToken("")
      setSecreto("")
      setCuenta(await obtenerCuentaMp(client, clubId))
      setAviso("Cuenta conectada. Las credenciales quedaron guardadas de forma segura y no se vuelven a mostrar.")
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo conectar la cuenta.")
    } finally {
      setEnviando(false)
    }
  }

  async function desconectar() {
    setEnviando(true)
    setError(null)
    setAviso(null)
    try {
      await desconectarMp(client, clubId)
      setCuenta(null)
      setConfirmarBaja(false)
      setAviso("Cuenta desconectada. La Caja online solo puede cobrar en efectivo.")
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo desconectar la cuenta.")
    } finally {
      setEnviando(false)
    }
  }

  return (
    <section
      aria-labelledby="config-mp"
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-xs"
    >
      <div className="flex flex-col gap-0.5">
        <h2 id="config-mp" className="text-base font-semibold">
          Mercado Pago (Caja online)
        </h2>
        <p className="text-sm text-muted-foreground">
          La Caja online cobra en la barra con un QR dinámico de Mercado Pago. Conectá la cuenta del club con el Access
          Token de tu aplicación de Mercado Pago (Argentina).
        </p>
      </div>

      {cargando ? (
        <p className="text-sm text-muted-foreground">Cargando…</p>
      ) : cuenta ? (
        <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="cuenta-mp">
          <Badge>Conectada</Badge>
          <span className="font-medium">{cuenta.nickname ?? `Usuario ${cuenta.collector_id}`}</span>
          <span className="text-muted-foreground">
            · {cuenta.live_mode ? "Producción" : "Prueba"} · desde {formatearFechaHora(cuenta.connected_at)}
          </span>
        </div>
      ) : (
        <p className="text-sm">
          <Badge variant="outline">Sin conectar</Badge>
        </p>
      )}

      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium">URL del webhook (tema "Order")</span>
        <div className="flex min-w-0 gap-2">
          <code className="min-w-0 flex-1 truncate rounded-md border bg-muted px-2 py-2 text-xs" title={webhook}>
            {webhook}
          </code>
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Copiar URL del webhook"
            className="size-11 shrink-0 sm:size-9"
            onClick={() => void navigator.clipboard?.writeText(webhook)}
          >
            <Copy />
          </Button>
        </div>
      </div>

      {!puedeConectar && (
        <p className="text-sm text-muted-foreground" data-testid="mp-solo-admin">
          Solo el administrador del club puede conectar, reemplazar o desconectar la cuenta de Mercado Pago.
        </p>
      )}

      {puedeConectar && <GuiaCredenciales abierta={!cuenta} />}

      {puedeConectar && (
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor="mp-token" className="text-sm font-medium">
                Access Token {cuenta && "(para reemplazar la cuenta)"}
              </label>
              <Input
                id="mp-token"
                type="password"
                autoComplete="off"
                placeholder="APP_USR-…"
                className="h-11 sm:h-9"
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor="mp-secreto" className="text-sm font-medium">
                Clave secreta del webhook
              </label>
              <Input
                id="mp-secreto"
                type="password"
                autoComplete="off"
                className="h-11 sm:h-9"
                value={secreto}
                onChange={(e) => setSecreto(e.target.value)}
              />
            </div>
          </div>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" className="size-5" checked={prueba} onChange={(e) => setPrueba(e.target.checked)} />
            Son credenciales de prueba (cuenta de prueba de Mercado Pago)
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button type="submit" className="min-h-11 sm:min-h-9" disabled={enviando}>
              {enviando ? "Guardando…" : cuenta ? "Reemplazar cuenta" : "Conectar cuenta"}
            </Button>
            {cuenta &&
              (confirmarBaja ? (
                <Button
                  type="button"
                  variant="destructive"
                  className="min-h-11 sm:min-h-9"
                  disabled={enviando}
                  onClick={() => void desconectar()}
                >
                  Sí, desconectar
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 sm:min-h-9"
                  onClick={() => setConfirmarBaja(true)}
                >
                  Desconectar
                </Button>
              ))}
          </div>
        </form>
      )}

      {cuenta && <MercadoPagoLocal key={cuenta.collector_id} client={client} clubId={clubId} />}

      {confirmarBaja && (
        <p className="text-sm text-muted-foreground">
          Al desconectar, la Caja online deja de cobrar con QR (solo efectivo). Los cobros ya hechos no cambian.
        </p>
      )}
      {error && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {aviso && (
        <p role="status" className="text-sm text-success">
          {aviso}
        </p>
      )}
    </section>
  )
}

// Pasos en la pagina de Mercado Pago para conseguir el Access Token y la clave
// del webhook (lo unico que no se puede hacer desde Onticket sin OAuth).
function GuiaCredenciales({ abierta }: { abierta: boolean }) {
  return (
    <details open={abierta} className="rounded-lg border border-border p-3 text-sm" data-testid="mp-guia">
      <summary className="min-h-11 cursor-pointer content-center font-medium sm:min-h-0">
        Cómo conseguir el Access Token y la clave (paso a paso)
      </summary>
      <ol className="mt-2 flex list-decimal flex-col gap-2 pl-5">
        <li>
          Entrá a{" "}
          <a
            href="https://www.mercadopago.com.ar/developers/panel/app"
            target="_blank"
            rel="noreferrer noopener"
            className="font-medium text-primary underline"
          >
            Mercado Pago Developers → Tus integraciones
          </a>{" "}
          con la cuenta <strong>del club</strong> (ahí entra la plata).
        </li>
        <li>
          Tocá <strong>Crear aplicación</strong>. Elegí <strong>Pagos presenciales</strong> →{" "}
          <strong>Código QR</strong> y, si pregunta, la integración con <strong>API de Orders</strong>.
        </li>
        <li>
          En la aplicación, abrí <strong>Credenciales de producción</strong> y copiá el <strong>Access Token</strong>{" "}
          (empieza con <code>APP_USR-</code> y es largo). <em>No</em> la Public Key: también empieza con{" "}
          <code>APP_USR-</code> pero es más corta.
        </li>
        <li>
          En la misma aplicación, abrí <strong>Webhooks → Configurar notificaciones</strong>, pestaña{" "}
          <strong>Modo productivo</strong>. Pegá la URL del webhook de arriba (botón copiar), marcá el evento{" "}
          <strong>Order (Mercado Pago)</strong> y guardá.
        </li>
        <li>
          Mercado Pago muestra la <strong>clave secreta</strong> del webhook: copiala.
        </li>
        <li>
          Pegá las dos acá abajo y tocá <strong>Conectar cuenta</strong>. Después aparece el paso del local.
        </li>
      </ol>
      <p className="mt-2 text-xs text-muted-foreground">
        Nunca mandes el Access Token por WhatsApp ni por mail: solo se pega acá. Onticket lo guarda cifrado y no lo
        vuelve a mostrar.
      </p>
    </details>
  )
}
