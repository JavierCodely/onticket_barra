// Mesas (archivo 37): el plano del club por pisos y la venta de mesas por
// noche. Diseño: pisos, contorno, sectores con color, mesas (con su precio
// e inicio de consumición), escenario, DJ, baños, barra, entrada y
// escalera. Venta de mesas: las vende el Cajero Móvil (archivo 38); acá se
// ve quién la vendió, con qué caja y cuánto del inicio se usó, y se cancela.
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react"
import type { SupabaseClient } from "@supabase/supabase-js"
import { Layers, Plus, Trash2 } from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { Noche } from "@/lib/datos"
import { formatearHora, formatearMonto } from "@/lib/formato"
import { limpiarNumero } from "@/lib/numeros"
import { nombreElemento, type Elemento, type Piso, type Plano, type Sector } from "@/lib/plano"
import {
  cancelarVentaMesa,
  crearPiso,
  darDeBajaPiso,
  guardarPlano,
  leerContenido,
  listarPisos,
  listarVentasMesa,
  reservarMesa,
  type EstadoReserva,
  type VentaMesa,
} from "@/lib/plano-datos"
import { EditorPlano } from "./plano/EditorPlano"
import { LienzoPlano } from "./plano/LienzoPlano"

type Props = {
  client: SupabaseClient
  clubId: string
  nocheAbierta: Noche | null
}

type Contenido = Awaited<ReturnType<typeof leerContenido>>

