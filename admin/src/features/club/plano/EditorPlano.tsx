// Editor del plano de un piso (modo Diseño). Los cambios quedan en el
// navegador hasta "Guardar"; guardar manda el piso entero en una sola
// transaccion (public.venue_floor_save) con control de revision.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import {
  Circle,
  Copy,
  DoorOpen,
  Footprints,
  Hexagon,
  Magnet,
  Music,
  PenLine,
  Redo2,
  Square,
  SquareDashed,
  Theater,
  Trash2,
  Undo2,
  Wine,
  Bath,
} from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { nuevoUuid } from "@/lib/uuid"
import {
  COLORES_SECTOR,
  ELEMENTOS,
  duplicarElemento,
  historiaCambiar,
  historiaDeshacer,
  historiaNueva,
  historiaRehacer,
  limitar,
  montoDelPlano,
  moverElemento,
  nombreElemento,
  normalizarAngulo,
  nuevoElemento,
  problemasDelPlano,
  rectanguloComoPoligono,
  redimensionarDesdeCentro,
  redondear,
  sectorDe,
  type Elemento,
  type Plano,
  type Punto,
  type TipoElemento,
} from "@/lib/plano"
import { LienzoPlano, type Seleccion } from "./LienzoPlano"

type Props = {
  inicial: Plano
  numerosOtrosPisos: number[]
  onGuardar: (plano: Plano) => Promise<void>
  onPendientes?: (hay: boolean) => void
  // Aviso con el que arranca (por ejemplo "Plano guardado." despues de guardar:
  // el editor se vuelve a montar con la revision nueva).
  avisoInicial?: string | null
}

type Dibujo = { destino: "sector" | "contorno"; puntos: Punto[] } | null

const BOTONES: { kind: TipoElemento; forma?: "circle" | "rect"; texto: string; icono: ReactNode }[] = [
  { kind: "table", forma: "circle", texto: "Mesa redonda", icono: <Circle /> },
  { kind: "table", forma: "rect", texto: "Mesa cuadrada", icono: <Square /> },
  { kind: "stage", texto: "Escenario", icono: <Theater /> },
  { kind: "dj", texto: "DJ", icono: <Music /> },
  { kind: "bathroom", texto: "Baños", icono: <Bath /> },
  { kind: "bar", texto: "Barra", icono: <Wine /> },
  { kind: "entrance", texto: "Entrada", icono: <DoorOpen /> },
  { kind: "stairs", texto: "Escalera", icono: <Footprints /> },
]

