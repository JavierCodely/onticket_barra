// Region de las Edge Functions. Supabase las corre cerca de quien llama
// (Argentina -> San Pablo), pero la base puede estar en otra region (este
// proyecto: us-west-2). Cada consulta cruza el continente y un pedido tarda
// segundos. Con VITE_SUPABASE_FUNCTIONS_REGION = la region de la base, la
// funcion corre al lado de la base. Desde el navegador se usa el parametro
// forceFunctionRegion (el encabezado x-region choca con CORS).
// Vacio = sin fijar (Supabase elige).
const REGEX_REGION = /^[a-z]{2}-[a-z]+-\d$/

function regionValida(region: string | undefined): string {
  const r = (region ?? "").trim()
  return REGEX_REGION.test(r) ? r : ""
}

export const regionFunciones: string = regionValida(import.meta.env.VITE_SUPABASE_FUNCTIONS_REGION)

// Agrega la region a una URL de /functions/v1/ (sin tocar las demas ni una
// que ya la tenga).
export function conRegion(url: string, region: string = regionFunciones): string {
  const r = regionValida(region)
  if (!r || !url.includes("/functions/v1/") || url.includes("forceFunctionRegion=")) return url
  return `${url}${url.includes("?") ? "&" : "?"}forceFunctionRegion=${r}`
}

// URL de una Edge Function, con la region si esta configurada.
export function urlFuncion(supabaseUrl: string, nombre: string, region: string = regionFunciones): string {
  return conRegion(`${supabaseUrl.replace(/\/+$/, "")}/functions/v1/${nombre}`, region)
}

// fetch para supabase-js: agrega la region a functions.invoke.
export function fetchConRegion(region: string = regionFunciones, f: typeof fetch = fetch): typeof fetch {
  return (input, init) => {
    if (typeof input === "string") return f(conRegion(input, region), init)
    if (input instanceof URL) return f(conRegion(input.toString(), region), init)
    return f(input, init)
  }
}
