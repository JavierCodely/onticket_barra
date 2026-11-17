// Lo que la pantalla de barra necesita de la conexion. La barra esta
// siempre online (decidido por el duenio del proyecto el 2026-11-17): la
// implementacion real es crearMotorOnline (abajo); las pruebas usan una
// falsa.
import type { RepositorioBarra } from "./repositorio"
import { crearRepositorioOnline, type ConfigBarra } from "./repositorio-online"

export type EstadoSync = {
  conectado: boolean
  conectando: boolean
  // Ya leyo al menos una vez lo del club (llaves publicas, catalogo...).
  sincronizado: boolean
  // Ultima lectura del servidor: cambia cada REFRESCO_MS y las listas se
  // vuelven a leer.
  ultimaSync: string | null
  // Siempre 0: online no queda nada sin subir.
  pendientes: number
  errorSubida: string | null
}

export interface MotorBarra {
  repo: RepositorioBarra
  estado(): EstadoSync
  suscribir(f: () => void): () => void
  conectar(): Promise<void>
  // Intenta subir ya lo pendiente. true si no quedo nada.
  subirAhora(): Promise<boolean>
  // Cerrar sesion: deja de consultar al servidor.
  cerrar(): Promise<void>
  // La pantalla se desmonta: desconecta y cierra sin borrar nada.
  soltar(): Promise<void>
}

// React (useSyncExternalStore) exige que leer el estado devuelva el MISMO
// objeto mientras nada cambio; si no, entra en un bucle infinito y la
// pantalla queda en negro. PowerSync arma el estado en cada lectura, asi
// que se envuelve: devuelve el ultimo objeto si los valores son iguales.
export function lecturaEstable(leer: () => EstadoSync): () => EstadoSync {
  let ultimo: EstadoSync | null = null
  return () => {
    const nuevo = leer()
    if (
      ultimo &&
      (Object.keys(nuevo) as (keyof EstadoSync)[]).every((k) => nuevo[k] === ultimo![k]) &&
      Object.keys(nuevo).length === Object.keys(ultimo).length
    ) {
      return ultimo
    }
    ultimo = nuevo
    return nuevo
  }
}

export const REFRESCO_MS = 15_000

export type OpcionesMotorOnline = {
  config: ConfigBarra
  token: () => string | null
  alVencer: () => void
}

export function crearMotorOnline(o: OpcionesMotorOnline): MotorBarra {
  let estado: EstadoSync = {
    conectado: typeof navigator === "undefined" ? true : navigator.onLine,
    conectando: true,
    sincronizado: false,
    ultimaSync: null,
    pendientes: 0,
    errorSubida: null,
  }
  const oyentes = new Set<() => void>()
  const cambiar = (c: Partial<EstadoSync>) => {
    estado = { ...estado, ...c }
    for (const f of oyentes) f()
  }
  const repo = crearRepositorioOnline(o.config, o.token, {
    alResponder: (conectado) => {
      if (conectado !== estado.conectado || estado.conectando) cambiar({ conectado, conectando: false })
    },
    alVencer: o.alVencer,
  })
  let reloj: ReturnType<typeof setInterval> | null = null
  const refrescar = async () => {
    try {
      await repo.refrescar()
      cambiar({ sincronizado: true, ultimaSync: new Date().toISOString() })
    } catch {
      // Sin conexion o sesion vencida: ya lo avisaron alResponder/alVencer.
    }
  }
  const enLinea = () => void refrescar()
  const sinLinea = () => cambiar({ conectado: false, conectando: false })
  const parar = async () => {
    if (reloj) clearInterval(reloj)
    reloj = null
    window.removeEventListener("online", enLinea)
    window.removeEventListener("offline", sinLinea)
  }
  return {
    repo,
    estado: () => estado,
    suscribir: (f) => {
      oyentes.add(f)
      return () => oyentes.delete(f)
    },
    conectar: async () => {
      if (!reloj) {
        reloj = setInterval(() => void refrescar(), REFRESCO_MS)
        window.addEventListener("online", enLinea)
        window.addEventListener("offline", sinLinea)
      }
      await refrescar()
    },
    subirAhora: async () => true,
    cerrar: parar,
    soltar: parar,
  }
}
