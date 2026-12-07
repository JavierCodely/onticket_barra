// Conexion directa a Postgres para pos-login, pos-upload y qr-keys.
//
// Usan SUPABASE_DB_URL (Supabase la da a toda Edge Function) porque
// necesitan funciones del esquema private (no esta en la Data API),
// transacciones con SAVEPOINT y el SQLSTATE exacto de cada error.
// Cada transaccion corre como service_role (SET LOCAL ROLE): mismos
// permisos que el resto de las Edge Functions, y los triggers de la base
// siguen aplicando todas las reglas.
import postgres from "npm:postgres@3.4.5"

export type Fila = Record<string, unknown>

// Lo minimo que usan los flujos: se puede reemplazar en las pruebas.
export type Tx = {
  consulta: (texto: string, parametros?: unknown[]) => Promise<Fila[]>
  // SAVEPOINT: si fn lanza, se deshace solo lo de fn y el error se propaga
  // (se puede capturar y la transaccion sigue). Usar esto y no SAVEPOINT
  // a mano: la libreria relanza al final todo error que vio en begin().
  subtransaccion: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>
}

export type Base = {
  // Corre fn en una transaccion como service_role. Si fn lanza, se deshace.
  transaccion: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>
}

export function conectar(url: string): Base & { cerrar: () => Promise<void> } {
  // prepare: false para funcionar tambien detras del pooler de transacciones.
  const sql = postgres(url, { prepare: false, max: 3, idle_timeout: 20, connect_timeout: 10 })
  return {
    cerrar: () => sql.end({ timeout: 5 }),
    transaccion: <T>(fn: (tx: Tx) => Promise<T>) =>
      sql.begin(async (t) => {
        // Sin esperar la respuesta: el SET viaja junto con la primera consulta
        // de fn (la libreria las encola en orden en la misma conexion), y se
        // ahorra un viaje de ida y vuelta por transaccion. Si el SET falla, la
        // transaccion queda abortada y fn falla igual; se espera al final.
        const rol = t.unsafe("SET LOCAL ROLE service_role")
        rol.catch(() => {})
        const resultado = fn(envolver(t as unknown as TxLibreria))
        resultado.catch(() => {})
        await rol
        return await resultado
      }) as Promise<T>,
  }
}

// Lo que se usa de la transaccion de la libreria postgres.
type TxLibreria = {
  unsafe: (texto: string, parametros?: never[]) => Promise<Iterable<Fila>>
  savepoint: (fn: (t: TxLibreria) => Promise<unknown>) => Promise<unknown>
}

function envolver(t: TxLibreria): Tx {
  return {
    consulta: async (texto, parametros = []) => [...await t.unsafe(texto, parametros as never[])],
    subtransaccion: <T>(fn: (tx: Tx) => Promise<T>) => t.savepoint((s) => fn(envolver(s))) as Promise<T>,
  }
}

// SQLSTATE de un error de Postgres, si lo tiene.
export function codigoError(e: unknown): string | null {
  if (typeof e === "object" && e !== null && "code" in e) {
    const c = (e as { code: unknown }).code
    return typeof c === "string" ? c : null
  }
  return null
}

// Claves nuevas de Supabase (JSON con nombre "default") o la simple en local.
export function claveSupabase(variableJson: string, variableSimple: string): string {
  const crudo = Deno.env.get(variableJson)
  if (crudo) {
    let porNombre: Record<string, string>
    try {
      porNombre = JSON.parse(crudo) as Record<string, string>
    } catch {
      // Sin el error original: su mensaje trae un pedazo de la clave.
      throw new Error(`${variableJson} no es JSON valido`)
    }
    if (porNombre.default) return porNombre.default
  }
  const simple = Deno.env.get(variableSimple)
  if (simple) return simple
  throw new Error(`Falta la variable ${variableJson} o ${variableSimple}`)
}

export function variable(nombre: string): string {
  const valor = Deno.env.get(nombre)
  if (!valor) throw new Error(`Falta la variable ${nombre}`)
  return valor
}
