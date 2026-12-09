// Prueba de integracion de pos-login, qr-keys y pos-upload contra un
// Postgres real con todo el esquema (no simula nada de la base).
// Preparar con supabase/tests/base_funciones.sh y correr con
// ONTICKET_TEST_DB_URL=... deno test --allow-env --allow-net supabase/functions
// Sin la variable se saltea. Escribe datos: la base se recrea cada vez.
import { assert, assertEquals } from "jsr:@std/assert@1.0.13"
import { conectar } from "./_shared/db.ts"
import { generarParDeLlaves } from "./_shared/llaves_qr.ts"
import { asegurarLlave, buscarPersona, llavesPrivadas, registrarIntento, reservarIntento } from "./pos-login/consultas.ts"
import { procesarLote } from "./pos-upload/aplicar.ts"
import { rolActual } from "./pos-upload/consultas.ts"
import type { Contexto, Operacion } from "./pos-upload/validar.ts"
import { cajasActivas, instalar } from "./qr-keys/consultas.ts"
import * as barraSql from "./barra/consultas.ts"
import { codigoError } from "./_shared/db.ts"
import * as cajaOnline from "./caja-online/consultas.ts"
import * as pedidosSql from "./pedidos/consultas.ts"
import * as mpCuenta from "./mp-cuenta/consultas.ts"
import type { OrdenMP } from "./_shared/mercadopago.ts"
import { ed25519 } from "npm:@noble/curves@1.8.1/ed25519"
import { base64urlABytes } from "./_shared/ticket_qr.ts"

const URL = Deno.env.get("ONTICKET_TEST_DB_URL")

const CLUB = "c0000000-0000-0000-0000-00000000000a"
const CAJA1 = "20000000-0000-0000-0000-000000000001"
const TURNO1 = "50000000-0000-0000-0000-000000000001"
const BARRA = "10000000-0000-0000-0000-00000000000a"
const JUAN = "30000000-0000-0000-0000-000000000001"
const MARIA = "30000000-0000-0000-0000-000000000002"
const PEDRO = "30000000-0000-0000-0000-000000000003"
const CORONA = "40000000-0000-0000-0000-000000000001"
const ANA = "a0000000-0000-0000-0000-000000000001"

