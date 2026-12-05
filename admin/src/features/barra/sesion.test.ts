// Login de barra contra pos-login (CLAUDE.md, seccion 3 bis) y guardado de
// la sesion y las llaves en el aparato (regla 45).
import { describe, expect, it, vi } from "vitest"
import { LLAVE_BARRA_A, PRIVADA_BARRA_A_PRUEBA } from "@/test/barra"
import { almacenEnMemoria } from "./almacen"
import { entrarBarra, MENSAJE_OTRA_PERSONA } from "./entrar"
import { loginBarra, MENSAJES, tokenVigente, validarPedidoBarra, type SesionBarra } from "./sesion"

const BARRA_KEY = LLAVE_BARRA_A
const BARRA_PRIVADA = PRIVADA_BARRA_A_PRUEBA

function respuesta(status: number, cuerpo: unknown) {
  return new Response(JSON.stringify(cuerpo), { status, headers: { "Content-Type": "application/json" } })
}

const OK = {
  token: "jwt",
  expira: "2026-11-16T04:00:00.000Z",
  powersync_url: "https://ps.test",
  persona: { id: "p1", full_name: "Pedro", role: "bartender" },
  club: { id: "c1", name: "Club A" },
  cash_register_id: null,
  location_id: "b1",
  llaves_qr: [
    {
      key_id: BARRA_KEY,
      purpose: "bar_encryption",
      algorithm: "X25519",
      cash_register_id: null,
      private_key: BARRA_PRIVADA,
      active: true,
    },
    {
      key_id: "f1",
      purpose: "register_signing",
      algorithm: "Ed25519",
      cash_register_id: "x",
      private_key: "zzz",
      active: true,
    },
  ],
}

const config = (f: typeof fetch) => ({ supabaseUrl: "https://sb.test/", publishableKey: "sb_publishable_x", fetch: f })
const pedido = { club: " Club-A ", usuario: "Pedro ", pin: "482913" }

describe("loginBarra", () => {
  it("llama a pos-login con club y usuario normalizados y la clave publicable", async () => {
    const f = vi.fn(async () => respuesta(200, OK))
    const r = await loginBarra(config(f as unknown as typeof fetch), pedido)
    expect(r.ok).toBe(true)
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe("https://sb.test/functions/v1/pos-login")
    expect(JSON.parse(init.body as string)).toEqual({ club: "club-a", usuario: "pedro", pin: "482913" })
    expect((init.headers as Record<string, string>).apikey).toBe("sb_publishable_x")
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined()
  })

  it("arma la sesion sin el PIN y se queda solo con las llaves de barra (nunca una de firma)", async () => {
    const r = await loginBarra(config((async () => respuesta(200, OK)) as unknown as typeof fetch), pedido)
    if (!r.ok) throw new Error(r.error)
    expect(r.sesion).toEqual({
      token: "jwt",
      expira: OK.expira,
      powersyncUrl: "https://ps.test",
      persona: { id: "p1", nombre: "Pedro" },
      club: { id: "c1", nombre: "Club A", slug: "club-a" },
      usuario: "pedro",
      barraId: "b1",
    })
    expect(JSON.stringify(r.sesion)).not.toContain("482913")
    expect(r.llaves.map((l) => l.key_id)).toEqual([BARRA_KEY])
  })

  it("sin powersync_url en la respuesta usa la del panel", async () => {
    const f = (async () => respuesta(200, { ...OK, powersync_url: null })) as unknown as typeof fetch
    const r = await loginBarra({ ...config(f), powersyncUrl: "https://env.ps" }, pedido)
    expect(r.ok && r.sesion.powersyncUrl).toBe("https://env.ps")
  })

  it("un cajero no entra en modo Barra", async () => {
    const f = (async () =>
      respuesta(200, { ...OK, persona: { ...OK.persona, role: "cashier" } })) as unknown as typeof fetch
    expect(await loginBarra(config(f), pedido)).toEqual({ ok: false, error: MENSAJES.noBarra })
  })

  it("errores: credenciales, bloqueo con hora, sin barra, funcion sin publicar, sin red", async () => {
    const con = (status: number, cuerpo: unknown = {}) =>
      loginBarra(config((async () => respuesta(status, cuerpo)) as unknown as typeof fetch), pedido)
    expect(await con(401)).toEqual({ ok: false, error: MENSAJES.credenciales })
    const bloqueado = await con(423, { code: "bloqueado", hasta: "2026-11-16T03:15:00.000Z" })
    expect(bloqueado.ok).toBe(false)
    if (!bloqueado.ok) expect(bloqueado.error).toMatch(/bloqueado por intentos fallidos hasta las \d\d:\d\d/)
    expect(await con(403)).toEqual({ ok: false, error: MENSAJES.sinAsignacion })
    expect(await con(404)).toEqual({ ok: false, error: MENSAJES.sinFuncion })
    expect(await con(500)).toEqual({ ok: false, error: MENSAJES.generico })
    const sinRed = await loginBarra(
      config((async () => {
        throw new TypeError("Failed to fetch")
      }) as unknown as typeof fetch),
      pedido,
    )
    expect(sinRed).toEqual({ ok: false, error: MENSAJES.sinConexion })
  })

  it("valida el pedido como pos-login", () => {
    expect(validarPedidoBarra({ club: "club-a", usuario: "pedro", pin: "482913" })).toEqual({})
    expect(Object.keys(validarPedidoBarra({ club: "Club A!", usuario: "p", pin: "12" })).sort()).toEqual([
      "club",
      "pin",
      "usuario",
    ])
  })

  it("el token se considera vencido un minuto antes", () => {
    const expira = "2026-11-16T04:00:00.000Z"
    expect(tokenVigente({ expira }, Date.parse("2026-11-16T03:58:00Z"))).toBe(true)
    expect(tokenVigente({ expira }, Date.parse("2026-11-16T03:59:30Z"))).toBe(false)
    expect(tokenVigente({ expira: "basura" })).toBe(false)
  })
})

describe("entrarBarra", () => {
  it("guarda la sesion y las llaves de barra como CryptoKey no extraible", async () => {
    const almacen = almacenEnMemoria()
    const r = await entrarBarra(config((async () => respuesta(200, OK)) as unknown as typeof fetch), almacen, pedido)
    if (!r.ok) throw new Error(r.error)
    expect((await almacen.leerSesion())?.persona.id).toBe("p1")
    const llaves = await almacen.leerLlaves()
    expect([...llaves.keys()]).toEqual([BARRA_KEY])
    const k = llaves.get(BARRA_KEY) as CryptoKey
    expect(k.extractable).toBe(false)
    expect(k.algorithm.name).toBe("X25519")
    await expect(crypto.subtle.exportKey("pkcs8", k)).rejects.toThrow()
  })

  it("al renovar, otra persona no puede tomar la sesion", async () => {
    const almacen = almacenEnMemoria()
    const actual = { persona: { id: "otra" }, club: { id: "c1" } } as SesionBarra
    const r = await entrarBarra(
      config((async () => respuesta(200, OK)) as unknown as typeof fetch),
      almacen,
      pedido,
      actual,
    )
    expect(r).toEqual({ ok: false, error: MENSAJE_OTRA_PERSONA })
    expect(await almacen.leerSesion()).toBeNull()
  })

  it("sin llave de barra no entra (no podria leer ningun ticket)", async () => {
    const f = (async () => respuesta(200, { ...OK, llaves_qr: [] })) as unknown as typeof fetch
    const r = await entrarBarra(config(f), almacenEnMemoria(), pedido)
    expect(r.ok).toBe(false)
  })
})
