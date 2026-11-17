// mp-cuenta: el administrador o el encargado conecta la cuenta de Mercado
// Pago del club (archivo 29; docs/MERCADO_PAGO.md).
//
// POST { club_id, accion, ... } con la sesion del panel:
//   conectar       { access_token, webhook_secret, prueba }: valida el token en
//                  Mercado Pago (GET /users/me, cuenta de Argentina) y guarda
//                  los dos secretos en Vault. Nunca los devuelve ni los loguea.
//                  prueba: credenciales de prueba (hoy tambien empiezan con
//                  APP_USR-, asi que el modo lo marca quien conecta).
//   desconectar    retira la cuenta y borra sus secretos de Vault.
//   verificar_caja { external_pos_id }: la caja (POS) existe en esa cuenta.
//
// 200 ok; 400 datos; 401 sin sesion; 403 no gestiona el club;
// 422 sin cuenta conectada; 502 Mercado Pago no respondio.
import { conErrorInterno, corsHeaders, json, tokenBearer } from "../_shared/http.ts"
import { type ClienteMP, ErrorMP } from "../_shared/mercadopago.ts"
import type { Actor } from "./consultas.ts"

export type Dependencias = {
  usuarioDelToken: (token: string) => Promise<string | null>
  actor: (authUserId: string, clubId: string) => Promise<Actor | null>
  mp: (token: string) => ClienteMP
  instalar: (
    clubId: string,
    cuenta: { collectorId: string; nickname: string | null; liveMode: boolean },
    accessToken: string,
    secretoWebhook: string,
    actor: Actor,
  ) => Promise<string>
  desconectar: (clubId: string, actor: Actor) => Promise<boolean>
  tokenDelClub: (clubId: string) => Promise<string | null>
  urlWebhook: (clubId: string) => string
  origen?: string
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// Mismas reglas que private.mp_account_install.
export const REGEX_TOKEN = /^(APP_USR|TEST)-[A-Za-z0-9_-]{20,250}$/
export const REGEX_SECRETO = /^[A-Za-z0-9_-]{16,200}$/

export function crearHandler(deps: Dependencias) {
  return conErrorInterno("mp-cuenta", deps.origen, async function handler(req: Request): Promise<Response> {
    const cors = corsHeaders(deps.origen)
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors })
    if (req.method !== "POST") return json({ error: "Metodo no permitido.", code: "metodo" }, 405, cors)

    const token = tokenBearer(req)
    const authUserId = token ? await deps.usuarioDelToken(token) : null
    if (!authUserId) return json({ error: "Sesión vencida.", code: "sin_sesion" }, 401, cors)

    let c: Record<string, unknown>
    try {
      const texto = await req.text()
      if (texto.length > 16 * 1024) throw new Error("grande")
      c = JSON.parse(texto)
      if (!c || typeof c !== "object" || Array.isArray(c)) throw new Error("forma")
    } catch {
      return json({ error: "Pedido inválido.", code: "invalido" }, 400, cors)
    }
    const clubId = typeof c.club_id === "string" && UUID.test(c.club_id) ? c.club_id.toLowerCase() : null
    if (!clubId) return json({ error: "Falta el club.", code: "invalido" }, 400, cors)

    const actor = await deps.actor(authUserId, clubId)
    if (!actor) return json({ error: "No gestionás este club.", code: "prohibido" }, 403, cors)

    switch (c.accion) {
      case "conectar": {
        const accessToken = typeof c.access_token === "string" ? c.access_token.trim() : ""
        const secreto = typeof c.webhook_secret === "string" ? c.webhook_secret.trim() : ""
        if (!REGEX_TOKEN.test(accessToken)) {
          return json({ error: "El Access Token no tiene el formato de Mercado Pago (APP_USR-...).", code: "token" }, 400, cors)
        }
        if (!REGEX_SECRETO.test(secreto)) {
          return json({ error: "La clave secreta del webhook no es válida.", code: "secreto" }, 400, cors)
        }
        let cuenta
        try {
          cuenta = await deps.mp(accessToken).cuenta()
        } catch (e) {
          if (!(e instanceof ErrorMP)) throw e
          if (e.status === 401 || e.status === 403 || e.status === 400 || e.status === 404) {
            return json({ error: "Mercado Pago no aceptó el Access Token.", code: "token_rechazado" }, 400, cors)
          }
          return json({ error: "Mercado Pago no respondió. Intentá de nuevo.", code: "mercadopago" }, 502, cors)
        }
        if (cuenta.siteId !== "MLA") {
          return json({ error: "La cuenta de Mercado Pago no es de Argentina.", code: "pais" }, 400, cors)
        }
        if (c.prueba !== undefined && typeof c.prueba !== "boolean") {
          return json({ error: "Pedido inválido.", code: "invalido" }, 400, cors)
        }
        const liveMode = c.prueba !== true && !accessToken.startsWith("TEST-")
        await deps.instalar(clubId, { collectorId: cuenta.id, nickname: cuenta.nickname, liveMode }, accessToken, secreto, actor)
        return json({
          ok: true,
          cuenta: { collector_id: cuenta.id, nickname: cuenta.nickname, live_mode: liveMode },
          webhook_url: deps.urlWebhook(clubId),
        }, 200, cors)
      }
      case "desconectar":
        return json({ ok: true, desconectada: await deps.desconectar(clubId, actor) }, 200, cors)
      case "verificar_caja": {
        const pos = typeof c.external_pos_id === "string" ? c.external_pos_id : ""
        if (!/^[A-Za-z0-9]{1,40}$/.test(pos)) {
          return json({ error: "El código de caja de Mercado Pago es de 1 a 40 letras o números.", code: "invalido" }, 400, cors)
        }
        const t = await deps.tokenDelClub(clubId)
        if (!t) return json({ error: "Primero conectá la cuenta de Mercado Pago.", code: "sin_cuenta" }, 422, cors)
        try {
          return json({ ok: true, existe: await deps.mp(t).cajaExiste(pos) }, 200, cors)
        } catch (e) {
          if (!(e instanceof ErrorMP)) throw e
          return json({ error: "Mercado Pago no respondió. Intentá de nuevo.", code: "mercadopago" }, 502, cors)
        }
      }
      default:
        return json({ error: "Acción desconocida.", code: "invalido" }, 400, cors)
    }
  })
}