export function EditorPlano({ inicial, numerosOtrosPisos, onGuardar, onPendientes, avisoInicial = null }: Props) {
  const [historia, setHistoria] = useState(() => historiaNueva(inicial))
  const [vivo, setVivo] = useState<Plano | null>(null)
  const [seleccion, setSeleccion] = useState<Seleccion>(null)
  const [iman, setIman] = useState(true)
  const [dibujo, setDibujo] = useState<Dibujo>(null)
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(avisoInicial)
  const [base, setBase] = useState(inicial)

  const plano = vivo ?? historia.presente
  const pendientes = historia.presente !== base
  useEffect(() => onPendientes?.(pendientes), [pendientes, onPendientes])

  const aplicar = useCallback((nuevo: Plano) => {
    setVivo(null)
    setHistoria((h) => historiaCambiar(h, nuevo))
    setAviso(null)
  }, [])

  const alCambiarLienzo = useCallback(
    (nuevo: Plano, final: boolean) => {
      if (final) aplicar(nuevo)
      else setVivo(nuevo)
    },
    [aplicar],
  )

  const itemSel = seleccion?.tipo === "item" ? plano.items.find((i) => i.id === seleccion.id) : undefined
  const sectorSel = seleccion?.tipo === "sector" ? plano.sectors.find((s) => s.id === seleccion.id) : undefined

  const centroVista: Punto = [plano.width / 2, plano.height / 2]

  const agregar = (kind: TipoElemento, forma?: "circle" | "rect") => {
    let e = nuevoElemento(nuevoUuid(), kind, centroVista, plano, plano.items, numerosOtrosPisos)
    if (forma) e = { ...e, shape: forma }
    aplicar({ ...plano, items: [...plano.items, e] })
    setSeleccion({ tipo: "item", id: e.id })
  }

  const cambiarItem = (id: string, f: (e: Elemento) => Elemento) =>
    aplicar({ ...plano, items: plano.items.map((i) => (i.id === id ? f(i) : i)) })

  const quitarSeleccion = useCallback(() => {
    if (seleccion?.tipo === "item") {
      aplicar({ ...plano, items: plano.items.filter((i) => i.id !== seleccion.id) })
    } else if (seleccion?.tipo === "sector") {
      aplicar({ ...plano, sectors: plano.sectors.filter((s) => s.id !== seleccion.id) })
    } else if (seleccion?.tipo === "contorno") {
      aplicar({ ...plano, outline: null })
    }
    setSeleccion(null)
  }, [seleccion, plano, aplicar])

  const duplicar = useCallback(() => {
    if (!itemSel) return
    const copia = duplicarElemento(itemSel, nuevoUuid(), plano, plano.items, numerosOtrosPisos)
    aplicar({ ...plano, items: [...plano.items, copia] })
    setSeleccion({ tipo: "item", id: copia.id })
  }, [itemSel, plano, aplicar, numerosOtrosPisos])

  const deshacer = useCallback(() => {
    setVivo(null)
    setHistoria((h) => historiaDeshacer(h))
  }, [])
  const rehacer = useCallback(() => {
    setVivo(null)
    setHistoria((h) => historiaRehacer(h))
  }, [])

  const empezarDibujo = (destino: "sector" | "contorno") => {
    setSeleccion(null)
    setDibujo({ destino, puntos: [] })
  }

  const terminarDibujo = () => {
    if (!dibujo || dibujo.puntos.length < 3) return
    if (dibujo.destino === "contorno") {
      aplicar({ ...plano, outline: dibujo.puntos })
      setSeleccion({ tipo: "contorno" })
    } else {
      const s = {
        id: nuevoUuid(),
        name: `Sector ${plano.sectors.length + 1}`,
        color: COLORES_SECTOR[plano.sectors.length % COLORES_SECTOR.length],
        points: dibujo.puntos,
        sort_order: plano.sectors.length,
      }
      aplicar({ ...plano, sectors: [...plano.sectors, s] })
      setSeleccion({ tipo: "sector", id: s.id })
    }
    setDibujo(null)
  }

  const sectorRectangular = () => {
    const w = Math.min(8, plano.width / 2)
    const h = Math.min(6, plano.height / 2)
    const s = {
      id: nuevoUuid(),
      name: `Sector ${plano.sectors.length + 1}`,
      color: COLORES_SECTOR[plano.sectors.length % COLORES_SECTOR.length],
      points: rectanguloComoPoligono(redondear((plano.width - w) / 2), redondear((plano.height - h) / 2), w, h),
      sort_order: plano.sectors.length,
    }
    aplicar({ ...plano, sectors: [...plano.sectors, s] })
    setSeleccion({ tipo: "sector", id: s.id })
  }

  // Teclado: Supr quita, flechas mueven, Ctrl+Z / Ctrl+Y, Ctrl+D duplica, Esc cancela.
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      const destino = e.target as HTMLElement | null
      if (destino && ["INPUT", "TEXTAREA", "SELECT"].includes(destino.tagName)) return
      const ctrl = e.ctrlKey || e.metaKey
      if (ctrl && e.key.toLowerCase() === "z") {
        e.preventDefault()
        if (e.shiftKey) rehacer()
        else deshacer()
      } else if (ctrl && e.key.toLowerCase() === "y") {
        e.preventDefault()
        rehacer()
      } else if (ctrl && e.key.toLowerCase() === "d") {
        e.preventDefault()
        duplicar()
      } else if (e.key === "Escape") {
        setDibujo(null)
        setSeleccion(null)
      } else if (e.key === "Enter" && dibujo) {
        terminarDibujo()
      } else if ((e.key === "Delete" || e.key === "Backspace") && seleccion) {
        e.preventDefault()
        quitarSeleccion()
      } else if (itemSel && e.key.startsWith("Arrow")) {
        e.preventDefault()
        const paso = e.shiftKey ? 1 : 0.1
        const dx = e.key === "ArrowLeft" ? -paso : e.key === "ArrowRight" ? paso : 0
        const dy = e.key === "ArrowUp" ? -paso : e.key === "ArrowDown" ? paso : 0
        cambiarItem(itemSel.id, (i) => moverElemento(i, i.x + dx, i.y + dy, plano))
      }
    }
    window.addEventListener("keydown", tecla)
    return () => window.removeEventListener("keydown", tecla)
  })

  const problemas = useMemo(() => problemasDelPlano(plano, numerosOtrosPisos), [plano, numerosOtrosPisos])

  const guardar = async () => {
    if (problemas.length > 0) return
    setGuardando(true)
    setError(null)
    try {
      await onGuardar(historia.presente)
      setBase(historia.presente)
      setAviso("Plano guardado.")
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar el plano.")
    } finally {
      setGuardando(false)
    }
  }

  const descartar = () => {
    setVivo(null)
    setHistoria(historiaNueva(base))
    setSeleccion(null)
    setDibujo(null)
  }

  return (
    <div className="flex flex-col gap-3">
      {/* Herramientas */}
      <div className="flex flex-wrap items-center gap-1.5" role="toolbar" aria-label="Herramientas del plano">
        <Button type="button" variant="outline" size="sm" className="h-11" onClick={deshacer} disabled={historia.pasado.length === 0}>
          <Undo2 /> <span className="sr-only sm:not-sr-only">Deshacer</span>
        </Button>
        <Button type="button" variant="outline" size="sm" className="h-11" onClick={rehacer} disabled={historia.futuro.length === 0}>
          <Redo2 /> <span className="sr-only sm:not-sr-only">Rehacer</span>
        </Button>
        <Button
          type="button"
          variant={iman ? "secondary" : "outline"}
          size="sm"
          className="h-11"
          aria-pressed={iman}
          onClick={() => setIman((v) => !v)}
          title="Ajusta lo que movés a la cuadrícula de 25 cm"
        >
          <Magnet /> Imán
        </Button>
        <span className="mx-1 hidden h-6 w-px bg-border sm:block" aria-hidden="true" />
        <Button type="button" variant="outline" size="sm" className="h-11" onClick={() => empezarDibujo("sector")} disabled={!!dibujo}>
          <PenLine /> Dibujar sector
        </Button>
        <Button type="button" variant="outline" size="sm" className="h-11" onClick={sectorRectangular} disabled={!!dibujo}>
          <SquareDashed /> Sector rectangular
        </Button>
        <Button type="button" variant="outline" size="sm" className="h-11" onClick={() => empezarDibujo("contorno")} disabled={!!dibujo}>
          <Hexagon /> Contorno del lugar
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5" role="toolbar" aria-label="Agregar al plano">
        {BOTONES.map((b) => (
          <Button
            key={b.texto}
            type="button"
            variant="secondary"
            size="sm"
            className="h-11"
            onClick={() => agregar(b.kind, b.forma)}
            disabled={!!dibujo}
          >
            {b.icono} {b.texto}
          </Button>
        ))}
      </div>

      {dibujo && (
        <Alert role="status">
          <AlertDescription className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1">
              {dibujo.destino === "sector" ? "Dibujando un sector" : "Dibujando el contorno del lugar"}: tocá el plano
              para marcar cada esquina ({dibujo.puntos.length} {dibujo.puntos.length === 1 ? "punto" : "puntos"}).
            </span>
            <Button type="button" size="sm" className="h-11" onClick={terminarDibujo} disabled={dibujo.puntos.length < 3}>
              Terminar
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-11"
              onClick={() => setDibujo((d) => (d ? { ...d, puntos: d.puntos.slice(0, -1) } : d))}
              disabled={dibujo.puntos.length === 0}
            >
              Quitar último punto
            </Button>
            <Button type="button" size="sm" variant="ghost" className="h-11" onClick={() => setDibujo(null)}>
              Cancelar
            </Button>
          </AlertDescription>
        </Alert>
      )}

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_300px]">
        <LienzoPlano
          plano={plano}
          editable
          seleccion={seleccion}
          onSeleccionar={setSeleccion}
          onCambio={alCambiarLienzo}
          iman={iman}
          dibujo={dibujo?.puntos ?? null}
          onPuntoDibujo={(p) => setDibujo((d) => (d ? { ...d, puntos: [...d.puntos, p] } : d))}
        />

        <aside className="flex min-w-0 flex-col gap-3 rounded-lg border border-border p-3" aria-label="Propiedades">
          {itemSel ? (
            <PropiedadesElemento
              e={itemSel}
              sector={sectorDe(itemSel, plano.sectors)?.name ?? null}
              onCambiar={(f) => cambiarItem(itemSel.id, f)}
              onDuplicar={duplicar}
              onQuitar={quitarSeleccion}
              plano={plano}
            />
          ) : sectorSel ? (
            <div className="flex flex-col gap-3">
              <h3 className="font-semibold">Sector</h3>
              <CampoTexto
                id="sector-nombre"
                etiqueta="Nombre del sector"
                valor={sectorSel.name}
                max={60}
                onCambiar={(v) =>
                  aplicar({ ...plano, sectors: plano.sectors.map((s) => (s.id === sectorSel.id ? { ...s, name: v } : s)) })
                }
              />
              <fieldset className="flex flex-col gap-2">
                <legend className="text-sm font-medium">Color</legend>
                <div className="flex flex-wrap gap-2">
                  {COLORES_SECTOR.map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-label={`Color ${c}`}
                      aria-pressed={sectorSel.color === c}
                      className="size-11 rounded-md border-2"
                      style={{ background: c, borderColor: sectorSel.color === c ? "var(--foreground)" : "transparent" }}
                      onClick={() =>
                        aplicar({ ...plano, sectors: plano.sectors.map((s) => (s.id === sectorSel.id ? { ...s, color: c } : s)) })
                      }
                    />
                  ))}
                  <label className="flex size-11 cursor-pointer items-center justify-center rounded-md border border-border text-xs">
                    <span className="sr-only">Otro color</span>
                    <input
                      type="color"
                      className="size-9 cursor-pointer border-0 bg-transparent p-0"
                      value={sectorSel.color}
                      onChange={(ev) =>
                        aplicar({
                          ...plano,
                          sectors: plano.sectors.map((s) => (s.id === sectorSel.id ? { ...s, color: ev.target.value.toLowerCase() } : s)),
                        })
                      }
                    />
                  </label>
                </div>
              </fieldset>
              <p className="text-xs text-muted-foreground">
                Arrastrá el sector para moverlo y sus puntos para cambiarle la forma. Las mesas toman el sector en el que
                queda su centro.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-11"
                  onClick={() => {
                    const otros = plano.sectors.filter((s) => s.id !== sectorSel.id)
                    aplicar({ ...plano, sectors: [...otros, sectorSel] })
                  }}
                >
                  Poner adelante
                </Button>
                <Button type="button" variant="destructive" size="sm" className="h-11" onClick={quitarSeleccion}>
                  <Trash2 /> Quitar sector
                </Button>
              </div>
            </div>
          ) : seleccion?.tipo === "contorno" ? (
            <div className="flex flex-col gap-3">
              <h3 className="font-semibold">Contorno del lugar</h3>
              <p className="text-xs text-muted-foreground">Arrastrá los puntos para ajustar las paredes.</p>
              <Button type="button" variant="destructive" size="sm" className="h-11" onClick={quitarSeleccion}>
                <Trash2 /> Quitar contorno
              </Button>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <h3 className="font-semibold">Piso</h3>
              <CampoTexto id="piso-nombre" etiqueta="Nombre del piso" valor={plano.name} max={60} onCambiar={(v) => aplicar({ ...plano, name: v })} />
              <div className="grid grid-cols-2 gap-2">
                <CampoNumero
                  id="piso-ancho"
                  etiqueta="Ancho (m)"
                  valor={plano.width}
                  onCambiar={(n) => aplicar({ ...plano, width: limitar(n, 5, 500) })}
                />
                <CampoNumero
                  id="piso-alto"
                  etiqueta="Largo (m)"
                  valor={plano.height}
                  onCambiar={(n) => aplicar({ ...plano, height: limitar(n, 5, 500) })}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                Tocá un elemento para editarlo. Arrastrá el fondo para moverte y usá la rueda o los botones para el zoom.
              </p>
            </div>
          )}

          <ListaDelPiso plano={plano} seleccion={seleccion} onSeleccionar={(s) => { setDibujo(null); setSeleccion(s) }} />
        </aside>
      </div>

      {error && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {problemas.length > 0 && (
        <Alert variant="destructive">
          <AlertDescription>
            <ul className="list-disc pl-4">
              {problemas.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-end gap-2 border-t border-border bg-background/95 py-2 backdrop-blur">
        <span className="mr-auto text-sm text-muted-foreground" role="status">
          {pendientes ? "Cambios sin guardar" : (aviso ?? "Sin cambios")}
        </span>
        <Button type="button" variant="outline" className="h-11" onClick={descartar} disabled={!pendientes || guardando}>
          Descartar
        </Button>
        <Button type="button" className="h-11" onClick={guardar} disabled={!pendientes || guardando || problemas.length > 0}>
          {guardando ? "Guardando..." : "Guardar plano"}
        </Button>
      </div>
    </div>
  )
}

function PropiedadesElemento({
  e,
  sector,
  plano,
  onCambiar,
  onDuplicar,
  onQuitar,
}: {
  e: Elemento
  sector: string | null
  plano: Plano
  onCambiar: (f: (e: Elemento) => Elemento) => void
  onDuplicar: () => void
  onQuitar: () => void
}) {
  const esMesa = e.kind === "table"
  return (
    <div className="flex flex-col gap-3">
      <h3 className="font-semibold">{esMesa ? `Mesa ${e.table_number ?? ""}` : ELEMENTOS[e.kind].nombre}</h3>
      {esMesa && (
        <div className="grid grid-cols-2 gap-2">
          <CampoNumero
            id="mesa-numero"
            etiqueta="Número"
            valor={e.table_number ?? 0}
            entero
            onCambiar={(n) => onCambiar((x) => ({ ...x, table_number: Math.trunc(limitar(n, 1, 9999)) }))}
          />
          <CampoNumero
            id="mesa-lugares"
            etiqueta="Lugares"
            valor={e.seats ?? 0}
            entero
            onCambiar={(n) => onCambiar((x) => ({ ...x, seats: n >= 1 ? Math.trunc(limitar(n, 1, 100)) : null }))}
          />
        </div>
      )}
      {esMesa && (
        <fieldset className="flex flex-col gap-2 rounded-lg border border-border p-2">
          <legend className="px-1 text-xs font-semibold">Venta de la mesa</legend>
          <CampoMonto
            id="mesa-precio"
            etiqueta="Precio de la mesa"
            valor={e.price ?? null}
            onCambiar={(v) =>
              onCambiar((x) => ({ ...x, price: v, consumption_amount: v === null ? null : (x.consumption_amount ?? null) }))
            }
          />
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-5 accent-primary"
              checked={!!e.consumption_amount}
              disabled={!e.price}
              onChange={(ev) =>
                onCambiar((x) => ({ ...x, consumption_amount: ev.target.checked ? (x.price ?? null) : null }))
              }
            />
            Inicio de consumición
          </label>
          {e.consumption_amount && (
            <CampoMonto
              id="mesa-inicio"
              etiqueta="Monto del inicio"
              valor={e.consumption_amount}
              onCambiar={(v) => onCambiar((x) => ({ ...x, consumption_amount: v }))}
            />
          )}
          <p className="text-xs text-muted-foreground">
            {e.price
              ? "El Cajero Móvil la vende a este precio y descuenta el inicio de los pedidos de la noche."
              : "Sin precio, la mesa no se vende."}
          </p>
        </fieldset>
      )}
      <CampoTexto
        id="elemento-nombre"
        etiqueta={esMesa ? "Nombre de la mesa (opcional)" : "Nombre"}
        valor={e.label ?? ""}
        max={40}
        onCambiar={(v) => onCambiar((x) => ({ ...x, label: v === "" ? null : v }))}
      />
      <div className="flex flex-wrap gap-2" role="group" aria-label="Forma">
        <Button
          type="button"
          size="sm"
          className="h-11"
          variant={e.shape === "circle" ? "secondary" : "outline"}
          aria-pressed={e.shape === "circle"}
          onClick={() => onCambiar((x) => ({ ...x, shape: "circle" }))}
        >
          <Circle /> Redonda
        </Button>
        <Button
          type="button"
          size="sm"
          className="h-11"
          variant={e.shape === "rect" ? "secondary" : "outline"}
          aria-pressed={e.shape === "rect"}
          onClick={() => onCambiar((x) => ({ ...x, shape: "rect" }))}
        >
          <Square /> Rectangular
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <CampoNumero
          id="elemento-ancho"
          etiqueta="Ancho (m)"
          valor={e.width}
          onCambiar={(n) => onCambiar((x) => redimensionarDesdeCentro(x, n, x.height))}
        />
        <CampoNumero
          id="elemento-alto"
          etiqueta="Largo (m)"
          valor={e.height}
          onCambiar={(n) => onCambiar((x) => redimensionarDesdeCentro(x, x.width, n))}
        />
        <CampoNumero id="elemento-x" etiqueta="Desde la izquierda (m)" valor={e.x} onCambiar={(n) => onCambiar((x) => moverElemento(x, n, x.y, plano))} />
        <CampoNumero id="elemento-y" etiqueta="Desde arriba (m)" valor={e.y} onCambiar={(n) => onCambiar((x) => moverElemento(x, x.x, n, plano))} />
        <CampoNumero
          id="elemento-giro"
          etiqueta="Giro (grados)"
          valor={e.rotation}
          onCambiar={(n) => onCambiar((x) => ({ ...x, rotation: normalizarAngulo(n) }))}
        />
      </div>
      <p className="text-sm text-muted-foreground">Sector: {sector ?? "sin sector"}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" className="h-11" onClick={onDuplicar}>
          <Copy /> Duplicar
        </Button>
        <Button type="button" variant="destructive" size="sm" className="h-11" onClick={onQuitar}>
          <Trash2 /> Quitar
        </Button>
      </div>
    </div>
  )
}

// Lista de todo lo que hay en el piso: en pantallas chicas o con teclado se
// elige desde aca (regla 28: nada queda solo en el dibujo).
function ListaDelPiso({
  plano,
  seleccion,
  onSeleccionar,
}: {
  plano: Plano
  seleccion: Seleccion
  onSeleccionar: (s: Seleccion) => void
}) {
  const mesas = [...plano.items.filter((i) => i.kind === "table")].sort((a, b) => (a.table_number ?? 0) - (b.table_number ?? 0))
  const otros = plano.items.filter((i) => i.kind !== "table")
  const elegido = (tipo: string, id?: string) =>
    seleccion?.tipo === tipo && (id === undefined || (seleccion as { id?: string }).id === id)
  return (
    <div className="flex flex-col gap-2 border-t border-border pt-3">
      <h3 className="text-sm font-semibold">En este piso</h3>
      {plano.sectors.length + plano.items.length === 0 && (
        <p className="text-xs text-muted-foreground">Todavía no hay nada. Agregá mesas, sectores o el escenario.</p>
      )}
      <ul className="flex max-h-64 flex-col gap-1 overflow-y-auto text-sm" aria-label="Elementos del piso">
        {plano.sectors.map((s) => (
          <li key={s.id}>
            <button
              type="button"
              className="flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-left hover:bg-muted aria-pressed:bg-muted"
              aria-pressed={elegido("sector", s.id)}
              onClick={() => onSeleccionar({ tipo: "sector", id: s.id })}
            >
              <span className="size-3 shrink-0 rounded-sm" style={{ background: s.color }} aria-hidden="true" />
              <span className="truncate">
                <span className="sr-only">Sector </span>
                {s.name}
              </span>
            </button>
          </li>
        ))}
        {[...mesas, ...otros].map((i) => (
          <li key={i.id}>
            <button
              type="button"
              className="flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-left hover:bg-muted aria-pressed:bg-muted"
              aria-pressed={elegido("item", i.id)}
              onClick={() => onSeleccionar({ tipo: "item", id: i.id })}
            >
              <span className="truncate">{nombreElemento(i)}</span>
            </button>
          </li>
        ))}
        {plano.outline && (
          <li>
            <button
              type="button"
              className="flex min-h-11 w-full items-center rounded-md px-2 text-left hover:bg-muted aria-pressed:bg-muted"
              aria-pressed={elegido("contorno")}
              onClick={() => onSeleccionar({ tipo: "contorno" })}
            >
              Contorno del lugar
            </button>
          </li>
        )}
      </ul>
    </div>
  )
}

function CampoTexto({
  id,
  etiqueta,
  valor,
  max,
  onCambiar,
}: {
  id: string
  etiqueta: string
  valor: string
  max: number
  onCambiar: (v: string) => void
}) {
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>{etiqueta}</Label>
      <Input id={id} value={valor} maxLength={max} onChange={(ev) => onCambiar(ev.target.value)} className="h-11" />
    </div>
  )
}

// Numero que se confirma al salir del campo o con Enter (escribir "1,5"
// letra por letra no mueve el elemento a cada tecla).
// Monto en pesos (precio o inicio de una mesa); vacio = sin monto.
function CampoMonto({
  id,
  etiqueta,
  valor,
  onCambiar,
}: {
  id: string
  etiqueta: string
  valor: string | null
  onCambiar: (v: string | null) => void
}) {
  const mostrar = (v: string | null) => (v === null ? "" : String(Number(v)))
  const [texto, setTexto] = useState(mostrar(valor))
  useEffect(() => setTexto(mostrar(valor)), [valor])
  const confirmar = () => {
    const v = montoDelPlano(texto)
    if (v === undefined) setTexto(mostrar(valor))
    else if (v !== valor) onCambiar(v)
  }
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Label htmlFor={id} className="text-xs">
        {etiqueta}
      </Label>
      <Input
        id={id}
        inputMode="decimal"
        placeholder="Sin precio"
        value={texto}
        className="h-11"
        onChange={(ev) => setTexto(ev.target.value.replace(/[^0-9.,]/g, ""))}
        onBlur={confirmar}
        onKeyDown={(ev) => {
          if (ev.key === "Enter") {
            ev.preventDefault()
            confirmar()
          }
        }}
      />
    </div>
  )
}

function CampoNumero({
  id,
  etiqueta,
  valor,
  entero = false,
  onCambiar,
}: {
  id: string
  etiqueta: string
  valor: number
  entero?: boolean
  onCambiar: (n: number) => void
}) {
  const [texto, setTexto] = useState(String(valor))
  useEffect(() => setTexto(String(valor)), [valor])
  const confirmar = () => {
    const n = Number(texto.replace(",", "."))
    if (Number.isFinite(n) && n !== valor) onCambiar(n)
    else setTexto(String(valor))
  }
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Label htmlFor={id} className="text-xs">
        {etiqueta}
      </Label>
      <Input
        id={id}
        inputMode={entero ? "numeric" : "decimal"}
        value={texto}
        className="h-11"
        onChange={(ev) => setTexto(ev.target.value.replace(entero ? /[^0-9]/g : /[^0-9.,-]/g, ""))}
        onBlur={confirmar}
        onKeyDown={(ev) => {
          if (ev.key === "Enter") {
            ev.preventDefault()
            confirmar()
          }
        }}
      />
    </div>
  )
}
