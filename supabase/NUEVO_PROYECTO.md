# Onticket: armar un proyecto de Supabase nuevo

Todo lo necesario para levantar Onticket en un proyecto de Supabase **vacío**, en orden. Los comandos son para **PowerShell** y se corren desde la **carpeta raíz del repo** (la que tiene `CLAUDE.md`).

En todos los comandos, reemplazá `<ref>` por el identificador del proyecto: es lo que va entre `https://` y `.supabase.co` en la URL del proyecto (Project Settings → General → Project ID).

> Nunca pegues en un chat, en un archivo del repo ni en un commit: la llave privada del JWT, la clave secreta de Supabase, la contraseña de la base ni un PIN.

---

## 1. Crear el proyecto

1. En <https://supabase.com/dashboard>, creá un proyecto nuevo y guardá la contraseña de la base en tu gestor de claves.
2. Anotá el `<ref>`.

## 2. Entrar con la CLI

```powershell
npx supabase --version        # 3.x
npx supabase login            # abre el navegador; el token administra TODA la cuenta
```

Al terminar todo, cerrá la sesión (paso 9).

## 3. Cargar la base (SQL Editor)

Pegá cada archivo de `supabase/sql/` **completo** en Supabase → **SQL Editor** → **Run**, uno por uno y en este orden:

```
01 02 03 04 05 06 07 08
10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31
09   (al final: arma la publicación de PowerSync con todas las tablas)
```

- Cada archivo es una transacción: si uno falla, no queda nada a medias. Corregí y volvé a ejecutar **ese** archivo antes de seguir.
- `14` crea el bucket de fotos (`product-images`), `12` y `25` suman tablas a Realtime, y `26` y `29` usan Supabase Vault (viene activo). `29` es la Caja online con Mercado Pago (no suma tablas a la publicación: siguen siendo 28) y `30` le agrega el control de stock de la barra. `31` suma la vista de impuestos por método de pago para el resumen de Ventas.
- **No** ejecutes `99_reset_desarrollo.sql` en un proyecto con datos reales: borra todo.

Verificación rápida, en el SQL Editor:

```sql
select count(*) as tablas_powersync from pg_publication_tables where pubname = 'powersync';  -- 28
select to_regclass('public.online_charges')        as archivo_29,   -- no vacío
       to_regprocedure('private.online_bar_stock(uuid,uuid)') as archivo_30,
       to_regclass('public.v_night_tax_by_method') as archivo_31;
```

## 4. Primer administrador

1. **Authentication → Users → Add user**: creá tu usuario (email + contraseña).
2. Opcional, para probar: en `supabase/sql/90_datos_demo.sql` cambiá el email de la línea `<<< CAMBIAR` por el tuyo y ejecutalo. Crea un club demo con usuarios de posnet de prueba.
   - Sin el 90, tu usuario tiene que figurar en `platform_admins` para ver el panel (el 90 muestra cómo).

## 5. Secretos de las Edge Functions

`pos-login`, `pos-upload` y `barra` firman y verifican el JWT del posnet y de la barra con una llave propia.

```powershell
# Genera la llave privada en un archivo temporal (no se muestra en pantalla)
npx --yes deno@2.5.6 run supabase/functions/pos-login/generar-llave-jwt.ts | ForEach-Object { "POS_JWT_PRIVATE_JWK=$_" } | Out-File -Encoding ascii llave.env

# La sube a Supabase y borra el archivo
npx supabase secrets set --remote=<ref> --env-file llave.env
Remove-Item llave.env
```

Opcionales (tienen valor por defecto o se pueden cargar después):

```powershell
npx supabase secrets set --remote=<ref> POWERSYNC_URL=https://xxxx.powersync.journeyapps.com   # pos-login se la pasa al posnet (paso 8)
npx supabase secrets set --remote=<ref> PANEL_ORIGIN=https://tu-panel.com                     # CORS: solo ese origen
npx supabase secrets set --remote=<ref> POS_JWT_AUDIENCE=onticket-powersync                    # ya es el valor por defecto
```

Comprobar (muestra solo nombres y huellas, no los valores):

```powershell
npx supabase secrets list --remote=<ref>
```

`SUPABASE_URL`, `SUPABASE_DB_URL` y las claves publicable y secreta las pone Supabase solo: no se cargan a mano.

## 6. Publicar las Edge Functions

Las diez, siempre con `--no-verify-jwt` (cada función valida la sesión ella misma):

