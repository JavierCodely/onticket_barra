// SQL de pos-login. Se prueba contra Postgres real en
// supabase/functions/integracion_test.ts.
import type { Base } from "../_shared/db.ts"
import type { ParDeLlaves, PropositoLlave } from "../_shared/llaves_qr.ts"
import type { LlavePrivada, Persona } from "./handler.ts"

// Persona del posnet por club (slug) y usuario, con su asignacion vigente
// (caja activa o barra activa). Nunca devuelve failed_attempts.
export function buscarPersona(base: Base, club: string, usuario: string): Promise<Persona | null> {
  return base.transaccion(async (tx) => {
    const filas = await tx.consulta(
      `SELECT u.id, u.club_id, c.name AS club_name, u.full_name, u.role, u.active, u.pin_hash, u.locked_until,
              (SELECT a.cash_register_id FROM public.staff_assignments a
                 JOIN public.cash_registers r ON r.id = a.cash_register_id AND r.club_id = a.club_id
                WHERE a.user_id = u.id AND a.club_id = u.club_id AND r.active AND r.deleted_at IS NULL) AS cash_register_id,
              (SELECT a.location_id FROM public.staff_assignments a
                 JOIN public.inventory_locations l ON l.id = a.location_id AND l.club_id = a.club_id
                WHERE a.user_id = u.id AND a.club_id = u.club_id AND l.kind = 'bar'
                  AND l.active AND l.deleted_at IS NULL) AS location_id
         FROM public.users u
         JOIN public.clubs c ON c.id = u.club_id
        WHERE c.slug = $1 AND c.active AND c.deleted_at IS NULL
          AND u.username = $2 AND u.deleted_at IS NULL`,
      [club, usuario],
    )
    if (filas.length === 0) return null
    const f = filas[0]
    return {
      id: String(f.id),
      club_id: String(f.club_id),
      club_name: String(f.club_name),
      full_name: String(f.full_name),
      role: String(f.role),
      active: f.active === true,
      pin_hash: f.pin_hash === null ? null : String(f.pin_hash),
      locked_until: f.locked_until === null ? null : new Date(f.locked_until as string),
      cash_register_id: f.cash_register_id === null ? null : String(f.cash_register_id),
      location_id: f.location_id === null ? null : String(f.location_id),
    }
  })
}

// Reserva un intento ANTES de comparar el PIN (cuenta como fallo hasta que
// acierte). Devuelve el bloqueo vigente; null = puede comparar.
export function reservarIntento(base: Base, userId: string): Promise<Date | null> {
  return base.transaccion(async (tx) => {
    const [f] = await tx.consulta("SELECT private.pos_login_reserve($1) AS hasta", [userId])
    return f.hasta === null ? null : new Date(f.hasta as string)
  })
}

export function registrarIntento(base: Base, userId: string, acierto: boolean): Promise<Date | null> {
  return base.transaccion(async (tx) => {
    const [f] = await tx.consulta("SELECT private.pos_login_attempt($1, $2) AS hasta", [userId, acierto])
    return f.hasta === null ? null : new Date(f.hasta as string)
  })
}

// Crea la llave que falte, sin rotar. Si ya hay una vigente no genera nada;
// si dos logins llegan a la vez, qr_key_install se queda con una sola.
export async function asegurarLlave(
  base: Base,
  generar: (p: PropositoLlave) => Promise<ParDeLlaves>,
  clubId: string,
  proposito: PropositoLlave,
  cajaId: string | null,
  actorUserId: string,
): Promise<void> {
  const existe = await base.transaccion((tx) =>
    tx.consulta(
      `SELECT 1 FROM public.qr_keys WHERE club_id = $1 AND purpose = $2 AND active
          AND cash_register_id IS NOT DISTINCT FROM $3::uuid`,
      [clubId, proposito, cajaId],
    )
  )
  if (existe.length > 0) return
  const par = await generar(proposito)
  await base.transaccion((tx) =>
    tx.consulta("SELECT * FROM private.qr_key_install($1, $2, $3, $4, $5, false, 'user', $6)", [
      clubId,
      proposito,
      cajaId,
      par.publica,
      par.privada,
      actorUserId,
    ])
  )
}

export function llavesPrivadas(base: Base, clubId: string, userId: string): Promise<LlavePrivada[]> {
  return base.transaccion(async (tx) => {
    const filas = await tx.consulta(
      "SELECT key_id, purpose, algorithm, cash_register_id, private_key, active FROM private.qr_private_keys_for($1, $2)",
      [clubId, userId],
    )
    return filas.map((f) => ({
      key_id: String(f.key_id),
      purpose: f.purpose as LlavePrivada["purpose"],
      algorithm: f.algorithm as LlavePrivada["algorithm"],
      cash_register_id: f.cash_register_id === null ? null : String(f.cash_register_id),
      private_key: String(f.private_key),
      active: f.active === true,
    }))
  })
}
