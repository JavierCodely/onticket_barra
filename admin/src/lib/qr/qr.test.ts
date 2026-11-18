// Pruebas del QR del ticket contra qr/vectores.json (la misma tabla que usa
// el posnet en Kotlin). Si una implementacion no reproduce un vector, esta
// mal. Los vectores se regeneran con: node qr/generar-vectores.mjs
import { beforeAll, describe, expect, it } from "vitest"
import textoVectores from "../../../../qr/vectores.json?raw"
import { codificarBase45, decodificarBase45 } from "./base45"
import { ascii, bytesAHex, bytesABase64url, base64urlABytes, concatenar, hexABytes } from "./bytes"
import { MAX_CARACTERES_QR, MAX_ITEMS, codificarCuerpo, centavosATexto, type ContenidoTicket } from "./formato"
import { firmarYCifrar } from "./firmar"
import { importarPrivadaBarra, importarPrivadaFirma, instanteMs, type LlaveQrPublica, type LlavesBarra } from "./llaves"
import { camposRetiro, verificarYDescifrar, type MotivoRechazo } from "./verificar"

// ---------------------------------------------------------------------
// Forma del archivo de vectores
// ---------------------------------------------------------------------
interface ContenidoJson {
  signing_key_id: string
  club_id: string
  sale_id: string
  cash_register_id: string
  ticket_number: string
  total_centavos: number
  created_at: string
  items: { product_id: string; quantity: number }[]
}
interface TicketJson extends Omit<ContenidoJson, "items"> {
  total: string
  items: { product_id: string; quantity: number }[]
  bar_key_id: string
}
interface LlaveJson extends LlaveQrPublica {
  nombre: string
  private_key_solo_prueba: string
}
interface VectorJson {
  nombre: string
  descripcion: string
  ahora: string
  entrada: { contenido: ContenidoJson; llave_firma: string; llave_barra: string }
  intermedios: { cuerpo_hex: string; efimera_privada_b64url: string; nonce_hex: string; texto_plano_hex: string }
  qr: string
  reproducible: boolean
  esperado: { ok: true; ticket: TicketJson } | { ok: false; motivo: MotivoRechazo }
}
interface ArchivoVectores {
  formato: string
  constantes: { ventana_retiro_ms: number; max_items: number }
  llaves: LlaveJson[]
  barra: { club_id: string; llaves_publicas: string[]; llaves_privadas: string[] }
  primitivas: {
    ed25519_rfc8032_test1: { semilla_hex: string; publica_hex: string; mensaje_hex: string; firma_hex: string }
    x25519_rfc7748_6_1: { privada_a_hex: string; publica_b_hex: string; compartido_hex: string }
    hkdf_sha256_rfc5869_a1: { ikm_hex: string; salt_hex: string; info_hex: string; largo: number; okm_hex: string }
    base45_rfc9285: { bytes_ascii: string; base45: string }[]
  }
  vectores: VectorJson[]
}

const archivo = JSON.parse(textoVectores) as ArchivoVectores
const subtle = globalThis.crypto.subtle

function contenidoDe(c: ContenidoJson): ContenidoTicket {
  return {
    signingKeyId: c.signing_key_id,
    clubId: c.club_id,
    saleId: c.sale_id,
    cashRegisterId: c.cash_register_id,
    ticketNumber: c.ticket_number,
    totalCentavos: c.total_centavos,
    createdAtMs: Date.parse(c.created_at),
    items: c.items.map((i) => ({ productId: i.product_id, quantity: i.quantity })),
  }
}

function llave(nombre: string): LlaveJson {
  const k = archivo.llaves.find((x) => x.nombre === nombre)
  if (!k) throw new Error(`llave ${nombre}`)
  return k
}

let barra: LlavesBarra

beforeAll(async () => {
  const privadas = new Map<string, CryptoKey>()
  for (const id of archivo.barra.llaves_privadas) {
    const k = archivo.llaves.find((x) => x.id === id)
    if (!k) throw new Error(id)
    privadas.set(id, await importarPrivadaBarra(k.private_key_solo_prueba))
  }
  barra = {
    clubId: archivo.barra.club_id,
    publicas: archivo.llaves.filter((k) => archivo.barra.llaves_publicas.includes(k.id)),
    privadasBarra: privadas,
  }
})

