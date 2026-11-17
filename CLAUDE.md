# Onticket: reglas, arquitectura y plan de trabajo

Este archivo es la fuente de verdad del proyecto. **Leelo completo antes de tocar código.** Si un pedido contradice una regla de acá, frená y preguntá antes de seguir.

## 1. Qué es Onticket

Sistema de gestión de **barra, stock y caja** para clubes nocturnos. Es multi-club: una sola plataforma administra varios clubs y los datos de cada uno nunca se mezclan.

- **No incluye venta de entradas.** Solo consumos en barra.
- La **Caja online** (sección 3 ter) cobra en la barra con un **QR dinámico de Mercado Pago** y entrega en el momento, sin ticket.
- El cajero vende en un **posnet Android** e imprime un ticket con **QR** firmado y cifrado. La barra escanea el QR con la **PWA de barra** (la misma app React del panel, instalada desde Chrome) para registrar el retiro.
- Tiene que **seguir funcionando sin internet** (vender, imprimir, retirar) y sincronizar al reconectar.
- Un **administrador** crea clubs y gestiona los que creó. Cada club tiene sus usuarios (personal), productos, combos, promociones, impuestos, **cajas**, **barras** y estadísticas.

## 2. Arquitectura

```
Posnet de caja (Kotlin + PowerSync + SQLite)        PWA de barra (misma app React, siempre online)
        ⇅  Sync Streams (baja)                              ⇅  Edge Function barra (lee y escribe)
        ⇅  Edge Function pos-upload (sube)
PowerSync Service  ⇄  Supabase: Postgres + RLS + Edge Functions
                                   ↑
                 Panel web (React + Vite + TypeScript + shadcn/ui)
```

| Pieza | Tecnología | Rol de base de datos |
|---|---|---|
| Panel web | `@supabase/supabase-js` con la **clave publicable** y sesión de Supabase Auth | `authenticated` (filtrado por RLS) |
| Edge Functions | Deno/TypeScript con la **clave secreta** | `service_role` (saltea RLS: valida en su código) |
| Sincronización | PowerSync, replicación lógica | `powersync_role` (solo lectura) |
| Posnet | SDK oficial de PowerSync para Kotlin (1.7 como mínimo para Sync Streams; usar 1.9 o superior). **Sin puentes propios para SQLite** | No toca Postgres directo |
| PWA de barra | La misma app del panel (`admin/`), modo "Barra", **siempre online**: habla con la Edge Function `barra` con el JWT de `pos-login`. Sin PowerSync | No toca Postgres directo |

No existe servidor local por club ni Spring Boot: esa arquitectura se descartó. No la reintroduzcas.

### Estructura del repositorio

```
CLAUDE.md                este archivo
.claude/agents/          agentes (sección 9)
supabase/NUEVO_PROYECTO.md  todos los pasos y comandos npx para armar un proyecto de Supabase nuevo
supabase/sql/            esquema, en archivos numerados (sección 6)
supabase/tests/          pruebas SQL: run.sh, mutaciones.sh, *.test.sql
supabase/functions/      Edge Functions
powersync/               Sync Streams del posnet (por construir; la barra ya no usa PowerSync)
qr/                      formato del QR y vectores de prueba compartidos TS/Kotlin  (por construir)
admin/                   panel web React y PWA de barra (admin/src/features/barra/)
app-pos/                 app Android en Kotlin     (por construir)
```

## 3. Roles

| Rol | Cómo entra | Qué hace |
|---|---|---|
| Administrador (`platform_admins`) | Panel web, Supabase Auth | Crea clubs. En **los clubs que creó**: todo lo de un `club_admin`, más editar los datos del club |
| `club_admin` | Panel web, Supabase Auth | Productos, precios, impuestos, cajas, ubicaciones, stock y reportes de **su** club |
| `cashier` | Posnet, usuario + PIN | Vende y cobra |
| `bartender` | **PWA de barra** (misma pantalla de login del panel, modo "Barra"), club + usuario + PIN | Escanea el QR, registra el retiro, sustituye productos. Necesita una barra asignada |
| `cashier_rrpp` (cajaRRPP) | Posnet, usuario + PIN | Vende como un cajero cualquier producto o combo, **sin impuestos**, y puede dar **descuentos** y **free** con motivo (reglas 37 a 41) |
| `cashier_online` (Caja online) | Login del panel en modo **Caja online**, email + contraseña (**Supabase Auth**), `#/caja-online` | Cobra en la barra con **QR dinámico de Mercado Pago** (con pago mixto MP + efectivo) y entrega directo, sin ticket. Necesita una **caja** activa asignada. Nunca ve el panel (reglas 48 a 56) |

- Un usuario pertenece a **un solo club**.
- El posnet y la PWA de barra **no usan Supabase Auth**. La Edge Function `pos-login` verifica el PIN y firma un JWT propio (claims `club_id`, `user_id`, `role`; vence en 1 hora o menos) que PowerSync (posnet) y la Edge Function `barra` validan.
- El PIN se guarda solo como hash (bcrypt o argon2). Tras 5 fallos seguidos, bloqueo de 15 minutos (archivo `26`; queda auditado como `user.locked`). El intento se **reserva en la base antes de comparar el PIN** (`private.pos_login_reserve`, después `private.pos_login_attempt` con el resultado): cien pedidos a la vez no pasan todos el control, como mucho 5 comparan, y un acierto no levanta un bloqueo que puso otro pedido.
- Para entrar, un cajero o una Caja RRPP necesita una **caja** activa asignada, y un bartender una **barra** activa asignada (`staff_assignments`). Sin asignación, `pos-login` responde 403.
- Crear usuarios, asignar roles y cambiar PIN se hace **solo por Edge Function** (el hash se calcula en el servidor).
- No hay registro de aparatos: quien tenga la app, usuario y PIN puede entrar. Mitigación acordada: wifi de operación protegido, bloqueo por intentos y auditoría.

## 3 bis. Barra: PWA con el mismo login (decidido por el dueño del proyecto el 2026-11-16)

- La barra **no usa el posnet Kotlin**: usa la app React del panel instalada como PWA desde Chrome. La app Kotlin queda solo para cajeros y Caja RRPP; un `bartender` no entra al posnet.
- **Mismo login**: la pantalla de login tiene dos modos. *Administración*: email + contraseña (Supabase Auth) → panel. *Barra*: club + usuario + PIN → `pos-login` → JWT propio (`role = bartender`, `location_id` de su asignación) → pantalla de escaneo. Un bartender nunca obtiene sesión del panel y un administrador no entra al modo barra.
- El administrador o el encargado crea al bartender en **Personal** (usuario + PIN) y le **asigna una barra** (`staff_assignments`). Sin barra asignada, `pos-login` no le deja entrar.
- **Escaneo** (después de verificar la firma y descifrar el QR):

| Situación | Pantalla | Qué se registra |
|---|---|---|
| Firma inválida, llave desconocida, otro club, QR roto | **Ticket inválido** (rojo) | Nada |
| La venta ya tiene un retiro en la base local | **Ya retirado** (hora y barra) | Nada |
| La venta está en la base local de la PWA | **Retirado** (verde) | `bar_redemptions` con `sale_known_at_scan = true` |
| La venta todavía no llegó al servidor (la caja vendió sin internet) | **Retirado · Sin conexión** (ámbar) | `bar_redemptions` en Supabase con los datos del QR, el UUID de la venta y `sale_known_at_scan = false` |
| La barra no tiene internet | Aviso "Sin conexión: no se registró el retiro" | Nada (no se entrega) |

- **La barra está siempre online** (decidido por el dueño del proyecto el 2026-11-17; reemplaza a PowerSync en la barra). Cada escaneo va a la Edge Function `barra` (`accion: retirar`), que en una sola transacción, con el mismo candado por venta que los triggers del archivo `25`, decide **Ya retirado** (la venta ya tiene un retiro o está entregada), **Retirado** (la venta ya llegó) o **Sin conexión** (no llegó), e inserta el retiro. La firma y el descifrado del QR los hace la PWA (`lib/qr`), con las llaves públicas que entrega `barra` (`accion: contexto`, guardado 1 minuto; ante `llave_desconocida` se vuelve a leer una vez).
- Un retiro "Sin conexión" **no espera** a la caja: queda guardado con los datos del QR y el UUID de la venta y, cuando la caja sincroniza por PowerSync y llega la venta con ese UUID, la base la pasa sola a **Retirado** (trigger del archivo `25`). Si dos barras escanean el mismo ticket a la vez, solo una registra el retiro y la otra ve "Ya retirado" (regla 18).
- **Sesión en el aparato** (2026-11-17): la sesión y las privadas de barra quedan en IndexedDB (`CryptoKey` no extraíble). Cuando el token vence, `barra` responde 401 y se pide el PIN otra vez (misma persona y club). **Salir** borra sesión y llaves. La app instalada abre en `#/barra`.
- **Stock, recargas y devoluciones** (decidido por el dueño del proyecto el 2026-11-17; archivo `28`): la PWA está pensada para celular (ancho de teléfono también en pantallas grandes y tres pestañas abajo, al alcance del pulgar: **Escanear**, **Stock** e **Historial**). En Stock el bartender ve el stock de **su** barra y del depósito, con búsqueda y **filtro por categoría** (Todas, cada categoría con productos, Sin categoría), y puede **recargar** (depósito → su barra) y **devolver** (su barra → depósito): la Edge Function `barra` inserta en `bar_stock_transfers` (id del aparato, idempotente) y el stock se mueve al instante. Sin internet no se recarga. La PWA no deja recargar más de lo que ve en el depósito ni devolver más de lo que hay en la barra; el servidor la acepta igual si al llegar el depósito no alcanzaba (regla 15) y la marca en `v_bar_stock_transfer_issues`. Queda registrada con el nombre del bartender en **Inicio y cierre** (recarga de la barra) y en el **Historial** del panel (nota "Recarga desde la barra" / "Devolucion desde la barra").
- **Historial de escaneos**: los escaneos de **todas las barras** en la noche en curso con barra, persona, hora y estado (Retirado, Duplicado, Sin conexión = la caja todavía no subió la venta), con búsqueda por ticket o barra. La noche del escaneo la sella el servidor (`bar_redemptions.night_id`).
- **Sustituir** solo se ofrece si la venta ya llegó al servidor (hacen falta sus `sale_items`, que entrega `barra`). En una venta que todavía no llegó, la PWA lo dice y no sustituye (sustitución en ventas sin sincronizar: futuro).

## 3 ter. Caja online con Mercado Pago (decidido por el dueño del proyecto el 2026-11-17)

- Rol `cashier_online`: **lo mismo que la caja**, pero en vez de imprimir un ticket cobra con un **QR dinámico de Mercado Pago** (API de Orders: `POST /v1/orders`, `type: "qr"`, `config.qr.mode: "dynamic"`; Argentina, ARS) y **entrega en el momento** (el stock sale de la barra de su caja; la venta nace `delivered`).
- **Mismo login**, tercer modo **Caja online** (email + contraseña de Supabase Auth). Siempre online: habla con la Edge Function `caja-online` con su sesión de Supabase; club, caja y barra salen de la base (`private.online_cashier`), nunca del pedido.
- **Pago mixto:** la persona escribe la parte en efectivo y el QR es por el resto. Todo en efectivo no llama a Mercado Pago.
- **Cuenta por club:** el administrador o el encargado pega el **Access Token** y la **clave secreta del webhook** en Configuración; van a **Supabase Vault** (Edge Function `mp-cuenta`) y no se vuelven a mostrar. Cada caja que cobra con QR tiene su caja de Mercado Pago (`cash_registers.mp_external_pos_id`). Guía: `docs/MERCADO_PAGO.md`. Agente: `mercadopago-dev`.
- Pantalla: arriba **Combos** y **Promociones** (con su cantidad), debajo las categorías (**Todas** y cada una) y búsqueda; productos con foto en 3 columnas, con **"Quedan N" / "Sin stock"** de la barra (regla 50 bis); carrito cotizado por la base; **Cobrar** abre un modal con **Efectivo** (total, "Paga con" y vuelto; se cobra el total), **Mercado Pago** (QR por el total) o **Mixto** (parte en efectivo y el resto por QR), y se confirma **manteniendo apretado** Cobrar 3 s (un toque no cobra); QR en pantalla (`qrcode-generator`, SVG), consulta del estado cada 3 s y resultados **Pagado · Entregá**, **Monto distinto** (no entregar) y **Cancelado / Vencido**. Pestaña **Cobros** con los de la noche.

## 4. Reglas de oro

### Aislamiento y seguridad
1. Todo dato operativo lleva `club_id`, con **claves foráneas compuestas** `(x_id, club_id)` hacia `UNIQUE (id, club_id)`. La base impide mezclar clubs aunque el código falle.
2. Dos candados obligatorios en cada tabla: **GRANT** (qué operaciones y columnas) y **RLS** (qué filas). `anon` no tiene nada. **Única excepción:** las fotos de productos (bucket `product-images`, archivo `14`) se ven por su URL pública sin sesión, porque el posnet las baja sin Supabase Auth para usarlas sin conexión; `anon` no puede listarlas ni subirlas, y una foto no es un dato del club.
3. Ocultar un botón no es seguridad. Toda regla vive en la base o en una Edge Function.
4. Nunca se guarda, se loguea ni se sube al repositorio un PIN, un token o una clave.
5. Una fila nunca cambia de club.

### Dinero e historia
6. Dinero: `numeric(12,2)` en Postgres. Llega al posnet como **texto**: usar `BigDecimal`, nunca `Double`.
7. Cambiar un precio, un costo o un impuesto **no altera ventas pasadas**: cada venta guarda su foto.
8. Libros de **solo agregar** (sin UPDATE ni DELETE): `sale_items`, `sale_payments`, `sale_status_events`, `sale_item_substitutions`, `sale_taxes`, `inventory_movements`, `audit_log`. Se corrige agregando un registro.
9. Una venta no se borra, y de ella solo cambia el retiro (`pending` → `delivered`).

