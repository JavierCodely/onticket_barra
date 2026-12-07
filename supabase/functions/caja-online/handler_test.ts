import { assertEquals } from "jsr:@std/assert@1.0.13"
import { type ClienteMP, ErrorMP, type OrdenMP } from "../_shared/mercadopago.ts"
import type { Cajero, Cobro } from "./consultas.ts"
import { crearHandler, type Dependencias, subSinVerificar } from "./handler.ts"
import { validarPedido } from "./validar.ts"

const ID = "e0000000-0000-0000-0000-000000000001"
const PROD = "40000000-0000-0000-0000-000000000002"
const OLGA: Cajero = {
  authUserId: "dddddddd-0000-0000-0000-0000000000d1",
  userId: "30000000-0000-0000-0000-0000000000d1",
  clubId: "c0000000-0000-0000-0000-00000000000a",
  nombre: "Olga",
  club: "Club A",
  cajaId: "20000000-0000-0000-0000-000000000001",
  caja: "Caja 1",
  barraId: "10000000-0000-0000-0000-00000000000a",
  barra: "Barra A",
  posMp: "CAJA1",
  esRrpp: false,
}
const RITA: Cajero = { ...OLGA, nombre: "Rita", esRrpp: true }

function cobro(extra: Partial<Cobro> = {}): Cobro {
  return {
    id: ID,
    estado: "pending",
    total: "12000.00",
    efectivo: "2000.00",
    mercadopago: "10000.00",
    orden: null,
    qr: null,
    vence: "2026-11-17T03:10:00.000Z",
    pagoTardio: false,
    posMp: "CAJA1",
    creado: "2026-11-17T03:00:00.000Z",
    ticket: null,
    rrpp: null,
    lineas: [],
    ...extra,
  }
}

function orden(extra: Partial<OrdenMP> = {}): OrdenMP {
  return {
    id: "ORD01",
    status: "created",
    statusDetail: "created",
    externalReference: ID,
    totalAmount: "10000.00",
    userId: "123456",
    externalPosId: "CAJA1",
    qrData: "000201QR",
    paymentId: null,
    paidAmount: null,
    ...extra,
  }
}

type Registro = { llamadas: string[]; ordenesCreadas: { id: string; monto: string; posExterno: string }[] }

function armar(
  opciones: {
    cobroCreado?: Cobro
    cobroLeido?: Cobro | null
    mp?: Partial<ClienteMP>
    cajero?: Cajero | null
    token?: string | null
  } = {},
) {
  const r: Registro = { llamadas: [], ordenesCreadas: [] }
  let actual = opciones.cobroLeido === undefined ? cobro({ orden: "ORD01" }) : opciones.cobroLeido
  const mp: ClienteMP = {
    crearOrdenQR: (p) => {
      r.ordenesCreadas.push({ id: p.id, monto: p.monto, posExterno: p.posExterno })
      return Promise.resolve(orden())
    },
    leerOrden: () => Promise.resolve(orden()),
    cancelarOrden: () => Promise.resolve(orden({ status: "canceled" })),
    cuenta: () => Promise.reject(new Error("no")),
    cajaExiste: () => Promise.resolve(true),
    sucursales: () => Promise.reject(new Error("no")),
    crearSucursal: () => Promise.reject(new Error("no")),
    editarSucursal: () => Promise.reject(new Error("no")),
    ciudades: () => Promise.resolve([]),
    crearCaja: () => Promise.reject(new Error("no")),
    ...opciones.mp,
  }
  const deps: Dependencias = {
    usuarioDelToken: (t) => Promise.resolve(t === "sesion" ? OLGA.authUserId : null),
    cajero: () => Promise.resolve(opciones.cajero === undefined ? OLGA : opciones.cajero),
    contexto: () => Promise.resolve({ caja: "Caja 1" }),
    cotizar: (_c, _items, rrpp) => {
      r.llamadas.push(`cotizar ${rrpp ? rrpp.tipo : "-"}`)
      return Promise.resolve({ total: "7000" })
    },
    crearCobro: (_c, id, items, efectivo, rrpp) => {
      r.llamadas.push(`crear ${id} ${items.length} ${efectivo}${rrpp ? ` ${rrpp.tipo} ${rrpp.valor} ${rrpp.motivo}` : ""}`)
      return Promise.resolve(opciones.cobroCreado ?? cobro())
    },
    leerCobro: () => Promise.resolve(actual),
    adjuntarOrden: (_c, id, o, qr) => {
      r.llamadas.push(`adjuntar ${id} ${o} ${qr}`)
      return Promise.resolve(cobro({ orden: o, qr }))
    },
    aplicarOrden: (_club, o) => {
      r.llamadas.push(`aplicar ${o.id} ${o.status} ${o.paidAmount}`)
      actual = cobro({ orden: o.id, estado: o.status === "processed" ? "approved" : "canceled" })
      return Promise.resolve(actual)
    },
    cancelarCobro: (_c, id) => {
      r.llamadas.push(`cancelar ${id}`)
      return Promise.resolve(cobro({ estado: "canceled" }))
    },
    cobros: () => Promise.resolve([]),
    tokenMP: () => Promise.resolve(opciones.token === undefined ? "APP_USR-token" : opciones.token),
    mp: (t) => {
      r.llamadas.push(`mp ${t}`)
      return mp
    },
  }
  return { handler: crearHandler(deps), r }
}

