// Cliente de la Edge Function caja-online (CLAUDE.md, reglas 48 a 56).
// La Caja online entra con email y contrasena (Supabase Auth): cada pedido
// lleva el access token de su sesion. Club, caja y barra los decide el
// servidor; precio, promocion e impuestos los calcula la base. El aparato
// manda solo productos, cantidades y el efectivo.

import { formatearMonto } from "@/lib/formato"
import { urlFuncion } from "@/lib/region"

// Promocion vigente ahora en la barra de la caja (la calcula el servidor con
// la misma regla que el cobro). Solo para mostrar: el descuento lo aplica la
// base al cotizar.
export type PromocionCaja = {
  id: string
  producto: string
  nombre: string
  tipo: string
  porcentaje: string | null
  monto: string | null
  lleva: number | null
  paga: number | null
}

// "2x1", "20% OFF", "-$500 c/u".
export function etiquetaPromo(p: PromocionCaja): string {
  if (p.tipo === "nxm" && p.lleva && p.paga !== null) return `${p.lleva}x${p.paga}`
  if (p.tipo === "percentage" && p.porcentaje) return `${Number(p.porcentaje)}% OFF`
  if (p.tipo === "fixed_amount" && p.monto) return `-${formatearMonto(p.monto)} c/u`
  return "Promo"
}

export type ProductoCaja = {
  id: string
  nombre: string
  combo: boolean
  precio: string
  categoria: string | null
  foto: string | null
  // Disponible en la barra de la caja (saldo menos lo reservado por cobros
  // pendientes; archivo 30). null: una funcion vieja que no lo manda.
  stock: number | null
}

export type ContextoCaja = {
  // Caja online RRPP (archivo 33): da free o descuento sobre todo el carrito
  rrpp: boolean
  // Cajero Movil (archivo 38): vende mesas y cobra pedidos de mesas
  movil: boolean
  persona: string
  club: string
  caja: string
  barra: string
  noche_abierta: boolean
  mercadopago: { conectado: boolean; caja_configurada: boolean; prueba: boolean }
  productos: ProductoCaja[]
  categorias: { id: string; nombre: string }[]
  pendiente: string | null
  promociones: PromocionCaja[]
}

export type Cotizacion = {
  total: string
  // Cajero Movil: saldo del inicio de consumicion de la mesa (sin descontar este pedido)
  saldoInicio?: string | null
  // Total a precio de lista (solo con beneficio RRPP)
  lista?: string | null
  lineas: {
    producto: string
    nombre: string
    cantidad: number
    precio: string
    descuento: string
    promocion: string | null
    // free, percentage o fixed (beneficio RRPP de la linea)
    rrpp?: string | null
    total: string
  }[]
}

// Beneficio RRPP sobre todo el carrito: free ($0), % o precio fijo (lo que
// se cobra por el carrito). La base cotiza, controla el costo y el tope.
export type TipoBeneficio = "free" | "percentage" | "total"
export type BeneficioRrpp = { tipo: TipoBeneficio; valor: string | null; motivo: string }

export type EstadoCobro = "pending" | "approved" | "canceled" | "expired" | "amount_mismatch"

export const ETIQUETA_ESTADO: Record<EstadoCobro, string> = {
  pending: "Esperando pago",
  approved: "Pagado",
  canceled: "Cancelado",
  expired: "Vencido",
  amount_mismatch: "Monto distinto",
}

export type Cobro = {
  id: string
  estado: EstadoCobro
  total: string
  efectivo: string
  mercadopago: string
  orden: string | null
  qr: string | null
  vence: string
  pagoTardio: boolean
  creado: string
  ticket: string | null
  rrpp?: TipoBeneficio | null
  // Cajero Movil: venta de mesa ("table") o pedido; numero de mesa; pagado con el inicio
  tipo?: "products" | "table"
  mesa?: number | null
  inicio?: string
  lineas: { nombre: string; cantidad: number; total: string }[]
}

// Mesa del plano para el Cajero Movil: precio e inicio que cargo el
// administrador y su reserva en la noche abierta (o para la proxima).
export type EstadoMesa = "free" | "reserved" | "deposit" | "sold"
export type MesaMovil = {
  id: string
  piso: string
  sector: string | null
  color: string | null
  numero: number
  nombre: string | null
  lugares: number | null
  precio: string | null
  inicio: string | null
  reserva: string | null
  vendidaA: string | null
  vendidaPor: string | null
  cliente: string | null
  saldo: string | null
  cobrandose: boolean
  estado: EstadoMesa
  precioReserva: string | null
  pagado: string | null
  telefono: string | null
  nocheAbierta: boolean
}

