import { useCallback, useEffect, useState } from "react"
import { ArrowDownToLine, ArrowUpFromLine, Package } from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"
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
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { formatearHora } from "@/lib/formato"
import { armarRecarga, validarCantidad, type Unidad } from "./recarga"
import type {
  Categoria,
  Deposito,
  DireccionRecarga,
  RecargaNoche,
  RepositorioBarra,
  StockProducto,
} from "./repositorio"
import type { SesionBarra } from "./sesion"

type Props = {
  repo: RepositorioBarra
  sesion: SesionBarra
  // Cambia cuando llega una sincronizacion o sube la cola: se vuelve a leer.
  version: string
  onAviso: (mensaje: string) => void
  nuevoId?: () => string
  ahora?: () => Date
}

// Filtro de categoria: todas, una categoria o los productos sin categoria.
const TODAS = "todas"
const SIN_CATEGORIA = "sin"

// Stock de la barra del bartender y del deposito, en una grilla de tarjetas
// chicas (entran unas ocho en un celular). Al tocar una se abre Recargar
// (deposito -> barra) o Devolver (barra -> deposito). Sin internet tambien:
// lo que no subio todavia se suma a lo que se ve y se marca "por subir".
export function StockBarra({ repo, sesion, version, onAviso, nuevoId, ahora }: Props) {
  const [depositos, setDepositos] = useState<Deposito[] | null>(null)
  const [depositoId, setDepositoId] = useState<string | null>(null)
  const [stock, setStock] = useState<StockProducto[]>([])
  const [recargas, setRecargas] = useState<RecargaNoche[]>([])
  const [busqueda, setBusqueda] = useState("")
  const [categorias, setCategorias] = useState<Categoria[]>([])
  const [categoria, setCategoria] = useState<string>(TODAS)
  const [elegido, setElegido] = useState<StockProducto | null>(null)

  useEffect(() => {
    let activo = true
    void repo
      .depositos()
      .then((d) => {
        if (!activo) return
        setDepositos(d)
        setDepositoId((actual) => (actual && d.some((x) => x.id === actual) ? actual : (d[0]?.id ?? null)))
      })
      .catch(() => activo && setDepositos([]))
    return () => {
      activo = false
    }
  }, [repo, version])

  const leer = useCallback(async () => {
    const [s, r, c] = await Promise.allSettled([
      repo.stockBarra(sesion.barraId, depositoId),
      repo.recargasDeLaNoche(sesion.barraId, 20),
      repo.categorias(),
    ])
    if (s.status === "fulfilled") setStock(s.value)
    if (r.status === "fulfilled") setRecargas(r.value)
    if (c.status === "fulfilled") setCategorias(c.value)
  }, [repo, sesion.barraId, depositoId])

  useEffect(() => {
    if (depositos === null) return
    void leer()
  }, [leer, depositos, version])

  const q = busqueda.trim().toLowerCase()
  const conocidas = new Set(categorias.map((c) => c.id))
  const nombreCategoria = new Map(categorias.map((c) => [c.id, c.name]))
  // Un producto de una categoria inactiva cuenta como "Sin categoria".
  const categoriaDe = (p: StockProducto) =>
    p.category_id && conocidas.has(p.category_id) ? p.category_id : SIN_CATEGORIA
  const hayCategorias = categorias.filter((c) => stock.some((p) => categoriaDe(p) === c.id))
  const haySinCategoria = stock.some((p) => categoriaDe(p) === SIN_CATEGORIA)
  const visibles = stock.filter(
    (p) => (categoria === TODAS || categoriaDe(p) === categoria) && (q === "" || p.name.toLowerCase().includes(q)),
  )
  const opciones = [
    { id: TODAS, name: "Todas" },
    ...hayCategorias,
    ...(haySinCategoria ? [{ id: SIN_CATEGORIA, name: "Sin categoría" }] : []),
  ]
  const nombreDeposito = depositos?.find((d) => d.id === depositoId)?.name ?? "Depósito"

  return (
    <div className="flex flex-col gap-3">
      {depositos !== null && depositos.length === 0 && (
        <Alert>
          <AlertDescription>
            El club no tiene un depósito activo: se ve el stock de la barra, pero no se puede recargar ni devolver.
          </AlertDescription>
        </Alert>
      )}

      {categorias.length === 0 && stock.some((p) => p.category_id) && (
        // Los productos dicen su categoria pero los nombres no bajaron: falta
        // el canal barra_categorias en PowerSync (powersync/sync-config.yaml).
        <Alert>
          <AlertDescription>
            Las categorías todavía no llegaron a esta barra. Si sigue así con internet, falta desplegar el canal
            barra_categorias en PowerSync.
          </AlertDescription>
        </Alert>
      )}

      {depositos !== null && depositos.length > 1 && (
        <div className="flex flex-col gap-1">
          <Label htmlFor="deposito-barra">Depósito</Label>
          <NativeSelect
            id="deposito-barra"
            value={depositoId ?? ""}
            onChange={(e) => setDepositoId(e.target.value || null)}
            className="h-11 w-full"
          >
            {depositos.map((d) => (
              <NativeSelectOption key={d.id} value={d.id}>
                {d.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
      )}

      <div className="flex flex-col gap-1">
        <Label htmlFor="buscar-stock" className="sr-only">
          Buscar producto
        </Label>
        <Input
          id="buscar-stock"
          type="search"
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          placeholder="Buscar producto"
          className="h-11"
        />
      </div>

      {stock.length > 0 && (
        // Se desliza de costado dentro de su propio contenedor (regla 28).
        <div
          role="group"
          aria-label="Filtrar por categoría"
          className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-1 [scrollbar-width:none]"
        >
          {opciones.map((c) => (
            <Button
              key={c.id}
              type="button"
              size="sm"
              variant={categoria === c.id ? "default" : "outline"}
              aria-pressed={categoria === c.id}
              className="h-10 shrink-0 rounded-full px-4"
              onClick={() => setCategoria(c.id)}
            >
              {c.name}
            </Button>
          ))}
        </div>
      )}

      {visibles.length === 0 ? (
        <p className="rounded-lg border px-3 py-4 text-sm text-muted-foreground">Sin productos.</p>
      ) : (
        <ul aria-label="Stock de la barra" className="grid grid-cols-2 gap-2">
          {visibles.map((p) => (
            <li key={p.product_id} className="min-w-0">
              <button
                type="button"
                disabled={depositoId === null}
                aria-label={`${p.name}: ${p.en_barra} en la barra`}
                onClick={() => setElegido(p)}
                className="flex h-full w-full flex-col gap-1.5 rounded-lg border bg-card p-2 text-left text-card-foreground transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:scale-[0.98] disabled:cursor-default disabled:hover:bg-card"
              >
                <span className="flex items-start gap-2">
                  <Foto url={p.image_url} className="size-12" />
                  <span className="ml-auto text-right">
                    <span
                      className={
                        "block text-2xl leading-none font-semibold tabular-nums " +
                        (p.en_barra < 0 ? "text-destructive" : "")
                      }
                    >
                      {p.en_barra}
                    </span>
                    <span className="text-[11px] text-muted-foreground">en barra</span>
                  </span>
                </span>
                <span className="line-clamp-2 text-sm leading-tight font-medium break-words">{p.name}</span>
                <span className="mt-auto flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
                  {p.en_deposito !== null && (
                    <span>
                      Dep. <span className="tabular-nums">{p.en_deposito}</span>
                    </span>
                  )}
                  {p.category_id && nombreCategoria.has(p.category_id) && (
                    <span className="truncate">{nombreCategoria.get(p.category_id)}</span>
                  )}
                  {p.pendiente !== 0 && (
                    <Badge variant="outline" className="h-5 px-1.5 text-[11px]">
                      {p.pendiente > 0 ? "+" : ""}
                      {p.pendiente} por subir
                    </Badge>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <section aria-label="Recargas de esta barra" className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold text-muted-foreground">Recargas y devoluciones de esta barra</h2>
        {recargas.length === 0 ? (
          <p className="text-sm text-muted-foreground">Todavía no hay en esta noche.</p>
        ) : (
          <ul className="flex flex-col divide-y rounded-lg border">
            {recargas.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span className="min-w-0">
                  <span className="block truncate font-medium">
                    {r.direction === "to_bar" ? "Recarga" : "Devolución"} · {r.product_name} x {r.quantity}
                  </span>
                  <span className="block truncate text-muted-foreground">{r.persona ?? "—"}</span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {r.por_subir && <Badge variant="outline">Por subir</Badge>}
                  <span className="tabular-nums text-muted-foreground">{formatearHora(r.occurred_at)}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {elegido && depositoId && (
        <RecargaDialog
          producto={elegido}
          nombreDeposito={nombreDeposito}
          onCerrar={() => setElegido(null)}
          onConfirmar={async (direccion, cantidad) => {
            const fila = armarRecarga(
              sesion,
              depositoId,
              elegido.product_id,
              direccion,
              cantidad,
              (ahora ?? (() => new Date()))(),
              nuevoId,
            )
            await repo.registrarRecarga(fila)
            setElegido(null)
            onAviso(
              direccion === "to_bar"
                ? `Recarga registrada: ${elegido.name} x ${cantidad} a la barra.`
                : `Devolución registrada: ${elegido.name} x ${cantidad} al depósito.`,
            )
            await leer()
          }}
        />
      )}
    </div>
  )
}

// Foto del producto (bucket publico, archivo 14); sin foto o sin conexion,
// un icono.
function Foto({ url, className }: { url: string | null; className: string }) {
  const [rota, setRota] = useState(false)
  if (!url || rota) {
    return (
      <span
        className={`flex shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground ${className}`}
      >
        <Package aria-hidden="true" className="size-1/2" />
      </span>
    )
  }
  return (
    <img
      src={url}
      alt=""
      loading="lazy"
      onError={() => setRota(true)}
      className={`shrink-0 rounded-md bg-muted object-cover ${className}`}
    />
  )
}

function RecargaDialog({
  producto,
  nombreDeposito,
  onCerrar,
  onConfirmar,
}: {
  producto: StockProducto
  nombreDeposito: string
  onCerrar: () => void
  onConfirmar: (direccion: DireccionRecarga, cantidad: number) => Promise<void>
}) {
  const [direccion, setDireccion] = useState<DireccionRecarga>("to_bar")
  const [texto, setTexto] = useState("")
  const [unidad, setUnidad] = useState<Unidad>("unidades")
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)
  const recarga = direccion === "to_bar"

  async function confirmar() {
    const v = validarCantidad(texto, unidad, direccion, producto)
    if (!v.ok) {
      setError(v.error)
      return
    }
    setGuardando(true)
    try {
      await onConfirmar(direccion, v.cantidad)
    } catch {
      setError("No se pudo guardar. Volvé a intentar.")
      setGuardando(false)
    }
  }

  return (
    <Dialog open onOpenChange={(v) => !v && onCerrar()}>
      <DialogContent>
        <DialogHeader>
          <div className="flex items-center gap-3">
            <Foto url={producto.image_url} className="size-14" />
            <div className="min-w-0 text-left">
              <DialogTitle className="break-words">{producto.name}</DialogTitle>
              <DialogDescription>
                En la barra: <span className="font-medium tabular-nums">{producto.en_barra}</span>
                {" · "}
                {nombreDeposito}: <span className="font-medium tabular-nums">{producto.en_deposito ?? 0}</span>
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            void confirmar()
          }}
        >
          <div role="group" aria-label="Qué hacer" className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              variant={recarga ? "default" : "outline"}
              aria-pressed={recarga}
              className="h-12"
              onClick={() => {
                setDireccion("to_bar")
                setError(null)
              }}
            >
              <ArrowDownToLine aria-hidden="true" />
              Recargar
            </Button>
            <Button
              type="button"
              variant={!recarga ? "default" : "outline"}
              aria-pressed={!recarga}
              className="h-12"
              onClick={() => {
                setDireccion("to_storage")
                setError(null)
              }}
            >
              <ArrowUpFromLine aria-hidden="true" />
              Devolver
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">
            {recarga ? `Pasa del ${nombreDeposito} a esta barra.` : `Vuelve de esta barra al ${nombreDeposito}.`} Sin
            internet queda guardado y sube solo al reconectar.
          </p>
          {producto.units_per_box !== null && (
            <div className="flex flex-col gap-1">
              <Label htmlFor="unidad-recarga">Cargar por</Label>
              <NativeSelect
                id="unidad-recarga"
                value={unidad}
                onChange={(e) => setUnidad(e.target.value as Unidad)}
                className="h-11 w-full"
              >
                <NativeSelectOption value="unidades">Unidades</NativeSelectOption>
                <NativeSelectOption value="cajas">Cajas x {producto.units_per_box}</NativeSelectOption>
              </NativeSelect>
            </div>
          )}
          <div className="flex flex-col gap-1">
            <Label htmlFor="cantidad-recarga">Cantidad</Label>
            <Input
              id="cantidad-recarga"
              inputMode="numeric"
              value={texto}
              onChange={(e) => {
                setTexto(e.target.value)
                setError(null)
              }}
              className="h-12 text-lg"
            />
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" className="h-11" onClick={onCerrar}>
              Cancelar
            </Button>
            <Button type="submit" className="h-11" disabled={guardando}>
              {recarga ? "Confirmar recarga" : "Confirmar devolución"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
