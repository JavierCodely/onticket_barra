// Plano del club (archivo 37): pisos, sectores y elementos, en metros desde
// la esquina superior izquierda del piso. Todo lo de aca es puro (sin red):
// geometria del editor SVG, valores por defecto y el pedido que se manda a
// public.venue_floor_save. La base vuelve a validar todo (regla 3) y
// calcula el sector de cada elemento.

export type Punto = [number, number]

export type TipoElemento = "table" | "stage" | "dj" | "bathroom" | "bar" | "entrance" | "stairs"
export type Forma = "rect" | "circle"

export type Piso = {
  id: string
  name: string
  sort_order: number
  width: number
  height: number
  outline: Punto[] | null
  revision: number
}

export type Sector = {
  id: string
  name: string
  color: string
  points: Punto[]
  sort_order: number
}

export type Elemento = {
  id: string
  kind: TipoElemento
  shape: Forma
  x: number
  y: number
  width: number
  height: number
  rotation: number
  label: string | null
  table_number: number | null
  seats: number | null
  // Mesa (archivo 37): precio de la venta y el inicio de consumicion (texto,
  // dinero sin coma flotante). Sin precio la mesa no se vende.
  price?: string | null
  consumption_amount?: string | null
  sector_id?: string | null
}

// Lo que se edita de un piso (sin id ni revision).
export type Plano = {
  name: string
  width: number
  height: number
  outline: Punto[] | null
  sectors: Sector[]
  items: Elemento[]
}

export const LIMITE_METROS = 500
export const MIN_LADO = 0.3

// Catalogo de elementos: nombre en pantalla, tamanio inicial y forma.
export const ELEMENTOS: Record<TipoElemento, { nombre: string; ancho: number; alto: number; forma: Forma }> = {
  table: { nombre: "Mesa", ancho: 1.2, alto: 1.2, forma: "circle" },
  stage: { nombre: "Escenario", ancho: 8, alto: 4, forma: "rect" },
  dj: { nombre: "Cabina de DJ", ancho: 3, alto: 1.5, forma: "rect" },
  bathroom: { nombre: "Baños", ancho: 3, alto: 3, forma: "rect" },
  bar: { nombre: "Barra", ancho: 6, alto: 1.2, forma: "rect" },
  entrance: { nombre: "Entrada", ancho: 2.5, alto: 0.6, forma: "rect" },
  stairs: { nombre: "Escalera", ancho: 2, alto: 3, forma: "rect" },
}

export const ORDEN_ELEMENTOS: TipoElemento[] = ["table", "stage", "dj", "bathroom", "bar", "entrance", "stairs"]

// Colores para sectores: se proponen en orden; la persona puede elegir otro.
export const COLORES_SECTOR = [
  "#8b5cf6",
  "#e11d48",
  "#2563eb",
  "#059669",
  "#d97706",
  "#0891b2",
  "#db2777",
  "#65a30d",
]

export function redondear(n: number, paso = 0.01): number {
  return Number((Math.round(n / paso) * paso).toFixed(2)) || 0
}

export function limitar(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n))
}

// Iman: lleva al multiplo de `paso` mas cercano.
export function imantar(n: number, paso: number): number {
  if (paso <= 0) return redondear(n)
  return redondear(Math.round(n / paso) * paso)
}

export function centro(e: Pick<Elemento, "x" | "y" | "width" | "height">): Punto {
  return [e.x + e.width / 2, e.y + e.height / 2]
}

export function rotarPunto([x, y]: Punto, [cx, cy]: Punto, grados: number): Punto {
  const r = (grados * Math.PI) / 180
  const c = Math.cos(r)
  const s = Math.sin(r)
  return [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c]
}

