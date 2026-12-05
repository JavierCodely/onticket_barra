// Cliente de la API de Mercado Pago (Argentina) para la Caja online.
//
// Ordenes QR dinamicas (API de Orders):
//   POST /v1/orders              crear (type "qr", config.qr.mode "dynamic")
//   GET  /v1/orders/{id}         leer (lo unico que se cree: el webhook solo avisa)
//   POST /v1/orders/{id}/cancel  cancelar
//   GET  /users/me               la cuenta del Access Token (site_id MLA)
//   GET  /pos?external_id=...    la caja (POS) existe en esa cuenta
//   GET  /users/{id}/stores/search, POST /users/{id}/stores   sucursales
//   PUT  /users/{id}/stores/{store_id}   corregir la sucursal desde el panel
//   POST /v2/pos                 crear la caja (POS) desde el panel
//
// El token nunca se loguea ni se devuelve. fetch se inyecta: las pruebas
// nunca llaman a Mercado Pago de verdad.

export const API_MP = "https://api.mercadopago.com"
const ESPERA_MS = 10_000
const REGEX_ORDEN = /^[A-Za-z0-9_-]{1,64}$/

// Mercado Pago respondio con un error (o no respondio). status 0: sin red.
// mensaje: lo que Mercado Pago explica del error, con tildes (por ejemplo la
// lista de ciudades validas al crear una sucursal). Nunca lleva el token: es
// texto de la respuesta de Mercado Pago. Solo se muestra a quien gestiona el
// club al crear la sucursal o la caja.
export class ErrorMP extends Error {
  constructor(
    public readonly status: number,
    public readonly codigo: string,
    public readonly mensaje: string = "",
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

// Sucursal (store) de Mercado Pago. Las cajas (POS) cuelgan de una sucursal.
// lugar: los datos sueltos de la direccion, para corregirla desde el panel
// (solo si Mercado Pago los manda).
export type LugarSucursal = {
  calle: string | null
  numero: string | null
  ciudad: string | null
  provincia: string | null
  latitud: number | null
  longitud: number | null
}
export type SucursalMP = {
  id: string
  externalId: string | null
  nombre: string
  direccion: string | null
  lugar?: LugarSucursal
}

export type DatosSucursal = {
  externalId: string
  nombre: string
  calle: string
  numero: string
  ciudad: string
  provincia: string
  latitud: number
  longitud: number
}

export type DatosCaja = { externalId: string; nombre: string; sucursal: SucursalMP }

export type ClienteMP = {
  crearOrdenQR: (p: PedidoOrden) => Promise<OrdenMP>
  leerOrden: (id: string) => Promise<OrdenMP>
  cancelarOrden: (id: string) => Promise<OrdenMP>
  cuenta: () => Promise<CuentaMP>
  cajaExiste: (externalId: string) => Promise<boolean>
  // userId: el id de la cuenta (GET /users/me).
  sucursales: (userId: string) => Promise<SucursalMP[]>
  crearSucursal: (userId: string, d: DatosSucursal) => Promise<SucursalMP>
  // Corrige nombre y direccion de una sucursal; su codigo (external_id) no cambia.
  editarSucursal: (userId: string, sucursalId: string, d: DatosSucursal) => Promise<SucursalMP>
  crearCaja: (d: DatosCaja) => Promise<void>
  // Ciudades que Mercado Pago acepta en una provincia (vacio si no se sabe).
  ciudades: (provincia: string) => Promise<string[]>
}

// Mercado Pago valida city_name con la lista publica de Mercado Libre: en
// varias provincias son los departamentos (Misiones: Iguazu, no Puerto
// Esperanza). Cuando rechaza la ciudad sin listar las validas, se lee de aca.
// Es publica: no lleva el token.
export const API_UBICACIONES = "https://api.mercadolibre.com/classified_locations"

const comparable = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "")

export async function ciudadesDeProvincia(provincia: string, f: typeof fetch = fetch): Promise<string[]> {
  const leer = async (url: string) => {
    try {
      const r = await f(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(ESPERA_MS) })
      return r.ok ? ((await r.json().catch(() => null)) as Record<string, unknown> | null) : null
    } catch {
      return null
    }
  }
  const buscada = comparable(provincia)
  if (!buscada) return []
  const pais = await leer(`${API_UBICACIONES}/countries/AR`)
  const estados = Array.isArray(pais?.states) ? (pais.states as Record<string, unknown>[]) : []
  const estado = estados.find((e) => typeof e.name === "string" && comparable(e.name) === buscada)
  const id = typeof estado?.id === "string" ? estado.id : null
  if (!id || !/^[A-Za-z0-9=_-]{1,80}$/.test(id)) return []
  const datos = await leer(`${API_UBICACIONES}/states/${encodeURIComponent(id)}`)
  const ciudades = Array.isArray(datos?.cities) ? (datos.cities as Record<string, unknown>[]) : []
  const nombres = ciudades
    .map((c) => (typeof c.name === "string" ? c.name.trim() : ""))
    .filter((n) => n.length > 0 && n.length <= 80)
  return [...new Set(nombres)].sort((a, b) => a.localeCompare(b, "es")).slice(0, 500)
}

