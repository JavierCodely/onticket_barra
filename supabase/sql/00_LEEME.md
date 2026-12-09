# Onticket: base de datos en Supabase

## Orden de ejecución

> Para armar un proyecto de Supabase **nuevo** de punta a punta (SQL, secretos, Edge Functions, panel y PowerSync), seguí `supabase/NUEVO_PROYECTO.md`.

Pegá cada archivo **completo** en Supabase → **SQL Editor** → **Run**, uno por uno y en este orden. Cada archivo es una transacción: si falla, no queda nada a medias. Corregí el error y volvé a ejecutar ese mismo archivo antes de seguir.

| # | Archivo | Qué crea |
|---|---|---|
| 01 | `01_base_clubs_usuarios.sql` | Funciones internas, métodos de pago, administradores, clubs y usuarios |
| 02 | `02_catalogo_cajas_impuestos.sql` | Productos, ubicaciones de stock, cajas, turnos e impuestos |
| 03 | `03_ventas.sql` | Ventas, pagos, retiro por QR, sustituciones e impuestos aplicados |
| 04 | `04_stock.sql` | Libro de stock, saldos y alertas de sobreventa |
| 05 | `05_auditoria_y_errores.sql` | Auditoría y errores de sincronización |
| 06 | `06_reglas_de_negocio.sql` | Reglas automáticas (triggers) |
| 07 | `07_reportes.sql` | Vistas de reportes y vista previa de impuestos |
| 08 | `08_seguridad.sql` | Seguridad por filas y permisos |
| 09 | `09_powersync.sql` | Publicación para PowerSync |
| 10 | `10_estado_personal.sql` | Estado de bloqueo del personal para el panel (`club_staff_status`) |
| 11 | `11_metodos_de_pago.sql` | Métodos de pago comunes a todos los clubs: PIX, Transferencia, Efectivo (Tarjeta y Otro quedan inactivos) |
| 12 | `12_noches_y_cambio.sql` | Noche (Iniciar / Parar): foto de stock al abrir y cerrar, cambio en efectivo por caja, vistas de ventas y resumen, tiempo real |
| 13 | `13_categorias.sql` | Categorías de producto por club (con "Vaso" en todos) |
| 14 | `14_fotos_productos.sql` | Fotos de productos: bucket de Storage público de solo lectura, permisos por club |
| 15 | `15_asignaciones_personal.sql` | Asignación de personal: cajero a una caja, bartender a una barra |
| 16 | `16_precios_por_barra.sql` | Precio de un producto por barra (`product_location_prices`) y precio que cobra cada caja (`v_register_product_prices`) |
| 17 | `17_combos.sql` | Combos: `products.kind`, `combo_items` (cantidad y precio individual), precio y costo calculados, foto de la composicion al vender (`sale_item_components`), stock de sus productos y sustitucion dentro del combo |
| 18 | `18_promociones.sql` | Promociones sobre un producto (porcentaje, monto fijo por unidad, NxM) con vigencia (fechas y dias de la jornada, franja horaria) y barras; descuento y foto en `sale_items`; controles y reportes con el descuento |
| 19 | `19_historial_y_perfil.sql` | Perfil del administrador (nombre, apellido, telefono; `full_name` lo arma la base), `club_admin_names` (solo el nombre, para el encargado) e historial de cambios: `v_club_activity`, `club_activity` y `club_activity_by_day` (dias en la zona horaria del club) |
| 20 | `20_configuracion_club.sql` | Configuracion del club (`club_settings`): paleta de colores del panel, una fila por club creada por la base, auditada |
| 21 | `21_mas_paletas.sql` | Mas paletas de colores: rojo, naranja, lima, cielo, indigo y fucsia |
| 22 | `22_unidades_por_caja.sql` | Unidades por caja de cada producto (`products.units_per_box`): la compra se carga por cajas y entra en unidades |
| 23 | `23_impuestos_por_venta.sql` | Impuestos una vez por carrito: `sale_taxes` (una fila por venta e impuesto) reemplaza a `sale_item_taxes`; totales de cada impuesto por noche (`v_night_tax_totals`) y por jornada (`v_club_daily_tax_totals`) |
| 24 | `24_caja_rrpp.sql` | Rol `cashier_rrpp` (cajaRRPP): ventas sin impuestos (`sales.is_rrpp`, lo pone el servidor), descuento por porcentaje o monto fijo por unidad y free por linea con motivo obligatorio (`sale_items.rrpp_kind`, `rrpp_value`, `rrpp_reason`), tope por noche en `club_settings.rrpp_night_limit`, reportes `v_rrpp_night_totals` y `v_rrpp_daily_totals` y control `v_rrpp_issues` |
| 25 | `25_barra_retiros.sql` | PWA de barra: `bar_redemptions` (retiro sin clave foranea a la venta: si la caja vendio sin conexion, la venta pasa a Retirado cuando llega), `qr_keys` (solo llaves publicas del QR: Ed25519 por caja, X25519 por club), estado `v_bar_redemptions` y control `v_bar_redemption_issues` |
| 26 | `26_llaves_qr_y_login_posnet.sql` | Funciones solo para `service_role` (las usan pos-login y qr-keys): guardar una llave del QR (privada en Vault), entregar las privadas a quien inicia sesion, intentos de PIN reservados antes de comparar (bloqueo de 15 minutos) y retiro de la llave de una caja al desactivarla. Requiere Vault (Supabase lo trae activo) |
| 27 | `27_controles_posnet.sql` | Controles de lo que sube el posnet y la barra: caja del token en ventas y turnos, costo del catalogo al recibir cada linea, datos del producto entregado en una sustitucion copiados del catalogo, y la vista de control `v_pos_upload_issues`. No rechaza ventas |
| 28 | `28_recargas_barra.sql` | Recargas (deposito -> barra) y devoluciones (barra -> deposito) hechas por el bartender desde la PWA, tambien sin internet: `bar_stock_transfers` (solo agregar; id del aparato), los dos movimientos de stock firmados por el bartender, noche y saldo del origen sellados por la base, `bar_redemptions.night_id` (historial de escaneos de la noche) y la vista de control `v_bar_stock_transfer_issues` (`insufficient_source`, `outside_night`). No rechaza recargas |
| 29 | `29_caja_online.sql` | Caja online (cobro con QR dinamico de Mercado Pago, Argentina): rol `cashier_online` (email + contrasena, sin PIN, rol fijo, no ve el panel), metodo de pago `mercadopago`, `cash_registers.mp_external_pos_id`, `mp_accounts` (cuenta del club; Access Token y clave del webhook solo en Vault), `online_charges` (cobro cotizado por la base: precio de barra, promocion e impuestos; pago mixto MP + efectivo), funciones para las Edge Functions `caja-online`, `mp-webhook` y `mp-cuenta` (solo `service_role`) que crean la venta entregada al confirmarse el pago, y las vistas `v_online_charges` y `v_online_charge_issues` (`late_payment`, `amount_mismatch`, `refunded`, `stale_pending`) |
| 30 | `30_caja_online_stock.sql` | Stock en la Caja online: `private.online_bar_stock` (disponible en la barra = saldo menos lo reservado por cobros pendientes; un combo, lo que permita su producto mas escaso) y `online_charge_create` que no cobra lo que no hay en la barra de su caja (el deposito no cuenta), con candado por barra. Confirmar un pago nunca se rechaza |
| 31 | `31_impuestos_por_metodo.sql` | `v_night_tax_by_method`: por noche, caja, impuesto y metodo de pago, cuanto impuesto cae en cada metodo (el de un pago mixto se reparte segun lo pagado con cada uno; el ultimo metodo se lleva el redondeo). Lo usa el resumen de Ventas |
| 32 | `32_mp_solo_administrador.sql` | Solo el administrador de plataforma que creo el club conecta, reemplaza o desconecta la cuenta de Mercado Pago (`private.mp_account_require_admin`; revision de seguridad M3) |
| 33 | `33_caja_online_rrpp.sql` | Caja online RRPP: rol `cashier_online_rrpp` (email + contrasena, rol fijo, asignado a una caja), `private.online_rrpp_quote` (free, descuento % o precio fijo para todo el carrito, nunca bajo el costo de una linea), `online_charges.rrpp_kind/rrpp_value/rrpp_reason`, `online_charge_create` de 7 argumentos (solo la caja RRPP da beneficios, motivo obligatorio, tope de la noche, sin impuestos, free = venta al instante), `sale_items` con el beneficio, `sales.is_rrpp` tambien para este rol, `v_sales_list.rrpp_free_cost` y `rrpp_discount` |
| 34 | `34_caja_online_rrpp_impuestos.sql` | La Caja online RRPP paga impuestos como la comun (sobre lo cobrado; un free no paga): reemplaza `online_charge_create` y `v_rrpp_issues` (sus impuestos no son error y, si faltan, `missing_taxes`). La Caja RRPP del posnet sigue sin impuestos |
| 35 | `35_dashboard.sql` | Dashboard de la noche (solo lectura): indicadores, ventas por franja y acumuladas, desglose por metodo, caja, barra, cajero/a y producto, stock de cada barra y cantidad de alertas de control (`dashboard_night_kpis`, `dashboard_night_series`, `dashboard_night_breakdown`, `dashboard_bar_stock`, `dashboard_alert_counts`, con `dashboard_night_window` y `dashboard_night_sales`) y la vista `v_dashboard_nights`. Compara contra otra noche del mismo club a la misma altura, alineadas desde el inicio o por la hora local del club. Todo con la RLS de quien llama |
| 36 | `36_numeracion_y_fecha_de_metodo.sql` | Numero `OL-` de la Caja online por club (reemplaza `private.online_sale_create`) y `tax_payment_methods.created_at`: `v_rrpp_issues` no marca `missing_taxes` en ventas anteriores a sumar el metodo al impuesto |
| 37 | `37_plano_y_mesas.sql` | Plano del club y venta de mesas: `venue_floors` (pisos en metros con el contorno del lugar), `venue_sectors` (poligono, nombre y color), `venue_items` (mesas con numero unico por club, nombre, lugares, precio e inicio de consumicion; escenario, cabina de DJ, banios, barra, entrada y escalera; el sector lo calcula la base por el centro del elemento) y `table_bookings` (venta de una mesa por noche, con la foto del precio y del inicio; la crea el Cajero Movil con el archivo 38; una vigente por mesa y noche; el panel solo la cancela con motivo). `public.venue_floor_save` guarda un piso entero en una transaccion con control de revision. Nada se borra: se da de baja |
| 38 | `38_cajero_movil_y_pedidos.sql` | Cajero Movil y Pedidos: roles `cashier_mobile` (email, asignado a una caja; vende mesas y cobra pedidos de una mesa como la Caja online) y `orders` (email, asignado a una barra; ve los pedidos y los marca entregados). Metodo `table_credit` (Consumo de mesa, inactivo: nunca paga impuestos). `private.mobile_cashier`, `orders_staff`, `table_credit_left`, `mobile_tables`, `mobile_charge_create` (venta de mesa o pedido con el inicio, una vez por cobro y hasta el total), `mobile_charge_cancel`, `order_deliver`; `online_sale_create` reemplazada (la venta de la mesa nace entregada y sin productos, el pedido pendiente). Vistas `v_table_bookings`, `v_table_booking_issues` (`cancelled_paid`), `v_mobile_orders`; `v_night_register_summary` con `table_credit_sales` y `v_sales_integrity_issues` con la venta de mesa sin productos. Un QR pendiente por caja de Mercado Pago (el efectivo no espera). Dashboard sin el consumo de mesa dos veces (reemplaza `dashboard_night_sales`, `dashboard_night_breakdown` y `v_dashboard_nights`). Reservas: antes de iniciar la noche se reserva (nombre y telefono), se sena o se vende para la proxima noche; al iniciarla los cobros y reservas pasan a esa noche y al pararla las reservas sin pagar entero vencen (`expired_deposit` si tenian sena). Funciones `mobile_table_reserve`, `mobile_booking_cancel`, `table_bookings_on_night` |
| 90 | `90_datos_demo.sql` | **Opcional.** Club demo con productos, stock, impuestos y usuarios de posnet |
| 91 | `91_primer_administrador.sql` | **Una vez por proyecto.** Hace administrador de plataforma a un usuario de Authentication (email en `<<< CAMBIAR`, o desde la terminal: `NUEVO_PROYECTO.md`, paso 5). Se puede repetir |
| 92 | `92_borrar_clubs_de_administrador.sql` | **Destructivo.** Borra todos los clubs de un administrador (o uno, por slug) con todos sus datos (ventas, stock, noches, cajas, barras, productos, personal, Mercado Pago, llaves del QR, auditoría), sus secretos de Vault y los usuarios de Authentication de su personal. **Conserva al administrador** y los clubs de los demás. **SQL Editor:** cambiar el email en la línea `<<< CAMBIAR EMAIL` y Run (ensayo: muestra qué borraría); para borrar, cambiar `'NO'` por `'BORRAR'` en `<<< CAMBIAR A BORRAR` y Run otra vez. También desde la terminal con `supabase/borrar_clubs.ps1` (`NUEVO_PROYECTO.md`, "Volver a empezar los clubs de un administrador") |
| 99 | `99_reset_desarrollo.sql` | **Destructivo.** Borra todo. Solo desarrollo |

