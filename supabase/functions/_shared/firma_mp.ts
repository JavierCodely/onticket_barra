// Firma de los webhooks de Mercado Pago.
//
// Mercado Pago manda:
//   x-signature:  ts=<segundos>,v1=<hmac en hex>
//   x-request-id: <id del pedido>
//   ?data.id=<id del recurso>   (en la URL)
// y firma el texto  id:<data.id>;request-id:<x-request-id>;ts:<ts>;
// con HMAC-SHA256 y la clave secreta del webhook de la aplicacion. Si
// falta alguno de los valores, esa parte se omite del texto. data.id va en
// minusculas si es alfanumerico.
//
// La firma solo prueba que el aviso vino de Mercado Pago: el estado y el
// monto igual se LEEN de la API (nunca se usa el cuerpo del aviso).

export type DatosFirma = {
  xSignature: string | null
  xRequestId: string | null
  dataId: string | null
  secreto: string
}

export function manifiesto(dataId: string | null, requestId: string | null, ts: string): string {
  let m = ""
  if (dataId) m += `id:${dataId.toLowerCase()};`
  if (requestId) m += `request-id:${requestId};`
  m += `ts:${ts};`
  return m
}

export function partesFirma(xSignature: string): { ts: string; v1: string } | null {
  let ts: string | null = null
  let v1: string | null = null
  for (const parte of xSignature.split(",")) {
    const [k, ...resto] = parte.split("=")
    const v = resto.join("=").trim()
    if (k.trim() === "ts") ts = v
    else if (k.trim() === "v1") v1 = v
  }
  if (!ts || !/^\d{1,16}$/.test(ts) || !v1 || !/^[0-9a-f]{64}$/i.test(v1)) return null
  return { ts, v1: v1.toLowerCase() }
}

export async function hmacHex(secreto: string, mensaje: string): Promise<string> {
  const llave = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secreto),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  )
  const firma = new Uint8Array(await crypto.subtle.sign("HMAC", llave, new TextEncoder().encode(mensaje)))
  return [...firma].map((b) => b.toString(16).padStart(2, "0")).join("")
}

// Comparacion en tiempo constante (mismo largo: 64 caracteres hex).
function igualesSeguro(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return d === 0
}

export async function firmaValida(d: DatosFirma): Promise<boolean> {
  if (!d.xSignature || !d.secreto) return false
  const p = partesFirma(d.xSignature)
  if (!p) return false
  const esperada = await hmacHex(d.secreto, manifiesto(d.dataId, d.xRequestId, p.ts))
  return igualesSeguro(esperada, p.v1)
}