```powershell
npx supabase functions deploy pos-login         --remote=<ref> --no-verify-jwt
npx supabase functions deploy pos-upload        --remote=<ref> --no-verify-jwt
npx supabase functions deploy barra             --remote=<ref> --no-verify-jwt
npx supabase functions deploy qr-keys           --remote=<ref> --no-verify-jwt
npx supabase functions deploy admin-create-user --remote=<ref> --no-verify-jwt
npx supabase functions deploy admin-update-user --remote=<ref> --no-verify-jwt
npx supabase functions deploy admin-reset-pin   --remote=<ref> --no-verify-jwt
npx supabase functions deploy caja-online       --remote=<ref> --no-verify-jwt
npx supabase functions deploy mp-webhook        --remote=<ref> --no-verify-jwt
npx supabase functions deploy mp-cuenta         --remote=<ref> --no-verify-jwt
```

`caja-online`, `mp-webhook` y `mp-cuenta` son de la Caja online (Mercado Pago). No necesitan secretos nuevos: el Access Token y la clave del webhook de cada club se cargan desde el panel (**Configuración → Mercado Pago**) y van a Vault. `mp-webhook` es pública (la llama Mercado Pago) y verifica la firma ella misma. Guía completa para conectar una cuenta: `docs/MERCADO_PAGO.md`.

Comprobar:

```powershell
npx supabase functions list --remote=<ref>
curl.exe -s https://<ref>.supabase.co/functions/v1/pos-login    # JWKS: solo la llave PÚBLICA ("kty":"RSA", sin "d")
```

Si cambiás el código de una función, se vuelve a publicar con la misma línea.

## 7. Panel web (`admin/`)

`admin/.env.local` (valores en Project Settings → API Keys; usar la clave **publicable**, nunca la secreta):

```
VITE_SUPABASE_URL=https://<ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
VITE_SUPABASE_FUNCTIONS_REGION=us-west-2
```

`VITE_SUPABASE_FUNCTIONS_REGION` es la **región de la base** (Project Settings → General → Region; por ejemplo `us-west-2`). Sin ella, Supabase corre las Edge Functions cerca de quien llama (desde Argentina, en San Pablo) y cada pedido tarda 2 a 9 segundos. No hace falta `VITE_POWERSYNC_URL`: el panel, la barra y la Caja online no usan PowerSync.

```powershell
cd admin
npm install
npm run dev        # desarrollo: http://localhost:5173
npm run build      # producción: carpeta admin/dist (la cámara de la barra necesita https)
```

Tipos de la base (opcional):

```powershell
npx supabase gen types typescript --project-id <ref> --schema public > admin/src/types/database.ts
```

### 7.1 Primeras pruebas en el panel

1. Entrá con tu usuario administrador → **Clubs** → creá un club (o usá el demo del `90`).
2. **Cajas/Barras:** creá un depósito, una barra y una caja vinculada a esa barra.
3. **Productos:** creá un producto y cargá el depósito; en **Stock en barra**, pasá unidades a la barra (la Caja online no vende sin stock en la barra).
4. **Impuestos:** creá los del club y marcá los métodos que los disparan (PIX, Transferencia, Efectivo, Mercado Pago).
5. **Iniciar noche** (arriba) con el cambio de cada caja.

### 7.2 Caja online con Mercado Pago (opcional)

Paso a paso completo, con capturas de lo que pide Mercado Pago: `docs/MERCADO_PAGO.md`. En resumen:

1. En Mercado Pago: aplicación, sucursal y caja (POS) con su `external_id`, y webhook (evento **Order**) con la URL `https://<ref>.supabase.co/functions/v1/mp-webhook?club=<id del club>`. Para pruebas, configurá el webhook en la pestaña **Modo de prueba** y usá el vendedor de prueba.
2. Panel → club → **Configuración → Mercado Pago:** pegá el Access Token y la clave secreta del webhook (van a Vault; no se vuelven a mostrar). Marcá "Son credenciales de prueba" si lo son.
3. **Cajas/Barras:** en la caja, **Caja de Mercado Pago** = el `external_id`, **Guardar** y **Verificar**.
4. **Personal:** creá un usuario **Caja online** (email + contraseña) y asignale esa caja.
5. Con la noche iniciada, entrá en `#/caja-online` (login en modo **Caja online**) y cobrá: efectivo, Mercado Pago o mixto. Un QR pagado se ve en unos segundos ("Pagado · Entregá"); no lo canceles mientras la otra persona está pagando.

| Lo que ves | Qué es |
|---|---|
| 500 al entrar a la Caja online | Falta un archivo SQL (29, 30) o la función no está publicada: Edge Functions → Logs |
| "Mercado Pago no está listo" | El club no conectó la cuenta (paso 2) o la caja no tiene su caja de Mercado Pago (paso 3) |
| El QR no se paga nunca | La caja de Mercado Pago no coincide (paso 3) o las credenciales son de otra cuenta |
| "Sin stock en la barra" | Cargá la barra en **Stock en barra** (el depósito no cuenta) |

