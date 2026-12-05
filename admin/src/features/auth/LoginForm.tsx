import { useState, type FormEvent } from "react"
import type { SupabaseClient } from "@supabase/supabase-js"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { LoginBarraForm } from "@/features/barra/LoginBarraForm"
import type { PedidoLoginBarra } from "@/features/barra/sesion"

export const MENSAJE_CREDENCIALES = "Email o contraseña incorrectos."
export const MENSAJE_ERROR_GENERICO = "No se pudo iniciar sesión. Intentá de nuevo."

type Props = {
  client: SupabaseClient
  // Modo Barra (CLAUDE.md, seccion 3 bis): club + usuario + PIN contra
  // pos-login. Devuelve el mensaje de error o null si entro.
  onEntrarBarra?: (pedido: PedidoLoginBarra) => Promise<string | null>
  modoInicial?: Modo
}

export type Modo = "admin" | "caja" | "barra"

// Direccion de cada modo: recargar vuelve al mismo modo, y con sesion la App
// abre la Caja online en #/caja-online (no es seguridad: la Edge Function
// caja-online solo atiende a una Caja online activa).
export const RUTA_MODO: Record<Modo, string> = { admin: "", caja: "#/caja-online", barra: "#/barra" }

export function modoDeRuta(hash: string): Modo {
  if (hash.startsWith("#/caja-online")) return "caja"
  if (hash === "#/barra") return "barra"
  return "admin"
}

const ETIQUETA_MODO: Record<Modo, string> = { admin: "Administración", caja: "Caja online", barra: "Barra" }

// Mismo login, tres modos: Administracion (email + contrasena, Supabase
// Auth, panel), Caja online (email + contrasena, cobra con QR de Mercado
// Pago; nunca ve el panel) y Barra (club + usuario + PIN, pos-login,
// escaner). Un bartender nunca obtiene sesion del panel.
export function LoginForm({ client, onEntrarBarra, modoInicial = "admin" }: Props) {
  const [modo, setModoEstado] = useState<Modo>(onEntrarBarra ? modoInicial : "admin")

  function setModo(m: Modo) {
    setModoEstado(m)
    if (typeof window !== "undefined" && window.location.hash !== RUTA_MODO[m]) window.location.hash = RUTA_MODO[m]
  }
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError(null)
    setCargando(true)
    try {
      const { error: authError } = await client.auth.signInWithPassword({
        email,
        password,
      })
      if (authError) {
        // Mensaje generico: no revela si el email existe.
        setError(
          authError.status === 400 || authError.status === 401
            ? MENSAJE_CREDENCIALES
            : MENSAJE_ERROR_GENERICO,
        )
      }
    } catch {
      setError(MENSAJE_ERROR_GENERICO)
    } finally {
      setCargando(false)
    }
  }

  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle>Onticket</CardTitle>
        <CardDescription>
          {modo === "barra" ? "Barra" : modo === "caja" ? "Caja online (cobro con Mercado Pago)" : "Panel de administración"}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {onEntrarBarra && (
          <div role="group" aria-label="Modo de ingreso" className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1">
            {(["admin", "caja", "barra"] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={modo === m}
                onClick={() => setModo(m)}
                className={
                  "min-h-11 rounded-md px-1 text-xs font-medium transition-colors sm:px-3 sm:text-sm " +
                  (modo === m ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")
                }
              >
                {ETIQUETA_MODO[m]}
              </button>
            ))}
          </div>
        )}
        {modo === "barra" && onEntrarBarra ? (
          <LoginBarraForm onEntrar={onEntrarBarra} />
        ) : (
        <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
          <div className="flex flex-col gap-2">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="password">Contraseña</Label>
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          {error && (
            <Alert variant="destructive" role="alert">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <Button type="submit" disabled={cargando}>
            {cargando ? "Ingresando..." : "Ingresar"}
          </Button>
        </form>
        )}
      </CardContent>
    </Card>
  )
}