Los cambios futuros van en archivos nuevos numerados del 10 al 89.

## Si ya habías ejecutado la versión anterior (archivos 01 a 10)

Esta versión reorganiza el esquema y no se aplica encima de la anterior. En un proyecto de **desarrollo**:

1. Ejecutá el `99_reset_desarrollo.sql` **nuevo** (limpia también los objetos de la versión anterior). Borra todos los datos de Onticket; no toca los usuarios de Authentication.
2. Ejecutá del 01 al 09.
3. Si querés, el 90.

Si ya tenés datos reales que conservar, no ejecutes el 99: hace falta una migración que los preserve.

## Primeros pasos

1. Ejecutá los archivos **01 a 36**.
2. En **Authentication → Users → Add user**, creá tu usuario administrador.
3. En `90_datos_demo.sql`, cambiá el email de la línea `<<< CAMBIAR` por el de ese usuario y ejecutalo.
4. Iniciá sesión en el panel: vas a ver el Club Demo.

Usuarios de posnet de prueba: `cajero1`, `cajero2` y `barra1`, con PIN `123456`. Solo para desarrollo.

Para el rol de replicación de PowerSync, seguí las instrucciones al final de `09_powersync.sql`.

## Pruebas automáticas

```bash
# Con Supabase local (supabase start):
export PGHOST=127.0.0.1 PGPORT=54322 PGUSER=postgres PGPASSWORD=postgres
bash supabase/tests/run.sh          # toda la suite (segundos)
bash supabase/tests/mutaciones.sh   # comprueba que las pruebas detectan roturas (minutos)
```

