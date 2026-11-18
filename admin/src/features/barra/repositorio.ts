// Lo que la barra lee y escribe. La barra esta siempre online (decidido por
// el duenio del proyecto el 2026-11-17): la implementacion real llama a la
// Edge Function barra (repositorio-online.ts); las pruebas usan una en
// memoria.
import type { LlaveQrPublica } from "@/lib/qr"

// El retiro que ya tenia el ticket (de cualquier barra) o la venta ya
// entregada.
export type RetiroPrevio = {
  occurred_at: string
  barra: string | null
  persona: string | null
}

// Lo que la barra manda al retirar: los datos del QR con el UUID de la
// venta. Barra, quien y si la venta ya llego los pone el servidor.
export type PedidoRetiro = {
  id: string
  sale_id: string
  qr_cash_register_id: string
  qr_ticket_number: string
  qr_total: string
  qr_created_at: string
  qr_items: { product_id: string; quantity: number }[]
  qr_key_id: string
  // Cuerpo || firma del QR (base64url): el servidor verifica la firma
  qr_firmado: string
  occurred_at: string
}

// Lo decide el servidor en un solo paso (reglas 18 y 42):
//   ya_retirado  -> la venta ya tenia un retiro o estaba entregada; nada se registra
//   retirado     -> la venta ya llego
//   sin_conexion -> la caja vendio sin internet y la venta no llego: el retiro
//                   queda guardado con el UUID y se completa al sincronizar la caja
export type ResultadoRetiro =
  | { resultado: "ya_retirado"; previo: RetiroPrevio; venta_conocida: boolean }
  | { resultado: "retirado" | "sin_conexion"; venta_conocida: boolean }

export type ProductoLocal = {
  id: string
  name: string
  kind: string
  price: string
  active: number
}

export type ComponenteCombo = { product_id: string; name: string; quantity: number }

export type ItemVenta = {
  id: string
  product_id: string
  product_name: string
  quantity: number
  es_combo: boolean
  // Unidades ya sustituidas (en un combo, por producto del combo).
  sustituidas: number
  sustituidas_por_componente: Record<string, number>
  componentes: ComponenteCombo[]
}

export type FilaSustitucion = {
  id: string
  club_id: string
  sale_id: string
  sale_item_id: string
  quantity: number
  reason: "out_of_stock" | "customer_request" | "damaged" | "other"
  original_product_id: string
  original_product_name: string
  substitute_product_id: string
  substitute_product_name: string
  component_product_id: string | null
  location_id: string
  authorized_by_user_id: string
  occurred_at: string
}

// Stock de un producto en la barra y en el deposito elegido, con las
// recargas y devoluciones de este aparato que todavia no llegaron al
// servidor ya sumadas (el saldo que baja no las incluye hasta que llegan).
export type StockProducto = {
  product_id: string
  name: string
  category_id: string | null
  image_url: string | null
  units_per_box: number | null
  en_barra: number
  en_deposito: number | null
  // Unidades que entran (+) o salen (-) de la barra y todavia no subieron.
  pendiente: number
}

export type Deposito = { id: string; name: string }

export type Categoria = { id: string; name: string }

export type DireccionRecarga = "to_bar" | "to_storage"

// Lo que la barra sube a bar_stock_transfers (archivo 28). Noche, saldo del
// origen y hora del servidor los pone la base.
export type FilaRecarga = {
  id: string
  club_id: string
  location_id: string
  storage_location_id: string
  product_id: string
  direction: DireccionRecarga
  quantity: number
  user_id: string
  occurred_at: string
}

export type RecargaNoche = {
  id: string
  product_name: string
  direction: DireccionRecarga
  quantity: number
  persona: string | null
  occurred_at: string
  // Todavia no llego al servidor.
  por_subir: boolean
}

// Un escaneo de cualquier barra en la noche abierta.
export type EstadoEscaneo = "retirado" | "duplicado" | "esperando_venta" | "por_subir"
export type EscaneoNoche = {
  id: string
  ticket_number: string
  location_id: string
  barra: string | null
  persona: string | null
  occurred_at: string
  estado: EstadoEscaneo
}

export interface RepositorioBarra {
  // Vuelve a leer del servidor llaves, catalogo, noche... (si no, se usa
  // lo leido hace menos de un minuto).
  refrescar(): Promise<void>
  llavesPublicas(clubId: string): Promise<LlaveQrPublica[]>
  nombreCaja(cajaId: string): Promise<string | null>
  nombresProductos(ids: string[]): Promise<Map<string, string>>
  nombreBarra(barraId: string): Promise<string | null>
  hayNocheAbierta(): Promise<boolean>
  retirar(pedido: PedidoRetiro): Promise<ResultadoRetiro>
  // Items de la venta para sustituir (vacio si la venta no llego).
  itemsDeVenta(saleId: string): Promise<ItemVenta[]>
  productosParaEntregar(): Promise<ProductoLocal[]>
  registrarSustitucion(fila: FilaSustitucion): Promise<void>
  depositos(): Promise<Deposito[]>
  categorias(): Promise<Categoria[]>
  stockBarra(barraId: string, depositoId: string | null): Promise<StockProducto[]>
  registrarRecarga(fila: FilaRecarga): Promise<void>
  recargasDeLaNoche(barraId: string, limite: number): Promise<RecargaNoche[]>
  escaneosDeLaNoche(limite: number): Promise<EscaneoNoche[]>
}
