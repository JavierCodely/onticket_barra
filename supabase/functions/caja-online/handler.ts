// caja-online: la Caja online cobra en la barra con un QR de Mercado Pago
// (archivo 29; CLAUDE.md reglas 48 a 56).
//
// POST { accion, ... } con la sesion de Supabase Auth (email y contrasena).
// Tambien el Cajero Movil (cashier_mobile, archivo 38): vende mesas del plano
// y cobra pedidos de mesas con el inicio de consumicion (accion mesas).
// Solo una persona con rol cashier_online o cashier_online_rrpp (archivo 33:
// free y descuento sobre todo el carrito; con impuestos desde el archivo 34), activa y con una caja activa
// asignada: club, caja y barra salen de la base, nunca del pedido.
//
//   contexto  productos con el precio de su barra (sin costo), noche, cuenta de MP
//   cotizar   lo calcula la base (precio de barra, promocion)
//   cobrar    crea el cobro; si hay parte de MP crea la orden QR (idempotente por id)
//   estado    lee la orden en Mercado Pago y la aplica (respaldo del webhook)
//   cancelar  cancela la orden en MP y el cobro (si MP ya cobro, queda aprobado)
//   cobros    los de la noche en esta caja (y los de mesas para la proxima noche)
//   reservar  {id, mesa, cliente, telefono}: reserva una mesa sin cobrar (Cajero Movil)
//   cancelar_reserva {reserva, motivo}: cancela una reserva sin cobrar
//
// 200 ok; 400 pedido mal armado; 401 sin sesion o no es Caja online activa;
// 404 cobro que no es suyo; 422 regla de negocio (mensaje para la persona);
// 502 Mercado Pago no respondio (reintentar con el mismo id); 500 interno.
import { codigoError } from "../_shared/db.ts"
import { conErrorInterno, corsHeaders, json, tokenBearer } from "../_shared/http.ts"
import { centavos, type ClienteMP, ErrorMP, MINIMO_QR_CENTAVOS, type OrdenMP } from "../_shared/mercadopago.ts"
import type { BeneficioRrpp, Cajero, Cobro, ItemPedido, Mesa, Movil } from "./consultas.ts"
import { validarPedido } from "./validar.ts"

export type Dependencias = {
  usuarioDelToken: (token: string) => Promise<string | null>
  cajero: (authUserId: string) => Promise<Cajero | null>
  contexto: (c: Cajero) => Promise<Record<string, unknown>>
  cotizar: (c: Cajero, items: ItemPedido[], rrpp: BeneficioRrpp | null, reserva: string | null) => Promise<unknown>
  crearCobro: (
    c: Cajero,
    id: string,
    items: ItemPedido[],
    efectivo: string,
    rrpp: BeneficioRrpp | null,
    movil: Movil | null,
    pagaCon: string | null,
  ) => Promise<Cobro>
  leerCobro: (c: Cajero, id: string) => Promise<Cobro | null>
  adjuntarOrden: (c: Cajero, id: string, orden: string, qr: string | null) => Promise<Cobro>
  aplicarOrden: (clubId: string, orden: OrdenMP) => Promise<Cobro | null>
  cancelarCobro: (c: Cajero, id: string) => Promise<Cobro>
  cobros: (c: Cajero) => Promise<Cobro[]>
  mesas: (c: Cajero) => Promise<Mesa[]>
  reservar: (c: Cajero, id: string, mesa: string, cliente: string, telefono: string | null) => Promise<void>
  cancelarReserva: (c: Cajero, reserva: string, motivo: string) => Promise<void>
  tokenMP: (clubId: string) => Promise<string | null>
  mp: (token: string) => ClienteMP
  origen?: string
}

export const MAX_CUERPO = 64 * 1024
const NEGOCIO = /^(23|22|P0001)/

class Respuesta extends Error {
  constructor(
    public readonly status: number,
    public readonly cuerpo: Record<string, unknown>,
  ) {
    super(String(cuerpo.code))
  }
}

const sinMP = () =>
  new Respuesta(502, { error: "Mercado Pago no respondió. Intentá de nuevo.", code: "mercadopago_sin_respuesta" })

// Los RAISE de las funciones de los archivos 29 y 30 son para personas
// ("Sin stock en la barra: ..."). Un CHECK o una clave de tabla trae el nombre
// interno de la restriccion: nunca se muestra (revision de seguridad B3).
export function mensajePublico(e: unknown, codigo: string): string {
  const err = (e ?? {}) as { message?: unknown; constraint_name?: unknown; constraint?: unknown }
  const propio = (codigo === "23514" || codigo === "P0001") && !err.constraint_name && !err.constraint
  const texto = typeof err.message === "string" ? err.message : ""
  if (!propio || !texto || /relation|constraint|violates|column/i.test(texto)) return "Dato inválido."
  return texto.slice(0, 300)
}