### Stock
10. **Nadie escribe el número de stock.** Cada entrada o salida es una línea del libro; el saldo es la suma y lo mantiene un trigger.
11. El stock **puede quedar negativo**: dos cajas sin conexión pueden vender la última unidad. La venta ya ocurrió y no se rechaza: se abre una alerta que se cierra sola cuando el saldo vuelve a cero o más. **No se vende sin stock en ninguna caja** (decidido por el dueño del proyecto el 2026-11-17): la Caja online lo controla en el servidor (regla 50 bis) y el posnet (cajero y Caja RRPP) en el aparato, con el saldo de la barra de su caja sincronizado menos sus ventas sin subir ("Sin stock" / "Quedan N"; el depósito no cuenta). Sin conexión el posnet no ve lo que venden los demás, así que dos posnets todavía pueden vender la última unidad: el servidor la acepta igual (regla 15) y abre la alerta.
12. Cada caja vende desde una ubicación de stock. Una heladera por barra reduce los conflictos.

### Sin conexión
13. Los UUID de lo que crea el posnet o la PWA de barra **se generan en el aparato**: son la clave de idempotencia (`INSERT ... ON CONFLICT (id) DO NOTHING`).
14. El posnet **solo inserta**. Nunca modifica ni borra ventas, pagos, retiros, sustituciones o impuestos.
15. `pos-upload` **nunca responde 4xx por un problema de negocio**: eso traba la cola del posnet. Registra en `sync_errors`, responde 2xx y un encargado lo revisa.
16. Tickets numerados por caja (`C2-000123`), nunca un correlativo global. El número es una etiqueta para personas y **no es único en la base**: la identidad de la venta es su UUID. Si dos posnets repiten un número, la venta no se rechaza y aparece en `v_ticket_number_conflicts`.
17. El QR lleva el **contenido** de la venta, va **firmado** con la llave Ed25519 de la caja y **cifrado** para la barra (reglas 42 a 47): la barra puede estar sin conexión, no acepta tickets falsos y no puede fabricarlos. (Reemplaza al HMAC con clave del club; decidido el 2026-11-16.)
18. Si dos barras escanean el mismo ticket, vale el primer retiro en llegar; el resto queda `is_duplicate`.
19. El reloj del posnet no es confiable: se guarda su hora y también la del servidor (`received_at`).

### Sustitución en barra
20. Si falta un producto, la barra entrega otro (en un combo, se indica cuál de sus productos). `sale_items` conserva **lo vendido**; `sale_item_substitutions` registra **lo entregado**. Ingreso = lo cobrado; costo = el del producto entregado; la diferencia de precio de lista es un **descuento que absorbe el club** (no se le cobra al cliente). El stock devuelve el producto vendido a la ubicación donde se había descontado y descuenta el entregado en la barra que lo entrega.

### Impuestos
21. Cada club define los suyos: nombre, porcentaje **o** monto fijo **por venta**, y los métodos de pago que los disparan. Se calculan **una vez por carrito** (la venta completa), no producto por producto: el porcentaje sobre el total cobrado, redondeado una sola vez, y el fijo una vez por venta aunque el carrito tenga varias unidades. Cada venta guarda una fila por impuesto en `sale_taxes` (archivo `23`), y así se sabe cuánto se pagó de cada impuesto por noche (`v_night_tax_totals`) o por jornada (`v_club_daily_tax_totals`, para sumar semanas, meses o un rango).
22. Están **incluidos en el precio**: se descuentan de lo que el club se queda. Margen neto = precio − impuestos − costo.
23. Pago mixto: proporcional a la parte del ticket pagada con los métodos del impuesto (también el fijo: $50 con la mitad pagada por PIX = $25). Fórmulas en `23_impuestos_por_venta.sql`: porcentaje `ROUND(total × % × ratio, 2)`, fijo `ROUND(monto × ratio, 2)`, `ratio` = lo pagado con sus métodos / total. Para el margen por producto, `v_sale_item_financials` reparte el impuesto del carrito entre sus líneas según lo cobrado en cada una; los totales salen de `sale_taxes`.
23 bis. **Métodos de pago iguales en todos los clubs:** PIX, Transferencia, Efectivo y **Mercado Pago** (`mercadopago`, del archivo `29`, lo usa la Caja online) (`payment_methods`, catálogo global; `11_metodos_de_pago.sql`). **Mixto no es un método**: es una venta con varias filas de `sale_payments` (por ejemplo, parte PIX y parte efectivo), para que la regla 23 sepa qué parte se pagó con qué. Tarjeta y Otro quedan **inactivos** (no se borran, por la historia): no se ofrecen en el panel ni en el posnet, la vista previa no los muestra y un impuesto no puede sumarlos. `pos-upload` no rechaza una venta con un método inactivo (regla 15).
24. Se **activan y desactivan; no se borran**. Desactivar no toca ventas anteriores; las nuevas ya no lo aplican.
25. El posnet calcula y guarda la foto del impuesto. El servidor no bloquea: `v_sale_tax_issues` lista lo que no coincide.

### Reportes
26. Las estadísticas son **siempre por club**. El administrador ve las de cada club suyo; un total de todos sus clubs se arma sumando esas filas. Comprar estadísticas de clubs ajenos es **futuro** y requerirá su propio diseño con consentimiento: no agregar consultas que crucen clubs.
27. La **jornada** de un club empieza a `business_day_start_hour` (12 por defecto): la venta de las 03:00 del sábado pertenece al viernes.

### Diseño responsive
28. Toda pantalla se adapta al ancho disponible: el panel web va desde teléfono (375 px) hasta escritorio, y la app del posnet funciona en teléfono y tableta, en vertical y horizontal. **Sin scroll horizontal** ni controles que se salgan de la pantalla. En pantallas chicas se reorganiza el diseño, pero **ninguna función desaparece**: lo que se oculta detrás de un menú o un panel sigue disponible. El diseño responsive no es seguridad (regla 3).

### Noche y cambio en efectivo
29. **La noche se inicia y se para** con el botón maestro del panel (`club_nights`; archivo `12_noches_y_cambio.sql`). Hay **una sola noche abierta por club**. Sin noche abierta **el posnet no vende**: lo comprueba él mismo con la noche que le llega por PowerSync, y manda `night_id` en cada venta.
30. **Al iniciar**, la base toma sola la **foto del stock** de cada ubicación (`night_stock_snapshots`, `opening`) y cada caja arranca con su **cambio en efectivo**, cargado a mano y distinto por caja (`cash_register_floats`, `opening`). Durante la noche se pueden sumar **refuerzos** (`top_up`) y **correcciones** (`correction`, pueden ser negativas). Es un libro de solo agregar, y no se carga cambio con la noche cerrada.
31. **Al parar**, la base toma la foto final del stock (`closing`), cierra todos los turnos de caja abiertos y audita. Una noche cerrada **no se reabre**: se inicia otra. El arqueo (contar la plata) es **futuro**.
32. **Efectivo en caja = ventas en efectivo + cambio dado** (`v_night_register_summary.expected_cash`). Así se muestra en el resumen de Ventas.
33. Una venta sin noche o hecha después de parar (un posnet sin conexión) **no se rechaza** (regla 15): se acepta y queda marcada en `v_sales_outside_night` (`outside_night` en `v_sales_list`).

### Promociones (archivo `18_promociones.sql`)
34. Una promoción es sobre **un producto** (no un combo ni una categoría) y **baja el precio cobrado**: `sale_items` guarda el precio de lista (`unit_price`), el descuento (`discount_amount`) y la foto de la promoción (`promotion_id`, `promotion_name`); `line_total = quantity × unit_price − discount_amount`. Los impuestos se calculan sobre lo cobrado y el margen baja. Tipos: porcentaje, monto fijo **por unidad** (con tope en el precio) y NxM (2x1, 3x2). El descuento se calcula sobre el precio que cobra la caja (el de su barra si tiene uno, archivo 16).
35. **Vigencia:** fechas desde/hasta y días de la semana **de la jornada** (regla 27: "viernes de 00:00 a 01:30" es la madrugada del sábado), franja horaria local que puede cruzar la medianoche (fin excluido) e interruptor `active`. **Barras:** sin barras elegidas vale en todas. La regla vive en `private.promotion_in_schedule`; el posnet la repite sin conexión y, si hay varias vigentes para el mismo producto, aplica la de **mayor descuento**.
36. El servidor **no bloquea** una venta por su promoción (regla 15): `v_sale_promotion_issues` lista descuentos que no coinciden con el recálculo o con un producto equivocado. La vigencia no se controla en el servidor (reloj del posnet, regla 19). Las **condiciones** (producto, tipo y valores) no cambian después de crearla: para otro descuento se crea otra. Se activan y desactivan; no se borran.

### CajaRRPP (archivo `24_caja_rrpp.sql`; decidido por el dueño del proyecto el 2026-11-16)
37. `cashier_rrpp` es un rol del posnet (usuario + PIN, asignado a una caja como el cajero). Cada venta guarda que la hizo un cajaRRPP (`sales.is_rrpp`, foto: no cambia si la persona cambia de rol después).
38. **Sin impuestos:** una venta de cajaRRPP no genera filas en `sale_taxes`. Si llega alguna, no se rechaza (regla 15): queda en la vista de control.
39. **Descuento** por porcentaje o monto fijo en una línea, siempre que **lo cobrado no baje del costo** (`line_total >= quantity * unit_cost`). **Free:** la línea se cobra $0 y su margen queda en −costo; los reportes muestran aparte el total de frees a costo. Cada descuento o free lleva **motivo obligatorio**. Solo un cajaRRPP puede darlos; los cajeros comunes solo tienen promociones (regla 34).
40. **Tope por noche configurable** por club (`club_settings`, `NULL` = sin tope), para cada cajaRRPP y noche. Cuenta el descuento dado más el costo de los frees. El posnet lo controla; el servidor no rechaza (regla 15) y marca lo que se pase.
41. Todo queda registrado: quién, qué producto, tipo (porcentaje, fijo, free), valor, monto, motivo y hora, en libros de solo agregar. Reporte por noche y por cajaRRPP con frees, descuentos y exceso del tope; vista de control `v_rrpp_issues` para descuentos bajo costo o mal calculados, dados por quien no es cajaRRPP, impuestos en ventas RRPP, tope superado, **venta común sin impuestos** (`missing_taxes`: ahora que existe la venta sin impuestos, es la señal de abuso) y venta RRPP de un cajero inactivo o dado de baja (`inactive_cashier`). El motivo vacío lo frena un CHECK. Si el rol de alguien cambia mientras su posnet tiene ventas sin subir, esas ventas toman el rol nuevo (el sello es al recibir; el cambio de rol queda auditado).

### Barra y QR (archivo `25_barra_retiros.sql`; decidido por el dueño del proyecto el 2026-11-16)
42. **El retiro de la barra no depende de que la venta haya llegado.** La barra inserta en `bar_redemptions` (sin clave foránea a `sales`) con la foto del QR: venta, caja, número, total, productos, llave y hora. Si la venta ya está, la base crea el `sale_status_events` al instante (mismo id que el retiro: idempotente); si no, lo crea cuando la venta llega, en orden de llegada. La cola de la barra nunca se traba esperando a la caja (regla 15). Libro de solo agregar.
43. **Firma por caja:** cada caja tiene su llave Ed25519 (`qr_keys`, `register_signing`; una vigente por caja). La caja firma; la barra verifica con la pública. La barra **no puede fabricar** tickets.
44. **Cifrado para la barra:** cada club tiene una llave X25519 de barra (`bar_encryption`; una vigente por club). La caja cifra el QR para esa llave (ECDH con llave efímera + HKDF-SHA256 + AES-256-GCM; la firma va adentro). **Solo la barra lee** el contenido: el cliente, o un cajero con el ticket en la mano, no ve nada. Formato y vectores de prueba en `qr/` (agente `qr-crypto-engineer`): texto `OT1.` + Base45 de un sobre binario (id de la llave de barra en claro; todo lo demás cifrado; el id de la llave de firma va adentro). Hasta 32 productos distintos por QR: si una venta tiene más, **la caja avisa antes de cobrar y la parte en dos tickets** (decidido por el dueño del proyecto el 2026-11-16); un ticket de 3 productos ocupa 426 caracteres (QR versión 13-M). La barra lo lee con `admin/src/lib/qr/` (`verificarYDescifrar`), que rechaza con un motivo: `formato`, `version`, `llave_desconocida`, `firma_invalida`, `descifrado_fallido`, `otro_club`, `caja_distinta` (la llave de la caja A firmó un ticket que dice ser de la caja B) o `llave_retirada`.
45. **Las llaves privadas nunca están en una tabla.** Viven en Supabase Vault; `qr_keys` guarda solo las públicas (32 bytes en base64url, lo exige un `CHECK`). `pos-login` entrega la privada de su caja al cajero y las de barra del club al bartender. En el aparato: Android Keystore en el posnet; `CryptoKey` no extraíble en IndexedDB en la PWA. Nunca en `localStorage`, en logs ni en el código.
46. **Rotación:** una llave se **retira** (`active = false` con `retired_at`), no se borra ni vuelve. La retirada no firma ni cifra, pero sigue verificando y descifrando tickets ya impresos durante 48 h: la barra la rechaza si su propio reloj **o** la hora del ticket pasan de `retired_at` + 48 h (la hora del ticket la elige quien firma, así que sola no alcanza para frenar una llave robada). `pos-login` entrega al bartender las de barra retiradas hace menos de 48 h. Al **desactivar o dar de baja una caja** su llave de firma se retira sola (trigger del archivo `26`, auditado `qr_key.retired`): un posnet perdido o robado deja de firmar tickets válidos. Solo cambia por Edge Function (`qr-keys`) o por ese trigger; el panel solo la lee.
47. **Límite honesto:** una llave en un aparato la puede extraer quien controla ese aparato. Una caja podría fabricar tickets **de su propia caja** sin venderlos, y un QR se puede fotografiar y mostrar dos veces. Por eso el servidor no confía y marca en `v_bar_redemption_issues`: `sale_missing` (la venta no llega), `total_mismatch`, `ticket_mismatch`, `duplicate_scan`, `not_bartender`, `unknown_key`, `key_register_mismatch` (la llave que firmó es de otra caja que la del QR) y `sale_present_not_applied` (la venta está y el retiro no la marcó). La venta y su retiro toman el mismo candado por venta, así que llegando en transacciones simultáneas ninguna se queda sin ver a la otra. La barra muestra "Ya retirado" si ya tiene el retiro en su base local.

