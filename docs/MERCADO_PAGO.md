# Conectar Mercado Pago a la Caja online

La **Caja online** cobra en la barra con un **QR dinámico de Mercado Pago** (API de Orders, Argentina, pesos) y entrega en el momento, sin imprimir ticket. Esta guía explica cómo conectar la cuenta de Mercado Pago de **un club**: cada club usa su propia cuenta y la plata entra directo ahí.

> Verificado contra la documentación de Mercado Pago Developers en noviembre de 2026 (QR Code con Orders). Volver a revisar antes de salir a producción: Mercado Pago cambia pantallas y endpoints.

## Cómo funciona (resumen)

```
Caja online (celular)  →  caja-online  →  base: cotiza y crea el cobro (precio, promo, impuestos)
                                       →  Mercado Pago: POST /v1/orders  (type "qr", mode "dynamic")
                       ←  QR (texto EMVCo) con el monto exacto
Cliente escanea y paga con la app de Mercado Pago o de su banco
Mercado Pago  →  mp-webhook?club=<id>  (firma x-signature)  →  GET /v1/orders/{id}  →  base: crea la venta entregada
Caja online consulta el estado cada 3 s (respaldo del webhook)  →  "Pagado · Entregá"
```

- **Pago mixto:** la caja escribe la parte en efectivo y el QR es por el resto. Si todo es efectivo, no se llama a Mercado Pago.
- **Nadie confía en el aparato ni en el aviso:** el precio, la promoción y los impuestos los calcula la base. El estado y el monto pagado se **leen de la API** de Mercado Pago con el token del club. El cuerpo del webhook no se usa. Si el monto pagado no es exactamente el del QR, no hay venta y el cobro queda marcado (`amount_mismatch`).
- **La plata no se pierde:** si alguien paga un QR que ya se había cancelado o vencido, la venta se crea igual y queda marcada como *pago tardío* en `v_online_charge_issues`.
- **Secretos:** el Access Token y la clave del webhook se guardan en **Supabase Vault**. No están en ninguna tabla ni en la auditoría, y el panel no los vuelve a mostrar.

## 1. Requisitos

- Una cuenta de **Mercado Pago de Argentina** a nombre del club (o de su dueño), con la que se cobra.
- El proyecto de Supabase con el archivo `29_caja_online.sql` aplicado y las funciones `caja-online`, `mp-webhook` y `mp-cuenta` publicadas (ver `supabase/NUEVO_PROYECTO.md`).

## 2. Crear la aplicación en Mercado Pago

