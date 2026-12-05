// SQL de mp-cuenta (archivo 29): los secretos van a Vault por
// private.mp_account_install; nunca a una tabla ni a la auditoria.
import type { Base } from "../_shared/db.ts"

export type Actor = { tipo: "platform_admin" | "user"; id: string }

// Quien llama, si gestiona el club: administrador que lo creo o encargado activo.
export async function actorDe(base: Base, authUserId: string, clubId: string): Promise<Actor | null> {
  const f = await base.transaccion((tx) =>
    tx.consulta(
      `SELECT 'platform_admin' AS tipo, pa.id
         FROM public.platform_admins pa
         JOIN public.clubs c ON c.created_by_admin_id = pa.id AND c.id = $2 AND c.deleted_at IS NULL
        WHERE pa.auth_user_id = $1 AND pa.active AND pa.deleted_at IS NULL
       UNION ALL
       SELECT 'user', u.id
         FROM public.users u
        WHERE u.auth_user_id = $1 AND u.club_id = $2 AND u.role = 'club_admin' AND u.active AND u.deleted_at IS NULL
       LIMIT 1`,
      [authUserId, clubId],
    )
  )
  return f.length ? { tipo: f[0].tipo as Actor["tipo"], id: String(f[0].id) } : null
}

export async function instalar(
  base: Base,
  clubId: string,
  cuenta: { collectorId: string; nickname: string | null; liveMode: boolean },
  accessToken: string,
  secretoWebhook: string,
  actor: Actor,
): Promise<string> {
  const f = await base.transaccion((tx) =>
    tx.consulta("SELECT private.mp_account_install($1, $2, $3, $4, $5, $6, $7, $8) AS id", [
      clubId,
      cuenta.collectorId,
      cuenta.nickname,
      cuenta.liveMode,
      accessToken,
      secretoWebhook,
      actor.tipo,
      actor.id,
    ])
  )
  return String(f[0].id)
}

export async function desconectar(base: Base, clubId: string, actor: Actor): Promise<boolean> {
  const f = await base.transaccion((tx) =>
    tx.consulta("SELECT private.mp_account_disconnect($1, $2, $3) AS ok", [clubId, actor.tipo, actor.id])
  )
  return Boolean(f[0].ok)
}

// Caja activa del club, para crearle su caja de Mercado Pago (accion crear_caja).
export async function cajaDelClub(
  base: Base,
  clubId: string,
  cajaId: string,
): Promise<{ id: string; nombre: string; club: string } | null> {
  const f = await base.transaccion((tx) =>
    tx.consulta(
      `SELECT r.id, r.name, c.name AS club
         FROM public.cash_registers r
         JOIN public.clubs c ON c.id = r.club_id
        WHERE r.id = $1 AND r.club_id = $2 AND r.active AND r.deleted_at IS NULL`,
      [cajaId, clubId],
    )
  )
  return f.length ? { id: String(f[0].id), nombre: String(f[0].name), club: String(f[0].club) } : null
}

// El codigo de Mercado Pago ya lo tiene guardado otra caja (de cualquier club,
// tambien dada de baja): asi dos cajas nunca comparten la caja de Mercado
// Pago aunque sus nombres se escriban igual. Solo devuelve si/no.
export async function codigoDeOtraCaja(base: Base, codigo: string, cajaId: string): Promise<boolean> {
  const f = await base.transaccion((tx) =>
    tx.consulta(
      `SELECT 1 FROM public.cash_registers WHERE mp_external_pos_id = $1 AND id <> $2 LIMIT 1`,
      [codigo, cajaId],
    )
  )
  return f.length > 0
}
