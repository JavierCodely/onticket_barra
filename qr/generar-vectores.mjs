// =====================================================================
// ONTICKET - Generador de qr/vectores.json (formato OT1, ver FORMATO.md)
//
// Uso (desde la raiz del repo, Node 20 o superior, sin dependencias):
//     node qr/generar-vectores.mjs            escribe qr/vectores.json
//     node qr/generar-vectores.mjs --check    falla si el archivo no coincide
//
// Es determinista: todas las llaves, efimeras y nonces salen de
// SHA-256("ONTICKET SOLO PRUEBA / <nombre>"). Las llaves de este archivo
// son SOLO DE PRUEBA: nunca se cargan en Vault ni en un aparato real.
//
// A proposito usa la API clasica de node:crypto (sign, diffieHellman,
// hkdfSync, createCipheriv) y NO WebCrypto: el modulo de la barra
// (admin/src/lib/qr) usa WebCrypto, asi los vectores salen de una
// implementacion distinta de la que se prueba.
// =====================================================================
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const SALIDA = path.join(AQUI, 'vectores.json')

// ---------------------------------------------------------------------
// Constantes del formato OT1 (FORMATO.md, seccion 3)
// ---------------------------------------------------------------------
const PREFIJO = 'OT1.'
const ETIQUETA_FIRMA = Buffer.from('onticket-qr-v1/firma', 'ascii')
const ETIQUETA_CIFRADO = Buffer.from('onticket-qr-v1/cifrado', 'ascii')
const VENTANA_RETIRO_MS = 48 * 60 * 60 * 1000
const MAX_ITEMS = 32
const MAX_TICKET = 32
const MAX_TOTAL_CENTAVOS = 999_999_999_999 // numeric(12,2)
const MAX_UINT48 = 2 ** 48 - 1

// Prefijos DER PKCS#8 de RFC 8410 (32 bytes crudos van al final)
const PKCS8_ED25519 = Buffer.from('302e020100300506032b657004220420', 'hex')
const PKCS8_X25519 = Buffer.from('302e020100300506032b656e04220420', 'hex')

// ---------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------
const b64u = (buf) => Buffer.from(buf).toString('base64url')
const hex = (buf) => Buffer.from(buf).toString('hex')
const semilla = (nombre) =>
  crypto.createHash('sha256').update(`ONTICKET SOLO PRUEBA / ${nombre}`, 'utf8').digest()

function uuidABytes(uuid) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(uuid)) {
    throw new Error(`uuid invalido: ${uuid}`)
  }
  return Buffer.from(uuid.replaceAll('-', ''), 'hex')
}

function uint48(n) {
  if (!Number.isSafeInteger(n) || n < 0 || n > MAX_UINT48) throw new Error(`uint48 fuera de rango: ${n}`)
  const b = Buffer.alloc(6)
  b.writeUIntBE(n, 0, 6)
  return b
}

function uint16(n) {
  if (!Number.isInteger(n) || n < 0 || n > 0xffff) throw new Error(`uint16 fuera de rango: ${n}`)
  const b = Buffer.alloc(2)
  b.writeUInt16BE(n, 0)
  return b
}

// Base45, RFC 9285
const B45 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:'
function base45(buf) {
  let s = ''
  for (let i = 0; i + 1 < buf.length; i += 2) {
    let n = buf[i] * 256 + buf[i + 1]
    const c = n % 45
    n = (n - c) / 45
    const d = n % 45
    const e = (n - d) / 45
    s += B45[c] + B45[d] + B45[e]
  }
  if (buf.length % 2 === 1) {
    const n = buf[buf.length - 1]
    s += B45[n % 45] + B45[Math.floor(n / 45)]
  }
  return s
}

// Capacidad del QR (ISO/IEC 18004), nivel de correccion M, modo alfanumerico
const CAPACIDAD_ALFANUMERICA_M = [
  0, 20, 38, 61, 90, 122, 154, 178, 221, 262, 311, 366, 419, 483, 528, 600, 656, 734, 816, 909, 970,
  1035, 1134, 1248, 1326, 1451,
]
function versionQr(caracteres) {
  for (let v = 1; v < CAPACIDAD_ALFANUMERICA_M.length; v++) {
    if (caracteres <= CAPACIDAD_ALFANUMERICA_M[v]) return v
  }
  return null
}

// ---------------------------------------------------------------------
// Llaves (node:crypto clasico)
// ---------------------------------------------------------------------
function llaveEd25519(semilla32) {
  const privada = crypto.createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, semilla32]), format: 'der', type: 'pkcs8' })
  const publica = Buffer.from(crypto.createPublicKey(privada).export({ format: 'jwk' }).x, 'base64url')
  return { privada, publica }
}

