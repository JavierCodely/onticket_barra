import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { History, LogOut, Package, RefreshCw, ScanLine, WifiOff } from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ThemeToggle } from "@/features/theme/ThemeToggle"
import { formatearHora } from "@/lib/formato"
import type { AlmacenBarra } from "./almacen"
import { entrarBarra } from "./entrar"
import { Escaner } from "./Escaner"
import { HistorialEscaneos } from "./HistorialEscaneos"
import { procesarEscaneo, type ResultadoEscaneo as Resultado } from "./escaneo"
import { LoginBarraForm } from "./LoginBarraForm"
import { lecturaEstable, type EstadoSync, type MotorBarra } from "./motor"
import type { EscaneoNoche } from "./repositorio"
import { RechazoBarra, SesionVencida, SinConexion, type ConfigBarra } from "./repositorio-online"
import { ResultadoEscaneo } from "./ResultadoEscaneo"
import { StockBarra } from "./StockBarra"
import { tokenVigente, type ConfigLogin, type SesionBarra } from "./sesion"
import { SustitucionDialog } from "./SustitucionDialog"

export type OpcionesCrearMotor = {
  config: ConfigBarra
  token: () => string | null
  alVencer: () => void
}

type Props = {
  sesion: SesionBarra
  llaves: ReadonlyMap<string, CryptoKey>
  almacen: AlmacenBarra
  config: ConfigLogin
  crearMotor: (o: OpcionesCrearMotor) => Promise<MotorBarra>
  onSalir: () => void
}

const ESTADO_INICIAL: EstadoSync = {
  conectado: false,
  conectando: true,
  sincronizado: false,
  ultimaSync: null,
  pendientes: 0,
  errorSubida: null,
}

// El mismo QR leido otra vez dentro de este tiempo se ignora (la camara lo
// ve en cada cuadro).
const REPETIDO_MS = 5000

// Pestañas de la barra, abajo como en una app de celular (al alcance del
// pulgar). En una pantalla grande la barra se ve con el ancho de un celular.
const PESTANAS = [
  { id: "escanear", texto: "Escanear", icono: ScanLine },
  { id: "stock", texto: "Stock", icono: Package },
  { id: "historial", texto: "Historial", icono: History },
] as const
type Pestana = (typeof PESTANAS)[number]["id"]

const TEXTO_RESULTADO: Record<string, string> = {
  retirado: "Retirado",
  duplicado: "Duplicado",
  esperando_venta: "Sin conexión",
}

