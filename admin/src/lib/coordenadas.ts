// Coordenadas del local para la sucursal de Mercado Pago. Acepta lo que copia
// Google Maps ("-26.021917, -54.606702"), con coma decimal ("-26,02 -54,60")
// o pegado sin espacio ("-26.02,-54.60"). null si no son dos numeros.
export function leerCoordenadas(texto: string): { latitud: number; longitud: number } | null {
  const t = texto.trim().replace(/^\(|\)$/g, "").trim()
  if (!t) return null
  let partes = t.split(/\s*;\s*|,\s+|\s+/).filter(Boolean)
  if (partes.length === 1 && (t.match(/,/g) ?? []).length === 1) partes = t.split(",")
  if (partes.length !== 2) return null
  const numeros = partes.map((p) =>
    /^-?\d{1,3}([.,]\d{1,15})?$/.test(p.trim()) ? Number(p.trim().replace(",", ".")) : NaN,
  )
  if (numeros.some((n) => !Number.isFinite(n))) return null
  return { latitud: numeros[0], longitud: numeros[1] }
}

// Argentina, aproximado: si no cae aca, casi seguro se invirtieron o falta el
// signo menos. El servidor lo vuelve a controlar (mp-cuenta).
export function enArgentina(c: { latitud: number; longitud: number }): boolean {
  return c.latitud >= -56 && c.latitud <= -21 && c.longitud >= -74 && c.longitud <= -53
}

export function textoCoordenadas(c: { latitud: number; longitud: number }): string {
  return `${c.latitud.toFixed(6)}, ${c.longitud.toFixed(6)}`
}

// Una Public Key de Mercado Pago es APP_USR- (o TEST-) + un uuid; el Access
// Token es mas largo y con otro formato. Se confunden seguido.
export function pareceClavePublica(texto: string): boolean {
  return /^(APP_USR|TEST)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(texto.trim())
}