function llaveX25519(escalar32) {
  const privada = crypto.createPrivateKey({ key: Buffer.concat([PKCS8_X25519, escalar32]), format: 'der', type: 'pkcs8' })
  const publica = Buffer.from(crypto.createPublicKey(privada).export({ format: 'jwk' }).x, 'base64url')
  return { privada, publica }
}

function publicaX25519(raw32) {
  return crypto.createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: b64u(raw32) }, format: 'jwk' })
}

// ---------------------------------------------------------------------
// Datos de prueba
// ---------------------------------------------------------------------
const CLUB_A = '11111111-1111-4111-8111-111111111111'
const CLUB_B = '22222222-2222-4222-8222-222222222222'
const CAJA_A1 = 'a1000000-0000-4000-8000-0000000000a1'
const CAJA_A2 = 'a2000000-0000-4000-8000-0000000000a2'
const CAJA_B1 = 'b1000000-0000-4000-8000-0000000000b1'
const RETIRO_VIEJAS = '2026-11-14T12:00:00.000Z'

const DEF_LLAVES = [
  { nombre: 'firma_caja_a1', id: 'f1a10000-0000-4000-8000-000000000001', club_id: CLUB_A, purpose: 'register_signing', cash_register_id: CAJA_A1, retired_at: null },
  { nombre: 'firma_caja_a1_retirada', id: 'f1a10000-0000-4000-8000-000000000002', club_id: CLUB_A, purpose: 'register_signing', cash_register_id: CAJA_A1, retired_at: RETIRO_VIEJAS },
  { nombre: 'firma_caja_a2', id: 'f2a20000-0000-4000-8000-000000000003', club_id: CLUB_A, purpose: 'register_signing', cash_register_id: CAJA_A2, retired_at: null },
  { nombre: 'barra_club_a', id: 'ba0a0000-0000-4000-8000-000000000004', club_id: CLUB_A, purpose: 'bar_encryption', cash_register_id: null, retired_at: null },
  { nombre: 'barra_club_a_retirada', id: 'ba0a0000-0000-4000-8000-000000000005', club_id: CLUB_A, purpose: 'bar_encryption', cash_register_id: null, retired_at: RETIRO_VIEJAS },
  { nombre: 'firma_caja_b1', id: 'f1b10000-0000-4000-8000-000000000006', club_id: CLUB_B, purpose: 'register_signing', cash_register_id: CAJA_B1, retired_at: null },
  { nombre: 'barra_club_b', id: 'ba0b0000-0000-4000-8000-000000000007', club_id: CLUB_B, purpose: 'bar_encryption', cash_register_id: null, retired_at: null },
]

const LLAVES = {}
for (const d of DEF_LLAVES) {
  const s = semilla(`llave ${d.nombre}`)
  const par = d.purpose === 'register_signing' ? llaveEd25519(s) : llaveX25519(s)
  LLAVES[d.nombre] = { ...d, algorithm: d.purpose === 'register_signing' ? 'Ed25519' : 'X25519', semilla: s, ...par }
}

const PRODUCTOS = Array.from({ length: MAX_ITEMS }, (_, i) => {
  const n = (i + 1).toString(16).padStart(12, '0')
  return `9d000000-0000-4000-8000-${n}`
})

// ---------------------------------------------------------------------
// Codificacion OT1
// ---------------------------------------------------------------------
function cuerpo(c, { bytesExtra } = {}) {
  const ticket = Buffer.from(c.ticket_number, 'ascii')
  if (ticket.length < 1 || ticket.length > MAX_TICKET || !/^[\x21-\x7e]+$/.test(c.ticket_number)) {
    throw new Error('ticket_number invalido')
  }
  if (c.items.length < 1 || c.items.length > MAX_ITEMS) throw new Error('items fuera de rango')
  if (c.total_centavos > MAX_TOTAL_CENTAVOS) throw new Error('total fuera de rango')
  const partes = [
    uuidABytes(c.signing_key_id),
    uuidABytes(c.club_id),
    uuidABytes(c.sale_id),
    uuidABytes(c.cash_register_id),
    uint48(Date.parse(c.created_at)),
    uint48(c.total_centavos),
    Buffer.from([ticket.length]),
    ticket,
    Buffer.from([c.items.length]),
  ]
  for (const it of c.items) {
    if (it.quantity < 1) throw new Error('quantity invalida')
    partes.push(uuidABytes(it.product_id), uint16(it.quantity))
  }
  if (bytesExtra) partes.push(bytesExtra)
  return Buffer.concat(partes)
}

