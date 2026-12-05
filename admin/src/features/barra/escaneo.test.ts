// Escaneo en la barra (CLAUDE.md, seccion 3 bis; reglas 18, 42 a 47) con
// tickets firmados y cifrados de verdad (llaves de qr/vectores.json).
import { describe, expect, it } from "vitest"
import {
  AHORA,
  CAJA_A1,
  CORONA,
  privadasBarraA,
  repoEnMemoria,
  SESION,
  ticket,
  VENTA,
  ventaConocida,
} from "@/test/barra"
import { procesarEscaneo } from "./escaneo"

let n = 0
const ids = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`

async function escanear(texto: string, repo = repoEnMemoria()) {
  const r = await procesarEscaneo(texto, {
    sesion: SESION,
    privadasBarra: await privadasBarraA(),
    repo,
    ahora: () => AHORA,
    nuevoId: ids,
  })
  return { r, repo }
}

describe("escaneo en la barra", () => {
  it("venta que ya llego al servidor: Retirado, con los datos del QR y el UUID de la venta", async () => {
    const repo = repoEnMemoria({ ventas: [ventaConocida()] })
    const { r } = await escanear(await ticket(), repo)
    expect(r.tipo).toBe("retirado")
    if (r.tipo !== "retirado") return
    expect(r.ticket).toMatchObject({ numero: "C1-000042", total: "18500.00", caja: "Caja 1" })
    expect(r.ticket.items.map((i) => `${i.nombre} x ${i.cantidad}`)).toEqual(["Corona x 2", "Fernet con coca x 1"])
    expect(repo.retirosGuardados).toHaveLength(1)
    const f = repo.retirosGuardados[0]
    expect(f).toMatchObject({
      id: r.retiroId,
      sale_id: VENTA,
      venta_conocida: true,
      qr_cash_register_id: CAJA_A1,
      qr_ticket_number: "C1-000042",
      qr_total: "18500.00",
      qr_created_at: "2026-11-16T02:30:00.000Z",
      qr_key_id: "f1a10000-0000-4000-8000-000000000001",
      occurred_at: AHORA.toISOString(),
    })
    expect(f.qr_items).toEqual([
      { product_id: CORONA, quantity: 2 },
      { product_id: "40000000-0000-4000-8000-000000000002", quantity: 1 },
    ])
  })

  it("manda el contenido firmado del QR para que el servidor verifique la firma (A1)", async () => {
    const { repo } = await escanear(await ticket())
    const firmado = repo.retirosGuardados[0].qr_firmado
    expect(firmado).toMatch(/^[A-Za-z0-9_-]+$/)
    // cuerpo || firma de 64 bytes, empezando por el id de la llave de firma
    const bytes = Uint8Array.from(atob(firmado.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0))
    expect([...bytes.subarray(0, 4)].map((b) => b.toString(16).padStart(2, "0")).join("")).toBe("f1a10000")
    expect(bytes.length).toBeGreaterThan(64)
  })

  it("el servidor rechaza la firma del ticket: Ticket invalido, no se entrega", async () => {
    const repo = repoEnMemoria({ ventas: [ventaConocida()], servidorRechazaTicket: true })
    const { r } = await escanear(await ticket(), repo)
    expect(r).toMatchObject({ tipo: "invalido", motivo: "firma_invalida" })
    if (r.tipo === "invalido") expect(r.mensaje).toMatch(/servidor/)
    expect(repo.retirosGuardados).toHaveLength(0)
  })

  it("la caja vendio sin internet y la venta no llego: Retirado · Sin conexion, guardado con los datos del QR", async () => {
    const { r, repo } = await escanear(await ticket())
    expect(r.tipo).toBe("sin_conexion")
    expect(repo.retirosGuardados[0]).toMatchObject({ sale_id: VENTA, venta_conocida: false, qr_total: "18500.00" })
  })

  it("la barra sin internet: no registra nada y lo dice (no hay modo offline en la barra)", async () => {
    const repo = repoEnMemoria({ sinConexion: true })
    await expect(escanear(await ticket(), repo)).rejects.toThrow(/Sin conexión/)
    expect(repo.retirosGuardados).toHaveLength(0)
  })

  it("el mismo ticket otra vez: Ya retirado, y no registra nada (tambien Sin conexion)", async () => {
    const repo = repoEnMemoria()
    const qr = await ticket()
    await escanear(qr, repo)
    const { r } = await escanear(qr, repo)
    expect(r.tipo).toBe("ya_retirado")
    if (r.tipo !== "ya_retirado") return
    expect(r.previo).toMatchObject({ barra: "Barra VIP", persona: "Pedro" })
    expect(r.ventaConocida).toBe(false)
    expect(repo.retirosGuardados).toHaveLength(1)
  })

  it("retirado antes en otra barra: Ya retirado con hora, barra y quien", async () => {
    const repo = repoEnMemoria({
      ventas: [ventaConocida()],
      retiros: [{ sale_id: VENTA, occurred_at: "2026-11-16T02:40:00.000Z", barra: "Barra Pista", persona: "Juan" }],
    })
    const { r } = await escanear(await ticket(), repo)
    expect(r).toMatchObject({
      tipo: "ya_retirado",
      ventaConocida: true,
      previo: { barra: "Barra Pista", persona: "Juan" },
    })
    expect(repo.retirosGuardados).toHaveLength(0)
  })

  it("venta ya entregada segun el servidor: Ya retirado", async () => {
    const repo = repoEnMemoria({
      ventas: [ventaConocida({ status: "delivered", delivered_at: "2026-11-16T02:45:00Z" })],
    })
    const { r } = await escanear(await ticket(), repo)
    expect(r).toMatchObject({ tipo: "ya_retirado", previo: { occurred_at: "2026-11-16T02:45:00Z" } })
    expect(repo.retirosGuardados).toHaveLength(0)
  })

  it("ticket invalido: no registra nada y dice por que", async () => {
    const repo = repoEnMemoria({ ventas: [ventaConocida()] })
    const casos: [string, string][] = [
      ["hola", "formato"],
      ["OT2.ABC", "version"],
      [await ticket({ clubId: "22222222-2222-4222-8222-222222222222" }), "otro_club"],
      [await ticket({ cashRegisterId: "a2000000-0000-4000-8000-0000000000a2" }), "caja_distinta"],
    ]
    const alterado = await ticket()
    casos.push([alterado.slice(0, 60) + (alterado[60] === "A" ? "B" : "A") + alterado.slice(61), "descifrado_fallido"])
    for (const [texto, motivo] of casos) {
      const { r } = await escanear(texto, repo)
      expect(r, motivo).toMatchObject({ tipo: "invalido", motivo })
      if (r.tipo === "invalido") expect(r.mensaje.length).toBeGreaterThan(10)
    }
    expect(repo.retirosGuardados).toHaveLength(0)
  })

  it("una barra sin la llave privada no lee el ticket: llave desconocida", async () => {
    const repo = repoEnMemoria()
    const r = await procesarEscaneo(await ticket(), {
      sesion: SESION,
      privadasBarra: new Map(),
      repo,
      ahora: () => AHORA,
    })
    expect(r).toMatchObject({ tipo: "invalido", motivo: "llave_desconocida" })
  })

  it("llave desconocida: vuelve a leer las llaves del servidor una vez antes de rechazar", async () => {
    const repo = repoEnMemoria()
    await procesarEscaneo(await ticket(), { sesion: SESION, privadasBarra: new Map(), repo, ahora: () => AHORA })
    expect(repo.refrescos).toBe(1)
  })
})
