import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  Armchair,
  CheckCircle2,
  Gift,
  History,
  ImageOff,
  Package,
  Tag,
  LogOut,
  Minus,
  Plus,
  QrCode,
  RefreshCw,
  ShoppingCart,
  Wallet,
  XCircle,
} from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ThemeToggle } from "@/features/theme/ThemeToggle"
import { formatearHora, formatearMonto } from "@/lib/formato"
import {
  type ApiCajaOnline,
  type BeneficioRrpp,
  type CobroMovil,
  conInicio,
  type MesaMovil,
  type Carrito,
  type Cobro,
  type ContextoCaja,
  type Cotizacion,
  aCentavos,
  deCentavos,
  etiquetaPromo,
  type PromocionCaja,
  type ProductoCaja,
  ETIQUETA_ESTADO,
  itemsDe,
  RechazoCaja,
  SesionVencida,
  quedan,
  sumar,
} from "./api"
import { QrPago } from "./QrPago"
import { CobrarDialog } from "./CobrarDialog"
import { RrppDialog } from "./RrppDialog"
import { faltaDe, ListaMesas, MesaDialog, nombreMesa } from "./MesasMovil"
import { BotonMantener } from "./BotonMantener"
import { nuevoUuid } from "@/lib/uuid"

// Caja online (CLAUDE.md, reglas 48 a 56): vende como la caja pero en vez de
// imprimir un ticket cobra con un QR dinamico de Mercado Pago (API de Orders)
// en la misma barra y entrega en el momento. Pago mixto: la caja escribe el
// efectivo y el QR es por el resto. Pensada para celular o tableta.
// Caja online RRPP (archivo 33): la misma pantalla; al tocar Cobrar se
// elige Free, Descuento % o Precio fijo para todo el carrito (con motivo).
// Free se entrega manteniendo apretado, sin modal de pago; con descuento se
// sigue al modal de pago con el total que cotiza la base.
// Cajero Movil (archivo 38): la misma pantalla con la pestana Mesas. Una mesa
// libre se vende al precio del plano; con una mesa vendida elegida, el
// carrito es su pedido y se descuenta el inicio de consumicion (una vez por
// cobro, lo que sobra queda para el proximo). Pedidos lo entrega en la barra.

type Props = {
  api: ApiCajaOnline
  onSalir: () => void
  // Cada cuanto se consulta el estado del cobro (respaldo del webhook).
  intervaloMs?: number
  // Cuanto hay que mantener apretado Cobrar (por defecto, el de BotonMantener: 1 s; las pruebas lo acortan)
  mantenerMs?: number
  // Cada cuanto se vuelve a leer la caja (noche, productos, promociones).
  // Sin noche, mas seguido: al iniciarla, la caja la ve sola.
  refrescoSinNocheMs?: number
  refrescoMs?: number
  nuevoId?: () => string
  // La sesion no es de una caja (puede ser Pedidos): quien llama decide.
  onNoEsCaja?: () => void
}

type Pestana = "mesas" | "cobrar" | "carrito" | "cobros"
// Que se ve en Cobrar: todos los productos, una categoria ("cat:<id>",
// "cat:sin"), solo combos o solo promociones.
type Vista = "todas" | "combos" | "promos" | `cat:${string}`