// Arma un QR OT1 y devuelve todos los pasos intermedios.
//   mutar.textoPlano(buf) -> buf : cambia el texto plano ANTES de cifrar
//   firmarCon                    : llave Ed25519 (privada node) que firma
function armar({ contenido, firma, barra, nombreEfimera, nombreNonce, mutar = {}, firmarCon, efimeraPublicaForzada, bytesExtra }) {
  const body = cuerpo(contenido, { bytesExtra })
  const mensaje = Buffer.concat([ETIQUETA_FIRMA, body])
  const firmaBytes = crypto.sign(null, mensaje, firmarCon ?? firma.privada)
  let textoPlano = Buffer.concat([body, firmaBytes])
  if (mutar.textoPlano) textoPlano = mutar.textoPlano(textoPlano)

  const efimeraEscalar = semilla(`efimera ${nombreEfimera}`)
  const efimera = llaveX25519(efimeraEscalar)
  const efimeraPublica = efimeraPublicaForzada ?? efimera.publica
  const nonce = semilla(`nonce ${nombreNonce}`).subarray(0, 12)

  const cabecera = Buffer.concat([uuidABytes(barra.id), efimeraPublica, nonce])

  let secreto = null
  let claveAes = null
  let sobre
  if (efimeraPublicaForzada) {
    // No se puede cifrar con una efimera de orden bajo (no hay escalar):
    // se pone basura del largo correcto; la barra debe fallar al derivar.
    const relleno = crypto.createHash('sha256').update(textoPlano).digest()
    sobre = Buffer.concat([cabecera, textoPlano, relleno.subarray(0, 16)])
  } else {
    secreto = crypto.diffieHellman({ privateKey: efimera.privada, publicKey: publicaX25519(barra.publica) })
    const info = Buffer.concat([ETIQUETA_CIFRADO, efimeraPublica, barra.publica])
    claveAes = Buffer.from(crypto.hkdfSync('sha256', secreto, Buffer.alloc(0), info, 32))
    const cifrador = crypto.createCipheriv('aes-256-gcm', claveAes, nonce, { authTagLength: 16 })
    cifrador.setAAD(cabecera)
    const ct = Buffer.concat([cifrador.update(textoPlano), cifrador.final()])
    sobre = Buffer.concat([cabecera, ct, cifrador.getAuthTag()])
  }
  const qr = PREFIJO + base45(sobre)
  return {
    qr,
    intermedios: {
      cuerpo_hex: hex(body),
      mensaje_firmado_hex: hex(mensaje),
      firma_hex: hex(firmaBytes),
      texto_plano_hex: hex(textoPlano),
      efimera_privada_b64url: b64u(efimeraEscalar),
      efimera_publica_b64url: b64u(efimeraPublica),
      nonce_hex: hex(nonce),
      secreto_compartido_hex: secreto ? hex(secreto) : null,
      clave_aes_hex: claveAes ? hex(claveAes) : null,
      cabecera_aad_hex: hex(cabecera),
      sobre_hex: hex(sobre),
      largo_sobre_bytes: sobre.length,
      largo_qr_caracteres: qr.length,
      version_qr_m: versionQr(qr.length),
    },
  }
}

function centavosATexto(c) {
  const s = String(c).padStart(3, '0')
  return `${s.slice(0, -2)}.${s.slice(-2)}`
}

function ticketEsperado(contenido, barra) {
  return {
    club_id: contenido.club_id,
    sale_id: contenido.sale_id,
    cash_register_id: contenido.cash_register_id,
    ticket_number: contenido.ticket_number,
    total_centavos: contenido.total_centavos,
    total: centavosATexto(contenido.total_centavos),
    created_at: new Date(Date.parse(contenido.created_at)).toISOString(),
    items: contenido.items.map((i) => ({ product_id: i.product_id, quantity: i.quantity })),
    signing_key_id: contenido.signing_key_id,
    bar_key_id: barra.id,
  }
}

// ---------------------------------------------------------------------
// Vectores
// ---------------------------------------------------------------------
const AHORA = '2026-11-16T04:30:00.000Z'
const base = (extra = {}) => ({
  signing_key_id: LLAVES.firma_caja_a1.id,
  club_id: CLUB_A,
  sale_id: '5a1e0000-0000-4000-8000-000000000001',
  cash_register_id: CAJA_A1,
  ticket_number: 'C2-000123',
  total_centavos: 1_850_000,
  created_at: '2026-11-16T03:12:45.123Z',
  items: [
    { product_id: PRODUCTOS[0], quantity: 2 },
    { product_id: PRODUCTOS[1], quantity: 1 },
    { product_id: PRODUCTOS[2], quantity: 3 },
  ],
  ...extra,
})

