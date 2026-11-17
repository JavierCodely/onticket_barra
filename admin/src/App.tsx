import { useEffect, useMemo, useState, type ReactNode } from "react"
import type { Session, SupabaseClient } from "@supabase/supabase-js"
import { TopBar } from "@/components/layout/TopBar"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { LoginForm, modoDeRuta } from "@/features/auth/LoginForm"
import { crearApiCajaOnline, type ApiCajaOnline } from "@/features/caja-online/api"
import { CajaOnlineApp } from "@/features/caja-online/CajaOnlineApp"
import { almacenPorDefecto, type AlmacenBarra } from "@/features/barra/almacen"
import { BarraApp, type OpcionesCrearMotor } from "@/features/barra/BarraApp"
import { entrarBarra, type SesionAbierta } from "@/features/barra/entrar"
import type { MotorBarra } from "@/features/barra/motor"
import type { ConfigLogin, PedidoLoginBarra } from "@/features/barra/sesion"
import { PanelAdmin } from "@/features/panel/PanelAdmin"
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
}: Props) {
  // Modo Caja online: sale de la direccion (#/caja-online), que pone el login.
  const [modoCaja, setModoCaja] = useState(() => modoDeRuta(window.location.hash) === "caja")
  useEffect(() => {
    const alCambiar = () => setModoCaja(modoDeRuta(window.location.hash) === "caja")
    window.addEventListener("hashchange", alCambiar)
    return () => window.removeEventListener("hashchange", alCambiar)
  }, [])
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

  // Caja online: con sesion de Supabase Auth, pero nunca el panel.
  if (client && session && modoCaja && apiCaja) {
    return (
      <ThemeProvider>
        <CajaOnlineApp
          api={apiCaja}
          onSalir={async () => {
            await client.auth.signOut()
            window.location.hash = "#/caja-online"
          }}
        />
      </ThemeProvider>
    )
  }

  // Con sesion, el panel trae su propio menu lateral y barra superior.
  if (client && session) {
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
    <div className="flex min-h-svh flex-col bg-background text-foreground">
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
    <main className="flex flex-1 items-center justify-center p-4">
      <LoginForm
        client={client}
        onEntrarBarra={onEntrarBarra}
        modoInicial={modoDeRuta(window.location.hash)}
      />
    </main>
  )
}
