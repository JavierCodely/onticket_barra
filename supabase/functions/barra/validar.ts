// Pedidos que acepta la Edge Function barra. Reglas puras: se prueban sin
// red ni base.
export const ACCIONES = [
  "contexto",
  "retirar",
  "items",
  "sustituir",
  "stock",
  "recargar",
  "recargas",
  "historial",
] as const
export type Accion = (typeof ACCIONES)[number]

const REGEX_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const esUuid = (v: unknown): v is string => typeof v === "string" && REGEX_UUID.test(v)
const esObjeto = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v)

export type Pedido =
  | { accion: "contexto" }
  | { accion: "retirar" | "sustituir" | "recargar"; id: string; datos: Record<string, unknown> }
  | { accion: "items"; sale_id: string }
  | { accion: "stock"; deposito_id: string | null }
  | { accion: "recargas" | "historial"; limite: number }

export const MAX_LIMITE = 500

export function validarPedido(cuerpo: unknown): { ok: true; pedido: Pedido } | { ok: false; error: string } {
  if (!esObjeto(cuerpo)) return { ok: false, error: "El cuerpo tiene que ser un objeto." }
  const accion = cuerpo.accion
  if (typeof accion !== "string" || !(ACCIONES as readonly string[]).includes(accion)) {
    return { ok: false, error: "Accion desconocida." }
  }
  switch (accion as Accion) {
    case "contexto":
      return { ok: true, pedido: { accion: "contexto" } }
    case "retirar":
    case "sustituir":
    case "recargar": {
      if (!esUuid(cuerpo.id)) return { ok: false, error: "Falta el id (UUID generado en el aparato)." }
      if (!esObjeto(cuerpo.datos)) return { ok: false, error: "Faltan los datos." }
      if (accion === "retirar" && !esUuid(cuerpo.datos.sale_id)) return { ok: false, error: "Falta la venta." }
      return { ok: true, pedido: { accion: accion as "retirar", id: cuerpo.id, datos: cuerpo.datos } }
    }
    case "items":
      if (!esUuid(cuerpo.sale_id)) return { ok: false, error: "Falta la venta." }
      return { ok: true, pedido: { accion: "items", sale_id: cuerpo.sale_id } }
    case "stock": {
      const d = cuerpo.deposito_id ?? null
      if (d !== null && !esUuid(d)) return { ok: false, error: "Deposito invalido." }
      return { ok: true, pedido: { accion: "stock", deposito_id: d } }
    }
    case "recargas":
    case "historial": {
      const l = cuerpo.limite ?? 100
      if (typeof l !== "number" || !Number.isInteger(l) || l < 1 || l > MAX_LIMITE) {
        return { ok: false, error: `El limite va de 1 a ${MAX_LIMITE}.` }
      }
      return { ok: true, pedido: { accion: accion as "recargas", limite: l } }
    }
  }
}
