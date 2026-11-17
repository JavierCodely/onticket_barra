// Roles del personal (users.role). La base los fija con un CHECK (archivo
// 24): club_admin (panel web) y los del posnet, que entran con usuario + PIN.
// Caja RRPP (cashier_rrpp) vende como un cajero, sin impuestos, y puede dar
// descuentos y free con motivo (reglas 37 a 41). Se asigna a una CAJA.

export type RolPosnet = "cashier" | "cashier_rrpp" | "bartender"
// Caja online (archivo 29): entra con email y contrasena (Supabase Auth) y
// cobra con QR de Mercado Pago; se asigna a una CAJA y su rol no cambia.
export type Rol = RolPosnet | "club_admin" | "cashier_online"

export const ROLES_POSNET: readonly RolPosnet[] = ["cashier", "cashier_rrpp", "bartender"]

// Etiqueta en Personal (lista, alta y edicion).
export const ETIQUETA_ROL: Record<Rol, string> = {
  cashier: "Cajero",
  cashier_rrpp: "Caja RRPP",
  bartender: "Barra",
  club_admin: "Encargado (panel web)",
  cashier_online: "Caja online (Mercado Pago)",
}

// Etiqueta en el Historial (como se venia mostrando: "Cajero/a").
export const ETIQUETA_ROL_HISTORIAL: Record<Rol, string> = {
  cashier: "Cajero/a",
  cashier_rrpp: "Caja RRPP",
  bartender: "Barra",
  club_admin: "Encargado/a",
  cashier_online: "Caja online",
}

export function etiquetaRol(role: string): string {
  return ETIQUETA_ROL[role as Rol] ?? role
}

export function esRolPosnet(role: string): role is RolPosnet {
  return (ROLES_POSNET as readonly string[]).includes(role)
}

// Los que trabajan en una caja (venden): cajero, Caja RRPP y Caja online.
export function esRolDeCaja(role: string): boolean {
  return role === "cashier" || role === "cashier_rrpp" || role === "cashier_online"
}

// Entran con email y contrasena (Supabase Auth) y su rol no se cambia (se
// crea otro usuario): encargado y Caja online.
export function rolFijo(role: string): boolean {
  return role === "club_admin" || role === "cashier_online"
}

// A que se asigna cada rol: una caja, una barra o nada (encargado).
export type TipoDestino = "caja" | "barra" | null
export function destinoDeRol(role: string): TipoDestino {
  if (esRolDeCaja(role)) return "caja"
  return role === "bartender" ? "barra" : null
}
