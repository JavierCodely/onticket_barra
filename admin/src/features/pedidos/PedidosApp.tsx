// Pedidos (archivo 38): los pedidos que los Cajeros Moviles cobran para las
// mesas llegan a la barra de esta persona. Se ve la mesa, que lleva, como se
// pago y cuanto se desconto del inicio de consumicion; se marca Entregado
// manteniendo apretado (un toque no entrega). Pensada para celular o tableta.

import { useCallback, useEffect, useState } from "react"
import { Armchair, CheckCircle2, LogOut, RefreshCw } from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ThemeToggle } from "@/features/theme/ThemeToggle"
import { BotonMantener } from "@/features/caja-online/BotonMantener"
import { SesionVencida } from "@/features/caja-online/api"
import { formatearHora, formatearMonto } from "@/lib/formato"
import { type ApiPedidos, comoSePago, type ContextoPedidos, type LineaPedido, type PedidoMesa } from "./api"

type Props = {
  api: ApiPedidos
  onSalir: () => void
  // Cada cuanto se vuelven a leer los pedidos.
  refrescoMs?: number
  mantenerMs?: number
}

export function PedidosApp({ api, onSalir, refrescoMs = 5000, mantenerMs }: Props) {
  const [ctx, setCtx] = useState<ContextoPedidos | null>(null)
  const [pedidos, setPedidos] = useState<PedidoMesa[]>([])
  const [vista, setVista] = useState<"pendientes" | "entregados">("pendientes")
  const [error, setError] = useState<string | null>(null)
  const [vencida, setVencida] = useState(false)
  const [entregando, setEntregando] = useState<string | null>(null)

  const manejar = useCallback((e: unknown, fallback: string) => {
    if (e instanceof SesionVencida) setVencida(true)
    else setError(e instanceof Error ? e.message : fallback)
  }, [])

  const leer = useCallback(async () => {
    try {
      const [c, p] = await Promise.all([api.contexto(), api.pedidos()])
      setCtx(c)
      setPedidos(p)
      setError(null)
    } catch (e) {
      manejar(e, "No se pudieron leer los pedidos.")
    }
  }, [api, manejar])

  useEffect(() => {
    void leer()
    const t = setInterval(() => void leer(), refrescoMs)
    return () => clearInterval(t)
  }, [leer, refrescoMs])

  async function entregar(p: PedidoMesa) {
    setEntregando(p.venta)
    setError(null)
    try {
      await api.entregar(p.venta)
      setPedidos((lista) =>
        lista.map((x) =>
          x.venta === p.venta ? { ...x, estado: "delivered", entregado: new Date().toISOString() } : x,
        ),
      )
      void leer()
    } catch (e) {
      manejar(e, "No se pudo marcar entregado.")
    } finally {
      setEntregando(null)
    }
  }

  if (vencida) {
    return (
      <Pantalla>
        <Alert variant="destructive">
          <AlertTitle>Sesión vencida</AlertTitle>
          <AlertDescription>
            Tu sesión venció, o esta cuenta no es Pedidos activo con una barra asignada. Volvé a entrar.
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
        {error ? (
          <>
            <Alert variant="destructive">
              <AlertTitle>No se pudo cargar</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
            <Button onClick={() => void leer()} className="min-h-11">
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

  const pendientes = pedidos.filter((p) => p.estado === "pending")
  const entregados = pedidos.filter((p) => p.estado === "delivered").reverse()
  const lista = vista === "pendientes" ? pendientes : entregados

  return (
    <div className="mx-auto flex min-h-svh w-full max-w-2xl flex-col fondo-noche text-foreground">
      <header className="flex items-center justify-between gap-2 border-b px-4 py-2">
        <div className="min-w-0">
          <p className="truncate font-semibold">Pedidos · {ctx.barra}</p>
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

      <main className="flex flex-1 flex-col gap-3 px-4 py-3">
        {!ctx.noche && (
          <Alert>
            <AlertTitle>No hay una noche iniciada</AlertTitle>
            <AlertDescription>Los pedidos aparecen cuando el encargado inicia la noche.</AlertDescription>
          </Alert>
        )}
        {error && (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <div className="flex items-center gap-2">
          <div className="grid flex-1 grid-cols-2 gap-1.5" role="group" aria-label="Estado">
            <Button
              variant={vista === "pendientes" ? "default" : "outline"}
              aria-pressed={vista === "pendientes"}
              onClick={() => setVista("pendientes")}
              className="min-h-11"
            >
              Pendientes ({pendientes.length})
            </Button>
            <Button
              variant={vista === "entregados" ? "default" : "outline"}
              aria-pressed={vista === "entregados"}
              onClick={() => setVista("entregados")}
              className="min-h-11"
            >
              Entregados ({entregados.length})
            </Button>
          </div>
          <Button variant="outline" size="icon" aria-label="Actualizar" onClick={() => void leer()} className="size-11">
            <RefreshCw />
          </Button>
        </div>

        <ul className="flex flex-col gap-2" aria-label={vista === "pendientes" ? "Pedidos pendientes" : "Pedidos entregados"}>
          {lista.map((p) => (
            <li
              key={p.venta}
              aria-label={`Mesa ${p.mesa}, ${p.ticket}`}
              className="flex flex-col gap-2 rounded-lg border-2 p-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <Armchair className="size-6 shrink-0 text-primary" aria-hidden />
                  <div className="min-w-0">
                    <p className="numero-display text-2xl leading-none font-bold">Mesa {p.mesa}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {[p.nombreMesa, p.ticket, formatearHora(p.creado), p.cajero].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                </div>
                {p.estado === "delivered" ? (
                  <Badge variant="success">Entregado</Badge>
                ) : (
                  <Badge variant="outline">Pendiente</Badge>
                )}
              </div>
              <ul className="flex flex-col gap-2 text-base font-medium">
                {p.lineas.map((l, i) => (
                  <LineaDelPedido key={i} linea={l} />
                ))}
              </ul>
              <p className="text-xs text-muted-foreground tabular-nums">
                {formatearMonto(p.total)} · {comoSePago(p, formatearMonto)}
              </p>
              {p.estado === "pending" ? (
                <BotonMantener
                  ms={mantenerMs}
                  onConfirmar={() => void entregar(p)}
                  cargando={entregando === p.venta}
                  disabled={entregando !== null}
                  textoCargando="Entregando…"
                >
                  <CheckCircle2 className="size-5" /> Entregado
                </BotonMantener>
              ) : (
                p.entregado && (
                  <p className="text-xs text-muted-foreground">
                    Entregado {formatearHora(p.entregado)}
                    {p.entregadoPor && ` por ${p.entregadoPor}`}
                  </p>
                )
              )}
            </li>
          ))}
          {lista.length === 0 && (
            <li className="rounded-lg border p-6 text-center text-muted-foreground">
              {vista === "pendientes" ? "No hay pedidos pendientes." : "Todavía no se entregó ninguno."}
            </li>
          )}
        </ul>
      </main>
    </div>
  )
}

function Pantalla({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto flex min-h-svh w-full max-w-md flex-col justify-center gap-3 fondo-noche p-4 text-foreground">
      {children}
    </div>
  )
}

// Cantidad y nombre, con su tipo: Normal, Combo (y lo que lleva, en total) o
// Promo (con el nombre de la promocion).
function LineaDelPedido({ linea }: { linea: LineaPedido }) {
  const componentes = linea.componentes ?? []
  const tipo = linea.tipo ?? (componentes.length > 0 ? "combo" : linea.promocion ? "promocion" : "normal")
  return (
    <li>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span>
          <span className="tabular-nums">{linea.cantidad}</span> × {linea.nombre}
        </span>
        {tipo === "combo" ? (
          <Badge variant="secondary">Combo</Badge>
        ) : tipo === "promocion" ? (
          <Badge variant="secondary">Promo{linea.promocion ? ` · ${linea.promocion}` : ""}</Badge>
        ) : (
          <Badge variant="outline" className="text-muted-foreground">
            Normal
          </Badge>
        )}
      </div>
      {componentes.length > 0 && (
        <ul className="mt-1 ml-5 text-sm font-normal text-muted-foreground" aria-label={`Lleva ${linea.nombre}`}>
          {componentes.map((c, j) => (
            <li key={j}>
              <span className="tabular-nums">{c.cantidad}</span> × {c.nombre}
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}