Deno.test({
  name: "integracion: login, llaves y subida de la caja y la barra contra Postgres",
  ignore: !URL,
  sanitizeOps: false,
  sanitizeResources: false,
  fn: async (t) => {
    const base = conectar(URL as string)
    const sql = (texto: string, p: unknown[] = []) => base.transaccion((tx) => tx.consulta(texto, p))
    try {
      // Asignaciones: Juan a la Caja 1, Pedro a la Barra A (Maria sin caja)
      await sql(`INSERT INTO public.staff_assignments (club_id, user_id, cash_register_id) VALUES ($1, $2, $3)`, [CLUB, JUAN, CAJA1])
      await sql(`INSERT INTO public.staff_assignments (club_id, user_id, location_id) VALUES ($1, $2, $3)`, [CLUB, PEDRO, BARRA])

      await t.step("pos-login: busca por club y usuario, con su asignacion", async () => {
        const juan = await buscarPersona(base, "club-a", "juan")
        assertEquals([juan?.id, juan?.role, juan?.cash_register_id, juan?.location_id], [JUAN, "cashier", CAJA1, null])
        assertEquals(juan?.club_name, "Club A")
        const pedro = await buscarPersona(base, "club-a", "pedro")
        assertEquals([pedro?.role, pedro?.location_id, pedro?.cash_register_id], ["bartender", BARRA, null])
        assertEquals((await buscarPersona(base, "club-a", "maria"))?.cash_register_id, null)
        assertEquals(await buscarPersona(base, "club-b", "juan"), null, "el usuario es del club A")
        assertEquals(await buscarPersona(base, "club-a", "nadie"), null)
      })

      await t.step("pos-login: 5 fallos bloquean; un acierto limpia la cuenta", async () => {
        for (let i = 0; i < 4; i++) {
          assertEquals(await reservarIntento(base, MARIA), null)
          assertEquals(await registrarIntento(base, MARIA, false), null)
        }
        assertEquals(await reservarIntento(base, MARIA), null)
        await registrarIntento(base, MARIA, true)
        const [{ n }] = await sql("SELECT failed_attempts AS n FROM public.users WHERE id = $1", [MARIA])
        assertEquals(n, 0)
        for (let i = 0; i < 5; i++) {
          await reservarIntento(base, MARIA)
          await registrarIntento(base, MARIA, false)
        }
        const hasta = (await buscarPersona(base, "club-a", "maria"))?.locked_until
        assert(hasta && hasta.getTime() > Date.now() + 14 * 60 * 1000)
        await sql("UPDATE public.users SET failed_attempts = 0, locked_until = NULL WHERE id = $1", [MARIA])
      })

      await t.step("pos-login: 40 pedidos a la vez por varias conexiones: solo 5 comparan el PIN", async () => {
        const otra = conectar(URL as string)
        try {
          const pedidos = Array.from({ length: 40 }, (_, i) => reservarIntento(i % 2 ? base : otra, MARIA))
          const concedidos = (await Promise.all(pedidos)).filter((r) => r === null).length
          assertEquals(concedidos, 5)
          assert((await buscarPersona(base, "club-a", "maria"))?.locked_until)
        } finally {
          await otra.cerrar()
        }
        await sql("UPDATE public.users SET failed_attempts = 0, locked_until = NULL WHERE id = $1", [MARIA])
      })

      await t.step("pos-login: crea la llave que falta una sola vez y entrega la privada que corresponde", async () => {
        await asegurarLlave(base, generarParDeLlaves, CLUB, "register_signing", CAJA1, JUAN)
        await asegurarLlave(base, generarParDeLlaves, CLUB, "register_signing", CAJA1, JUAN)
        await asegurarLlave(base, generarParDeLlaves, CLUB, "bar_encryption", null, PEDRO)
        const [{ n }] = await sql("SELECT count(*)::int AS n FROM public.qr_keys WHERE club_id = $1", [CLUB])
        assertEquals(n, 2)
        const deJuan = await llavesPrivadas(base, CLUB, JUAN)
        assertEquals(deJuan.map((l) => [l.purpose, l.algorithm, l.cash_register_id]), [["register_signing", "Ed25519", CAJA1]])
        assert(/^[A-Za-z0-9_-]{43}$/.test(deJuan[0].private_key))
        const dePedro = await llavesPrivadas(base, CLUB, PEDRO)
        assertEquals(dePedro.map((l) => l.purpose), ["bar_encryption"])
        // La privada y la publica son un par: firmar con una, verificar con la otra
        const [{ public_key }] = await sql("SELECT public_key FROM public.qr_keys WHERE id = $1", [deJuan[0].key_id])
        const privada = await crypto.subtle.importKey("jwk",
          { kty: "OKP", crv: "Ed25519", d: deJuan[0].private_key, x: String(public_key) }, { name: "Ed25519" }, false, ["sign"])
        const publica = await crypto.subtle.importKey("jwk", { kty: "OKP", crv: "Ed25519", x: String(public_key) },
          { name: "Ed25519" }, false, ["verify"])
        const datos = new TextEncoder().encode("C1-000001")
        assert(await crypto.subtle.verify({ name: "Ed25519" }, publica, await crypto.subtle.sign({ name: "Ed25519" }, privada, datos), datos))
      })

      await t.step("qr-keys: cajas activas, asegurar no duplica y rotar retira", async () => {
        assertEquals((await cajasActivas(base, CLUB)).length, 2)
        const actor = { actor_type: "platform_admin" as const, actor_id: ANA }
        const igual = await instalar(base, CLUB, "bar_encryption", null, await generarParDeLlaves("bar_encryption"), false, actor)
        assertEquals(igual.created, false)
        const nueva = await instalar(base, CLUB, "bar_encryption", null, await generarParDeLlaves("bar_encryption"), true, actor)
        assertEquals(nueva.created, true)
        const filas = await sql(
          "SELECT active FROM public.qr_keys WHERE club_id = $1 AND purpose = 'bar_encryption' ORDER BY created_at, active",
          [CLUB],
        )
        assertEquals(filas.map((f) => f.active), [false, true])
        assertEquals((await llavesPrivadas(base, CLUB, PEDRO)).length, 2, "la barra recibe tambien la recien retirada")
      })

      const caja: Contexto = { clubId: CLUB, userId: JUAN, rol: "cashier", locationId: null, cashRegisterId: CAJA1 }
      const barra: Contexto = { clubId: CLUB, userId: PEDRO, rol: "bartender", locationId: BARRA, cashRegisterId: null }
      const VENTA = "61000000-0000-0000-0000-000000000001"
      const venta: Operacion = {
        op: "PUT", tabla: "sales", id: VENTA,
        datos: {
          cash_register_id: CAJA1, cash_shift_id: TURNO1, ticket_number: "C1-000001", total: "5000.00",
          created_at_device: "2026-11-16T23:30:00-03:00", cashier_user_id: MARIA, club_id: "c0000000-0000-0000-0000-00000000000b",
          status: "delivered", is_rrpp: 1,
        },
      }
      const item: Operacion = {
        op: "PUT", tabla: "sale_items", id: "61000000-0000-0000-0000-000000000002",
        datos: { sale_id: VENTA, product_id: CORONA, product_name: "Corona", quantity: 1, unit_price: "5000.00",
          unit_cost: "1000.00", line_total: "5000.00", discount_amount: "0" },
      }
      const pago: Operacion = {
        op: "PUT", tabla: "sale_payments", id: "61000000-0000-0000-0000-000000000003",
        datos: { sale_id: VENTA, method: "cash", amount: "5000.00" },
      }

      await t.step("barra: escanea una venta que la caja todavia no subio (Sin Internet)", async () => {
        const r = await procesarLote(base, barra, [{
          op: "PUT", tabla: "bar_redemptions", id: "62000000-0000-0000-0000-000000000001",
          datos: {
            sale_id: VENTA, qr_cash_register_id: CAJA1, qr_ticket_number: "C1-000001", qr_total: "5000.00",
            qr_created_at: "2026-11-16T23:30:00-03:00", qr_items: `[{"product_id":"${CORONA}","quantity":1}]`,
            qr_key_id: "e0000000-0000-0000-0000-0000000000ff", sale_known_at_scan: 0,
            occurred_at: "2026-11-16T23:40:00-03:00", scanned_by_user_id: JUAN, location_id: "otra",
          },
        }], new Date())
        assertEquals(r, { estado: "ok", aplicadas: 1, repetidas: 0, con_error: 0 })
        const [b] = await sql("SELECT scanned_by_user_id, location_id, sale_known_at_scan, jsonb_typeof(qr_items) AS t FROM public.bar_redemptions")
        assertEquals([b.scanned_by_user_id, b.location_id, b.sale_known_at_scan, b.t], [PEDRO, BARRA, false, "array"])
        const [v] = await sql("SELECT status FROM public.v_bar_redemptions")
        assertEquals(v.status, "waiting_sale")
      })

      await t.step("barra: recarga sin internet y la sube; firmada por el bartender del token; reintento sin duplicar", async () => {
        const DEPOSITO = "10000000-0000-0000-0000-0000000000ad"
        const recarga: Operacion = {
          op: "PUT", tabla: "bar_stock_transfers", id: "63000000-0000-0000-0000-000000000001",
          datos: {
            storage_location_id: DEPOSITO, product_id: CORONA, direction: "to_bar", quantity: 2,
            occurred_at: "2026-11-16T23:35:00-03:00", user_id: JUAN, location_id: "otra", source_balance: 999,
          },
        }
        const r = await procesarLote(base, barra, [recarga], new Date())
        assertEquals(r, { estado: "ok", aplicadas: 1, repetidas: 0, con_error: 0 })
        const otra = await procesarLote(base, barra, [recarga], new Date())
        assertEquals(otra, { estado: "ok", aplicadas: 0, repetidas: 1, con_error: 0 })
        const [tr] = await sql("SELECT user_id, location_id, source_balance FROM public.bar_stock_transfers")
        assertEquals([tr.user_id, tr.location_id, tr.source_balance], [PEDRO, BARRA, 0])
        const movs = await sql(
          "SELECT location_id, quantity, actor_id FROM public.inventory_movements WHERE bar_stock_transfer_id IS NOT NULL ORDER BY quantity",
        )
        assertEquals(movs.map((m) => [m.location_id, m.quantity, m.actor_id]), [[DEPOSITO, -2, PEDRO], [BARRA, 2, PEDRO]])
        // Deposito vacio: se acepta igual y queda marcada (regla 15)
        const [{ n }] = await sql("SELECT count(*)::int AS n FROM public.v_bar_stock_transfer_issues WHERE issue = 'insufficient_source'")
        assertEquals(n, 1)
        // Origen que no es un deposito: error de negocio, a sync_errors, y el lote sigue (2xx)
        const mala = await procesarLote(base, barra, [{
          ...recarga, id: "63000000-0000-0000-0000-000000000002", datos: { ...recarga.datos, storage_location_id: BARRA },
        }], new Date())
        assertEquals(mala, { estado: "ok", aplicadas: 0, repetidas: 0, con_error: 1 })
      })

      await t.step("caja: el item antes que su venta pide reintentar sin dejar nada", async () => {
        const r = await procesarLote(base, caja, [pago, item], new Date())
        assertEquals(r.estado, "reintentar")
        const [{ n }] = await sql("SELECT count(*)::int AS n FROM public.sale_payments")
        assertEquals(n, 0)
        const errores = await sql("SELECT error_code, attempts FROM public.sync_errors WHERE error_code = '23503'")
        assertEquals(errores.map((e) => [e.error_code, e.attempts]), [["23503", 1]])
      })

      await t.step("caja: sube la venta; el servidor manda en club, cajero y estado; la barra ya la retiro", async () => {
        const r = await procesarLote(base, caja, [venta, item, pago], new Date())
        assertEquals(r, { estado: "ok", aplicadas: 3, repetidas: 0, con_error: 0 })
        const [s] = await sql("SELECT club_id, cashier_user_id, status, is_rrpp, delivered_by_user_id FROM public.sales WHERE id = $1", [VENTA])
        assertEquals([s.club_id, s.cashier_user_id, s.is_rrpp], [CLUB, JUAN, false])
        assertEquals([s.status, s.delivered_by_user_id], ["delivered", PEDRO], "Retirado al llegar la venta")
        const [sello] = await sql(
          `SELECT s.token_cash_register_id, i.catalog_unit_cost::text AS costo
             FROM public.sales s JOIN public.sale_items i ON i.sale_id = s.id WHERE s.id = $1`,
          [VENTA],
        )
        assertEquals([sello.token_cash_register_id, sello.costo], [CAJA1, "1000.00"], "caja del token y costo del catalogo")
        const [{ n: avisos }] = await sql("SELECT count(*)::int AS n FROM public.v_pos_upload_issues WHERE sale_id = $1", [VENTA])
        assertEquals(avisos, 0, "una venta correcta no aparece en el control")
        const [{ saldo }] = await sql(
          "SELECT quantity::int AS saldo FROM public.inventory_balances WHERE location_id = $1 AND product_id = $2",
          [BARRA, CORONA],
        )
        assertEquals(saldo, 2, "el item descuenta stock (1 inicial + 2 de la recarga - 1 vendida)")
        // Reintento del mismo lote: nada se duplica
        const otra = await procesarLote(base, caja, [venta, item, pago], new Date())
        assertEquals(otra, { estado: "ok", aplicadas: 0, repetidas: 3, con_error: 0 })
      })

      await t.step("caja: un error de negocio va a sync_errors y el lote sigue", async () => {
        const malo: Operacion = { ...pago, id: "61000000-0000-0000-0000-000000000004", datos: { sale_id: VENTA, method: "cash", amount: "-1" } }
        const bueno: Operacion = { ...pago, id: "61000000-0000-0000-0000-000000000005", datos: { sale_id: VENTA, method: "pix", amount: "1.00" } }
        const r = await procesarLote(base, caja, [malo, bueno], new Date())
        assertEquals(r, { estado: "ok", aplicadas: 1, repetidas: 0, con_error: 1 })
        const [e] = await sql("SELECT error_code, user_id FROM public.sync_errors WHERE row_id = $1", [malo.id])
        assertEquals([String(e.error_code).slice(0, 2), e.user_id], ["23", JUAN])
      })

      await t.step("roles: la barra no vende, la caja no retira; el rol sale de la base", async () => {
        const r = await procesarLote(base, barra, [{ ...venta, id: "61000000-0000-0000-0000-000000000009" }], new Date())
        assertEquals(r, { estado: "ok", aplicadas: 0, repetidas: 0, con_error: 1 })
        assertEquals(await rolActual(base, PEDRO, CLUB), "bartender")
        assertEquals(await rolActual(base, PEDRO, "c0000000-0000-0000-0000-00000000000b"), null)
      })

      await t.step("venta y retiro en transacciones simultaneas: la venta queda Retirado igual", async () => {
        const VENTA2 = "61000000-0000-0000-0000-000000000010"
        const otra = conectar(URL as string)
        let soltar = () => {}
        const espera = new Promise<void>((r) => (soltar = r))
        try {
          // La caja inserta la venta y todavia no confirma...
          let insertada = () => {}
          const lista = new Promise<void>((r) => (insertada = r))
          const caja = base.transaccion(async (tx) => {
            await tx.consulta(
              `INSERT INTO public.sales (id, club_id, cash_register_id, cash_shift_id, cashier_user_id, ticket_number,
                                         total, created_at_device)
               VALUES ($1, $2, $3, $4, $5, 'C1-000010', 5000, now())`,
              [VENTA2, CLUB, CAJA1, TURNO1, JUAN],
            )
            insertada()
            await espera
          })
          await lista
          // ...mientras la barra sube el retiro por otra conexion
          const retiro = procesarLote(otra, barra, [{
            op: "PUT", tabla: "bar_redemptions", id: "62000000-0000-0000-0000-000000000010",
            datos: {
              sale_id: VENTA2, qr_cash_register_id: CAJA1, qr_ticket_number: "C1-000010", qr_total: "5000.00",
              qr_created_at: "2026-11-17T00:10:00-03:00", qr_items: `[{"product_id":"${CORONA}","quantity":1}]`,
              qr_key_id: "e0000000-0000-0000-0000-0000000000ff", sale_known_at_scan: 0,
              occurred_at: "2026-11-17T00:12:00-03:00",
            },
          }], new Date())
          await new Promise((r) => setTimeout(r, 300))
          soltar()
          await caja
          assertEquals((await retiro).estado, "ok")
        } finally {
          soltar()
          await otra.cerrar()
        }
        const [s] = await sql("SELECT status FROM public.sales WHERE id = $1", [VENTA2])
        assertEquals(s.status, "delivered", "ninguna de las dos se queda sin ver a la otra")
      })

      await t.step("barra online: solo un bartender activo con barra asignada", async () => {
        assertEquals(await barraSql.barraDeLaPersona(base, PEDRO, CLUB), BARRA)
        assertEquals(await barraSql.barraDeLaPersona(base, JUAN, CLUB), null, "un cajero no usa la barra")
        assertEquals(await barraSql.barraDeLaPersona(base, PEDRO, "c0000000-0000-0000-0000-00000000000b"), null)
      })

      const enBarra: barraSql.Ctx = { clubId: CLUB, userId: PEDRO, locationId: BARRA }
      const DEPOSITO = "10000000-0000-0000-0000-0000000000ad"
      await sql("INSERT INTO public.club_nights (club_id) VALUES ($1)", [CLUB])

      await t.step("barra online: contexto con llaves publicas, catalogo sin costos y depositos", async () => {
        const c = await barraSql.contexto(base, enBarra)
        assertEquals(c.barra, "Barra A")
        assertEquals(c.noche_abierta, true)
        assert(c.llaves.length > 0 && c.llaves.every((k) => !("private_key" in k)))
        assert(c.productos.some((p) => p.id === CORONA))
        assert(c.productos.every((p) => !("cost" in p)))
        assertEquals(c.depositos.map((d) => d.id), [DEPOSITO])
      })

      const VENTA3 = "61000000-0000-0000-0000-000000000030"
      // Ticket firmado de verdad con la llave de la Caja 1 (la de Juan): cuerpo
      // OT1 (qr/FORMATO.md, 3.3) || firma Ed25519, en base64url.
      const deCaja = (await llavesPrivadas(base, CLUB, JUAN))[0]
      const hexDe = (u: string) => u.replace(/-/g, "")
      const bytesDe = (hex: string) => Uint8Array.from(hex.match(/../g)!.map((h) => parseInt(h, 16)))
      const uint48 = (n: number) => bytesDe(n.toString(16).padStart(12, "0"))
      const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
      const firmar = (venta: string, numero: string, club = CLUB, caja = CAJA1) => {
        const partes = [
          bytesDe(hexDe(deCaja.key_id) + hexDe(club) + hexDe(venta) + hexDe(caja)),
          uint48(Date.parse("2026-11-17T04:00:00Z")),
          uint48(500000),
          Uint8Array.of(numero.length),
          new TextEncoder().encode(numero),
          Uint8Array.of(1),
          bytesDe(hexDe(CORONA)),
          Uint8Array.of(0, 1),
        ]
        const cuerpo = new Uint8Array(partes.reduce((n, x) => n + x.length, 0))
        partes.reduce((o, x) => (cuerpo.set(x, o), o + x.length), 0)
        const etiqueta = new TextEncoder().encode("onticket-qr-v1/firma")
        const mensaje = new Uint8Array([...etiqueta, ...cuerpo])
        const firma = ed25519.sign(mensaje, base64urlABytes(deCaja.private_key)!)
        return b64(new Uint8Array([...cuerpo, ...firma]))
      }
      const retiroDe = (venta: string, numero: string) => ({
        sale_id: venta, qr_firmado: firmar(venta, numero), occurred_at: "2026-11-17T01:05:00-03:00",
        // Lo que manda el aparato y decide el servidor (sale del ticket firmado o de la sesion):
        qr_cash_register_id: "otra", qr_total: "1.00", qr_ticket_number: "X", qr_key_id: "e0000000-0000-0000-0000-0000000000ff",
        sale_known_at_scan: 1, scanned_by_user_id: JUAN, location_id: "otra",
      })

      await t.step("barra online: sin ticket firmado por una caja del club no se registra el retiro", async () => {
        const VENTA9 = "61000000-0000-0000-0000-000000000099"
        const valido = retiroDe(VENTA9, "C1-000099")
        const alterado = valido.qr_firmado.slice(0, 40) + (valido.qr_firmado[40] === "A" ? "B" : "A") + valido.qr_firmado.slice(41)
        const casos: [string, Record<string, unknown>][] = [
          ["sin qr_firmado", { sale_id: VENTA9, occurred_at: valido.occurred_at }],
          ["firma alterada", { ...valido, qr_firmado: alterado }],
          ["otra venta que la del ticket", { ...valido, sale_id: VENTA3 }],
          ["contenido de otro club", { ...valido, qr_firmado: firmar(VENTA9, "C1-000099", "c0000000-0000-0000-0000-0000000000ff") }],
          ["caja distinta de la de la llave", { ...valido, qr_firmado: firmar(VENTA9, "C1-000099", CLUB, VENTA9) }],
        ]
        for (const [nombre, datos] of casos) {
          let codigo = ""
          try {
            await barraSql.retirar(base, enBarra, "64000000-0000-0000-0000-000000000090", datos)
          } catch (e) {
            codigo = (e as { codigo?: string }).codigo ?? String(e)
          }
          assertEquals(codigo, "ticket_invalido", nombre)
        }
        const [{ n }] = await sql("SELECT count(*)::int AS n FROM public.bar_redemptions WHERE sale_id IN ($1, $2)", [VENTA9, VENTA3])
        assertEquals(n, 0)
      })

      await t.step("barra online: la caja vendio sin internet -> Sin conexion, guardado con el UUID de la venta", async () => {
        const id = "64000000-0000-0000-0000-000000000001"
        const r = await barraSql.retirar(base, enBarra, id, retiroDe(VENTA3, "C1-000030"))
        assertEquals(r, { resultado: "sin_conexion", venta_conocida: false })
        // Reintento con el mismo id: mismo resultado, sin duplicar
        assertEquals(await barraSql.retirar(base, enBarra, id, retiroDe(VENTA3, "C1-000030")), r)
        const filas = await sql(
          "SELECT scanned_by_user_id, location_id, sale_known_at_scan, night_id IS NOT NULL AS con_noche FROM public.bar_redemptions WHERE sale_id = $1",
          [VENTA3],
        )
        assertEquals(filas.map((f) => [f.scanned_by_user_id, f.location_id, f.sale_known_at_scan, f.con_noche]), [
          [PEDRO, BARRA, false, true],
        ])
        // Los datos del QR salen del ticket firmado, no de lo que mando el aparato
        const [qr] = await sql(
          `SELECT qr_cash_register_id, qr_total::text AS total, qr_ticket_number, qr_key_id, qr_items
             FROM public.bar_redemptions WHERE sale_id = $1`,
          [VENTA3],
        )
        assertEquals([qr.qr_cash_register_id, qr.total, qr.qr_ticket_number, qr.qr_key_id], [CAJA1, "5000.00", "C1-000030", deCaja.key_id])
        assertEquals(qr.qr_items, [{ product_id: CORONA, quantity: 1 }])
        // Otra barra (u otro escaneo) del mismo ticket: Ya retirado, nada se registra
        const otra = await barraSql.retirar(base, enBarra, "64000000-0000-0000-0000-000000000002", retiroDe(VENTA3, "C1-000030"))
        assertEquals(otra.resultado, "ya_retirado")
        assert(otra.resultado === "ya_retirado" && otra.previo.barra === "Barra A" && otra.previo.persona === "Pedro")
        const [{ n }] = await sql("SELECT count(*)::int AS n FROM public.bar_redemptions WHERE sale_id = $1", [VENTA3])
        assertEquals(n, 1)
        const h = await barraSql.historial(base, enBarra, 50)
        assertEquals(h.find((e) => e.ticket_number === "C1-000030")?.estado, "esperando_venta")
      })

      await t.step("barra online: cuando la caja sincroniza, la venta con ese UUID queda Retirado", async () => {
        const r = await procesarLote(base, caja, [{
          op: "PUT", tabla: "sales", id: VENTA3,
          datos: { cash_register_id: CAJA1, cash_shift_id: TURNO1, ticket_number: "C1-000030", total: "5000.00",
            created_at_device: "2026-11-17T01:00:00-03:00" },
        }], new Date())
        assertEquals(r.estado, "ok")
        const [s] = await sql("SELECT status, delivered_by_user_id FROM public.sales WHERE id = $1", [VENTA3])
        assertEquals([s.status, s.delivered_by_user_id], ["delivered", PEDRO])
        const h = await barraSql.historial(base, enBarra, 50)
        assertEquals(h.find((e) => e.ticket_number === "C1-000030")?.estado, "retirado")
        // Y volver a escanearlo: Ya retirado
        const otra = await barraSql.retirar(base, enBarra, "64000000-0000-0000-0000-000000000003", retiroDe(VENTA3, "C1-000030"))
        assertEquals(otra.resultado, "ya_retirado")
      })

      await t.step("barra online: venta que ya llego -> Retirado; dos barras a la vez, solo una retira", async () => {
        const VENTA4 = "61000000-0000-0000-0000-000000000040"
        await procesarLote(base, caja, [{
          op: "PUT", tabla: "sales", id: VENTA4,
          datos: { cash_register_id: CAJA1, cash_shift_id: TURNO1, ticket_number: "C1-000040", total: "5000.00",
            created_at_device: "2026-11-17T01:10:00-03:00" },
        }], new Date())
        const otraBase = conectar(URL as string)
        try {
          const [a, b] = await Promise.all([
            barraSql.retirar(base, enBarra, "64000000-0000-0000-0000-000000000041", retiroDe(VENTA4, "C1-000040")),
            barraSql.retirar(otraBase, enBarra, "64000000-0000-0000-0000-000000000042", retiroDe(VENTA4, "C1-000040")),
          ])
          assertEquals([a.resultado, b.resultado].sort(), ["retirado", "ya_retirado"])
        } finally {
          await otraBase.cerrar()
        }
        const [{ n }] = await sql("SELECT count(*)::int AS n FROM public.bar_redemptions WHERE sale_id = $1", [VENTA4])
        assertEquals(n, 1)
      })

      await t.step("barra online: items para sustituir y venta que no llego", async () => {
        const items = await barraSql.itemsDeVenta(base, enBarra, VENTA)
        assert(items !== null && items.some((i) => i.product_id === CORONA))
        assertEquals(await barraSql.itemsDeVenta(base, enBarra, "61000000-0000-0000-0000-0000000000ff"), null)
      })

      await t.step("barra online: stock, recarga firmada por el bartender y regla de negocio", async () => {
        const antes = await barraSql.stock(base, enBarra, DEPOSITO)
        const corona = antes.find((p) => p.product_id === CORONA)!
        await barraSql.recargar(base, enBarra, "65000000-0000-0000-0000-000000000001", {
          storage_location_id: DEPOSITO, product_id: CORONA, direction: "to_storage", quantity: 1,
          occurred_at: "2026-11-17T01:20:00-03:00", user_id: JUAN,
        })
        const despues = (await barraSql.stock(base, enBarra, DEPOSITO)).find((p) => p.product_id === CORONA)!
        assertEquals([despues.en_barra, despues.en_deposito], [corona.en_barra - 1, (corona.en_deposito ?? 0) + 1])
        const r = await barraSql.recargas(base, enBarra, 10)
        assertEquals(r[0].persona, "Pedro")
        assertEquals(r[0].direction, "to_storage")
        // El "deposito" es una barra: lo rechaza la base y no queda nada
        let codigo: string | null = null
        try {
          await barraSql.recargar(base, enBarra, "65000000-0000-0000-0000-000000000002", {
            storage_location_id: BARRA, product_id: CORONA, direction: "to_bar", quantity: 1,
            occurred_at: "2026-11-17T01:21:00-03:00",
          })
        } catch (e) {
          codigo = codigoError(e)
        }
        assertEquals(codigo, "23514")
        // Un deposito de otro club no cuenta como deposito
        const sinDep = await barraSql.stock(base, enBarra, "10000000-0000-0000-0000-00000000000b")
        assert(sinDep.every((p) => p.en_deposito === null))
      })

      await t.step("caja online: cuenta en Vault, cobro mixto, Mercado Pago confirma dos veces a la vez -> una sola venta", async () => {
        const OLGA_AUTH = "dddddddd-0000-0000-0000-0000000000d1"
        const CAJA2 = "20000000-0000-0000-0000-000000000002"
        const HEINEKEN = "40000000-0000-0000-0000-000000000002"
        // auth.users la escribe Supabase Auth (no service_role): se crea como duenio de la base.
        await base.transaccion(async (tx) => {
          await tx.consulta("RESET ROLE")
          await tx.consulta("INSERT INTO auth.users (id, email) VALUES ($1, 'olga@test.com')", [OLGA_AUTH])
        })
        await sql(
          `INSERT INTO public.users (id, club_id, full_name, role, email, auth_user_id)
           VALUES ('30000000-0000-0000-0000-0000000000d1', $1, 'Olga', 'cashier_online', 'olga@test.com', $2)`,
          [CLUB, OLGA_AUTH],
        )
        await sql("INSERT INTO public.staff_assignments (club_id, user_id, cash_register_id) VALUES ($1, '30000000-0000-0000-0000-0000000000d1', $2)", [CLUB, CAJA2])
        await sql("UPDATE public.cash_registers SET mp_external_pos_id = 'CAJA2' WHERE id = $1", [CAJA2])

        // mp-cuenta: la administradora del club conecta la cuenta (secretos a Vault)
        assertEquals(await mpCuenta.actorDe(base, "cccccccc-0000-0000-0000-000000000099", CLUB), null)
        const actor = await mpCuenta.actorDe(base, "aaaaaaaa-0000-0000-0000-0000000000a1", CLUB)
        assertEquals(actor, { tipo: "platform_admin", id: ANA })
        const token = "APP_USR-1111111111111111-111111-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-123"
        await mpCuenta.instalar(base, CLUB, { collectorId: "123456", nickname: "CLUBA", liveMode: true }, token, "secretowebhook1234567890", actor!)
        const cred = await cajaOnline.credenciales(base, CLUB)
        assertEquals([cred?.token, cred?.secreto], [token, "secretowebhook1234567890"])
        const [{ n: enTablas }] = await sql(
          "SELECT count(*)::int AS n FROM public.audit_log WHERE details::text LIKE '%' || $1 || '%'",
          [token],
        )
        assertEquals(enTablas, 0)

        // mp-cuenta crear_caja: la caja trae el nombre del club (para el codigo
        // de Mercado Pago) y se sabe si otra caja ya guardo un codigo.
        const [{ name: nombreClub }] = await sql("SELECT name FROM public.clubs WHERE id = $1", [CLUB])
        assertEquals(await mpCuenta.cajaDelClub(base, CLUB, CAJA2), { id: CAJA2, nombre: "Caja 2", club: nombreClub })
        assertEquals(await mpCuenta.cajaDelClub(base, "c0000000-0000-0000-0000-00000000000b", CAJA2), null)
        assertEquals(await mpCuenta.codigoDeOtraCaja(base, "CAJA2", CAJA1), true)
        assertEquals(await mpCuenta.codigoDeOtraCaja(base, "CAJA2", CAJA2), false)
        assertEquals(await mpCuenta.codigoDeOtraCaja(base, "NADIE", CAJA1), false)

        const olga =await cajaOnline.cajeroDe(base, OLGA_AUTH)
        assertEquals([olga?.caja, olga?.posMp], ["Caja 2", "CAJA2"])
        assertEquals(await cajaOnline.cajeroDe(base, "aaaaaaaa-0000-0000-0000-0000000000a1"), null)
        // Promociones: una en todas las barras (vale) y una solo en otra barra (no vale)
        await sql(
          `INSERT INTO public.promotions (id, club_id, product_id, name, kind, buy_quantity, pay_quantity)
           VALUES ('70000000-0000-0000-0000-0000000000f1', $1, $2, '2x1 Corona online', 'nxm', 2, 1)`,
          [CLUB, CORONA],
        )
        const [otraBarra] = await sql(
          `INSERT INTO public.inventory_locations (club_id, name, kind) VALUES ($1, 'Barra sin promo online', 'bar') RETURNING id`,
          [CLUB],
        )
        await sql(
          `INSERT INTO public.promotions (id, club_id, product_id, name, kind, percentage)
           VALUES ('70000000-0000-0000-0000-0000000000f2', $1, $2, '50 en otra barra', 'percentage', 50)`,
          [CLUB, CORONA],
        )
        await sql(
          `INSERT INTO public.promotion_locations (club_id, promotion_id, location_id)
           VALUES ($1, '70000000-0000-0000-0000-0000000000f2', $2)`,
          [CLUB, otraBarra.id],
        )
        const ctx = await cajaOnline.contexto(base, olga!)
        assertEquals([ctx.noche_abierta, ctx.mercadopago.conectado, ctx.mercadopago.caja_configurada], [true, true, true])
        assert(ctx.productos.every((p) => !("cost" in p) && !("costo" in p)), "sin costos")
        // Stock disponible en la barra de su caja (archivo 30)
        const [{ n: enBarra }] = await sql(
          `SELECT COALESCE((SELECT quantity FROM public.inventory_balances WHERE product_id = $1
              AND location_id = (SELECT inventory_location_id FROM public.cash_registers WHERE name = 'Caja 2' AND club_id = $2)), 0)::int AS n`,
          [HEINEKEN, CLUB],
        )
        assertEquals(ctx.productos.find((p) => p.id === HEINEKEN)?.stock, enBarra)
        assertEquals(
          ctx.promociones.map((p) => [p.nombre, p.producto, p.tipo, p.lleva, p.paga]),
          [["2x1 Corona online", CORONA, "nxm", 2, 1]],
        )

        const q = await cajaOnline.cotizar(base, olga!, [{ product_id: HEINEKEN, quantity: 2 }])
        assertEquals(Number(q.total), 12000)

        const ID = "e0000000-0000-0000-0000-0000000000a1"
        // Mixto: $2.000 en efectivo, el cliente paga con $5.000 (vuelto $3.000)
        const c = await cajaOnline.crearCobro(base, olga!, ID, [{ product_id: HEINEKEN, quantity: 2 }], "2000", null, null, "5000")
        assertEquals([c.estado, Number(c.efectivo), Number(c.mercadopago), Number(c.pagaCon)], ["pending", 2000, 10000, 5000])
        // Crear y leer van juntos en una transaccion: si la base rechaza el
        // cobro (ya hay uno pendiente), sale SU error (23514 con el mensaje),
        // no el de la lectura que venia atras en la transaccion abortada.
        const otro = await cajaOnline
          .crearCobro(base, olga!, "e0000000-0000-0000-0000-0000000000a9", [{ product_id: HEINEKEN, quantity: 1 }], "6000")
          .then(() => null, (e) => e as { code?: string; message?: string })
        assertEquals(otro?.code, "23514")
        assertEquals(/cobro pendiente/.test(otro?.message ?? ""), true, otro?.message)
        const conOrden = await cajaOnline.adjuntarOrden(base, olga!, ID, "ORDINT1", "000201QR")
        assertEquals([conOrden.orden, conOrden.qr], ["ORDINT1", "000201QR"], "devuelve el cobro ya con la orden")

        const orden: OrdenMP = {
          id: "ORDINT1", status: "processed", statusDetail: "accredited", externalReference: ID, totalAmount: "10000.00",
          userId: "123456", externalPosId: "CAJA2", qrData: null, paymentId: "PAYINT1", paidAmount: "10000.00",
        }
        // Una orden de otra caja de Mercado Pago no se aplica
        assertEquals(await cajaOnline.aplicarOrden(base, CLUB, { ...orden, externalPosId: "OTRA" }), null)
        // Ni sin caja, ni de otra cuenta, ni por otro monto (revision de seguridad B1)
        assertEquals(await cajaOnline.aplicarOrden(base, CLUB, { ...orden, externalPosId: null }), null)
        assertEquals(await cajaOnline.aplicarOrden(base, CLUB, { ...orden, userId: "999999" }), null)
        assertEquals(await cajaOnline.aplicarOrden(base, CLUB, { ...orden, totalAmount: "100.00" }), null)
        const [{ estado: sigue }] = await sql("SELECT status AS estado FROM public.online_charges WHERE id = $1", [ID])
        assertEquals(sigue, "pending")
        // Webhook y consulta de la caja al mismo tiempo, por conexiones distintas
        const otra = conectar(URL as string)
        try {
          const [a, b] = await Promise.all([
            cajaOnline.aplicarOrden(base, CLUB, orden),
            cajaOnline.aplicarOrden(otra, CLUB, orden),
          ])
          assertEquals([a?.estado, b?.estado], ["approved", "approved"])
        } finally {
          await otra.cerrar()
        }
        const [venta] = await sql(
          "SELECT status, total::text AS total, ticket_number FROM public.sales WHERE id = $1",
          [ID],
        )
        assertEquals([venta.status, Number(venta.total), venta.ticket_number], ["delivered", 12000, "OL-000001"])
        const [vuelto] = await sql("SELECT cash_tendered::text AS pc, cash_change::text AS v FROM public.v_sales_list WHERE id = $1", [ID])
        assertEquals([Number(vuelto.pc), Number(vuelto.v)], [5000, 3000], "Ventas ve el vuelto que salio de la caja")
        const [{ n: ventas }] = await sql("SELECT count(*)::int AS n FROM public.sales WHERE id = $1", [ID])
        assertEquals(ventas, 1)
        const [{ n: pagos }] = await sql("SELECT count(*)::int AS n FROM public.sale_payments WHERE sale_id = $1", [ID])
        assertEquals(pagos, 2)
        const cobros = await cajaOnline.cobrosDeLaNoche(base, olga!)
        assertEquals([cobros.length, cobros[0].ticket], [1, "OL-000001"])
        assertEquals(olga!.esRrpp, false)

        // Caja online RRPP (archivo 33) en la misma caja: free sin pago ni orden de Mercado Pago
        const RITA_AUTH = "dddddddd-0000-0000-0000-0000000000e1"
        await base.transaccion(async (tx) => {
          await tx.consulta("RESET ROLE")
          await tx.consulta("INSERT INTO auth.users (id, email) VALUES ($1, 'rita@test.com')", [RITA_AUTH])
        })
        await sql(
          `INSERT INTO public.users (id, club_id, full_name, role, email, auth_user_id)
           VALUES ('30000000-0000-0000-0000-0000000000e1', $1, 'Rita', 'cashier_online_rrpp', 'rita@test.com', $2)`,
          [CLUB, RITA_AUTH],
        )
        await sql("INSERT INTO public.staff_assignments (club_id, user_id, cash_register_id) VALUES ($1, '30000000-0000-0000-0000-0000000000e1', $2)", [CLUB, CAJA2])
        const rita = await cajaOnline.cajeroDe(base, RITA_AUTH)
        assertEquals(rita?.esRrpp, true)
        assertEquals((await cajaOnline.contexto(base, rita!)).rrpp, true)
        const free = { tipo: "free" as const, valor: null, motivo: "Cumple" }
        const qf = await cajaOnline.cotizar(base, rita!, [{ product_id: HEINEKEN, quantity: 1 }], free)
        assertEquals([Number(qf.total), qf.lineas[0].rrpp], [0, "free"])
        const IDF = "e0000000-0000-0000-0000-0000000000a2"
        const cf = await cajaOnline.crearCobro(base, rita!, IDF, [{ product_id: HEINEKEN, quantity: 1 }], "0", free)
        assertEquals([cf.estado, Number(cf.total), cf.rrpp, cf.orden], ["approved", 0, "free", null])
        assertEquals(/^OL-\d{6}$/.test(cf.ticket ?? ""), true, `numero de la venta en la misma respuesta: ${cf.ticket}`)
        const [vf] = await sql("SELECT is_rrpp, rrpp_free_cost::text AS costo FROM public.v_sales_list WHERE id = $1", [IDF])
        assertEquals([vf.is_rrpp, Number(vf.costo) > 0], [true, true])
      })

      await t.step("cajero movil y pedidos: vende la mesa, cobra un pedido con el inicio y Pedidos lo entrega", async () => {
        const MARTA_AUTH = "dddddddd-0000-0000-0000-0000000000f1"
        const PAULA_AUTH = "dddddddd-0000-0000-0000-0000000000f2"
        const CAJA2 = "20000000-0000-0000-0000-000000000002"
        const HEINEKEN = "40000000-0000-0000-0000-000000000002"
        const MESA = "1e000000-0000-0000-0000-000000000009"
        await base.transaccion(async (tx) => {
          await tx.consulta("RESET ROLE")
          await tx.consulta("INSERT INTO auth.users (id, email) VALUES ($1, 'marta@test.com'), ($2, 'paula@test.com')", [
            MARTA_AUTH,
            PAULA_AUTH,
          ])
        })
        await sql(
          `INSERT INTO public.users (id, club_id, full_name, role, email, auth_user_id) VALUES
             ('30000000-0000-0000-0000-0000000000f1', $1, 'Marta', 'cashier_mobile', 'marta@test.com', $2),
             ('30000000-0000-0000-0000-0000000000f2', $1, 'Paula', 'orders', 'paula@test.com', $3)`,
          [CLUB, MARTA_AUTH, PAULA_AUTH],
        )
        const [{ barra }] = await sql("SELECT inventory_location_id AS barra FROM public.cash_registers WHERE id = $1", [CAJA2])
        await sql(
          `INSERT INTO public.staff_assignments (club_id, user_id, cash_register_id, location_id) VALUES
             ($1, '30000000-0000-0000-0000-0000000000f1', $2, NULL),
             ($1, '30000000-0000-0000-0000-0000000000f2', NULL, $3)`,
          [CLUB, CAJA2, barra],
        )
        // Stock para el pedido en la barra de la caja
        await sql(
          `INSERT INTO public.inventory_movements (club_id, location_id, product_id, movement_type, quantity, note)
           VALUES ($1, $2, $3, 'adjustment', 5, 'prueba'), ($1, $2, $4, 'adjustment', 5, 'prueba')`,
          [CLUB, barra, HEINEKEN, CORONA],
        )
        // Un combo (2 Heineken) para ver su detalle en Pedidos
        const COMBO = "40000000-0000-0000-0000-0000000000c1"
        await sql(`INSERT INTO public.products (id, club_id, name, kind, price, cost) VALUES ($1, $2, 'Combo Heineken', 'combo', 0, 0)`, [
          COMBO,
          CLUB,
        ])
        await sql(
          `INSERT INTO public.combo_items (club_id, combo_id, product_id, quantity, unit_price) VALUES ($1, $2, $3, 2, 1000)`,
          [CLUB, COMBO, HEINEKEN],
        )
        await sql(`INSERT INTO public.venue_floors (id, club_id, name) VALUES ('f1000000-0000-0000-0000-0000000000f9', $1, 'PB')`, [CLUB])
        await sql(
          `INSERT INTO public.venue_items (id, club_id, floor_id, kind, x, y, width, height, table_number, price, consumption_amount)
           VALUES ($1, $2, 'f1000000-0000-0000-0000-0000000000f9', 'table', 2, 2, 1, 1, 9, 100000, 50000)`,
          [MESA, CLUB],
        )

        const marta = await cajaOnline.cajeroDe(base, MARTA_AUTH)
        assertEquals([marta?.esMovil, marta?.caja, marta?.esRrpp], [true, "Caja 2", false])
        const mesas = await cajaOnline.mesas(base, marta!)
        const m9 = mesas.find((m) => m.numero === 9)
        assertEquals([Number(m9?.precio), Number(m9?.inicio), m9?.reserva], [100000, 50000, null])

        const VENTA_MESA = "e0000000-0000-0000-0000-0000000000f1"
        const vm = await cajaOnline.crearCobro(base, marta!, VENTA_MESA, [], "100000", null, { mesa: MESA, cliente: "Perez", monto: null })
        assertEquals([vm.estado, vm.tipo, vm.mesa, Number(vm.total)], ["approved", "table", 9, 100000])
        const reserva = (await cajaOnline.mesas(base, marta!)).find((m) => m.numero === 9)
        assertEquals([reserva?.reserva, Number(reserva?.saldo), reserva?.vendidaPor], [VENTA_MESA, 50000, "Marta"])

        const q = await cajaOnline.cotizar(base, marta!, [{ product_id: HEINEKEN, quantity: 1 }], null, VENTA_MESA)
        assertEquals(Number(q.saldoInicio), 50000)
        const PEDIDO = "e0000000-0000-0000-0000-0000000000f2"
        const ITEMS_PEDIDO = [
          { product_id: HEINEKEN, quantity: 1 },
          { product_id: COMBO, quantity: 1 },
          { product_id: CORONA, quantity: 2 },
        ]
        const pd = await cajaOnline.crearCobro(base, marta!, PEDIDO, ITEMS_PEDIDO, "0", null, {
          reserva: VENTA_MESA,
          usar: true,
        })
        assertEquals([pd.estado, pd.mesa, Number(pd.inicio), Number(pd.efectivo)], ["approved", 9, Number(pd.total), 0])
        const cobros = await cajaOnline.cobrosDeLaNoche(base, marta!)
        assertEquals(cobros.map((c) => c.id).sort(), [VENTA_MESA, PEDIDO], "el Cajero Movil ve solo los suyos")

        const paula = await pedidosSql.atiendeDe(base, PAULA_AUTH)
        assertEquals(paula?.nombre, "Paula")
        assertEquals(await pedidosSql.atiendeDe(base, MARTA_AUTH), null)
        assert(await pedidosSql.noche(base, paula!))
        const lista = await pedidosSql.pedidos(base, paula!)
        assertEquals(
          lista.map((p) => [p.venta, p.mesa, p.estado, Number(p.inicio), p.cajero]),
          [[PEDIDO, 9, "pending", Number(pd.total), "Marta"]],
        )
        // Cada linea con su cantidad y si es normal, combo (con lo que lleva) o promocion
        const porNombre = Object.fromEntries(lista[0].lineas.map((l) => [l.nombre, l]))
        assertEquals(Object.keys(porNombre).sort(), ["Combo Heineken", "Corona", "Heineken"])
        assertEquals([porNombre["Heineken"].tipo, porNombre["Heineken"].cantidad, porNombre["Heineken"].componentes], ["normal", 1, []])
        assertEquals([porNombre["Combo Heineken"].tipo, porNombre["Combo Heineken"].componentes], ["combo", [{ nombre: "Heineken", cantidad: 2 }]])
        assertEquals([porNombre["Corona"].tipo, porNombre["Corona"].cantidad, porNombre["Corona"].promocion], ["promocion", 2, "2x1 Corona online"])
        assertEquals(await pedidosSql.entregar(base, paula!, PEDIDO), "delivered")
        assertEquals(await pedidosSql.entregar(base, paula!, PEDIDO), "already")
        assertEquals((await pedidosSql.pedidos(base, paula!))[0].entregadoPor, "Paula")
        const ajena = await pedidosSql.entregar(base, paula!, VENTA_MESA).then(() => null, (e) => codigoError(e))
        assertEquals(ajena, "23514", "la venta de la mesa no es un pedido")

        // El Cajero Movil cobra con la caja de Mercado Pago de su caja (como la Caja online)
        assertEquals((await cajaOnline.cajeroDe(base, MARTA_AUTH))?.posMp, "CAJA2", "usa la de su caja")

        // Reservas (2026-12-09): reservar sin cobrar, senar y cancelar
        const MESA10 = "1e000000-0000-0000-0000-00000000000a"
        await sql(
          `INSERT INTO public.venue_items (id, club_id, floor_id, kind, x, y, width, height, table_number, price)
           VALUES ($1, $2, 'f1000000-0000-0000-0000-0000000000f9', 'table', 4, 2, 1, 1, 10, 20000)`,
          [MESA10, CLUB],
        )
        const RES = "b0000000-0000-0000-0000-0000000000f1"
        await cajaOnline.reservarMesa(base, marta!, RES, MESA10, "Gomez", "1155550000")
        await cajaOnline.reservarMesa(base, marta!, RES, MESA10, "Gomez", null) // reintento
        let m10 = (await cajaOnline.mesas(base, marta!)).find((m) => m.numero === 10)
        assertEquals([m10?.estado, m10?.reserva, m10?.telefono, m10?.pagado, m10?.nocheAbierta], [
          "reserved",
          RES,
          "1155550000",
          "0.00",
          true,
        ])
        const sena = await cajaOnline.crearCobro(base, marta!, "e0000000-0000-0000-0000-0000000000f3", [], "5000", null, {
          mesa: MESA10,
          cliente: null,
          monto: "5000",
        })
        assertEquals([sena.estado, Number(sena.total)], ["approved", 5000])
        m10 = (await cajaOnline.mesas(base, marta!)).find((m) => m.numero === 10)
        assertEquals([m10?.estado, Number(m10?.pagado), Number(m10?.precioReserva)], ["deposit", 5000, 20000])
        const conPlata = await cajaOnline.cancelarReserva(base, marta!, RES, "no vino").then(() => null, (e) => codigoError(e))
        assertEquals(conPlata, "23514", "con sena la cancela el encargado")
        const RES2 = "b0000000-0000-0000-0000-0000000000f2"
        await cajaOnline.reservarMesa(base, marta!, RES2, MESA, "Otro", null).then(
          () => assert(false, "la mesa 9 ya esta vendida"),
          (e) => assertEquals(codigoError(e), "23514"),
        )
      })

      await t.step("auditoria y secretos: las privadas solo estan en Vault", async () => {
        const [{ n }] = await sql(
          `SELECT count(*)::int AS n FROM public.audit_log a, private.qr_private_keys_for($1, $2) k
            WHERE a.details::text LIKE '%' || k.private_key || '%'`,
          [CLUB, PEDRO],
        )
        assertEquals(n, 0)
      })
    } finally {
      await base.cerrar()
    }
  },
})
