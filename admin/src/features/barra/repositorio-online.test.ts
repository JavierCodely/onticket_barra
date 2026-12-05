// La barra siempre online: cada lectura y escritura va a la Edge Function
// barra con el token de pos-login.
import { describe, expect, it, vi } from "vitest"
import { BARRA_VIP, CLUB_A, CORONA, VENTA } from "@/test/barra"
import { crearRepositorioOnline, RechazoBarra, SesionVencida, SinConexion } from "./repositorio-online"

const CONTEXTO = {
  ok: true,
  barra: "Barra VIP",
  noche_abierta: true,
  llaves: [
    {
      id: "k1",
      club_id: CLUB_A,
      purpose: "bar_encryption",
      cash_register_id: null,
      algorithm: "X25519",
      public_key: "x",
      active: 1,
      retired_at: null,
    },
  ],
  productos: [
    {
      id: CORONA,
      name: "Corona",
      kind: "product",
      price: "5000.00",
      active: 1,
      category_id: null,
      image_url: null,
      units_per_box: 6,
    },
    {
      id: "combo",
      name: "Combo",
      kind: "combo",
      price: "9000.00",
      active: 1,
      category_id: null,
      image_url: null,
      units_per_box: null,
    },
  ],
  cajas: [{ id: "caja-1", name: "Caja 1" }],
  categorias: [],
  depositos: [{ id: "dep", name: "Depósito" }],
}

function servidor(respuestas: Record<string, { status?: number; cuerpo: unknown } | Error>) {
  const pedidos: { url: string; init: RequestInit; cuerpo: Record<string, unknown> }[] = []
  const f = vi.fn(async (url: string, init: RequestInit) => {
    const cuerpo = JSON.parse(String(init.body)) as Record<string, unknown>
    pedidos.push({ url, init, cuerpo })
    const r = respuestas[String(cuerpo.accion)]
    if (r instanceof Error) throw r
    if (!r) throw new Error(`sin respuesta para ${String(cuerpo.accion)}`)
    return new Response(JSON.stringify(r.cuerpo), { status: r.status ?? 200 })
  })
  return { f, pedidos }
}

const config = (f: unknown) => ({ supabaseUrl: "https://sb.test/", publishableKey: "pk", fetch: f as typeof fetch })

describe("repositorio online de la barra", () => {
  it("llama a la Edge Function barra con el token y la clave publicable", async () => {
    const { f, pedidos } = servidor({ contexto: { cuerpo: CONTEXTO } })
    const repo = crearRepositorioOnline(config(f), () => "tok")
    expect(await repo.nombreBarra(BARRA_VIP)).toBe("Barra VIP")
    expect(pedidos[0].url).toBe("https://sb.test/functions/v1/barra")
    expect(pedidos[0].init.headers).toMatchObject({ Authorization: "Bearer tok", apikey: "pk" })
    expect(pedidos[0].cuerpo).toEqual({ accion: "contexto" })
  })

  it("guarda el contexto un minuto; refrescar lo vuelve a pedir", async () => {
    let ahora = 0
    const { f, pedidos } = servidor({ contexto: { cuerpo: CONTEXTO } })
    const repo = crearRepositorioOnline(
      config(f),
      () => "tok",
      {},
      () => ahora,
    )
    await repo.nombreCaja("caja-1")
    await repo.hayNocheAbierta()
    expect(await repo.nombresProductos([CORONA])).toEqual(new Map([[CORONA, "Corona"]]))
    expect(pedidos).toHaveLength(1)
    ahora = 61_000
    await repo.depositos()
    expect(pedidos).toHaveLength(2)
    await repo.refrescar()
    expect(pedidos).toHaveLength(3)
    // Para entregar: solo productos comunes activos
    expect((await repo.productosParaEntregar()).map((p) => p.id)).toEqual([CORONA])
  })

  it("retirar manda los datos del QR con el UUID de la venta y devuelve lo que decide el servidor", async () => {
    const { f, pedidos } = servidor({
      retirar: { cuerpo: { ok: true, resultado: "sin_conexion", venta_conocida: false } },
    })
    const repo = crearRepositorioOnline(config(f), () => "tok")
    const r = await repo.retirar({
      id: "r1",
      sale_id: VENTA,
      qr_cash_register_id: "caja-1",
      qr_ticket_number: "C1-000042",
      qr_total: "18500.00",
      qr_created_at: "2026-11-16T02:30:00.000Z",
      qr_items: [{ product_id: CORONA, quantity: 2 }],
      qr_key_id: "k",
      qr_firmado: "FIRMADO",
      occurred_at: "2026-11-16T03:00:00.000Z",
    })
    expect(r).toEqual({ resultado: "sin_conexion", venta_conocida: false })
    expect(pedidos[0].cuerpo).toMatchObject({
      accion: "retirar",
      id: "r1",
      datos: { sale_id: VENTA, qr_ticket_number: "C1-000042", qr_firmado: "FIRMADO" },
    })
    expect(pedidos[0].cuerpo.datos).not.toHaveProperty("id")
  })

  it("sin internet: SinConexion y avisa que no hay conexión", async () => {
    const { f } = servidor({ historial: new TypeError("Failed to fetch") })
    const alResponder = vi.fn()
    const repo = crearRepositorioOnline(config(f), () => "tok", { alResponder })
    await expect(repo.escaneosDeLaNoche(10)).rejects.toBeInstanceOf(SinConexion)
    expect(alResponder).toHaveBeenCalledWith(false)
  })

  it("401 o token vencido: SesionVencida y pide el PIN, sin llamar con un token vencido", async () => {
    const { f } = servidor({ stock: { status: 401, cuerpo: { code: "sin_sesion" } } })
    const alVencer = vi.fn()
    const repo = crearRepositorioOnline(config(f), () => "tok", { alVencer })
    await expect(repo.stockBarra(BARRA_VIP, null)).rejects.toBeInstanceOf(SesionVencida)
    expect(alVencer).toHaveBeenCalledTimes(1)

    const vencido = crearRepositorioOnline(config(f), () => null, { alVencer })
    await expect(vencido.recargasDeLaNoche(BARRA_VIP, 5)).rejects.toBeInstanceOf(SesionVencida)
    expect(f).toHaveBeenCalledTimes(1)
  })

  it("regla de negocio (422): RechazoBarra con el mensaje del servidor", async () => {
    const { f } = servidor({ recargar: { status: 422, cuerpo: { error: "La recarga se hace en una barra" } } })
    const repo = crearRepositorioOnline(config(f), () => "tok")
    const fila = {
      id: "t1",
      club_id: CLUB_A,
      location_id: BARRA_VIP,
      storage_location_id: "dep",
      product_id: CORONA,
      direction: "to_bar" as const,
      quantity: 1,
      user_id: "u",
      occurred_at: "2026-11-16T03:00:00.000Z",
    }
    await expect(repo.registrarRecarga(fila)).rejects.toThrow(new RechazoBarra("La recarga se hace en una barra"))
  })

  it("items de una venta que no llegó: lista vacía", async () => {
    const { f } = servidor({ items: { cuerpo: { ok: true, items: null } } })
    const repo = crearRepositorioOnline(config(f), () => "tok")
    expect(await repo.itemsDeVenta(VENTA)).toEqual([])
  })
})