const pedir = (h: (req: Request) => Promise<Response>, cuerpo: unknown, token = "sesion") =>
  h(
    new Request("http://x/caja-online", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify(cuerpo),
    }),
  )

const ITEMS = [{ product_id: PROD, quantity: 1 }]

Deno.test("validar: solo producto y cantidad; precio del aparato descartado; efectivo como monto", () => {
  const v = validarPedido({ accion: "cobrar", id: ID, items: [{ product_id: PROD, quantity: 2, unit_price: 1 }], efectivo: "2000.50" })
  assertEquals(v, {
    ok: true,
    pedido: { accion: "cobrar", id: ID, items: [{ product_id: PROD, quantity: 2 }], efectivo: "2000.50", rrpp: null },
  })
  assertEquals(validarPedido({ accion: "cobrar", id: ID, items: ITEMS }).ok, true, "sin efectivo = 0")
  for (
    const malo of [
      { accion: "cobrar", id: "x", items: ITEMS },
      { accion: "cobrar", id: ID, items: [] },
      { accion: "cobrar", id: ID, items: [{ product_id: PROD, quantity: 0 }] },
      { accion: "cobrar", id: ID, items: [{ product_id: PROD, quantity: 1.5 }] },
      { accion: "cobrar", id: ID, items: [{ product_id: "x", quantity: 1 }] },
      { accion: "cobrar", id: ID, items: ITEMS, efectivo: "-1" },
      { accion: "cobrar", id: ID, items: ITEMS, efectivo: "1.001" },
      { accion: "estado" },
      { accion: "borrar" },
      [],
    ]
  ) assertEquals(validarPedido(malo).ok, false, JSON.stringify(malo))
})

Deno.test("sin sesion o sin ser Caja online activa: 401", async () => {
  assertEquals((await pedir(armar().handler, { accion: "contexto" }, "otro")).status, 401)
  assertEquals((await pedir(armar({ cajero: null }).handler, { accion: "contexto" })).status, 401)
})

Deno.test("cobrar: crea el cobro y la orden QR por la parte de MP, con el id del cobro", async () => {
  const { handler, r } = armar()
  const res = await pedir(handler, { accion: "cobrar", id: ID, items: ITEMS, efectivo: "2000" })
  assertEquals(res.status, 200)
  const cuerpo = await res.json()
  assertEquals(cuerpo.cobro.qr, "000201QR")
  assertEquals(r.ordenesCreadas, [{ id: ID, monto: "10000.00", posExterno: "CAJA1" }])
  assertEquals(r.llamadas.includes(`adjuntar ${ID} ORD01 000201QR`), true)
  assertEquals(JSON.stringify(cuerpo).includes("APP_USR"), false, "el token nunca vuelve")
})

Deno.test("cobrar: solo efectivo o reintento con orden ya creada no llama a Mercado Pago", async () => {
  for (const c of [cobro({ estado: "approved", mercadopago: "0.00" }), cobro({ orden: "ORD01", qr: "000201QR" })]) {
    const { handler, r } = armar({ cobroCreado: c })
    assertEquals((await pedir(handler, { accion: "cobrar", id: ID, items: ITEMS })).status, 200)
    assertEquals(r.ordenesCreadas.length, 0)
  }
})