Sirve cualquier PostgreSQL 15 o superior. `run.sh` crea bases temporales, carga el esquema, corre las pruebas y las borra: no deja datos ni toca tu proyecto.

| Prueba | Qué verifica |
|---|---|
| `010_stock_sobreventa_sustitucion` | Dos cajas venden la última unidad, sustitución en barra, retiro duplicado, ventas inmutables |
| `020_impuestos` | Vista previa por método de pago (solo activos), métodos comunes, pago mixto, activar y desactivar sin perder historial, jornada y estadísticas |
| `030_seguridad` | Qué ve y qué puede hacer cada rol; secretos; auditoría; crear un club y recibir la fila creada |
| `040_calidad_esquema` | Que ninguna tabla, vista o función se escape de las convenciones |
| `050_estado_personal` | Que el panel vea quién está bloqueado, solo de su club y sin los contadores |
| `060_noches` | Una sola noche abierta, cambio inicial y refuerzos, efectivo esperado, cierre de cajas, ventas fuera de noche |
| `070_categorias` | Categoría Vaso por defecto, nombres únicos, aislamiento entre clubs |
| `080_fotos_productos` | Solo quien gestiona el club sube o borra fotos en su carpeta; la URL de la foto es del mismo club |
| `090_asignaciones` | Cajero a caja y bartender a barra, una por persona, del mismo club; cambiar el rol la quita |
| `160_caja_rrpp` | CajaRRPP: alta con PIN, caja asignada (cajero <-> cajaRRPP la conserva), `is_rrpp` puesto por el servidor y fijo, sin impuestos, descuento y free con motivo, bajo costo y tope marcados sin rechazar la venta, reportes por noche y jornada, auditoria del tope, aislamiento, `anon` |
| `250_dashboard` | Dashboard: indicadores y franjas que coinciden con Ventas (`v_sales_list`, `v_night_register_summary`), comparacion a la misma altura, alineacion por la hora local del club, desgloses, stock de la barra, aislamiento entre clubs y `anon` |
| `260_numeracion_y_fecha_de_metodo` | Números `OL-` sin repetir en un club y `missing_taxes` según la fecha en que el método se sumó al impuesto |

