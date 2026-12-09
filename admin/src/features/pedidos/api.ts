// Cliente de la Edge Function pedidos (archivo 38): Pedidos ve los pedidos
// que los Cajeros Moviles cobran para las mesas y los entrega en su barra.
// Entra con email y contrasena (Supabase Auth); la barra la decide el servidor.

import { urlFuncion } from "@/lib/region"
import { RechazoCaja, SesionVencida, SinConexion } from "@/features/caja-online/api"

export type ContextoPedidos = { persona: string; club: string; barra: string; noche: string | null }

// Una linea del pedido: cantidad y si es normal, combo (con lo que lleva, en
// total) o promocion (con su nombre). tipo, promocion y componentes faltan si
// la funcion pedidos publicada es anterior.
export type LineaPedido = {
  nombre: string
  cantidad: number
  tipo?: "normal" | "combo" | "promocion"
  promocion?: string | null
  componentes?: { nombre: string; cantidad: number }[]
}

export type PedidoMesa = {
  venta: string
  ticket: string
  mesa: number
  nombreMesa: string | null
  estado: "pending" | "delivered"
  total: string
  efectivo: string
  mercadopago: string
  inicio: string
  cajero: string
  creado: string
  entregado: string | null
  entregadoPor: string | null
  lineas: LineaPedido[]
}

export type ApiPedidos = {
  contexto: () => Promise<ContextoPedidos>
  pedidos: () => Promise<PedidoMesa[]>
  entregar: (venta: string) => Promise<"delivered" | "already">
}

export function crearApiPedidos(config: {
  supabaseUrl: string
  publishableKey: string
  token: () => Promise<string | null>
  fetch?: typeof fetch
}): ApiPedidos {
  const f = config.fetch ?? fetch
  async function pedir<T>(cuerpo: Record<string, unknown>): Promise<T> {
    const token = await config.token()
    if (!token) throw new SesionVencida()
    let res: Response
    try {
      res = await f(urlFuncion(config.supabaseUrl, "pedidos"), {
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
    if (res.status === 401) throw new SesionVencida("Tu sesión venció o esta cuenta no es Pedidos con una barra asignada.")
    if (res.status === 404 && !datos?.code) throw new RechazoCaja("Falta desplegarla en Supabase (pedidos).", 404)
    if (!res.ok) {
      throw new RechazoCaja(typeof datos?.error === "string" ? datos.error : "No se pudo completar. Intentá de nuevo.", res.status)
    }
    return datos as T
  }
  return {
    contexto: async () => {
      const d = await pedir<ContextoPedidos>({ accion: "contexto" })
      return { persona: d.persona, club: d.club, barra: d.barra, noche: d.noche ?? null }
    },
    pedidos: async () => (await pedir<{ pedidos: PedidoMesa[] }>({ accion: "pedidos" })).pedidos ?? [],
    entregar: async (venta) =>
      (await pedir<{ resultado: "delivered" | "already" }>({ accion: "entregar", venta })).resultado,
  }
}

// Como se pago, en una linea: "Inicio $30.000 · Efectivo $4.000".
export function comoSePago(p: Pick<PedidoMesa, "inicio" | "efectivo" | "mercadopago">, monto: (v: string) => string) {
  const partes: string[] = []
  if (Number(p.inicio) > 0) partes.push(`Inicio ${monto(p.inicio)}`)
  if (Number(p.efectivo) > 0) partes.push(`Efectivo ${monto(p.efectivo)}`)
  if (Number(p.mercadopago) > 0) partes.push(`Mercado Pago ${monto(p.mercadopago)}`)
  return partes.join(" · ") || "Sin cargo"
}
