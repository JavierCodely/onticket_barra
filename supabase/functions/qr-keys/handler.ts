// qr-keys: crea y rota las llaves del QR de un club (reglas 43 a 46).
//
//   * Solo el administrador del club o su encargado (can_manage_club con
//     el JWT de quien llama). Responde 4xx como las demas funciones admin.
//   * Genera cada par aca; la privada va a Vault y la publica a qr_keys
//     (private.qr_key_install, que tambien audita). La respuesta NUNCA
//     trae una llave privada.
import { corsHeaders, json, tokenBearer, conErrorInterno } from "../_shared/http.ts"
import type { ParDeLlaves, PropositoLlave } from "../_shared/llaves_qr.ts"
import { validarPedido } from "./validar.ts"

export type Actor = { actor_type: "platform_admin" | "user"; actor_id: string }

export type Instalada = { key_id: string; created: boolean }

export type Dependencias = {
  usuarioDelToken: (token: string) => Promise<string | null>
  puedeGestionarClub: (token: string, clubId: string) => Promise<boolean>
  actorDelLlamante: (authUserId: string, clubId: string) => Promise<Actor | null>
  cajasActivas: (clubId: string) => Promise<string[]>
  generar: (proposito: PropositoLlave) => Promise<ParDeLlaves>
  instalar: (
    clubId: string,
    proposito: PropositoLlave,
    cajaId: string | null,
    par: ParDeLlaves,
    rotar: boolean,
    actor: Actor,
  ) => Promise<Instalada>
  origen?: string
}

export function crearHandler(deps: Dependencias) {
  return conErrorInterno("qr-keys", deps.origen, async function handler(req: Request): Promise<Response> {
    const cors = corsHeaders(deps.origen, req)
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors })
    if (req.method !== "POST") return json({ error: "Metodo no permitido.", code: "metodo" }, 405, cors)

    const token = tokenBearer(req)
    if (!token) return json({ error: "Falta la sesion.", code: "sin_sesion" }, 401, cors)
    const authUserId = await deps.usuarioDelToken(token)
    if (!authUserId) return json({ error: "Sesion invalida.", code: "sin_sesion" }, 401, cors)

    let cuerpo: unknown
    try {
      cuerpo = await req.json()
    } catch {
      return json({ error: "El cuerpo no es JSON.", code: "invalido" }, 400, cors)
    }
    const validacion = validarPedido(cuerpo)
    if (!validacion.ok) {
      return json({ error: "Datos invalidos.", code: "invalido", errores: validacion.errores }, 400, cors)
    }
    const { club_id, accion } = validacion.pedido

    if (!(await deps.puedeGestionarClub(token, club_id))) {
      return json({ error: "No gestionas este club.", code: "prohibido" }, 403, cors)
    }
    const actor = await deps.actorDelLlamante(authUserId, club_id)
    if (!actor) return json({ error: "No gestionas este club.", code: "prohibido" }, 403, cors)

    const rotar = accion === "rotar"
    const lugares: { proposito: PropositoLlave; caja: string | null }[] = [
      { proposito: "bar_encryption", caja: null },
      ...(await deps.cajasActivas(club_id)).map((caja) => ({ proposito: "register_signing" as const, caja })),
    ]

    const llaves = []
    for (const lugar of lugares) {
      const par = await deps.generar(lugar.proposito)
      const r = await deps.instalar(club_id, lugar.proposito, lugar.caja, par, rotar, actor)
      llaves.push({ key_id: r.key_id, purpose: lugar.proposito, cash_register_id: lugar.caja, creada: r.created })
    }

    return json({ accion, llaves }, 200, cors)
  })
}
