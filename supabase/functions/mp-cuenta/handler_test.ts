import { assertEquals } from "jsr:@std/assert@1.0.13"
import { type ClienteMP, ErrorMP } from "../_shared/mercadopago.ts"
import { crearHandler, type Dependencias } from "./handler.ts"

const CLUB = "c0000000-0000-0000-0000-00000000000a"
const TOKEN = "APP_USR-1111111111111111-111111-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-123"
const SECRETO = "secretowebhook1234567890"

function armar(
  cuenta: ClienteMP["cuenta"] = () => Promise.resolve({ id: "123456", nickname: "CLUBA", siteId: "MLA", esPrueba: false }),
) {
  const instaladas: unknown[] = []
  const deps: Dependencias = {
    usuarioDelToken: (t) => Promise.resolve(t === "sesion" ? "auth-ana" : null),
    actor: (_a, club) => Promise.resolve(club === CLUB ? { tipo: "platform_admin", id: "a1" } : null),
    mp: () => ({ cuenta, cajaExiste: (id: string) => Promise.resolve(id === "CAJA1") }) as unknown as ClienteMP,
    instalar: (club, c, token, secreto, actor) => {
      instaladas.push({ club, c, token, secreto, actor })
      return Promise.resolve("cuenta-1")
    },
    desconectar: () => Promise.resolve(true),
    tokenDelClub: () => Promise.resolve(TOKEN),
    urlWebhook: (club) => `https://x.supabase.co/functions/v1/mp-webhook?club=${club}`,
  }
  return { h: crearHandler(deps), instaladas }
}

const pedir = (h: (r: Request) => Promise<Response>, cuerpo: unknown, token = "sesion") =>
  h(new Request("http://x", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(cuerpo) }))

Deno.test("conectar: valida el token en Mercado Pago y guarda; nunca devuelve secretos", async () => {
  const { h, instaladas } = armar()
  const res = await pedir(h, { club_id: CLUB, accion: "conectar", access_token: TOKEN, webhook_secret: SECRETO })
  assertEquals(res.status, 200)
  const texto = await res.text()
  assertEquals(texto.includes(TOKEN) || texto.includes(SECRETO), false)
  const cuerpo = JSON.parse(texto)
  assertEquals(cuerpo.cuenta, { collector_id: "123456", nickname: "CLUBA", live_mode: true })
  assertEquals(cuerpo.webhook_url, `https://x.supabase.co/functions/v1/mp-webhook?club=${CLUB}`)
  assertEquals(instaladas.length, 1)
})

Deno.test("conectar: una cuenta de prueba segun Mercado Pago queda en prueba aunque digan produccion (M2)", async () => {
  const { h, instaladas } = armar(() => Promise.resolve({ id: "777", nickname: "TESTUSER", siteId: "MLA", esPrueba: true }))
  const res = await pedir(h, { club_id: CLUB, accion: "conectar", access_token: TOKEN, webhook_secret: SECRETO, prueba: false })
  assertEquals(res.status, 200)
  assertEquals((await res.json()).cuenta.live_mode, false)
  assertEquals((instaladas[0] as { c: { liveMode: boolean } }).c.liveMode, false)
})

Deno.test("conectar: credenciales de prueba (APP_USR- o TEST-) se guardan como prueba", async () => {
  for (const [token, prueba] of [[TOKEN, true], ["TEST-1111111111111111-111111-aaaaaaaaaaaaaaaaaaaaaaaa-1", false]] as const) {
    const { h, instaladas } = armar()
    const res = await pedir(h, { club_id: CLUB, accion: "conectar", access_token: token, webhook_secret: SECRETO, prueba })
    assertEquals((await res.json()).cuenta.live_mode, false)
    assertEquals((instaladas[0] as { c: { liveMode: boolean } }).c.liveMode, false)
  }
  const { h } = armar()
  const malo = { club_id: CLUB, accion: "conectar", access_token: TOKEN, webhook_secret: SECRETO, prueba: "si" }
  assertEquals((await pedir(h, malo)).status, 400)
})

Deno.test("conectar: sin sesion 401, club ajeno 403, formato 400, token rechazado 400, otro pais 400, MP caido 502", async () => {
  const datos = { club_id: CLUB, accion: "conectar", access_token: TOKEN, webhook_secret: SECRETO }
  assertEquals((await pedir(armar().h, datos, "otro")).status, 401)
  assertEquals((await pedir(armar().h, { ...datos, club_id: "c0000000-0000-0000-0000-00000000000b" })).status, 403)
  assertEquals((await pedir(armar().h, { ...datos, access_token: "abc" })).status, 400)
  assertEquals((await pedir(armar().h, { ...datos, webhook_secret: "corto" })).status, 400)
  const rechazado = armar(() => Promise.reject(new ErrorMP(401, "unauthorized")))
  assertEquals((await pedir(rechazado.h, datos)).status, 400)
  assertEquals(rechazado.instaladas.length, 0)
  const brasil = armar(() => Promise.resolve({ id: "1", nickname: null, siteId: "MLB", esPrueba: false }))
  assertEquals((await pedir(brasil.h, datos)).status, 400)
  assertEquals(brasil.instaladas.length, 0)
  assertEquals((await pedir(armar(() => Promise.reject(new ErrorMP(0, "x"))).h, datos)).status, 502)
})

Deno.test("desconectar y verificar caja", async () => {
  const { h } = armar()
  assertEquals((await (await pedir(h, { club_id: CLUB, accion: "desconectar" })).json()).desconectada, true)
  assertEquals((await (await pedir(h, { club_id: CLUB, accion: "verificar_caja", external_pos_id: "CAJA1" })).json()).existe, true)
  assertEquals((await (await pedir(h, { club_id: CLUB, accion: "verificar_caja", external_pos_id: "CAJA9" })).json()).existe, false)
  assertEquals((await pedir(h, { club_id: CLUB, accion: "verificar_caja", external_pos_id: "con espacio" })).status, 400)
})

Deno.test("encargado: no conecta ni desconecta (403, no llama a Mercado Pago ni a la base), pero verifica la caja", async () => {
  const instaladas: unknown[] = []
  let desconexiones = 0
  let consultasMP = 0
  const h = crearHandler({
    usuarioDelToken: () => Promise.resolve("auth-encargado"),
    actor: () => Promise.resolve({ tipo: "user", id: "u4" }),
    mp: () => ({
      cuenta: () => (consultasMP++, Promise.resolve({ id: "999", nickname: "PROPIA", siteId: "MLA", esPrueba: false })),
      cajaExiste: () => Promise.resolve(true),
    }) as unknown as ClienteMP,
    instalar: (...a) => (instaladas.push(a), Promise.resolve("x")),
    desconectar: () => (desconexiones++, Promise.resolve(true)),
    tokenDelClub: () => Promise.resolve(TOKEN),
    urlWebhook: () => "x",
  })
  const conectar = await pedir(h, { club_id: CLUB, accion: "conectar", access_token: TOKEN, webhook_secret: SECRETO })
  assertEquals(conectar.status, 403)
  assertEquals((await conectar.json()).code, "solo_administrador")
  assertEquals((await pedir(h, { club_id: CLUB, accion: "desconectar" })).status, 403)
  assertEquals([instaladas.length, desconexiones, consultasMP], [0, 0, 0])
  assertEquals((await (await pedir(h, { club_id: CLUB, accion: "verificar_caja", external_pos_id: "CAJA1" })).json()).existe, true)
})