### Caja online y Mercado Pago (archivo `29_caja_online.sql`; decidido por el dueño del proyecto el 2026-11-17)
48. **El aparato no decide precios.** La Caja online manda solo productos, cantidades y efectivo. Precio (el de la barra de su caja si tiene, archivo 16), promoción vigente (regla 35, con la hora del servidor), impuestos (una vez por carrito, regla 21, con `mercadopago` y efectivo en proporción) y costo los calcula la base (`private.online_quote`, `private.online_taxes`) y quedan congelados en `online_charges`. Solo productos y combos activos del club; sin descuentos RRPP.
49. **Identidad desde la base:** `cashier_online` entra con Supabase Auth; `private.online_cashier(auth.uid)` devuelve club, caja y barra solo si la persona está activa, con caja activa asignada. Su rol **no cambia** (se crea otro usuario) y nunca entra al panel ni al posnet (no tiene PIN).
50. **Cobro antes que venta:** `online_charges` (id = idempotencia; una sola pendiente por caja; vence a los 10 minutos). La venta se crea **solo al confirmarse el pago**, con el mismo candado por venta que el archivo 25: `sales` entregada, `sale_items`, `sale_payments` (Mercado Pago y efectivo), `sale_taxes`, stock de la barra. Número `OL-000001` por club. Confirmar dos veces no duplica nada.
50 bis. **Stock de la barra** (archivo `30`; decidido por el dueño del proyecto el 2026-11-17): la Caja online **no cobra** lo que no hay en la barra de su caja; el depósito no cuenta (primero se recarga la barra). Disponible = saldo de la barra − lo reservado por cobros pendientes no vencidos de esa barra (`private.online_bar_stock`); un combo tiene lo que permita su producto más escaso. `online_charge_create` lo controla con un candado por barra (dos cajas no reservan la misma última unidad) y responde "Sin stock en la barra: X (quedan N)" (422). La pantalla muestra "Quedan N" / "Sin stock" y no deja sumar de más. **Confirmar un pago nunca se rechaza**: si el stock bajó entretanto (un ajuste), la venta se crea igual y queda la alerta (regla 11).
51. **Nunca se confía en el aviso:** el webhook (`mp-webhook?club=<id>`) verifica la firma `x-signature` (HMAC-SHA256 con la clave del club, en tiempo constante) y después **lee la orden de la API** con el token del club. El estado y el monto pagado salen de Mercado Pago, no del cuerpo del aviso ni del aparato. Una orden de otra caja de Mercado Pago, de otro cobro o de otro club no se aplica.
52. **Monto exacto:** si lo pagado (suma de `paid_amount` de los pagos `processed`) no es exactamente el monto del QR, no hay venta: el cobro queda `amount_mismatch` y la pantalla dice "no entregar".
53. **La plata no se pierde:** un QR pagado después de cancelado o vencido crea la venta igual y queda marcado `late_payment`. Reembolsos: en Mercado Pago (marcados `refunded`); el reembolso en Onticket es futuro.
54. **Secretos en Vault:** el Access Token y la clave del webhook nunca están en una tabla, en la auditoría, en logs ni en respuestas; `mp_accounts` guarda solo la cuenta (collector, alias, modo, fecha) y el id del secreto. Una cuenta se **retira** al reemplazarla o desconectarla y sus secretos se borran de Vault. Solo `service_role` lee las credenciales (`private.mp_credentials_for`).
55. **Idempotencia con Mercado Pago:** el id del cobro va como `X-Idempotency-Key` y `external_reference` de la orden. Mercado Pago caído o 429 → 502 y el cobro se conserva para reintentar con el mismo id; un 4xx de Mercado Pago cancela el cobro.
56. **El panel solo lee** `online_charges`, `mp_accounts` y las vistas `v_online_charges` y `v_online_charge_issues` (`late_payment`, `amount_mismatch`, `refunded`, `stale_pending` de más de 30 minutos). Escribe solo `cash_registers.mp_external_pos_id`.

## 4 bis. Alcance del panel en esta etapa

**Menú lateral, sin club seleccionado** (pantalla de inicio del administrador):

| Opción | Estado | Qué hace |
|---|---|---|
| Dashboard | En desarrollo | Pantalla con el aviso "En desarrollo". Sin datos |
| Clubs | Activa | Lista de clubs. El administrador crea clubs (nombre, slug, zona horaria, `business_day_start_hour`) |
| Logs | En desarrollo | Pantalla con el aviso "En desarrollo". Sin datos |

**Menú lateral al seleccionar un club** (todo filtrado por `club_id`), en este orden:

| Opción | Estado | Qué hace |
|---|---|---|
| Dashboard | En desarrollo | Pantalla con el aviso "En desarrollo". Sin datos |
| Ventas | Activa | Ventas **en tiempo real** (Supabase Realtime sobre `sales`, `sale_payments` y `cash_register_floats`; lee `v_sales_list`): cajero/a, método (Mixto muestra sus métodos), monto, estado Pendiente/Retirado y marca "Fuera de noche". Filtros: noche, desde/hasta, método (incluye Mixto), cajero/a, caja, estado. Al tocar una venta: productos, cantidades, sustituciones y cuánto se pagó con cada método. Resumen de la noche (`v_night_register_summary`): efectivo en caja = ventas + cambio (regla 32), PIX, transferencia (con Mercado Pago, archivo 30), total, con **impuestos** (`v_night_tax_by_method`, archivo 31): PIX, Transferencia y Total vendido muestran el **neto** (cobrado − impuestos) y debajo, en rojo, cada impuesto con su monto y "Total impuestos" si hay más de uno; Efectivo en caja sigue siendo la plata física y suma "Ventas en efectivo sin impuestos"; columna Impuestos por caja; el detalle de una venta muestra cada impuesto y el neto, y por caja con **Agregar cambio** (refuerzo) mientras la noche está en curso. **Caja RRPP:** marca "RRPP" en la lista y el detalle, filtro "Tipo de venta" (Todas / Solo Caja RRPP / Sin Caja RRPP) y la Caja RRPP en el filtro Cajero/a; en el detalle, las líneas RRPP muestran "Free" o "Descuento RRPP x % / $x por unidad", el monto y el motivo. **Resumen Caja RRPP de la noche** (`v_rrpp_night_totals`: ventas, cobrado, descuentos, free en unidades y a costo, beneficio total, tope y exceso resaltado) con las alertas de `v_rrpp_issues` (también "Venta sin impuestos (cajero común)" y "Caja RRPP inactiva"; se muestran aunque la noche no tenga ventas de Caja RRPP) |
| Productos | Activa | Productos del club (no los combos: están en Combos) con **foto** (miniatura en la lista; subir, cambiar o quitar en Editar, u opcional al crear; JPG, PNG o WebP de hasta 2 MB) y **categoría** (`product_categories`, por club; **"Vaso"** existe siempre) y su stock en el **depósito** (ubicación `kind = 'storage'`). Arriba, **filtro por categoría** (Todas, cada categoría, Sin categoría). **Nuevo producto** se abre en un modal. Cada producto tiene **Editar** (en pantalla completa: foto y precios por barra a la izquierda, datos a la derecha; nombre, SKU, categoría, costo, precio y **precio por barra**; no altera ventas pasadas, regla 7), **Cargar depósito** (se abre al tocar cualquier parte de la fila; movimiento de ese producto, **siempre Compra / reposición por defecto**; no hay botón general de "Cargar stock") e **Inhabilitar / Habilitar** (`active`; no se borra). Carga de stock del depósito: stock inicial, compra, ajuste. **Viene por caja** (`units_per_box`, archivo `22`): al crear o editar se marca y se escribe cuántas unidades trae cada caja; la lista muestra "Caja x 6". En la compra de un producto por caja se carga por **Cajas** por defecto (o por Unidades): 2 cajas de 6 entran como 12 unidades y la nota queda "2 cajas x 6"; el libro guarda siempre unidades (regla 10). En la compra se ve el **costo por unidad**, el **por caja** y el **total según costo** (costo × unidades); con el **total de la factura** (opcional) muestra el costo por unidad según la factura y si **subió o bajó** (monto y %), con una casilla para **actualizar el costo** del producto (solo el costo; no altera ventas pasadas, regla 7). Cuentas en centavos (`lib/compra.ts`). Botón **Nueva categoría** arriba (modal) y activar/desactivar en la lista de categorías. **Precio por barra** (`product_location_prices`, archivo `16`): en Editar, una casilla por barra activa; vacía = precio general. Toda caja de esa barra cobra ese precio (`v_register_product_prices`). La lista muestra debajo del precio general el de cada barra. El formulario de producto muestra la vista previa de impuestos (sección 8): **pendiente** |
| Stock en barra | Activa | Se elige una barra y aparecen **todos** los productos activos con lo que hay en depósito y en esa barra. Cargar la barra es una **transferencia** depósito → barra (`transfer_out` + `transfer_in` en una sola inserción) y no puede superar lo que hay en el depósito (si hay 100, se pueden cargar 50). Cada producto tiene **Modificar**: *corregir conteo* (se escribe lo que hay de verdad y se registra un `adjustment` por la diferencia en la barra) o *devolver al depósito* (transferencia barra → depósito, no más de lo que hay en la barra). Sin depósito se ve la barra y se puede corregir el conteo. Nadie escribe el saldo (regla 10) |
| Inicio y cierre | Activa | Arriba, **fecha** (jornada, regla 27) y la **noche** de esa fecha (por defecto la en curso o la última). Se elige una barra y aparece la tabla **Producto · Inicio · Recarga · Vendido · Cierre**, con **filtro por categoría**. Inicio y cierre son las fotos `night_stock_snapshots`; con la noche en curso el cierre es el saldo actual. Recarga = suma de los `transfer_in` a esa barra dentro del horario de la noche: dos recargas se suman. **Vendido** = `sold_quantity` de `v_night_stock_summary` (archivo `12`) para el club, la noche y la barra: lo cobrado en todas las cajas de esa barra (sin fila = 0); no cuenta lo entregado por sustitución, así que Inicio + Recarga − Vendido puede no coincidir con Cierre si hubo sustituciones o ajustes (lo aclara una nota bajo la tabla). Al tocar un producto se ve inicio, recarga, vendido y cierre, y cada recarga con hora, quién (personal por nombre; un administrador de plataforma figura con su nombre de `club_admin_names`, archivo `19`, o "Administrador" si no lo cargó) y cantidad. Solo lectura; botón **Actualizar** (`inventory_movements` no está en Realtime) |
| Combos | Activa | Un combo es un producto con `kind = 'combo'` (archivo `17`): foto, categoría, **Inhabilitar / Habilitar** y **precio por barra** como un producto. Se arma eligiendo productos activos; por cada uno se ve su costo y su precio normal (por la cantidad) y se escribe el **precio individual en el combo**. Abajo: costo total, precio normal total, precio del combo, **margen** ($ y %) y **descuento** ($ y %). El precio del combo es la suma de los precios individuales y el costo la de los costos: **los calcula la base**, el panel nunca los escribe. **No tiene stock propio**: al venderse descuenta el de sus productos (regla 10). Lista con productos, costo, precio (y de barra), margen y estado |
| Promociones | Activa | Promociones del club sobre **un producto** (reglas 34 a 36). Lista con producto, descuento, vigencia, barras y estado (**Aplicándose ahora**, Fuera de horario, Vencida, Inactiva; lee `v_promotions_status`). **Nueva promoción** (pantalla completa: a la izquierda el catálogo de productos activos con filtro por categoría y búsqueda, se elige uno; a la derecha el formulario): nombre, tipo (porcentaje, monto fijo por unidad, NxM) con un ejemplo del descuento, fechas, días, franja horaria (happy hour; avisa si cruza la medianoche) y barras (ninguna = todas). **Editar** (igual, con el catálogo bloqueado): nombre, vigencia y barras; producto y descuento no cambian. Interruptor Activa con aviso al desactivar. Sin borrar |
| Cajas/Barras | Activa | **Cajas**: varias por club; cada una es una fila de `cash_registers` vinculada a una ubicación de stock (regla 12). **Barras**: varias por club; cada una es una fila de `inventory_locations` con `kind = 'bar'`. Cada caja tiene **Caja de Mercado Pago** (`mp_external_pos_id`, el `external_id` de la caja en Mercado Pago, sin espacios) con **Guardar** y **Verificar** (`mp-cuenta`) |
| Impuestos | Activa | Impuestos del club (sección 8) |
| Personal | Activa | Solo el personal de **ese** club: nombre, rol y **estado** (activo, bloqueado por intentos, inactivo). Alta con `admin-create-user`: cajero, Caja RRPP y barra con usuario + PIN; encargado (`club_admin`) y **Caja online** (`cashier_online`) con email + contraseña. **Editar** (`admin-update-user`): nombre, rol (entre Cajero, Caja RRPP y Barra; el de un encargado o una Caja online no cambia) y activo (nadie se desactiva a sí mismo). **Asignar** (`staff_assignments`, archivo `15`): un cajero, una Caja RRPP o una Caja online a **una caja** activa, un bartender a **una barra** activa, o sin asignar; columna "Asignado a". Pasar entre Cajero y Caja RRPP conserva la caja; pasar a Barra (o al revés) quita la asignación vieja. **Cambiar PIN** (`admin-reset-pin`; solo cajero, Caja RRPP y barra): se escribe dos veces, se valida como el alta y levanta el bloqueo por intentos; el PIN actual no se puede ver |
| Historial | Activa | Todo lo que se hizo desde el panel en el club (archivo `19`, `club_activity`): auditoría (productos, precios, precios por barra, combos, impuestos, categorías, cajas, barras, promociones, personal, noches, configuración: paleta y tope de Caja RRPP), movimientos manuales de stock y cambio en efectivo. Cada cambio con **qué** (antes → después), **quién** (personal por nombre; el administrador por su nombre de `club_admin_names`) y **hora** en la zona horaria del club. Filtro **desde/hasta** (por defecto los últimos 7 días; hasta 500 cambios). Arriba, **calendario del mes en curso** con sus días de la semana (lunes a domingo), como la grilla de GitHub (`club_activity_by_day`; más oscuro = más cambios); tocar un día filtra ese día; los días que todavía no llegaron no se tocan. Las fechas son del calendario del club, no la jornada. Solo lectura; botón **Actualizar** |
| Configuración | Activa | Preferencias del club (`club_settings`, archivos `20` y `24`). **Tope por noche de cada Caja RRPP** (`rrpp_night_limit`; vacío = sin tope, 0 o más): cuenta los descuentos más el costo de los free; no rechaza ventas, el exceso se ve en Ventas; queda en el Historial. **Paleta de colores** del panel: violeta (la de Onticket), azul, turquesa, esmeralda, ámbar, coral, rosa, grafito y, del archivo `21`, rojo (fuerte; en modo oscuro con fondo negro profundo), naranja, lima, cielo, índigo y fucsia. Una prueba del panel exige que las paletas de `lib/paletas.ts` sean las mismas que acepta la base y que todas tengan sus colores en `index.css`. Cada club guarda la suya; al entrar a un club el panel toma sus colores y al salir vuelven los de Onticket. Elegir una la aplica al momento y la guarda; si no se guarda, vuelve la anterior. La cambia el administrador o el encargado, y queda en el Historial. **Mercado Pago (Caja online)**: estado de la cuenta (alias, Prueba/Producción, desde cuándo), URL del webhook para copiar, Access Token y clave del webhook (campos de contraseña que se vacían al guardar; van a Vault por `mp-cuenta`), casilla "Son credenciales de prueba", Reemplazar y Desconectar |

