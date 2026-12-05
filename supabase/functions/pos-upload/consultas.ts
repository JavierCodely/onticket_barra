// SQL de pos-upload (ademas de aplicar.ts). Se prueba contra Postgres real
// en supabase/functions/integracion_test.ts.
import type { Base } from "../_shared/db.ts"

// Rol actual de la persona en el club, aunque este inactiva o dada de
// baja: una venta ya cobrada no se pierde (regla 15).
export async function rolActual(base: Base, userId: string, clubId: string): Promise<string | null> {
  const filas = await base.transaccion((tx) =>
    tx.consulta("SELECT role FROM public.users WHERE id = $1 AND club_id = $2", [userId, clubId])
  )
  return filas.length === 0 ? null : String(filas[0].role)
}
