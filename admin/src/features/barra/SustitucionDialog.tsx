import { useEffect, useState } from "react"
import { Alert, AlertDescription } from "@/components/ui/alert"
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
import { formatearMonto } from "@/lib/formato"
import type { FilaSustitucion, ItemVenta, ProductoLocal, RepositorioBarra } from "./repositorio"
import type { SesionBarra } from "./sesion"
import { armarSustitucion, disponibles, MOTIVOS, original, validarSustitucion } from "./sustitucion"

type Props = {
  abierto: boolean
  saleId: string
  numero: string
  repo: RepositorioBarra
  sesion: SesionBarra
  onCerrar: () => void
  onHecho: (mensaje: string) => void
  nuevoId?: () => string
  ahora?: () => Date
}

// Sustituir un producto de una venta que esta en la base local (regla 20,
// seccion 3 bis). Lo cobrado no cambia; la diferencia la absorbe el club.
export function SustitucionDialog({ abierto, saleId, numero, repo, sesion, onCerrar, onHecho, nuevoId, ahora }: Props) {
  const [items, setItems] = useState<ItemVenta[] | null>(null)
  const [productos, setProductos] = useState<ProductoLocal[]>([])
  const [itemId, setItemId] = useState("")
  const [componenteId, setComponenteId] = useState("")
  const [sustitutoId, setSustitutoId] = useState("")
  const [cantidad, setCantidad] = useState("1")
  const [motivo, setMotivo] = useState<FilaSustitucion["reason"]>("out_of_stock")
  const [busqueda, setBusqueda] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)

  useEffect(() => {
    if (!abierto) return
    let activo = true
    setError(null)
    void Promise.all([repo.itemsDeVenta(saleId), repo.productosParaEntregar()]).then(([i, p]) => {
      if (!activo) return
      setItems(i)
      setProductos(p)
      const primero = i[0]
      setItemId(primero?.id ?? "")
      setComponenteId(primero?.es_combo ? (primero.componentes[0]?.product_id ?? "") : "")
      setSustitutoId("")
      setCantidad("1")
    })
    return () => {
      activo = false
    }
  }, [abierto, saleId, repo])

  const item = items?.find((i) => i.id === itemId) ?? null
  const comp = item?.es_combo ? componenteId || null : null
  const orig = item ? original(item, comp) : null
  const max = item ? disponibles(item, comp) : 0
  const sustituto = productos.find((p) => p.id === sustitutoId) ?? null

  const q = busqueda.trim().toLowerCase()
  const filtrados = productos.filter((p) => p.id !== orig?.id && (q === "" || p.name.toLowerCase().includes(q)))

  async function confirmar() {
    if (!item) return
    const pedido = { item, componenteId: comp, sustituto, cantidad: Number(cantidad), motivo }
    const problema = validarSustitucion(pedido)
    if (problema) {
      setError(problema)
      return
    }
    setGuardando(true)
    try {
      const fila = armarSustitucion(
        pedido,
        saleId,
        sesion,
        (nuevoId ?? (() => crypto.randomUUID()))(),
        (ahora ?? (() => new Date()))(),
      )
      await repo.registrarSustitucion(fila)
      onHecho(
        `Se entrega ${fila.substitute_product_name} x ${fila.quantity} en lugar de ${fila.original_product_name}.`,
      )
    } catch {
      setError("No se pudo guardar la sustitución. Intentá de nuevo.")
    } finally {
      setGuardando(false)
    }
  }

  return (
    <Dialog open={abierto} onOpenChange={(v) => !v && onCerrar()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Sustituir en el ticket {numero}</DialogTitle>
          <DialogDescription>
            Se entrega otro producto. Lo cobrado no cambia: la diferencia la absorbe el club.
          </DialogDescription>
        </DialogHeader>

        {items === null ? (
          <p className="text-sm text-muted-foreground">Cargando…</p>
        ) : items.length === 0 ? (
          <p className="text-sm text-muted-foreground">Esta venta todavía no tiene sus productos en la barra.</p>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="sust-item">Producto vendido</Label>
              <NativeSelect
                id="sust-item"
                className="h-11 w-full"
                value={itemId}
                onChange={(e) => {
                  const nuevo = items.find((i) => i.id === e.target.value)
                  setItemId(e.target.value)
                  setComponenteId(nuevo?.es_combo ? (nuevo.componentes[0]?.product_id ?? "") : "")
                  setSustitutoId("")
                }}
              >
                {items.map((i) => (
                  <NativeSelectOption key={i.id} value={i.id}>
                    {i.product_name} x {i.quantity}
                    {i.es_combo ? " (combo)" : ""}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>

            {item?.es_combo && (
              <div className="flex flex-col gap-2">
                <Label htmlFor="sust-componente">Producto del combo que falta</Label>
                <NativeSelect
                  id="sust-componente"
                  className="h-11 w-full"
                  value={componenteId}
                  onChange={(e) => {
                    setComponenteId(e.target.value)
                    setSustitutoId("")
                  }}
                >
                  {item.componentes.map((c) => (
                    <NativeSelectOption key={c.product_id} value={c.product_id}>
                      {c.name} x {c.quantity * item.quantity}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>
            )}

            <p className="text-sm text-muted-foreground" aria-live="polite">
              {max === 0
                ? "Ya se sustituyeron todas las unidades de este producto."
                : `Se pueden sustituir hasta ${max} ${max === 1 ? "unidad" : "unidades"}${orig ? ` de ${orig.nombre}` : ""}.`}
            </p>

            <div className="flex flex-col gap-2">
              <Label htmlFor="sust-buscar">Producto que se entrega</Label>
              <Input
                id="sust-buscar"
                placeholder="Buscar producto"
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
                className="h-11"
              />
              <ul
                className="flex max-h-56 flex-col gap-1 overflow-y-auto rounded-lg border p-1"
                aria-label="Productos para entregar"
              >
                {filtrados.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      aria-pressed={p.id === sustitutoId}
                      onClick={() => setSustitutoId(p.id)}
                      className={
                        "flex min-h-11 w-full items-center justify-between gap-3 rounded-md px-3 text-left text-sm " +
                        (p.id === sustitutoId ? "bg-primary text-primary-foreground" : "hover:bg-muted")
                      }
                    >
                      <span className="min-w-0 break-words">{p.name}</span>
                      <span className="shrink-0 tabular-nums opacity-80">{formatearMonto(p.price)}</span>
                    </button>
                  </li>
                ))}
                {filtrados.length === 0 && <li className="p-3 text-sm text-muted-foreground">Sin productos.</li>}
              </ul>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-2">
                <Label htmlFor="sust-cantidad">Cantidad</Label>
                <Input
                  id="sust-cantidad"
                  inputMode="numeric"
                  value={cantidad}
                  onChange={(e) => setCantidad(e.target.value.replace(/\D/g, ""))}
                  className="h-11"
                />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="sust-motivo">Motivo</Label>
                <NativeSelect
                  id="sust-motivo"
                  className="h-11 w-full"
                  value={motivo}
                  onChange={(e) => setMotivo(e.target.value as FilaSustitucion["reason"])}
                >
                  {MOTIVOS.map((m) => (
                    <NativeSelectOption key={m.valor} value={m.valor}>
                      {m.texto}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>
            </div>

            {error && (
              <Alert variant="destructive" role="alert">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" className="h-11" onClick={onCerrar}>
            Cancelar
          </Button>
          <Button type="button" className="h-11" disabled={guardando || !items?.length} onClick={confirmar}>
            {guardando ? "Guardando…" : "Confirmar sustitución"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