**Mi perfil** (pie del menú, solo administradores de plataforma): nombre, apellido y teléfono propios (`platform_admins`, archivo `19`); el email es el de la cuenta y no se cambia. El nombre lo ven los encargados de sus clubs en el historial; el teléfono y el email, solo él.

**Botón maestro de la noche:** con un club seleccionado, la cabecera muestra **Iniciar noche** (pide el cambio de cada caja activa) o **Parar noche** (pide confirmación). Ver reglas 29 a 33.

**Estado del personal (lectura desde el panel):** `users` no expone `failed_attempts` ni `locked_until` (sección 5). Para mostrar "bloqueado" se usa la función `club_staff_status(p_club_id)` (archivo `10_estado_personal.sql`), que devuelve solo `(user_id, is_locked)` del club que gestiona quien llama. Es función y no vista porque una vista con `security_invoker` no puede leer `locked_until`.

## 5. Contratos entre capas

### Panel web → base (directo, con RLS)

| Tabla | Puede leer | Puede insertar | Puede modificar |
|---|---|---|---|
| `platform_admins` | solo la **propia** fila | no | `first_name, last_name, phone` de la propia fila (`full_name` lo arma la base; auditado sin el teléfono) |
| `club_settings` | sí | no (una fila por club, la crea la base) | `palette`, `rrpp_night_limit` (tope por noche de cada cajaRRPP; NULL = sin tope) |
| `clubs` | sí | `name, slug, timezone, business_day_start_hour, created_by_admin_id` (solo el administrador) | `name, slug, timezone, business_day_start_hour, active` (solo el administrador) |
| `products` | sí | `club_id, name, sku, category, category_id, cost, price, image_url, active, kind, units_per_box` (`category` texto es obsoleto: usar `category_id`; un combo se crea con precio y costo 0) | lo mismo sin `club_id` ni `kind`, más `deleted_at`. En un combo, precio y costo los calcula la base |
| `product_categories` | sí | `club_id, name, sort_order, active` | `name, sort_order, active, deleted_at` |
| `club_nights` | sí | `club_id` (la hora y el autor los pone la base) | `ended_at` (parar; una noche cerrada no cambia más) |
| `cash_register_floats` | sí | `club_id, night_id, cash_register_id, kind, amount, note` (solo con la noche abierta) | no |
| `night_stock_snapshots` | sí | no (la toma un trigger) | no |
| `combo_items` | sí | `club_id, combo_id, product_id, quantity, unit_price` (solo productos en un combo) | `quantity, unit_price`; quitar = **borrar** la fila (auditado) |
| `inventory_locations` | sí | `club_id, name, kind, active` | `name, kind, active, deleted_at` |
| `cash_registers` | sí | `club_id, name, inventory_location_id, active, mp_external_pos_id` | `name, inventory_location_id, active, deleted_at, mp_external_pos_id` |
| `taxes` | sí | `club_id, name, kind, percentage, fixed_amount, active` | lo mismo sin `club_id`. **Sin borrar** |
| `tax_payment_methods` | sí | `club_id, tax_id, method` | no; se **borran** filas |
| `product_location_prices` | sí | `club_id, product_id, location_id, price` (solo barras; una por producto y barra) | `price`; quitar = **borrar** la fila (auditado; vuelve el precio general) |
| `promotions` | sí | `club_id, product_id, name, kind, percentage, fixed_amount, buy_quantity, pay_quantity, starts_on, ends_on, weekdays, start_time, end_time, active` (solo productos comunes) | `name, starts_on, ends_on, weekdays, start_time, end_time, active`. Las condiciones no cambian. **Sin borrar** |
| `promotion_locations` | sí | `club_id, promotion_id, location_id` (solo barras; una por promoción y barra) | no; quitar = **borrar** la fila (auditado). Sin filas = todas las barras |
| `staff_assignments` | sí | `club_id, user_id, cash_register_id, location_id` (una por persona: caja si es cajero, barra si es bartender) | `cash_register_id, location_id`; quitar = **borrar** la fila (auditado) |
| `inventory_movements` | sí | `club_id, location_id, product_id, movement_type, quantity, note, occurred_at` (solo tipos manuales; el autor lo firma un trigger) | no |
| `sync_errors` | sí | no | `resolved_at, resolved_note` |
| `bar_redemptions` | sí | no (lo inserta la Edge Function `barra`) | no |
| `bar_stock_transfers` | sí | no (recargas y devoluciones de la PWA de barra por la Edge Function `barra`) | no |
| `qr_keys` | sí (solo llaves públicas) | no (Edge Function `qr-keys`) | no |
| `mp_accounts` | sí (cuenta conectada: collector, alias, modo, fechas; **nunca** el token ni la clave) | no (Edge Function `mp-cuenta`) | no |
| `online_charges` | sí | no (Edge Function `caja-online`) | no |
| `users` | sí, **sin** `pin_hash`, `failed_attempts`, `locked_until` | no (Edge Function) | no (Edge Function) |
| Ventas, saldos, alertas, auditoría | sí | no | no |

Funciones para `supabase.rpc`: `product_tax_preview(p_club_id, p_price, p_cost)`, `can_manage_club(p_club_id)` y `club_staff_status(p_club_id)` (devuelve `user_id, is_locked`; nunca contadores ni horas), `club_admin_names(p_club_id)` (devuelve `admin_id, full_name` del administrador del club; nunca email ni teléfono), `club_activity(p_club_id, p_from, p_to, p_limit)` y `club_activity_by_day(p_club_id, p_from, p_to)` (historial; fechas del calendario del club, como mucho 400 días).
Vistas: `v_club_daily_stats`, `v_sale_item_financials`, `v_sale_taxes_detail`, las de totales de cada impuesto `v_night_tax_totals` (por noche), `v_night_tax_by_method` (por noche, caja y método; archivo 31) y `v_club_daily_tax_totals` (por jornada), las de ventas y noche `v_sales_list`, `v_night_register_summary`, `v_night_stock_summary`, `v_sales_outside_night`, y las de control `v_sales_integrity_issues`, `v_ticket_number_conflicts`, `v_sale_tax_issues`, `v_sale_promotion_issues`, la de promociones `v_promotions_status`, la del historial `v_club_activity`, las de cajaRRPP `v_rrpp_night_totals` (por noche y cajaRRPP, con tope y exceso), `v_rrpp_daily_totals` (por jornada) y `v_rrpp_issues` (control), las de barra `v_bar_redemptions` (cada escaneo con su estado: `delivered`, `duplicate`, `waiting_sale`) y `v_bar_redemption_issues` (control, regla 47), y `v_pos_upload_issues` (control de lo que sube el posnet: caja distinta de la del token, turno de otra caja, costo distinto del catálogo; archivo `27`) y `v_bar_stock_transfer_issues` (recargas de barra con depósito insuficiente al llegar o fuera de noche; archivo `28`), y las de Caja online `v_online_charges` y `v_online_charge_issues` (archivo `29`).

### Edge Functions

| Función | Estado | Qué hace |
|---|---|---|
| `pos-login` | **Hecha, con pruebas, publicada** | `POST {club, usuario, pin}` → verifica hash y bloqueo → JWT propio (RS256, 1 h, claims `user_id`, `club_id`, `role` y `cash_register_id` o `location_id`). Sirve al posnet (cajero, Caja RRPP) y a la PWA de barra (bartender). Crea la llave del QR que falte y entrega las privadas que corresponden (regla 45). Una sola respuesta 401 para club, usuario o PIN equivocados (compara contra un hash señuelo si el usuario no existe); 423 bloqueado; 403 sin asignación. `GET` devuelve el JWKS que configura PowerSync |
| `qr-keys` | **Hecha, con pruebas, publicada** | `POST {club_id, accion}`: `asegurar` crea las que falten (barra del club y firma de cada caja activa); `rotar` retira las vigentes y crea nuevas. Privada a Supabase Vault, pública a `qr_keys`. Solo administrador o encargado del club; audita sin la llave; nunca devuelve una privada |
| `pos-upload` | **Hecha, con pruebas, publicada** | `POST {operaciones: [{op, tabla, id, datos}]}` con el JWT de `pos-login`. Aplica la cola del posnet. Solo INSERT en tablas permitidas, con `ON CONFLICT (id) DO NOTHING`. Todavía acepta de un bartender `bar_redemptions`, `sale_item_substitutions` y `bar_stock_transfers` (la PWA ya no lo usa: va por `barra`); quien lo hizo y `location_id` salen del JWT |
| `barra` | **Hecha, con pruebas, publicada** | Toda la PWA de barra, siempre online. `POST {accion, ...}` con el JWT de `pos-login` (solo `bartender` activo con barra asignada; si no, 401). Acciones: `contexto` (barra, noche abierta, llaves públicas, productos sin costo, cajas, categorías, depósitos), `retirar` (atómico: `ya_retirado` / `retirado` / `sin_conexion`, idempotente por id), `items` (de la venta, para sustituir), `sustituir`, `stock` (su barra y un depósito del club), `recargar`, `recargas` (de la noche, su barra) e `historial` (escaneos de todas las barras en la noche). Club, barra y persona salen del token; inserta con las mismas reglas de columnas que `pos-upload` (`prepararFila`). 400 pedido mal armado, 422 regla de negocio (con mensaje), 500 con CORS |
| `admin-create-user` | **Hecha, con pruebas, publicada** | Verifica `can_manage_club` con el JWT de quien llama, calcula el hash bcrypt del PIN, inserta en `users` y audita `user.created`. Encargado: crea el usuario de Supabase Auth y, si la fila falla, lo borra |
| `admin-update-user` | **Hecha, con pruebas, publicada** | Verifica `can_manage_club`; cambia nombre, rol (cajero ↔ barra) y activo; solo escribe lo que cambia y audita `user.updated` con antes y después. No acepta PIN, usuario ni club. 404 si la persona no es del club |
| `admin-reset-pin` | **Hecha, con pruebas, publicada** | `POST {club_id, user_id, pin}`. Verifica `can_manage_club`, valida el PIN como el alta, calcula el hash bcrypt, **levanta el bloqueo** (`failed_attempts = 0`, `locked_until = NULL`) y audita `user.pin_reset` con `unlocked` (sin PIN ni hash). Un encargado no tiene PIN (400). Un posnet sin conexión acepta el PIN viejo hasta sincronizar |
| `caja-online` | **Hecha, con pruebas, publicada** | Toda la Caja online, con la sesión de Supabase Auth (solo `cashier_online` activo con caja asignada; si no, 401). `POST {accion, ...}`: `contexto` (caja, barra, noche, productos con precio de barra y sin costo, categorías, cobro pendiente, estado de Mercado Pago), `cotizar`, `cobrar` (`{id, items, efectivo}`: crea el cobro en la base y la orden QR en Mercado Pago; devuelve el texto del QR), `estado` (lee la orden y la aplica), `cancelar` (si ya estaba pagada, la aplica) y `cobros` (de la noche). 400 pedido mal armado, 422 regla de negocio, 502 Mercado Pago caído (el cobro queda para reintentar) |
| `mp-webhook` | **Hecha, con pruebas, publicada** | Avisos de Mercado Pago (`?club=<id>`, evento Order). Verifica la firma con la clave del club y lee la orden de la API; nunca usa el cuerpo. 401 firma inválida o club sin cuenta; 200 aviso ignorado o rechazado por negocio (para que no reintente); 500 transitorio (reintenta) |
| `mp-cuenta` | **Hecha, con pruebas, publicada** | Administrador o encargado del club (`auth.getUser`). `conectar {access_token, webhook_secret, prueba}`: valida el token con `GET /users/me` (solo cuentas `MLA`) y guarda los dos secretos en Vault (`private.mp_account_install`, auditado sin secretos); `desconectar`; `verificar_caja {external_pos_id}`. Nunca devuelve un secreto |

