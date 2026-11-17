import { createClient, type SupabaseClient } from "@supabase/supabase-js"
import { fetchConRegion } from "./region"

const url = import.meta.env.VITE_SUPABASE_URL
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

// La clave publicable es segura en el navegador; la secreta nunca va aca.
export const supabaseUrl: string = url ?? ""
export const supabasePublishableKey: string = publishableKey ?? ""

export const supabaseConfigured = Boolean(url && publishableKey)

export const supabase: SupabaseClient | null = supabaseConfigured
  ? // functions.invoke corre en la region de la base si esta configurada (lib/region.ts)
    createClient(url, publishableKey, { global: { fetch: fetchConRegion() } })
  : null