// ---------------------------------------------------------------------
// Primitivas (el mismo bloque lo corre Kotlin con su libreria)
// ---------------------------------------------------------------------
describe("primitivas estandar con WebCrypto", () => {
  it("Ed25519 reproduce RFC 8032 TEST 1 desde la semilla", async () => {
    const p = archivo.primitivas.ed25519_rfc8032_test1
    const privada = await importarPrivadaFirma(bytesABase64url(hexABytes(p.semilla_hex)))
    const firma = new Uint8Array(await subtle.sign("Ed25519", privada, hexABytes(p.mensaje_hex)))
    expect(bytesAHex(firma)).toBe(p.firma_hex)
    const pub = await subtle.importKey("raw", hexABytes(p.publica_hex), "Ed25519", false, ["verify"])
    expect(await subtle.verify("Ed25519", pub, firma, hexABytes(p.mensaje_hex))).toBe(true)
  })

  it("X25519 reproduce RFC 7748 6.1", async () => {
    const p = archivo.primitivas.x25519_rfc7748_6_1
    const privada = await importarPrivadaBarra(bytesABase64url(hexABytes(p.privada_a_hex)))
    const pub = await subtle.importKey("raw", hexABytes(p.publica_b_hex), { name: "X25519" }, false, [])
    const comp = new Uint8Array(await subtle.deriveBits({ name: "X25519", public: pub }, privada, 256))
    expect(bytesAHex(comp)).toBe(p.compartido_hex)
  })

  it("HKDF-SHA256 reproduce RFC 5869 A.1", async () => {
    const p = archivo.primitivas.hkdf_sha256_rfc5869_a1
    const ikm = await subtle.importKey("raw", hexABytes(p.ikm_hex), "HKDF", false, ["deriveBits"])
    const okm = new Uint8Array(
      await subtle.deriveBits(
        { name: "HKDF", hash: "SHA-256", salt: hexABytes(p.salt_hex), info: hexABytes(p.info_hex) },
        ikm,
        p.largo * 8,
      ),
    )
    expect(bytesAHex(okm)).toBe(p.okm_hex)
  })

  it("Base45 reproduce RFC 9285 y vuelve", () => {
    for (const v of archivo.primitivas.base45_rfc9285) {
      expect(codificarBase45(ascii(v.bytes_ascii))).toBe(v.base45)
      expect(bytesAHex(decodificarBase45(v.base45) ?? new Uint8Array(0))).toBe(bytesAHex(ascii(v.bytes_ascii)))
    }
    expect(decodificarBase45("GGW")).toBeNull() // 65536: se pasa de dos bytes
    expect(decodificarBase45("A")).toBeNull() // largo % 3 == 1
    expect(decodificarBase45("ab")).toBeNull() // fuera del alfabeto
  })

  it("base64url canonico de 32 bytes", () => {
    const k = llave("firma_caja_a1").public_key
    const b = base64urlABytes(k)
    expect(b?.length).toBe(32)
    expect(bytesABase64url(b ?? new Uint8Array(0))).toBe(k)
    expect(base64urlABytes("AB=")).toBeNull()
  })
})