- **`pos-login`, `pos-upload`, `barra`, `qr-keys`, `caja-online`, `mp-webhook` y `mp-cuenta` hablan con Postgres directo** (`SUPABASE_DB_URL`, librería `postgres`), cada transacción con `SET LOCAL ROLE service_role`: necesitan funciones de `private` (no están en la Data API), SAVEPOINT por operación y el SQLSTATE exacto. Las consultas viven en `consultas.ts` (y `pos-upload/aplicar.ts`, `barra/consultas.ts`) para probarlas contra Postgres real. Para deshacer una sola operación se usa `tx.subtransaccion` y nunca `SAVEPOINT` a mano: la librería relanza al final todo error que vio dentro de la transacción. Un parámetro `jsonb` se pasa como `$1::text::jsonb` (la librería codifica dos veces un texto que va a `jsonb`).
- **Secretos de `pos-login` y `pos-upload`:** `POS_JWT_PRIVATE_JWK` (JWK privado con `kid` y `alg`; se genera con `supabase/functions/pos-login/generar-llave-jwt.ts` y nunca va al repo), `POS_JWT_AUDIENCE` (por defecto `onticket-powersync`), `POWERSYNC_URL` y `PANEL_ORIGIN` (opcionales). En PowerSync, el JWKS es la URL `GET` de `pos-login`.
- **Respuestas de `pos-upload`:** 200 lote procesado (lo que falló por negocio quedó en `sync_errors`); 401 token inválido o persona que ya no es del posnet; 400 lote mal armado (error de la app); 413 cuerpo de más de 2 MB (la app parte la cola en lotes; de cada operación fallida `sync_errors` guarda como mucho 2 KB); 503 con `Retry-After` si falta un registro padre; 500 transitorio. Cada rol sube solo sus tablas y sus columnas (`pos-upload/validar.ts`): `club_id`, quien lo hizo y la barra salen del JWT; lo que calcula el servidor (`received_at`, `status`, `is_rrpp`, `catalog_unit_cost`, diferencias y datos del producto entregado en la sustitución) se descarta. La caja del token se sella en `sales` y `cash_shifts` (`token_cash_register_id`, archivo `27`). Solo `PUT`; `PATCH` y `DELETE` van a `sync_errors`. El rol se lee de la base.
- **Proyecto nuevo:** orden del SQL, secretos y publicación de todas las funciones en `supabase/NUEVO_PROYECTO.md` (sumar ahí cada función o archivo nuevo).
- **Publicar** (desde la carpeta raíz del repo, o con `--workdir`): `npx supabase functions deploy <nombre> --remote=<ref> --no-verify-jwt` (desde la CLI 3.x `--project-ref` está deprecado y se quita en la v4). Sin `verify_jwt` porque con las claves nuevas la verificación del gateway no sirve: cada función valida la sesión ella misma (`auth.getUser`) y responde 401/403. Después de publicar, conviene `npx supabase logout` (el token de la CLI administra toda la cuenta). Si el panel no encuentra una función, lo dice ("Falta desplegarla en Supabase").
- **Runtime de Supabase ≠ Deno local:** Supabase Edge Runtime no implementa `exportKey` de X25519 (`NotSupportedError: Not implemented`). Las llaves del QR se generan con `@noble/curves` (`_shared/llaves_qr.ts`, probado con los vectores de RFC 8032 y 7748 y con WebCrypto apagado), nunca con `crypto.subtle` para Ed25519/X25519. Todo handler va envuelto en `conErrorInterno` (`_shared/http.ts`): un error sin manejar responde 500 **con CORS** (sin CORS el navegador lo ve como "Sin conexión") y solo loguea el tipo de error.
- **Estructura de cada función:** `validar.ts` (reglas puras), `handler.ts` (flujo con dependencias inyectadas, se prueba sin red) e `index.ts` (conecta Supabase y bcrypt). Lo común va en `supabase/functions/_shared/`.
- **Claves:** `SUPABASE_SECRET_KEYS` y `SUPABASE_PUBLISHABLE_KEYS` (JSON con la clave `default`), con `SUPABASE_SECRET_KEY` y `SUPABASE_PUBLISHABLE_KEY` como respaldo en local. No usar `SUPABASE_SERVICE_ROLE_KEY` ni `SUPABASE_ANON_KEY`.
- **PIN:** de 6 a 8 dígitos y no trivial (ni repetidos como `111111` ni escaleras como `123456`). El hash viaja al posnet para validar sin conexión, así que un PIN corto se adivina rápido fuera de línea. La regla vive en `validar.ts` y el panel la repite como ayuda.
- Las funciones de administración (`admin-*`) **sí** responden 4xx (400 datos, 401 sin sesión, 403 club ajeno, 409 duplicado). La regla de "nunca 4xx" es solo de `pos-upload`.
- Nunca se loguea, se audita ni se devuelve un PIN, su hash o una contraseña: solo códigos de error.

- `club_id` y `user_id` salen **del JWT**, nunca del cuerpo del pedido. En `pos-upload`, `sales.cashier_user_id` = el `user_id` del JWT: si se aceptara del cuerpo, un posnet adulterado atribuiría la venta a un cajaRRPP (sin impuestos y con frees). El rol se lee de la base, no del claim (`is_rrpp` lo sella el servidor con el rol al recibir la venta).
- Clasificación de errores de Postgres en `pos-upload`:

| SQLSTATE | Significado | Qué hacer |
|---|---|---|
| `23503` | Falta el padre (un ítem antes que su venta). El retiro de barra ya no lo produce (regla 42) | Se deshace todo el lote y se responde 503; el intento queda en `sync_errors`. Pasados 30 minutos (hora del servidor) o 20 intentos, la operación queda en `sync_errors` y el lote sigue sin ella |
| Resto de la clase `23`, la `22` (dato mal formado), `P0001` y la `54` (pasa un límite) | Regla de negocio o dato que falla igual en cada intento | Se deshace solo esa operación, va a `sync_errors` y el lote sigue: 2xx |
| Red o base caída, conflicto de concurrencia, permisos mal configurados (`42*`) | Transitorio o error nuestro de configuración | 5xx para que el posnet reintente (la operación no se pierde) |

### PowerSync

- Se usan **Sync Streams** (las Sync Rules están en retirada). Cada stream filtra con `club_id = auth.parameter('club_id')`.
- **Instancia (PowerSync Cloud):** Client Auth sin Supabase Auth, JWKS URI = `GET pos-login`, audience `onticket-powersync`, siempre **Save and Deploy** (si no, `PSYNC_S2101`). La configuración guiada crea el usuario de replicación y publica **todas** las tablas: después se deja la publicación en las 28 con el SQL de `supabase/NUEVO_PROYECTO.md` (8.1). Ese archivo tiene el paso a paso completo.
- La publicación `powersync` lista 28 tablas (`bar_stock_transfers` del archivo 28, para las recargas de la barra; `bar_redemptions` y `qr_keys` del archivo 25, para que la PWA vea los retiros de otras barras y tenga las llaves públicas; `club_settings` del archivo 24, para que el posnet tenga el tope RRPP sin conexión; `09_powersync.sql`, más `club_nights`, `product_categories`, `staff_assignments`, `product_location_prices`, `combo_items`, `promotions`, `promotion_locations` y `sale_taxes` de los archivos 12, 13, 15, 16, 17, 18 y 23; el `09` las suma si se ejecuta después). `sale_item_components` no se publica: la arma el servidor.
- **Combos en el posnet:** se vende el combo como una línea de `sale_items` (`product_id` = el combo, `unit_cost` = la suma de costos). Al sustituir un producto de un combo, `sale_item_substitutions.component_product_id` dice cuál; en un producto común va vacío. No se publican `platform_admins`, `inventory_movements`, `stock_alerts` ni `audit_log`.
- **PWA de barra:** ya **no usa PowerSync** (2026-11-17): está siempre online con la Edge Function `barra`. Los streams `barra_*` se quitaron de `powersync/sync-config.yaml` (quedan en el historial de git). PowerSync es solo para el posnet. La publicación sigue con `bar_redemptions`, `qr_keys` y `bar_stock_transfers` (el posnet puede necesitarlas; no estorban).
- De `users` se envían solo las columnas necesarias. `pin_hash` viaja porque el posnet valida el PIN sin conexión; `failed_attempts` y `locked_until` no viajan.
- `payment_methods` no tiene columna `id`: sincronizar con `SELECT code AS id, ...`. El posnet ofrece solo los de `active = 1`.
- Bajan solo impuestos **activos**, y las ventas y retiros recientes o del turno, no todo el histórico.
- Tipos en SQLite: `numeric`, `uuid` y `timestamptz` llegan como texto; `boolean` como entero 0/1.

## 6. Base de datos

| Archivo | Contenido |
|---|---|
| `01_base_clubs_usuarios.sql` | Esquema `private`, funciones comunes, `payment_methods`, `platform_admins`, `clubs`, `users`, funciones de identidad |
| `02_catalogo_cajas_impuestos.sql` | `products`, `inventory_locations`, `cash_registers`, `cash_shifts`, `taxes`, `tax_payment_methods` |
| `03_ventas.sql` | `sales`, `sale_items`, `sale_payments`, `sale_status_events`, `sale_item_substitutions`, `sale_item_taxes` (reemplazada por `sale_taxes` en el `23`) |
| `04_stock.sql` | `inventory_movements`, `inventory_balances`, `stock_alerts` |
| `05_auditoria_y_errores.sql` | `audit_log`, `sync_errors` |
| `06_reglas_de_negocio.sql` | Todos los triggers |
| `07_reportes.sql` | Vistas y `product_tax_preview` |
| `08_seguridad.sql` | RLS y permisos |
| `09_powersync.sql` | Publicación y plantilla del rol de replicación |
| `10_estado_personal.sql` | `club_staff_status`: estado de bloqueo del personal para el panel |
| `11_metodos_de_pago.sql` | Métodos comunes (PIX, Transferencia, Efectivo), columna `active`, trigger que impide sumar un método inactivo a un impuesto, `product_tax_preview` solo con métodos activos |
| `12_noches_y_cambio.sql` | `club_nights`, `night_stock_snapshots`, `cash_register_floats`, `sales.night_id`, triggers de iniciar/parar, vistas de ventas y resumen, tablas en `supabase_realtime` |
| `13_categorias.sql` | `product_categories` (con "Vaso" en todo club, también los nuevos), `products.category_id` |
| `14_fotos_productos.sql` | Bucket `product-images` (público solo lectura, 2 MB, JPG/PNG/WebP), políticas de Storage por carpeta `<club_id>/` y `CHECK` para que `products.image_url` solo apunte a una foto del mismo club |
| `15_asignaciones_personal.sql` | `staff_assignments`: cajero → una caja, bartender → una barra (activas, del mismo club); una por persona; cambiar el rol la quita; auditoría |
| `16_precios_por_barra.sql` | `product_location_prices`: precio de un producto por barra (sin fila = precio general), auditoría y `v_register_product_prices` (precio que cobra cada caja) |
| `17_combos.sql` | `products.kind`, `combo_items`, precio y costo del combo calculados, `sale_item_components` (foto de la composición al vender), stock de sus productos y sustitución dentro del combo. Reemplaza las funciones de venta y sustitución del `06` |
| `18_promociones.sql` | `promotions` (porcentaje, monto fijo por unidad, NxM; vigencia por fechas, días de la jornada y franja), `promotion_locations`, foto de la promoción y descuento en `sale_items`, `private.promotion_in_schedule`, `v_promotions_status`, `v_sale_promotion_issues`, y `v_sale_item_financials` / `v_club_daily_stats` con `promotion_discount` |
| `19_historial_y_perfil.sql` | `platform_admins` con `first_name`, `last_name`, `phone` (el administrador edita su fila; `full_name` lo arma un trigger; auditoría `platform_admin.updated` sin el teléfono), `club_admin_names` (`SECURITY DEFINER`: solo el nombre, filtrado por `visible_club_ids`), `v_club_activity` (auditoría + stock manual + cambio en efectivo, con nombre de quién y de qué), `club_activity`, `club_activity_by_day` |
| `20_configuracion_club.sql` | `club_settings`: una fila por club (creada por un trigger al crear el club y para los existentes) con `palette` (texto + `CHECK`); el panel solo la modifica; auditoría `club_settings.updated` sobre el club |
| `21_mas_paletas.sql` | Más paletas en el `CHECK` de `club_settings.palette`: rojo, naranja, lima, cielo, índigo y fucsia |
| `22_unidades_por_caja.sql` | `products.units_per_box` (2 a 1000; NULL = no viene por caja; solo productos comunes), permiso del panel para escribirlo al crear y editar |
| `23_impuestos_por_venta.sql` | Impuestos **una vez por carrito**: `sale_taxes` (una fila por venta e impuesto, solo agregar) reemplaza a `sale_item_taxes`; `v_sale_taxes_detail` con noche y jornada; `v_sale_tax_issues` con el recálculo por venta; `v_sale_item_financials` reparte el impuesto entre las líneas; `v_club_daily_stats` suma desde `sale_taxes`; totales por impuesto `v_night_tax_totals` y `v_club_daily_tax_totals` |
| `24_caja_rrpp.sql` | Rol `cashier_rrpp` (cajero ↔ cajaRRPP conserva la caja): `sales.is_rrpp` (lo pone el servidor según el rol al recibir la venta), `sale_items.rrpp_kind/rrpp_value/rrpp_reason` (fijo **por unidad**; el monto va en `discount_amount`), ventas sin impuestos, tope `club_settings.rrpp_night_limit` (el reporte usa el vigente), `v_rrpp_night_totals`, `v_rrpp_daily_totals`, `v_rrpp_issues`; reemplaza `v_sale_item_financials`, `v_club_daily_stats` y `v_sales_list` (reglas 37 a 41) |
| `25_barra_retiros.sql` | PWA de barra (reglas 42 a 47): `bar_redemptions` (retiro sin clave foránea a la venta; crea el `sale_status_events` al instante o cuando la venta llega, en orden de llegada; `received_at` del servidor; solo agregar), `qr_keys` (solo públicas: Ed25519 por caja y X25519 por club, una vigente de cada una; se retiran, no se borran ni vuelven), `v_bar_redemptions`, `v_bar_redemption_issues`, publicación en `powersync` y `supabase_realtime` |
| `26_llaves_qr_y_login_posnet.sql` | Funciones para las Edge Functions, solo `service_role`: `private.qr_key_install` (pública a `qr_keys`, privada a Vault con nombre `onticket_qr_key:<id>`; sin rotar no duplica; rotar retira la anterior; audita sin la privada), `private.qr_private_keys_for` (cajero: la de su caja; bartender: las de barra vigentes o retiradas hace menos de 48 h; nadie más) y `private.pos_login_attempt` (5 fallos → 15 minutos, auditado). Requiere Vault (Supabase lo trae activo) |
| `27_controles_posnet.sql` | Controles de lo que sube el posnet (revisión de seguridad): `sales` y `cash_shifts.token_cash_register_id` (caja del token, la sella `pos-upload`), `sale_items.catalog_unit_cost` (costo del catálogo al recibir, lo pone un trigger), sustitución con nombre, precio (el de la barra si tiene) y costo del entregado copiados del catálogo (reemplaza la función del `17`), y `v_pos_upload_issues` (`register_not_in_token`, `shift_of_other_register`, `shift_not_in_token`, `cost_mismatch`). No rechaza ventas |
| `28_recargas_barra.sql` | Recargas y devoluciones del bartender desde la PWA (sección 3 bis): `bar_stock_transfers` (id del aparato, solo agregar; barra y depósito del club, sin combos), los movimientos `transfer_out` + `transfer_in` firmados por el bartender (`inventory_movements.bar_stock_transfer_id`), `night_id` y `source_balance` (saldo del origen, con candado por origen y producto) sellados por la base, `bar_redemptions.night_id` (lo pone la base), `v_bar_stock_transfer_issues` (`insufficient_source`, `outside_night`), publicación en `powersync`. No rechaza recargas (regla 15) |
| `29_caja_online.sql` | Caja online (reglas 48 a 56): rol `cashier_online` (email + contraseña, rol fijo, asignado a una caja), método `mercadopago`, `cash_registers.mp_external_pos_id`, `mp_accounts` (secretos en Vault: `private.mp_account_install`, `mp_account_disconnect`, `mp_credentials_for`), `online_charges` (cobro cotizado por la base, pago mixto, guarda de columnas), `private.online_cashier`, `online_quote`, `online_taxes`, `online_charge_create`, `online_charge_attach_order`, `online_charge_settle` (crea la venta entregada con el candado por venta) y `online_charge_cancel`, todas solo `service_role`; vistas `v_online_charges` y `v_online_charge_issues` |
| `30_caja_online_stock.sql` | Stock en la Caja online (regla 50 bis): `private.online_bar_stock` (saldo de la barra menos lo reservado por cobros pendientes; combos por su producto más escaso) y `online_charge_create` que no cobra sin stock en la barra, con candado por barra. Confirmar un pago no se rechaza |
| `31_impuestos_por_metodo.sql` | `v_night_tax_by_method` (noche, caja, impuesto, método): reparte el impuesto de cada venta entre sus pagos de los métodos que lo disparan, en proporción a lo pagado (el último se lleva el redondeo). Lo usa el resumen de Ventas |
| `90_datos_demo.sql` | Opcional: club demo |
| `99_reset_desarrollo.sql` | **Destructivo**: borra todo (solo desarrollo) |

