// Content-Security-Policy del panel (revision de seguridad M4). Se agrega al
// index.html solo al compilar (en desarrollo Vite inyecta scripts en linea).
// Defensa en profundidad: hoy no hay XSS conocido, pero si apareciera uno,
// el navegador no ejecutaria scripts ajenos ni mandaria datos a otro sitio.
//
// - Scripts: solo los del propio sitio y el script en linea del tema, por su hash.
// - Conexiones e imagenes: el propio sitio y el proyecto de Supabase (API,
//   Edge Functions, Realtime por wss y fotos de productos).
// - frame-ancestors no vale en una etiqueta meta: va como encabezado del
//   hosting (supabase/NUEVO_PROYECTO.md, paso 7).
//
// Sin dependencias de Node: el hash (SHA-256 en base64) lo calcula quien
// llama (vite.config.ts con node:crypto) y aca solo se arma el texto.

export type Hasher = (contenido: string) => string

// Contenido de los <script> en linea (sin src) del HTML.
export function scriptsEnLinea(html: string): string[] {
  return [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
    .map((m) => m[1])
    .filter((c) => c.trim() !== "")
}

// Origen del proyecto (sin ruta); sin URL valida, cualquier proyecto de Supabase.
export function origenSupabase(url: string | undefined): { https: string; wss: string } {
  try {
    const u = new URL(url ?? "")
    if (u.protocol === "https:" || u.protocol === "http:") {
      return { https: u.origin, wss: `${u.protocol === "https:" ? "wss" : "ws"}://${u.host}` }
    }
  } catch {
    // sigue abajo
  }
  return { https: "https://*.supabase.co", wss: "wss://*.supabase.co" }
}

export function politica(html: string, supabaseUrl: string | undefined, sha256: Hasher): string {
  const hashes = scriptsEnLinea(html).map((c) => `'sha256-${sha256(c)}'`)
  const sb = origenSupabase(supabaseUrl)
  return [
    "default-src 'self'",
    `script-src 'self' ${hashes.join(" ")}`.trim(),
    // React y Radix ponen estilos en el atributo style
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${sb.https}`,
    "font-src 'self' data:",
    `connect-src 'self' ${sb.https} ${sb.wss}`,
    "media-src 'self' blob:",
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ")
}

// Agrega la etiqueta meta al principio del <head>.
export function conCsp(html: string, supabaseUrl: string | undefined, sha256: Hasher): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${politica(html, supabaseUrl, sha256)}" />`
  return html.replace(/<head>/i, `<head>\n    ${meta}`)
}