const vectores = []
function agregar({ nombre, descripcion, ahora = AHORA, contenido, firma, barra, mutar, mutarQr, firmarCon, efimeraPublicaForzada, bytesExtra, esperado, reproducible = true }) {
  const r = armar({
    contenido, firma, barra, nombreEfimera: nombre, nombreNonce: nombre, mutar, firmarCon, efimeraPublicaForzada, bytesExtra,
  })
  const qr = mutarQr ? mutarQr(r.qr, Buffer.from(r.intermedios.sobre_hex, 'hex')) : r.qr
  vectores.push({
    nombre,
    descripcion,
    ahora,
    entrada: {
      contenido,
      llave_firma: firma.nombre,
      llave_barra: barra.nombre,
    },
    intermedios: mutarQr ? { ...r.intermedios, qr_antes_de_alterar: r.qr } : r.intermedios,
    qr,
    // true: el QR es exactamente lo que produce una caja correcta con
    // entrada + efimera + nonce. La caja (Kotlin) debe reproducirlo.
    reproducible: reproducible && !mutar && !mutarQr && !firmarCon && !efimeraPublicaForzada && !bytesExtra,
    esperado,
  })
}
const ok = (contenido, barra) => ({ ok: true, ticket: ticketEsperado(contenido, barra) })
const no = (motivo) => ({ ok: false, motivo })
const L = LLAVES

// --- Positivos -------------------------------------------------------
{
  const c = base({ items: [{ product_id: PRODUCTOS[0], quantity: 1 }], total_centavos: 450_000, sale_id: '5a1e0000-0000-4000-8000-000000000002', ticket_number: 'C1-000001' })
  agregar({ nombre: 'valido_un_producto', descripcion: 'QR valido con un producto.', contenido: c, firma: L.firma_caja_a1, barra: L.barra_club_a, esperado: ok(c, L.barra_club_a) })
}
{
  const c = base()
  agregar({ nombre: 'valido_tres_productos', descripcion: 'QR valido tipico: tres productos, total $18500.00.', contenido: c, firma: L.firma_caja_a1, barra: L.barra_club_a, esperado: ok(c, L.barra_club_a) })
}
{
  const c = base({ total_centavos: 0, sale_id: '5a1e0000-0000-4000-8000-000000000003', ticket_number: 'R1-000042', items: [{ product_id: PRODUCTOS[4], quantity: 12 }] })
  agregar({ nombre: 'valido_total_cero', descripcion: 'Venta free de Caja RRPP: total 0, 12 unidades.', contenido: c, firma: L.firma_caja_a1, barra: L.barra_club_a, esperado: ok(c, L.barra_club_a) })
}
{
  const c = base({
    sale_id: '5a1e0000-0000-4000-8000-000000000004',
    ticket_number: 'CAJA-PRINCIPAL-VIP-0000000000001',
    total_centavos: MAX_TOTAL_CENTAVOS,
    items: PRODUCTOS.map((p, i) => ({ product_id: p, quantity: i === 0 ? 65535 : i + 1 })),
  })
  agregar({ nombre: 'valido_maximo', descripcion: `Limite del formato: ${MAX_ITEMS} productos, ticket de ${MAX_TICKET} caracteres, total maximo y cantidad 65535. Define el tamano maximo del QR.`, contenido: c, firma: L.firma_caja_a1, barra: L.barra_club_a, esperado: ok(c, L.barra_club_a) })
}
{
  const c = base({ signing_key_id: L.firma_caja_a1_retirada.id, sale_id: '5a1e0000-0000-4000-8000-000000000005', created_at: '2026-11-14T11:00:00.000Z' })
  agregar({ nombre: 'valido_firma_retirada_dentro_ventana', descripcion: 'Firmado con la llave retirada el 2026-11-14 12:00Z; se escanea 47 h despues del retiro: vale.', ahora: '2026-11-16T11:00:00.000Z', contenido: c, firma: L.firma_caja_a1_retirada, barra: L.barra_club_a, esperado: ok(c, L.barra_club_a) })
}
{
  const c = base({ sale_id: '5a1e0000-0000-4000-8000-000000000006', created_at: '2026-11-14T13:00:00.000Z' })
  agregar({ nombre: 'valido_firma_retirada_justo_en_el_limite', descripcion: 'Llave de firma activa y llave de barra retirada; ahora = retiro + 48 h exactas: vale (el limite es inclusivo).', ahora: '2026-11-16T12:00:00.000Z', contenido: c, firma: L.firma_caja_a1, barra: L.barra_club_a_retirada, esperado: ok(c, L.barra_club_a_retirada) })
}
{
  const c = base({ signing_key_id: L.firma_caja_a2.id, cash_register_id: CAJA_A2, sale_id: '5a1e0000-0000-4000-8000-000000000007', ticket_number: 'C3-000777' })
  agregar({ nombre: 'valido_otra_caja_mismo_club', descripcion: 'Otra caja del mismo club con su propia llave.', contenido: c, firma: L.firma_caja_a2, barra: L.barra_club_a, esperado: ok(c, L.barra_club_a) })
}

