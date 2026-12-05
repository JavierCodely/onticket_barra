// Repositorio de la barra contra la Edge Function barra (siempre online;
// decidido por el duenio del proyecto el 2026-11-17). Lo que cambia poco
// (llaves publicas, catalogo, cajas, categorias, depositos, noche) se
// guarda un minuto; ventas, retiros, stock e historial se leen cada vez.
import { urlFuncion } from "@/lib/region"
import type { LlaveQrPublica } from "@/lib/qr"
import type {
  Categoria,
  Deposito,
  EscaneoNoche,
  FilaRecarga,
  FilaSustitucion,
  ItemVenta,
  ProductoLocal,
  RecargaNoche,
  RepositorioBarra,
  ResultadoRetiro,
  StockProducto,
} from "./repositorio"

export type ConfigBarra = {
  supabaseUrl: string
  publishableKey: string
  fetch?: typeof fetch
}

// Sin internet (o el servidor no responde): la barra no puede registrar.
export class SinConexion extends Error {
  constructor() {
    super("Sin conexión. La barra necesita internet para registrar.")
    this.name = "SinConexion"
  }
}

// Token vencido o la persona ya no es bartender con barra: pedir el PIN.
export class SesionVencida extends Error {
  constructor() {
    super("Tu sesión venció. Ingresá tu PIN otra vez.")
    this.name = "SesionVencida"
  }
}

// Regla de negocio (422): el mensaje es para quien esta en la barra.
export class RechazoBarra extends Error {
  readonly codigo: string | null
  constructor(mensaje: string, codigo: string | null = null) {
    super(mensaje)
    this.codigo = codigo
    this.name = "RechazoBarra"
  }
}

export type ContextoBarra = {
  barra: string | null
  noche_abierta: boolean
  llaves: LlaveQrPublica[]
  productos: (ProductoLocal & { category_id: string | null; image_url: string | null; units_per_box: number | null })[]
  cajas: { id: string; name: string }[]
  categorias: Categoria[]
  depositos: Deposito[]
}

export type Avisos = {
  // Cada pedido avisa si hubo conexion (true) o no (false).
  alResponder?: (conectado: boolean) => void
  alVencer?: () => void
}

const VIDA_CONTEXTO_MS = 60_000

export function crearRepositorioOnline(
  config: ConfigBarra,
  token: () => string | null,
  avisos: Avisos = {},
  ahora: () => number = () => Date.now(),
): RepositorioBarra {
  const f = config.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a))
  const url = urlFuncion(config.supabaseUrl, "barra")

  async function llamar<T>(cuerpo: Record<string, unknown>): Promise<T> {
    const t = token()
    if (!t) {
      avisos.alVencer?.()
      throw new SesionVencida()
    }
    let res: Response
    try {
      res = await f(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: config.publishableKey, Authorization: `Bearer ${t}` },
        body: JSON.stringify(cuerpo),
        cache: "no-store",
      })
    } catch {
      avisos.alResponder?.(false)
      throw new SinConexion()
    }
    avisos.alResponder?.(true)
    if (res.status === 401) {
      avisos.alVencer?.()
      throw new SesionVencida()
    }
    const datos = (await res.json().catch(() => ({}))) as Record<string, unknown>
    if (res.status === 422 || res.status === 400) {
      throw new RechazoBarra(
        typeof datos.error === "string" ? datos.error : "No se pudo registrar.",
        typeof datos.code === "string" ? datos.code : null,
      )
    }
    if (!res.ok) throw new Error(`barra respondio ${res.status}`)
    return datos as T
  }

  let contexto: { valor: Promise<ContextoBarra>; hora: number } | null = null
  const leerContexto = (forzar = false): Promise<ContextoBarra> => {
    if (!forzar && contexto && ahora() - contexto.hora < VIDA_CONTEXTO_MS) return contexto.valor
    const valor = llamar<ContextoBarra>({ accion: "contexto" })
    contexto = { valor, hora: ahora() }
    // Si falla, la proxima vez se vuelve a pedir.
    valor.catch(() => {
      if (contexto?.valor === valor) contexto = null
    })
    return valor
  }

  return {
    refrescar: async () => {
      await leerContexto(true)
    },
    llavesPublicas: async (clubId) => (await leerContexto()).llaves.filter((k) => k.club_id === clubId),
    nombreCaja: async (id) => (await leerContexto()).cajas.find((c) => c.id === id)?.name ?? null,
    nombresProductos: async (ids) => {
      const productos = (await leerContexto()).productos
      return new Map(productos.filter((p) => ids.includes(p.id)).map((p) => [p.id, p.name]))
    },
    nombreBarra: async () => (await leerContexto()).barra,
    hayNocheAbierta: async () => (await leerContexto()).noche_abierta,
    retirar: async ({ id, ...datos }) => {
      const r = await llamar<ResultadoRetiro & { ok: true }>({ accion: "retirar", id, datos })
      return r.resultado === "ya_retirado"
        ? { resultado: "ya_retirado", previo: r.previo, venta_conocida: r.venta_conocida }
        : { resultado: r.resultado, venta_conocida: r.venta_conocida }
    },
    itemsDeVenta: async (saleId) =>
      (await llamar<{ items: ItemVenta[] | null }>({ accion: "items", sale_id: saleId })).items ?? [],
    productosParaEntregar: async () =>
      (await leerContexto()).productos.filter((p) => p.kind !== "combo" && p.active === 1),
    registrarSustitucion: async ({ id, ...datos }: FilaSustitucion) => {
      await llamar({ accion: "sustituir", id, datos })
    },
    depositos: async () => (await leerContexto()).depositos,
    categorias: async () => (await leerContexto()).categorias,
    stockBarra: async (_barraId, depositoId) =>
      (await llamar<{ stock: StockProducto[] }>({ accion: "stock", deposito_id: depositoId })).stock,
    registrarRecarga: async ({ id, ...datos }: FilaRecarga) => {
      await llamar({ accion: "recargar", id, datos })
    },
    recargasDeLaNoche: async (_barraId, limite) =>
      (await llamar<{ recargas: RecargaNoche[] }>({ accion: "recargas", limite })).recargas,
    escaneosDeLaNoche: async (limite) =>
      (await llamar<{ escaneos: EscaneoNoche[] }>({ accion: "historial", limite })).escaneos,
  }
}
