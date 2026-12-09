// Cajero Movil (archivo 38): las mesas del plano con su precio e inicio de
// consumicion (los carga el administrador en Mesas) y su reserva en la noche
// abierta, o para la proxima noche si todavia no se inicio.
//   Libre     se reserva sin cobrar, se sena (una parte) o se vende entera.
//   Reservada sin cobrar: se cobra (todo o una parte), se le toman pedidos
//             con la noche iniciada o se cancela con motivo.
//   Senada    con una parte cobrada: se cobra lo que falta.
//   Vendida   pagada entera: se elige para cobrarle pedidos (con el inicio).
// El precio no lo cambia el Cajero Movil: lo pone la base.

import { useMemo, useState } from "react"
import { Armchair, RefreshCw } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { formatearMonto } from "@/lib/formato"
import { aCentavos, deCentavos, type EstadoMesa, type MesaMovil } from "./api"

export function nombreMesa(m: Pick<MesaMovil, "numero" | "nombre">): string {
  return m.nombre ? `Mesa ${m.numero} · ${m.nombre}` : `Mesa ${m.numero}`
}

export const ETIQUETA_ESTADO: Record<EstadoMesa, string> = {
  free: "Libre",
  reserved: "Reservada",
  deposit: "Señada",
  sold: "Vendida",
}

// Lo que falta cobrar de una mesa reservada o senada (texto con 2 decimales).
export function faltaDe(m: MesaMovil): string {
  const precio = aCentavos(m.precioReserva ?? m.precio ?? "0") ?? 0
  const pagado = aCentavos(m.pagado ?? "0") ?? 0
  return deCentavos(Math.max(precio - pagado, 0))
}

type Filtro = "todas" | "libres" | "reservadas" | "vendidas"