## 8. PowerSync (solo el posnet)

PowerSync copia los datos del club a cada **posnet** y los mantiene al día; gracias a eso la caja vende sin internet. **La barra ya no lo usa** (2026-11-17): está siempre online y habla con la Edge Function `barra` (paso 6). Hasta que exista la app Kotlin, este paso se puede dejar para después. Se configura en <https://dashboard.powersync.com> (no con la CLI), **una vez por proyecto**, después de los pasos 3, 5 y 6. Más detalle en `powersync/LEEME.md`.

### 8.1 Crear la instancia y conectarla a la base

1. En el dashboard: **Create project** → **Create instance** (la gratuita alcanza para desarrollo). Elegí una región cercana al proyecto de Supabase.
2. **Database connection** → elegí **Supabase** y usá la **configuración guiada** ("guided setup"): crea sola un usuario de solo lectura con replicación (`powersync_<algo>`). Ese es el que usa PowerSync; no hace falta el `powersync_role` de la plantilla del `09`.
   - Host: el de Supabase → **Connect** → "Direct connection". Base: `postgres`. SSL: `verify-full`.
   - Si te pide la contraseña de ese usuario, la elegís vos: guardala en tu gestor de claves, nunca en el repo.
3. **Ojo:** la configuración guiada **agrega a la publicación `powersync` todas las tablas** del esquema `public`. PowerSync procesa todo lo publicado, y algunas no deben viajar (auditoría, administradores, movimientos de stock). Cuando la configuración termine, ejecutá esto en el SQL Editor; deja exactamente las 28 tablas del `09` (con `bar_stock_transfers` del `28`):

```sql
DO $$
DECLARE
    v_esperadas text[] := ARRAY[
        'bar_redemptions', 'bar_stock_transfers', 'cash_registers', 'cash_shifts', 'club_nights', 'club_settings', 'clubs',
        'combo_items', 'inventory_balances', 'inventory_locations', 'payment_methods', 'product_categories',
        'product_location_prices', 'products', 'promotion_locations', 'promotions', 'qr_keys',
        'sale_item_substitutions', 'sale_items', 'sale_payments', 'sale_status_events', 'sale_taxes',
        'sales', 'staff_assignments', 'sync_errors', 'tax_payment_methods', 'taxes', 'users'];
    t text;
BEGIN
    -- Saca lo que sobra
    FOR t IN SELECT tablename FROM pg_publication_tables
             WHERE pubname = 'powersync' AND schemaname = 'public' AND tablename <> ALL (v_esperadas)
    LOOP
        EXECUTE format('ALTER PUBLICATION powersync DROP TABLE public.%I', t);
    END LOOP;
    -- Agrega lo que falte
    FOREACH t IN ARRAY v_esperadas LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_publication_tables
                       WHERE pubname = 'powersync' AND schemaname = 'public' AND tablename = t) THEN
            EXECUTE format('ALTER PUBLICATION powersync ADD TABLE public.%I', t);
        END IF;
    END LOOP;
END $$;

-- Tiene que dar 28, y la segunda consulta ninguna fila
SELECT count(*) FROM pg_publication_tables WHERE pubname = 'powersync';
SELECT tablename FROM pg_publication_tables WHERE pubname = 'powersync'
 AND tablename IN ('platform_admins', 'audit_log', 'inventory_movements', 'stock_alerts');
```

   Si al agregar una tabla nueva al `09` cambia la lista, actualizá también esta.

   **Tabla nueva después de conectar PowerSync:** el usuario `powersync_<algo>` recibió permiso de lectura solo sobre las tablas que existían al hacer la configuración guiada. Si PowerSync dice `permission denied for table <tabla>`, dale lectura (el archivo `28` ya lo hace para `bar_stock_transfers`):

   ```sql
   DO $$ DECLARE r record; BEGIN
     FOR r IN SELECT rolname FROM pg_roles WHERE rolreplication AND rolname LIKE 'powersync%' LOOP
       EXECUTE format('GRANT SELECT ON public.<tabla> TO %I', r.rolname);
     END LOOP;
   END $$;
   ```

4. Comprobar que PowerSync está leyendo la base (SQL Editor; tiene que aparecer una fila con `active = true`):

```sql
SELECT slot_name, plugin, active FROM pg_replication_slots WHERE slot_name LIKE 'powersync%';
```

### 8.2 Client Auth: quién puede sincronizar

