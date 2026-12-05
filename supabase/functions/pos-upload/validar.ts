// Reglas puras de pos-upload (CLAUDE.md, reglas 13 a 15 y 42; seccion 5).
//
// * Cada rol sube solo sus tablas: la caja sus ventas, la barra sus
//   retiros y sustituciones. Solo INSERT (op PUT).
// * De cada fila se toman solo las columnas que el aparato puede decidir.
//   club_id y quien lo hizo salen del JWT, nunca del cuerpo: si se
//   aceptaran, un posnet adulterado atribuiria una venta a otra persona.
//   Lo que calcula el servidor (received_at, status, is_rrpp,
//   is_duplicate, diferencias de la sustitucion) tampoco se acepta.

export type Rol = "cashier" | "cashier_rrpp" | "bartender"

export type Operacion = {
  op: "PUT" | "PATCH" | "DELETE"
  tabla: string
  id: string
  datos: Record<string, unknown>
}

export type Contexto = {
  clubId: string
  userId: string
  rol: Rol
  // Barra del bartender (claim location_id del JWT).
  locationId: string | null
  // Caja del cajero o Caja RRPP (claim cash_register_id del JWT). Se sella
  // en la venta y el turno para controlar la caja que dice el aparato.
  cashRegisterId: string | null
}

export const MAX_OPERACIONES = 1000

const REGEX_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Columnas que el aparato decide, por tabla.
export const COLUMNAS: Record<string, readonly string[]> = {
  cash_shifts: ["id", "cash_register_id", "opened_at"],
  sales: ["id", "cash_register_id", "cash_shift_id", "ticket_number", "total", "created_at_device", "night_id"],
  sale_items: [
    "id", "sale_id", "product_id", "product_name", "quantity", "unit_price", "unit_cost", "line_total",
    "promotion_id", "promotion_name", "discount_amount", "rrpp_kind", "rrpp_value", "rrpp_reason",
  ],
  sale_payments: ["id", "sale_id", "method", "amount"],
  sale_taxes: [
    "id", "sale_id", "tax_id", "tax_name", "kind", "percentage", "fixed_amount", "applies_to_methods",
    "taxable_ratio", "amount",
  ],
  bar_redemptions: [
    "id", "sale_id", "qr_cash_register_id", "qr_ticket_number", "qr_total", "qr_created_at", "qr_items",
    "qr_key_id", "sale_known_at_scan", "occurred_at",
  ],
  sale_item_substitutions: [
    "id", "sale_id", "sale_item_id", "quantity", "reason", "settlement", "original_product_id",
    "original_product_name", "original_unit_price", "original_unit_cost", "substitute_product_id",
    "substitute_product_name", "substitute_unit_price", "substitute_unit_cost", "component_product_id", "occurred_at",
  ],
  // Recarga (deposito -> barra) o devolucion (barra -> deposito) del
  // bartender (archivo 28). Noche, saldo del origen y hora los pone la base.
  bar_stock_transfers: ["id", "storage_location_id", "product_id", "direction", "quantity", "occurred_at"],
}

// Tablas que sube cada rol (seccion 3 bis: la barra ya no vende).
export const TABLAS_POR_ROL: Record<Rol, readonly string[]> = {
  cashier: ["cash_shifts", "sales", "sale_items", "sale_payments", "sale_taxes"],
  cashier_rrpp: ["cash_shifts", "sales", "sale_items", "sale_payments", "sale_taxes"],
  bartender: ["bar_redemptions", "sale_item_substitutions", "bar_stock_transfers"],
}

// Columnas jsonb: desde SQLite llegan como texto JSON.
const COLUMNAS_JSON: Record<string, readonly string[]> = { bar_redemptions: ["qr_items"] }

export type LoteValido = { ok: true; operaciones: Operacion[] } | { ok: false; error: string }

// El formato del lote. Un lote mal armado es un error de la app (no de
// negocio): 400, para que se note en desarrollo.
export function validarLote(cuerpo: unknown): LoteValido {
  if (typeof cuerpo !== "object" || cuerpo === null || Array.isArray(cuerpo)) {
    return { ok: false, error: "El cuerpo debe ser un objeto JSON." }
  }
  const ops = (cuerpo as Record<string, unknown>).operaciones
  if (!Array.isArray(ops)) return { ok: false, error: "Falta la lista operaciones." }
  if (ops.length > MAX_OPERACIONES) return { ok: false, error: `Como mucho ${MAX_OPERACIONES} operaciones por lote.` }
  const operaciones: Operacion[] = []
  for (const [i, o] of ops.entries()) {
    if (typeof o !== "object" || o === null || Array.isArray(o)) return { ok: false, error: `Operacion ${i}: no es un objeto.` }
    const r = o as Record<string, unknown>
    if (r.op !== "PUT" && r.op !== "PATCH" && r.op !== "DELETE") return { ok: false, error: `Operacion ${i}: op invalida.` }
    if (typeof r.tabla !== "string" || r.tabla === "") return { ok: false, error: `Operacion ${i}: falta la tabla.` }
    if (typeof r.id !== "string" || r.id === "") return { ok: false, error: `Operacion ${i}: falta el id.` }
    const datos = r.datos ?? {}
    if (typeof datos !== "object" || datos === null || Array.isArray(datos)) {
      return { ok: false, error: `Operacion ${i}: datos no es un objeto.` }
    }
    operaciones.push({ op: r.op, tabla: r.tabla, id: r.id, datos: datos as Record<string, unknown> })
  }
  return { ok: true, operaciones }
}