export function CajaOnlineApp({
  api,
  onSalir,
  intervaloMs = 3000,
  mantenerMs,
  refrescoSinNocheMs = 5000,
  refrescoMs = 60_000,
  nuevoId = nuevoUuid,
  onNoEsCaja,
}: Props) {
  const [ctx, setCtx] = useState<ContextoCaja | null>(null)
  const [errorCarga, setErrorCarga] = useState<string | null>(null)
  const [vencida, setVencida] = useState(false)
  const [pestana, setPestana] = useState<Pestana>("cobrar")
  const [carrito, setCarrito] = useState<Carrito>({})
  const [busqueda, setBusqueda] = useState("")
  const [vista, setVista] = useState<Vista>("todas")
  const [cotizacion, setCotizacion] = useState<Cotizacion | null>(null)
  const [cotizando, setCotizando] = useState(false)
  const [modalCobro, setModalCobro] = useState(false)
  // Caja online RRPP: modal del beneficio y el beneficio elegido (con su cotizacion)
  const [modalRrpp, setModalRrpp] = useState(false)
  const [beneficio, setBeneficio] = useState<{ rrpp: BeneficioRrpp; cotizacion: Cotizacion } | null>(null)
  const [vueltoCobro, setVueltoCobro] = useState(0)
  // Efectivo y beneficio del cobro que se esta intentando (mismo id solo si no cambiaron)
  const efectivoPendiente = useRef<string | null>(null)
  const [cobro, setCobro] = useState<Cobro | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [cobros, setCobros] = useState<Cobro[]>([])
  // Id del cobro en curso: se reusa al reintentar (no cobra dos veces).
  const idPendiente = useRef<string | null>(null)
  // Cajero Movil: mesas del plano, la mesa vendida a la que se le cobra el
  // pedido (con o sin el inicio) y la mesa libre que se esta vendiendo.
  const [mesas, setMesas] = useState<MesaMovil[]>([])
  const [cargandoMesas, setCargandoMesas] = useState(false)
  const [errorMesas, setErrorMesas] = useState<string | null>(null)
  const [mesaActivaId, setMesaActivaId] = useState<string | null>(null)
  const [usarInicio, setUsarInicio] = useState(true)
  const [mesaAVender, setMesaAVender] = useState<MesaMovil | null>(null)
  const [ventaMesa, setVentaMesa] = useState<{ mesa: MesaMovil; cliente: string | null; monto: string | null } | null>(
    null,
  )
  const [errorMesa, setErrorMesa] = useState<string | null>(null)
  const [enviandoMesa, setEnviandoMesa] = useState(false)
  const movil = ctx?.movil === true
  const mesaActiva = mesas.find((m) => m.id === mesaActivaId && m.reserva !== null && m.nocheAbierta) ?? null

  const manejar = useCallback((e: unknown, fallback: string) => {
    if (e instanceof SesionVencida) setVencida(true)
    else setError(e instanceof Error ? e.message : fallback)
  }, [])

  const cargar = useCallback(async () => {
    setErrorCarga(null)
    try {
      const c = await api.contexto()
      setCtx(c)
      if (c.movil) setPestana((p) => (p === "cobrar" ? "mesas" : p))
      if (c.pendiente) setCobro(await api.estado(c.pendiente))
    } catch (e) {
      if (e instanceof SesionVencida && onNoEsCaja) onNoEsCaja()
      else if (e instanceof SesionVencida) setVencida(true)
      else setErrorCarga(e instanceof Error ? e.message : "No se pudo cargar la caja.")
    }
  }, [api, onNoEsCaja])

  useEffect(() => {
    void cargar()
  }, [cargar])

  const cargarMesas = useCallback(async () => {
    setCargandoMesas(true)
    try {
      setMesas(await api.mesas())
      setErrorMesas(null)
    } catch (e) {
      if (e instanceof SesionVencida) setVencida(true)
      else setErrorMesas(e instanceof Error ? e.message : "No se pudieron leer las mesas.")
    } finally {
      setCargandoMesas(false)
    }
  }, [api])

  // Mesas: al entrar y cada 15 s mientras se miran (otro Cajero Movil vende o cobra).
  useEffect(() => {
    if (!movil) return
    void cargarMesas()
    if (pestana !== "mesas") return
    const t = setInterval(() => void cargarMesas(), 15_000)
    return () => clearInterval(t)
  }, [movil, pestana, cargarMesas])

  // Vuelve a leer la caja sola: sin noche cada pocos segundos (al iniciarla
  // el encargado, se puede cobrar sin recargar), con noche cada minuto
  // (productos, precios, promociones o la noche parada), y al volver a la
  // pantalla. No toca el cobro en curso ni el carrito.
  const nocheAbierta = ctx?.noche_abierta ?? null
  useEffect(() => {
    if (nocheAbierta === null) return
    let activo = true
    const refrescar = () =>
      api
        .contexto()
        .then((c) => activo && setCtx(c))
        .catch((e) => {
          if (activo && e instanceof SesionVencida) setVencida(true)
        })
    const t = setInterval(refrescar, nocheAbierta ? refrescoMs : refrescoSinNocheMs)
    const alVolver = () => {
      if (document.visibilityState === "visible") void refrescar()
    }
    document.addEventListener("visibilitychange", alVolver)
    return () => {
      activo = false
      clearInterval(t)
      document.removeEventListener("visibilitychange", alVolver)
    }
  }, [api, nocheAbierta, refrescoMs, refrescoSinNocheMs])

  // El carrito cambio: el proximo cobro es otro (y el beneficio RRPP se vuelve a elegir).
  useEffect(() => {
    idPendiente.current = null
    setBeneficio(null)
  }, [carrito])

  // Cotizacion de la base (precio de la barra y promociones), con espera.
  useEffect(() => {
    const items = itemsDe(carrito)
    if (items.length === 0) {
      // Un calculo en curso se descarta (activo = false): hay que apagar
      // "Calculando" aca, o el carrito vacio queda esperando para siempre.
      setCotizacion(null)
      setCotizando(false)
      return
    }
    let activo = true
    setCotizando(true)
    const reserva = movil ? (mesaActiva?.reserva ?? null) : null
    const t = setTimeout(() => {
      ;(reserva ? api.cotizar(items, null, reserva) : api.cotizar(items))
        .then((q) => activo && setCotizacion(q))
        .catch((e) => activo && manejar(e, "No se pudo calcular el total."))
        .finally(() => activo && setCotizando(false))
    }, 300)
    return () => {
      activo = false
      clearTimeout(t)
    }
  }, [api, carrito, manejar, movil, mesaActiva?.reserva])

  // Mientras se espera el pago, se consulta el estado (el webhook es lo
  // primero; esto es el respaldo y lo que ve la caja).
  const cobroPendienteId = cobro?.estado === "pending" ? cobro.id : null
  useEffect(() => {
    if (!cobroPendienteId) return
    const t = setInterval(() => {
      api
        .estado(cobroPendienteId)
        .then((c) => setCobro((actual) => (actual?.id === c.id ? c : actual)))
        .catch((e) => {
          if (e instanceof SesionVencida) setVencida(true)
        })
    }, intervaloMs)
    return () => clearInterval(t)
  }, [api, cobroPendienteId, intervaloMs])

  const cargarCobros = useCallback(async () => {
    try {
      setCobros(await api.cobros())
    } catch (e) {
      manejar(e, "No se pudieron leer los cobros.")
    }
  }, [api, manejar])

  useEffect(() => {
    if (pestana === "cobros") void cargarCobros()
  }, [pestana, cargarCobros])

  // Promocion que se muestra por producto (la primera vigente; el descuento
  // real lo decide la base al cotizar: la de mayor descuento).
  const promoDe = useMemo(() => {
    const m = new Map<string, PromocionCaja>()
    for (const pm of ctx?.promociones ?? []) if (!m.has(pm.producto)) m.set(pm.producto, pm)
    return m
  }, [ctx])

  const buscados = useMemo(() => {
    const q = busqueda.trim().toLowerCase()
    return (ctx?.productos ?? []).filter((p) => q === "" || p.nombre.toLowerCase().includes(q))
  }, [ctx, busqueda])
  const combos = buscados.filter((p) => p.combo)
  const conPromo = buscados.filter((p) => promoDe.has(p.id))
  // Productos comunes (los combos van en su boton). Categorias del club con
  // productos, en su orden, y al final "Sin categoria" si hay.
  const comunes = buscados.filter((p) => !p.combo)
  const categorias = useMemo(() => {
    const todos = (ctx?.productos ?? []).filter((p) => !p.combo)
    const lista = (ctx?.categorias ?? []).filter((k) => todos.some((p) => p.categoria === k.id))
    const conocidas = new Set((ctx?.categorias ?? []).map((k) => k.id))
    if (todos.some((p) => p.categoria === null || !conocidas.has(p.categoria))) {
      lista.push({ id: "sin", nombre: "Sin categoría" })
    }
    return lista
  }, [ctx])
  const conocidas = new Set((ctx?.categorias ?? []).map((k) => k.id))
  const visibles =
    vista === "combos"
      ? combos
      : vista === "promos"
        ? conPromo
        : vista === "todas"
          ? comunes
          : comunes.filter((p) =>
              vista === "cat:sin"
                ? p.categoria === null || !conocidas.has(p.categoria)
                : p.categoria === vista.slice(4),
            )
  const tituloVista =
    vista === "combos"
      ? "Combos"
      : vista === "promos"
        ? "Promociones"
        : vista === "todas"
          ? "Productos"
          : (categorias.find((k) => `cat:${k.id}` === vista)?.nombre ?? "Productos")

  const unidades = Object.values(carrito).reduce((a, n) => a + n, 0)
  const mpListo = !!ctx?.mercadopago.conectado && !!ctx?.mercadopago.caja_configurada

  // Suma uno si alcanza el stock de la barra (el servidor lo vuelve a
  // controlar al cobrar, con lo que haya en ese momento).
  function sumarUno(id: string) {
    const producto = ctx?.productos.find((p) => p.id === id)
    setCarrito((c) => (quedan(producto, c[id] ?? 0) > 0 ? sumar(c, id, 1) : c))
  }

  // Vuelve a leer el stock (y el resto de la caja) sin tocar el cobro.
  function releer() {
    api
      .contexto()
      .then(setCtx)
      .catch(() => {})
  }

  // Total del cobro: el del beneficio RRPP elegido o el de la cotizacion comun.
  const cotizacionCobro = beneficio?.cotizacion ?? cotizacion
  // Cajero Movil: lo que se descuenta del inicio y lo que queda por pagar.
  const saldoMesa = cotizacion?.saldoInicio ?? mesaActiva?.saldo ?? null
  const inicio = conInicio(cotizacion?.total ?? "0", saldoMesa, usarInicio)
  // Lo que se cobra en el modal: el precio de la mesa, lo que queda del pedido o el total.
  const totalModal = ventaMesa
    ? (ventaMesa.monto ?? (ventaMesa.mesa.estado === "free" ? (ventaMesa.mesa.precio ?? "0") : faltaDe(ventaMesa.mesa)))
    : movil
      ? deCentavos(inicio.aPagar)
      : (cotizacionCobro?.total ?? null)

  async function cobrar(efectivoC: number, vueltoC: number, rrpp: BeneficioRrpp | null = beneficio?.rrpp ?? null) {
    const esFree = rrpp?.tipo === "free"
    if (!totalModal && !esFree) return
    const mov: CobroMovil | null = ventaMesa
      ? { mesa: { id: ventaMesa.mesa.id, cliente: ventaMesa.cliente, ...(ventaMesa.monto ? { monto: ventaMesa.monto } : {}) } }
      : movil && mesaActiva?.reserva
        ? { consumo: { reserva: mesaActiva.reserva, usar: usarInicio } }
        : null
    if (movil && !mov) {
      setError("Elegí una mesa vendida en Mesas para cobrarle el pedido.")
      return
    }
    const mp = esFree || !totalModal ? 0 : (aCentavos(totalModal) ?? 0) - efectivoC
    if (mp > 0 && !mpListo) {
      setError("Mercado Pago no está configurado para esta caja: solo se puede cobrar en efectivo.")
      return
    }
    setError(null)
    setEnviando(true)
    try {
      const clave = `${efectivoC}|${vueltoC}|${JSON.stringify(rrpp)}|${JSON.stringify(mov)}`
      if (efectivoPendiente.current !== clave) idPendiente.current = null
      const id = idPendiente.current ?? nuevoId()
      idPendiente.current = id
      efectivoPendiente.current = clave
      // Con vuelto se manda con cuanto pago el cliente: el panel lo ve en Ventas.
      const pagaCon = vueltoC > 0 && efectivoC > 0 ? deCentavos(efectivoC + vueltoC) : null
      const c = pagaCon
        ? await api.cobrar(id, ventaMesa ? [] : itemsDe(carrito), deCentavos(efectivoC), mov ? null : rrpp, mov, pagaCon)
        : mov
        ? await api.cobrar(id, ventaMesa ? [] : itemsDe(carrito), deCentavos(efectivoC), null, mov)
        : rrpp
          ? await api.cobrar(id, itemsDe(carrito), deCentavos(efectivoC), rrpp)
          : await api.cobrar(id, itemsDe(carrito), deCentavos(efectivoC))
      setVueltoCobro(vueltoC)
      setModalCobro(false)
      setModalRrpp(false)
      setBeneficio(null)
      setCobro(c)
    } catch (e) {
      // 502: Mercado Pago no respondio. Se reintenta con el mismo id.
      if (!(e instanceof RechazoCaja && e.status === 502)) idPendiente.current = null
      manejar(e, "No se pudo cobrar.")
      if (e instanceof RechazoCaja && e.status === 422) releer()
    } finally {
      setEnviando(false)
    }
  }

  async function cancelar() {
    if (!cobro) return
    setEnviando(true)
    setError(null)
    try {
      setCobro(await api.cancelar(cobro.id))
    } catch (e) {
      manejar(e, "No se pudo cancelar.")
    } finally {
      setEnviando(false)
    }
  }

  function nuevoCobro() {
    const aprobado = cobro?.estado === "approved"
    const eraMesa = cobro?.tipo === "table"
    setVueltoCobro(0)
    releer()
    setCobro(null)
    setError(null)
    setBeneficio(null)
    if (movil) {
      void cargarMesas()
      // La mesa recien vendida queda elegida para cobrarle sus pedidos.
      if (eraMesa && aprobado && ventaMesa && ventaMesa.mesa.nocheAbierta) setMesaActivaId(ventaMesa.mesa.id)
      setVentaMesa(null)
      setUsarInicio(true)
    }
    if (aprobado) {
      if (!eraMesa) setCarrito({})
      setPestana(movil ? "mesas" : "cobrar")
    }
    idPendiente.current = null
  }

  // Cajero Movil: tocar una mesa vendida (con la noche abierta) la elige para
  // el pedido; cualquier otra abre su ficha (reservar, vender, senar, cobrar
  // lo que falta o cancelar).
  function elegirMesa(m: MesaMovil) {
    setError(null)
    setErrorMesa(null)
    if (m.estado === "sold" && m.nocheAbierta) elegirParaPedido(m)
    else setMesaAVender(m)
  }
  function elegirParaPedido(m: MesaMovil) {
    setMesaAVender(null)
    setMesaActivaId(m.id)
    setUsarInicio(true)
    setPestana("cobrar")
  }
  async function accionMesa(hacer: () => Promise<MesaMovil[]>) {
    setEnviandoMesa(true)
    setErrorMesa(null)
    try {
      setMesas(await hacer())
      setMesaAVender(null)
    } catch (e) {
      if (e instanceof RechazoCaja) setErrorMesa(e.message)
      else manejar(e, "No se pudo guardar la reserva.")
    } finally {
      setEnviandoMesa(false)
    }
  }

  if (vencida) {
    return (
      <Pantalla>
        <Alert variant="destructive">
          <AlertTitle>Sesión vencida</AlertTitle>
          <AlertDescription>
            Tu sesión venció, o esta cuenta no es una Caja online o un Cajero Móvil activo con una caja asignada.
            Volvé a entrar.
          </AlertDescription>
        </Alert>
        <Button onClick={onSalir} className="min-h-11">
          Salir
        </Button>
      </Pantalla>
    )
  }

  if (!ctx) {
    return (
      <Pantalla>
        {errorCarga ? (
          <>
            <Alert variant="destructive">
              <AlertTitle>No se pudo cargar la caja</AlertTitle>
              <AlertDescription>{errorCarga}</AlertDescription>
            </Alert>
            <Button onClick={() => void cargar()} className="min-h-11">
              <RefreshCw /> Reintentar
            </Button>
            <Button variant="outline" onClick={onSalir} className="min-h-11">
              Salir
            </Button>
          </>
        ) : (
          <p className="text-center text-muted-foreground">Cargando…</p>
        )}
      </Pantalla>
    )
  }

  return (
    <div className="mx-auto flex min-h-svh w-full max-w-md flex-col fondo-noche text-foreground">
      <header className="flex items-center justify-between gap-2 border-b px-4 py-2">
        <div className="min-w-0">
          <p className="truncate font-semibold">
            {ctx.caja} · {ctx.barra}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {ctx.persona} · {ctx.club}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <ThemeToggle />
          <Button variant="ghost" size="icon" aria-label="Salir" onClick={onSalir} className="size-11">
            <LogOut />
          </Button>
        </div>
      </header>

      <main className="flex flex-1 flex-col gap-3 px-4 py-3 pb-40">
        {!ctx.noche_abierta &&
          (movil ? (
            <Alert>
              <AlertTitle>Todavía no se inició la noche</AlertTitle>
              <AlertDescription>
                Podés reservar, señar y vender mesas para la próxima noche. Los pedidos se cobran cuando el encargado
                la inicie.
              </AlertDescription>
            </Alert>
          ) : (
            <Alert variant="destructive">
              <AlertTitle>No hay una noche iniciada</AlertTitle>
              <AlertDescription>Sin noche no se puede cobrar. Pedile al encargado que la inicie.</AlertDescription>
            </Alert>
          ))}
        {!mpListo && (
          <Alert>
            <AlertTitle>Mercado Pago no está listo</AlertTitle>
            <AlertDescription>
              {!ctx.mercadopago.conectado
                ? "El club no conectó su cuenta de Mercado Pago."
                : "Esta caja no tiene su caja de Mercado Pago configurada."}{" "}
              Solo se puede cobrar en efectivo.
            </AlertDescription>
          </Alert>
        )}
        {ctx.mercadopago.prueba && <Badge variant="outline">Mercado Pago en modo prueba</Badge>}
        {error && !modalCobro && (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {movil && !cobro && pestana !== "mesas" && pestana !== "cobros" && (
          <div
            role="status"
            aria-label="Mesa del pedido"
            className="flex items-center gap-2 rounded-lg border-2 border-primary/40 bg-primary/10 p-2 text-sm"
          >
            <Armchair className="size-5 shrink-0" aria-hidden />
            {mesaActiva ? (
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">Pedido para {nombreMesa(mesaActiva)}</span>
                {Number(mesaActiva.inicio ?? 0) > 0 && (
                  <span className="text-xs tabular-nums">Saldo del inicio: {formatearMonto(saldoMesa ?? "0")}</span>
                )}
              </span>
            ) : (
              <span className="min-w-0 flex-1">Elegí una mesa vendida en Mesas para cobrarle un pedido.</span>
            )}
            <Button variant="outline" size="sm" onClick={() => setPestana("mesas")} className="min-h-10 shrink-0">
              {mesaActiva ? "Cambiar" : "Mesas"}
            </Button>
          </div>
        )}

        {pestana === "mesas" && !cobro && (
          <ListaMesas
            mesas={mesas}
            cargando={cargandoMesas}
            error={errorMesas}
            activa={mesaActivaId}
            onActualizar={() => void cargarMesas()}
            onElegir={elegirMesa}
          />
        )}

        {pestana !== "cobros" && cobro && (
          <PantallaCobro
            cobro={cobro}
            vuelto={vueltoCobro}
            enviando={enviando}
            onCancelar={cancelar}
            onNuevo={nuevoCobro}
          />
        )}

        {pestana === "cobrar" && !cobro && (
          <>
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Destacados">
              <BotonDestacado
                activo={vista === "combos"}
                titulo="Combos"
                detalle={String(combos.length)}
                Icono={Package}
                onClick={() => setVista((v) => (v === "combos" ? "todas" : "combos"))}
              />
              <BotonDestacado
                activo={vista === "promos"}
                titulo="Promociones"
                detalle={String(conPromo.length)}
                Icono={Tag}
                onClick={() => setVista((v) => (v === "promos" ? "todas" : "promos"))}
              />
            </div>

            <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1" role="group" aria-label="Categorías">
              {[
                { id: "todas", nombre: "Todas", vista: "todas" as Vista },
                ...categorias.map((k) => ({ ...k, vista: `cat:${k.id}` as Vista })),
              ].map((k) => (
                <Button
                  key={k.id}
                  size="sm"
                  variant={vista === k.vista ? "default" : "outline"}
                  aria-pressed={vista === k.vista}
                  onClick={() => setVista(k.vista)}
                  className="min-h-10 shrink-0 rounded-full"
                >
                  {k.nombre}
                </Button>
              ))}
            </div>

            <Input
              aria-label="Buscar producto"
              placeholder="Buscar producto"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              className="min-h-11"
            />

            <section aria-label={tituloVista} className="flex flex-col gap-1.5">
              <h2 className="text-sm font-semibold text-muted-foreground">
                {vista === "promos" ? "Promociones vigentes" : tituloVista}
              </h2>
              <GrillaProductos
                productos={visibles}
                etiqueta={tituloVista}
                carrito={carrito}
                promoDe={promoDe}
                onSumar={sumarUno}
                vacio={
                  vista === "combos"
                    ? "No hay combos."
                    : vista === "promos"
                      ? "No hay promociones vigentes en esta barra."
                      : "Sin productos."
                }
              />
            </section>
          </>
        )}

        {pestana === "carrito" && !cobro && (
          <section aria-label="Carrito" className="flex flex-col gap-3">
            <h2 className="flex items-center gap-2 font-semibold">
              <ShoppingCart className="size-4" /> Carrito
            </h2>
            {!cotizacion ? (
              <div className="flex flex-col items-center gap-3 rounded-lg border p-6 text-center">
                <p className="text-sm text-muted-foreground">
                  {cotizando ? "Calculando…" : "El carrito está vacío. Tocá los productos en Cobrar."}
                </p>
                {!cotizando && (
                  <Button variant="outline" onClick={() => setPestana("cobrar")} className="min-h-11">
                    Ver productos
                  </Button>
                )}
              </div>
            ) : (
              <>
                <ul className="flex flex-col divide-y rounded-lg border">
                  {cotizacion.lineas.map((l) => {
                    const foto = ctx.productos.find((p) => p.id === l.producto)?.foto ?? null
                    return (
                      <li key={l.producto} className="flex items-center gap-2 p-2 text-sm">
                        <div className="size-12 shrink-0 overflow-hidden rounded-md border">
                          <FotoProducto foto={foto} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium">{l.nombre}</p>
                          <p className="text-xs text-muted-foreground tabular-nums">
                            {formatearMonto(l.total)}
                            {l.promocion && (
                              <>
                                {" "}
                                · {l.promocion} (−{formatearMonto(l.descuento)})
                              </>
                            )}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <Button
                            size="icon"
                            variant="outline"
                            aria-label={`Quitar uno de ${l.nombre}`}
                            onClick={() => setCarrito((c) => sumar(c, l.producto, -1))}
                            className="size-11"
                          >
                            <Minus />
                          </Button>
                          <span className="w-6 text-center tabular-nums">{l.cantidad}</span>
                          <Button
                            size="icon"
                            variant="outline"
                            aria-label={`Sumar uno de ${l.nombre}`}
                            disabled={
                              quedan(
                                ctx.productos.find((p) => p.id === l.producto),
                                carrito[l.producto] ?? 0,
                              ) === 0
                            }
                            onClick={() => sumarUno(l.producto)}
                            className="size-11"
                          >
                            <Plus />
                          </Button>
                        </div>
                      </li>
                    )
                  })}
                </ul>
                <Button
                  variant="ghost"
                  onClick={() => setCarrito({})}
                  className="min-h-11 self-start text-muted-foreground"
                >
                  Vaciar carrito
                </Button>
              </>
            )}
          </section>
        )}

        {pestana === "cobros" && (
          <section aria-label="Cobros de la noche" className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">Cobros de la noche</h2>
              <Button variant="outline" size="sm" onClick={() => void cargarCobros()} className="min-h-11">
                <RefreshCw /> Actualizar
              </Button>
            </div>
            <ul className="flex flex-col divide-y rounded-lg border">
              {cobros.map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-2 p-3 text-sm">
                  <div className="min-w-0">
                    <p className="font-medium">
                      {formatearHora(c.creado)}{" "}
                      {c.mesa != null && <span>· Mesa {c.mesa} </span>}
                      {c.ticket && <span className="text-muted-foreground">· {c.ticket}</span>}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {c.tipo === "table"
                        ? "Cobro de la mesa"
                        : c.lineas.map((l) => `${l.cantidad} ${l.nombre}`).join(", ")}
                      {Number(c.inicio ?? 0) > 0 && ` · inicio ${formatearMonto(c.inicio!)}`}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className="tabular-nums">{formatearMonto(c.total)}</span>
                    <span className="flex gap-1">
                      {c.rrpp === "free" && <Badge variant="secondary">Free</Badge>}
                      {(c.rrpp === "percentage" || c.rrpp === "total") && <Badge variant="secondary">Descuento</Badge>}
                      <Badge variant={c.estado === "approved" ? "default" : "outline"}>{ETIQUETA_ESTADO[c.estado]}</Badge>
                    </span>
                  </div>
                </li>
              ))}
              {cobros.length === 0 && <li className="p-6 text-center text-muted-foreground">Sin cobros todavía.</li>}
            </ul>
          </section>
        )}
      </main>

      {cotizacion && ctx.rrpp && (
        <RrppDialog
          abierto={modalRrpp && !cobro}
          items={itemsDe(carrito)}
          totalLista={cotizacion.total}
          cotizar={api.cotizar}
          enviando={enviando}
          error={modalRrpp ? error : null}
          mantenerMs={mantenerMs}
          onCerrar={() => {
            setModalRrpp(false)
            setError(null)
          }}
          onSinDescuento={() => {
            setBeneficio(null)
            setModalRrpp(false)
            setError(null)
            setModalCobro(true)
          }}
          onContinuar={(rrpp, q) => {
            setBeneficio({ rrpp, cotizacion: q })
            setModalRrpp(false)
            setError(null)
            setModalCobro(true)
          }}
          onFree={(rrpp) => void cobrar(0, 0, rrpp)}
        />
      )}

      <MesaDialog
        mesa={mesaAVender}
        enviando={enviandoMesa}
        error={errorMesa}
        onCerrar={() => {
          setMesaAVender(null)
          setErrorMesa(null)
        }}
        onCobrar={(cliente, monto) => {
          if (!mesaAVender) return
          setVentaMesa({ mesa: mesaAVender, cliente, monto })
          setMesaAVender(null)
          setError(null)
          idPendiente.current = null
          setModalCobro(true)
        }}
        onReservar={(cliente, telefono) => {
          const m = mesaAVender
          if (m) void accionMesa(() => api.reservar(nuevoId(), m.id, cliente, telefono))
        }}
        onCancelarReserva={(motivo) => {
          const r = mesaAVender?.reserva
          if (r) void accionMesa(() => api.cancelarReserva(r, motivo))
        }}
        onPedido={() => mesaAVender && elegirParaPedido(mesaAVender)}
      />

      {totalModal && (
        <CobrarDialog
          // Otro total (beneficio RRPP, otra mesa) = el modal arranca de cero
          key={`${totalModal}|${ventaMesa?.mesa.id ?? ""}`}
          abierto={modalCobro && !cobro}
          total={totalModal}
          mpListo={mpListo}
          enviando={enviando}
          error={modalCobro ? error : null}
          mantenerMs={mantenerMs}
          onCerrar={() => {
            setModalCobro(false)
            setBeneficio(null)
            setVentaMesa(null)
            setError(null)
          }}
          onCobrar={(ef, v) => void cobrar(ef, v)}
        />
      )}

      <div className="fixed inset-x-0 bottom-0 mx-auto w-full max-w-md bg-background">
        {pestana !== "cobros" && pestana !== "mesas" && !cobro && unidades > 0 && (
          <div aria-label="Total y cobro" role="region" className="flex flex-col gap-1 border-t px-4 py-2">
            {movil && mesaActiva && Number(saldoMesa ?? 0) > 0 && (
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  aria-label="Usar el inicio de consumición"
                  checked={usarInicio}
                  onChange={(e) => setUsarInicio(e.target.checked)}
                  className="size-5 accent-primary"
                />
                <span className="flex-1">Usar el inicio de consumición</span>
                {usarInicio && cotizacion && (
                  <span className="tabular-nums text-primary">−{formatearMonto(deCentavos(inicio.inicio))}</span>
                )}
              </label>
            )}
            {movil ? (
              <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-muted-foreground">
                    {mesaActiva && inicio.inicio > 0 && cotizacion
                      ? `Total ${formatearMonto(cotizacion.total)} · a pagar`
                      : "Total"}
                  </p>
                  <p className="numero-display truncate text-2xl font-bold" data-testid="total">
                    {cotizando || !cotizacion ? "…" : formatearMonto(deCentavos(inicio.aPagar))}
                  </p>
                </div>
                {cotizacion && inicio.aPagar === 0 && mesaActiva ? (
                  <div className="w-44 shrink-0">
                    <BotonMantener
                      ms={mantenerMs}
                      onConfirmar={() => void cobrar(0, 0)}
                      disabled={enviando || cotizando || !ctx.noche_abierta}
                      cargando={enviando}
                    >
                      Cobrar con el inicio
                    </BotonMantener>
                  </div>
                ) : (
                  <Button
                    onClick={() => {
                      setError(null)
                      setVentaMesa(null)
                      setModalCobro(true)
                    }}
                    disabled={enviando || cotizando || !cotizacion || !ctx.noche_abierta || !mesaActiva}
                    className="min-h-12 shrink-0 px-6 text-base"
                  >
                    <Wallet />
                    Cobrar
                  </Button>
                )}
              </div>
            ) : (
            <div className="flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-xs text-muted-foreground">Total</p>
                <p className="numero-display truncate text-2xl font-bold" data-testid="total">
                  {cotizando || !cotizacion ? "…" : formatearMonto(cotizacion.total)}
                </p>
              </div>
              <Button
                onClick={() => {
                  setError(null)
                  if (ctx.rrpp) setModalRrpp(true)
                  else setModalCobro(true)
                }}
                disabled={enviando || cotizando || !cotizacion || !ctx.noche_abierta}
                className="min-h-12 shrink-0 px-6 text-base"
              >
                <Wallet />
                Cobrar
              </Button>
            </div>
            )}
          </div>
        )}
        <nav aria-label="Secciones" className={movil ? "grid grid-cols-4 border-t" : "grid grid-cols-3 border-t"}>
          {(
            [
              ...(movil ? ([["mesas", "Mesas", Armchair]] as const) : []),
              ["cobrar", movil ? "Pedido" : "Cobrar", QrCode],
              ["carrito", "Carrito", ShoppingCart],
              ["cobros", "Cobros", History],
            ] as const
          ).map(([id, nombre, Icono]) => (
            <button
              key={id}
              type="button"
              aria-current={pestana === id ? "page" : undefined}
              onClick={() => setPestana(id)}
              className={
                "relative flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs " +
                (pestana === id ? "text-primary" : "text-muted-foreground")
              }
            >
              <Icono className="size-5" />
              {nombre}
              {id === "carrito" && unidades > 0 && (
                <span className="absolute top-1.5 left-1/2 ml-2 min-w-5 rounded-full bg-primary px-1 text-[10px] leading-5 font-semibold text-primary-foreground tabular-nums">
                  {unidades}
                </span>
              )}
            </button>
          ))}
        </nav>
      </div>
    </div>
  )
}

