import { useEffect, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { formatearHora } from "@/lib/formato"
import type { EscaneoNoche, EstadoEscaneo, RepositorioBarra } from "./repositorio"

type Props = {
  repo: RepositorioBarra
  barraId: string
  version: string
}

const ESTADO: Record<EstadoEscaneo, { texto: string; variante: "default" | "secondary" | "destructive" | "outline" }> =
  {
    retirado: { texto: "Retirado", variante: "default" },
    duplicado: { texto: "Duplicado", variante: "destructive" },
    esperando_venta: { texto: "Sin conexión", variante: "secondary" },
    por_subir: { texto: "Por subir", variante: "outline" },
  }

const LIMITE = 300

// Escaneos de todas las barras en la noche abierta (y los de este aparato
// que todavia no subieron). Solo lectura.
export function HistorialEscaneos({ repo, barraId, version }: Props) {
  const [escaneos, setEscaneos] = useState<EscaneoNoche[] | null>(null)
  const [busqueda, setBusqueda] = useState("")

  useEffect(() => {
    let activo = true
    void repo
      .escaneosDeLaNoche(LIMITE)
      .then((e) => activo && setEscaneos(e))
      .catch(() => activo && setEscaneos([]))
    return () => {
      activo = false
    }
  }, [repo, version])

  const q = busqueda.trim().toLowerCase()
  const visibles = (escaneos ?? []).filter(
    (e) => q === "" || e.ticket_number.toLowerCase().includes(q) || (e.barra ?? "").toLowerCase().includes(q),
  )

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <Label htmlFor="buscar-escaneo">Buscar ticket o barra</Label>
        <Input
          id="buscar-escaneo"
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          placeholder="C1-000123"
          className="h-11"
        />
      </div>
      <p className="text-xs text-muted-foreground">
        Escaneos de todas las barras en la noche en curso. "Sin conexión": la caja vendió sin internet y todavía no
        subió la venta; se pasa sola a Retirado.
      </p>
      <ul aria-label="Historial de escaneos" className="flex flex-col divide-y rounded-lg border">
        {escaneos !== null && visibles.length === 0 && (
          <li className="px-3 py-4 text-sm text-muted-foreground">Sin escaneos.</li>
        )}
        {visibles.map((e) => (
          <li key={e.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
            <span className="min-w-0">
              <span className="block truncate font-medium">{e.ticket_number}</span>
              <span className="block truncate text-muted-foreground">
                {e.location_id === barraId ? "Esta barra" : (e.barra ?? "Otra barra")} · {e.persona ?? "—"}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-2">
              <Badge variant={ESTADO[e.estado].variante}>{ESTADO[e.estado].texto}</Badge>
              <span className="tabular-nums text-muted-foreground">{formatearHora(e.occurred_at)}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