export type FilaPreparada =
  | { ok: true; fila: Record<string, unknown>; columnas: string[] }
  | { ok: false; codigo: string; mensaje: string }

// Decide si la operacion se puede aplicar y arma la fila a insertar.
export function prepararFila(op: Operacion, ctx: Contexto): FilaPreparada {
  if (op.op !== "PUT") {
    return { ok: false, codigo: "op_no_permitida", mensaje: `El aparato solo inserta: ${op.op} ignorado` }
  }
  if (!TABLAS_POR_ROL[ctx.rol].includes(op.tabla)) {
    return { ok: false, codigo: "tabla_no_permitida", mensaje: `El rol ${ctx.rol} no sube ${op.tabla}` }
  }
  if (!REGEX_UUID.test(op.id)) return { ok: false, codigo: "id_invalido", mensaje: "El id no es un UUID" }

  const fila: Record<string, unknown> = {}
  for (const columna of COLUMNAS[op.tabla]) {
    if (columna in op.datos && op.datos[columna] !== undefined) fila[columna] = op.datos[columna]
  }
  for (const columna of COLUMNAS_JSON[op.tabla] ?? []) {
    if (typeof fila[columna] === "string") {
      try {
        fila[columna] = JSON.parse(fila[columna] as string)
      } catch {
        // Queda como texto: la base lo rechaza y va a sync_errors.
      }
    }
  }
  fila.id = op.id
  fila.club_id = ctx.clubId

  switch (op.tabla) {
    case "cash_shifts":
      fila.opened_by_user_id = ctx.userId
      fila.token_cash_register_id = ctx.cashRegisterId
      break
    case "sales":
      fila.cashier_user_id = ctx.userId
      fila.token_cash_register_id = ctx.cashRegisterId
      break
    case "bar_redemptions":
    case "sale_item_substitutions":
    case "bar_stock_transfers":
      if (!ctx.locationId) return { ok: false, codigo: "sin_barra", mensaje: "El token no trae la barra" }
      fila.location_id = ctx.locationId
      if (op.tabla === "bar_redemptions") fila.scanned_by_user_id = ctx.userId
      else if (op.tabla === "sale_item_substitutions") fila.authorized_by_user_id = ctx.userId
      else fila.user_id = ctx.userId
      break
  }
  return { ok: true, fila, columnas: Object.keys(fila) }
}

export type ClaseError = "falta_padre" | "negocio" | "transitorio"

// Clasificacion de errores de Postgres (CLAUDE.md, seccion 5).
//   23503 -> todavia no llego el padre: reintentar (con limite).
//   resto de la clase 23, la clase 22 (dato mal formado), P0001 (RAISE
//   sin codigo) y la clase 54 (un valor que pasa un limite): fallan igual
//   en cada intento -> regla de negocio: a sync_errors y 2xx, para no
//   trabar la cola (regla 15).
//   cualquier otro (red, base caida, conflicto de concurrencia, permisos
//   mal configurados) -> 5xx y reintento: se arregla solo o lo arreglamos
//   nosotros, y la operacion no se pierde.
export function clasificarError(codigo: string | null): ClaseError {
  if (codigo === "23503") return "falta_padre"
  if (codigo && (codigo.startsWith("23") || codigo.startsWith("22") || codigo.startsWith("54") || codigo === "P0001")) {
    return "negocio"
  }
  return "transitorio"
}

// Cuanto se espera a un padre que no llega antes de dejar la fila en
// sync_errors y seguir (hora del servidor, no del aparato: regla 19).
export const ESPERA_PADRE_MS = 30 * 60 * 1000
export const MAX_REINTENTOS_PADRE = 20

export function seAgotoLaEspera(primerIntento: Date, intentos: number, ahora: Date): boolean {
  return intentos >= MAX_REINTENTOS_PADRE || ahora.getTime() - primerIntento.getTime() >= ESPERA_PADRE_MS
}
