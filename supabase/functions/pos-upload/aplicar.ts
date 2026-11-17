// Aplica un lote de operaciones del posnet o de la PWA de barra.
//
// Todo el lote va en una transaccion; cada operacion en su SAVEPOINT
// (tx.subtransaccion):
//   * Insertada o repetida (ON CONFLICT (id) DO NOTHING): sigue.
//   * Error de negocio: se deshace solo esa operacion, se anota en
//     sync_errors y el lote sigue (regla 15: nunca trabar la cola).
//   * Falta el padre (23503, p. ej. un item antes que su venta): se
//     deshace TODO el lote y se pide reintentar (503), anotando el
//     intento. Pasados 30 minutos o 20 intentos, la operacion queda en
//     sync_errors y el lote sigue sin ella.
//   * Cualquier otro error (red, base caida): se propaga -> 5xx.
import { type Base, codigoError, type Tx } from "../_shared/db.ts"
import {
  clasificarError,
  COLUMNAS,
  type Contexto,
  type Operacion,
  prepararFila,
  seAgotoLaEspera,
} from "./validar.ts"

export type Resumen = { estado: "ok"; aplicadas: number; repetidas: number; con_error: number }
export type Reintento = { estado: "reintentar"; tabla: string; id: string }
export type Resultado = Resumen | Reintento

// Lo que se guarda de cada operacion en sync_errors (un aparato no llena
// la base con payloads enormes).
export const MAX_PAYLOAD = 2_000

function ident(nombre: string): string {
  if (!/^[a-z_]+$/.test(nombre)) throw new Error("identificador invalido")
  return `"${nombre}"`
}

// INSERT armado solo con nombres de COLUMNAS (constantes); los valores
// van en un unico parametro jsonb que Postgres convierte a cada tipo.
export function sqlInsert(tabla: string, columnas: string[]): string {
  if (!(tabla in COLUMNAS)) throw new Error("tabla no permitida")
  const cols = columnas.map(ident).join(", ")
  return `INSERT INTO public.${ident(tabla)} (${cols}) ` +
    `SELECT ${cols} FROM jsonb_populate_record(NULL::public.${ident(tabla)}, $1::text::jsonb) ` +
    `ON CONFLICT (id) DO NOTHING RETURNING id`
}

function payload(op: Operacion): string {
  const texto = JSON.stringify(op.datos)
  return texto.length <= MAX_PAYLOAD ? texto : JSON.stringify({ truncado: true, largo: texto.length })
}

function mensajeDe(e: unknown): string {
  return e instanceof Error ? e.message.slice(0, 1000) : String(e).slice(0, 1000)
}

async function anotarError(tx: Tx, ctx: Contexto, op: Operacion, codigo: string, mensaje: string): Promise<void> {
  await tx.consulta(
    `INSERT INTO public.sync_errors (club_id, user_id, table_name, row_id, operation, error_code, error_message, payload)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::text::jsonb)`,
    [ctx.clubId, ctx.userId, op.tabla.slice(0, 100), op.id.slice(0, 100), op.op, codigo, mensaje, payload(op)],
  )
}

async function esperaPadre(tx: Tx, ctx: Contexto, op: Operacion) {
  const filas = await tx.consulta(
    `SELECT id, attempts, created_at FROM public.sync_errors
      WHERE club_id = $1 AND table_name = $2 AND row_id = $3 AND error_code = '23503' AND resolved_at IS NULL
      ORDER BY created_at LIMIT 1`,
    [ctx.clubId, op.tabla, op.id],
  )
  if (filas.length === 0) return null
  return { id: String(filas[0].id), intentos: Number(filas[0].attempts), desde: new Date(filas[0].created_at as string) }
}

export async function aplicarLote(tx: Tx, ctx: Contexto, ops: Operacion[], ahora: Date): Promise<Resultado> {
  const resumen: Resumen = { estado: "ok", aplicadas: 0, repetidas: 0, con_error: 0 }

  for (const op of ops) {
    const preparada = prepararFila(op, ctx)
    if (!preparada.ok) {
      await anotarError(tx, ctx, op, preparada.codigo, preparada.mensaje)
      resumen.con_error++
      continue
    }

    try {
      const filas = await tx.subtransaccion((s) =>
        s.consulta(sqlInsert(op.tabla, preparada.columnas), [JSON.stringify(preparada.fila)])
      )
      if (filas.length > 0) resumen.aplicadas++
      else resumen.repetidas++
    } catch (e) {
      // subtransaccion ya deshizo solo esta operacion.
      const codigo = codigoError(e)
      const clase = clasificarError(codigo)
      if (clase === "transitorio") throw e
      if (clase === "falta_padre") {
        const espera = await esperaPadre(tx, ctx, op)
        if (!espera || !seAgotoLaEspera(espera.desde, espera.intentos + 1, ahora)) {
          return { estado: "reintentar", tabla: op.tabla, id: op.id }
        }
        await tx.consulta(
          `UPDATE public.sync_errors SET attempts = attempts + 1, error_message = $2 WHERE id = $1`,
          [espera.id, `Descartada: el padre no llego tras ${espera.intentos + 1} intentos. ${mensajeDe(e)}`.slice(0, 1000)],
        )
        resumen.con_error++
        continue
      }
      await anotarError(tx, ctx, op, codigo ?? "desconocido", mensajeDe(e))
      resumen.con_error++
    }
  }
  return resumen
}

// Anota (o suma) un intento de una operacion que espera a su padre. Va en
// su propia transaccion porque la del lote se deshizo.
export async function anotarEsperaPadre(tx: Tx, ctx: Contexto, op: Operacion): Promise<void> {
  const existente = await esperaPadre(tx, ctx, op)
  if (existente) {
    await tx.consulta("UPDATE public.sync_errors SET attempts = attempts + 1 WHERE id = $1", [existente.id])
    return
  }
  await anotarError(tx, ctx, op, "23503", "Todavia no llego el registro padre: se reintenta")
}

class PedidoDeReintento extends Error {
  constructor(readonly resultado: Reintento) {
    super("reintentar")
  }
}

export async function procesarLote(base: Base, ctx: Contexto, ops: Operacion[], ahora: Date): Promise<Resultado> {
  try {
    return await base.transaccion(async (tx) => {
      const r = await aplicarLote(tx, ctx, ops, ahora)
      // Lanzar deshace la transaccion entera: nada del lote queda a medias.
      if (r.estado === "reintentar") throw new PedidoDeReintento(r)
      return r
    })
  } catch (e) {
    if (!(e instanceof PedidoDeReintento)) throw e
    const op = ops.find((o) => o.tabla === e.resultado.tabla && o.id === e.resultado.id) as Operacion
    await base.transaccion((tx) => anotarEsperaPadre(tx, ctx, op))
    return e.resultado
  }
}