// ---------------------------------------------------------------------
// Vectores: la barra los lee
// ---------------------------------------------------------------------
describe("verificarYDescifrar reproduce todos los vectores", () => {
  it("el archivo trae los casos obligatorios", () => {
    const nombres = archivo.vectores.map((v) => v.nombre)
    for (const n of [
      "valido_tres_productos",
      "firma_alterada",
      "contenido_alterado",
      "valido_firma_retirada_dentro_ventana",
      "firma_retirada_fuera_ventana",
      "ticket_de_otro_club",
      "otro_club_en_contenido",
      "version_desconocida",
      "qr_truncado_corto",
      "qr_truncado_dos_bytes",
      "llave_cifrado_usada_como_firma",
    ]) {
      expect(nombres).toContain(n)
    }
    expect(archivo.formato).toBe("OT1")
  })

  for (const v of archivo.vectores) {
    it(`${v.nombre}: ${v.esperado.ok ? "valido" : v.esperado.motivo}`, async () => {
      const r = await verificarYDescifrar(v.qr, barra, { ahora: Date.parse(v.ahora) })
      if (!v.esperado.ok) {
        expect(r.ok ? "ok" : r.motivo).toBe(v.esperado.motivo)
        return
      }
      if (!r.ok) throw new Error(`rechazado: ${r.motivo} (${r.detalle})`)
      const e = v.esperado.ticket
      expect({
        club_id: r.ticket.clubId,
        sale_id: r.ticket.saleId,
        cash_register_id: r.ticket.cashRegisterId,
        ticket_number: r.ticket.ticketNumber,
        total_centavos: r.ticket.totalCentavos,
        total: r.ticket.total,
        created_at: r.ticket.createdAt,
        items: r.ticket.items.map((i) => ({ product_id: i.productId, quantity: i.quantity })),
        signing_key_id: r.ticket.signingKeyId,
        bar_key_id: r.ticket.barKeyId,
      }).toEqual(e)
    })
  }
})

// ---------------------------------------------------------------------
// Vectores: la caja los produce (lo mismo debe dar Kotlin)
// ---------------------------------------------------------------------
describe("firmarYCifrar reproduce los vectores reproducibles", () => {
  for (const v of archivo.vectores.filter((x) => x.reproducible)) {
    it(`${v.nombre}: mismo cuerpo y mismo QR`, async () => {
      const contenido = contenidoDe(v.entrada.contenido)
      expect(bytesAHex(codificarCuerpo(contenido))).toBe(v.intermedios.cuerpo_hex)
      const firma = llave(v.entrada.llave_firma)
      const barraK = llave(v.entrada.llave_barra)
      const qr = await firmarYCifrar(
        contenido,
        {
          firmaPrivada: await importarPrivadaFirma(firma.private_key_solo_prueba),
          barraKeyId: barraK.id,
          barraPublica: barraK.public_key,
        },
        { efimeraPrivada: v.intermedios.efimera_privada_b64url, nonce: hexABytes(v.intermedios.nonce_hex) },
      )
      expect(qr).toBe(v.qr)
    })
  }

  it("el codificador de la caja se niega a armar contenidos fuera del formato", () => {
    const base = contenidoDe(archivo.vectores[0].entrada.contenido)
    const p = base.items[0].productId
    expect(() =>
      codificarCuerpo({
        ...base,
        items: [
          { productId: p, quantity: 1 },
          { productId: p, quantity: 2 },
        ],
      }),
    ).toThrow(/repetido/)
    expect(() => codificarCuerpo({ ...base, items: [] })).toThrow()
    expect(() => codificarCuerpo({ ...base, items: [{ productId: p, quantity: 0 }] })).toThrow()
    expect(() => codificarCuerpo({ ...base, items: [{ productId: p, quantity: 65536 }] })).toThrow()
    expect(() => codificarCuerpo({ ...base, ticketNumber: "" })).toThrow()
    expect(() => codificarCuerpo({ ...base, ticketNumber: "C2 000123" })).toThrow()
    expect(() => codificarCuerpo({ ...base, ticketNumber: "C".repeat(33) })).toThrow()
    expect(() => codificarCuerpo({ ...base, totalCentavos: 1_000_000_000_000 })).toThrow()
    expect(() => codificarCuerpo({ ...base, totalCentavos: 12.5 })).toThrow()
    expect(() => codificarCuerpo({ ...base, saleId: "no-es-uuid" })).toThrow()
    const muchos = Array.from({ length: MAX_ITEMS + 1 }, (_, i) => ({
      productId: `9d000000-0000-4000-8000-${(i + 1).toString(16).padStart(12, "0")}`,
      quantity: 1,
    }))
    expect(() => codificarCuerpo({ ...base, items: muchos })).toThrow()
  })
})

