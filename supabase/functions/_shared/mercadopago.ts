// Cliente de la API de Mercado Pago (Argentina) para la Caja online.
//
// Ordenes QR dinamicas (API de Orders):
//   POST /v1/orders              crear (type "qr", config.qr.mode "dynamic")
//   GET  /v1/orders/{id}         leer (lo unico que se cree: el webhook solo avisa)
//   POST /v1/orders/{id}/cancel  cancelar
//   GET  /users/me               la cuenta del Access Token (site_id MLA)
//   GET  /pos?external_id=...    la caja (POS) existe en esa cuenta
//
// El token nunca se loguea ni se devuelve. fetch se inyecta: las pruebas
// nunca llaman a Mercado Pago de verdad.

export const API_MP = "https://api.mercadopago.com"
const ESPERA_MS = 10_000
const REGEX_ORDEN = /^[A-Za-z0-9_-]{1,64}$/

// Mercado Pago respondio con un error (o no respondio). status 0: sin red.
export class ErrorMP extends Error {
  constructor(
    public readonly status: number,
    public readonly codigo: string,
  ) {
    super(`Mercado Pago respondio ${status} (${codigo})`)
    this.name = "ErrorMP"
  }
}

export type OrdenMP = {
  id: string
  status: string
  statusDetail: string
  externalReference: string | null
  totalAmount: string | null
  userId: string | null
  externalPosId: string | null
  qrData: string | null
  paymentId: string | null
  // Lo cobrado (pagos procesados). null si todavia no se cobro.
  paidAmount: string | null
}

export type PedidoOrden = {
  // id del cobro: external_reference y X-Idempotency-Key (reintentar nunca
  // crea dos ordenes).
  id: string
  monto: string
  posExterno: string
  descripcion: string
  vence?: string // ISO 8601, por ejemplo PT10M
}

// esPrueba: la cuenta es de prueba segun Mercado Pago (tag "test_user" de
// GET /users/me; revision de seguridad M2).
export type CuentaMP = { id: string; nickname: string | null; siteId: string | null; esPrueba: boolean }

export type ClienteMP = {
  crearOrdenQR: (p: PedidoOrden) => Promise<OrdenMP>
  leerOrden: (id: string) => Promise<OrdenMP>
  cancelarOrden: (id: string) => Promise<OrdenMP>
  cuenta: () => Promise<CuentaMP>
  cajaExiste: (externalId: string) => Promise<boolean>
}

function texto(v: unknown): string | null {
  if (typeof v === "string" && v !== "") return v
  if (typeof v === "number" && Number.isFinite(v)) return String(v)
  return null
}

// Pasa un monto ("10000", "10000.5", 10000.5) a centavos. null si no es un monto.
// Mercado Pago no acepta una orden QR de menos de $15 (Argentina; responde
// 400 "Amount must be greater than or equal to 15.00").
export const MINIMO_QR_CENTAVOS = 1500

export function centavos(v: unknown): number | null {
  const t = texto(v)
  if (t === null || !/^\d{1,10}(\.\d{1,2})?$/.test(t)) return null
  const [entero, dec = ""] = t.split(".")
  return Number(entero) * 100 + Number(dec.padEnd(2, "0"))
}

export function montoDeCentavos(c: number): string {
  return `${Math.floor(c / 100)}.${String(c % 100).padStart(2, "0")}`
}

// Interpreta la orden que devuelve la API. Lo cobrado = suma de paid_amount
// (o amount) de los pagos procesados.
export function interpretarOrden(cuerpo: unknown): OrdenMP {
  const o = (typeof cuerpo === "object" && cuerpo !== null ? cuerpo : {}) as Record<string, unknown>
  const id = texto(o.id)
  if (!id || !REGEX_ORDEN.test(id)) throw new ErrorMP(502, "orden_invalida")
  const config = (o.config ?? {}) as Record<string, unknown>
  const qr = (config.qr ?? {}) as Record<string, unknown>
  const tipoRespuesta = (o.type_response ?? {}) as Record<string, unknown>
  const transacciones = (o.transactions ?? {}) as Record<string, unknown>
  const pagos = Array.isArray(transacciones.payments) ? (transacciones.payments as Record<string, unknown>[]) : []
  let cobrado = 0
  let hayCobro = false
  let paymentId: string | null = null
  for (const p of pagos) {
    paymentId = paymentId ?? texto(p.id)
    if (p.status === "processed") {
      const c = centavos(p.paid_amount ?? p.amount)
      if (c !== null) {
        cobrado += c
        hayCobro = true
      }
    }
  }
  return {
    id,
    status: texto(o.status) ?? "",
    statusDetail: texto(o.status_detail) ?? "",
    externalReference: texto(o.external_reference),
    totalAmount: texto(o.total_amount),
    userId: texto(o.user_id),
    externalPosId: texto(qr.external_pos_id),
    qrData: texto(tipoRespuesta.qr_data),
    paymentId,
    paidAmount: hayCobro ? montoDeCentavos(cobrado) : null,
  }
}