// --- Negativos -------------------------------------------------------
{
  const c = base({ sale_id: '5a1e0000-0000-4000-8000-000000000010' })
  agregar({
    nombre: 'firma_alterada', descripcion: 'Se invierte un bit de la firma y se vuelve a cifrar bien: descifra, pero la firma no verifica.',
    contenido: c, firma: L.firma_caja_a1, barra: L.barra_club_a,
    mutar: { textoPlano: (tp) => { const t = Buffer.from(tp); t[t.length - 10] ^= 0x01; return t } },
    esperado: no('firma_invalida'),
  })
}
{
  const c = base({ sale_id: '5a1e0000-0000-4000-8000-000000000011' })
  agregar({
    nombre: 'contenido_alterado', descripcion: 'Se cambia el total despues de firmar (byte menos significativo +1) y se vuelve a cifrar bien.',
    contenido: c, firma: L.firma_caja_a1, barra: L.barra_club_a,
    mutar: { textoPlano: (tp) => { const t = Buffer.from(tp); t[64 + 6 + 5] ^= 0x01; return t } },
    esperado: no('firma_invalida'),
  })
}
{
  const c = base({ sale_id: '5a1e0000-0000-4000-8000-000000000012' })
  agregar({
    nombre: 'cifrado_alterado', descripcion: 'Se cambia un caracter del QR dentro del texto cifrado: AES-GCM rechaza.',
    contenido: c, firma: L.firma_caja_a1, barra: L.barra_club_a,
    mutarQr: (qr) => { const i = 4 + 150; const ch = qr[i] === '0' ? '1' : '0'; return qr.slice(0, i) + ch + qr.slice(i + 1) },
    esperado: no('descifrado_fallido'),
  })
}
{
  const c = base({ sale_id: '5a1e0000-0000-4000-8000-000000000013' })
  agregar({
    nombre: 'cabecera_alterada', descripcion: 'Se cambia un byte del nonce en claro: el AAD no coincide y AES-GCM rechaza.',
    contenido: c, firma: L.firma_caja_a1, barra: L.barra_club_a,
    mutarQr: (qr) => { const i = 4 + 75; const ch = qr[i] === '0' ? '1' : '0'; return qr.slice(0, i) + ch + qr.slice(i + 1) },
    esperado: no('descifrado_fallido'),
  })
}
{
  const c = base({ signing_key_id: L.firma_caja_a1_retirada.id, sale_id: '5a1e0000-0000-4000-8000-000000000014', created_at: '2026-11-14T11:00:00.000Z' })
  agregar({ nombre: 'firma_retirada_fuera_ventana', descripcion: 'Llave de firma retirada el 2026-11-14 12:00Z; se escanea 48 h y 1 ms despues del retiro.', ahora: '2026-11-16T12:00:00.001Z', contenido: c, firma: L.firma_caja_a1_retirada, barra: L.barra_club_a, esperado: no('llave_retirada') })
}
{
  const c = base({ signing_key_id: L.firma_caja_a1_retirada.id, sale_id: '5a1e0000-0000-4000-8000-000000000015', created_at: '2026-11-16T12:00:00.001Z' })
  agregar({ nombre: 'firma_retirada_ticket_posterior', descripcion: 'La hora del ticket es 48 h y 1 ms posterior al retiro de su llave de firma (aunque el reloj de la barra este atrasado).', ahora: '2026-11-15T00:00:00.000Z', contenido: c, firma: L.firma_caja_a1_retirada, barra: L.barra_club_a, esperado: no('llave_retirada') })
}
{
  const c = base({ sale_id: '5a1e0000-0000-4000-8000-000000000016', created_at: '2026-11-14T11:00:00.000Z' })
  agregar({ nombre: 'barra_retirada_fuera_ventana', descripcion: 'Cifrado para la llave de barra retirada; se escanea 48 h y 1 ms despues del retiro.', ahora: '2026-11-16T12:00:00.001Z', contenido: c, firma: L.firma_caja_a1, barra: L.barra_club_a_retirada, esperado: no('llave_retirada') })
}
{
  const c = base({ signing_key_id: L.firma_caja_b1.id, club_id: CLUB_B, cash_register_id: CAJA_B1, sale_id: '5a1e0000-0000-4000-8000-000000000017' })
  agregar({ nombre: 'ticket_de_otro_club', descripcion: 'Ticket legitimo del club B (firma y barra del club B) escaneado en el club A: la barra A no conoce la llave.', contenido: c, firma: L.firma_caja_b1, barra: L.barra_club_b, esperado: no('llave_desconocida') })
}
{
  const c = base({ signing_key_id: L.firma_caja_b1.id, club_id: CLUB_B, cash_register_id: CAJA_B1, sale_id: '5a1e0000-0000-4000-8000-000000000018' })
  agregar({ nombre: 'firma_de_otro_club_cifrado_para_a', descripcion: 'Firmado por una caja del club B pero cifrado para la barra A: la llave de firma no es del club A.', contenido: c, firma: L.firma_caja_b1, barra: L.barra_club_a, esperado: no('llave_desconocida') })
}
{
  const c = base({ club_id: CLUB_B, sale_id: '5a1e0000-0000-4000-8000-000000000019' })
  agregar({ nombre: 'otro_club_en_contenido', descripcion: 'Firma valida de una caja del club A, pero el contenido dice club B.', contenido: c, firma: L.firma_caja_a1, barra: L.barra_club_a, esperado: no('otro_club') })
}
{
  const c = base({ cash_register_id: CAJA_A2, sale_id: '5a1e0000-0000-4000-8000-000000000020' })
  agregar({ nombre: 'caja_distinta', descripcion: 'La llave de la caja A1 firma un ticket que dice ser de la caja A2: una caja solo firma los suyos.', contenido: c, firma: L.firma_caja_a1, barra: L.barra_club_a, esperado: no('caja_distinta') })
}
{
  const c = base({ signing_key_id: L.barra_club_a.id, sale_id: '5a1e0000-0000-4000-8000-000000000021' })
  // Firma con un Ed25519 cuya semilla es el escalar de la llave de barra.
  agregar({ nombre: 'llave_cifrado_usada_como_firma', descripcion: 'El id de firma interno es el de la llave X25519 de barra: no es una llave de firma.', contenido: c, firma: L.firma_caja_a1, barra: L.barra_club_a, firmarCon: llaveEd25519(L.barra_club_a.semilla).privada, esperado: no('llave_desconocida') })
}
{
  const c = base({ sale_id: '5a1e0000-0000-4000-8000-000000000022' })
  const r = armar({ contenido: c, firma: L.firma_caja_a1, barra: L.barra_club_a, nombreEfimera: 'llave_firma_usada_como_cifrado', nombreNonce: 'llave_firma_usada_como_cifrado' })
  // Cambia el id de barra en claro (primeros 16 bytes) por el de una llave de firma.
  const sobre = Buffer.from(r.intermedios.sobre_hex, 'hex')
  uuidABytes(L.firma_caja_a1.id).copy(sobre, 0)
  vectores.push({
    nombre: 'llave_firma_usada_como_cifrado',
    descripcion: 'El id de llave de barra en claro es el de una llave Ed25519 de caja: no es una llave de cifrado.',
    ahora: AHORA,
    entrada: { contenido: c, llave_firma: 'firma_caja_a1', llave_barra: 'barra_club_a' },
    intermedios: { ...r.intermedios, qr_antes_de_alterar: r.qr },
    qr: PREFIJO + base45(sobre),
    reproducible: false,
    esperado: no('llave_desconocida'),
  })
}
{
  const c = base({ signing_key_id: 'eeeeeeee-0000-4000-8000-00000000000e', sale_id: '5a1e0000-0000-4000-8000-000000000023' })
  agregar({ nombre: 'llave_firma_desconocida', descripcion: 'El id de firma interno no esta en qr_keys.', contenido: c, firma: L.firma_caja_a1, barra: L.barra_club_a, esperado: no('llave_desconocida') })
}
{
  const c = base({ sale_id: '5a1e0000-0000-4000-8000-000000000024' })
  agregar({ nombre: 'version_desconocida', descripcion: 'Prefijo OT2. (version que esta barra no conoce).', contenido: c, firma: L.firma_caja_a1, barra: L.barra_club_a, mutarQr: (qr) => 'OT2.' + qr.slice(4), esperado: no('version') })
}
{
  const c = base({ sale_id: '5a1e0000-0000-4000-8000-000000000025' })
  agregar({ nombre: 'prefijo_invalido', descripcion: 'Prefijo en minusculas: no es un QR de Onticket.', contenido: c, firma: L.firma_caja_a1, barra: L.barra_club_a, mutarQr: (qr) => 'ot1.' + qr.slice(4), esperado: no('formato') })
}
{
  const c = base({ sale_id: '5a1e0000-0000-4000-8000-000000000026' })
  agregar({ nombre: 'qr_truncado_corto', descripcion: 'Solo los primeros 60 caracteres: no alcanza ni para la cabecera y la etiqueta.', contenido: c, firma: L.firma_caja_a1, barra: L.barra_club_a, mutarQr: (qr) => qr.slice(0, 60), esperado: no('formato') })
}
{
  const c = base({ sale_id: '5a1e0000-0000-4000-8000-000000000027' })
  agregar({ nombre: 'qr_truncado_dos_bytes', descripcion: 'Al sobre le faltan los 2 ultimos bytes (etiqueta GCM incompleta) y se vuelve a codificar en Base45 valido: AES-GCM rechaza.', contenido: c, firma: L.firma_caja_a1, barra: L.barra_club_a, mutarQr: (_qr, sobre) => PREFIJO + base45(sobre.subarray(0, -2)), esperado: no('descifrado_fallido') })
}
{
  const c = base({ sale_id: '5a1e0000-0000-4000-8000-000000000028' })
  agregar({ nombre: 'qr_truncado_base45_invalido', descripcion: 'Le sobra un caracter a un grupo de Base45 (largo % 3 == 1).', contenido: c, firma: L.firma_caja_a1, barra: L.barra_club_a, mutarQr: (qr) => { const cuerpo45 = qr.slice(4); const cortado = cuerpo45.length % 3 === 0 ? cuerpo45.slice(0, -2) : cuerpo45.slice(0, -1); return PREFIJO + cortado }, esperado: no('formato') })
}
{
  const c = base({ sale_id: '5a1e0000-0000-4000-8000-000000000029' })
  agregar({ nombre: 'caracter_fuera_de_base45', descripcion: 'Un caracter en minuscula dentro del cuerpo: no es Base45.', contenido: c, firma: L.firma_caja_a1, barra: L.barra_club_a, mutarQr: (qr) => qr.slice(0, 10) + 'a' + qr.slice(11), esperado: no('formato') })
}
{
  const c = base({ sale_id: '5a1e0000-0000-4000-8000-000000000030' })
  agregar({ nombre: 'texto_plano_mal_formado', descripcion: 'Descifra y la firma cubre un byte de mas al final del cuerpo: el cuerpo no se consume exacto.', contenido: c, firma: L.firma_caja_a1, barra: L.barra_club_a, bytesExtra: Buffer.from([0x00]), esperado: no('formato') })
}
{
  const c = base({ sale_id: '5a1e0000-0000-4000-8000-000000000031', items: [{ product_id: PRODUCTOS[0], quantity: 1 }, { product_id: PRODUCTOS[0], quantity: 2 }] })
  agregar({ nombre: 'producto_repetido', descripcion: 'El mismo producto en dos lineas: la caja debe agruparlas (su codificador se niega a armarlo).', contenido: c, firma: L.firma_caja_a1, barra: L.barra_club_a, reproducible: false, esperado: no('formato') })
}
{
  const c = base({ sale_id: '5a1e0000-0000-4000-8000-000000000032' })
  agregar({ nombre: 'efimera_de_orden_bajo', descripcion: 'Llave efimera = 32 bytes en cero (punto de orden bajo): X25519 da cero y se rechaza.', contenido: c, firma: L.firma_caja_a1, barra: L.barra_club_a, efimeraPublicaForzada: Buffer.alloc(32), esperado: no('descifrado_fallido') })
}

