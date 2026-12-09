// mp-cuenta: el administrador o el encargado conecta la cuenta de Mercado
// Pago del club (archivo 29; docs/MERCADO_PAGO.md).
//
// POST { club_id, accion, ... } con la sesion del panel:
//   conectar       { access_token, webhook_secret, prueba }: valida el token en
//                  Mercado Pago (GET /users/me, cuenta de Argentina) y guarda
//                  los dos secretos en Vault. Nunca los devuelve ni los loguea.
//                  prueba: credenciales de prueba. Es prueba si lo marca quien
//                  conecta, si el token empieza con TEST- o si Mercado Pago
//                  dice que la cuenta es de prueba (tag test_user; M2): una
//                  cuenta de prueba nunca queda como produccion.
//   desconectar    retira la cuenta y borra sus secretos de Vault.
//   verificar_caja { external_pos_id }: la caja (POS) existe en esa cuenta.
//   sucursales     las sucursales de la cuenta y cual se usa para las cajas.
//   crear_sucursal { nombre, calle, numero, ciudad, provincia, latitud,
//                  longitud }: crea la sucursal del club (codigo OT + id del
//                  club). Si ya existe, la devuelve. Reemplaza al asistente
//                  docs/mp-crear-caja.ps1: nadie abre una terminal.
//   editar_sucursal { los mismos datos }: corrige nombre, direccion y
//                  ubicacion de la sucursal que se usa (PUT); su codigo y sus
//                  cajas no cambian.
//   crear_caja     { cash_register_id }: crea la caja (POS) de Mercado Pago de
//                  una caja activa del club (codigo = nombre del club + nombre
//                  de la caja, por ejemplo CLUBCENTROCAJA2) y
//                  devuelve el codigo; el panel lo guarda en
//                  cash_registers.mp_external_pos_id como siempre (regla 56).
//                  Si ya existe, devuelve el mismo codigo.
// La sucursal que se usa: la del club (codigo OT + id del club); si no hay,
// la unica de la cuenta. Con varias y ninguna del club, hay que crearla.
//
// Conectar y desconectar: solo el administrador de plataforma (archivo 32);
// el encargado verifica y crea la sucursal y las cajas (no cambian a que
// cuenta va la plata: eso lo decide el token que conecto el administrador).
// 200 ok; 400 datos; 401 sin sesion; 403 no gestiona el club o no es el
// administrador; 404 caja que no es del club o inactiva;
// 422 sin cuenta conectada, sin sucursal o Mercado Pago rechazo los datos
// (con detalle y, si Mercado Pago las lista, opciones validas);
// 502 Mercado Pago no respondio.
import { conErrorInterno, corsHeaders, json, tokenBearer } from "../_shared/http.ts"
import {
  type ClienteMP,
  type DatosSucursal,
  ErrorMP,
  opcionesDelError,
  REGEX_CODIGO_MP,
  type SucursalMP,
} from "../_shared/mercadopago.ts"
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
  // Caja activa del club con el nombre del club (null si no es del club, esta
  // inactiva o dada de baja).
  caja: (clubId: string, cajaId: string) => Promise<{ id: string; nombre: string; club: string } | null>
  // El codigo de Mercado Pago ya lo tiene guardado otra caja (id = la caja
  // que lo pide, que no cuenta).
  codigoDeOtraCaja: (codigo: string, id: string) => Promise<boolean>
  urlWebhook: (clubId: string) => string
  origen?: string
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// Mismas reglas que private.mp_account_install.
export const REGEX_TOKEN = /^(APP_USR|TEST)-[A-Za-z0-9_-]{20,250}$/
export const REGEX_SECRETO = /^[A-Za-z0-9_-]{16,200}$/

// Codigos que Onticket les pone en Mercado Pago: "OT" + el uuid sin guiones
// (34 letras y numeros; Mercado Pago acepta hasta 40). Fijos: repetir la
// accion encuentra lo que ya se creo y no duplica.
export const codigoMp = (uuid: string) => `OT${uuid.replace(/-/g, "").toUpperCase()}`

// Nombre en letras y numeros, sin tildes ni espacios, en mayusculas (Mercado
// Pago solo acepta letras y numeros en el codigo).
const soloLetrasYNumeros = (t: string) =>
  t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "")

// Codigo de una caja en Mercado Pago: el nombre del club + el de la caja
// (hasta 18 letras o numeros cada uno), para reconocerla a simple vista
// ("Club Centro" + "Caja 2" -> CLUBCENTROCAJA2). Sin nada al azar. Si ese
// codigo ya lo tiene otra caja, se le suma un numero (n = 2, 3...):
// CLUBCENTROCAJA22. Se fija al crearla: el panel lo guarda en
// mp_external_pos_id y cambiar un nombre despues no lo cambia.
// Nombre de la caja en Mercado Pago: solo letras sin tilde, numeros y
// espacios, hasta 40. Mercado Pago rechaza otros ("name does not meet the
// expected format"), por ejemplo una tilde.
export function nombreCajaMp(nombre: string): string {
  const t = nombre.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9 ]/g, " ")
    .replace(/\s+/g, " ").trim().slice(0, 40).trim()
  return t || "Caja"
}

