// Validacion del pedido de qr-keys.
//   asegurar: crea las llaves que falten (la de barra del club y la de
//             firma de cada caja activa). No toca las que ya hay.
//   rotar:    retira las vigentes y crea nuevas. Las retiradas siguen
//             leyendo tickets impresos (regla 46).

export type Accion = "asegurar" | "rotar"
export type Pedido = { club_id: string; accion: Accion }

export type ResultadoValidacion =
  | { ok: true; pedido: Pedido }
  | { ok: false; errores: Record<string, string> }

const REGEX_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function validarPedido(cuerpo: unknown): ResultadoValidacion {
  if (typeof cuerpo !== "object" || cuerpo === null || Array.isArray(cuerpo)) {
    return { ok: false, errores: { body: "El cuerpo debe ser un objeto JSON." } }
  }
  const c = cuerpo as Record<string, unknown>
  const errores: Record<string, string> = {}
  const club_id = typeof c.club_id === "string" ? c.club_id.trim() : ""
  const accion = c.accion
  if (!REGEX_UUID.test(club_id)) errores.club_id = "club_id invalido."
  if (accion !== "asegurar" && accion !== "rotar") errores.accion = "accion: asegurar o rotar."
  if (Object.keys(errores).length > 0) return { ok: false, errores }
  return { ok: true, pedido: { club_id, accion: accion as Accion } }
}
