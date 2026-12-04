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
): Promise<{ id: string; nombre: string } | null> {
  const f = await base.transaccion((tx) =>
    tx.consulta(
      `SELECT id, name
         FROM public.cash_registers
        WHERE id = $1 AND club_id = $2 AND active AND deleted_at IS NULL`,
      [cajaId, clubId],
    )
  )
  return f.length ? { id: String(f[0].id), nombre: String(f[0].name) } : null
}