// Mismo criterio que private.venue_point_in_polygon (rayo a la derecha).
export function puntoEnPoligono([px, py]: Punto, puntos: Punto[]): boolean {
  if (puntos.length < 3) return false
  let dentro = false
  for (let i = 0, j = puntos.length - 1; i < puntos.length; j = i++) {
    const [xi, yi] = puntos[i]
    const [xj, yj] = puntos[j]
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) dentro = !dentro
  }
  return dentro
}

// Sector de un elemento, como lo calcula la base: el ultimo por orden que
// contiene su centro. Sirve para mostrarlo antes de guardar.
export function sectorDe(e: Elemento, sectores: Sector[]): Sector | null {
  const c = centro(e)
  const candidatos = sectores.filter((s) => puntoEnPoligono(c, s.points))
  if (candidatos.length === 0) return null
  return candidatos.reduce((a, b) => (b.sort_order >= a.sort_order ? b : a))
}

// Centro de masa de un poligono (para poner el nombre del sector).
export function centroide(puntos: Punto[]): Punto {
  let area = 0
  let cx = 0
  let cy = 0
  for (let i = 0, j = puntos.length - 1; i < puntos.length; j = i++) {
    const [x0, y0] = puntos[j]
    const [x1, y1] = puntos[i]
    const f = x0 * y1 - x1 * y0
    area += f
    cx += (x0 + x1) * f
    cy += (y0 + y1) * f
  }
  if (Math.abs(area) < 1e-9) {
    const n = puntos.length || 1
    return [puntos.reduce((a, p) => a + p[0], 0) / n, puntos.reduce((a, p) => a + p[1], 0) / n]
  }
  return [cx / (3 * area), cy / (3 * area)]
}

export function rectanguloComoPoligono(x: number, y: number, ancho: number, alto: number): Punto[] {
  return [
    [x, y],
    [x + ancho, y],
    [x + ancho, y + alto],
    [x, y + alto],
  ]
}

// Mover un elemento sin salirse del piso.
export function moverElemento(e: Elemento, x: number, y: number, piso: { width: number; height: number }): Elemento {
  return {
    ...e,
    x: redondear(limitar(x, 0, Math.max(0, piso.width - e.width))),
    y: redondear(limitar(y, 0, Math.max(0, piso.height - e.height))),
  }
}

// Cambiar el tamanio dejando quieto el centro (sirve igual con rotacion).
export function redimensionarDesdeCentro(e: Elemento, ancho: number, alto: number): Elemento {
  const [cx, cy] = centro(e)
  const w = redondear(limitar(ancho, MIN_LADO, 200))
  const h = e.shape === "circle" && e.kind === "table" ? w : redondear(limitar(alto, MIN_LADO, 200))
  return { ...e, width: w, height: h, x: redondear(Math.max(0, cx - w / 2)), y: redondear(Math.max(0, cy - h / 2)) }
}

// Tamanio a partir de la manija de la esquina: el puntero, llevado al marco
// del elemento (sin rotacion), da la mitad del ancho y del alto.
export function tamanioDesdeManija(e: Elemento, puntero: Punto): { ancho: number; alto: number } {
  const c = centro(e)
  const [lx, ly] = rotarPunto(puntero, c, -e.rotation)
  return { ancho: Math.abs(lx - c[0]) * 2, alto: Math.abs(ly - c[1]) * 2 }
}

// Angulo a partir de la manija de rotacion (arriba del elemento), de a 15
// grados salvo que se pida libre. Siempre en [0, 360).
export function anguloDesdeManija(e: Elemento, puntero: Punto, libre = false): number {
  const [cx, cy] = centro(e)
  const grados = (Math.atan2(puntero[1] - cy, puntero[0] - cx) * 180) / Math.PI + 90
  const paso = libre ? 1 : 15
  return normalizarAngulo(Math.round(grados / paso) * paso)
}

export function normalizarAngulo(g: number): number {
  const n = ((g % 360) + 360) % 360
  return Number((n >= 359.95 ? 0 : n).toFixed(1))
}

