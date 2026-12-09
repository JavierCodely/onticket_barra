// Roles del personal (users.role). La base los fija con un CHECK (archivo
// 24): club_admin (panel web) y los del posnet, que entran con usuario + PIN.
// Caja RRPP (cashier_rrpp) vende como un cajero, sin impuestos, y puede dar
// descuentos y free con motivo (reglas 37 a 41). Se asigna a una CAJA.

export type RolPosnet = "cashier" | "cashier_rrpp" | "bartender"
// Caja online (archivo 29): entra con email y contrasena (Supabase Auth) y
// cobra con QR de Mercado Pago; se asigna a una CAJA y su rol no cambia.
// Caja online RRPP (archivo 33): la misma pantalla, con free y descuento
// sobre todo el carrito; paga los impuestos del club (archivo 34).
// Cajero Movil y Pedidos (archivo 38): email y contrasena, rol fijo. El
// Cajero Movil se asigna a una CAJA (varios en la misma: "Caja Mesas") y
// Pedidos a una BARRA.
export type Rol = RolPosnet | "club_admin" | "cashier_online" | "cashier_online_rrpp" | "cashier_mobile" | "orders"

export const ROLES_POSNET: readonly RolPosnet[] = ["cashier", "cashier_rrpp", "bartender"]

// Etiqueta en Personal (lista, alta y edicion).
export const ETIQUETA_ROL: Record<Rol, string> = {
  cashier: "Cajero",
  cashier_rrpp: "Caja RRPP",
  bartender: "Barra",
  club_admin: "Encargado (panel web)",
  cashier_online: "Caja online (Mercado Pago)",
  cashier_online_rrpp: "Caja online RRPP (Mercado Pago)",
  cashier_mobile: "Cajero Móvil (mesas)",
  orders: "Pedidos (mesas)",
}

// Etiqueta en el Historial (como se venia mostrando: "Cajero/a").
export const ETIQUETA_ROL_HISTORIAL: Record<Rol, string> = {
  cashier: "Cajero/a",
  cashier_rrpp: "Caja RRPP",
  bartender: "Barra",
  club_admin: "Encargado/a",
  cashier_online: "Caja online",
  cashier_online_rrpp: "Caja online RRPP",
  cashier_mobile: "Cajero Móvil",
  orders: "Pedidos",
}

// Que hace cada rol, para la explicacion al pie de Personal (en este orden).
// que: su trabajo; entra: como inicia sesion; necesita: su asignacion.
export type DescripcionRol = { rol: Rol; que: string; entra: string; necesita: string }
export const DESCRIPCION_ROLES: readonly DescripcionRol[] = [
  {
    rol: "club_admin",
    que: "Gestiona el club desde el panel: productos, precios, stock, cajas y barras, promociones, impuestos, personal, noches y reportes. No conecta ni cambia la cuenta de Mercado Pago (eso lo hace el administrador).",
    entra: "Panel web, con email y contraseña.",
    necesita: "Nada: no se asigna a una caja ni a una barra.",
  },
  {
    rol: "cashier",
    que: "Vende y cobra en el posnet (efectivo, PIX, transferencia o Mercado Pago) e imprime el ticket con QR que el cliente retira en la barra. Puede vender sin internet y se sincroniza al volver, como los demás roles; la diferencia es que imprime el ticket. Mercado Pago necesita internet.",
    entra: "Posnet, con usuario y PIN.",
    necesita: "Una caja asignada.",
  },
  {
    rol: "cashier_rrpp",
    que: "Vende en el posnet como un cajero, sin impuestos, y puede dar descuentos (sin bajar del costo) y productos free, siempre con un motivo y hasta el tope por noche de Configuración.",
    entra: "Posnet, con usuario y PIN.",
    necesita: "Una caja asignada.",
  },
  {
    rol: "bartender",
    que: "Escanea el QR del ticket y entrega; si falta un producto, entrega otro. Ve el stock de su barra, la recarga desde el depósito o devuelve, y ve el historial de escaneos de la noche.",
    entra: "App de barra (modo Barra del login), con club, usuario y PIN.",
    necesita: "Una barra asignada.",
  },
  {
    rol: "cashier_online",
    que: "Cobra en la barra con QR de Mercado Pago, en efectivo o mixto, y entrega en el momento, sin ticket. No vende lo que no hay en la barra. No ve el panel.",
    entra: "Modo Caja online del login, con email y contraseña.",
    necesita: "Una caja asignada, con su caja de Mercado Pago activada.",
  },
  {
    rol: "cashier_online_rrpp",
    que: "La misma pantalla que la Caja online, y al cobrar puede dar Free, Descuento % o Precio fijo a todo el carrito, con motivo y hasta el tope de la noche. Paga los impuestos del club sobre lo cobrado.",
    entra: "Modo Caja online del login, con email y contraseña.",
    necesita: "Una caja asignada, con su caja de Mercado Pago activada.",
  },
  {
    rol: "cashier_mobile",
    que: "Recorre las mesas con el celular: vende una mesa al precio que cargaste en el plano y le cobra los pedidos (efectivo, QR de Mercado Pago o mixto), descontando el inicio de consumición una vez por cobro. Lo que sobra queda para el próximo pedido de la noche. Varios Cajeros Móviles pueden compartir una caja (por ejemplo, Caja Mesas) para ver el total juntos.",
    entra: "Modo Caja online del login, con email y contraseña.",
    necesita: "Una caja asignada (la barra de esa caja prepara los pedidos).",
  },
  {
    rol: "orders",
    que: "Ve en la barra los pedidos que cobran los Cajeros Móviles: la mesa, qué lleva, cómo se pagó y cuánto se descontó del inicio. Los marca Entregado.",
    entra: "Modo Caja online del login, con email y contraseña.",
    necesita: "Una barra asignada (ve los pedidos de las cajas que venden desde ella).",
  },
]

export function etiquetaRol(role: string): string {
  return ETIQUETA_ROL[role as Rol] ?? role
}

export function esRolPosnet(role: string): role is RolPosnet {
  return (ROLES_POSNET as readonly string[]).includes(role)
}

// Los que trabajan en una caja (venden): cajero, Caja RRPP, Caja online (comun o RRPP) y Cajero Movil.
export function esRolDeCaja(role: string): boolean {
  return role === "cashier" || role === "cashier_rrpp" || esCajaOnline(role) || role === "cashier_mobile"
}

// Entran con email y contrasena por el modo Caja online del login.
export function entraComoCajaOnline(role: string): boolean {
  return esCajaOnline(role) || role === "cashier_mobile" || role === "orders"
}

// Caja online, comun o RRPP: email y contrasena, cobra con QR de Mercado Pago.
export function esCajaOnline(role: string): role is "cashier_online" | "cashier_online_rrpp" {
  return role === "cashier_online" || role === "cashier_online_rrpp"
}

// Entran con email y contrasena (Supabase Auth) y su rol no se cambia (se
// crea otro usuario): encargado, Caja online (comun o RRPP), Cajero Movil y Pedidos.
export function rolFijo(role: string): boolean {
  return role === "club_admin" || entraComoCajaOnline(role)
}

// A que se asigna cada rol: una caja, una barra o nada (encargado).
export type TipoDestino = "caja" | "barra" | null
export function destinoDeRol(role: string): TipoDestino {
  if (esRolDeCaja(role)) return "caja"
  return role === "bartender" || role === "orders" ? "barra" : null
}