// ---------------------------------------------------------------------
// Casos de la barra que no dependen de un vector
// ---------------------------------------------------------------------
describe("barra", () => {
  const valido = () => {
    const v = archivo.vectores.find((x) => x.nombre === "valido_tres_productos")
    if (!v) throw new Error("falta vector")
    return v
  }

  it("el QR mas grande del formato entra en el limite (version 23-M)", () => {
    const v = archivo.vectores.find((x) => x.nombre === "valido_maximo")
    expect(v?.qr.length).toBe(MAX_CARACTERES_QR)
    expect(MAX_CARACTERES_QR).toBeLessThanOrEqual(1248)
  })

  it("una barra sin la privada de su llave no lee (llave_desconocida)", async () => {
    const r = await verificarYDescifrar(
      valido().qr,
      { ...barra, privadasBarra: new Map() },
      { ahora: Date.parse(valido().ahora) },
    )
    expect(r.ok ? "ok" : r.motivo).toBe("llave_desconocida")
  })

  it("una sesion de otro club con las mismas llaves no lee (llave_desconocida)", async () => {
    const r = await verificarYDescifrar(valido().qr, { ...barra, clubId: "22222222-2222-4222-8222-222222222222" })
    expect(r.ok ? "ok" : r.motivo).toBe("llave_desconocida")
  })

  it("acepta las filas de PowerSync (active 0/1 y hora de Postgres)", async () => {
    const v = archivo.vectores.find((x) => x.nombre === "valido_firma_retirada_dentro_ventana")
    const fuera = archivo.vectores.find((x) => x.nombre === "firma_retirada_fuera_ventana")
    if (!v || !fuera) throw new Error("falta vector")
    const publicas = barra.publicas.map((k) => ({
      ...k,
      active: k.active ? 1 : 0,
      retired_at: k.retired_at === null ? null : "2026-11-14 12:00:00+00",
    }))
    const comoPowerSync = { ...barra, publicas }
    expect((await verificarYDescifrar(v.qr, comoPowerSync, { ahora: Date.parse(v.ahora) })).ok).toBe(true)
    const r = await verificarYDescifrar(fuera.qr, comoPowerSync, { ahora: Date.parse(fuera.ahora) })
    expect(r.ok ? "ok" : r.motivo).toBe("llave_retirada")
  })

  it("una llave inactiva sin retired_at legible falla cerrado", async () => {
    const v = archivo.vectores.find((x) => x.nombre === "valido_firma_retirada_dentro_ventana")
    if (!v) throw new Error("falta vector")
    const publicas = barra.publicas.map((k) => (k.retired_at === null ? k : { ...k, retired_at: "ayer" }))
    const r = await verificarYDescifrar(v.qr, { ...barra, publicas }, { ahora: Date.parse(v.ahora) })
    expect(r.ok ? "ok" : r.motivo).toBe("llave_retirada")
  })

  it("la ventana se puede ampliar (configurable)", async () => {
    const v = archivo.vectores.find((x) => x.nombre === "firma_retirada_fuera_ventana")
    if (!v) throw new Error("falta vector")
    const r = await verificarYDescifrar(v.qr, barra, { ahora: Date.parse(v.ahora), ventanaRetiroMs: 72 * 3600_000 })
    expect(r.ok).toBe(true)
  })

  it("un QR cualquiera, vacio o enorme es formato, nunca una excepcion", async () => {
    for (const qr of ["", "hola", "OT1.", "OT1", "https://onticket.app", "OT1." + "0".repeat(5000)]) {
      const r = await verificarYDescifrar(qr, barra)
      expect(r.ok ? "ok" : r.motivo).toBe("formato")
    }
    const r = await verificarYDescifrar("OT9." + valido().qr.slice(4), barra)
    expect(r.ok ? "ok" : r.motivo).toBe("version")
  })

  it("cada caracter alterado del QR valido se rechaza", async () => {
    const v = valido()
    const ahora = Date.parse(v.ahora)
    for (let i = 4; i < v.qr.length; i += 7) {
      const ch = v.qr[i] === "A" ? "B" : "A"
      const r = await verificarYDescifrar(v.qr.slice(0, i) + ch + v.qr.slice(i + 1), barra, { ahora })
      expect(r.ok).toBe(false)
    }
  })

  it("camposRetiro llena las columnas qr_* de bar_redemptions", async () => {
    const v = valido()
    const r = await verificarYDescifrar(v.qr, barra, { ahora: Date.parse(v.ahora) })
    if (!r.ok) throw new Error(r.motivo)
    expect(camposRetiro(r.ticket)).toEqual({
      sale_id: "5a1e0000-0000-4000-8000-000000000001",
      qr_cash_register_id: "a1000000-0000-4000-8000-0000000000a1",
      qr_ticket_number: "C2-000123",
      qr_total: "18500.00",
      qr_created_at: "2026-11-16T03:12:45.123Z",
      qr_items: [
        { product_id: "9d000000-0000-4000-8000-000000000001", quantity: 2 },
        { product_id: "9d000000-0000-4000-8000-000000000002", quantity: 1 },
        { product_id: "9d000000-0000-4000-8000-000000000003", quantity: 3 },
      ],
      qr_key_id: "f1a10000-0000-4000-8000-000000000001",
      // El texto plano firmado, tal cual lo descifra la barra (lo verifica el servidor)
      qr_firmado: bytesABase64url(hexABytes(v.intermedios.texto_plano_hex)),
    })
  })

  it("un QR firmado y cifrado al azar (efimera y nonce reales) se lee", async () => {
    const v = valido()
    const firma = llave("firma_caja_a1")
    const barraK = llave("barra_club_a")
    const contenido = contenidoDe(v.entrada.contenido)
    const llavesCaja = {
      firmaPrivada: await importarPrivadaFirma(firma.private_key_solo_prueba),
      barraKeyId: barraK.id,
      barraPublica: barraK.public_key,
    }
    const a = await firmarYCifrar(contenido, llavesCaja)
    const b = await firmarYCifrar(contenido, llavesCaja)
    expect(a).not.toBe(b) // efimera y nonce nuevos en cada ticket
    expect((await verificarYDescifrar(a, barra, { ahora: Date.parse(v.ahora) })).ok).toBe(true)
    expect(a).toMatch(/^OT1\.[0-9A-Z $%*+\-./:]+$/)
  })

  it("la privada de barra importada no es extraible", async () => {
    const k = await importarPrivadaBarra(llave("barra_club_a").private_key_solo_prueba)
    expect(k.extractable).toBe(false)
    await expect(subtle.exportKey("pkcs8", k)).rejects.toThrow()
  })
})