export function ListaMesas({
  mesas,
  cargando,
  error,
  activa,
  onActualizar,
  onElegir,
}: {
  mesas: MesaMovil[]
  cargando: boolean
  error: string | null
  activa: string | null
  onActualizar: () => void
  onElegir: (m: MesaMovil) => void
}) {
  const [busqueda, setBusqueda] = useState("")
  const [filtro, setFiltro] = useState<Filtro>("todas")
  const visibles = useMemo(() => {
    const q = busqueda.trim().toLowerCase()
    return mesas.filter(
      (m) =>
        (filtro === "todas" ||
          (filtro === "libres" && m.estado === "free") ||
          (filtro === "reservadas" && (m.estado === "reserved" || m.estado === "deposit")) ||
          (filtro === "vendidas" && m.estado === "sold")) &&
        (q === "" ||
          String(m.numero) === q ||
          (m.nombre ?? "").toLowerCase().includes(q) ||
          (m.cliente ?? "").toLowerCase().includes(q)),
    )
  }, [mesas, busqueda, filtro])
  const pisos = useMemo(() => {
    const grupos = new Map<string, MesaMovil[]>()
    for (const m of visibles) grupos.set(m.piso, [...(grupos.get(m.piso) ?? []), m])
    return [...grupos.entries()]
  }, [visibles])
  const sinNoche = mesas.length > 0 && !mesas[0].nocheAbierta

  return (
    <section aria-label="Mesas" className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">{sinNoche ? "Mesas para la próxima noche" : "Mesas"}</h2>
        <Button variant="outline" size="sm" onClick={onActualizar} disabled={cargando} className="min-h-11">
          <RefreshCw /> Actualizar
        </Button>
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrar mesas">
        {(
          [
            ["todas", "Todas"],
            ["libres", "Libres"],
            ["reservadas", "Reservadas"],
            ["vendidas", "Vendidas"],
          ] as const
        ).map(([id, texto]) => (
          <Button
            key={id}
            size="sm"
            variant={filtro === id ? "default" : "outline"}
            aria-pressed={filtro === id}
            onClick={() => setFiltro(id)}
            className="min-h-10 rounded-full"
          >
            {texto}
          </Button>
        ))}
      </div>
      <Input
        aria-label="Buscar mesa"
        placeholder="Número, nombre o cliente"
        value={busqueda}
        onChange={(e) => setBusqueda(e.target.value)}
        className="min-h-11"
      />
      {error && <p className="text-sm text-destructive">{error}</p>}
      {mesas.length === 0 && !cargando && !error && (
        <p className="py-6 text-center text-sm text-muted-foreground">
          El club todavía no tiene mesas en el plano. El encargado las dibuja en Mesas.
        </p>
      )}
      {pisos.map(([piso, lista]) => (
        <div key={piso} className="flex flex-col gap-1.5">
          {pisos.length > 1 && <h3 className="text-xs font-semibold text-muted-foreground uppercase">{piso}</h3>}
          <ul className="grid grid-cols-2 gap-2" aria-label={`Mesas de ${piso}`}>
            {lista.map((m) => {
              const libre = m.estado === "free"
              const sinPrecio = libre && m.precio === null
              const estado =
                m.estado === "sold"
                  ? `vendida${m.saldo !== null ? `, saldo ${formatearMonto(m.saldo)}` : ""}`
                  : m.estado === "deposit"
                    ? `señada, falta ${formatearMonto(faltaDe(m))}`
                    : m.estado === "reserved"
                      ? `reservada${m.cliente ? ` a ${m.cliente}` : ""}`
                      : m.cobrandose
                        ? "cobrándose"
                        : sinPrecio
                          ? "sin precio"
                          : `libre, ${formatearMonto(m.precio!)}`
              return (
                <li key={m.id}>
                  <button
                    type="button"
                    onClick={() => onElegir(m)}
                    disabled={sinPrecio || (libre && m.cobrandose)}
                    aria-label={`${nombreMesa(m)}, ${estado}`}
                    aria-current={activa === m.id ? "true" : undefined}
                    className={
                      "flex min-h-24 w-full flex-col gap-1 rounded-lg border-2 p-2 text-left disabled:cursor-not-allowed disabled:opacity-50 " +
                      (activa === m.id
                        ? "border-primary bg-primary/10"
                        : !libre
                          ? "border-primary/40"
                          : "border-border hover:bg-muted")
                    }
                    style={m.color ? { borderLeftColor: m.color, borderLeftWidth: 6 } : undefined}
                  >
                    <span className="flex items-center justify-between gap-1">
                      <span className="numero-display text-2xl font-bold">{m.numero}</span>
                      {m.estado === "sold" ? (
                        <Badge variant="success">Vendida</Badge>
                      ) : !libre ? (
                        <Badge variant="secondary">{ETIQUETA_ESTADO[m.estado]}</Badge>
                      ) : m.cobrandose ? (
                        <Badge variant="outline">Cobrándose</Badge>
                      ) : (
                        <Badge variant="outline">Libre</Badge>
                      )}
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      {[m.nombre, m.sector, m.lugares ? `${m.lugares} lugares` : null].filter(Boolean).join(" · ") ||
                        " "}
                    </span>
                    {!libre ? (
                      <span className="text-xs">
                        {m.cliente && <span className="block truncate">{m.cliente}</span>}
                        {m.estado === "sold" && m.saldo !== null && Number(m.inicio ?? 0) > 0 && (
                          <span className="tabular-nums">Saldo {formatearMonto(m.saldo)}</span>
                        )}
                        {m.estado === "deposit" && (
                          <span className="tabular-nums">Falta {formatearMonto(faltaDe(m))}</span>
                        )}
                      </span>
                    ) : sinPrecio ? (
                      <span className="text-xs text-muted-foreground">Sin precio</span>
                    ) : (
                      <span className="text-xs tabular-nums">
                        {formatearMonto(m.precio!)}
                        {m.inicio && <span className="text-muted-foreground"> · inicio {formatearMonto(m.inicio)}</span>}
                      </span>
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </section>
  )
}

// Al tocar una mesa (salvo una vendida con la noche abierta, que se elige
// directo para el pedido). Precio e inicio son los del plano (o la foto de
// la reserva) y no se cambian.
export function MesaDialog({
  mesa,
  enviando,
  error,
  onCerrar,
  onCobrar,
  onReservar,
  onCancelarReserva,
  onPedido,
}: {
  mesa: MesaMovil | null
  enviando: boolean
  error: string | null
  onCerrar: () => void
  // monto null = todo lo que falta (o el precio entero de una libre)
  onCobrar: (cliente: string | null, monto: string | null) => void
  onReservar: (cliente: string, telefono: string | null) => void
  onCancelarReserva: (motivo: string) => void
  onPedido: () => void
}) {
  const [cliente, setCliente] = useState("")
  const [telefono, setTelefono] = useState("")
  const [parcial, setParcial] = useState(false)
  const [monto, setMonto] = useState("")
  const [motivo, setMotivo] = useState("")
  const limpiar = () => {
    setCliente("")
    setTelefono("")
    setParcial(false)
    setMonto("")
    setMotivo("")
  }

  if (!mesa) return <Dialog open={false} />
  const libre = mesa.estado === "free"
  const falta = libre ? (mesa.precio ?? "0") : faltaDe(mesa)
  const faltaC = aCentavos(falta) ?? 0
  const montoC = aCentavos(monto)
  const montoValido = montoC !== null && montoC > 0 && montoC < faltaC
  const aCobrar = parcial ? (montoValido ? deCentavos(montoC) : null) : falta
  const telValido = telefono.trim() === "" || /^[0-9+() -]{1,30}$/.test(telefono.trim())
  const sinCobrar = !libre && Number(mesa.pagado ?? 0) === 0

  return (
    <Dialog
      open
      onOpenChange={(abierto) => {
        if (!abierto) {
          limpiar()
          onCerrar()
        }
      }}
    >
      <DialogContent className="max-h-[90dvh] max-w-sm overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Armchair className="size-5" /> {nombreMesa(mesa)} · {ETIQUETA_ESTADO[mesa.estado]}
          </DialogTitle>
          <DialogDescription>
            {mesa.nocheAbierta
              ? "El precio y el inicio de consumición los carga el encargado en el plano."
              : "Todavía no se inició la noche: lo que reserves o cobres es para la próxima noche."}
          </DialogDescription>
        </DialogHeader>

        <dl className="grid grid-cols-2 gap-2 rounded-lg border p-3 text-sm">
          <dt className="text-muted-foreground">Precio</dt>
          <dd className="text-right font-semibold tabular-nums">
            {formatearMonto(mesa.precioReserva ?? mesa.precio ?? "0")}
          </dd>
          <dt className="text-muted-foreground">Inicio de consumición</dt>
          <dd className="text-right tabular-nums">{mesa.inicio ? formatearMonto(mesa.inicio) : "Sin inicio"}</dd>
          {!libre && (
            <>
              <dt className="text-muted-foreground">Cobrado</dt>
              <dd className="text-right tabular-nums">{formatearMonto(mesa.pagado ?? "0")}</dd>
              <dt className="text-muted-foreground">Falta</dt>
              <dd className="text-right font-semibold tabular-nums">{formatearMonto(falta)}</dd>
              {mesa.cliente && (
                <>
                  <dt className="text-muted-foreground">Cliente</dt>
                  <dd className="truncate text-right">{mesa.cliente}</dd>
                </>
              )}
              {mesa.telefono && (
                <>
                  <dt className="text-muted-foreground">Teléfono</dt>
                  <dd className="text-right">
                    <a className="underline" href={`tel:${mesa.telefono.replace(/[^0-9+]/g, "")}`}>
                      {mesa.telefono}
                    </a>
                  </dd>
                </>
              )}
              {mesa.vendidaPor && (
                <>
                  <dt className="text-muted-foreground">{mesa.estado === "reserved" ? "Reservó" : "Cobró"}</dt>
                  <dd className="truncate text-right">{mesa.vendidaPor}</dd>
                </>
              )}
            </>
          )}
        </dl>

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}

        {libre && (
          <>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="cliente-mesa">Cliente</Label>
              <Input
                id="cliente-mesa"
                maxLength={80}
                value={cliente}
                onChange={(e) => setCliente(e.target.value)}
                className="min-h-11"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="telefono-mesa">Teléfono (opcional)</Label>
              <Input
                id="telefono-mesa"
                inputMode="tel"
                maxLength={30}
                value={telefono}
                onChange={(e) => setTelefono(e.target.value.replace(/[^0-9+() -]/g, ""))}
                className="min-h-11"
              />
            </div>
          </>
        )}

        {mesa.estado !== "sold" && (
          <>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-5"
                checked={parcial}
                onChange={(e) => setParcial(e.target.checked)}
              />
              {libre ? "Cobrar una seña (una parte)" : "Cobrar una parte"}
            </label>
            {parcial && (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="monto-mesa">{libre ? "Monto de la seña" : "Monto a cobrar"}</Label>
                <Input
                  id="monto-mesa"
                  inputMode="decimal"
                  value={monto}
                  onChange={(e) => setMonto(e.target.value.replace(/[^0-9.,]/g, ""))}
                  className="min-h-11"
                  aria-invalid={monto !== "" && !montoValido}
                />
                {monto !== "" && !montoValido && (
                  <p className="text-xs text-destructive">Más de $0 y menos de {formatearMonto(falta)}.</p>
                )}
              </div>
            )}
            <Button
              className="min-h-12 text-base"
              disabled={enviando || aCobrar === null}
              onClick={() => {
                const c = cliente.trim()
                onCobrar(libre ? c || null : null, parcial ? aCobrar : null)
                limpiar()
              }}
            >
              {parcial
                ? `Cobrar ${aCobrar ? formatearMonto(aCobrar) : "la seña"}`
                : libre
                  ? `Vender · Cobrar ${formatearMonto(falta)}`
                  : `Cobrar lo que falta · ${formatearMonto(falta)}`}
            </Button>
          </>
        )}

        {libre && (
          <Button
            variant="outline"
            className="min-h-12"
            disabled={enviando || cliente.trim() === "" || !telValido}
            title="Aparta la mesa sin cobrar (hace falta el nombre del cliente)"
            onClick={() => onReservar(cliente.trim(), telefono.trim() || null)}
          >
            Reservar sin cobrar
          </Button>
        )}

        {!libre && mesa.nocheAbierta && (
          <Button variant="outline" className="min-h-12" disabled={enviando} onClick={onPedido}>
            Pedido para esta mesa
          </Button>
        )}
        {!libre && !mesa.nocheAbierta && (
          <p className="text-xs text-muted-foreground">Los pedidos se cobran con la noche iniciada.</p>
        )}

        {sinCobrar && (
          <div className="flex flex-col gap-1.5 border-t pt-3">
            <Label htmlFor="motivo-cancelar">Motivo para cancelar la reserva</Label>
            <Input
              id="motivo-cancelar"
              maxLength={200}
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              className="min-h-11"
            />
            <Button
              variant="destructive"
              className="min-h-11"
              disabled={enviando || motivo.trim() === ""}
              onClick={() => onCancelarReserva(motivo.trim())}
            >
              Cancelar reserva
            </Button>
          </div>
        )}
        {!libre && !sinCobrar && mesa.estado !== "sold" && (
          <p className="text-xs text-muted-foreground">
            Una mesa con plata cobrada la cancela el encargado desde el panel.
          </p>
        )}
      </DialogContent>
    </Dialog>
  )
}