- Cada archivo es una transacción y se pega completo en el SQL Editor, en orden.
- Cambios nuevos: archivos `10` a `89`. **Nunca editar un archivo ya ejecutado en un entorno con datos reales.** En desarrollo se puede reiniciar con el 99.

### Convenciones de SQL (las verifica la prueba `040_calidad_esquema`)

- Nombres siempre calificados: `public.tabla`, `private.funcion`.
- Funciones internas en `private`; en `public` solo lo que el panel llama por RPC.
- Toda función lleva `SET search_path = ''`. `SECURITY DEFINER` solo en tres casos: un trigger que debe escribir lo que quien dispara no puede; una función de lectura que entrega un **dato derivado** de una columna secreta sin exponerla (`club_staff_status`), que filtra ella misma por `private.visible_club_ids()` y lleva su mutación; o el acceso a **Supabase Vault** de las funciones del archivo `26`, ejecutables solo por `service_role`.
- A toda función nueva se le quita `EXECUTE` a `PUBLIC` y `anon`, y se otorga solo a quien corresponde.
- Toda tabla nueva: `id uuid`, `club_id` con clave foránea a `clubs`, claves compuestas, **un índice por cada clave foránea**, `COMMENT ON TABLE`, RLS, políticas y permisos explícitos **incluido `service_role`** (Supabase ya no expone las tablas nuevas por su cuenta).
- Permisos de escritura del panel **por columna**.
- Vistas con `security_invoker = true`.
- Texto + `CHECK` (o tabla de referencia) en lugar de `ENUM`, `DOMAIN` o columnas `GENERATED`: viajan sin sorpresas a SQLite.
- `timestamptz` siempre; `numeric` para dinero; nunca `real`, `double precision` ni `money`.
- Nombres: `idx_<tabla>_<columnas>`, `uq_<tabla>_<columnas>`, `trg_<tabla>_<qué hace>`, `<tabla>_<regla>` para constraints, `v_<nombre>` para vistas.
- Errores de reglas de negocio con `ERRCODE = 'check_violation'`; "todavía no llegó el padre" con `'foreign_key_violation'`.
- Identificadores en inglés; comentarios en español y en ASCII (sin tildes) para copiar y pegar sin problemas de codificación.
- Las políticas de lectura se prueban también con `INSERT ... RETURNING`: es lo que envía `supabase-js` con `.insert().select()`, y una fila recién creada todavía no figura en `visible_club_ids()` dentro de la misma sentencia (por eso `clubs_select` tiene una segunda condición).
- Al agregar una tabla, vista o función: sumarla a `08_seguridad.sql` (o repetir su patrón), a `99_reset_desarrollo.sql` y, si el posnet la necesita, a `09_powersync.sql`.

## 7. Pruebas: siempre

**Nada está hecho sin pruebas pasando.** Antes de cerrar cualquier tarea:

1. Escribir o actualizar las pruebas de la capa que se tocó.
2. Correr **toda** la suite de esa capa y mostrar la salida.
3. Un bug se corrige escribiendo **primero** la prueba que lo reproduce y viéndola fallar.
4. Una regla nueva de seguridad, stock, impuestos o reportes agrega también su **mutación**.

| Capa | Herramienta | Comando |
|---|---|---|
| Base de datos | SQL con `ASSERT`, en transacción con `ROLLBACK` | `bash supabase/tests/run.sh` |
| Las propias pruebas | Mutación: rompe una regla y exige que la suite lo note. Distingue "no detectada" (falta una prueba) de "error de entorno" (la base no respondió) | `bash supabase/tests/mutaciones.sh` |
| Edge Functions | `deno test` | `deno test --allow-env supabase/functions` (sin Deno instalado: `npx --yes deno@2.5.6 test --allow-env supabase/functions`). La integración contra Postgres real (`supabase/functions/integracion_test.ts`) se saltea sin `ONTICKET_TEST_DB_URL`: preparar la base con `bash supabase/tests/base_funciones.sh` y correr con `--allow-net` |
| Panel web | Vitest + React Testing Library; integración contra Supabase local; diseño responsive probado en 375, 768 y 1280 px sin scroll horizontal (regla 28) | `npm test` en `admin/` |
| App Kotlin | JUnit y pruebas instrumentadas | `./gradlew test connectedAndroidTest` |
| Sincronización | Dos posnets sin conexión, de extremo a extremo | por definir con `sync-engineer` |

Las pruebas SQL usan las variables `PG*` (con Supabase local: `PGHOST=127.0.0.1 PGPORT=54322 PGUSER=postgres PGPASSWORD=postgres`). Sin `psql` en la máquina, sirve un Postgres 15 descartable en Docker: copiar `supabase/` al contenedor (`docker cp`) y correr `run.sh` adentro. Para `mutaciones.sh` hace falta además `python3` en el contenedor. `run.sh` crea bases temporales y corre todo **dos veces**: con los permisos por defecto cerrados (Supabase actual) y abiertos (Supabase anterior). También verifica que el reinicio y la recarga funcionen.

| Prueba | Cubre |
|---|---|
| `010_stock_sobreventa_sustitucion` | Sobreventa, sustitución, finanzas, retiro duplicado, ventas inmutables, códigos de error, ubicación de la reversa |
| `020_impuestos` | Vista previa, impuestos por método de pago (`v_night_tax_by_method`: pago mixto repartido, suma = total), cálculo una vez por carrito (el fijo no se multiplica por unidades), pago mixto, reparto por línea, reintento sin duplicar, activar y desactivar, historial intacto, jornada, estadísticas, totales por noche y por jornada (venta sin noche fuera de la noche), control de montos mal calculados, encargado, aislamiento |
| `030_seguridad` | Cada rol: qué ve, qué puede y qué no; secretos; permisos por columna; auditoría; altas con `RETURNING` |
| `040_calidad_esquema` | Revisa el catálogo de Postgres: RLS, índices, `search_path`, permisos, tipos, publicación |
| `050_estado_personal` | `club_staff_status`: bloqueado, bloqueo vencido, aislamiento entre clubs y administradores, encargado, `anon`, sin columnas de más |
| `060_noches` | Iniciar y parar, una sola noche abierta, foto de stock, cambio inicial, refuerzo y corrección, efectivo esperado, cajas cerradas al parar, no reabrir, venta fuera de noche, aislamiento |
| `070_categorias` | "Vaso" por defecto (también en clubs nuevos), nombres únicos, categoría de otro club rechazada, auditoría, aislamiento |
| `080_fotos_productos` | Bucket público con límites, subir/mover/borrar solo en la carpeta del club propio, aislamiento entre administradores, `anon` sin listar ni subir, `image_url` solo del bucket y del club |
| `090_asignaciones` | Cajero solo a caja y bartender solo a barra activas, encargado sin asignación, una por persona, otro club rechazado, cambio de rol la quita, auditoría, aislamiento, `anon` |
| `100_precios_por_barra` | Caja de la barra VIP cobra su precio y las demás el general, solo barras, uno por producto y barra, no cambia de producto/barra/club, auditoría con precio anterior y nuevo, aislamiento, encargado, `anon` |
| `110_combos` | Precio y costo = suma (nadie los escribe), costo que llega al combo, sin combos dentro de combos, sin stock propio, venta que descuenta sus productos y guarda la foto, reintento sin duplicar, sustitución dentro del combo con límites y reversa, auditoría, aislamiento, encargado, `anon` |
| `120_promociones` | Límites de cada tipo, solo productos y solo barras, condiciones fijas (también para `service_role`), vigencia con horas fijas (jornada, franja que cruza la medianoche, fechas) y ahora, venta con descuento y reintento, impuesto sobre lo cobrado, reportes con el descuento aparte de la sustitución, control de descuentos mal calculados, auditoría, aislamiento, encargado, `anon` |
| `130_historial_y_perfil` | Perfil propio (solo nombre, apellido y teléfono; ni email, ni activo, ni ficha ajena), `full_name` armado, teléfono con formato, auditoría sin teléfono; `club_admin_names` solo para el club propio y sin datos de contacto; historial con cambio de precio, compra de stock, noche y cambio en efectivo con quién y qué; sin movimientos del posnet; días en la zona del club (23:30 del 14 es del 14); límite, orden y tope de 400 días; encargado, aislamiento, `anon` |
| `140_configuracion_club` | Fila por club (también en clubs nuevos), paleta por defecto y válida, solo se cambia la paleta (ni club, ni insertar, ni borrar), auditoría con antes y después y en el historial, encargado, aislamiento, `anon` |
| `160_caja_rrpp` | Alta con PIN y asignación a caja, `is_rrpp` lo pone el servidor y no cambia, venta sin impuestos, descuento % y fijo, free con margen −costo, motivo obligatorio, promoción y RRPP juntos rechazados, bajo costo, cajero común e impuestos marcados (no rechazados), tope por noche, reportes, reintento, auditoría del tope, encargado, aislamiento, `anon` |
| `170_barra_retiros` | Venta ya sincronizada → Retirado al instante; venta sin conexión → retiro esperando ("Sin Internet") y Retirado al llegar la venta; doble escaneo (vale el primero en llegar, no la hora del aparato); ticket ya retirado; reintento sin duplicar; solo en una barra; solo agregar; `received_at` del servidor; control (venta que no llega, total y número distintos, no es barra, llave desconocida o de cifrado); llaves (una vigente, solo públicas, se retiran y no vuelven, no se borran); panel solo lee; encargado, aislamiento, `anon` |
| `180_llaves_y_login` | Llaves en Vault y nunca en una tabla ni en la auditoría, sin rotar no duplica, rotar retira, caja de otro club o inactiva rechazada, caja desactivada retira su llave; el cajero recibe solo la llave de su caja, el bartender solo las de barra (vigente y retirada hace menos de 48 h), nadie más ni una persona inactiva; 5 fallos bloquean 15 min y se audita, un acierto limpia sin levantar un bloqueo ajeno, bloqueo vencido arranca de cero, cien pedidos a la vez solo comparan 5 PIN; solo `service_role` ejecuta y nadie lee Vault. La integración (`integracion_test.ts`) repite el bloqueo y la venta con su retiro en conexiones simultáneas |
| `190_controles_posnet` | Caja del token sellada; venta con caja distinta a la del token o con un turno de otra caja, turno de otra caja y costo distinto del catálogo quedan marcados sin rechazar; el costo del catálogo no lo decide quien inserta; la sustitución toma nombre, costo y precio de barra (o general) del catálogo; panel solo lee; encargado, aislamiento, `anon` |
| `200_recargas_barra` | Recarga y devolución mueven depósito y barra con dos movimientos firmados por el bartender; reintento sin duplicar; saldo del origen y noche los pone la base (lo que manda el aparato se ignora, también la noche del escaneo); depósito insuficiente aceptado, con alerta y marcado; fuera de noche marcado; solo barra y depósito del club, sin combos, cantidades válidas; solo agregar; en el Historial con el nombre; panel solo lee (ni permiso de insertar), encargado, aislamiento, `anon` |
| `220_caja_online_stock` | Sin stock en la barra no se cobra (el depósito no cuenta), el mismo producto en dos líneas o dentro de un combo suma, combo limitado por su producto más escaso, lo pendiente de otra caja de la misma barra está reservado y se libera al cancelar, un pago confirmado se aplica aunque el stock haya bajado (con alerta), disponible nunca negativo, solo `service_role` |
| `210_caja_online` | Rol y login (activo, con caja), invisible para el panel; cuenta en Vault (reemplazar retira la anterior y borra sus secretos, nada en la auditoría, formato y modo del token); cotización con precio de barra, 2x1, promoción de otra barra, producto inactivo; cobro mixto con impuesto proporcional y QR guardado; reintento; cobro ajeno; uno pendiente por caja; confirmar dos veces = una venta `OL-` entregada con stock; monto distinto sin venta; pago tardío; vencido; solo efectivo; caja sin Mercado Pago; cajero inactivo; panel solo lee, otro administrador no ve nada, `anon` |
| `150_unidades_por_caja` | Alta y edición con unidades por caja, límites 2 a 1000, combos sin caja, auditoría, la compra por cajas entra en unidades, otro club, encargado, `anon` |