Deno.test("cobrar: Mercado Pago sin respuesta -> 502 y el cobro sigue pendiente; rechazo -> 422 y se cancela", async () => {
  const caida = armar({ mp: { crearOrdenQR: () => Promise.reject(new ErrorMP(0, "sin_conexion")) } })
  assertEquals((await pedir(caida.handler, { accion: "cobrar", id: ID, items: ITEMS })).status, 502)
  assertEquals(caida.r.llamadas.some((l) => l.startsWith("cancelar")), false)

  const rechazo = armar({ mp: { crearOrdenQR: () => Promise.reject(new ErrorMP(400, "invalid_pos")) } })
  const res = await pedir(rechazo.handler, { accion: "cobrar", id: ID, items: ITEMS })
  assertEquals(res.status, 422)
  assertEquals(rechazo.r.llamadas.includes(`cancelar ${ID}`), true)
})

Deno.test("cobrar: QR de menos de $15 (minimo de Mercado Pago) -> 422 sin llamar a Mercado Pago, cobro cancelado", async () => {
  const { handler, r } = armar({ cobroCreado: cobro({ mercadopago: "6.00" }) })
  const res = await pedir(handler, { accion: "cobrar", id: ID, items: ITEMS })
  assertEquals(res.status, 422)
  assertEquals((await res.json()).code, "minimo_mercadopago")
  assertEquals(r.ordenesCreadas.length, 0)
  assertEquals(r.llamadas.includes(`cancelar ${ID}`), true)
  // $15 justos si
  const justo = armar({ cobroCreado: cobro({ mercadopago: "15.00" }) })
  assertEquals((await pedir(justo.handler, { accion: "cobrar", id: ID, items: ITEMS })).status, 200)
})

Deno.test("cobrar: sin cuenta de Mercado Pago -> 422", async () => {
  const { handler } = armar({ token: null })
  assertEquals((await pedir(handler, { accion: "cobrar", id: ID, items: ITEMS })).status, 422)
})

Deno.test("cobrar: regla de la base (sin noche) -> 422 con su mensaje", async () => {
  const h = crearHandler({
    ...({} as Dependencias),
    usuarioDelToken: () => Promise.resolve("u"),
    cajero: () => Promise.resolve(OLGA),
    crearCobro: () => Promise.reject(Object.assign(new Error("No hay una noche iniciada"), { code: "23514" })),
    tokenMP: () => Promise.resolve(null),
  } as Dependencias)
  const res = await pedir(h, { accion: "cobrar", id: ID, items: ITEMS })
  assertEquals(res.status, 422)
  assertEquals((await res.json()).error, "No hay una noche iniciada")
})

Deno.test("estado: lee la orden en Mercado Pago y la aplica; si no es la del cobro, la ignora", async () => {
  const pagada = armar({ mp: { leerOrden: () => Promise.resolve(orden({ status: "processed", paidAmount: "10000.00" })) } })
  const res = await pedir(pagada.handler, { accion: "estado", id: ID })
  assertEquals((await res.json()).cobro.estado, "approved")
  assertEquals(pagada.r.llamadas.includes("aplicar ORD01 processed 10000.00"), true)

  const ajena = armar({ mp: { leerOrden: () => Promise.resolve(orden({ status: "processed", externalReference: "otro" })) } })
  assertEquals((await (await pedir(ajena.handler, { accion: "estado", id: ID })).json()).cobro.estado, "pending")
  assertEquals(ajena.r.llamadas.some((l) => l.startsWith("aplicar")), false)

  const caida = armar({ mp: { leerOrden: () => Promise.reject(new ErrorMP(0, "sin_conexion")) } })
  assertEquals((await pedir(caida.handler, { accion: "estado", id: ID })).status, 200, "se reintenta solo")

  const noEsSuyo = armar({ cobroLeido: null })
  assertEquals((await pedir(noEsSuyo.handler, { accion: "estado", id: ID })).status, 404)
})

Deno.test("cancelar: cancela la orden y el cobro; si ya se pago, queda aprobado", async () => {
  const normal = armar()
  assertEquals((await (await pedir(normal.handler, { accion: "cancelar", id: ID })).json()).cobro.estado, "canceled")
  assertEquals(normal.r.llamadas.includes(`cancelar ${ID}`), true)

  const yaPagado = armar({
    mp: {
      cancelarOrden: () => Promise.reject(new ErrorMP(409, "order_already_processed")),
      leerOrden: () => Promise.resolve(orden({ status: "processed", paidAmount: "10000.00" })),
    },
  })
  const res = await pedir(yaPagado.handler, { accion: "cancelar", id: ID })
  assertEquals((await res.json()).cobro.estado, "approved")
  assertEquals(yaPagado.r.llamadas.includes(`cancelar ${ID}`), false, "no se cancela un cobro pagado")

  const caida = armar({ mp: { cancelarOrden: () => Promise.reject(new ErrorMP(503, "x")) } })
  assertEquals((await pedir(caida.handler, { accion: "cancelar", id: ID })).status, 502)
  assertEquals(caida.r.llamadas.includes(`cancelar ${ID}`), false, "sin saber si se pago, no se cancela")
})