// Que cobra el Cajero Movil: vender una mesa o un pedido de una mesa vendida.
// monto: una sena o una parte de lo que falta (sin monto = todo).
export type CobroMovil =
  | { mesa: { id: string; cliente: string | null; monto?: string | null } }
  | { consumo: { reserva: string; usar: boolean } }

export type Item = { product_id: string; quantity: number }

export class SinConexion extends Error {
  constructor() {
    super("Sin conexión. Revisá el wifi e intentá de nuevo.")
    this.name = "SinConexion"
  }
}
export class SesionVencida extends Error {
  constructor(mensaje = "Tu sesión venció o esta cuenta no es una Caja online activa con una caja asignada.") {
    super(mensaje)
    this.name = "SesionVencida"
  }
}
export class RechazoCaja extends Error {
  readonly status: number
  constructor(mensaje: string, status: number) {
    super(mensaje)
    this.name = "RechazoCaja"
    this.status = status
  }
}

export type ApiCajaOnline = {
  contexto: () => Promise<ContextoCaja>
  cotizar: (items: Item[], rrpp?: BeneficioRrpp | null, reserva?: string | null) => Promise<Cotizacion>
  cobrar: (
    id: string,
    items: Item[],
    efectivo: string,
    rrpp?: BeneficioRrpp | null,
    movil?: CobroMovil | null,
    // Con cuanto pago el cliente en efectivo, solo si hubo vuelto: queda en
    // Ventas (vuelto que salio de la caja y a que hora).
    pagaCon?: string | null,
  ) => Promise<Cobro>
  estado: (id: string) => Promise<Cobro>
  cancelar: (id: string) => Promise<Cobro>
  cobros: () => Promise<Cobro[]>
  mesas: () => Promise<MesaMovil[]>
  reservar: (id: string, mesa: string, cliente: string, telefono: string | null) => Promise<MesaMovil[]>
  cancelarReserva: (reserva: string, motivo: string) => Promise<MesaMovil[]>
}

export type ConfigApi = {
  supabaseUrl: string
  publishableKey: string
  token: () => Promise<string | null>
  fetch?: typeof fetch
}

export function crearApiCajaOnline(config: ConfigApi): ApiCajaOnline {
  const f = config.fetch ?? fetch
  async function pedir<T>(cuerpo: Record<string, unknown>): Promise<T> {
    const token = await config.token()
    if (!token) throw new SesionVencida()
    let res: Response
    try {
      res = await f(urlFuncion(config.supabaseUrl, "caja-online"), {
        method: "POST",
        headers: {
          apikey: config.publishableKey,
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(cuerpo),
      })
    } catch {
      throw new SinConexion()
    }
    const datos = (await res.json().catch(() => null)) as Record<string, unknown> | null
    if (res.status === 401) throw new SesionVencida()
    if (res.status === 404 && !datos?.code) {
      throw new RechazoCaja("Falta desplegarla en Supabase (caja-online).", 404)
    }
    if (!res.ok) {
      const mensaje = typeof datos?.error === "string" ? datos.error : "No se pudo completar. Intentá de nuevo."
      throw new RechazoCaja(mensaje, res.status)
    }
    return datos as T
  }
  return {
    contexto: async () => {
      const d = await pedir<ContextoCaja & { ok: true }>({ accion: "contexto" })
      return {
        rrpp: d.rrpp === true,
        movil: d.movil === true,
        persona: d.persona,
        club: d.club,
        caja: d.caja,
        barra: d.barra,
        noche_abierta: d.noche_abierta,
        mercadopago: d.mercadopago,
        productos: (d.productos ?? []).map((p) => ({
          ...p,
          stock: typeof p.stock === "number" && Number.isFinite(p.stock) ? p.stock : null,
        })),
        categorias: d.categorias,
        pendiente: d.pendiente,
        // Una funcion vieja (sin promociones) no rompe la caja
        promociones: Array.isArray(d.promociones) ? d.promociones : [],
      }
    },
    cotizar: async (items, rrpp, reserva) =>
      (
        await pedir<{ cotizacion: Cotizacion }>({
          accion: "cotizar",
          items,
          ...(rrpp ? { rrpp } : {}),
          ...(reserva ? { consumo: { reserva } } : {}),
        })
      ).cotizacion,
    cobrar: async (id, items, efectivo, rrpp, movil, pagaCon) =>
      (
        await pedir<{ cobro: Cobro }>({
          accion: "cobrar",
          id,
          items,
          efectivo,
          ...(rrpp ? { rrpp } : {}),
          ...(movil ?? {}),
          ...(pagaCon ? { pagaCon } : {}),
        })
      ).cobro,
    estado: async (id) => (await pedir<{ cobro: Cobro }>({ accion: "estado", id })).cobro,
    cancelar: async (id) => (await pedir<{ cobro: Cobro }>({ accion: "cancelar", id })).cobro,
    cobros: async () => (await pedir<{ cobros: Cobro[] }>({ accion: "cobros" })).cobros,
    mesas: async () => (await pedir<{ mesas: MesaMovil[] }>({ accion: "mesas" })).mesas ?? [],
    reservar: async (id, mesa, cliente, telefono) =>
      (await pedir<{ mesas: MesaMovil[] }>({ accion: "reservar", id, mesa, cliente, telefono })).mesas ?? [],
    cancelarReserva: async (reserva, motivo) =>
      (await pedir<{ mesas: MesaMovil[] }>({ accion: "cancelar_reserva", reserva, motivo })).mesas ?? [],
  }
}

// ---- Dinero en centavos (sin coma flotante) -------------------------

// "1.500,50", "1500.5", "1500" -> centavos. null si no es un monto valido.
export function aCentavos(texto: string): number | null {
  const t = texto.trim().replace(/\s/g, "")
  if (t === "") return 0
  let normal = t
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(t)) normal = t.replace(/\./g, "").replace(",", ".")
  else if (/^\d+,\d{1,2}$/.test(t)) normal = t.replace(",", ".")
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(normal)) return null
  const [entero, dec = ""] = normal.split(".")
  return Number(entero) * 100 + Number(dec.padEnd(2, "0"))
}

