// Entrar (o renovar) en modo Barra: pos-login, importar las llaves de
// barra como CryptoKey NO extraible y guardar todo en el aparato.
import { importarPrivadaBarra } from "@/lib/qr"
import type { AlmacenBarra } from "./almacen"
import { loginBarra, type ConfigLogin, type PedidoLoginBarra, type SesionBarra } from "./sesion"

export type SesionAbierta = { sesion: SesionBarra; llaves: Map<string, CryptoKey> }

export type ResultadoEntrar = { ok: true; abierta: SesionAbierta } | { ok: false; error: string }

export const MENSAJE_OTRA_PERSONA =
  "Entró otra persona. Para cambiar de bartender, primero tocá Salir (así los retiros quedan a nombre de quien los hizo)."

export async function entrarBarra(
  config: ConfigLogin,
  almacen: AlmacenBarra,
  pedido: PedidoLoginBarra,
  // Al renovar: la sesion actual. Tiene que ser la misma persona y barra.
  actual?: SesionBarra,
): Promise<ResultadoEntrar> {
  const r = await loginBarra(config, pedido)
  if (!r.ok) return r
  if (actual && (actual.persona.id !== r.sesion.persona.id || actual.club.id !== r.sesion.club.id)) {
    return { ok: false, error: MENSAJE_OTRA_PERSONA }
  }
  const llaves = new Map<string, CryptoKey>()
  for (const l of r.llaves) {
    try {
      llaves.set(l.key_id, await importarPrivadaBarra(l.private_key))
    } catch {
      // Una llave mal formada no impide entrar: los tickets cifrados con
      // ella se veran como "llave desconocida".
    }
  }
  if (llaves.size === 0) {
    return { ok: false, error: "El club todavía no tiene la llave de barra. Volvé a intentar en un momento." }
  }
  await almacen.guardarSesion(r.sesion)
  await almacen.guardarLlaves(llaves)
  return { ok: true, abierta: { sesion: r.sesion, llaves } }
}
