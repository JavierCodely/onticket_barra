import { useEffect, useMemo, useState, type ReactNode } from "react"
import type { Session, SupabaseClient } from "@supabase/supabase-js"
import { TopBar } from "@/components/layout/TopBar"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { LoginForm, modoDeRuta, RUTA_MODO } from "@/features/auth/LoginForm"
import { Button } from "@/components/ui/button"
import { crearApiCajaOnline, type ApiCajaOnline } from "@/features/caja-online/api"
import { CajaOnlineApp } from "@/features/caja-online/CajaOnlineApp"
import { crearApiPedidos, type ApiPedidos } from "@/features/pedidos/api"
import { PedidosApp } from "@/features/pedidos/PedidosApp"
import { almacenPorDefecto, type AlmacenBarra } from "@/features/barra/almacen"
import { BarraApp, type OpcionesCrearMotor } from "@/features/barra/BarraApp"
import { entrarBarra, type SesionAbierta } from "@/features/barra/entrar"
import type { MotorBarra } from "@/features/barra/motor"
import type { ConfigLogin, PedidoLoginBarra } from "@/features/barra/sesion"
import { PanelAdmin } from "@/features/panel/PanelAdmin"
import { seccionDeLaSesion, type SeccionSesion } from "@/lib/datos"
import { ThemeProvider } from "@/features/theme/ThemeProvider"
import { supabase as clientePorDefecto, supabasePublishableKey, supabaseUrl } from "@/lib/supabase"

type Props = {
  client?: SupabaseClient | null
  // PWA de barra (CLAUDE.md, seccion 3 bis). Se inyectan en las pruebas.
  almacenBarra?: AlmacenBarra
  configBarra?: ConfigLogin
  crearMotor?: (o: OpcionesCrearMotor) => Promise<MotorBarra>
  // Caja online (CLAUDE.md, reglas 48 a 56). Se inyecta en las pruebas.
  apiCajaOnline?: ApiCajaOnline
  // Pedidos (archivo 38). Se inyecta en las pruebas.
  apiPedidos?: ApiPedidos
}

const configPorDefecto: ConfigLogin = { supabaseUrl, publishableKey: supabasePublishableKey }

// La barra esta siempre online: habla con la Edge Function barra.
const motorPorDefecto = async (o: OpcionesCrearMotor) => (await import("@/features/barra/motor")).crearMotorOnline(o)