export const REGEX_CODIGO_MP = /^[A-Za-z0-9]{1,40}$/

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

// Explicacion del error para una persona, con tildes: los details de
// errors[0] (o su message), o el message / error de las APIs viejas.
export function mensajeDeError(datos: unknown): string {
  const d = (datos && typeof datos === "object" ? datos : {}) as Record<string, unknown>
  const lista = Array.isArray(d.errors) ? (d.errors as unknown[]) : []
  const primero = (lista[0] && typeof lista[0] === "object" ? lista[0] : {}) as Record<string, unknown>
  const detalles = Array.isArray(primero.details) ? primero.details.map(texto).filter((x): x is string => x !== null) : []
  const causa = Array.isArray(d.cause) ? (d.cause as unknown[]) : []
  const primeraCausa = (causa[0] && typeof causa[0] === "object" ? causa[0] : {}) as Record<string, unknown>
  const m = detalles.length
    ? detalles.join("; ")
    : texto(primero.message) ?? texto(primeraCausa.description) ?? texto(d.message) ?? texto(d.error) ?? ""
  return m.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 2000)
}

// Valores validos que Mercado Pago lista en un error (por ejemplo las
// ciudades de una provincia): lo que va entre corchetes, separado por comas.
// Sin lista, vacio.
export function opcionesDelError(mensaje: string): string[] {
  const m = /\[([^\]]{1,20000})\]/.exec(mensaje)
  if (!m) return []
  const opciones = m[1]
    .split(",")
    .map((x) => x.trim().replace(/^["']|["']$/g, "").trim())
    .filter((x) => x.length > 0 && x.length <= 80)
  return [...new Set(opciones)].slice(0, 500)
}

function sucursal(v: unknown): SucursalMP | null {
  const s = (v && typeof v === "object" ? v : {}) as Record<string, unknown>
  const id = texto(s.id)
  if (!id || !/^\d{1,20}$/.test(id)) return null
  const l = (s.location && typeof s.location === "object" ? s.location : {}) as Record<string, unknown>
  const armada = [texto(l.street_name), texto(l.street_number)].filter(Boolean).join(" ")
  const lugar = [armada, texto(l.city_name), texto(l.state_name)].filter(Boolean).join(", ")
  const coordenada = (v: unknown) => {
    const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN
    return Number.isFinite(n) ? n : null
  }
  const suelto: LugarSucursal = {
    calle: texto(l.street_name),
    numero: texto(l.street_number),
    ciudad: texto(l.city_name),
    provincia: texto(l.state_name),
    latitud: coordenada(l.latitude),
    longitud: coordenada(l.longitude),
  }
  const tieneLugar = Object.values(suelto).some((v) => v !== null)
  return {
    id,
    externalId: texto(s.external_id),
    nombre: texto(s.name) ?? `Sucursal ${id}`,
    direccion: texto(l.address_line) ?? (lugar || null),
    ...(tieneLugar ? { lugar: suelto } : {}),
  }
}

function cuerpoUbicacion(s: DatosSucursal) {
  return {
    street_name: s.calle,
    street_number: s.numero,
    city_name: s.ciudad,
    state_name: s.provincia,
    latitude: s.latitud,
    longitude: s.longitud,
    reference: "Entrada",
  }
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
      throw new ErrorMP(res.status, codigoDeError(datos), mensajeDeError(datos))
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
      if (!REGEX_CODIGO_MP.test(externalId)) return false
      const d = (await pedir("GET", `/pos?external_id=${encodeURIComponent(externalId)}`)) as Record<string, unknown> | null
      const resultados = Array.isArray(d?.results) ? (d?.results as Record<string, unknown>[]) : []
      return resultados.some((r) => r.external_id === externalId)
    },
    // GET /users/{id}/stores/search. Sin sucursales Mercado Pago responde 404.
    sucursales: async (userId) => {
      if (!/^\d{1,20}$/.test(userId)) throw new ErrorMP(400, "cuenta_invalida")
      let d: Record<string, unknown> | null
      try {
        d = (await pedir("GET", `/users/${userId}/stores/search`)) as Record<string, unknown> | null
      } catch (e) {
        if (e instanceof ErrorMP && e.status === 404) return []
        throw e
      }
      const resultados = Array.isArray(d?.results) ? (d?.results as unknown[]) : []
      return resultados.map(sucursal).filter((s): s is SucursalMP => s !== null)
    },
    // POST /users/{id}/stores (como docs/mp-crear-caja.ps1, probado con una
    // cuenta real).
    crearSucursal: async (userId, s) => {
      if (!/^\d{1,20}$/.test(userId) || !REGEX_CODIGO_MP.test(s.externalId)) throw new ErrorMP(400, "datos_invalidos")
      const d = await pedir(
        "POST",
        `/users/${userId}/stores`,
        {
          name: s.nombre,
          external_id: s.externalId,
          location: cuerpoUbicacion(s),
        },
        crypto.randomUUID(),
      )
      const creada = sucursal(d)
      if (!creada) throw new ErrorMP(502, "sucursal_invalida")
      return creada
    },
    // PUT /users/{id}/stores/{store_id}: nombre y direccion. No manda
    // external_id: el codigo de la sucursal (y de sus cajas) no cambia.
    editarSucursal: async (userId, sucursalId, s) => {
      if (!/^\d{1,20}$/.test(userId) || !/^\d{1,20}$/.test(sucursalId)) throw new ErrorMP(400, "datos_invalidos")
      const d = await pedir("PUT", `/users/${userId}/stores/${sucursalId}`, {
        name: s.nombre,
        location: cuerpoUbicacion(s),
      })
      // Si la respuesta no trae la sucursal, se arma con lo enviado.
      return sucursal(d) ?? {
        id: sucursalId,
        externalId: null,
        nombre: s.nombre,
        direccion: `${s.calle} ${s.numero}, ${s.ciudad}, ${s.provincia}`,
        lugar: {
          calle: s.calle,
          numero: s.numero,
          ciudad: s.ciudad,
          provincia: s.provincia,
          latitud: s.latitud,
          longitud: s.longitud,
        },
      }
    },
    // POST /v2/pos con modo "pdv" (QR dinamico por orden). Con el codigo de la
    // sucursal si tiene (como el asistente), si no con su id.
    crearCaja: async (c) => {
      if (!REGEX_CODIGO_MP.test(c.externalId)) throw new ErrorMP(400, "datos_invalidos")
      const donde = c.sucursal.externalId ? { external_store_id: c.sucursal.externalId } : { store_id: c.sucursal.id }
      await pedir(
        "POST",
        "/v2/pos",
        { name: c.nombre, ...donde, external_id: c.externalId, config: { qr: { operating_mode: "pdv" } } },
        crypto.randomUUID(),
      )
    },
    ciudades: (provincia) => ciudadesDeProvincia(provincia, f),
  }
}
