// Lienzo SVG del plano (sin librerias: arrastrar, tamanio, rotacion,
// vertices, zoom y desplazamiento con mouse o con el dedo, pointer events).
// Coordenadas en metros. Lo usan el editor (Diseño) y la venta de mesas
// (Noche, solo lectura).
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react"
import { Maximize, Minus, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  anguloDesdeManija,
  centro,
  imantar,
  limitar,
  moverElemento,
  moverPoligono,
  nombreElemento,
  redimensionarDesdeCentro,
  redondear,
  rotarPunto,
  tamanioDesdeManija,
  type Elemento,
  type Plano,
  type Punto,
} from "@/lib/plano"

export type Seleccion = { tipo: "item" | "sector"; id: string } | { tipo: "contorno" } | null

export type EstiloMesa = { vendida: boolean; detalle?: string }

type Props = {
  plano: Plano
  editable: boolean
  seleccion: Seleccion
  onSeleccionar: (s: Seleccion) => void
  // final = false mientras se arrastra; true al soltar (va al historial).
  onCambio?: (plano: Plano, final: boolean) => void
  iman?: boolean
  // Dibujo de un poligono en curso (sector o contorno).
  dibujo?: Punto[] | null
  onPuntoDibujo?: (p: Punto) => void
  estiloMesa?: (e: Elemento) => EstiloMesa | null
  onTocarElemento?: (e: Elemento) => void
  // Alto fijo opcional; por defecto sigue la proporcion del piso.
  alto?: string
}

type Vista = { x: number; y: number; w: number; h: number }

type Gesto =
  | { tipo: "item"; id: string; inicio: Punto; original: Elemento; movio: boolean }
  | { tipo: "tamanio"; id: string; original: Elemento }
  | { tipo: "rotar"; id: string; original: Elemento; libre: boolean }
  | { tipo: "sector"; id: string; inicio: Punto; original: Punto[]; movio: boolean }
  | { tipo: "vertice"; destino: "sector" | "contorno"; id: string; indice: number }
  | { tipo: "pan"; inicioCliente: Punto; original: Vista; movio: boolean }

const PASO_IMAN = 0.25

const COLOR_TIPO: Record<Elemento["kind"], { relleno: string; borde: string }> = {
  table: { relleno: "var(--primary)", borde: "var(--primary)" },
  stage: { relleno: "#a855f7", borde: "#a855f7" },
  dj: { relleno: "#f43f5e", borde: "#f43f5e" },
  bathroom: { relleno: "#0ea5e9", borde: "#0ea5e9" },
  bar: { relleno: "#f59e0b", borde: "#f59e0b" },
  entrance: { relleno: "#10b981", borde: "#10b981" },
  stairs: { relleno: "#94a3b8", borde: "#94a3b8" },
}

function vistaInicial(plano: Plano): Vista {
  const margen = Math.max(1, Math.max(plano.width, plano.height) * 0.04)
  return { x: -margen, y: -margen, w: plano.width + margen * 2, h: plano.height + margen * 2 }
}