// ---------------------------------------------------------------------
// Primitivas (para comprobar cada libreria por separado)
// ---------------------------------------------------------------------
function comprobarPrimitivas() {
  // RFC 8032, 7.1, TEST 1
  const ed = llaveEd25519(Buffer.from('9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60', 'hex'))
  const edFirma = crypto.sign(null, Buffer.alloc(0), ed.privada)
  // RFC 7748, 6.1
  const alice = llaveX25519(Buffer.from('77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a', 'hex'))
  const bob = llaveX25519(Buffer.from('5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb', 'hex'))
  const comp = crypto.diffieHellman({ privateKey: alice.privada, publicKey: publicaX25519(bob.publica) })
  // RFC 5869, A.1
  const okm = Buffer.from(crypto.hkdfSync('sha256', Buffer.alloc(22, 0x0b), Buffer.from('000102030405060708090a0b0c', 'hex'), Buffer.from('f0f1f2f3f4f5f6f7f8f9', 'hex'), 42))
  const p = {
    ed25519_rfc8032_test1: {
      semilla_hex: '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60',
      publica_hex: 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a',
      mensaje_hex: '',
      firma_hex: 'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b',
    },
    x25519_rfc7748_6_1: {
      privada_a_hex: '77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a',
      publica_a_hex: '8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a',
      privada_b_hex: '5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb',
      publica_b_hex: 'de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f',
      compartido_hex: '4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742',
    },
    hkdf_sha256_rfc5869_a1: {
      ikm_hex: '0b'.repeat(22),
      salt_hex: '000102030405060708090a0b0c',
      info_hex: 'f0f1f2f3f4f5f6f7f8f9',
      largo: 42,
      okm_hex: '3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865',
    },
    base45_rfc9285: [
      { bytes_ascii: 'AB', base45: 'BB8' },
      { bytes_ascii: 'Hello!!', base45: '%69 VD92EX0' },
      { bytes_ascii: 'base-45', base45: 'UJCLQE7W581' },
      { bytes_ascii: 'ietf!', base45: 'QED8WEX0' },
    ],
  }
  const igual = (a, b, que) => { if (a !== b) throw new Error(`Primitiva ${que}: ${a} != ${b}`) }
  igual(hex(ed.publica), p.ed25519_rfc8032_test1.publica_hex, 'Ed25519 publica')
  igual(hex(edFirma), p.ed25519_rfc8032_test1.firma_hex, 'Ed25519 firma')
  igual(hex(alice.publica), p.x25519_rfc7748_6_1.publica_a_hex, 'X25519 publica A')
  igual(hex(bob.publica), p.x25519_rfc7748_6_1.publica_b_hex, 'X25519 publica B')
  igual(hex(comp), p.x25519_rfc7748_6_1.compartido_hex, 'X25519 compartido')
  igual(hex(okm), p.hkdf_sha256_rfc5869_a1.okm_hex, 'HKDF')
  for (const v of p.base45_rfc9285) igual(base45(Buffer.from(v.bytes_ascii, 'ascii')), v.base45, `Base45 ${v.bytes_ascii}`)
  return p
}