export function codigoCajaMp(club: string, caja: string, n = 1): string {
  const base = `${(soloLetrasYNumeros(club) || "CLUB").slice(0, 18)}${(soloLetrasYNumeros(caja) || "CAJA").slice(0, 18)}`
  return n > 1 ? `${base}${n}` : base
}

export function sucursalAUsar(lista: SucursalMP[], clubId: string): SucursalMP | null {
  const delClub = lista.find((s) => s.externalId === codigoMp(clubId))
  if (delClub) return delClub
  return lista.length === 1 ? lista[0] : null
}

function textoCampo(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null
  const t = v.trim().replace(/\s+/g, " ")
  return t.length >= 1 && t.length <= max && !/[\u0000-\u001f\u007f<>]/.test(t) ? t : null
}

function numeroCampo(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && /^-?\d{1,3}([.,]\d{1,10})?$/.test(v.trim())
    ? Number(v.trim().replace(",", "."))
    : NaN
  return Number.isFinite(n) ? n : null
}

// Datos de la sucursal. Las coordenadas tienen que caer en Argentina (asi se
// nota si se invirtieron latitud y longitud o falta el signo menos).
export function validarSucursal(c: Record<string, unknown>, clubId: string):
  | { datos: DatosSucursal }
  | { error: string; campo: string } {
  const nombre = textoCampo(c.nombre, 60)
  if (!nombre) return { error: "Escribí el nombre del local (hasta 60 caracteres).", campo: "nombre" }
  const calle = textoCampo(c.calle, 80)
  if (!calle) return { error: "Escribí la calle.", campo: "calle" }
  const numero = textoCampo(c.numero, 10)
  if (!numero) return { error: "Escribí el número de la calle (o S/N).", campo: "numero" }
  const ciudad = textoCampo(c.ciudad, 60)
  if (!ciudad) return { error: "Escribí la ciudad.", campo: "ciudad" }
  const provincia = textoCampo(c.provincia, 60)
  if (!provincia) return { error: "Elegí la provincia.", campo: "provincia" }
  const latitud = numeroCampo(c.latitud)
  const longitud = numeroCampo(c.longitud)
  if (latitud === null || longitud === null) {
    return { error: "Falta la ubicación del local (latitud y longitud).", campo: "ubicacion" }
  }
  if (latitud < -56 || latitud > -21 || longitud < -74 || longitud > -53) {
    return { error: "La ubicación no está en Argentina. Revisá que la latitud vaya primero y con el signo menos.", campo: "ubicacion" }
  }
  return { datos: { externalId: codigoMp(clubId), nombre, calle, numero, ciudad, provincia, latitud, longitud } }
}