export function BarraApp({
  sesion: sesionInicial,
  llaves: llavesIniciales,
  almacen,
  config,
  crearMotor,
  onSalir,
}: Props) {
  const [sesion, setSesion] = useState(sesionInicial)
  const [llaves, setLlaves] = useState(llavesIniciales)
  const sesionRef = useRef(sesion)
  const [motor, setMotor] = useState<MotorBarra | null>(null)
  const [errorMotor, setFalloMotor] = useState<string | null>(null)
  // Lo que se usa para conectar: se toma una vez, al montar.
  const inicio = useRef({ crearMotor, config })
  const [vencida, setVencida] = useState(() => !tokenVigente(sesionInicial))
  const [resultado, setResultado] = useState<Resultado | null>(null)
  const [procesando, setProcesando] = useState(false)
  const [sustituyendo, setSustituyendo] = useState(false)
  const [aviso, setAviso] = useState<string | null>(null)
  const [nombreBarra, setNombreBarra] = useState<string | null>(null)
  const [nocheAbierta, setNocheAbierta] = useState(true)
  const [recientes, setRecientes] = useState<EscaneoNoche[]>([])
  const [manual, setManual] = useState("")
  const [saliendo, setSaliendo] = useState<null | "preguntar">(null)
  const [pestana, setPestana] = useState<Pestana>("escanear")
  const ultimo = useRef<{ texto: string; hora: number } | null>(null)

  useEffect(() => {
    sesionRef.current = sesion
  }, [sesion])

  // Conexion con el servidor: una vez por sesion de barra.
  useEffect(() => {
    const { crearMotor: crear, config: cfg } = inicio.current
    let cancelado = false
    let abierto: MotorBarra | null = null
    crear({
      config: { supabaseUrl: cfg.supabaseUrl, publishableKey: cfg.publishableKey, fetch: cfg.fetch },
      token: () => (tokenVigente(sesionRef.current) ? sesionRef.current.token : null),
      alVencer: () => setVencida(true),
    })
      .then(async (m) => {
        if (cancelado) {
          await m.soltar()
          return
        }
        abierto = m
        setMotor(m)
        await m.conectar()
      })
      .catch(() => {
        if (!cancelado) setFalloMotor("No se pudo iniciar la barra. Recargá la página.")
      })
    return () => {
      cancelado = true
      void abierto?.soltar().catch(() => {})
    }
    // Una sola vez por sesion: renovar el token no vuelve a conectar.
  }, [])

  const leerEstado = useMemo(() => (motor ? lecturaEstable(() => motor.estado()) : () => ESTADO_INICIAL), [motor])
  const estado = useSyncExternalStore(
    useCallback((f: () => void) => (motor ? motor.suscribir(f) : () => {}), [motor]),
    leerEstado,
  )

  const refrescarListas = useCallback(async () => {
    if (!motor) return
    // Cada lectura por su lado: si una falla (sin conexion), las demas
    // igual se muestran y nada queda sin atender.
    const [n, noche, r] = await Promise.allSettled([
      motor.repo.nombreBarra(sesion.barraId),
      motor.repo.hayNocheAbierta(),
      motor.repo.escaneosDeLaNoche(50),
    ])
    if (n.status === "fulfilled") setNombreBarra(n.value)
    if (noche.status === "fulfilled") setNocheAbierta(noche.value)
    if (r.status === "fulfilled") setRecientes(r.value.filter((e) => e.location_id === sesion.barraId).slice(0, 8))
  }, [motor, sesion.barraId])

  useEffect(() => {
    void refrescarListas()
  }, [refrescarListas, estado.sincronizado, estado.ultimaSync])

  const escanear = useCallback(
    async (texto: string) => {
      if (!motor || procesando) return
      const ahora = Date.now()
      if (ultimo.current && ultimo.current.texto === texto && ahora - ultimo.current.hora < REPETIDO_MS) return
      ultimo.current = { texto, hora: ahora }
      setProcesando(true)
      setAviso(null)
      try {
        const r = await procesarEscaneo(texto, {
          sesion,
          privadasBarra: llaves,
          repo: motor.repo,
        })
        setResultado(r)
        if ("vibrate" in navigator)
          navigator.vibrate(r.tipo === "invalido" || r.tipo === "ya_retirado" ? [80, 60, 80] : 60)
        await refrescarListas()
      } catch (e) {
        // Online: si no hay conexion no se registra nada y no se entrega.
        ultimo.current = null
        setResultado(null)
        setAviso(
          e instanceof SinConexion
            ? "Sin conexión: no se registró el retiro. No entregues hasta que vuelva internet y escanees de nuevo."
            : e instanceof SesionVencida
              ? "Tu sesión venció: ingresá tu PIN para seguir escaneando."
              : e instanceof RechazoBarra
                ? e.message
                : "No se pudo registrar el escaneo. Volvé a intentar.",
        )
      } finally {
        setProcesando(false)
      }
    },
    [motor, procesando, sesion, llaves, refrescarListas],
  )

  async function renovar(pedido: { club: string; usuario: string; pin: string }) {
    const r = await entrarBarra(config, almacen, pedido, sesion)
    if (!r.ok) return r.error
    setSesion(r.abierta.sesion)
    sesionRef.current = r.abierta.sesion
    setLlaves(r.abierta.llaves)
    setVencida(false)
    await motor?.conectar()
    return null
  }

  async function salir() {
    await motor?.cerrar().catch(() => {})
    await almacen.borrarTodo()
    onSalir()
  }

  // Se vuelve a leer el stock y el historial cada 15 s (motor online) y
  // despues de cada escaneo.
  const version = `${estado.ultimaSync ?? ""}|${recientes[0]?.id ?? ""}`

  const ventaConocida =
    resultado !== null &&
    (resultado.tipo === "retirado" || (resultado.tipo === "ya_retirado" && resultado.ventaConocida))

  return (
    <div className="mx-auto flex min-h-svh w-full max-w-md flex-col bg-background text-foreground sm:border-x">
      <header className="sticky top-0 z-20 flex min-h-14 items-center justify-between gap-2 border-b border-border bg-background/95 px-3 py-2 backdrop-blur">
        <div className="min-w-0">
          <p className="truncate font-semibold tracking-tight">Onticket · {nombreBarra ?? "Barra"}</p>
          <p className="truncate text-xs text-muted-foreground">
            {sesion.persona.nombre} · {sesion.club.nombre}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <EstadoConexion estado={estado} />
          <ThemeToggle />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-11"
            aria-label="Salir"
            onClick={() => setSaliendo("preguntar")}
          >
            <LogOut aria-hidden="true" />
          </Button>
        </div>
      </header>

      <main className="flex flex-1 flex-col gap-3 p-3 pb-[calc(5rem+env(safe-area-inset-bottom))]">
        {errorMotor && (
          <Alert variant="destructive" role="alert">
            <AlertTitle>La barra no puede conectarse</AlertTitle>
            <AlertDescription>{errorMotor}</AlertDescription>
          </Alert>
        )}

        {vencida && (
          <Alert>
            <AlertTitle>Tu sesión venció</AlertTitle>
            <AlertDescription className="flex flex-col gap-3">
              <span>Para seguir escaneando, ingresá tu PIN otra vez.</span>
              <LoginBarraForm
                fijos
                inicial={{ club: sesion.club.slug, usuario: sesion.usuario }}
                textoBoton="Renovar sesión"
                onEntrar={renovar}
              />
            </AlertDescription>
          </Alert>
        )}

        {motor && !estado.conectado && !estado.conectando && (
          <Alert variant="destructive" role="alert">
            <WifiOff aria-hidden="true" />
            <AlertTitle>Sin conexión</AlertTitle>
            <AlertDescription>
              La barra necesita internet para registrar retiros y recargas. No entregues nada hasta que vuelva la
              conexión.
            </AlertDescription>
          </Alert>
        )}

        {motor && estado.conectado && !estado.sincronizado && !errorMotor && (
          <Alert>
            <RefreshCw aria-hidden="true" className="animate-spin" />
            <AlertTitle>Conectando…</AlertTitle>
            <AlertDescription>La barra está leyendo las llaves y el catálogo del club.</AlertDescription>
          </Alert>
        )}

        {motor && estado.sincronizado && !nocheAbierta && (
          <Alert>
            <AlertTitle>No hay una noche iniciada</AlertTitle>
            <AlertDescription>
              Los tickets se pueden escanear igual, pero el historial y las recargas de la noche aparecen cuando el
              encargado la inicia.
            </AlertDescription>
          </Alert>
        )}

        {aviso && (
          <Alert role="status">
            <AlertDescription>{aviso}</AlertDescription>
          </Alert>
        )}

        {pestana === "escanear" && (
          <div role="tabpanel" aria-label="Escanear" className="flex flex-col gap-3">
            {resultado ? (
              <ResultadoEscaneo
                resultado={resultado}
                onSustituir={ventaConocida ? () => setSustituyendo(true) : undefined}
                onCerrar={() => {
                  setResultado(null)
                  setAviso(null)
                }}
              />
            ) : null}

            {resultado && resultado.tipo === "sin_conexion" && (
              <p className="text-sm text-muted-foreground">
                Sustituir no está disponible hasta que la caja sincronice la venta.
              </p>
            )}

            <Escaner onLeer={(t) => void escanear(t)} />

            <details className="rounded-lg border p-3">
              <summary className="min-h-11 cursor-pointer content-center text-sm font-medium">
                Ingresar el código a mano
              </summary>
              <form
                className="mt-3 flex flex-col gap-2 sm:flex-row"
                onSubmit={(e) => {
                  e.preventDefault()
                  const t = manual.trim()
                  if (t) {
                    ultimo.current = null
                    void escanear(t)
                    setManual("")
                  }
                }}
              >
                <Label htmlFor="codigo-manual" className="sr-only">
                  Código del ticket
                </Label>
                <Input
                  id="codigo-manual"
                  value={manual}
                  placeholder="OT1.…"
                  autoCapitalize="none"
                  spellCheck={false}
                  onChange={(e) => setManual(e.target.value)}
                  className="h-11 flex-1"
                />
                <Button type="submit" className="h-11" disabled={!motor || procesando}>
                  Verificar
                </Button>
              </form>
            </details>

            {recientes.length > 0 && (
              <section aria-label="Últimos retiros en esta barra" className="flex flex-col gap-2">
                <h2 className="text-sm font-semibold text-muted-foreground">Últimos retiros en este aparato</h2>
                <ul className="flex flex-col divide-y rounded-lg border">
                  {recientes.map((r) => (
                    <li key={r.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                      <span className="min-w-0 truncate font-medium">{r.ticket_number}</span>
                      <span className="flex shrink-0 items-center gap-2">
                        <Badge variant={r.estado === "retirado" ? "default" : "secondary"}>
                          {TEXTO_RESULTADO[r.estado] ?? r.estado}
                        </Badge>
                        <span className="tabular-nums text-muted-foreground">{formatearHora(r.occurred_at)}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}

        {pestana === "stock" && (
          <div role="tabpanel" aria-label="Stock">
            {motor ? (
              <StockBarra repo={motor.repo} sesion={sesion} version={version} onAviso={(m) => setAviso(m)} />
            ) : (
              <p className="text-sm text-muted-foreground">Abriendo la base local…</p>
            )}
          </div>
        )}

        {pestana === "historial" && (
          <div role="tabpanel" aria-label="Historial">
            {motor ? (
              <HistorialEscaneos repo={motor.repo} barraId={sesion.barraId} version={version} />
            ) : (
              <p className="text-sm text-muted-foreground">Abriendo la base local…</p>
            )}
          </div>
        )}
      </main>

      <nav
        role="tablist"
        aria-label="Secciones de la barra"
        className="fixed inset-x-0 bottom-0 z-20 mx-auto grid w-full max-w-md grid-cols-3 border-t border-border bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur sm:border-x"
      >
        {PESTANAS.map(({ id, texto, icono: Icono }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={pestana === id}
            onClick={() => {
              setPestana(id)
              setAviso(null)
            }}
            className={
              "flex min-h-16 flex-col items-center justify-center gap-1 text-xs font-medium transition-colors " +
              (pestana === id ? "text-primary" : "text-muted-foreground hover:text-foreground")
            }
          >
            <Icono aria-hidden="true" className="size-6" />
            {texto}
          </button>
        ))}
      </nav>

      {motor && resultado && resultado.tipo !== "invalido" && (
        <SustitucionDialog
          abierto={sustituyendo}
          saleId={resultado.ticket.saleId}
          numero={resultado.ticket.numero}
          repo={motor.repo}
          sesion={sesion}
          onCerrar={() => setSustituyendo(false)}
          onHecho={(m) => {
            setSustituyendo(false)
            setAviso(m)
          }}
        />
      )}

      <Dialog open={saliendo !== null} onOpenChange={(v) => !v && setSaliendo(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>¿Salir de la barra?</DialogTitle>
            <DialogDescription>
              Se borran de este aparato la sesión y las llaves. Para volver a entrar hace falta tu PIN.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" className="h-11" onClick={() => setSaliendo(null)}>
              Cancelar
            </Button>
            {saliendo === "preguntar" && (
              <Button type="button" variant="destructive" className="h-11" onClick={() => void salir()}>
                Salir
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function EstadoConexion({ estado }: { estado: EstadoSync }) {
  const texto = estado.conectado ? "En línea" : estado.conectando ? "Conectando…" : "Sin conexión"
  return (
    <span className="flex items-center gap-1" aria-label="Estado de la sincronización">
      <Badge variant={estado.conectado ? "default" : "secondary"}>{texto}</Badge>
      {estado.pendientes > 0 && <Badge variant="outline">{estado.pendientes} por subir</Badge>}
    </span>
  )
}