En la instancia → **Client Auth**:

| Campo | Valor |
|---|---|
| Use Supabase Auth | **desmarcado** (la barra y el posnet no usan Supabase Auth) |
| JWKS URI | `https://<ref>.supabase.co/functions/v1/pos-login` (sin barra al final; si hay un botón **+** o "Add", tocalo para que quede en la lista) |
| JWT Audience | `onticket-powersync` (también agregado a la lista) |

Después, **Save and Deploy** (no solo "Save") y esperar a que termine (1 o 2 minutos).

Comprobar: PowerSync tiene que ir a buscar la llave. En Supabase → Edge Functions → `pos-login` → **Logs** debe aparecer un `GET` que no sea tuyo. Si la barra muestra en la consola `PSYNC_S2101 ... Could not find an appropriate key in the keystore`, el JWKS URI no está guardado o no se desplegó.

### 8.3 Sync Streams: qué baja cada aparato

En la instancia → **Sync Streams** (o "Sync Rules"/"Sync config"): pegá **todo** el contenido de `powersync/sync-config.yaml` y tocá **Validate** y después **Deploy**.

### 8.4 Decirle al posnet dónde está PowerSync

Copiá la **URL de la instancia** (`https://xxxx.powersync.journeyapps.com`) y cargala en `pos-login`, que se la pasa a cada posnet al entrar:

```powershell
npx supabase secrets set --remote=<ref> POWERSYNC_URL=https://xxxx.powersync.journeyapps.com
```

### 8.5 Primera prueba de la barra (sin PowerSync)

1. Panel → club → **Personal**: creá un usuario de **Barra** con PIN y **asignale una barra**.
2. **Iniciar noche**.
3. `http://localhost:5173/#/barra` (con `npm run dev`) o el panel publicado en **https** (la cámara del teléfono exige https). Entrá con club + usuario + PIN.
4. Arriba: nombre de la barra y **En línea**.

| Lo que ves | Qué es |
|---|---|
| "Sin conexión" al entrar, con internet | `pos-login` o `barra` respondió un error sin CORS o no está publicada: mirá Edge Functions → Logs |
| "Sin conexión" arriba, en rojo | La barra no llega a `barra`: sin internet o la función no está publicada |
| Escaneo "Retirado · Sin conexión" | Normal: la caja vendió sin internet; se pasa sola a Retirado cuando la caja sincroniza |
| "No hay una noche iniciada" | Iniciá la noche en el panel |

## 9. Cerrar la sesión de la CLI

```powershell
npx supabase logout
```

---

## Resumen: solo los comandos

```powershell
npx supabase login
# (SQL Editor: 01-08, 10-31, 09; opcional 90 con tu email)
npx --yes deno@2.5.6 run supabase/functions/pos-login/generar-llave-jwt.ts | ForEach-Object { "POS_JWT_PRIVATE_JWK=$_" } | Out-File -Encoding ascii llave.env
npx supabase secrets set --remote=<ref> --env-file llave.env
Remove-Item llave.env
npx supabase functions deploy pos-login         --remote=<ref> --no-verify-jwt
npx supabase functions deploy pos-upload        --remote=<ref> --no-verify-jwt
npx supabase functions deploy barra             --remote=<ref> --no-verify-jwt
npx supabase functions deploy qr-keys           --remote=<ref> --no-verify-jwt
npx supabase functions deploy admin-create-user --remote=<ref> --no-verify-jwt
npx supabase functions deploy admin-update-user --remote=<ref> --no-verify-jwt
npx supabase functions deploy admin-reset-pin   --remote=<ref> --no-verify-jwt
npx supabase functions deploy caja-online       --remote=<ref> --no-verify-jwt
npx supabase functions deploy mp-webhook        --remote=<ref> --no-verify-jwt
npx supabase functions deploy mp-cuenta         --remote=<ref> --no-verify-jwt
npx supabase functions list --remote=<ref>
# (admin/.env.local: VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, VITE_SUPABASE_FUNCTIONS_REGION)
# (Mercado Pago, por club: paso 7.2 y docs/MERCADO_PAGO.md)
# (PowerSync, en su dashboard: instancia + configuración guiada → SQL de limpieza de la publicación (8.1)
#  → Client Auth con JWKS de pos-login, Save and Deploy (8.2) → Sync Streams, Deploy (8.3))
npx supabase secrets set --remote=<ref> POWERSYNC_URL=https://xxxx.powersync.journeyapps.com   # solo cuando exista el posnet
npx supabase logout
```

Al agregar una Edge Function nueva o un archivo SQL nuevo al proyecto, sumalo a esta guía.