// Boton de arriba (Combos / Promociones) con la cantidad.
function BotonDestacado({
  activo,
  titulo,
  detalle,
  Icono,
  onClick,
}: {
  activo: boolean
  titulo: string
  detalle: string
  Icono: typeof Package
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-pressed={activo}
      onClick={onClick}
      className={
        "flex min-h-11 items-center gap-2 rounded-lg border-2 px-3 py-1.5 text-left transition-colors " +
        (activo
          ? "border-primary bg-primary text-primary-foreground"
          : "border-primary/40 bg-primary/10 hover:bg-primary/15")
      }
    >
      <Icono className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 truncate text-sm font-semibold">{titulo}</span>
      <span
        className={
          "shrink-0 rounded-full px-1.5 text-xs tabular-nums " +
          (activo ? "bg-primary-foreground/20" : "bg-background text-muted-foreground")
        }
      >
        {detalle}
      </span>
    </button>
  )
}

// Grilla de 3 columnas con foto, nombre, precio, promocion y cuantos hay en
// el carrito.
function GrillaProductos({
  productos,
  etiqueta,
  carrito,
  promoDe,
  onSumar,
  vacio = "Sin productos.",
}: {
  productos: ProductoCaja[]
  etiqueta: string
  carrito: Carrito
  promoDe: Map<string, PromocionCaja>
  onSumar: (id: string) => void
  vacio?: string
}) {
  if (productos.length === 0) return <p className="py-6 text-center text-sm text-muted-foreground">{vacio}</p>
  return (
    <ul className="grid grid-cols-3 gap-1.5" aria-label={etiqueta}>
      {productos.map((p) => {
        const n = carrito[p.id] ?? 0
        const promo = promoDe.get(p.id)
        const libres = quedan(p, n)
        const agotado = p.stock !== null && p.stock <= 0
        return (
          <li key={p.id}>
            <button
              type="button"
              onClick={() => onSumar(p.id)}
              disabled={libres === 0}
              aria-label={`${p.nombre}, ${formatearMonto(p.precio)}${promo ? `, ${etiquetaPromo(promo)}` : ""}${
                n > 0 ? `, ${n} en el carrito` : ""
              }${agotado ? ", sin stock" : p.stock !== null ? `, quedan ${p.stock}` : ""}`}
              className={
                "relative flex w-full flex-col overflow-hidden rounded-lg border text-left disabled:cursor-not-allowed " +
                (n > 0 ? "border-primary ring-2 ring-primary" : "hover:bg-muted") +
                (agotado ? " opacity-50" : "")
              }
            >
              <FotoProducto foto={p.foto} />
              {promo && (
                <Badge variant="destructive" className="absolute top-1 left-1 px-1 text-[10px] leading-4">
                  {etiquetaPromo(promo)}
                </Badge>
              )}
              {n > 0 && (
                <Badge className="absolute top-1 right-1 min-w-6 justify-center px-1 text-xs tabular-nums">{n}</Badge>
              )}
              <span className="flex flex-col gap-0.5 px-1.5 py-1">
                <span className="line-clamp-2 text-xs leading-tight font-medium">{p.nombre}</span>
                <span className="numero-display text-sm font-semibold text-foreground/85">{formatearMonto(p.precio)}</span>
                {p.stock !== null && (
                  <span
                    className={
                      "text-[11px] leading-tight tabular-nums " +
                      (agotado
                        ? "font-semibold text-destructive"
                        : libres === 0
                          ? "text-destructive"
                          : "text-muted-foreground")
                    }
                  >
                    {agotado ? "Sin stock" : `Quedan ${p.stock}`}
                  </span>
                )}
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

// Foto del producto (bucket publico product-images; archivo 14). Sin foto,
// o si no carga, un icono. Cuadrada para que la grilla quede pareja.
function FotoProducto({ foto }: { foto: string | null }) {
  const [rota, setRota] = useState(false)
  if (!foto || rota) {
    return (
      <span className="flex aspect-square w-full items-center justify-center bg-muted text-muted-foreground">
        <ImageOff className="size-5" aria-hidden />
      </span>
    )
  }
  return (
    <img
      src={foto}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setRota(true)}
      className="aspect-square w-full bg-muted object-cover"
    />
  )
}

function Pantalla({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto flex min-h-svh w-full max-w-md flex-col justify-center gap-3 fondo-noche p-4 text-foreground">
      {children}
    </div>
  )
}

function PantallaCobro({
  cobro,
  vuelto,
  enviando,
  onCancelar,
  onNuevo,
}: {
  cobro: Cobro
  vuelto: number
  enviando: boolean
  onCancelar: () => void
  onNuevo: () => void
}) {
  const mixto = Number(cobro.efectivo) > 0 && Number(cobro.mercadopago) > 0
  if (cobro.estado === "pending") {
    return (
      <section aria-label="Cobro con QR" className="flex flex-col items-center gap-3 rounded-lg border p-4 text-center">
        <p className="text-sm text-muted-foreground">Escaneá con la app de Mercado Pago o de tu banco</p>
        <p className="text-3xl font-bold tabular-nums">{formatearMonto(cobro.mercadopago)}</p>
        {mixto && (
          <p className="text-sm">
            + {formatearMonto(cobro.efectivo)} en efectivo (total {formatearMonto(cobro.total)})
          </p>
        )}
        {cobro.qr ? (
          <QrPago texto={cobro.qr} etiqueta={`QR de Mercado Pago por ${formatearMonto(cobro.mercadopago)}`} />
        ) : (
          <p className="text-sm text-muted-foreground">
            El QR está en la caja de Mercado Pago de esta barra (QR impreso).
          </p>
        )}
        <p className="text-sm text-muted-foreground" role="status">
          Esperando pago… vence a las {formatearHora(cobro.vence)}
        </p>
        <Button variant="outline" onClick={onCancelar} disabled={enviando} className="min-h-11 w-full">
          Cancelar cobro
        </Button>
      </section>
    )
  }
  if (cobro.estado === "approved") {
    return (
      <section
        aria-label="Cobro aprobado"
        className="flex flex-col items-center gap-3 rounded-lg border border-green-600 bg-green-600/10 p-4 text-center"
      >
        {cobro.rrpp === "free" ? (
          <Gift className="size-12 text-green-600" />
        ) : (
          <CheckCircle2 className="size-12 text-green-600" />
        )}
        <p className="text-2xl font-bold">
          {cobro.tipo === "table"
            ? `Mesa ${cobro.mesa ?? ""} · cobrado`
            : cobro.mesa != null
              ? `Pagado · Mesa ${cobro.mesa}`
              : cobro.rrpp === "free"
                ? "Free · Entregá"
                : "Pagado · Entregá"}
        </p>
        {cobro.mesa != null && cobro.tipo !== "table" && (
          <p className="text-sm">El pedido le llega a la barra (Pedidos lo entrega).</p>
        )}
        {Number(cobro.inicio ?? 0) > 0 && (
          <p className="text-sm tabular-nums">Del inicio de consumición: {formatearMonto(cobro.inicio!)}</p>
        )}
        <p className="tabular-nums">
          {formatearMonto(cobro.total)}
          {cobro.ticket && <span className="text-muted-foreground"> · {cobro.ticket}</span>}
        </p>
        {mixto && <p className="text-sm">Cobrá {formatearMonto(cobro.efectivo)} en efectivo.</p>}
        {!mixto && cobro.mesa != null && Number(cobro.efectivo) > 0 && (
          <p className="text-sm">Cobrá {formatearMonto(cobro.efectivo)} en efectivo.</p>
        )}
        {vuelto > 0 && (
          <p className="text-xl font-semibold tabular-nums" aria-label={`Vuelto ${formatearMonto(deCentavos(vuelto))}`}>
            Vuelto {formatearMonto(deCentavos(vuelto))}
          </p>
        )}
        <ul className="text-sm">
          {cobro.lineas.map((l, i) => (
            <li key={i}>
              {l.cantidad} × {l.nombre}
            </li>
          ))}
        </ul>
        {cobro.pagoTardio && <Badge variant="outline">Pago tardío (se había cancelado)</Badge>}
        <Button onClick={onNuevo} className="min-h-12 w-full text-base">
          {cobro.tipo === "table" ? "Volver a las mesas" : "Nuevo cobro"}
        </Button>
      </section>
    )
  }
  const mensaje =
    cobro.estado === "amount_mismatch"
      ? "Mercado Pago informó un monto distinto. No entregues: avisá al encargado."
      : cobro.estado === "expired"
        ? "El QR venció sin pago. No entregues."
        : "Cobro cancelado. No entregues."
  return (
    <section
      aria-label="Cobro sin pagar"
      className="flex flex-col items-center gap-3 rounded-lg border p-4 text-center"
    >
      <XCircle className="size-12 text-destructive" />
      <p className="text-xl font-semibold">{ETIQUETA_ESTADO[cobro.estado]}</p>
      <p className="text-sm">{mensaje}</p>
      <Button onClick={onNuevo} className="min-h-12 w-full">
        Volver al carrito
      </Button>
    </section>
  )
}
