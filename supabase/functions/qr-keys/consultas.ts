// SQL de qr-keys. Se prueba contra Postgres real en
// supabase/functions/integracion_test.ts.
import type { Base } from "../_shared/db.ts"
import type { ParDeLlaves, PropositoLlave } from "../_shared/llaves_qr.ts"
import type { Actor, Instalada } from "./handler.ts"

export async function cajasActivas(base: Base, clubId: string): Promise<string[]> {
  const filas = await base.transaccion((tx) =>
    tx.consulta(
      "SELECT id FROM public.cash_registers WHERE club_id = $1 AND active AND deleted_at IS NULL ORDER BY name",
      [clubId],
    )
  )
  return filas.map((f) => String(f.id))
}

export function instalar(
  base: Base,
  clubId: string,
  proposito: PropositoLlave,
  cajaId: string | null,
  par: ParDeLlaves,
  rotar: boolean,
  actor: Actor,
): Promise<Instalada> {
  return base.transaccion(async (tx) => {
    const [f] = await tx.consulta(
      "SELECT key_id, created FROM private.qr_key_install($1, $2, $3, $4, $5, $6, $7, $8)",
      [clubId, proposito, cajaId, par.publica, par.privada, rotar, actor.actor_type, actor.actor_id],
    )
    return { key_id: String(f.key_id), created: f.created === true }
  })
}
