// mp-webhook: avisos de Mercado Pago (tema "Order") para la Caja online.
//
// URL por club:  .../functions/v1/mp-webhook?club=<club_id>
// (se configura en "Tus integraciones" de la aplicacion de Mercado Pago;
// docs/MERCADO_PAGO.md).
//
// Seguridad:
//   1. La firma x-signature se verifica con la clave secreta del webhook del
//      club (de Vault), en tiempo constante. Firma invalida: 401.
//   2. El cuerpo del aviso NO se usa: la orden se LEE de la API de Mercado
//      Pago con el Access Token del club (un aviso falso o repetido no
//      puede aprobar nada; repetirlo solo vuelve a leer la orden).
//   3. El cobro es el de external_reference, del club de la URL, y la orden
//      tiene que ser de la caja de Mercado Pago del cobro y por el monto
//      exacto (lo controla la base: archivo 29).
//
// Respuestas: 200 procesado o ignorado (aviso de prueba, orden de otra cosa);
// 401 firma invalida; 400 URL sin club; 500 transitorio (Mercado Pago reintenta).
import { conErrorInterno } from "../_shared/http.ts"
import { firmaValida } from "../_shared/firma_mp.ts"
import { type ClienteMP, ErrorMP, type OrdenMP } from "../_shared/mercadopago.ts"
import { codigoError } from "../_shared/db.ts"

export type Dependencias = {
  credenciales: (clubId: string) => Promise<{ token: string; secreto: string } | null>
  mp: (token: string) => ClienteMP
  aplicarOrden: (clubId: string, orden: OrdenMP) => Promise<unknown>
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ID_ORDEN = /^[A-Za-z0-9_-]{1,64}$/
const MAX_CUERPO = 64 * 1024

const responder = (status: number, cuerpo: Record<string, unknown>) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { "Content-Type": "application/json" } })

export function crearHandler(deps: Dependencias) {
  return conErrorInterno("mp-webhook", undefined, async function handler(req: Request): Promise<Response> {
    if (req.method !== "POST") return responder(405, { error: "metodo" })
    const url = new URL(req.url)
    const club = url.searchParams.get("club") ?? ""
    if (!UUID.test(club)) return responder(400, { error: "club" })

    const texto = await req.text()
    if (texto.length > MAX_CUERPO) return responder(400, { error: "cuerpo" })
    let cuerpo: Record<string, unknown> = {}
    try {
      const c = JSON.parse(texto)
      if (c && typeof c === "object") cuerpo = c as Record<string, unknown>
    } catch {
      // un aviso sin JSON se evalua igual por la firma y la URL
    }
    const datos = (cuerpo.data ?? {}) as Record<string, unknown>
    const dataId = url.searchParams.get("data.id") ?? (typeof datos.id === "string" ? datos.id : null)

    const cred = await deps.credenciales(club.toLowerCase())
    const firmado = cred !== null && await firmaValida({
      xSignature: req.headers.get("x-signature"),
      xRequestId: req.headers.get("x-request-id"),
      dataId,
      secreto: cred.secreto,
    })
    if (!cred || !firmado) return responder(401, { error: "firma" })

    // Solo avisos de ordenes; el resto (pagos sueltos, pruebas) se ignora.
    if (typeof cuerpo.type === "string" && cuerpo.type !== "order") return responder(200, { ignorado: "tipo" })
    if (!dataId || !ID_ORDEN.test(dataId)) return responder(200, { ignorado: "orden" })

    let orden: OrdenMP
    try {
      orden = await deps.mp(cred.token).leerOrden(dataId)
    } catch (e) {
      if (e instanceof ErrorMP && e.status === 404) return responder(200, { ignorado: "orden_inexistente" })
      throw e // 500: Mercado Pago vuelve a avisar
    }
    try {
      const r = await deps.aplicarOrden(club.toLowerCase(), orden)
      return responder(200, { aplicado: r !== null })
    } catch (e) {
      // Regla de negocio (orden de otro cobro, cobro sin parte de MP): no se
      // reintenta. Solo se loguea el codigo.
      const codigo = codigoError(e)
      if (codigo && /^(23|22|P0001)/.test(codigo)) {
        console.error("mp-webhook: aviso rechazado por la base", codigo)
        return responder(200, { ignorado: "regla" })
      }
      throw e
    }
  })
}