export function deCentavos(c: number): string {
  return `${Math.floor(c / 100)}.${String(c % 100).padStart(2, "0")}`
}

// Reparto del cobro: efectivo que escribe la caja y el resto por Mercado Pago.
export type Reparto = { ok: true; efectivo: number; mercadopago: number } | { ok: false; error: string }

// Minimo de una orden QR de Mercado Pago en Argentina ($15). El servidor lo
// vuelve a controlar (caja-online); aca es para avisar antes de cobrar.
export const MINIMO_QR_CENTAVOS = 1500

export function repartir(totalTexto: string, efectivoTexto: string): Reparto {
  const total = aCentavos(totalTexto)
  const efectivo = aCentavos(efectivoTexto)
  if (total === null) return { ok: false, error: "Total inválido." }
  if (efectivo === null) return { ok: false, error: "Escribí el efectivo como un monto (por ejemplo 2000 o 2.000,50)." }
  if (efectivo > total) return { ok: false, error: "El efectivo no puede superar el total." }
  const mercadopago = total - efectivo
  if (mercadopago > 0 && mercadopago < MINIMO_QR_CENTAVOS) {
    return {
      ok: false,
      error: "Mercado Pago acepta cobros con QR desde $15. Cobrá todo en efectivo o dejá al menos $15 para el QR.",
    }
  }
  return { ok: true, efectivo, mercadopago }
}

// Vuelto de un cobro en efectivo: lo que da el cliente menos el total.
export type Vuelto =
  { estado: "vacio" | "invalido" | "justo"; centavos: 0 } | { estado: "falta" | "vuelto"; centavos: number }

export function vuelto(totalTexto: string, pagaConTexto: string): Vuelto {
  if (pagaConTexto.trim() === "") return { estado: "vacio", centavos: 0 }
  const total = aCentavos(totalTexto)
  const paga = aCentavos(pagaConTexto)
  if (total === null || paga === null) return { estado: "invalido", centavos: 0 }
  if (paga < total) return { estado: "falta", centavos: total - paga }
  if (paga === total) return { estado: "justo", centavos: 0 }
  return { estado: "vuelto", centavos: paga - total }
}

// Carrito: producto -> cantidad (1 a 100 por producto, hasta 100 productos).
export type Carrito = Record<string, number>

export function sumar(c: Carrito, productoId: string, delta: number): Carrito {
  const n = Math.min(100, Math.max(0, (c[productoId] ?? 0) + delta))
  const nuevo = { ...c }
  if (n === 0) delete nuevo[productoId]
  else nuevo[productoId] = n
  return nuevo
}

// Cuantos mas se pueden sumar de un producto (Infinity si no se sabe).
export function quedan(p: Pick<ProductoCaja, "stock"> | undefined, enCarrito: number): number {
  if (!p || p.stock === null) return Infinity
  return Math.max(0, p.stock - enCarrito)
}

export function itemsDe(c: Carrito): Item[] {
  return Object.entries(c).map(([product_id, quantity]) => ({ product_id, quantity }))
}

// Cajero Movil: cuanto del inicio se usa en este pedido (hasta el total) y
// cuanto queda por pagar, en centavos. Solo para mostrar: la base lo decide.
export function conInicio(totalTexto: string, saldoTexto: string | null, usar: boolean) {
  const total = aCentavos(totalTexto) ?? 0
  const saldo = usar && saldoTexto ? (aCentavos(saldoTexto) ?? 0) : 0
  const inicio = Math.min(total, saldo)
  return { inicio, aPagar: total - inicio }
}
