// Verificacion del ticket en el servidor contra los vectores compartidos
// (qr/vectores.json: los mismos que la barra en TypeScript y el posnet en Kotlin).
import { assertEquals } from "jsr:@std/assert@1.0.13"
import vectores from "../../../qr/vectores.json" with { type: "json" }
import { camposDelTicket, idLlaveFirma, type LlaveFirma, verificarFirmado } from "./ticket_qr.ts"

type Llave = (typeof vectores.llaves)[number]
type Vector = (typeof vectores.vectores)[number]

const CLUB_A = vectores.barra.club_id

function hexABase64url(hex: string): string {
  let bin = ""
  for (let i = 0; i < hex.length; i += 2) bin += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16))
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

// Lo que haria el servidor: buscar la llave por id, del club A, de firma.
function llaveDelClub(id: string | null): LlaveFirma | null {
  const k = vectores.llaves.find((l: Llave) =>
    l.id === id && l.club_id === CLUB_A && l.purpose === "register_signing" && l.algorithm === "Ed25519"
  )
  return k
    ? { id: k.id, cash_register_id: k.cash_register_id, public_key: k.public_key, active: k.active, retired_at: k.retired_at }
    : null
}

// Vectores que la barra rechaza ANTES de tener el texto plano (prefijo,
// Base45, llave de barra, descifrado): al servidor nunca le llegan.
const ANTES_DEL_TEXTO_PLANO = new Set([
  "cifrado_alterado",
  "cabecera_alterada",
  "barra_retirada_fuera_ventana",
  "ticket_de_otro_club",
  "llave_firma_usada_como_cifrado",
  "version_desconocida",
  "prefijo_invalido",
  "qr_truncado_corto",
  "qr_truncado_dos_bytes",
  "qr_truncado_base45_invalido",
  "caracter_fuera_de_base45",
  "efimera_de_orden_bajo",
])

Deno.test("el servidor da el mismo resultado que la barra para cada texto plano de los vectores", () => {
  let probados = 0
  for (const v of vectores.vectores as Vector[]) {
    if (ANTES_DEL_TEXTO_PLANO.has(v.nombre)) continue
    probados++
    const firmado = hexABase64url(v.intermedios.texto_plano_hex)
    const r = verificarFirmado(firmado, llaveDelClub(idLlaveFirma(firmado)), CLUB_A, Date.parse(v.ahora))
    const esperado = v.esperado as { ok: boolean; motivo?: string; ticket?: Record<string, unknown> }
    if (esperado.ok) {
      assertEquals(r.ok, true, v.nombre)
      if (!r.ok) continue
      const e = esperado.ticket!
      const c = camposDelTicket(r.ticket)
      assertEquals(
        [c.sale_id, c.qr_cash_register_id, c.qr_ticket_number, c.qr_total, c.qr_created_at, c.qr_key_id],
        [e.sale_id, e.cash_register_id, e.ticket_number, e.total, e.created_at, e.signing_key_id],
        v.nombre,
      )
      assertEquals(c.qr_items, e.items, v.nombre)
    } else {
      assertEquals(r as unknown, { ok: false, motivo: esperado.motivo }, v.nombre)
    }
  }
  assertEquals(probados, 18)
})

Deno.test("texto que no es base64url, demasiado largo o corto: formato", () => {
  const llave = llaveDelClub(vectores.llaves[0].id)
  for (const t of ["no es base64!", "A".repeat(2000), "AAAA"]) {
    assertEquals(verificarFirmado(t, llave, CLUB_A, Date.now()), { ok: false, motivo: "formato" })
  }
})

Deno.test("un ticket valido con la llave de otra fila (otro id) o sin llave: llave desconocida", () => {
  const v = vectores.vectores[0] as Vector
  const firmado = hexABase64url(v.intermedios.texto_plano_hex)
  assertEquals(verificarFirmado(firmado, null, CLUB_A, Date.parse(v.ahora)), { ok: false, motivo: "llave_desconocida" })
  const otra = llaveDelClub(vectores.llaves.find((l: Llave) => l.nombre === "firma_caja_a2")!.id)
  assertEquals(verificarFirmado(firmado, otra, CLUB_A, Date.parse(v.ahora)), { ok: false, motivo: "llave_desconocida" })
})