export function LienzoPlano({
  plano,
  editable,
  seleccion,
  onSeleccionar,
  onCambio,
  iman = true,
  dibujo = null,
  onPuntoDibujo,
  estiloMesa,
  onTocarElemento,
  alto,
}: Props) {
  const svgRef = useRef<SVGSVGElement>(null)
  const [vista, setVista] = useState<Vista>(() => vistaInicial(plano))
  const gesto = useRef<Gesto | null>(null)
  const punteros = useRef(new Map<number, Punto>())
  const pellizco = useRef<{ distancia: number; vista: Vista } | null>(null)
  const ultimo = useRef<Plano>(plano)
  ultimo.current = plano

  // Al cambiar de piso (otro tamanio), se vuelve a encuadrar.
  useEffect(() => {
    setVista(vistaInicial(plano))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plano.width, plano.height])

  const ajustar = (n: number) => (iman ? imantar(n, PASO_IMAN) : redondear(n))

  // Pantalla -> metros. getScreenCTM si existe; si no (pruebas), con la caja.
  const aPlano = useCallback(
    (clienteX: number, clienteY: number): Punto => {
      const svg = svgRef.current
      if (!svg) return [0, 0]
      const ctm = svg.getScreenCTM?.()
      if (ctm && typeof svg.createSVGPoint === "function") {
        const p = svg.createSVGPoint()
        p.x = clienteX
        p.y = clienteY
        const r = p.matrixTransform(ctm.inverse())
        return [r.x, r.y]
      }
      const caja = svg.getBoundingClientRect()
      const escala = Math.max(vista.w / (caja.width || 1), vista.h / (caja.height || 1))
      const ox = (caja.width - vista.w / escala) / 2
      const oy = (caja.height - vista.h / escala) / 2
      return [vista.x + (clienteX - caja.left - ox) * escala, vista.y + (clienteY - caja.top - oy) * escala]
    },
    [vista],
  )

  const zoom = useCallback((factor: number, foco?: Punto) => {
    setVista((v) => {
      const w = limitar(v.w * factor, 2, 1200)
      const h = (v.h * w) / v.w
      const [fx, fy] = foco ?? [v.x + v.w / 2, v.y + v.h / 2]
      return { x: fx - ((fx - v.x) * w) / v.w, y: fy - ((fy - v.y) * h) / v.h, w, h }
    })
  }, [])

  // Rueda: zoom alrededor del puntero (sin mover la pagina).
  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const rueda = (e: WheelEvent) => {
      e.preventDefault()
      zoom(e.deltaY > 0 ? 1.12 : 1 / 1.12, aPlano(e.clientX, e.clientY))
    }
    svg.addEventListener("wheel", rueda, { passive: false })
    return () => svg.removeEventListener("wheel", rueda)
  }, [zoom, aPlano])

  const cambiar = (nuevo: Plano, final: boolean) => onCambio?.(nuevo, final)

  const empezar = (e: ReactPointerEvent, g: Gesto) => {
    e.stopPropagation()
    gesto.current = g
    try {
      svgRef.current?.setPointerCapture?.(e.pointerId)
    } catch {
      /* sin captura (pruebas) */
    }
  }

  const alBajarFondo = (e: ReactPointerEvent<SVGSVGElement>) => {
    punteros.current.set(e.pointerId, [e.clientX, e.clientY])
    if (punteros.current.size === 2) {
      const [a, b] = [...punteros.current.values()]
      pellizco.current = { distancia: Math.hypot(a[0] - b[0], a[1] - b[1]), vista }
      gesto.current = null
      return
    }
    if (dibujo && onPuntoDibujo) {
      const [x, y] = aPlano(e.clientX, e.clientY)
      onPuntoDibujo([ajustar(limitar(x, 0, plano.width)), ajustar(limitar(y, 0, plano.height))])
      return
    }
    gesto.current = { tipo: "pan", inicioCliente: [e.clientX, e.clientY], original: vista, movio: false }
    try {
      svgRef.current?.setPointerCapture?.(e.pointerId)
    } catch {
      /* sin captura */
    }
  }

  const alMover = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (punteros.current.has(e.pointerId)) punteros.current.set(e.pointerId, [e.clientX, e.clientY])
    if (pellizco.current && punteros.current.size === 2) {
      const [a, b] = [...punteros.current.values()]
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1
      const base = pellizco.current.vista
      const factor = pellizco.current.distancia / d
      const w = limitar(base.w * factor, 2, 1200)
      const h = (base.h * w) / base.w
      setVista({ x: base.x + (base.w - w) / 2, y: base.y + (base.h - h) / 2, w, h })
      return
    }
    const g = gesto.current
    if (!g) return
    const p = aPlano(e.clientX, e.clientY)
    const actual = ultimo.current
    if (g.tipo === "pan") {
      const caja = svgRef.current?.getBoundingClientRect()
      const escala = caja && caja.width ? Math.max(g.original.w / caja.width, g.original.h / (caja.height || 1)) : 0.05
      const dx = (e.clientX - g.inicioCliente[0]) * escala
      const dy = (e.clientY - g.inicioCliente[1]) * escala
      if (Math.abs(dx) + Math.abs(dy) > 0.01) g.movio = true
      setVista({ ...g.original, x: g.original.x - dx, y: g.original.y - dy })
      return
    }
    if (g.tipo === "item") {
      const nx = g.original.x + (p[0] - g.inicio[0])
      const ny = g.original.y + (p[1] - g.inicio[1])
      const movido = moverElemento(g.original, ajustar(nx), ajustar(ny), actual)
      if (movido.x !== g.original.x || movido.y !== g.original.y) g.movio = true
      cambiar({ ...actual, items: actual.items.map((i) => (i.id === g.id ? movido : i)) }, false)
      return
    }
    if (g.tipo === "tamanio") {
      const t = tamanioDesdeManija(g.original, p)
      const nuevo = redimensionarDesdeCentro(g.original, ajustar(t.ancho), ajustar(t.alto))
      cambiar({ ...actual, items: actual.items.map((i) => (i.id === g.id ? nuevo : i)) }, false)
      return
    }
    if (g.tipo === "rotar") {
      const rotation = anguloDesdeManija(g.original, p, e.shiftKey)
      cambiar({ ...actual, items: actual.items.map((i) => (i.id === g.id ? { ...i, rotation } : i)) }, false)
      return
    }
    if (g.tipo === "sector") {
      const puntos = moverPoligono(g.original, ajustar(p[0] - g.inicio[0]), ajustar(p[1] - g.inicio[1]), actual)
      g.movio = true
      cambiar({ ...actual, sectors: actual.sectors.map((s) => (s.id === g.id ? { ...s, points: puntos } : s)) }, false)
      return
    }
    if (g.tipo === "vertice") {
      const q: Punto = [ajustar(limitar(p[0], 0, actual.width)), ajustar(limitar(p[1], 0, actual.height))]
      if (g.destino === "contorno" && actual.outline) {
        cambiar({ ...actual, outline: actual.outline.map((v, i) => (i === g.indice ? q : v)) }, false)
      } else {
        cambiar(
          {
            ...actual,
            sectors: actual.sectors.map((s) =>
              s.id === g.id ? { ...s, points: s.points.map((v, i) => (i === g.indice ? q : v)) } : s,
            ),
          },
          false,
        )
      }
    }
  }

  const alSoltar = (e: ReactPointerEvent<SVGSVGElement>) => {
    punteros.current.delete(e.pointerId)
    if (punteros.current.size < 2) pellizco.current = null
    const g = gesto.current
    gesto.current = null
    if (!g) return
    if (g.tipo === "pan") {
      if (!g.movio && editable) onSeleccionar(null)
      return
    }
    // Un toque sin arrastre no va al historial.
    if ((g.tipo === "item" || g.tipo === "sector") && !g.movio) return
    cambiar(ultimo.current, true)
  }

  const sel = seleccion
  const itemSel = sel?.tipo === "item" ? plano.items.find((i) => i.id === sel.id) : undefined
  const sectorSel = sel?.tipo === "sector" ? plano.sectors.find((s) => s.id === sel.id) : undefined
  const escalaTexto = Math.max(0.35, Math.min(vista.w, vista.h) / 45)
  const manija = escalaTexto * 0.55

  const grilla = useMemo(() => {
    const lineas: { d: string; mayor: boolean }[] = []
    for (let x = 0; x <= plano.width; x++) lineas.push({ d: `M${x} 0V${plano.height}`, mayor: x % 5 === 0 })
    for (let y = 0; y <= plano.height; y++) lineas.push({ d: `M0 ${y}H${plano.width}`, mayor: y % 5 === 0 })
    return lineas
  }, [plano.width, plano.height])

  return (
    <div
      className="relative w-full min-w-0 overflow-hidden rounded-lg border border-border bg-muted/30"
      style={
        alto
          ? { height: alto }
          : { aspectRatio: `${plano.width} / ${plano.height}`, maxHeight: "min(72vh, 680px)", minHeight: 260 }
      }
    >
      <svg
        ref={svgRef}
        role="img"
        aria-label={`Plano de ${plano.name}`}
        className="h-full w-full touch-none select-none"
        viewBox={`${vista.x} ${vista.y} ${vista.w} ${vista.h}`}
        preserveAspectRatio="xMidYMid meet"
        onPointerDown={alBajarFondo}
        onPointerMove={alMover}
        onPointerUp={alSoltar}
        onPointerCancel={alSoltar}
        style={{ cursor: dibujo ? "crosshair" : "grab" }}
      >
        <rect x={0} y={0} width={plano.width} height={plano.height} fill="var(--card)" />
        <g stroke="var(--border)" strokeWidth={0.02} aria-hidden="true">
          {grilla.map((l, i) => (
            <path key={i} d={l.d} strokeWidth={l.mayor ? 0.05 : 0.02} opacity={l.mayor ? 0.9 : 0.6} />
          ))}
        </g>
        {plano.outline && plano.outline.length >= 3 ? (
          <polygon
            data-testid="contorno"
            points={plano.outline.map((p) => p.join(",")).join(" ")}
            fill="none"
            stroke={sel?.tipo === "contorno" ? "var(--primary)" : "var(--foreground)"}
            strokeWidth={0.25}
            strokeLinejoin="round"
            onPointerDown={(e) => {
              if (!editable || dibujo) return
              e.stopPropagation()
              onSeleccionar({ tipo: "contorno" })
            }}
            style={{ cursor: editable ? "pointer" : "default" }}
          />
        ) : (
          <rect x={0} y={0} width={plano.width} height={plano.height} fill="none" stroke="var(--muted-foreground)" strokeWidth={0.08} />
        )}

        {plano.sectors.map((s) => {
          const minX = Math.min(...s.points.map((p) => p[0]))
          const minY = Math.min(...s.points.map((p) => p[1]))
          const elegido = sel?.tipo === "sector" && sel.id === s.id
          return (
            <g key={s.id} aria-label={`Sector ${s.name}`}>
              <polygon
                points={s.points.map((p) => p.join(",")).join(" ")}
                fill={s.color}
                fillOpacity={0.16}
                stroke={s.color}
                strokeWidth={elegido ? 0.14 : 0.07}
                strokeDasharray={elegido ? undefined : "0.3 0.15"}
                onPointerDown={(e) => {
                  if (!editable || dibujo) return
                  onSeleccionar({ tipo: "sector", id: s.id })
                  const p = aPlano(e.clientX, e.clientY)
                  empezar(e, { tipo: "sector", id: s.id, inicio: p, original: s.points, movio: false })
                }}
                style={{ cursor: editable ? "move" : "default" }}
              />
              <text
                x={minX + escalaTexto * 0.4}
                y={minY + escalaTexto * 0.4}
                textAnchor="start"
                dominantBaseline="hanging"
                fontSize={escalaTexto * 0.9}
                fontWeight={600}
                fill={s.color}
                pointerEvents="none"
              >
                {s.name}
              </text>
            </g>
          )
        })}

        {plano.items.map((i) => {
          const [cx, cy] = centro(i)
          const color = COLOR_TIPO[i.kind]
          const estilo = i.kind === "table" ? estiloMesa?.(i) : null
          const vendida = estilo?.vendida ?? false
          const elegido = sel?.tipo === "item" && sel.id === i.id
          const forma =
            i.shape === "circle" ? (
              <ellipse cx={cx} cy={cy} rx={i.width / 2} ry={i.height / 2} />
            ) : (
              <rect x={i.x} y={i.y} width={i.width} height={i.height} rx={i.kind === "table" ? 0.12 : 0.06} />
            )
          const texto =
            i.kind === "table" ? String(i.table_number ?? "?") : i.kind === "dj" ? "DJ" : (i.label ?? "")
          return (
            <g
              key={i.id}
              role="button"
              tabIndex={0}
              aria-label={nombreElemento(i) + (estilo ? (vendida ? " (vendida)" : " (libre)") : "")}
              aria-pressed={elegido}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault()
                  if (onTocarElemento) onTocarElemento(i)
                  else onSeleccionar({ tipo: "item", id: i.id })
                }
              }}
              onPointerDown={(e) => {
                if (dibujo) return
                if (!editable) {
                  e.stopPropagation()
                  onTocarElemento?.(i)
                  return
                }
                onSeleccionar({ tipo: "item", id: i.id })
                empezar(e, { tipo: "item", id: i.id, inicio: aPlano(e.clientX, e.clientY), original: i, movio: false })
              }}
              style={{ cursor: editable ? "move" : "pointer", outline: "none" }}
            >
              <g
                transform={i.rotation ? `rotate(${i.rotation} ${cx} ${cy})` : undefined}
                fill={vendida ? "var(--primary)" : color.relleno}
                fillOpacity={vendida ? 0.9 : i.kind === "dj" ? 0.75 : 0.22}
                stroke={estilo && !vendida ? "var(--muted-foreground)" : color.borde}
                strokeWidth={elegido ? 0.12 : 0.06}
                strokeDasharray={i.kind === "stage" ? "0.25 0.12" : undefined}
              >
                {forma}
                {i.kind === "stairs" &&
                  Array.from({ length: Math.max(2, Math.floor(i.height / 0.35)) }, (_, k) => (
                    <line
                      key={k}
                      x1={i.x}
                      x2={i.x + i.width}
                      y1={i.y + ((k + 1) * i.height) / (Math.floor(i.height / 0.35) + 1)}
                      y2={i.y + ((k + 1) * i.height) / (Math.floor(i.height / 0.35) + 1)}
                      strokeWidth={0.04}
                    />
                  ))}
              </g>
              <text
                x={cx}
                y={cy}
                textAnchor="middle"
                dominantBaseline="middle"
                fontSize={
                  i.kind === "table"
                    ? Math.min(i.width, i.height) * 0.45
                    : Math.min(escalaTexto * 0.8, Math.max(0.25, i.height * 0.45))
                }
                fontWeight={700}
                fill={vendida ? "var(--primary-foreground)" : i.kind === "dj" ? "#fff" : "var(--foreground)"}
                pointerEvents="none"
              >
                {texto}
              </text>
              {estilo?.detalle && (
                <text
                  x={cx}
                  y={i.y + i.height + escalaTexto * 0.45}
                  textAnchor="middle"
                  fontSize={escalaTexto * 0.5}
                  fill="var(--muted-foreground)"
                  pointerEvents="none"
                >
                  {estilo.detalle}
                </text>
              )}
            </g>
          )
        })}

        {/* Manijas del elemento elegido: tamanio (esquina) y rotacion (arriba) */}
        {editable && itemSel && !dibujo && (
          <Manijas
            e={itemSel}
            r={manija}
            onTamanio={(ev) => empezar(ev, { tipo: "tamanio", id: itemSel.id, original: itemSel })}
            onRotar={(ev) => empezar(ev, { tipo: "rotar", id: itemSel.id, original: itemSel, libre: false })}
          />
        )}
        {editable && sectorSel && !dibujo &&
          sectorSel.points.map((p, k) => (
            <circle
              key={k}
              cx={p[0]}
              cy={p[1]}
              r={manija}
              fill="var(--background)"
              stroke={sectorSel.color}
              strokeWidth={0.08}
              aria-label={`Punto ${k + 1} del sector ${sectorSel.name}`}
              onPointerDown={(ev) => empezar(ev, { tipo: "vertice", destino: "sector", id: sectorSel.id, indice: k })}
              style={{ cursor: "crosshair" }}
            />
          ))}
        {editable && sel?.tipo === "contorno" && plano.outline && !dibujo &&
          plano.outline.map((p, k) => (
            <circle
              key={k}
              cx={p[0]}
              cy={p[1]}
              r={manija}
              fill="var(--background)"
              stroke="var(--primary)"
              strokeWidth={0.08}
              onPointerDown={(ev) => empezar(ev, { tipo: "vertice", destino: "contorno", id: "", indice: k })}
              style={{ cursor: "crosshair" }}
            />
          ))}

        {dibujo && dibujo.length > 0 && (
          <g pointerEvents="none">
            <polyline
              points={dibujo.map((p) => p.join(",")).join(" ")}
              fill="var(--primary)"
              fillOpacity={0.12}
              stroke="var(--primary)"
              strokeWidth={0.1}
              strokeDasharray="0.3 0.15"
            />
            {dibujo.map((p, k) => (
              <circle key={k} cx={p[0]} cy={p[1]} r={manija * 0.8} fill="var(--primary)" />
            ))}
          </g>
        )}
      </svg>

      <div className="absolute right-2 bottom-2 flex flex-row gap-1 sm:flex-col">
        <Button type="button" size="icon" variant="secondary" className="size-11" aria-label="Acercar" onClick={() => zoom(1 / 1.25)}>
          <Plus />
        </Button>
        <Button type="button" size="icon" variant="secondary" className="size-11" aria-label="Alejar" onClick={() => zoom(1.25)}>
          <Minus />
        </Button>
        <Button
          type="button"
          size="icon"
          variant="secondary"
          className="size-11"
          aria-label="Ver el piso entero"
          onClick={() => setVista(vistaInicial(plano))}
        >
          <Maximize />
        </Button>
      </div>
    </div>
  )
}