export function moverPoligono(puntos: Punto[], dx: number, dy: number, piso: { width: number; height: number }): Punto[] {
  const minX = Math.min(...puntos.map((p) => p[0]))
  const minY = Math.min(...puntos.map((p) => p[1]))
  const maxX = Math.max(...puntos.map((p) => p[0]))
  const maxY = Math.max(...puntos.map((p) => p[1]))
  const ddx = limitar(dx, -minX, piso.width - maxX)
  const ddy = limitar(dy, -minY, piso.height - maxY)
  return puntos.map(([x, y]) => [redondear(x + ddx), redondear(y + ddy)])
}

export function siguienteNumeroMesa(items: Elemento[], ocupados: number[] = []): number {
  const usados = new Set([...items.filter((i) => i.kind === "table").map((i) => i.table_number ?? 0), ...ocupados])
  let n = 1
  while (usados.has(n)) n++
  return n
}

export function nuevoElemento(
  id: string,
  kind: TipoElemento,
  centroVista: Punto,
  piso: { width: number; height: number },
  items: Elemento[],
  numerosDeOtrosPisos: number[] = [],
): Elemento {
  const d = ELEMENTOS[kind]
  const base: Elemento = {
    id,
    kind,
    shape: d.forma,
    x: 0,
    y: 0,
    width: d.ancho,
    height: d.alto,
    rotation: 0,
    label: kind === "table" ? null : d.nombre,
    table_number: kind === "table" ? siguienteNumeroMesa(items, numerosDeOtrosPisos) : null,
    seats: kind === "table" ? 4 : null,
    price: null,
    consumption_amount: null,
  }
  return moverElemento(base, imantar(centroVista[0] - d.ancho / 2, 0.25), imantar(centroVista[1] - d.alto / 2, 0.25), piso)
}

export function duplicarElemento(
  e: Elemento,
  id: string,
  piso: { width: number; height: number },
  items: Elemento[],
  numerosDeOtrosPisos: number[] = [],
): Elemento {
  const copia: Elemento = {
    ...e,
    id,
    sector_id: null,
    table_number: e.kind === "table" ? siguienteNumeroMesa(items, numerosDeOtrosPisos) : null,
  }
  return moverElemento(copia, e.x + 0.5, e.y + 0.5, piso)
}

// Nombre que se ve en el plano.
export function nombreElemento(e: Pick<Elemento, "kind" | "label" | "table_number">): string {
  if (e.kind === "table") return e.label ? `Mesa ${e.table_number ?? "?"} · ${e.label}` : `Mesa ${e.table_number ?? "?"}`
  return e.label ?? ELEMENTOS[e.kind].nombre
}

// Problemas que se ven antes de guardar (la base los vuelve a controlar).
export function problemasDelPlano(plano: Plano, numerosDeOtrosPisos: number[] = []): string[] {
  const problemas: string[] = []
  if (!plano.name.trim()) problemas.push("El piso necesita un nombre.")
  if (!(plano.width >= 5 && plano.width <= LIMITE_METROS && plano.height >= 5 && plano.height <= LIMITE_METROS)) {
    problemas.push("El tamaño del piso va de 5 a 500 metros por lado.")
  }
  const vistos = new Map<number, number>()
  for (const n of numerosDeOtrosPisos) vistos.set(n, (vistos.get(n) ?? 0) + 1)
  for (const i of plano.items) {
    if (i.kind !== "table") continue
    if (!Number.isInteger(i.table_number) || (i.table_number ?? 0) < 1 || (i.table_number ?? 0) > 9999) {
      problemas.push("Cada mesa necesita un número de 1 a 9999.")
      continue
    }
    vistos.set(i.table_number!, (vistos.get(i.table_number!) ?? 0) + 1)
  }
  const repetidos = [...vistos].filter(([, c]) => c > 1).map(([n]) => n).sort((a, b) => a - b)
  if (repetidos.length > 0) problemas.push(`Número de mesa repetido en el club: ${repetidos.join(", ")}.`)
  for (const s of plano.sectors) {
    if (!s.name.trim()) problemas.push("Cada sector necesita un nombre.")
    if (s.points.length < 3) problemas.push(`El sector «${s.name || "sin nombre"}» necesita al menos 3 puntos.`)
  }
  for (const i of plano.items) {
    if (i.label && i.label.trim().length > 40) problemas.push("Un nombre de elemento pasa de 40 letras.")
    if (i.kind !== "table" || !i.consumption_amount) continue
    if (!i.price) problemas.push(`La mesa ${i.table_number ?? "?"} tiene inicio de consumición pero no precio.`)
    else if (Number(i.consumption_amount) > Number(i.price)) {
      problemas.push(`El inicio de consumición de la mesa ${i.table_number ?? "?"} supera su precio.`)
    }
  }
  return [...new Set(problemas)]
}