describe("utilidades", () => {
  it("instanteMs entiende ISO y Postgres", () => {
    expect(instanteMs("2026-11-14T12:00:00.000Z")).toBe(Date.parse("2026-11-14T12:00:00.000Z"))
    expect(instanteMs("2026-11-14 12:00:00+00")).toBe(Date.parse("2026-11-14T12:00:00Z"))
    expect(instanteMs("2026-11-14 09:00:00.123456-03")).toBe(Date.parse("2026-11-14T12:00:00.123Z"))
    expect(instanteMs("2026-11-14T17:30:00+05:30")).toBe(Date.parse("2026-11-14T12:00:00Z"))
    expect(instanteMs("2026-11-14")).toBeNull()
    expect(instanteMs("ayer")).toBeNull()
  })

  it("centavosATexto es exacto", () => {
    expect(centavosATexto(0)).toBe("0.00")
    expect(centavosATexto(5)).toBe("0.05")
    expect(centavosATexto(1_850_000)).toBe("18500.00")
    expect(centavosATexto(999_999_999_999)).toBe("9999999999.99")
  })

  it("concatenar no comparte memoria", () => {
    const a = Uint8Array.of(1, 2)
    const c = concatenar(a, Uint8Array.of(3))
    a[0] = 9
    expect(Array.from(c)).toEqual([1, 2, 3])
  })
})