Deno.test("validar: beneficio RRPP (free, % o precio fijo), motivo al cobrar, free sin efectivo", () => {
  assertEquals(validarPedido({ accion: "cotizar", items: ITEMS, rrpp: { tipo: "free" } }), {
    ok: true,
    pedido: { accion: "cotizar", items: ITEMS, rrpp: { tipo: "free", valor: null, motivo: "" } },
  })
  assertEquals(
    validarPedido({ accion: "cobrar", id: ID, items: ITEMS, efectivo: "0", rrpp: { tipo: "percentage", valor: 50, motivo: " VIP " } }),
    {
      ok: true,
      pedido: {
        accion: "cobrar",
        id: ID,
        items: ITEMS,
        efectivo: "0",
        rrpp: { tipo: "percentage", valor: "50", motivo: "VIP" },
      },
    },
  )
  for (
    const malo of [
      { accion: "cobrar", id: ID, items: ITEMS, rrpp: { tipo: "free" } },
      { accion: "cobrar", id: ID, items: ITEMS, rrpp: { tipo: "free", motivo: "   " } },
      { accion: "cobrar", id: ID, items: ITEMS, efectivo: "100", rrpp: { tipo: "free", motivo: "x" } },
      { accion: "cotizar", items: ITEMS, rrpp: { tipo: "percentage", valor: 120 } },
      { accion: "cotizar", items: ITEMS, rrpp: { tipo: "percentage", valor: 0 } },
      { accion: "cotizar", items: ITEMS, rrpp: { tipo: "total", valor: "abc" } },
      { accion: "cotizar", items: ITEMS, rrpp: { tipo: "regalo" } },
      { accion: "cotizar", items: ITEMS, rrpp: { tipo: "free", motivo: "x".repeat(201) } },
    ]
  ) assertEquals(validarPedido(malo).ok, false, JSON.stringify(malo))
})

Deno.test("RRPP: una Caja online comun no da free ni descuentos (403, no cotiza ni cobra)", async () => {
  const { handler, r } = armar()
  const res = await pedir(handler, { accion: "cobrar", id: ID, items: ITEMS, rrpp: { tipo: "free", motivo: "Amigo" } })
  assertEquals(res.status, 403)
  assertEquals((await pedir(handler, { accion: "cotizar", items: ITEMS, rrpp: { tipo: "free" } })).status, 403)
  assertEquals(r.llamadas, [])
})

Deno.test("RRPP: free se crea sin orden de Mercado Pago; el descuento llega a la base", async () => {
  const free = cobro({ estado: "approved", total: "0.00", efectivo: "0.00", mercadopago: "0.00", rrpp: "free" })
  const { handler, r } = armar({ cajero: RITA, cobroCreado: free })
  const res = await pedir(handler, { accion: "cobrar", id: ID, items: ITEMS, rrpp: { tipo: "free", motivo: "Cumple" } })
  assertEquals(res.status, 200)
  assertEquals((await res.json()).cobro.rrpp, "free")
  assertEquals(r.llamadas, [`crear ${ID} 1 0 free null Cumple`])
  assertEquals(r.ordenesCreadas, [])

  const otro = armar({ cajero: RITA })
  assertEquals((await pedir(otro.handler, { accion: "cotizar", items: ITEMS, rrpp: { tipo: "total", valor: "5000" } })).status, 200)
  assertEquals(otro.r.llamadas, ["cotizar total"])
})

// Un JWT armado a mano (la firma no importa: la verifica Supabase Auth).
function jwtCon(sub: unknown): string {
  const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_")
  return `${b64({ alg: "ES256" })}.${b64({ sub })}.firma`
}

Deno.test("subSinVerificar: lee el sub o null", () => {
  assertEquals(subSinVerificar(jwtCon(OLGA.authUserId)), OLGA.authUserId)
  for (const malo of ["", "a.b", "a.b.c.d", "x.@@@.y", jwtCon(5), jwtCon(""), jwtCon(null)]) {
    assertEquals(subSinVerificar(malo), null, malo)
  }
})

