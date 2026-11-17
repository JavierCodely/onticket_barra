// Base45 (RFC 9285). El QR usa Base45 porque todos sus caracteres estan en
// el modo alfanumerico del QR (5,5 bits por caracter): el mismo contenido
// entra en un QR mas chico que con base64 en modo byte (qr/FORMATO.md, 2).
import type { Bytes } from "./bytes"

export const ALFABETO_BASE45 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:"

export function codificarBase45(b: Uint8Array): string {
  let s = ""
  let i = 0
  for (; i + 1 < b.length; i += 2) {
    let n = b[i] * 256 + b[i + 1]
    const c = n % 45
    n = (n - c) / 45
    const d = n % 45
    const e = (n - d) / 45
    s += ALFABETO_BASE45[c] + ALFABETO_BASE45[d] + ALFABETO_BASE45[e]
  }
  if (i < b.length) {
    const n = b[i]
    s += ALFABETO_BASE45[n % 45] + ALFABETO_BASE45[Math.floor(n / 45)]
  }
  return s
}

// Devuelve null si el texto no es Base45 valido (caracter fuera del
// alfabeto, largo % 3 == 1, o un grupo que se pasa de 65535 / 255).
export function decodificarBase45(texto: string): Bytes | null {
  if (texto.length % 3 === 1) return null
  const valores: number[] = []
  for (const ch of texto) {
    const v = ALFABETO_BASE45.indexOf(ch)
    if (v < 0) return null
    valores.push(v)
  }
  const completos = Math.floor(valores.length / 3)
  const out = new Uint8Array(completos * 2 + (valores.length % 3 === 2 ? 1 : 0))
  let o = 0
  for (let g = 0; g < completos; g++) {
    const n = valores[g * 3] + valores[g * 3 + 1] * 45 + valores[g * 3 + 2] * 2025
    if (n > 0xffff) return null
    out[o++] = n >> 8
    out[o++] = n & 0xff
  }
  if (valores.length % 3 === 2) {
    const n = valores[completos * 3] + valores[completos * 3 + 1] * 45
    if (n > 0xff) return null
    out[o] = n
  }
  return out
}