// Pedido para public.venue_floor_save.
export function pedidoGuardar(plano: Plano) {
  return {
    p_floor: {
      name: plano.name.trim(),
      width: plano.width,
      height: plano.height,
      outline: plano.outline && plano.outline.length >= 3 ? plano.outline : null,
    },
    p_sectors: plano.sectors.map((s, i) => ({
      id: s.id,
      name: s.name.trim(),
      color: s.color.toLowerCase(),
      points: s.points,
      sort_order: i,
    })),
    p_items: plano.items.map((i) => ({
      id: i.id,
      kind: i.kind,
      shape: i.shape,
      x: i.x,
      y: i.y,
      width: i.width,
      height: i.height,
      rotation: i.rotation,
      label: i.label?.trim() ? i.label.trim() : null,
      table_number: i.kind === "table" ? i.table_number : null,
      seats: i.kind === "table" ? i.seats : null,
      price: i.kind === "table" ? (i.price ?? null) : null,
      consumption_amount: i.kind === "table" && i.price ? (i.consumption_amount ?? null) : null,
    })),
  }
}

// Historial de cambios del editor (deshacer / rehacer), con tope.
export type Historia<T> = { pasado: T[]; presente: T; futuro: T[] }

export function historiaNueva<T>(presente: T): Historia<T> {
  return { pasado: [], presente, futuro: [] }
}

export function historiaCambiar<T>(h: Historia<T>, nuevo: T, tope = 100): Historia<T> {
  if (nuevo === h.presente) return h
  return { pasado: [...h.pasado, h.presente].slice(-tope), presente: nuevo, futuro: [] }
}

export function historiaDeshacer<T>(h: Historia<T>): Historia<T> {
  if (h.pasado.length === 0) return h
  return { pasado: h.pasado.slice(0, -1), presente: h.pasado[h.pasado.length - 1], futuro: [h.presente, ...h.futuro] }
}

export function historiaRehacer<T>(h: Historia<T>): Historia<T> {
  if (h.futuro.length === 0) return h
  return { pasado: [...h.pasado, h.presente], presente: h.futuro[0], futuro: h.futuro.slice(1) }
}

// Numeros de la base (numeric llega como texto) a numero.
export function aNumero(v: unknown, porDefecto = 0): number {
  const n = typeof v === "number" ? v : Number(v)
  return Number.isFinite(n) ? n : porDefecto
}

// Monto escrito en el plano ("100.000", "100000", "1500,50") a texto con dos
// decimales; vacio o 0 = null; undefined si no es un monto.
export function montoDelPlano(texto: string): string | null | undefined {
  const t = texto.trim().replace(/\s|\$/g, "")
  if (t === "") return null
  let normal = t
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(t)) normal = t.replace(/\./g, "").replace(",", ".")
  else if (/^\d+,\d{1,2}$/.test(t)) normal = t.replace(",", ".")
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(normal)) return undefined
  const n = Number(normal)
  return n === 0 ? null : n.toFixed(2)
}