Escenarios que siempre deben tener prueba: dos cajas venden la última unidad; la barra retira un ticket de una venta hecha sin conexión y la venta queda Retirado al sincronizar; sustitución con sus números; reintento sin duplicar; impuestos con pago mixto y desactivación; aislamiento entre clubs y entre administradores; retiro duplicado; evento que llega antes que su venta; el posnet no puede modificar ni borrar.

## 8. Panel web: especificación

**Configuración.** Variables `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY`, y `VITE_SUPABASE_FUNCTIONS_REGION` = la región de la base (este proyecto: `us-west-2`). Sin ella, Supabase corre las Edge Functions cerca de quien llama (Argentina → San Pablo) y cada consulta a la base cruza el continente: medido el 2026-11-17, 2 a 9 s por pedido. Con ella, `lib/region.ts` agrega `forceFunctionRegion` a toda llamada a `/functions/v1/` (el encabezado `x-region` choca con CORS). Las claves `anon` y `service_role` antiguas están en retirada: no usarlas. La clave secreta nunca va al navegador.

**Impuestos** (por club seleccionado)
- Lista con nombre, tipo (`3 %` o `$50 por venta`), métodos de pago e **interruptor Activo**.
- Crear y editar: nombre, tipo, valor y casillas de métodos de pago (al menos una; leer las opciones **activas** de `payment_methods`; un método inactivo que el impuesto ya usa aparece como "(ya no se usa)" solo para poder quitarlo).
- Al desactivar, avisar: *"Las ventas anteriores conservan este impuesto. Desde ahora no se aplicará a ventas nuevas."*
- Sin botón de borrar.

**Formulario de producto.** Al escribir precio y costo (con espera de unos 300 ms), llamar a `product_tax_preview` y mostrar por método de pago: cada impuesto con su **nombre** y monto, total de impuestos, neto y **margen después de impuestos** en monto y porcentaje. No recalcular en el navegador.

**Reportes.** `v_club_daily_stats` (por club y jornada), `v_sale_item_financials`, `v_sale_taxes_detail`, y cuánto se pagó de cada impuesto: `v_night_tax_totals` (por noche) y `v_club_daily_tax_totals` (por jornada; un período se arma sumando jornadas).

**Alertas para el encargado.** `stock_alerts` abiertas, `sync_errors` sin resolver, `v_sale_tax_issues`, `v_sale_promotion_issues`, `v_rrpp_issues`, `v_sales_integrity_issues`, `v_ticket_number_conflicts`, `v_bar_redemption_issues`, `v_pos_upload_issues`.

**Diseño responsive.** Regla 28 aplicada al panel: en teléfono, la navegación pasa a un menú desplegable, las tablas de reportes y de productos se muestran como listas o con scroll horizontal dentro de su propio contenedor (nunca en la página entera), y los formularios de una columna. Las casillas y botones tienen un área táctil de al menos 44 px. Los componentes de shadcn/ui se adaptan con clases de Tailwind por breakpoint, y el tema claro y oscuro funciona en todos los anchos.

**Sin autocompletado.** Los campos (`components/ui/input.tsx`) llevan `autoComplete="off"` por defecto: el navegador no sugiere lo escrito antes. El login lo pide explícito (email y contraseña) para los gestores de contraseñas.

**Navegación.** El club y la sección quedan en la dirección (`#/club/<id>/<sección>`, `lib/ruta.ts`): recargar vuelve al mismo lugar y Atrás/Adelante funcionan. No es seguridad: el club se vuelve a leer con RLS y, si no se ve, el panel vuelve a la lista de clubs. Cerrar sesión borra la dirección.

**Caché y velocidad.** Cada pedido a Supabase es un viaje por internet (100 a 300 ms) aunque la base conteste en 1 o 2 ms. `lib/datos.ts` guarda 60 s lo que cambia poco (clubs, productos, categorías, barras, cajas, métodos de pago, impuestos, personal, asignaciones, combos, precios por barra, promociones, nombres de administradores, configuración del club: paleta y tope RRPP). Toda función que escribe llama a `invalidarCache`, y cambiar de sesión lo vacía. **No** se guardan ventas, stock, noches, el estado de las promociones, el resumen y las alertas de Caja RRPP, lo vendido por barra de Inicio y cierre ni el historial. Cada pantalla lanza sus pedidos en paralelo. Una lectura nueva que se agregue al caché, o una escritura nueva, lleva su prueba en `lib/cache.test.ts`.

**Sin sesión no hay datos**: tratar bien las listas vacías y los errores de permiso.

## 9. Agentes (`.claude/agents/`)

La sesión principal es el **orquestador**: aclara el pedido, reparte, verifica y actualiza la documentación.

```
1. Orquestador       aclara el requisito y las reglas que toca (secciones 4 y 5)
2. db-architect      migración + RLS + permisos + triggers
3. qa-test-engineer  pruebas de la base (antes o junto con el paso 2)
4. edge-functions-dev / admin-panel-dev / bar-pwa-dev / pos-android-dev   su capa, con pruebas
   qr-crypto-engineer   formato y vectores del QR antes de que caja y barra lo implementen
5. sync-engineer     Sync Streams y escenarios sin conexión
6. qa-test-engineer  corre todo; puede vetar el cierre
7. security-reviewer revisa antes de cerrar
8. Orquestador       actualiza CLAUDE.md, 00_LEEME.md y el reset
```

| Agente | Trabajo | Dueño de |
|---|---|---|
| `db-architect` | Esquema, migraciones, RLS, permisos, triggers, vistas | `supabase/sql/` |
| `qa-test-engineer` | Pruebas de todas las capas y mutaciones. **Puede vetar** | `supabase/tests/` y las pruebas de cada capa |
| `edge-functions-dev` | `pos-login`, `pos-upload`, `qr-keys`, `admin-create-user`, `admin-reset-pin` | `supabase/functions/` |
| `admin-panel-dev` | Panel React (salvo la barra) | `admin/` |
| `bar-pwa-dev` | PWA de barra: login de barra, escáner, retiro (Retirado / Sin conexión / Ya retirado), sustitución, stock y recargas, siempre online con la Edge Function `barra`, instalable | `admin/src/features/barra/`, manifiesto y service worker |
| `qr-crypto-engineer` | Formato del QR, firma Ed25519, cifrado X25519 + AES-GCM, rotación, vectores compartidos TS/Kotlin | `qr/`, `admin/src/lib/qr/` |
| `mercadopago-dev` | Mercado Pago: API de Orders con QR dinámico, webhook y su firma, cuenta del club en Vault, Caja online y `docs/MERCADO_PAGO.md` | `supabase/functions/caja-online/`, `mp-webhook/`, `mp-cuenta/`, `_shared/mercadopago.ts`, `admin/src/features/caja-online/` |
| `pos-android-dev` | App Kotlin (caja y Caja RRPP; sin modo barra) | `app-pos/` |
| `sync-engineer` | Sync Streams, esquema del cliente, escenarios sin conexión | `powersync/` |
| `security-reviewer` | Revisión rápida de las reglas de `CLAUDE.md` (solo lectura) | nada: informa |
| `cybersecurity-auditor` | Auditoría completa de seguridad de todo el proyecto: secretos, SQL, Edge Functions, panel, app, sincronización, dependencias (solo lectura) | nada: informa, con severidad y corrección |
| `project-architect` | Estructura de directorios, configuración compartida y marco de pruebas de cada capa | configuración común del repo |
| `shadcn-ui-specialist` | shadcn/ui en `admin/`: componentes, tema claro y oscuro, accesibilidad, diseño responsive | `admin/components.json`, `admin/src/components/ui/` |
| `supabase-platform` | Supabase CLI, `config.toml`, migraciones, claves, cliente `supabase-js`, Auth y Data API | `supabase/config.toml`, cliente del panel |

**Regla común a todos:** toda funcionalidad nueva lleva sus pruebas, y no se da por cerrada sin correrlas y mostrar la salida (sección 7).

## 10. Estado y hoja de ruta

**Hecho y probado:** esquema completo (archivos 01 a 31, con el rol cajaRRPP, con impuestos una vez por carrito y sus totales por noche y jornada, noche, cambio en efectivo, categorías, fotos, asignaciones, precio por barra, combos, promociones, historial, perfil del administrador y configuración del club), datos demo, reinicio, la suite SQL con sus mutaciones, las definiciones de los 14 agentes en `.claude/agents/`, las Edge Functions `admin-create-user` y `admin-update-user`, y en el panel: login, menús, clubs, ventas en tiempo real con filtros y detalle, botón Iniciar/Parar noche con cambio por caja, inicio y cierre de cada barra por noche, productos con categorías, stock de depósito y precio por barra, combos, promociones, stock en barra, cajas y barras, impuestos, personal (alta, estado, edición y asignación a caja o barra), historial de cambios con calendario de actividad del mes, Mi perfil, configuración con paleta de colores por club y navegación que sobrevive a recargar.

**Aplicado en el proyecto de Supabase de desarrollo** (verificado el 2026-11-17, noche): archivos **01 a 31**, con el `09`: la publicación `powersync` tiene las **28** tablas. **Las diez Edge Functions están publicadas** (sin `verify_jwt`): `pos-login`, `pos-upload`, `barra`, `qr-keys`, `admin-create-user`, `admin-update-user`, `admin-reset-pin`, `caja-online`, `mp-webhook` y `mp-cuenta`. Una cuenta de **prueba** de Mercado Pago está conectada en el club de prueba y la Caja online cobró con QR real de prueba (efectivo, Mercado Pago y mixto). Historia: La configuración guiada de PowerSync había sumado 7 de más (`platform_admins`, `audit_log`, `inventory_movements`, `stock_alerts`, `sale_item_components`, `cash_register_floats`, `night_stock_snapshots`) y se quitaron. Secreto `POS_JWT_PRIVATE_JWK` cargado. Edge Functions publicadas (sin `verify_jwt`): `pos-login`, `qr-keys` y `pos-upload` (el 2026-11-16; `GET pos-login` devuelve el JWKS solo con la parte pública) y `admin-create-user` y `admin-update-user` (vueltas a publicar el 2026-11-16, con Caja RRPP). Verificado también: `postgres` puede hacer `SET ROLE service_role`, crear secretos de Vault y leer `vault.decrypted_secrets`. El 2026-11-17 un bartender entró con PIN real a la PWA (después de corregir dos fallas que solo aparecían en el servidor; ver abajo).

**PowerSync Cloud (2026-11-17):** instancia `https://6afc05a82134e1729a37c0d9.powersync.journeyapps.com` (responde `/probes/liveness`), conectada con el usuario que crea la configuración guiada (`powersync_<algo>`, replicación y solo lectura), con un slot de replicación activo. Sync Streams desplegados. Client Auth: al primer intento la barra recibió `PSYNC_S2101` (PowerSync nunca había pedido el JWKS: hay que **Save and Deploy**); **pendiente** confirmar que PowerSync pida el JWKS de `pos-login` y que la barra sincronice. Desde el 2026-11-17 la instancia es **solo para el posnet** (la barra ya no la usa; `VITE_POWERSYNC_URL` en `admin/.env` sobra y se puede borrar). El `powersync_role` de la plantilla del `09` no se usa (se puede borrar con `DROP ROLE`). Guía completa para un proyecto nuevo: `supabase/NUEVO_PROYECTO.md`.

**Hecho y probado (2026-11-16):** barra en PWA, base de datos (archivo `25`, prueba `170` y sus mutaciones). Edge Functions `pos-login`, `qr-keys` y `pos-upload` con su SQL (archivo `26`, prueba `180` y sus mutaciones), pruebas unitarias e integración contra Postgres real. Formato del QR `OT1` (`qr/FORMATO.md`, 30 vectores en `qr/vectores.json`, generador `qr/generar-vectores.mjs --check`) y el módulo de la barra `admin/src/lib/qr/` (66 pruebas).

**Hecho y probado (2026-11-17):** PWA de barra en `admin/src/features/barra/`: login con dos modos (Administración / Barra), sesión y llaves en IndexedDB, base local con PowerSync web (se carga solo en modo Barra), escáner con la cámara (BarcodeDetector o jsQR) y código a mano, Retirado / Sin Internet / Ya retirado / Ticket inválido, sustitución (también en combos), cola a `pos-upload` (parte el lote ante 413, pide el PIN ante 401), instalable (manifiesto, service worker que guarda la app y el SQLite en WebAssembly, íconos). Sync Streams de la barra en `powersync/`. 51 pruebas de la barra (tickets firmados de verdad con `qr/vectores.json`). (Reemplazado esa misma madrugada: la barra quedó siempre online con la Edge Function `barra`, sin PowerSync; ver abajo.)

**Hecho y probado (2026-11-17, tarde):**
- Edge Function `admin-reset-pin` y el botón **Cambiar PIN** en Personal (levanta el bloqueo; auditado `user.pin_reset`).
- Fallas que solo aparecían en Supabase: las llaves del QR ahora se generan con `@noble/curves`, porque el runtime no implementa `exportKey` de X25519. Todo handler va envuelto en `conErrorInterno`, que responde 500 con CORS.
- Pantalla negra de la barra: `lecturaEstable`, porque PowerSync arma un objeto de estado nuevo en cada lectura y `useSyncExternalStore` entraba en un bucle. Además, las lecturas de la pantalla ya no fallan si la base local se cerró.
- Pruebas: Deno 114, panel 487.
- Publicadas.

**Hecho y probado (2026-11-17, noche):** el bartender ve el stock de su barra y del depósito, **recarga y devuelve** (también sin internet) y tiene el **historial de escaneos** de todas las barras en la noche. Archivo `28` (prueba `200`, 12 mutaciones detectadas), `pos-upload` acepta `bar_stock_transfers` de la barra (Deno 116 con la integración contra Postgres), Sync Streams nuevos (`barra_retiros_noche`, `barra_saldos_barra`, `barra_saldos_deposito`, `barra_recargas`) y pestañas Stock e Historial en la PWA. Aplicado y publicado. (Los streams `barra_*` quedaron sin uso cuando la barra pasó a estar siempre online.)

