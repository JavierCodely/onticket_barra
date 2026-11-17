// Donde la PWA de barra guarda su sesion y sus llaves en el aparato.
//
// IndexedDB, nunca localStorage (regla 45). Las privadas de barra se
// guardan como CryptoKey NO extraible: IndexedDB las conserva, pero nadie
// (ni el propio codigo) puede volver a leer sus bytes.
import type { SesionBarra } from "./sesion"

export interface AlmacenBarra {
  leerSesion(): Promise<SesionBarra | null>
  guardarSesion(s: SesionBarra): Promise<void>
  // Reemplaza todas las llaves por las de este login (pos-login entrega las
  // vigentes y las retiradas hace menos de 48 h).
  guardarLlaves(llaves: ReadonlyMap<string, CryptoKey>): Promise<void>
  leerLlaves(): Promise<Map<string, CryptoKey>>
  // Cerrar sesion: borra sesion y llaves.
  borrarTodo(): Promise<void>
}

const NOMBRE_BASE = "onticket-barra"
const VERSION_BASE = 1
const SESION = "sesion"
const LLAVES = "llaves"

function pedido<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((ok, mal) => {
    r.onsuccess = () => ok(r.result)
    r.onerror = () => mal(r.error)
  })
}

function abrir(): Promise<IDBDatabase> {
  return new Promise((ok, mal) => {
    const r = indexedDB.open(NOMBRE_BASE, VERSION_BASE)
    r.onupgradeneeded = () => {
      const db = r.result
      if (!db.objectStoreNames.contains(SESION)) db.createObjectStore(SESION)
      if (!db.objectStoreNames.contains(LLAVES)) db.createObjectStore(LLAVES)
    }
    r.onsuccess = () => ok(r.result)
    r.onerror = () => mal(r.error)
  })
}

async function conTransaccion<T>(
  tiendas: string[],
  modo: IDBTransactionMode,
  fn: (t: IDBTransaction) => Promise<T>,
): Promise<T> {
  const db = await abrir()
  try {
    const t = db.transaction(tiendas, modo)
    const fin = new Promise<void>((ok, mal) => {
      t.oncomplete = () => ok()
      t.onerror = () => mal(t.error)
      t.onabort = () => mal(t.error)
    })
    const r = await fn(t)
    await fin
    return r
  } finally {
    db.close()
  }
}

export function almacenIndexedDb(): AlmacenBarra {
  return {
    leerSesion: () =>
      conTransaccion([SESION], "readonly", async (t) => {
        const s = await pedido(t.objectStore(SESION).get("actual"))
        return (s as SesionBarra | undefined) ?? null
      }),
    guardarSesion: (s) =>
      conTransaccion([SESION], "readwrite", async (t) => {
        await pedido(t.objectStore(SESION).put(s, "actual"))
      }),
    guardarLlaves: (llaves) =>
      conTransaccion([LLAVES], "readwrite", async (t) => {
        const tienda = t.objectStore(LLAVES)
        await pedido(tienda.clear())
        for (const [id, llave] of llaves) await pedido(tienda.put(llave, id))
      }),
    leerLlaves: () =>
      conTransaccion([LLAVES], "readonly", async (t) => {
        const tienda = t.objectStore(LLAVES)
        const ids = (await pedido(tienda.getAllKeys())) as string[]
        const valores = (await pedido(tienda.getAll())) as CryptoKey[]
        return new Map(ids.map((id, i) => [id, valores[i]]))
      }),
    borrarTodo: () =>
      conTransaccion([SESION, LLAVES], "readwrite", async (t) => {
        await pedido(t.objectStore(SESION).clear())
        await pedido(t.objectStore(LLAVES).clear())
      }),
  }
}

// Para pruebas (jsdom no trae IndexedDB) y como respaldo si el navegador
// no lo permite (modo incognito estricto): vive solo mientras la pagina.
export function almacenEnMemoria(inicial?: { sesion?: SesionBarra; llaves?: Map<string, CryptoKey> }): AlmacenBarra {
  let sesion = inicial?.sesion ?? null
  let llaves = new Map(inicial?.llaves ?? [])
  return {
    leerSesion: async () => sesion,
    guardarSesion: async (s) => {
      sesion = s
    },
    guardarLlaves: async (l) => {
      llaves = new Map(l)
    },
    leerLlaves: async () => new Map(llaves),
    borrarTodo: async () => {
      sesion = null
      llaves = new Map()
    },
  }
}

export function almacenPorDefecto(): AlmacenBarra {
  return typeof indexedDB === "undefined" ? almacenEnMemoria() : almacenIndexedDb()
}