export default function App({
  client = clientePorDefecto,
  almacenBarra,
  configBarra = configPorDefecto,
  crearMotor = motorPorDefecto,
  apiCajaOnline,
  apiPedidos,
}: Props) {
  const apiCaja = useMemo(
    () =>
      apiCajaOnline ??
      (client
        ? crearApiCajaOnline({
            supabaseUrl: configBarra.supabaseUrl,
            publishableKey: configBarra.publishableKey,
            token: async () => (await client.auth.getSession()).data.session?.access_token ?? null,
          })
        : null),
    [apiCajaOnline, client, configBarra],
  )
  const apiPed = useMemo(
    () =>
      apiPedidos ??
      (client
        ? crearApiPedidos({
            supabaseUrl: configBarra.supabaseUrl,
            publishableKey: configBarra.publishableKey,
            token: async () => (await client.auth.getSession()).data.session?.access_token ?? null,
          })
        : null),
    [apiPedidos, client, configBarra],
  )
  // La sesion no es de una caja (Caja online o Cajero Movil): es Pedidos.
  const [pedidosDe, setPedidosDe] = useState<string | null>(null)
  const [session, setSession] = useState<Session | null>(null)
  const [listo, setListo] = useState(false)
  const [almacen] = useState<AlmacenBarra>(() => almacenBarra ?? almacenPorDefecto())
  // undefined = todavia no se leyo el aparato; null = sin sesion de barra.
  const [barra, setBarra] = useState<SesionAbierta | null | undefined>(undefined)

  useEffect(() => {
    let activo = true
    Promise.all([almacen.leerSesion(), almacen.leerLlaves()])
      .then(([sesion, llaves]) => {
        if (activo) setBarra(sesion ? { sesion, llaves } : null)
      })
      .catch(() => {
        if (activo) setBarra(null)
      })
    return () => {
      activo = false
    }
  }, [almacen])

  async function onEntrarBarra(pedido: PedidoLoginBarra): Promise<string | null> {
    const r = await entrarBarra(configBarra, almacen, pedido)
    if (!r.ok) return r.error
    setBarra(r.abierta)
    return null
  }

  useEffect(() => {
    if (!client) return
    let activo = true
    client.auth.getSession().then(({ data }) => {
      if (!activo) return
      setSession(data.session)
      setListo(true)
    })
    const { data: suscripcion } = client.auth.onAuthStateChange((_evento, s) => {
      setSession(s)
    })
    return () => {
      activo = false
      suscripcion.subscription.unsubscribe()
    }
  }, [client])

  // Con sesion de Supabase Auth, el ROL decide la pantalla, nunca la
  // direccion ni el modo elegido en el login: administrador de plataforma o
  // encargado -> panel; cualquier otra (Caja online) -> su caja. Si no se
  // puede averiguar (sin conexion), no se muestra ninguna de las dos. No es
  // seguridad (la base y caja-online ya filtran), es que nadie quede en una
  // seccion que no es la suya.
  const [rol, setRol] = useState<{ userId: string; seccion: SeccionSesion } | null>(null)
  const [errorRol, setErrorRol] = useState(false)
  const [intento, setIntento] = useState(0)
  const userId = session?.user.id ?? null
  useEffect(() => {
    if (!client || !userId) return
    let activo = true
    seccionDeLaSesion(client, userId)
      .then((seccion) => {
        if (!activo) return
        setErrorRol(false)
        setRol({ userId, seccion })
      })
      .catch(() => {
        if (activo) setErrorRol(true)
      })
    return () => {
      activo = false
    }
  }, [client, userId, intento])
  const seccion = rol && rol.userId === userId ? rol.seccion : null

  // La direccion sigue al rol: si alguien la cambia (Atras, #/club/...), vuelve.
  useEffect(() => {
    if (!seccion) return
    const corregir = () => {
      const enCaja = modoDeRuta(window.location.hash) === "caja"
      if (seccion === "caja" && !enCaja) window.location.hash = RUTA_MODO.caja
      if (seccion === "panel" && enCaja) window.location.hash = ""
    }
    corregir()
    window.addEventListener("hashchange", corregir)
    return () => window.removeEventListener("hashchange", corregir)
  }, [seccion])

  // Una sesion de barra guardada en el aparato manda: es la PWA de barra.
  if (barra) {
    return (
      <ThemeProvider>
        <BarraApp
          sesion={barra.sesion}
          llaves={barra.llaves}
          almacen={almacen}
          config={configBarra}
          crearMotor={crearMotor}
          onSalir={() => setBarra(null)}
        />
      </ThemeProvider>
    )
  }

  if (client && session && !seccion) {
    return (
      <ThemeProvider>
        <Layout>
          <main className="flex flex-1 items-center justify-center p-4">
            {errorRol ? (
              <Alert variant="destructive" className="max-w-sm">
                <AlertTitle>No se pudo verificar tu usuario</AlertTitle>
                <AlertDescription className="flex flex-col gap-3">
                  Revisá la conexión e intentá de nuevo.
                  <span className="flex gap-2">
                    <Button className="min-h-11" onClick={() => setIntento((n) => n + 1)}>
                      Reintentar
                    </Button>
                    <Button variant="outline" className="min-h-11" onClick={() => void client.auth.signOut({ scope: "local" })}>
                      Cerrar sesión
                    </Button>
                  </span>
                </AlertDescription>
              </Alert>
            ) : (
              <p className="text-sm text-muted-foreground">Cargando…</p>
            )}
          </main>
        </Layout>
      </ThemeProvider>
    )
  }

  // Caja online, Cajero Movil o Pedidos: con sesion de Supabase Auth, pero
  // nunca el panel. Primero se prueba la caja; si caja-online dice que no es
  // una caja, es Pedidos (si tampoco, Pedidos muestra "Sesion vencida").
  if (client && session && seccion === "caja" && apiCaja) {
    const salir = async () => {
      setPedidosDe(null)
      await client.auth.signOut({ scope: "local" })
      window.location.hash = "#/caja-online"
    }
    if (pedidosDe === session.user.id && apiPed) {
      return (
        <ThemeProvider>
          <PedidosApp api={apiPed} onSalir={salir} />
        </ThemeProvider>
      )
    }
    return (
      <ThemeProvider>
        <CajaOnlineApp api={apiCaja} onSalir={salir} onNoEsCaja={() => setPedidosDe(session.user.id)} />
      </ThemeProvider>
    )
  }

  // Con sesion, el panel trae su propio menu lateral y barra superior.
  if (client && session && seccion === "panel") {
    return (
      <ThemeProvider>
        <PanelAdmin client={client} authUserId={session.user.id} />
      </ThemeProvider>
    )
  }

  return (
    <ThemeProvider>
      <Layout>
        <Contenido client={client} listo={listo && barra !== undefined} onEntrarBarra={onEntrarBarra} />
      </Layout>
    </ThemeProvider>
  )
}

function Layout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-svh flex-col text-foreground">
      <TopBar />
      {children}
    </div>
  )
}

type ContenidoProps = {
  client: SupabaseClient | null
  listo: boolean
  onEntrarBarra: (pedido: PedidoLoginBarra) => Promise<string | null>
}

function Contenido({ client, listo, onEntrarBarra }: ContenidoProps) {
  if (!client) {
    return (
      <main className="flex flex-1 items-center justify-center p-4">
        <Alert variant="destructive" className="max-w-sm">
          <AlertTitle>Falta la configuración</AlertTitle>
          <AlertDescription>
            Definí VITE_SUPABASE_URL y VITE_SUPABASE_PUBLISHABLE_KEY en admin/.env.local.
          </AlertDescription>
        </Alert>
      </main>
    )
  }

  if (!listo) {
    return null
  }

  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-6 p-4 py-10">
      <div className="flex flex-col items-center gap-2 text-center">
        <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
          La noche, <span className="text-primary">bajo control</span>
        </h1>
        <p className="max-w-xs text-sm text-muted-foreground">Barra, stock y caja de tu club en un solo lugar.</p>
      </div>
      <LoginForm client={client} onEntrarBarra={onEntrarBarra} modoInicial={modoDeRuta(window.location.hash)} />
    </main>
  )
}
