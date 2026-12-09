import { assert, assertEquals } from "jsr:@std/assert@1.0.13"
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
  esMovil: false,
}
const RITA: Cajero = { ...OLGA, nombre: "Rita", esRrpp: true }
// Cajero Movil (archivo 38): vende mesas y cobra pedidos de mesas
const MARTA: Cajero = { ...OLGA, nombre: "Marta", caja: "Caja Mesas", posMp: "MESAS", esMovil: true }
const MESA = "1e000000-0000-0000-0000-000000000005"
const RESERVA = "c1000000-0000-0000-0000-0000000000e5"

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
    tipo: "products",
    mesa: null,
    inicio: "0.00",
    pagaCon: null,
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
    cotizar: (_c, _items, rrpp, reserva) => {
      r.llamadas.push(`cotizar ${rrpp ? rrpp.tipo : "-"}${reserva ? ` reserva ${reserva}` : ""}`)
      return Promise.resolve({ total: "7000" })
    },
    crearCobro: (_c, id, items, efectivo, rrpp, movil, pagaCon) => {
      r.llamadas.push(
        `crear ${id} ${items.length} ${efectivo}${rrpp ? ` ${rrpp.tipo} ${rrpp.valor} ${rrpp.motivo}` : ""}${
          movil ? ` movil ${JSON.stringify(movil)}` : ""
        }${pagaCon ? ` paga con ${pagaCon}` : ""}`,
      )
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
    mesas: () => {
      r.llamadas.push("mesas")
      return Promise.resolve([])
    },
    reservar: (_c, id, mesa, cliente, telefono) => {
      r.llamadas.push(`reservar ${id} ${mesa} ${cliente} ${telefono}`)
      return Promise.resolve()
    },
    cancelarReserva: (_c, reserva, motivo) => {
      r.llamadas.push(`cancelar_reserva ${reserva} ${motivo}`)
      return Promise.resolve()
    },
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
    pedido: { accion: "cobrar", id: ID, items: [{ product_id: PROD, quantity: 2 }], efectivo: "2000.50", rrpp: null, movil: null, pagaCon: null },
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

Deno.test("validar: paga con (para el vuelto) mas que el efectivo; igual = sin vuelto", () => {
  const ok = validarPedido({ accion: "cobrar", id: ID, items: ITEMS, efectivo: "60000", pagaCon: "70000" })
  assert(ok.ok && ok.pedido.accion === "cobrar" && ok.pedido.pagaCon === "70000")
  const igual = validarPedido({ accion: "cobrar", id: ID, items: ITEMS, efectivo: "60000", pagaCon: 60000 })
  assert(igual.ok && igual.pedido.accion === "cobrar" && igual.pedido.pagaCon === null)
  assertEquals(validarPedido({ accion: "cobrar", id: ID, items: ITEMS, efectivo: "60000", pagaCon: "50000" }).ok, false)
  assertEquals(validarPedido({ accion: "cobrar", id: ID, items: ITEMS, efectivo: "0", pagaCon: "1000" }).ok, false)
  assertEquals(validarPedido({ accion: "cobrar", id: ID, items: ITEMS, efectivo: "100", pagaCon: "abc" }).ok, false)
})

Deno.test("cobrar: el paga con llega a la base junto con el cobro", async () => {
  const { handler, r } = armar({ cobroCreado: cobro({ estado: "approved", mercadopago: "0.00", efectivo: "60000.00" }) })
  const res = await pedir(handler, { accion: "cobrar", id: ID, items: ITEMS, efectivo: "60000", pagaCon: "70000" })
  assertEquals(res.status, 200)
  assert(r.llamadas.some((l) => l.endsWith("paga con 70000")), r.llamadas.join("|"))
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
    pedido: { accion: "cotizar", items: ITEMS, rrpp: { tipo: "free", valor: null, motivo: "" }, reserva: null },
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
        movil: null,
        pagaCon: null,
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
    mesas: () => Promise.resolve([]),
    reservar: no,
    cancelarReserva: no,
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

// ---- Cajero Movil (archivo 38) --------------------------------------

Deno.test("validar: venta de mesa sin productos y pedido de una mesa con el inicio", () => {
  assertEquals(validarPedido({ accion: "cobrar", id: ID, mesa: { id: MESA, cliente: "  Familia Perez " }, efectivo: "0" }), {
    ok: true,
    pedido: { accion: "cobrar", id: ID, items: [], efectivo: "0", rrpp: null, movil: { mesa: MESA, cliente: "Familia Perez", monto: null }, pagaCon: null },
  })
  assertEquals(
    validarPedido({ accion: "cobrar", id: ID, items: ITEMS, consumo: { reserva: RESERVA, usar: true }, efectivo: "100" }),
    {
      ok: true,
      pedido: { accion: "cobrar", id: ID, items: ITEMS, efectivo: "100", rrpp: null, movil: { reserva: RESERVA, usar: true }, pagaCon: null },
    },
  )
  assertEquals(validarPedido({ accion: "cotizar", items: ITEMS, consumo: { reserva: RESERVA, usar: "si" } }), {
    ok: true,
    pedido: { accion: "cotizar", items: ITEMS, rrpp: null, reserva: RESERVA },
  })
  assertEquals(validarPedido({ accion: "mesas" }), { ok: true, pedido: { accion: "mesas" } })
  for (
    const malo of [
      { accion: "cobrar", id: ID, mesa: { id: MESA }, items: ITEMS },
      { accion: "cobrar", id: ID, mesa: { id: "x" } },
      { accion: "cobrar", id: ID, mesa: { id: MESA, cliente: "x".repeat(81) } },
      { accion: "cobrar", id: ID, mesa: { id: MESA }, consumo: { reserva: RESERVA } },
      { accion: "cobrar", id: ID, items: ITEMS, consumo: { reserva: 5 } },
      { accion: "cobrar", id: ID, items: ITEMS, consumo: { reserva: RESERVA }, rrpp: { tipo: "free", motivo: "x" } },
    ]
  ) {
    assertEquals(validarPedido(malo).ok, false, JSON.stringify(malo))
  }
})

Deno.test("movil: vende la mesa (sin orden si es en efectivo) y le cobra pedidos", async () => {
  const pagada = cobro({ estado: "approved", mercadopago: "0.00", efectivo: "100000.00", tipo: "table", mesa: 5 })
  const { handler, r } = armar({ cajero: MARTA, cobroCreado: pagada })
  const res = await pedir(handler, { accion: "cobrar", id: ID, mesa: { id: MESA, cliente: "Ana" }, efectivo: "100000" })
  assertEquals(res.status, 200)
  assertEquals(r.llamadas, [`crear ${ID} 0 100000 movil {"mesa":"${MESA}","cliente":"Ana","monto":null}`])
  assertEquals(r.ordenesCreadas, [])
  const pedido = await pedir(handler, { accion: "cobrar", id: ID, items: ITEMS, consumo: { reserva: RESERVA, usar: true } })
  assertEquals(pedido.status, 200)
  assertEquals(r.llamadas.at(-1), `crear ${ID} 1 0 movil {"reserva":"${RESERVA}","usar":true}`)
  assertEquals((await pedir(handler, { accion: "mesas" })).status, 200)
  assertEquals((await pedir(handler, { accion: "cotizar", items: ITEMS, consumo: { reserva: RESERVA } })).status, 200)
  assertEquals(r.llamadas.slice(-2), ["mesas", `cotizar - reserva ${RESERVA}`])
})

Deno.test("movil: el QR de una mesa dice el numero de la mesa", async () => {
  const descripciones: string[] = []
  const { handler } = armar({
    cajero: MARTA,
    cobroCreado: cobro({ tipo: "table", mesa: 5, efectivo: "0.00", mercadopago: "100000.00", total: "100000.00" }),
    mp: {
      crearOrdenQR: (p) => {
        descripciones.push(p.descripcion)
        return Promise.resolve(orden({ totalAmount: "100000.00" }))
      },
    },
  })
  assertEquals((await pedir(handler, { accion: "cobrar", id: ID, mesa: { id: MESA }, efectivo: "0" })).status, 200)
  assertEquals(descripciones, ["Club A - Mesa 5"])
})

Deno.test("movil: sin mesa no cobra; una Caja online no vende mesas ni ve el plano", async () => {
  const movil = armar({ cajero: MARTA })
  const sinMesa = await pedir(movil.handler, { accion: "cobrar", id: ID, items: ITEMS, efectivo: "0" })
  assertEquals(sinMesa.status, 422)
  assertEquals((await sinMesa.json()).code, "sin_mesa")
  const caja = armar({ cajero: OLGA })
  for (
    const cuerpo of [
      { accion: "mesas" },
      { accion: "cobrar", id: ID, mesa: { id: MESA }, efectivo: "0" },
      { accion: "cotizar", items: ITEMS, consumo: { reserva: RESERVA } },
      { accion: "reservar", id: ID, mesa: MESA, cliente: "Gomez" },
      { accion: "cancelar_reserva", reserva: RESERVA, motivo: "no vino" },
    ]
  ) {
    const res = await pedir(caja.handler, cuerpo)
    assertEquals(res.status, 403, JSON.stringify(cuerpo))
    assertEquals((await res.json()).code, "no_movil")
  }
  assertEquals(caja.r.llamadas, [])
})

// ---- Reservas (archivo 38, 2026-12-09) ------------------------------

Deno.test("validar: sena con monto, reservar y cancelar una reserva", () => {
  assertEquals(validarPedido({ accion: "cobrar", id: ID, mesa: { id: MESA, monto: "5000.50" }, efectivo: "5000.50" }), {
    ok: true,
    pedido: { accion: "cobrar", id: ID, items: [], efectivo: "5000.50", rrpp: null, movil: { mesa: MESA, cliente: null, monto: "5000.50" }, pagaCon: null },
  })
  assertEquals(
    validarPedido({ accion: "reservar", id: ID, mesa: MESA.toUpperCase(), cliente: "  Gomez ", telefono: " +54 11 5555-0000 " }),
    { ok: true, pedido: { accion: "reservar", id: ID, mesa: MESA, cliente: "Gomez", telefono: "+54 11 5555-0000" } },
  )
  assertEquals(validarPedido({ accion: "reservar", id: ID, mesa: MESA, cliente: "Gomez" }), {
    ok: true,
    pedido: { accion: "reservar", id: ID, mesa: MESA, cliente: "Gomez", telefono: null },
  })
  assertEquals(validarPedido({ accion: "cancelar_reserva", reserva: RESERVA, motivo: " No vino " }), {
    ok: true,
    pedido: { accion: "cancelar_reserva", reserva: RESERVA, motivo: "No vino" },
  })
  for (
    const malo of [
      { accion: "cobrar", id: ID, mesa: { id: MESA, monto: "0" } },
      { accion: "cobrar", id: ID, mesa: { id: MESA, monto: "-5" } },
      { accion: "cobrar", id: ID, mesa: { id: MESA, monto: "1.234" } },
      { accion: "reservar", mesa: MESA, cliente: "Gomez" },
      { accion: "reservar", id: ID, mesa: "x", cliente: "Gomez" },
      { accion: "reservar", id: ID, mesa: MESA, cliente: "  " },
      { accion: "reservar", id: ID, mesa: MESA, cliente: "x".repeat(81) },
      { accion: "reservar", id: ID, mesa: MESA, cliente: "Gomez", telefono: "llamame" },
      { accion: "cancelar_reserva", reserva: RESERVA, motivo: " " },
      { accion: "cancelar_reserva", reserva: "x", motivo: "no vino" },
      { accion: "cancelar_reserva", reserva: RESERVA, motivo: "x".repeat(201) },
    ]
  ) {
    assertEquals(validarPedido(malo).ok, false, JSON.stringify(malo))
  }
})

Deno.test("movil: sena, reservar y cancelar devuelven las mesas", async () => {
  const pagada = cobro({ estado: "approved", mercadopago: "0.00", efectivo: "5000.00", tipo: "table", mesa: 5 })
  const { handler, r } = armar({ cajero: MARTA, cobroCreado: pagada })
  assertEquals((await pedir(handler, { accion: "cobrar", id: ID, mesa: { id: MESA, monto: "5000" }, efectivo: "5000" })).status, 200)
  assertEquals(r.llamadas.at(-1), `crear ${ID} 0 5000 movil {"mesa":"${MESA}","cliente":null,"monto":"5000"}`)
  const res = await pedir(handler, { accion: "reservar", id: ID, mesa: MESA, cliente: "Gomez", telefono: "1155550000" })
  assertEquals(res.status, 200)
  assertEquals((await res.json()).mesas, [])
  const can = await pedir(handler, { accion: "cancelar_reserva", reserva: RESERVA, motivo: "No vino" })
  assertEquals(can.status, 200)
  assertEquals(r.llamadas.slice(-4), [
    `reservar ${ID} ${MESA} Gomez 1155550000`,
    "mesas",
    `cancelar_reserva ${RESERVA} No vino`,
    "mesas",
  ])
})

Deno.test("movil: una reserva rechazada por la base es un 422 con su mensaje", async () => {
  const error = Object.assign(new Error("La mesa 5 ya esta reservada o vendida"), { code: "23514" })
  const h = crearHandler({
    ...dependenciasMinimas([]),
    usuarioDelToken: () => Promise.resolve(MARTA.authUserId),
    cajero: () => Promise.resolve(MARTA),
    reservar: () => Promise.reject(error),
  })
  const res = await pedir(h, { accion: "reservar", id: ID, mesa: MESA, cliente: "Gomez" })
  assertEquals(res.status, 422)
  assertEquals((await res.json()).error, "La mesa 5 ya esta reservada o vendida")
})