**Hecho y probado (2026-11-17, madrugada): barra siempre online, sin PowerSync** (decidido por el dueño del proyecto). Edge Function `barra` (`supabase/functions/barra/`: 8 pruebas unitarias y 7 pasos de integración contra Postgres, entre ellos dos barras retirando el mismo ticket a la vez → una sola "retirado"; Deno 124 en total). En la PWA, `repositorio-online.ts` y `crearMotorOnline` (`motor.ts`: vuelve a leer cada 15 s y avisa "Sin conexión") reemplazan a `base-powersync.ts`, la cola a `pos-upload` y el esquema local; se desinstaló `@powersync/web` (la app precacheada bajó de más de 12 MB a 1,3 MB). Estado nuevo "Retirado · Sin conexión" (la caja vendió sin internet; se pasa sola a Retirado al sincronizar). Panel 494 pruebas. `barra` publicada. En PowerSync Cloud los streams `barra_*` desplegados pueden quedar o borrarse: la barra ya no se conecta.

**Hecho y probado (2026-11-17): Caja online con Mercado Pago** (sección 3 ter, reglas 48 a 56). Archivo `29` (prueba `210` y 27 mutaciones), Edge Functions `caja-online`, `mp-webhook` y `mp-cuenta` (con integración contra Postgres: dos confirmaciones simultáneas = una venta), `admin-create-user` y `admin-update-user` con `cashier_online`, y en el panel: modo Caja online del login, pantalla de cobro con QR y pago mixto, Configuración → Mercado Pago, caja de Mercado Pago en Cajas/Barras y el rol en Personal. Guía `docs/MERCADO_PAGO.md`. Aplicado y publicado; cuenta de prueba conectada.

**Hecho, probado y aplicado (2026-11-17, noche):**
- **Stock en la Caja online** (archivo `30`, prueba `220`, regla 50 bis): no cobra lo que no hay en la barra de su caja, con lo pendiente reservado; la pantalla muestra "Quedan N" / "Sin stock". Regla 11: ninguna caja vende sin stock (el posnet lo hará en el aparato).
- **Mercado Pago dentro de Transferencia** en el resumen de Ventas (`v_night_register_summary.mercadopago_sales`, archivo `30`).
- **Impuestos en Ventas** (archivo `31`, `v_night_tax_by_method`): neto por método, cada impuesto en rojo con "Total impuestos", columna por caja y el detalle de la venta con sus impuestos y el neto.
- Caja online: chips de categorías, modal **Cobrar** (Efectivo con "Paga con" y vuelto, Mercado Pago, Mixto) y confirmación **manteniendo apretado** 3 s (`BotonMantener`); el carrito vacío ya no queda en "Calculando…".
- Campos numéricos que no aceptan letras en todo el panel, la barra y la caja (`Input` con `inputMode` o `soloNumeros`, `lib/numeros.ts`).
- Pruebas: SQL completa, Deno 152, panel 539. **Mutaciones:** la corrida completa se cortó por falta de memoria; se reapuntaron 6 mutaciones viejas al archivo vigente (27, 29 y 30) y se sumaron las de los archivos 30 y 31: **falta correrlas** (se pueden correr solas, sin la corrida completa).

**Siguiente, en orden:**
1. Probar en un teléfono un escaneo real (Retirado, Sin conexión con una venta que todavía no llegó, Ya retirado), una recarga y una sustitución. Después, un login de cajero.
2. Panel: impuestos pagados por período (Reportes), con `v_club_daily_tax_totals` (por noche ya están en Ventas); vista previa de impuestos en el formulario de producto, editar y dar de baja cajas y barras, reportes, alertas para el encargado.
3. Probar la barra en un teléfono (el panel publicado en https). Después, los Sync Streams del posnet.
4. En el panel: estado del retiro de barra en Ventas y las alertas de `v_bar_redemption_issues`.
5. App Kotlin: login con PIN, venta (sin vender sin stock de la barra, regla 11), impresión, QR firmado y cifrado, modo sin conexión (sin modo barra).
6. Pruebas de extremo a extremo con dos posnets y dos barras sin conexión.

**Pendiente de verificar contra servicios reales** (las pruebas usan un Postgres con los roles de Supabase simulados):
- Las políticas RLS a través de la Data API con sesiones reales del panel.
- La replicación a PowerSync: tipos, lista de tablas y Sync Streams.
- Resuelto: el usuario de replicación lo crea la configuración guiada de PowerSync (que además publica todas las tablas: hay que limpiar la publicación, `supabase/NUEVO_PROYECTO.md` 8.1).

**Hecho, probado y aplicado (2026-11-16):** rol cajaRRPP (reglas 37 a 41): archivo `24`, `admin-create-user` y `admin-update-user` con `cashier_rrpp`, y el panel.

**Pendiente de la revisión de seguridad del 2026-11-16** (corregidos y probados: bloqueo con pedidos simultáneos, venta y retiro simultáneos, llave de una caja desactivada, controles `key_register_mismatch` y `sale_present_not_applied`, tamaño del lote, errores que trababan la cola, JWKS por lista blanca y secretos mal pegados en los logs; y con el archivo `27`: caja del token sellada en ventas y turnos, costo del catálogo al recibir y sustitución con los datos del catálogo, en el control `v_pos_upload_issues`). Quedan, todos sin rechazar ventas (regla 15):
- Una barra adulterada puede retirar ventas sin escanear: subir también el contenido firmado del QR y verificar la firma en el servidor (`unverified_signature`).
- El 423 deja saber que un usuario existe y permite bloquear al personal a propósito: límite por IP o demora progresiva.
- Rol de conexión propio para las Edge Functions (no `postgres`), borrar de Vault las privadas retiradas hace más de 48 h, "revocar ya" sin las 48 h de gracia y tope de `sync_errors` por aparato y hora.

**Preguntas abiertas para el dueño del proyecto:**
- **PIX de turistas brasileños en la Caja online:** el QR dinámico de Mercado Pago es argentino y una app brasileña no lo paga como Pix (Mercado Pago solo lo ofrece en la terminal Point Smart, según la prensa de 2025; no verificado contra la API de Orders). Opción propuesta: sumar **PIX** al modal de Cobrar como cobro manual (sin verificación automática, como el efectivo), con los impuestos de PIX.
- **"Pulsador" de Cobrar:** hoy hay que mantener apretado 3 s; la alternativa es un toque con animación de 3 s.

**En análisis: comisiones reales de Mercado Pago** (pedido del dueño del proyecto el 2026-11-17; informe técnico entregado, **sin implementar**). Lo verificado en la documentación oficial:
- La API de Orders (`GET /v1/orders/{id}`, `transactions.payments[]`) trae `id` (`PAY…`), `paid_amount`, `status`, `payment_method.type`/`id`, `installments` y `reference_id`, pero **no** comisión, neto ni IVA.
- El **reporte de liquidaciones** ("Dinero en cuenta", `/v1/account/settlement_report`: `config`, crear con `begin_date`/`end_date` en UTC, `list`, descarga por `file_name`, `schedule`; asíncrono, hasta 60 días, CSV) trae por transacción `SOURCE_ID`, `EXTERNAL_REFERENCE` (nuestro id de cobro), `ORDER_MP`, `EXTERNAL_POS_ID`, `TRANSACTION_TYPE` (`SETTLEMENT`, `REFUND`, `CHARGEBACK`…), `PAYMENT_METHOD_TYPE`, `TRANSACTION_AMOUNT`, **`FEE_AMOUNT` (comisión + IVA juntos: el IVA de la comisión no viene aparte)**, `TAXES_AMOUNT`/`TAXES_DISAGGREGATED` (retenciones), `SETTLEMENT_NET_AMOUNT`, `SETTLEMENT_DATE`, `MONEY_RELEASE_DATE`.
- `GET /v1/payments/{id}` (`fee_details`, `net_received_amount`) no está confirmado para Argentina ni que `reference_id` sea ese id.
- Plan: tablas por club de solo agregar (costo por pago, líneas del reporte, corridas de importación), conciliación diaria por `EXTERNAL_REFERENCE`/`SOURCE_ID` (nunca por monto y fecha), sin porcentajes fijos, sin recalcular ventas pasadas, alertas de "variación observada" de la tasa efectiva. Antes de implementar: mirar una orden y un pago reales y confirmar si la cuenta de prueba genera el reporte. Los impuestos que el club carga para `mercadopago` (sección 8) siguen siendo su estimación; no se reemplazan con estos datos.

**Futuro acordado (no implementar todavía):**
- Arqueos de caja (contar la plata al parar la noche y compararla con el efectivo esperado), configurables por caja como individuales por cajero o compartidos. El cambio en efectivo ya está hecho (reglas 30 y 32).
- Posnet: bloquear la venta sin noche abierta (regla 29) cuando se construya la app.
- Reembolsos (cuando el reemplazo es más barato hoy solo queda marcado con descuento negativo).
- Impuestos por producto o categoría; cargo fijo por venta.
- Venta de estadísticas entre clubs.
- Registro opcional de posnets; límite de intentos de PIN por IP.

## 11. Decisiones tomadas

| Decisión | Motivo |
|---|---|
| Todo en Supabase desde el día 0, sin servidor por club | Menos piezas que instalar y mantener en cada club |
| Posnet con usuario + PIN, sin registrar aparatos | Simplicidad para el cajero |
| Impuestos incluidos en el precio, por método de pago, calculados **una vez por carrito**: porcentaje sobre el total cobrado y fijo una vez por venta (proporcional en pago mixto) | Así se cobran las comisiones reales y se sabe cuánto se pagó de cada impuesto por noche. Lo decidió el dueño del proyecto (2026-11-16); reemplaza al fijo por unidad |
| Stock negativo permitido con alerta | Una venta cobrada no se puede deshacer |
| Sustitución: se cobra lo vendido, cuesta lo entregado | No se le cobra la diferencia al cliente y el reporte muestra el costo real |
| Jornada desde las 12:00 | Una noche cruza la medianoche |
| Métodos de pago en una tabla global | Agregar uno no obliga a tocar constraints |
| Métodos: PIX, Transferencia y Efectivo, iguales en todos los clubs; Mixto = varios pagos en una venta | Un método "mixto" no diría qué parte se pagó con qué, y los impuestos se calculan por esa parte (regla 23) |
| Noche con botón maestro; venta fuera de noche se acepta y se marca | El posnet sin conexión puede vender después de parar: rechazarla perdería una venta cobrada (regla 15) |
| Foto de stock automática al iniciar y parar | Nadie tiene que contar a mano para saber qué se vendió por barra |
| Cambio en efectivo: inicial + refuerzos, en libro de solo agregar | En la noche se agrega cambio; corregir es agregar una línea |
| Stock de "producto" = depósito; la barra se carga por transferencia | Una barra no puede recibir más de lo que hay en depósito |
| Categorías en tabla por club, con "Vaso" siempre | Cada club tiene las suyas; los vasos se distinguen del resto |
| Fotos de productos en un bucket público de solo lectura | El posnet las baja sin sesión de Supabase y las guarda para usarlas sin conexión; escribir solo puede quien gestiona el club |
| Precio especial **por barra** (no por caja ni listas de precios): sin precio de barra se cobra el general | Lo pidió el dueño del proyecto; toda caja de la barra VIP cobra lo mismo |
| Combo = producto con `kind = 'combo'`, vendido como una línea; el servidor descuenta sus productos y guarda la foto de la composición | Reutiliza foto, categoría, activo y precio por barra; el posnet vende igual que un producto. Con impuestos por carrito (2026-11-16), un combo es una línea más del carrito |
| Impuestos sobre lo que se cobra: el porcentaje sobre el total cobrado del carrito (ya con promociones) y el fijo una vez por venta | Confirmado por el dueño del proyecto (2026-11-14; por carrito desde el 2026-11-16) |
| Combos y promociones por etapas: 1) precio por barra, 2) combos, 3) promociones | Cada etapa con su SQL, pruebas y pantalla, revisada antes de seguir |
| Promoción sobre un producto, que baja el precio cobrado, con vigencia por fechas, días y franja, y barras opcionales | Lo eligió el dueño del proyecto. Los impuestos se calculan sobre lo que se cobró de verdad |
| Condiciones de una promoción fijas; días y fechas de la jornada | El recálculo de ventas pasadas sigue valiendo; "viernes" incluye la madrugada del sábado, como la noche |
| CajaRRPP: sin impuestos; descuento hasta el costo; free cobrado $0 con margen −costo; motivo obligatorio; tope por noche configurable sin rechazar ventas | Lo decidió el dueño del proyecto (2026-11-16) |
| Barra en una PWA (la app React del panel instalada desde Chrome), con el mismo login en modo "Barra" (club + usuario + PIN) | Lo decidió el dueño del proyecto (2026-11-16): sin instalar otra app ni dar emails a los bartenders; la app Kotlin queda solo para la caja |
| Retiro de barra sin clave foránea a la venta (`bar_redemptions`), aplicado cuando la venta llega | Una venta hecha sin conexión se retira igual ("Sin conexión") y la barra no espera a la caja |
| Barra siempre online (Edge Function `barra`), sin PowerSync; solo la caja vende sin internet | La barra tiene wifi; así se evita la base local en el navegador, la cola y la sincronización, y dos barras no pueden retirar el mismo ticket. Lo decidió el dueño del proyecto (2026-11-17) |
| Caja online: cobro con QR dinámico de Mercado Pago (API de Orders), entrega directa, pago mixto MP + efectivo, Access Token por club en Vault, login con Supabase Auth | Lo decidió el dueño del proyecto (2026-11-17): cobrar en la barra sin imprimir ticket. La base cotiza y la venta nace solo con el pago confirmado leído de la API |
| QR firmado Ed25519 por caja y cifrado X25519 + AES-GCM para la barra; privadas en Vault | Con HMAC la barra podía fabricar tickets; así solo la caja firma y solo la barra lee. Lo eligió el dueño del proyecto (2026-11-16) |
| Venta de más de 32 productos distintos: la caja avisa antes de cobrar y la parte en dos tickets | Un QR no admite más de 32 productos y debe entrar en un ticket de 58 mm. Lo decidió el dueño del proyecto (2026-11-16) |
| Publicación de PowerSync con lista de tablas | PowerSync procesa todo lo publicado; publicar de más cuesta |

Verificado contra la documentación de Supabase y PowerSync en noviembre de 2026: permisos explícitos para la Data API, claves publicable y secreta, Sync Streams, mapeo de tipos. Volver a verificar antes de salir a producción.