// "sub" del JWT SIN verificar: solo para adelantar la busqueda de la persona
// mientras Supabase Auth verifica la sesion. Nunca decide nada por si solo.
export function subSinVerificar(token: string): string | null {
  const partes = token.split(".")
  if (partes.length !== 3) return null
  try {
    const b64 = partes[1].replace(/-/g, "+").replace(/_/g, "/")
    const datos = JSON.parse(atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4))) as { sub?: unknown }
    return typeof datos.sub === "string" && datos.sub ? datos.sub : null
  } catch {
    return null
  }
}

export function crearHandler(deps: Dependencias) {
  // La sesion la verifica Supabase Auth (un pedido HTTP) y la persona sale de
  // la base: se hacen a la vez con el "sub" del token. La persona se usa solo
  // si Auth confirma ese mismo usuario; si no, se busca la que dice Auth.
  async function cajeroDeLaSesion(token: string): Promise<Cajero | null> {
    const sub = subSinVerificar(token)
    const adelantado = sub ? deps.cajero(sub) : null
    adelantado?.catch(() => {})
    const authUserId = await deps.usuarioDelToken(token)
    if (!authUserId) return null
    if (adelantado && authUserId === sub) return await adelantado
    return await deps.cajero(authUserId)
  }

  async function clienteDelClub(clubId: string, tokenAdelantado?: Promise<string | null>): Promise<ClienteMP> {
    const token = await (tokenAdelantado ?? deps.tokenMP(clubId))
    if (!token) {
      throw new Respuesta(422, { error: "El club no tiene una cuenta de Mercado Pago conectada.", code: "sin_cuenta" })
    }
    return deps.mp(token)
  }

  async function cobrar(
    c: Cajero,
    id: string,
    items: ItemPedido[],
    efectivo: string,
    rrpp: BeneficioRrpp | null,
    movil: Movil | null,
    pagaCon: string | null,
  ): Promise<Cobro> {
    // El token de Mercado Pago se pide a la vez que se crea el cobro (si el
    // cobro tiene parte por QR no hay que esperarlo despues). Si no hace
    // falta, se descarta.
    const tokenAdelantado = deps.tokenMP(c.clubId)
    tokenAdelantado.catch(() => {})
    const cobro = await deps.crearCobro(c, id, items, efectivo, rrpp, movil, pagaCon)
    // Solo efectivo (ya aprobado), cerrado, o reintento con la orden ya creada.
    if (cobro.estado !== "pending" || cobro.orden) return cobro
    if ((centavos(cobro.mercadopago) ?? 0) < MINIMO_QR_CENTAVOS) {
      await deps.cancelarCobro(c, cobro.id)
      throw new Respuesta(422, {
        error: "Mercado Pago acepta cobros con QR desde $15. Cobrá todo en efectivo o dejá al menos $15 para el QR.",
        code: "minimo_mercadopago",
      })
    }
    const mp = await clienteDelClub(c.clubId, tokenAdelantado)
    let orden: OrdenMP
    try {
      orden = await mp.crearOrdenQR({
        id: cobro.id,
        monto: cobro.mercadopago,
        posExterno: cobro.posMp ?? "",
        descripcion: cobro.mesa === null ? `${c.club} - ${c.caja}` : `${c.club} - Mesa ${cobro.mesa}`,
      })
    } catch (e) {
      if (!(e instanceof ErrorMP)) throw e
      // Sin respuesta: el cobro queda pendiente; reintentar con el mismo id
      // no crea otra orden (X-Idempotency-Key = id del cobro).
      if (e.status === 0 || e.status >= 500 || e.status === 429) throw sinMP()
      // Mercado Pago lo rechazo (caja mal configurada, token vencido): no
      // hay orden, el cobro se cancela.
      // Solo el estado y el codigo de Mercado Pago (nunca el token ni el cuerpo).
      console.warn(`mercadopago_rechazo ${e.status} ${e.codigo}`)
      await deps.cancelarCobro(c, cobro.id)
      throw new Respuesta(422, {
        error: e.status === 401 || e.status === 403
          ? "Mercado Pago rechazó la cuenta del club. Avisá al encargado."
          : "Mercado Pago rechazó el cobro. Revisá la caja de Mercado Pago configurada.",
        code: "mercadopago_rechazo",
      })
    }
    if (orden.externalReference && orden.externalReference !== cobro.id) throw sinMP()
    return await deps.adjuntarOrden(c, cobro.id, orden.id, orden.qrData)
  }

  async function estado(c: Cajero, id: string): Promise<Cobro> {
    const cobro = await deps.leerCobro(c, id)
    if (!cobro) throw new Respuesta(404, { error: "El cobro no existe.", code: "no_existe" })
    if (cobro.estado !== "pending" || !cobro.orden) return cobro
    let orden: OrdenMP
    try {
      orden = await (await clienteDelClub(c.clubId)).leerOrden(cobro.orden)
    } catch (e) {
      if (e instanceof ErrorMP) return cobro // se vuelve a consultar en unos segundos
      throw e
    }
    // Diagnostico: solo el estado de la orden (nunca token, montos ni datos del comprador).
    console.log(`orden_estado ${orden.status} ${orden.statusDetail ?? ""}`)
    if (orden.id !== cobro.orden || orden.externalReference !== cobro.id) {
      console.warn("orden_no_coincide")
      return cobro
    }
    return (await deps.aplicarOrden(c.clubId, orden)) ?? cobro
  }

  async function cancelar(c: Cajero, id: string): Promise<Cobro> {
    const cobro = await deps.leerCobro(c, id)
    if (!cobro) throw new Respuesta(404, { error: "El cobro no existe.", code: "no_existe" })
    if (cobro.estado !== "pending") return cobro
    if (cobro.orden) {
      const mp = await clienteDelClub(c.clubId)
      try {
        await mp.cancelarOrden(cobro.orden)
      } catch (e) {
        if (!(e instanceof ErrorMP)) throw e
        if (e.status === 0 || e.status >= 500 || e.status === 429) throw sinMP()
        // No se pudo cancelar: quizas ya se pago. Se lee y se aplica.
        const actual = await estado(c, id)
        if (actual.estado !== "pending") return actual
      }
    }
    // Si Mercado Pago cobra despues igual, la venta se crea y queda marcada
    // como pago tardio: la plata no se pierde.
    return await deps.cancelarCobro(c, id)
  }

  return conErrorInterno("caja-online", deps.origen, async function handler(req: Request): Promise<Response> {
    const cors = corsHeaders(deps.origen, req)
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors })
    if (req.method !== "POST") return json({ error: "Metodo no permitido.", code: "metodo" }, 405, cors)

    const token = tokenBearer(req)
    const c = token ? await cajeroDeLaSesion(token) : null
    if (!c) {
      return json(
        { error: "Sesión vencida, o no sos una Caja online activa con una caja asignada.", code: "sin_sesion" },
        401,
        cors,
      )
    }

    const textoCuerpo = await req.text()
    if (textoCuerpo.length > MAX_CUERPO) return json({ error: "Pedido demasiado grande.", code: "invalido" }, 400, cors)
    let cuerpo: unknown
    try {
      cuerpo = JSON.parse(textoCuerpo)
    } catch {
      return json({ error: "El cuerpo no es JSON.", code: "invalido" }, 400, cors)
    }
    const v = validarPedido(cuerpo)
    if (!v.ok) return json({ error: v.error, code: "invalido" }, 400, cors)
    const p = v.pedido
    // La base lo vuelve a controlar al cobrar (archivo 33).
    if ((p.accion === "cotizar" || p.accion === "cobrar") && p.rrpp && !c.esRrpp) {
      return json({ error: "Solo una Caja online RRPP da free o descuentos.", code: "no_rrpp" }, 403, cors)
    }
    // Mesas e inicio de consumicion: solo el Cajero Movil (archivo 38). El
    // Cajero Movil siempre cobra con una mesa (la base lo vuelve a controlar).
    const conMesa = (p.accion === "cotizar" && p.reserva !== null) || (p.accion === "cobrar" && p.movil !== null) ||
      p.accion === "mesas" || p.accion === "reservar" || p.accion === "cancelar_reserva"
    if (conMesa && !c.esMovil) {
      return json({ error: "Solo el Cajero Móvil vende mesas.", code: "no_movil" }, 403, cors)
    }
    if (p.accion === "cobrar" && c.esMovil && p.movil === null) {
      return json({ error: "Elegí una mesa: para venderla o para cobrarle un pedido.", code: "sin_mesa" }, 422, cors)
    }

    try {
      switch (p.accion) {
        case "contexto":
          return json({ ok: true, ...(await deps.contexto(c)) }, 200, cors)
        case "cotizar":
          return json({ ok: true, cotizacion: await deps.cotizar(c, p.items, p.rrpp, p.reserva) }, 200, cors)
        case "cobrar":
          return json({ ok: true, cobro: await cobrar(c, p.id, p.items, p.efectivo, p.rrpp, p.movil, p.pagaCon) }, 200, cors)
        case "estado":
          return json({ ok: true, cobro: await estado(c, p.id) }, 200, cors)
        case "cancelar":
          return json({ ok: true, cobro: await cancelar(c, p.id) }, 200, cors)
        case "cobros":
          return json({ ok: true, cobros: await deps.cobros(c) }, 200, cors)
        case "mesas":
          return json({ ok: true, mesas: await deps.mesas(c) }, 200, cors)
        case "reservar":
          await deps.reservar(c, p.id, p.mesa, p.cliente, p.telefono)
          return json({ ok: true, mesas: await deps.mesas(c) }, 200, cors)
        case "cancelar_reserva":
          await deps.cancelarReserva(c, p.reserva, p.motivo)
          return json({ ok: true, mesas: await deps.mesas(c) }, 200, cors)
      }
    } catch (e) {
      if (e instanceof Respuesta) return json(e.cuerpo, e.status, cors)
      const codigo = codigoError(e)
      if (codigo && NEGOCIO.test(codigo)) {
        const mensaje = mensajePublico(e, codigo)
        return json({ error: mensaje, code: codigo }, 422, cors)
      }
      throw e
    }
  })
}