export function crearHandler(deps: Dependencias) {
  return conErrorInterno("mp-cuenta", deps.origen, async function handler(req: Request): Promise<Response> {
    const cors = corsHeaders(deps.origen, req)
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

    // Conectar, reemplazar y desconectar la cuenta: solo el administrador de
    // plataforma del club (archivo 32; revision de seguridad M3). La base lo
    // vuelve a controlar en private.mp_account_require_admin.
    if ((c.accion === "conectar" || c.accion === "desconectar") && actor.tipo !== "platform_admin") {
      return json(
        { error: "Solo el administrador del club conecta o desconecta la cuenta de Mercado Pago.", code: "solo_administrador" },
        403,
        cors,
      )
    }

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
        const liveMode = c.prueba !== true && !accessToken.startsWith("TEST-") && !cuenta.esPrueba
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
        if (!REGEX_CODIGO_MP.test(pos)) {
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
      case "sucursales":
      case "crear_sucursal":
      case "editar_sucursal":
      case "crear_caja": {
        // Se valida el pedido antes de tocar la base o Mercado Pago.
        let datosSucursal: DatosSucursal | null = null
        let cajaId: string | null = null
        if (c.accion === "crear_sucursal" || c.accion === "editar_sucursal") {
          const v = validarSucursal(c, clubId)
          if ("error" in v) return json({ error: v.error, code: "invalido", campo: v.campo }, 400, cors)
          datosSucursal = v.datos
        }
        if (c.accion === "crear_caja") {
          cajaId = typeof c.cash_register_id === "string" && UUID.test(c.cash_register_id)
            ? c.cash_register_id.toLowerCase()
            : null
          if (!cajaId) return json({ error: "Falta la caja.", code: "invalido" }, 400, cors)
        }
        const caja = cajaId ? await deps.caja(clubId, cajaId) : null
        if (cajaId && !caja) {
          return json({ error: "La caja no es de este club o está inactiva.", code: "caja" }, 404, cors)
        }
        const t = await deps.tokenDelClub(clubId)
        if (!t) return json({ error: "Primero conectá la cuenta de Mercado Pago.", code: "sin_cuenta" }, 422, cors)
        const mp = deps.mp(t)
        // Codigo de la caja: el primero que no tenga guardado otra caja.
        let codigo: string | null = null
        if (caja) {
          for (let n = 1; n <= 50 && !codigo; n++) {
            const probar = codigoCajaMp(caja.club, caja.nombre, n)
            if (!(await deps.codigoDeOtraCaja(probar, caja.id))) codigo = probar
          }
          if (!codigo) {
            return json({
              error: "Ya hay demasiadas cajas con ese nombre. Cambiale el nombre a la caja.",
              code: "invalido",
            }, 400, cors)
          }
        }
        try {
          if (codigo && await mp.cajaExiste(codigo)) {
            return json({ ok: true, external_pos_id: codigo, ya_existia: true }, 200, cors)
          }
          const cuenta = await mp.cuenta()
          const lista = await mp.sucursales(cuenta.id)
          const usada = sucursalAUsar(lista, clubId)
          if (c.accion === "sucursales") {
            return json({
              ok: true,
              sucursales: lista.map((s) => ({
                id: s.id,
                nombre: s.nombre,
                direccion: s.direccion,
                del_club: s.externalId === codigoMp(clubId),
                lugar: s.lugar ?? null,
              })),
              usada: usada?.id ?? null,
            }, 200, cors)
          }
          if (datosSucursal && c.accion === "editar_sucursal") {
            // Se corrige la sucursal que usan las cajas; su codigo no cambia.
            if (!usada) {
              return json({ error: "Todavía no hay un local para corregir.", code: "sin_sucursal" }, 422, cors)
            }
            const s = await mp.editarSucursal(cuenta.id, usada.id, datosSucursal)
            return json({
              ok: true,
              sucursal: {
                id: usada.id,
                nombre: s.nombre,
                direccion: s.direccion,
                del_club: usada.externalId === codigoMp(clubId),
                lugar: s.lugar ?? null,
              },
            }, 200, cors)
          }
          if (datosSucursal) {
            const nueva = datosSucursal
            const existente = lista.find((s) => s.externalId === nueva.externalId)
            const s = existente ?? await mp.crearSucursal(cuenta.id, nueva)
            return json({
              ok: true,
              sucursal: { id: s.id, nombre: s.nombre, direccion: s.direccion, del_club: true },
              ya_existia: Boolean(existente),
            }, 200, cors)
          }
          // crear_caja
          if (!usada) {
            return lista.length === 0
              ? json({
                error: "Primero cargá los datos del local en Configuración → Mercado Pago.",
                code: "sin_sucursal",
              }, 422, cors)
              : json({
                error: "Tu cuenta de Mercado Pago tiene varias sucursales. Cargá los datos del local en Configuración → Mercado Pago para crear la del club.",
                code: "varias_sucursales",
              }, 422, cors)
          }
          await mp.crearCaja({ externalId: codigo!, nombre: nombreCajaMp(caja!.nombre), sucursal: usada })
          return json({ ok: true, external_pos_id: codigo, ya_existia: false }, 200, cors)
        } catch (e) {
          if (!(e instanceof ErrorMP)) throw e
          if (e.status === 401 || e.status === 403) {
            return json({
              error: "Mercado Pago no aceptó el Access Token conectado. El administrador tiene que reemplazar la cuenta.",
              code: "token_rechazado",
            }, 422, cors)
          }
          if (e.status === 400 || e.status === 404 || e.status === 409 || e.status === 422) {
            const campo = /city_name/.test(e.mensaje) ? "ciudad" : /state_name/.test(e.mensaje) ? "provincia" : null
            let opciones = opcionesDelError(e.mensaje)
            // Ciudad rechazada sin la lista: se busca la de la provincia (en
            // varias son los departamentos: Puerto Esperanza -> Iguazu).
            if (campo === "ciudad" && opciones.length === 0 && datosSucursal) {
              opciones = await mp.ciudades(datosSucursal.provincia).catch(() => [])
            }
            const que = c.accion === "crear_caja" ? "la caja" : "los datos del local"
            const ayuda = campo === "ciudad" && opciones.length
              ? " Elegí de la lista la ciudad o el departamento donde está el local."
              : ""
            return json({
              error: `Mercado Pago no aceptó ${que}.${e.mensaje ? ` ${e.mensaje.slice(0, 300)}` : ""}${ayuda}`,
              code: "rechazado",
              campo,
              opciones,
            }, 422, cors)
          }
          return json({ error: "Mercado Pago no respondió. Intentá de nuevo.", code: "mercadopago" }, 502, cors)
        }
      }
      default:
        return json({ error: "Acción desconocida.", code: "invalido" }, 400, cors)
    }
  })
}