`mutaciones.sh` termina con uno de tres resultados: todas detectadas; alguna **no detectada** (falta una prueba); o **error de entorno** (la base no respondió y hay que volver a correrlo).

## Panel de administración (React + TypeScript + shadcn)

```bash
npm create vite@latest admin -- --template react-ts
cd admin
npm install @supabase/supabase-js
npx shadcn@latest init
```

`.env.local` (valores en Project Settings → API Keys):

```
VITE_SUPABASE_URL=https://TU-PROYECTO.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
```

Usá la clave **publicable**. La clave secreta nunca va al navegador. Las claves `anon` y `service_role` antiguas están en retirada.

```ts
// src/lib/supabase.ts
import { createClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'

export const supabase = createClient<Database>(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
)
```

Tipos de las tablas, generados desde tu proyecto:

```bash
npx supabase gen types typescript --project-id TU_PROJECT_ID --schema public > src/types/database.ts
```

**Sin iniciar sesión no se ve ningún dato.** Si una lista sale vacía, lo primero es revisar la sesión.

### Qué puede hacer el panel directamente

| Acción | ¿Directo desde React? |
|---|---|
| Ver clubs, ventas, retiros, sustituciones, stock, alertas y auditoría | Sí, solo de los clubs que gestiona |
| Crear y editar productos, precios, ubicaciones y cajas | Sí |
| Crear y editar impuestos; activarlos y desactivarlos | Sí. No se pueden borrar |
| Cambiar los métodos de pago de un impuesto | Sí: insertar y borrar filas de `tax_payment_methods` |
| Vista previa de margen al cargar un producto | `supabase.rpc('product_tax_preview', { p_club_id, p_price, p_cost })` |
| Ajustes manuales de stock | Sí: insertar en `inventory_movements` (queda firmado con quien lo hizo) |
| Marcar un error de sincronización como resuelto | Sí |
| Crear clubs y editar sus datos | Solo el administrador |
| **Crear usuarios, asignar roles y cambiar PIN** | **No: necesita una Edge Function** |

Al insertar o modificar, enviá **solo** las columnas permitidas (la lista está en `CLAUDE.md`, sección 5). Si mandás otra, por ejemplo `id` o `created_at`, la base responde "permission denied".

Ventas y noche: `v_sales_list`, `v_night_register_summary`, `v_night_stock_summary`, `v_sales_outside_night`.

Reportes: `v_club_daily_stats`, `v_sale_item_financials`, `v_sale_taxes_detail`, `v_night_tax_totals`, `v_club_daily_tax_totals`. Controles: `v_sales_integrity_issues`, `v_ticket_number_conflicts`, `v_sale_tax_issues`.

CajaRRPP: `v_rrpp_night_totals` (por noche y cajaRRPP, con tope y exceso), `v_rrpp_daily_totals` (por jornada) y el control `v_rrpp_issues`. El tope se cambia con `update` de `club_settings.rrpp_night_limit` (`null` = sin tope).

Reglas, arquitectura y agentes: `CLAUDE.md` en la raíz del repositorio.