function Manijas({
  e,
  r,
  onTamanio,
  onRotar,
}: {
  e: Elemento
  r: number
  onTamanio: (ev: ReactPointerEvent) => void
  onRotar: (ev: ReactPointerEvent) => void
}) {
  const c = centro(e)
  const esquina = rotarPunto([e.x + e.width, e.y + e.height], c, e.rotation)
  const arriba = rotarPunto([c[0], e.y - r * 2.2], c, e.rotation)
  const borde = rotarPunto([c[0], e.y], c, e.rotation)
  return (
    <g>
      <line x1={borde[0]} y1={borde[1]} x2={arriba[0]} y2={arriba[1]} stroke="var(--primary)" strokeWidth={0.05} />
      <circle
        cx={arriba[0]}
        cy={arriba[1]}
        r={r}
        fill="var(--primary)"
        aria-label="Girar"
        onPointerDown={onRotar}
        style={{ cursor: "grab" }}
      />
      <rect
        x={esquina[0] - r}
        y={esquina[1] - r}
        width={r * 2}
        height={r * 2}
        fill="var(--background)"
        stroke="var(--primary)"
        strokeWidth={0.08}
        aria-label="Cambiar tamaño"
        onPointerDown={onTamanio}
        style={{ cursor: "nwse-resize" }}
      />
    </g>
  )
}
