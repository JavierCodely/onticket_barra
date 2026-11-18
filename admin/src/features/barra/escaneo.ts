// Que pasa al escanear un ticket en la barra (CLAUDE.md, seccion 3 bis y
// reglas 42 a 47). La barra esta siempre online; la caja puede no estarlo.
//
//   QR roto, firma invalida, llave desconocida, otro club...  -> Ticket invalido (nada se registra)
//   La venta ya tiene un retiro (cualquier barra)             -> Ya retirado (nada se registra)
//   La venta ya llego al servidor                             -> Retirado
//   La venta no llego (la caja vendio sin internet)           -> Retirado · Sin conexion: queda
//       guardado en Supabase con los datos del QR y el UUID de la venta, y la base lo pasa a
//       Retirado cuando la caja sincroniza
//
// La verificacion criptografica es de lib/qr (verificarYDescifrar); lo
// demas lo decide el servidor en un solo paso (Edge Function barra).
import { camposRetiro, verificarYDescifrar, type MotivoRechazo, type TicketVerificado } from "@/lib/qr"
import type { RepositorioBarra, RetiroPrevio } from "./repositorio"
import { RechazoBarra } from "./repositorio-online"
import type { SesionBarra } from "./sesion"
import { nuevoUuid } from "@/lib/uuid"

export const MENSAJE_MOTIVO: Record<MotivoRechazo, string> = {
  formato: "No es un ticket de Onticket o el QR está dañado.",
  version: "Ticket de una versión que esta barra no conoce. Actualizá la app.",
  llave_desconocida:
    "El ticket no es de este club o la llave no está en esta barra. Volvé a entrar con tu PIN y escaneá de nuevo.",
  firma_invalida: "La firma del ticket no es válida: puede ser falso.",
  descifrado_fallido: "No se pudo leer el ticket: está alterado o es de otro club.",
  otro_club: "El ticket es de otro club.",
  caja_distinta: "El ticket dice ser de una caja pero lo firmó otra: puede ser falso.",
  llave_retirada: "El ticket se firmó con una llave dada de baja hace más de 48 horas.",
}

export const MENSAJE_SERVIDOR =
  "El servidor no aceptó la firma del ticket: no es de una caja de este club o está alterado. No entregues."

export type ResumenTicket = {
  saleId: string
  numero: string
  total: string
  caja: string | null
  creadoEn: string
  items: { productId: string; nombre: string; cantidad: number }[]
}

export type ResultadoEscaneo =
  | { tipo: "invalido"; motivo: MotivoRechazo; mensaje: string }
  | { tipo: "ya_retirado"; ticket: ResumenTicket; previo: RetiroPrevio; ventaConocida: boolean }
  | { tipo: "retirado"; ticket: ResumenTicket; retiroId: string }
  | { tipo: "sin_conexion"; ticket: ResumenTicket; retiroId: string }

export type ContextoEscaneo = {
  sesion: SesionBarra
  privadasBarra: ReadonlyMap<string, CryptoKey>
  repo: RepositorioBarra
  ahora?: () => Date
  nuevoId?: () => string
}

async function resumir(t: TicketVerificado, repo: RepositorioBarra): Promise<ResumenTicket> {
  const [caja, nombres] = await Promise.all([
    repo.nombreCaja(t.cashRegisterId),
    repo.nombresProductos(t.items.map((i) => i.productId)),
  ])
  return {
    saleId: t.saleId,
    numero: t.ticketNumber,
    total: t.total,
    caja,
    creadoEn: t.createdAt,
    items: t.items.map((i) => ({
      productId: i.productId,
      nombre: nombres.get(i.productId) ?? "Producto",
      cantidad: i.quantity,
    })),
  }
}

export async function procesarEscaneo(texto: string, ctx: ContextoEscaneo): Promise<ResultadoEscaneo> {
  const ahora = ctx.ahora ?? (() => new Date())
  const nuevoId = ctx.nuevoId ?? nuevoUuid
  const { sesion, repo } = ctx

  const verificar = async () =>
    verificarYDescifrar(
      texto.trim(),
      { clubId: sesion.club.id, publicas: await repo.llavesPublicas(sesion.club.id), privadasBarra: ctx.privadasBarra },
      { ahora: ahora() },
    )
  let r = await verificar()
  // Una caja nueva o una llave recien rotada: se vuelve a leer del servidor.
  if (!r.ok && r.motivo === "llave_desconocida") {
    await repo.refrescar()
    r = await verificar()
  }
  if (!r.ok) return { tipo: "invalido", motivo: r.motivo, mensaje: MENSAJE_MOTIVO[r.motivo] }

  const t = r.ticket
  const ticket = await resumir(t, repo)
  const retiroId = nuevoId()
  let res
  try {
    res = await repo.retirar({ id: retiroId, ...camposRetiro(t), occurred_at: ahora().toISOString() })
  } catch (e) {
    // El servidor vuelve a verificar la firma con la llave publica de la caja
    // (revision de seguridad A1). Si no la acepta, no se registro nada.
    if (e instanceof RechazoBarra && e.codigo === "ticket_invalido") {
      return { tipo: "invalido", motivo: "firma_invalida", mensaje: MENSAJE_SERVIDOR }
    }
    throw e
  }
  if (res.resultado === "ya_retirado") {
    return { tipo: "ya_retirado", ticket, previo: res.previo, ventaConocida: res.venta_conocida }
  }
  return res.resultado === "retirado"
    ? { tipo: "retirado", ticket, retiroId }
    : { tipo: "sin_conexion", ticket, retiroId }
}