// Codigo del error de Mercado Pago, sin datos sensibles: la API de Orders
// responde {errors: [{code, message, details: [...]}]}; las viejas, {error}
// o {code}. Se recorta a 200 caracteres (va al log y nunca lleva el token).
export function codigoDeError(datos: unknown): string {
  const d = (datos && typeof datos === "object" ? datos : {}) as Record<string, unknown>
  const lista = Array.isArray(d.errors) ? (d.errors as unknown[]) : []
  const primero = (lista[0] && typeof lista[0] === "object" ? lista[0] : {}) as Record<string, unknown>
  const codigo = texto(primero.code) ?? texto(d.error) ?? texto(d.code) ?? "error"
  const detalles = Array.isArray(primero.details) ? primero.details : []
  const detalle = texto(detalles[0]) ?? texto(primero.message)
  return (detalle ? `${codigo}: ${detalle}` : codigo).replace(/[^ -~]/g, "").slice(0, 200)
}

export function clienteMP(token: string, f: typeof fetch = fetch): ClienteMP {
  async function pedir(metodo: string, ruta: string, cuerpo?: unknown, idempotencia?: string): Promise<unknown> {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: "application/json" }
    if (cuerpo !== undefined) headers["Content-Type"] = "application/json"
    if (idempotencia) headers["X-Idempotency-Key"] = idempotencia
    let res: Response
    try {
      res = await f(`${API_MP}${ruta}`, {
        method: metodo,
        headers,
        body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
        signal: AbortSignal.timeout(ESPERA_MS),
      })
    } catch {
      throw new ErrorMP(0, "sin_conexion")
    }
    const datos = await res.json().catch(() => null)
    if (!res.ok) {
      throw new ErrorMP(res.status, codigoDeError(datos))
    }
    return datos
  }
  const ruta = (id: string) => {
    if (!REGEX_ORDEN.test(id)) throw new ErrorMP(400, "orden_invalida")
    return `/v1/orders/${id}`
  }
  return {
    crearOrdenQR: async (p) =>
      interpretarOrden(
        await pedir(
          "POST",
          "/v1/orders",
          {
            type: "qr",
            external_reference: p.id,
            description: p.descripcion.slice(0, 150),
            expiration_time: p.vence ?? "PT10M",
            total_amount: p.monto,
            config: { qr: { external_pos_id: p.posExterno, mode: "dynamic" } },
            // Sin items: con pago mixto la suma de los productos no es la
            // parte de Mercado Pago, y el detalle ya queda en la venta.
            transactions: { payments: [{ amount: p.monto }] },
          },
          p.id,
        ),
      ),
    leerOrden: async (id) => interpretarOrden(await pedir("GET", ruta(id))),
    cancelarOrden: async (id) => interpretarOrden(await pedir("POST", `${ruta(id)}/cancel`, {}, crypto.randomUUID())),
    cuenta: async () => {
      const d = (await pedir("GET", "/users/me")) as Record<string, unknown> | null
      const id = texto(d?.id)
      if (!id || !/^\d{1,20}$/.test(id)) throw new ErrorMP(502, "cuenta_invalida")
      const tags = Array.isArray(d?.tags) ? (d?.tags as unknown[]) : []
      return { id, nickname: texto(d?.nickname), siteId: texto(d?.site_id), esPrueba: tags.includes("test_user") }
    },
    cajaExiste: async (externalId) => {
      if (!/^[A-Za-z0-9]{1,40}$/.test(externalId)) return false
      const d = (await pedir("GET", `/pos?external_id=${encodeURIComponent(externalId)}`)) as Record<string, unknown> | null
      const resultados = Array.isArray(d?.results) ? (d?.results as Record<string, unknown>[]) : []
      return resultados.some((r) => r.external_id === externalId)
    },
  }
}