// ---------------------------------------------------------------------
// Tabla de tamanos (FORMATO.md, seccion 6)
// ---------------------------------------------------------------------
function tamanos() {
  const filas = []
  for (const n of [1, 2, 3, 4, 6, 8, 12, 16, 24, 32]) {
    const bytes = 60 + 16 + 64 + (64 + 12 + 1 + 9 + 1 + 18 * n)
    const chars = PREFIJO.length + Math.floor(bytes / 2) * 3 + (bytes % 2) * 2
    const v = versionQr(chars)
    filas.push({ productos: n, ticket_9_caracteres: true, bytes_sobre: bytes, caracteres_qr: chars, version_qr_m: v, modulos: v ? 17 + 4 * v : null })
  }
  return filas
}

// ---------------------------------------------------------------------
// Salida
// ---------------------------------------------------------------------
const primitivas = comprobarPrimitivas()
const salida = {
  aviso: 'SOLO PRUEBA. Estas llaves privadas son publicas a proposito (estan en el repositorio). Nunca usarlas en Vault, en un posnet ni en una barra real.',
  formato: 'OT1',
  especificacion: 'qr/FORMATO.md',
  generador: 'node qr/generar-vectores.mjs',
  constantes: {
    prefijo: PREFIJO,
    etiqueta_firma_ascii: ETIQUETA_FIRMA.toString('ascii'),
    etiqueta_cifrado_ascii: ETIQUETA_CIFRADO.toString('ascii'),
    ventana_retiro_ms: VENTANA_RETIRO_MS,
    max_items: MAX_ITEMS,
    max_ticket_bytes: MAX_TICKET,
    max_total_centavos: MAX_TOTAL_CENTAVOS,
  },
  llaves: Object.values(LLAVES).map((k) => ({
    nombre: k.nombre,
    id: k.id,
    club_id: k.club_id,
    purpose: k.purpose,
    cash_register_id: k.cash_register_id,
    algorithm: k.algorithm,
    public_key: b64u(k.publica),
    private_key_solo_prueba: b64u(k.semilla),
    active: k.retired_at === null,
    retired_at: k.retired_at,
  })),
  barra: {
    descripcion: 'Lo que tiene una barra del club A: todas las llaves publicas de qr_keys de su club y las privadas de barra que le entrego pos-login.',
    club_id: CLUB_A,
    llaves_publicas: Object.values(LLAVES).filter((k) => k.club_id === CLUB_A).map((k) => k.id),
    llaves_privadas: Object.values(LLAVES).filter((k) => k.club_id === CLUB_A && k.purpose === 'bar_encryption').map((k) => k.id),
  },
  primitivas,
  tamanos: tamanos(),
  vectores,
}

const texto = JSON.stringify(salida, null, 2) + '\n'
if (process.argv.includes('--check')) {
  const actual = fs.existsSync(SALIDA) ? fs.readFileSync(SALIDA, 'utf8') : ''
  if (actual !== texto) {
    console.error('qr/vectores.json no coincide con el generador. Corre: node qr/generar-vectores.mjs')
    process.exit(1)
  }
  console.log(`qr/vectores.json al dia (${vectores.length} vectores).`)
} else {
  fs.writeFileSync(SALIDA, texto)
  console.log(`Escrito ${path.relative(process.cwd(), SALIDA)}: ${vectores.length} vectores.`)
  for (const v of vectores) {
    console.log(`  ${v.nombre.padEnd(42)} ${String(v.qr.length).padStart(5)} car.  ${v.esperado.ok ? 'ok' : v.esperado.motivo}`)
  }
  console.log('Tamanos (ticket de 9 caracteres):')
  for (const f of salida.tamanos) console.log(`  ${String(f.productos).padStart(2)} productos: ${f.bytes_sobre} bytes, ${f.caracteres_qr} car., version ${f.version_qr_m}-M (${f.modulos} modulos)`)
}