export function MesasPage({ client, clubId, nocheAbierta }: Props) {
  const [pisos, setPisos] = useState<Piso[]>([])
  const [contenido, setContenido] = useState<Contenido>({ sectores: [], elementos: [] })
  const [pisoId, setPisoId] = useState<string | null>(null)
  const [modo, setModo] = useState<"diseno" | "noche">("diseno")
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [pendientes, setPendientes] = useState(false)
  const [nuevoPiso, setNuevoPiso] = useState(false)
  const [bajaPiso, setBajaPiso] = useState(false)
  const [avisoPlano, setAvisoPlano] = useState<string | null>(null)

  const cargar = useCallback(async () => {
    setCargando(true)
    setError(null)
    try {
      const [p, c] = await Promise.all([listarPisos(client, clubId), leerContenido(client, clubId)])
      setPisos(p)
      setContenido(c)
      setPisoId((actual) => (actual && p.some((x) => x.id === actual) ? actual : (p[0]?.id ?? null)))
    } catch {
      setError("No se pudo cargar el plano. Si es la primera vez, falta aplicar el archivo 37 en la base.")
    } finally {
      setCargando(false)
    }
  }, [client, clubId])

  useEffect(() => {
    void cargar()
  }, [cargar])

  const piso = pisos.find((p) => p.id === pisoId) ?? null
  const plano: Plano | null = useMemo(() => {
    if (!piso) return null
    return {
      name: piso.name,
      width: piso.width,
      height: piso.height,
      outline: piso.outline,
      sectors: contenido.sectores.filter((s) => s.floor_id === piso.id).map(({ floor_id: _f, ...s }) => s as Sector),
      items: contenido.elementos.filter((e) => e.floor_id === piso.id).map(({ floor_id: _f, ...e }) => e as Elemento),
    }
  }, [piso, contenido])
  const numerosOtrosPisos = useMemo(
    () =>
      contenido.elementos
        .filter((e) => e.floor_id !== pisoId && e.kind === "table" && e.table_number != null)
        .map((e) => e.table_number as number),
    [contenido, pisoId],
  )

  const guardar = async (nuevo: Plano) => {
    if (!piso) return
    const revision = await guardarPlano(client, piso.id, piso.revision, nuevo)
    // Se vuelve a leer: la base calcula el sector de cada elemento.
    const [p, c] = await Promise.all([listarPisos(client, clubId), leerContenido(client, clubId)])
    setAvisoPlano("Plano guardado.")
    setPisos(p.map((x) => (x.id === piso.id ? { ...x, revision } : x)))
    setContenido(c)
  }

  const cambiarDe = (accion: () => void) => {
    if (pendientes) {
      setError("Guardá o descartá los cambios del plano antes de cambiar de piso o de modo.")
      return
    }
    setError(null)
    setAvisoPlano(null)
    accion()
  }

  return (
    <div className="flex w-full max-w-7xl min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Mesas</h1>
          <p className="text-sm text-muted-foreground">
            Dibujá el lugar por pisos, separalo en sectores y ubicá las mesas, el escenario, el DJ y los baños.
          </p>
        </div>
        <div className="flex rounded-lg border border-border p-1" role="group" aria-label="Modo">
          <Button
            type="button"
            size="sm"
            className="h-11"
            variant={modo === "diseno" ? "secondary" : "ghost"}
            aria-pressed={modo === "diseno"}
            onClick={() => cambiarDe(() => setModo("diseno"))}
          >
            Diseño
          </Button>
          <Button
            type="button"
            size="sm"
            className="h-11"
            variant={modo === "noche" ? "secondary" : "ghost"}
            aria-pressed={modo === "noche"}
            onClick={() => cambiarDe(() => setModo("noche"))}
          >
            Venta de mesas
          </Button>
        </div>
      </div>

      {error && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {cargando ? (
        <p className="text-sm text-muted-foreground">Cargando...</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Pisos">
            <Layers className="size-4 text-muted-foreground" aria-hidden="true" />
            {pisos.map((p) => (
              <Button
                key={p.id}
                type="button"
                role="tab"
                aria-selected={p.id === pisoId}
                size="sm"
                className="h-11"
                variant={p.id === pisoId ? "default" : "outline"}
                onClick={() => p.id !== pisoId && cambiarDe(() => setPisoId(p.id))}
              >
                {p.name}
              </Button>
            ))}
            {modo === "diseno" && (
              <>
                <Button type="button" size="sm" variant="ghost" className="h-11" onClick={() => cambiarDe(() => setNuevoPiso(true))}>
                  <Plus /> Nuevo piso
                </Button>
                {piso && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-11 text-destructive"
                    onClick={() => setBajaPiso(true)}
                  >
                    <Trash2 /> Dar de baja este piso
                  </Button>
                )}
              </>
            )}
          </div>

          {!piso || !plano ? (
            <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-border p-6">
              <p className="text-sm text-muted-foreground">
                Todavía no hay pisos. Creá el primero (por ejemplo «Planta baja») y empezá a dibujar.
              </p>
              <Button type="button" className="h-11" onClick={() => setNuevoPiso(true)}>
                <Plus /> Crear el primer piso
              </Button>
            </div>
          ) : modo === "diseno" ? (
            <EditorPlano
              key={`${piso.id}:${piso.revision}`}
              inicial={plano}
              numerosOtrosPisos={numerosOtrosPisos}
              onGuardar={guardar}
              onPendientes={setPendientes}
              avisoInicial={avisoPlano}
            />
          ) : (
            <VentaDeMesas client={client} clubId={clubId} noche={nocheAbierta} plano={plano} />
          )}
        </>
      )}

      <NuevoPisoDialog
        abierto={nuevoPiso}
        onCerrar={() => setNuevoPiso(false)}
        onCrear={async (v) => {
          const creado = await crearPiso(client, clubId, { ...v, sort_order: pisos.length })
          setPisos((prev) => [...prev, creado])
          setPisoId(creado.id)
          setModo("diseno")
          setNuevoPiso(false)
        }}
      />

      <Dialog open={bajaPiso} onOpenChange={(v) => !v && setBajaPiso(false)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>¿Dar de baja «{piso?.name}»?</DialogTitle>
            <DialogDescription>
              Se quitan el piso, sus sectores y sus mesas. Las ventas de mesas de noches anteriores se conservan. No se
              puede si hay mesas vendidas en la noche en curso.
            </DialogDescription>
          </DialogHeader>
          <BajaPiso
            onConfirmar={async () => {
              if (!piso) return
              await darDeBajaPiso(client, piso.id)
              setBajaPiso(false)
              setPendientes(false)
              await cargar()
            }}
            onCancelar={() => setBajaPiso(false)}
          />
        </DialogContent>
      </Dialog>
    </div>
  )
}

function BajaPiso({ onConfirmar, onCancelar }: { onConfirmar: () => Promise<void>; onCancelar: () => void }) {
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  return (
    <div className="flex flex-col gap-3">
      {error && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" className="h-11" onClick={onCancelar}>
          Volver
        </Button>
        <Button
          type="button"
          variant="destructive"
          className="h-11"
          disabled={enviando}
          onClick={async () => {
            setEnviando(true)
            setError(null)
            try {
              await onConfirmar()
            } catch (e) {
              setError(e instanceof Error ? e.message : "No se pudo dar de baja el piso.")
            } finally {
              setEnviando(false)
            }
          }}
        >
          Dar de baja
        </Button>
      </div>
    </div>
  )
}

function NuevoPisoDialog({
  abierto,
  onCerrar,
  onCrear,
}: {
  abierto: boolean
  onCerrar: () => void
  onCrear: (v: { name: string; width: number; height: number }) => Promise<void>
}) {
  const [nombre, setNombre] = useState("")
  const [ancho, setAncho] = useState("40")
  const [largo, setLargo] = useState("25")
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)

  useEffect(() => {
    if (abierto) {
      setNombre("")
      setAncho("40")
      setLargo("25")
      setError(null)
    }
  }, [abierto])

  const enviar = async (ev: FormEvent) => {
    ev.preventDefault()
    const w = Number(ancho)
    const h = Number(largo)
    if (!nombre.trim()) return setError("Escribí el nombre del piso.")
    if (!(w >= 5 && w <= 500 && h >= 5 && h <= 500)) return setError("El tamaño va de 5 a 500 metros por lado.")
    setEnviando(true)
    setError(null)
    try {
      await onCrear({ name: nombre.trim(), width: w, height: h })
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo crear el piso.")
    } finally {
      setEnviando(false)
    }
  }

  return (
    <Dialog open={abierto} onOpenChange={(v) => !v && onCerrar()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Nuevo piso</DialogTitle>
          <DialogDescription>El tamaño es el del rectángulo de dibujo; después podés marcar el contorno real.</DialogDescription>
        </DialogHeader>
        <form className="flex flex-col gap-3" onSubmit={enviar}>
          <div className="flex flex-col gap-1">
            <Label htmlFor="nuevo-piso-nombre">Nombre</Label>
            <Input id="nuevo-piso-nombre" className="h-11" maxLength={60} value={nombre} onChange={(e) => setNombre(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor="nuevo-piso-ancho">Ancho (m)</Label>
              <Input id="nuevo-piso-ancho" className="h-11" inputMode="numeric" value={ancho} onChange={(e) => setAncho(limpiarNumero(e.target.value, "entero"))} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="nuevo-piso-largo">Largo (m)</Label>
              <Input id="nuevo-piso-largo" className="h-11" inputMode="numeric" value={largo} onChange={(e) => setLargo(limpiarNumero(e.target.value, "entero"))} />
            </div>
          </div>
          {error && (
            <Alert variant="destructive" role="alert">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" className="h-11" onClick={onCerrar}>
              Cancelar
            </Button>
            <Button type="submit" className="h-11" disabled={enviando}>
              {enviando ? "Creando..." : "Crear piso"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ---- Venta de mesas: reservas y ventas de la noche (o de la proxima) --------
const ETIQUETA_RESERVA: Record<EstadoReserva, string> = { reserved: "Reservada", deposit: "Señada", sold: "Vendida" }

function VentaDeMesas({
  client,
  clubId,
  noche,
  plano,
}: {
  client: SupabaseClient
  clubId: string
  noche: Noche | null
  plano: Plano
}) {
  const [ventas, setVentas] = useState<VentaMesa[]>([])
  const [mesaId, setMesaId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const cargar = useCallback(async () => {
    setError(null)
    try {
      setVentas(await listarVentasMesa(client, clubId, noche?.id ?? null))
    } catch {
      setError("No se pudieron cargar las reservas de mesas.")
    }
  }, [client, clubId, noche])

  useEffect(() => {
    void cargar()
  }, [cargar])

  const vigentes = useMemo(
    () => new Map(ventas.filter((v) => !v.cancelled_at && !v.expired_at).map((v) => [v.item_id, v])),
    [ventas],
  )
  const mesas = plano.items.filter((i) => i.kind === "table").sort((a, b) => (a.table_number ?? 0) - (b.table_number ?? 0))
  const mesa = mesas.find((m) => m.id === mesaId) ?? null
  const canceladasConCobro = ventas.filter(
    (v) => v.cancelled_at && Number(v.paid_amount) > 0 && mesas.some((m) => m.id === v.item_id),
  )
  const reemplazar = (v: VentaMesa) => setVentas((prev) => [v, ...prev.filter((x) => x.id !== v.id)])

  return (
    <div className="flex flex-col gap-3">
      {!noche && (
        <Alert>
          <AlertDescription>
            No hay una noche en curso: lo que se reserva o se cobra ahora es para la próxima noche. Al iniciarla, sus
            cobros pasan a esa noche; al pararla, las reservas sin pagar entero vencen y las mesas quedan libres.
          </AlertDescription>
        </Alert>
      )}
      <Alert>
        <AlertDescription>
          Las mesas las cobra el Cajero Móvil desde su celular (venta entera o seña), al precio y con el inicio de
          consumición que cargás en Diseño. Acá podés reservar una mesa sin cobrar, ver quién la vendió y cuánto del
          inicio usaron, y cancelar.
        </AlertDescription>
      </Alert>
      {error && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
        <span className="flex items-center gap-1" aria-hidden="true">
          <span className="size-3 rounded-full border border-muted-foreground" /> Libre
        </span>
        <span className="flex items-center gap-1" aria-hidden="true">
          <span className="size-3 rounded-full bg-primary" /> Reservada, señada o vendida
        </span>
        <Button variant="outline" size="sm" className="ml-auto h-11" onClick={() => void cargar()}>
          Actualizar
        </Button>
      </div>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_320px]">
        <LienzoPlano
          plano={plano}
          editable={false}
          seleccion={mesaId ? { tipo: "item", id: mesaId } : null}
          onSeleccionar={() => undefined}
          onTocarElemento={(e) => e.kind === "table" && setMesaId(e.id)}
          estiloMesa={(e) => {
            const v = vigentes.get(e.id)
            return v
              ? {
                  vendida: true,
                  detalle:
                    v.status !== "sold"
                      ? ETIQUETA_RESERVA[v.status]
                      : Number(v.consumption_amount) > 0
                        ? `Saldo ${formatearMonto(v.consumption_left)}`
                        : "Vendida",
                }
              : { vendida: false }
          }}
        />
        <aside className="flex min-w-0 flex-col gap-3 rounded-lg border border-border p-3" aria-label="Mesa elegida">
          {mesa ? (
            <MesaElegida
              key={mesa.id}
              mesa={mesa}
              venta={vigentes.get(mesa.id) ?? null}
              onReservar={async (cliente, telefono) => reemplazar(await reservarMesa(client, clubId, mesa.id, cliente, telefono))}
              onCancelar={async (ventaId, motivo) => reemplazar(await cancelarVentaMesa(client, ventaId, motivo))}
            />
          ) : (
            <p className="text-sm text-muted-foreground">Tocá una mesa del plano o de la lista para ver su reserva.</p>
          )}
          <div className="flex flex-col gap-1 border-t border-border pt-3">
            <h3 className="text-sm font-semibold">Mesas de este piso</h3>
            {mesas.length === 0 ? (
              <p className="text-xs text-muted-foreground">Este piso no tiene mesas. Agregalas en Diseño.</p>
            ) : (
              <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto" aria-label="Mesas del piso">
                {mesas.map((m) => {
                  const v = vigentes.get(m.id)
                  return (
                    <li key={m.id}>
                      <button
                        type="button"
                        aria-pressed={m.id === mesaId}
                        className="flex min-h-11 w-full items-center justify-between gap-2 rounded-md px-2 text-left text-sm hover:bg-muted aria-pressed:bg-muted"
                        onClick={() => setMesaId(m.id)}
                      >
                        <span className="truncate">{nombreElemento(m)}</span>
                        {v ? (
                          <Badge variant={v.status === "sold" ? "default" : "secondary"}>{ETIQUETA_RESERVA[v.status]}</Badge>
                        ) : m.price ? (
                          <Badge variant="outline">Libre · {formatearMonto(m.price)}</Badge>
                        ) : (
                          <Badge variant="outline">Sin precio</Badge>
                        )}
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
          {canceladasConCobro.length > 0 && (
            <div className="flex flex-col gap-1 border-t border-border pt-3 text-sm">
              <h3 className="font-semibold">Canceladas con plata cobrada</h3>
              <ul className="flex flex-col gap-1" aria-label="Ventas de mesa canceladas">
                {canceladasConCobro.map((v) => (
                  <li key={v.id} className="text-xs">
                    Mesa {v.table_number}
                    {v.ticket_number ? ` · ${v.ticket_number}` : ""} · {formatearMonto(v.paid_amount)} — {v.cancel_reason}
                    <span className="block text-destructive">La venta queda cobrada: devolvé la plata.</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </div>
    </div>
  )
}

function MesaElegida({
  mesa,
  venta,
  onReservar,
  onCancelar,
}: {
  mesa: Elemento
  venta: VentaMesa | null
  onReservar: (cliente: string, telefono: string | null) => Promise<void>
  onCancelar: (ventaId: string, motivo: string) => Promise<void>
}) {
  const [motivo, setMotivo] = useState("")
  const [cliente, setCliente] = useState("")
  const [telefono, setTelefono] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)

  const titulo = (
    <h3 className="font-semibold">
      {nombreElemento(mesa)}
      {mesa.seats ? ` · ${mesa.seats} lugares` : ""}
    </h3>
  )
  const enviar = (accion: () => Promise<void>) => {
    setEnviando(true)
    setError(null)
    accion()
      .catch((e) => setError(e instanceof Error ? e.message : "No se pudo guardar."))
      .finally(() => setEnviando(false))
  }
  const mensajeError = error && (
    <Alert variant="destructive" role="alert">
      <AlertDescription>{error}</AlertDescription>
    </Alert>
  )

  if (!venta) {
    return (
      <div className="flex flex-col gap-2 text-sm">
        {titulo}
        <p className="text-muted-foreground">
          {mesa.price
            ? `Libre. Precio ${formatearMonto(mesa.price)}${
                mesa.consumption_amount ? `, inicio de consumición ${formatearMonto(mesa.consumption_amount)}` : ""
              }. La cobra el Cajero Móvil.`
            : "Sin precio: cargalo en Diseño para que se pueda reservar y vender."}
        </p>
        {mesa.price && (
          <form
            className="flex flex-col gap-2 border-t border-border pt-2"
            onSubmit={(ev) => {
              ev.preventDefault()
              if (!cliente.trim()) return setError("Escribí el nombre del cliente.")
              enviar(() => onReservar(cliente, telefono || null))
            }}
          >
            <Label htmlFor="mesa-cliente">Cliente</Label>
            <Input id="mesa-cliente" className="h-11" maxLength={80} value={cliente} onChange={(e) => setCliente(e.target.value)} />
            <Label htmlFor="mesa-telefono">Teléfono (opcional)</Label>
            <Input
              id="mesa-telefono"
              className="h-11"
              inputMode="tel"
              maxLength={30}
              value={telefono}
              onChange={(e) => setTelefono(e.target.value.replace(/[^0-9+() -]/g, ""))}
            />
            <Button type="submit" className="h-11" disabled={enviando}>
              Reservar sin cobrar
            </Button>
          </form>
        )}
        {mensajeError}
      </div>
    )
  }

  const falta = Math.max(Number(venta.price) - Number(venta.paid_amount), 0).toFixed(2)
  return (
    <div className="flex flex-col gap-2 text-sm">
      {titulo}
      <Badge className="w-fit" variant={venta.status === "sold" ? "default" : "secondary"}>
        {ETIQUETA_RESERVA[venta.status]} a las {formatearHora(venta.created_at)}
      </Badge>
      <dl className="grid grid-cols-2 gap-x-2 gap-y-1">
        <dt className="text-muted-foreground">Precio</dt>
        <dd className="numero-display text-right">{formatearMonto(venta.price)}</dd>
        {venta.status !== "sold" && (
          <>
            <dt className="text-muted-foreground">Cobrado</dt>
            <dd className="text-right">{formatearMonto(venta.paid_amount)}</dd>
            <dt className="text-muted-foreground">Falta</dt>
            <dd className="text-right font-semibold">{formatearMonto(falta)}</dd>
          </>
        )}
        <dt className="text-muted-foreground">Inicio de consumición</dt>
        <dd className="text-right">{Number(venta.consumption_amount) > 0 ? formatearMonto(venta.consumption_amount) : "Sin inicio"}</dd>
        {venta.status === "sold" && Number(venta.consumption_amount) > 0 && (
          <>
            <dt className="text-muted-foreground">Usado</dt>
            <dd className="text-right">{formatearMonto(venta.consumption_used)}</dd>
            <dt className="text-muted-foreground">Le queda</dt>
            <dd className="text-right font-semibold">{formatearMonto(venta.consumption_left)}</dd>
          </>
        )}
        <dt className="text-muted-foreground">{venta.status === "reserved" ? "Reservó" : "Vendió"}</dt>
        <dd className="truncate text-right">{venta.sold_by_name}</dd>
        {venta.cash_register_name && (
          <>
            <dt className="text-muted-foreground">Caja</dt>
            <dd className="truncate text-right">
              {venta.cash_register_name}
              {venta.ticket_number ? ` · ${venta.ticket_number}` : ""}
            </dd>
          </>
        )}
        {venta.customer_name && (
          <>
            <dt className="text-muted-foreground">Cliente</dt>
            <dd className="truncate text-right">{venta.customer_name}</dd>
          </>
        )}
        {venta.customer_phone && (
          <>
            <dt className="text-muted-foreground">Teléfono</dt>
            <dd className="truncate text-right">{venta.customer_phone}</dd>
          </>
        )}
      </dl>
      <form
        className="flex flex-col gap-2 border-t border-border pt-2"
        onSubmit={(ev) => {
          ev.preventDefault()
          if (!motivo.trim()) return setError("Escribí el motivo de la cancelación.")
          enviar(() => onCancelar(venta.id, motivo))
        }}
      >
        <Label htmlFor="mesa-motivo">Motivo para cancelar</Label>
        <Input id="mesa-motivo" className="h-11" maxLength={200} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
        <p className="text-xs text-muted-foreground">
          {Number(venta.paid_amount) > 0
            ? "Lo cobrado queda en Ventas y se marca para devolver la plata. La mesa queda libre."
            : "Todavía no se cobró nada: la mesa queda libre."}
        </p>
        <Button type="submit" variant="destructive" className="h-11" disabled={enviando}>
          {venta.status === "sold" ? "Cancelar la venta" : "Cancelar la reserva"}
        </Button>
      </form>
      {mensajeError}
    </div>
  )
}