// La persona se busca a la vez que Auth verifica la sesion, con el sub del
// token. Si Auth dice otro usuario (token adulterado), se usa el de Auth.
function armarSesion(authDice: string | null) {
  const buscados: string[] = []
  const deps: Partial<Dependencias> = {
    usuarioDelToken: () => Promise.resolve(authDice),
    cajero: (id) => {
      buscados.push(id)
      return Promise.resolve(id === OLGA.authUserId ? OLGA : id === "auth-rita" ? RITA : null)
    },
  }
  return { buscados, deps }
}

Deno.test("sesion: la persona del sub se usa solo si Auth confirma el mismo usuario", async () => {
  const pedirCon = async (authDice: string | null, sub: string) => {
    const s = armarSesion(authDice)
    const registro: string[] = []
    const handler = crearHandler({
      ...dependenciasMinimas(registro),
      ...s.deps,
    } as Dependencias)
    const res = await pedir(handler, { accion: "contexto" }, jwtCon(sub))
    return { status: res.status, cuerpo: await res.json(), buscados: s.buscados }
  }
  // Mismo usuario: una sola busqueda, en paralelo
  const ok = await pedirCon(OLGA.authUserId, OLGA.authUserId)
  assertEquals(ok.status, 200)
  assertEquals(ok.cuerpo.caja, "Caja 1")
  assertEquals(ok.buscados, [OLGA.authUserId])
  // Auth dice otro usuario que el sub: se busca y se usa el de Auth
  const otro = await pedirCon("auth-rita", OLGA.authUserId)
  assertEquals(otro.status, 200)
  assertEquals(otro.buscados, [OLGA.authUserId, "auth-rita"])
  // Auth rechaza la sesion: 401 aunque el sub sea de una Caja online
  const sinSesion = await pedirCon(null, OLGA.authUserId)
  assertEquals(sinSesion.status, 401)
})

function dependenciasMinimas(registro: string[]): Dependencias {
  const no = () => Promise.reject(new Error("no"))
  return {
    usuarioDelToken: () => Promise.resolve(null),
    cajero: () => Promise.resolve(null),
    contexto: (c) => Promise.resolve({ caja: c.caja, persona: c.nombre }),
    cotizar: no,
    crearCobro: no,
    leerCobro: no,
    adjuntarOrden: no,
    aplicarOrden: no,
    cancelarCobro: no,
    cobros: () => Promise.resolve([]),
    tokenMP: () => {
      registro.push("token")
      return Promise.resolve(null)
    },
    mp: () => {
      throw new Error("no")
    },
  }
}

Deno.test("cobrar: el token de Mercado Pago se pide a la vez que se crea el cobro", async () => {
  const orden: string[] = []
  let soltarCrear: () => void = () => {}
  const crearEspera = new Promise<void>((r) => (soltarCrear = r))
  const deps: Dependencias = {
    ...dependenciasMinimas([]),
    usuarioDelToken: () => Promise.resolve(OLGA.authUserId),
    cajero: () => Promise.resolve(OLGA),
    crearCobro: async () => {
      orden.push("crear empieza")
      await crearEspera
      orden.push("crear termina")
      return cobro({ estado: "approved", mercadopago: "0.00", efectivo: "12000.00" })
    },
    tokenMP: () => {
      orden.push("token")
      soltarCrear()
      return Promise.resolve("APP_USR-token")
    },
  }
  const res = await pedir(crearHandler(deps), { accion: "cobrar", id: ID, items: ITEMS, efectivo: "12000" })
  assertEquals(res.status, 200)
  // El token se pidio antes de que terminara de crearse el cobro
  assertEquals(orden, ["token", "crear empieza", "crear termina"])
})

Deno.test("cobrar: si el token falla y el cobro es todo en efectivo, no importa", async () => {
  const deps: Dependencias = {
    ...dependenciasMinimas([]),
    usuarioDelToken: () => Promise.resolve(OLGA.authUserId),
    cajero: () => Promise.resolve(OLGA),
    crearCobro: () => Promise.resolve(cobro({ estado: "approved", mercadopago: "0.00", efectivo: "12000.00" })),
    tokenMP: () => Promise.reject(new Error("vault caido")),
  }
  const res = await pedir(crearHandler(deps), { accion: "cobrar", id: ID, items: ITEMS, efectivo: "12000" })
  assertEquals(res.status, 200)
  assertEquals((await res.json()).cobro.estado, "approved")
})