1. Entrá a [Mercado Pago Developers](https://www.mercadopago.com.ar/developers) con la cuenta del club y abrí **Tus integraciones**.
2. **Crear aplicación**. Elegí pagos presenciales con **Código QR**, integración con la **API de Orders**.
3. En la aplicación, abrí **Credenciales**:
   - **Credenciales de prueba:** se crean solas. Sirven para probar con cuentas de prueba sin plata real.
   - **Credenciales de producción:** se activan completando los datos que pide Mercado Pago.
   - Onticket usa solo el **Access Token** (empieza con `APP_USR-`). La *Public Key* no se usa.

> El Access Token cobra a nombre de la cuenta. No lo pegues en chats, mails ni en el código: solo en el panel de Onticket (paso 5).

## 3. Crear la sucursal y la caja (POS) en Mercado Pago

> **Lo más fácil: desde el panel, sin terminal** (después de conectar la cuenta, paso 5):
>
> 1. **Configuración → Mercado Pago → Local en Mercado Pago:** nombre, calle, número, ciudad, provincia y la ubicación (**Usar mi ubicación** estando en el local, o las coordenadas pegadas de Google Maps). **Crear el local en Mercado Pago**. Si Mercado Pago no acepta la ciudad, la pantalla muestra su lista para elegir. En varias provincias Mercado Pago solo acepta el **departamento**, no la localidad (por ejemplo, Puerto Esperanza, Misiones, va como **Iguazú**); la ubicación del mapa sigue siendo la del local. Se hace una vez por club (código `OT` + id del club; repetir no duplica). Si la cuenta ya tiene **una sola** sucursal (por ejemplo, creada con el asistente), se usa esa y no hace falta cargar nada. Si quedó con un dato o la ubicación mal, **Corregir datos del local** abre el mismo formulario con lo que hay: **Usar mi ubicación** estando en el club y **Guardar los cambios en Mercado Pago** (las cajas siguen en ese local).
> 2. **Cajas/Barras:** en cada caja que cobre con QR, **Activar cobro con QR**. Crea la caja en Mercado Pago con un código que se reconoce a simple vista, **nombre del club + nombre de la caja** (por ejemplo `CLUBCENTROCAJA2`), y lo guarda solo. Si ese código ya lo tiene otra caja, se le suma un número (`CLUBCENTROCAJA22`).
>
> Lo puede hacer el administrador o el encargado: no cambia a qué cuenta va la plata (eso lo decide el token que conectó el administrador). Lo hace la Edge Function `mp-cuenta` con el token del club guardado en Vault; el panel nunca lo ve.
>
> **Asistente de Windows (alternativa):** un asistente que pregunta todo: **[MERCADO_PAGO_CREAR_CAJA.md](MERCADO_PAGO_CREAR_CAJA.md)**.
>
> Comandos listos para copiar (PowerShell y bash, varios clubs y cajas, errores comunes): **[MERCADO_PAGO_CAJAS.md](MERCADO_PAGO_CAJAS.md)**.

Cada **caja de Onticket** que vaya a cobrar con QR necesita una **caja (POS) de Mercado Pago**, dentro de una **sucursal (store)**. Se crean por API con el Access Token del club (desde una terminal, una sola vez).

Escribí el token en una variable de la terminal sin dejarlo en el historial, por ejemplo con `read -s MP_TOKEN` (y pegalo cuando lo pida).

**Ver el id de tu usuario** (lo pide la sucursal):

```bash
curl -s https://api.mercadopago.com/users/me -H "Authorization: Bearer $MP_TOKEN"
# -> "id": 123456789, "site_id": "MLA"
```

**Crear la sucursal** (una por local):

```bash
curl -s -X POST https://api.mercadopago.com/users/123456789/stores \
  -H "Authorization: Bearer $MP_TOKEN" -H "Content-Type: application/json" \
  -d '{
    "name": "Club Centro",
    "external_id": "CLUBCENTRO",
    "location": {
      "street_name": "Av. Siempre Viva", "street_number": "742",
      "city_name": "Córdoba", "state_name": "Córdoba",
      "latitude": -31.4167, "longitude": -64.1833,
      "reference": "Entrada por la calle lateral"
    }
  }'
# -> "id": 5678 (store_id)
```

**Crear una caja (POS) por cada caja de Onticket.** El `external_id` es el código que después se escribe en Onticket: de 1 a 40 letras o números, sin espacios, único.

```bash
curl -s -X POST https://api.mercadopago.com/v2/pos \
  -H "Authorization: Bearer $MP_TOKEN" -H "Content-Type: application/json" \
  -H "X-Idempotency-Key: $(uuidgen)" \
  -d '{
    "name": "Barra VIP Caja 1",
    "store_id": "5678",
    "external_id": "BARRAVIPCAJA1",
    "config": { "qr": { "operating_mode": "pdv" } }
  }'
```

Al terminar, borrá la variable con `unset MP_TOKEN`.

## 4. Configurar el webhook (notificaciones)

1. En **Tus integraciones**, abrí la aplicación → **Webhooks → Configurar notificaciones**.
2. Pestaña **Modo productivo**: pegá la URL que muestra Onticket en **Configuración → Mercado Pago (Caja online)**:

   ```
   https://<tu-proyecto>.supabase.co/functions/v1/mp-webhook?club=<id-del-club>
   ```

   Cada club tiene la suya, porque el `?club=` dice con qué clave se verifica la firma.
3. Evento: **Order (Mercado Pago)**.
4. **Guardar configuración**. Mercado Pago muestra la **clave secreta** del webhook. Copiala para el paso 5.
5. Con **Simular notificación** podés mandar un aviso de prueba. Onticket responde 200 e ignora una orden que no existe.

> Si la clave se renueva (**Restablecer**), hay que volver a conectarla en Onticket (paso 5). Mientras tanto, los avisos dan 401, pero la Caja online sigue viendo los pagos porque consulta el estado cada 3 segundos.

## 5. Conectar la cuenta en Onticket

1. Panel → elegí el club → **Configuración → Mercado Pago (Caja online)**.
2. Pegá el **Access Token** y la **clave secreta del webhook**. Si son credenciales de prueba, marcá **"Son credenciales de prueba"**: las nuevas también empiezan con `APP_USR-` y el panel no las puede distinguir solo.
3. **Conectar cuenta**. Onticket valida el token contra Mercado Pago (`GET /users/me`: tiene que ser una cuenta de Argentina) y guarda los dos secretos en Vault. Los campos se vacían y no se vuelven a mostrar.
4. Para cambiar de cuenta, pegá las credenciales nuevas (**Reemplazar cuenta**): la anterior se retira y sus secretos se borran de Vault. **Desconectar** deja la Caja online solo con efectivo.

Lo hace **solo el administrador** de la plataforma que creó el club (el encargado ve el estado y puede verificar las cajas, pero no conectar, reemplazar ni desconectar: así nadie puede poner su propia cuenta a cobrar los QR del club). Queda en el **Historial** (`mp_account.connected` / `mp_account.disconnected`, sin secretos).

## 6. Configurar las cajas y el personal

1. **Cajas/Barras:** en cada caja que cobre con QR, tocá **Activar cobro con QR** (paso 3), o escribí en **Caja de Mercado Pago** el `external_id` creado a mano y tocá **Guardar**. **Verificar** consulta si esa caja existe en la cuenta conectada.
2. **Personal → Nuevo personal → Rol "Caja online (Mercado Pago)"** con email y contraseña. Después, **Editar → Caja asignada**. Sin caja asignada no puede cobrar.
3. La persona entra desde el login en modo **Caja online** (`#/caja-online`), en un celular o tableta. Nunca ve el panel.
4. **Cajero Móvil (mesas):** varios pueden compartir una caja (por ejemplo "Caja Mesas"). Cobran con la caja de Mercado Pago de esa caja, como la Caja online: Mercado Pago muestra de a un QR por caja, así que mientras uno tiene un QR pendiente el otro espera (en efectivo cobran a la vez). Para que cobren con QR a la vez, creá una caja de Onticket para cada uno.

Para cobrar tiene que haber una **noche iniciada**.

## 7. Probar sin plata real

1. En **Tus integraciones → Cuentas de prueba**, creá un **vendedor** y un **comprador** de prueba.
2. Entrá con el **vendedor de prueba**, creá su aplicación y usá **sus** credenciales en Onticket (marcando "Son credenciales de prueba"). Creá la sucursal y la caja (paso 3) y el webhook (paso 4) con esa cuenta.
3. Cobrá desde la Caja online y escaneá el QR con la app de Mercado Pago iniciada con el **comprador de prueba**.
4. Revisá: la Caja online muestra **Pagado · Entregá**; en **Ventas** aparece la venta con el número `OL-000001`, el método **Mercado Pago** (y Efectivo si fue mixto) y el estado Retirado; el stock de la barra bajó.

## 8. Qué revisar si algo falla

| Síntoma | Causa probable |
|---|---|
| "Mercado Pago no está listo" en la Caja online | El club no conectó la cuenta, o la caja no tiene su **Caja de Mercado Pago** |
| "Mercado Pago rechazó el cobro" | El `external_id` de la caja no existe en esa cuenta, o el token venció. Usá **Verificar** en Cajas/Barras |
| El pago no se refleja | Revisá el webhook (URL con `?club=`, evento Order, clave). Igual, la Caja online consulta cada 3 s mientras el QR está en pantalla |
| "Monto distinto" | Mercado Pago informó un monto que no es el del QR: **no entregar** y revisar en Mercado Pago. Queda en `v_online_charge_issues` |
| Pago tardío | Alguien pagó un QR ya cancelado o vencido. La venta se creó igual y queda marcada. Revisar si se entregó |
| Cobro pendiente viejo (`stale_pending`) | Un cobro quedó más de 30 minutos sin resolverse. Abrí la Caja online: vuelve a consultar el estado |

Los reembolsos se hacen desde Mercado Pago. La venta queda en Onticket y el control la marca como `refunded` (el reembolso dentro de Onticket es futuro).

## 9. Seguridad (lo que garantiza el sistema)

- El aparato manda solo **productos, cantidades y efectivo**. Precio de la barra, promoción, impuestos y costo los calcula la base y quedan congelados en el cobro.
- El cobro y la orden usan el **mismo id**: el id del cobro va como `external_reference` y como `X-Idempotency-Key`. Reintentar no crea dos órdenes ni dos ventas.
- El webhook verifica la firma HMAC-SHA256 (`x-signature`, `x-request-id`, `data.id`) con la clave del club, en tiempo constante, y **después lee la orden de la API**. Un aviso falso o repetido no aprueba nada.
- La venta se crea en la base con el mismo candado que la venta y el retiro de barra. Si el webhook y la consulta de la caja llegan a la vez, queda **una sola venta**.
- Una orden de otra caja de Mercado Pago, de otro cobro o de otro club no se aplica.
- Solo `service_role` lee las credenciales (`private.mp_credentials_for`). El panel ve la cuenta conectada (alias, modo, fecha), nunca el token.
