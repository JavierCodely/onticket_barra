# Onticket: armar un proyecto de Supabase nuevo, paso a paso

Esta guía levanta Onticket completo en un proyecto de Supabase **vacío**: base de datos, administrador, secretos, Edge Functions, Auth, panel en Vercel y primeras pruebas. Sirve para desarrollo y para **producción**; donde cambia algo, lo dice.

- Todo se hace en **PowerShell**, desde la **carpeta raíz del repo** (la que tiene `CLAUDE.md`), y **en la misma ventana** de principio a fin: los pasos usan variables (`$REF`, `$SITIO`, ...) que se cargan una sola vez en el paso 2.
- Si cerrás la ventana a mitad de camino, abrí otra y repetí el paso 2 antes de seguir.
- Los bloques de código se copian y pegan enteros. Solo cambiás lo que está entre `<...>`.

> **Nunca** pegues en un chat, en un archivo del repo ni en un commit: la contraseña de la base, el token de Supabase, la llave privada del JWT, la clave secreta de Supabase ni un PIN. Esta guía los pide con `Read-Host -AsSecureString`, así que no quedan en pantalla ni en el historial.

---

## 0. Qué necesitás instalado

| Herramienta | Para qué | Comprobar |
|---|---|---|
| Node.js 20 o superior | CLI de Supabase (`npx supabase`), Deno (`npx deno`) y el panel | `node --version` |
| Docker Desktop, abierto | Ejecutar los archivos SQL con `psql` sin instalarlo | `docker --version` |
| Cuenta de Supabase | El proyecto | <https://supabase.com/dashboard> |
| Cuenta de Vercel | Publicar el panel (paso 9) | <https://vercel.com> |

```powershell
node --version
docker --version
npx --yes supabase --version     # 3.x
```

---

## 1. Crear el proyecto en Supabase (navegador)

1. <https://supabase.com/dashboard> → **New project**.
2. **Name**: por ejemplo `onticket-produccion`.
3. **Database Password**: tocá **Generate a password**, copiala a tu gestor de claves y no la pegues en ningún otro lado.
4. **Region**: la más cercana a los clubs. Anotala (por ejemplo `us-west-2` o `sa-east-1`).
5. **Create new project** y esperá 1 o 2 minutos a que diga que está listo.
6. Anotá el **ref**: son las 20 letras de la URL del proyecto (`https://supabase.com/dashboard/project/<ref>`), o Project Settings → General → **Project ID**.
7. Creá un **token de acceso personal** en <https://supabase.com/dashboard/account/tokens> → **Generate new token** (nombre: `onticket-instalacion`). Copialo: se muestra una sola vez. Al terminar la guía, lo revocás (paso 12).

---

## 2. Preparar la terminal (una vez por ventana)

```powershell
cd <carpeta raíz del repo>          # por ejemplo C:\Users\vos\onticket

$REF   = "<ref>"                    # las 20 letras del paso 1.6
$SITIO = "https://<tu-sitio>.vercel.app"   # dónde se va a abrir el panel; si todavía no lo sabés, dejalo así y lo cargás en el paso 9

# Token de Supabase (no se ve al pegarlo). Lo usan la CLI y la Management API.
$sec = Read-Host "Token de Supabase (sbp_...)" -AsSecureString
$env:SUPABASE_ACCESS_TOKEN = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
$h = @{ Authorization = "Bearer $env:SUPABASE_ACCESS_TOKEN" }

# Comprobar que el token y el ref andan: tiene que mostrar el nombre, la región y ACTIVE_HEALTHY
Invoke-RestMethod "https://api.supabase.com/v1/projects/$REF" -Headers $h | Format-List name, region, status
```

| Lo que ves | Qué es |
|---|---|
| `401 Unauthorized` | El token está mal copiado o se revocó: repetí el `Read-Host` |
| `404` | El `$REF` está mal: tienen que ser exactamente las 20 letras |
| `status` distinto de `ACTIVE_HEALTHY` | El proyecto todavía se está creando: esperá y repetí |

---

## 3. Conexión a la base

Los archivos SQL se ejecutan con `psql` dentro de Docker, con la cadena de conexión del **Session pooler** (funciona en cualquier red; la conexión directa es solo IPv6).

1. En el dashboard: botón **Connect** (arriba) → **Connection string** → tipo **URI** → **Session pooler**. Copiá la línea: se parece a
   `postgresql://postgres.<ref>:[YOUR-PASSWORD]@aws-0-<región>.pooler.supabase.com:5432/postgres`
2. Pegala acá (es la plantilla, todavía sin contraseña) y después la contraseña de la base del paso 1.3:

```powershell
$plantilla = Read-Host "URI del Session pooler (con [YOUR-PASSWORD])"
$secDb = Read-Host "Contraseña de la base" -AsSecureString
$pwDb  = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secDb))
$env:DBURL = $plantilla.Replace("[YOUR-PASSWORD]", [uri]::EscapeDataString($pwDb))
Remove-Variable pwDb

# Comprobar: tiene que responder "PostgreSQL 17..." (o 15)
docker run --rm -e DBURL postgres:17-alpine psql "$env:DBURL" -X -t -c "select version()"
```

- La primera vez, Docker baja la imagen `postgres:17-alpine` (unos 100 MB).
- `password authentication failed`: la contraseña no es la del paso 1.3. Se puede cambiar en Project Settings → Database → **Reset database password**; después repetí este bloque.
- `could not translate host name`: copiaste la conexión directa en vez del **Session pooler**.

---

## 4. Cargar la base de datos

`supabase/cargar_base.sh` ejecuta **todos** los archivos de `supabase/sql/` en orden: `01` a `08`, `10` en adelante y el `09` al final (arma la publicación de PowerSync). Saltea los `9x`: datos opcionales y el reinicio destructivo.

```powershell
docker run --rm -e DBURL -v "${PWD}/supabase:/supabase:ro" postgres:17-alpine sh /supabase/cargar_base.sh
```

- Muestra `== <archivo>` por cada uno y tiene que terminar con `== BASE LISTA`. Tarda 1 o 2 minutos.
- Cada archivo es una transacción: si uno falla, ese no deja nada a medias. El script se frena y dice `FALLO EN 25_...: corregi y volve a correr con -e DESDE=25`. Corregí y seguí **desde ese archivo**; los anteriores ya entraron y fallarían al repetirse ("already exists"):

```powershell
docker run --rm -e DBURL -e DESDE=25 -v "${PWD}/supabase:/supabase:ro" postgres:17-alpine sh /supabase/cargar_base.sh
```

- Nunca ejecutes `99_reset_desarrollo.sql` en un proyecto con datos reales: borra todo.
- No uses `npx supabase db query --file` para estos archivos: no acepta varias sentencias por archivo ("cannot insert multiple commands into a prepared statement").

Comprobar:

```powershell
docker run --rm -e DBURL postgres:17-alpine psql "$env:DBURL" -X -c "select count(*) as tablas_powersync from pg_publication_tables where pubname = 'powersync'" -c "select to_regclass('public.online_charges') as a29, to_regprocedure('private.online_bar_stock(uuid,uuid)') as a30, to_regclass('public.v_night_tax_by_method') as a31, to_regprocedure('private.online_rrpp_quote(uuid,uuid,jsonb,text,numeric)') as a33, pg_get_functiondef('private.online_charge_create(uuid,uuid,jsonb,numeric,text,numeric,text)'::regprocedure) like '%Archivo 34%' as a34, to_regclass('public.v_dashboard_nights') as a35, to_regclass('public.idx_sales_club_online_ticket') as a36" -c "select count(*) as metodos_de_pago from public.payment_methods where active"
```

Tiene que dar `tablas_powersync = 28`, las columnas `a29` a `a33`, `a35` y `a36` **con nombre** (ninguna vacía), `a34 = t` y `metodos_de_pago = 4` (PIX, Transferencia, Efectivo y Mercado Pago).

<details>
<summary>Alternativa sin Docker: SQL Editor</summary>

Pegá cada archivo de `supabase/sql/` **completo** en Supabase → **SQL Editor** → **Run**, uno por uno, en este orden:

```
01 02 03 04 05 06 07 08
10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31 32 33 34 35 36
09
```

Y las consultas de comprobación de arriba, en el mismo SQL Editor.
</details>

---

## 5. Primer administrador

El panel solo se abre para quien figura en `platform_admins`.

1. Dashboard → **Authentication → Users → Add user → Create new user**: tu email y una contraseña larga, con **Auto Confirm User** marcado.
2. Convertilo en administrador (no hace falta editar ningún archivo):

```powershell
$EMAIL  = "<tu-email>"
$NOMBRE = "<Tu Nombre>"
docker run --rm -e DBURL -v "${PWD}/supabase/sql:/sql:ro" postgres:17-alpine psql "$env:DBURL" -X -q -v ON_ERROR_STOP=1 -c "select set_config('onticket.admin_email', '$EMAIL', false)" -c "select set_config('onticket.admin_name', '$NOMBRE', false)" -f /sql/91_primer_administrador.sql
```

- Muestra tu email y tu nombre y después `NOTICE: Administrador creado: ...`. Si lo repetís: `Ya es administrador`.
- `No existe un usuario en Authentication con el email ...`: el usuario del punto 1 no está creado o el email es otro.
- Otro administrador más adelante: mismo procedimiento con su email. Cada administrador ve **solo los clubs que creó**.

**Opcional, solo desarrollo:** un club de prueba con productos y personal del posnet. En `supabase/sql/90_datos_demo.sql` cambiá el email de la línea `<<< CAMBIAR` por el tuyo y ejecutalo:

```powershell
docker run --rm -e DBURL -v "${PWD}/supabase/sql:/sql:ro" postgres:17-alpine psql "$env:DBURL" -X -q -v ON_ERROR_STOP=1 -f /sql/90_datos_demo.sql
```

En **producción no** ejecutes el `90`.

---

## 6. Secretos de las Edge Functions

`pos-login`, `pos-upload` y `barra` firman y verifican el JWT del posnet y de la barra con una llave propia (RSA). Se genera en tu compu y va directo a Supabase, sin mostrarse:

```powershell
# Genera la llave en un archivo temporal, la sube y borra el archivo
npx --yes deno@2.5.6 run supabase/functions/pos-login/generar-llave-jwt.ts | ForEach-Object { "POS_JWT_PRIVATE_JWK=$_" } | Out-File -Encoding ascii llave.env
npx supabase secrets set --remote=$REF --env-file llave.env
Remove-Item llave.env

# CORS: desde qué páginas se puede llamar a las funciones
npx supabase secrets set --remote=$REF "PANEL_ORIGIN=$SITIO,http://localhost:5173"   # producción: solo "PANEL_ORIGIN=$SITIO" (paso 11)

# Comprobar: muestra nombres y huellas, nunca los valores
npx supabase secrets list --remote=$REF
```

Tiene que aparecer `POS_JWT_PRIVATE_JWK` y `PANEL_ORIGIN`.

- **`PANEL_ORIGIN`** es la dirección donde se abre el panel, solo el comienzo (sin `#/...` ni `/` al final), separada por comas si son varias. Si el panel cambia de dirección, se repite esa línea; no hace falta volver a publicar las funciones.
- Si el panel dice "Sin conexión" con internet, casi siempre es esto: la dirección no coincide **exactamente** (`http` o `https`, una `/` al final).
- Opcionales: `POS_JWT_AUDIENCE` (por defecto `onticket-powersync`) y `POWERSYNC_URL` (paso 10.4, cuando exista el posnet).
- `SUPABASE_URL`, `SUPABASE_DB_URL` y las claves publicable y secreta las pone Supabase solo.
- No hay secretos de Mercado Pago acá: cada club los carga desde el panel y van a Vault.

---

## 7. Publicar las Edge Functions

Las doce, siempre con `--no-verify-jwt`: cada función valida la sesión ella misma.

```powershell
$funciones = "pos-login","pos-upload","barra","qr-keys","admin-create-user","admin-update-user","admin-reset-pin","admin-reset-password","caja-online","mp-webhook","mp-cuenta","pedidos"
foreach ($f in $funciones) {
  npx supabase functions deploy $f --remote=$REF --no-verify-jwt
  if ($LASTEXITCODE -ne 0) { Write-Host "FALLO: $f" -ForegroundColor Red; break }
}

# Comprobar: las doce en ACTIVE
npx supabase functions list --remote=$REF

# El JWKS de pos-login: solo la llave PÚBLICA ("kty":"RSA" y SIN "d")
curl.exe -s "https://$REF.supabase.co/functions/v1/pos-login"
```

- Si cambiás el código de una función, se vuelve a publicar con `npx supabase functions deploy <nombre> --remote=$REF --no-verify-jwt`.
- `Cannot resolve "<ref>"`: el `$REF` no está cargado en esta ventana (paso 2).

---

## 8. Supabase Auth

El personal de la Caja online y los encargados entran con email y contraseña de Supabase Auth, y nadie puede registrarse solo: las cuentas las crean el administrador o `admin-create-user`.

```powershell
$api = "https://api.supabase.com/v1/projects/$REF/config/auth"

# Ver cómo está (anotá los rate_limit_* en docs/SEGURIDAD.md, T3)
Invoke-RestMethod $api -Headers $h | Format-List disable_signup, password_hibp_enabled, site_url, uri_allow_list, rate_limit_*

# Registro abierto apagado, URLs del panel y contraseñas filtradas
$body = @{
  disable_signup        = $true
  password_hibp_enabled = $true
  site_url              = $SITIO
  uri_allow_list        = "$SITIO/**,http://localhost:5173/**"      # producción: solo "$SITIO/**" (paso 11)
} | ConvertTo-Json
Invoke-RestMethod $api -Method Patch -Headers $h -ContentType "application/json" -Body $body |
  Format-List disable_signup, password_hibp_enabled, site_url, uri_allow_list
```

- Tiene que quedar `disable_signup : True`.
- Si da error por `password_hibp_enabled`, esa protección depende del plan de Supabase: borrá esa línea del `$body`, repetí y anotalo en `docs/SEGURIDAD.md`.
- El primer administrador ya existe (paso 5): con el registro apagado, los próximos usuarios del dashboard se crean igual con **Add user**.

---

## 9. Panel web

### 9.1 En tu compu

Arma `admin/.env.local` con la URL, la clave **publicable** (no es secreta: va al navegador) y la región, sacadas de la API:

```powershell
$proyecto = Invoke-RestMethod "https://api.supabase.com/v1/projects/$REF" -Headers $h
$publicable = (Invoke-RestMethod "https://api.supabase.com/v1/projects/$REF/api-keys" -Headers $h |
  Where-Object { $_.api_key -like "sb_publishable_*" } | Select-Object -First 1).api_key
if (-not $publicable) { Write-Host "No hay clave publicable: creala en Project Settings > API Keys y repetí" -ForegroundColor Red }
@(
  "VITE_SUPABASE_URL=https://$REF.supabase.co",
  "VITE_SUPABASE_PUBLISHABLE_KEY=$publicable",
  "VITE_SUPABASE_FUNCTIONS_REGION=$($proyecto.region)"
) | Out-File -Encoding ascii admin/.env.local
Get-Content admin/.env.local

cd admin
npm install
npm run dev          # http://localhost:5173
```

- `VITE_SUPABASE_FUNCTIONS_REGION` es la región de la base: sin ella, las funciones corren lejos de la base y cada pedido tarda 2 a 9 segundos.
- La clave **secreta** (`sb_secret_...`) nunca va en este archivo ni en Vercel.
- Entrá con el administrador del paso 5. Para volver a la raíz del repo: `cd ..`.

### 9.2 Publicar en Vercel

1. Vercel → **Add New → Project** → importá el repositorio.
2. **Root Directory: `admin`**. Framework **Vite**. Build `npm run build`, Output `dist` (los pone solo).
3. **Environment Variables** (Production): las **tres** de `admin/.env.local`, con los mismos valores. Nada más.
4. **Deploy**. Copiá la dirección que te da (`https://<algo>.vercel.app`) o configurá tu dominio.
5. Si la dirección no es la que pusiste en `$SITIO` en el paso 2, cargala y repetí la parte de CORS y Auth:

```powershell
$SITIO = "https://<la-direccion-real>.vercel.app"
npx supabase secrets set --remote=$REF "PANEL_ORIGIN=$SITIO,http://localhost:5173"
# y el bloque $body + Invoke-RestMethod -Method Patch del paso 8
```

Los encabezados de seguridad salen solos de `admin/vercel.json`: `frame-ancestors`, `nosniff`, HSTS, cámara solo para el sitio, etc. `npm run build` además agrega una Content-Security-Policy que solo deja conectar con tu proyecto de Supabase: si cambiás de proyecto, hay que volver a publicar. Si algo no carga, mirá la consola del navegador: un bloqueo de CSP dice `Refused to ...`.

Comprobar:

```powershell
curl.exe -sI $SITIO        # tiene que mostrar strict-transport-security, x-frame-options, permissions-policy...
curl.exe -s -D - -o NUL -X OPTIONS "https://$REF.supabase.co/functions/v1/caja-online" -H "Origin: https://otro-sitio.example" -H "Access-Control-Request-Method: POST" | Select-String "access-control-allow-origin"
```

La segunda línea tiene que mostrar **tu** `$SITIO`, no `otro-sitio.example` ni `*`.

---

## 10. Primeras pruebas

### 10.1 Panel

1. Entrá al panel con tu administrador → **Clubs** → **Nuevo club** (nombre, slug, zona horaria `America/Argentina/Buenos_Aires`, inicio de jornada 12).
2. **Cajas/Barras:** un depósito, una barra y una caja que venda desde esa barra.
3. **Productos:** un producto con precio y costo; **Cargar depósito**. En **Stock en barra**, pasá unidades a la barra.
4. **Impuestos:** los del club, con los métodos que los disparan.
5. **Iniciar noche** (arriba), con el cambio de cada caja.
6. **Ventas** tiene que mostrar la noche en curso.

### 10.2 Barra (PWA)

1. **Personal → Nuevo personal**, rol **Barra**, con usuario y PIN (6 a 12 letras o números; ni `123456`, ni `111111`, ni `abcdef`). **Asignar** → una barra.
2. En el teléfono, abrí el panel publicado (`https`: la cámara lo exige) → modo **Barra** → club, usuario y PIN.
3. Arriba: el nombre de la barra y **En línea**. En **Stock** se ve la barra y el depósito.

### 10.3 Caja online con Mercado Pago (opcional)

Paso a paso con capturas: `docs/MERCADO_PAGO.md`. En resumen:

1. En Mercado Pago: aplicación, sucursal y caja (POS) con su `external_id`, y webhook (evento **Order**) a `https://<ref>.supabase.co/functions/v1/mp-webhook?club=<id del club>`. Para pruebas: pestaña **Modo de prueba** y vendedor de prueba.
2. Panel → club → **Configuración → Mercado Pago** (solo el administrador): Access Token y clave del webhook. Van a Vault y no se vuelven a mostrar.
3. **Cajas/Barras:** en la caja, **Caja de Mercado Pago** = el `external_id` → **Guardar** → **Verificar**.
4. **Personal:** un usuario **Caja online** (email + contraseña), asignado a esa caja.
5. Con la noche iniciada: login en modo **Caja online** y cobrá en efectivo, con Mercado Pago o mixto.
6. **Caja online RRPP:** un usuario **Caja online RRPP** (email + contraseña) con una caja. Al tocar **Cobrar** elige **Free** (mantener apretado "Entregar free"), **Descuento %**, **Precio fijo** o **Cobrar sin descuento**. Paga los impuestos del club como la Caja online, sobre lo cobrado (un free no paga). En **Ventas**, el free se ve como "Free · costo $X".

### 10.4 PowerSync (solo cuando exista el posnet Kotlin)

La barra y la Caja online no lo usan. Se configura en <https://dashboard.powersync.com>, una vez por proyecto. Más detalle en `powersync/LEEME.md`.

1. **Create instance**, en una región cercana a Supabase.
2. **Database connection** → **Supabase** → configuración guiada. Crea un usuario de replicación `powersync_<algo>`; su contraseña va a tu gestor de claves. Host de la conexión directa, base `postgres`, SSL `verify-full`.
3. La configuración guiada **publica todas las tablas**. Dejá solo las 28 de Onticket:

```powershell
docker run --rm -e DBURL -v "${PWD}/supabase:/supabase:ro" postgres:17-alpine psql "$env:DBURL" -X -v ON_ERROR_STOP=1 -f /supabase/powersync_publicacion.sql
```

   Tiene que mostrar `28` y ninguna fila en la segunda consulta. Si PowerSync dice `permission denied for table <tabla>` (una tabla creada después de conectarlo), dale lectura:

```powershell
$TABLA = "<tabla>"
docker run --rm -e DBURL postgres:17-alpine psql "$env:DBURL" -X -c "DO `$`$ DECLARE r record; BEGIN FOR r IN SELECT rolname FROM pg_roles WHERE rolreplication AND rolname LIKE 'powersync%' LOOP EXECUTE format('GRANT SELECT ON public.%I TO %I', '$TABLA', r.rolname); END LOOP; END `$`$;"
```

4. **Client Auth**: **Use Supabase Auth** desmarcado. **JWKS URI** = `https://<ref>.supabase.co/functions/v1/pos-login` (agregalo a la lista con **+**). **JWT Audience** = `onticket-powersync`. Después **Save and Deploy**, no solo Save; si no, aparece `PSYNC_S2101`.
5. **Sync Streams**: pegá `powersync/sync-config.yaml` entero → **Validate** → **Deploy**.
6. URL de la instancia para el posnet:

```powershell
npx supabase secrets set --remote=$REF POWERSYNC_URL=https://<instancia>.powersync.journeyapps.com
```

7. Comprobar: `docker run --rm -e DBURL postgres:17-alpine psql "$env:DBURL" -X -c "select slot_name, active from pg_replication_slots where slot_name like 'powersync%'"` tiene que mostrar `active = t`.

---

## 11. Producción: lo que cambia

Para el proyecto de producción, además de todo lo anterior:

```powershell
# CORS y Auth SOLO con el sitio publicado (sin localhost)
npx supabase secrets set --remote=$REF "PANEL_ORIGIN=$SITIO"
$body = @{ disable_signup = $true; password_hibp_enabled = $true; site_url = $SITIO; uri_allow_list = "$SITIO/**" } | ConvertTo-Json
Invoke-RestMethod "https://api.supabase.com/v1/projects/$REF/config/auth" -Method Patch -Headers $h -ContentType "application/json" -Body $body |
  Format-List disable_signup, password_hibp_enabled, site_url, uri_allow_list
```

- **Sin** `90_datos_demo.sql`.
- Mercado Pago con la cuenta **real**, conectada por el administrador (no la de prueba).
- Para probar contra producción desde tu compu, sumá `,http://localhost:5173` a `PANEL_ORIGIN` mientras dure la prueba y sacalo al terminar.
- Comprobá <https://securityheaders.com> (nota A). Desde la consola del navegador en el panel, un `signUp` tiene que responder "Signups not allowed".

**Antes de abrir a clubs reales** (detalle en `docs/SEGURIDAD.md`, sección 4):
- [ ] **Anti-bots**: Cloudflare Turnstile en el login del panel (Supabase Auth → Attack Protection) y en `pos-login`.
- [ ] **Límite de pedidos por IP**: `pos-login` primero; después `caja-online`, `barra` y `admin-*`.
- [ ] Auditoría completa con `cybersecurity-auditor`, sin hallazgos críticos ni altos.
- [ ] Backups de la base activos y una restauración probada.

---

## 12. Cerrar

```powershell
Remove-Item Env:SUPABASE_ACCESS_TOKEN, Env:DBURL -ErrorAction SilentlyContinue
Remove-Variable h, sec, secDb, plantilla -ErrorAction SilentlyContinue
npx supabase logout
```

Y en <https://supabase.com/dashboard/account/tokens>, **revocá** el token `onticket-instalacion`: administra toda la cuenta.

---

## Volver a empezar los clubs de un administrador

Para dejar limpio un administrador (por ejemplo, después de probar) y volver a crear sus clubs desde cero. **Destructivo y sin vuelta atrás.** Borra sus clubs con **todo**: ventas, pagos, retiros, stock, noches, cambio, cajas, barras, productos, combos, promociones, impuestos, personal, historial, cuenta de Mercado Pago y llaves del QR (también sus secretos en Vault), y los usuarios de Authentication de los encargados y las Cajas online (así se pueden volver a crear con el mismo email). **No toca** al administrador (sigue entrando y crea clubs) ni los clubs de otros administradores.

**Desde el SQL Editor de Supabase** (lo más simple):

1. Abrí `supabase/sql/92_borrar_clubs_de_administrador.sql`, copialo entero y pegalo en **SQL Editor**.
2. En la línea `<<< CAMBIAR EMAIL`, reemplazá `CAMBIAR@gmail.com` por el gmail del administrador (el que usa para entrar al panel).
3. **Run.** Es un ensayo: la tabla de resultado muestra los clubs y cuántas filas se borrarían, y no borra nada.
4. Si está bien, en la línea `<<< CAMBIAR A BORRAR` cambiá `'NO'` por `'BORRAR'` y **Run** otra vez. La tabla dice `== BORRADO ==`.
5. Para un solo club, escribí su slug entre las comillas de la línea `<<< SOLO UN CLUB`.

**Desde la terminal** (sin editar el archivo; necesita Docker y `$env:DBURL`, paso 3), desde la raíz del repo:

```powershell
# 1) Ensayo: muestra qué clubs y cuántas filas borraría, y no borra nada
.\supabase\borrar_clubs.ps1 -Email admin@gmail.com

# 2) Borrar de verdad (pide escribir BORRAR)
.\supabase\borrar_clubs.ps1 -Email admin@gmail.com -Confirmar

# Solo un club, por su slug
.\supabase\borrar_clubs.ps1 -Email admin@gmail.com -Club mi-club -Confirmar
```

- Corré siempre primero el ensayo y mirá que la lista de clubs sea la que esperás.
- Es todo o nada: si algo falla, no se borra nada y el error lo dice.
- Corrélo **sin una noche abierta**: bloquea las tablas unos segundos.
- Las tablas de solo agregar (ventas, auditoría, stock) se pueden borrar porque el script apaga sus triggers **solo dentro de la transacción** y los deja como estaban.
- **Las fotos de productos quedan en Storage** (no se borran con SQL): el resumen dice cuántas; se borran a mano en Storage → `product-images` → la carpeta con el id del club.
- En Mercado Pago quedan la sucursal y las cajas creadas: no molestan y se reutilizan si el club nuevo tiene el mismo nombre (o se borran como dice `docs/MERCADO_PAGO.md`).
- En producción, solo con un backup reciente.

---

## Problemas frecuentes

| Lo que ves | Qué es |
|---|---|
| El panel dice "Sin conexión" con internet | `PANEL_ORIGIN` no coincide con la dirección del navegador (paso 6), o una función no está publicada (paso 7). Mirá Edge Functions → Logs |
| El panel abre pero no muestra clubs | Tu usuario no es administrador (paso 5) |
| "Falta desplegarla en Supabase" | Esa Edge Function no está publicada (paso 7) |
| 500 al entrar a la Caja online | Falta un archivo SQL (paso 4) o la función: Edge Functions → Logs |
| No se puede crear una Caja online RRPP | Falta el archivo `33` o publicar `admin-create-user` |
| La Caja online RRPP no muestra impuestos en Ventas | Falta el archivo `34` |
| "Solo una Caja online RRPP da free o descuentos." | La persona es Caja online común; el rol no cambia, así que creá otro usuario Caja online RRPP |
| "Mercado Pago no está listo" | El club no conectó la cuenta o la caja no tiene su caja de Mercado Pago (10.3) |
| El QR no se paga nunca | La caja de Mercado Pago no coincide o las credenciales son de otra cuenta |
| "Sin stock en la barra" | Cargá la barra en **Stock en barra** (el depósito no cuenta) |
| La barra no abre la cámara | El panel no está en `https` (usá el publicado en Vercel) |
| Escaneo "Retirado · Sin conexión" | Normal: la caja vendió sin internet y se pasa sola a Retirado cuando sincroniza |
| "No hay una noche iniciada" | **Iniciar noche** en el panel |
| `PSYNC_S2101` | PowerSync no tomó el JWKS: **Save and Deploy** en Client Auth (10.4) |

---

## Al agregar algo nuevo al proyecto

- **Archivo SQL nuevo** (`37_...`): `supabase/cargar_base.sh` lo toma solo (`[1-8][0-9]_*.sql`). En un proyecto que ya existe, se aplica solo ese archivo:
  `docker run --rm -e DBURL -v "${PWD}/supabase/sql:/sql:ro" postgres:17-alpine psql "$env:DBURL" -X -v ON_ERROR_STOP=1 -f /sql/37_<nombre>.sql` (con `$env:DBURL` del paso 3). Sumalo a la lista de la alternativa con SQL Editor y, si crea algo verificable, a las consultas de comprobación.
- **Tabla nueva con `club_id`:** el script `92` (volver a empezar los clubs) la borra sola. Si el club deja datos fuera de las tablas con `club_id` (un secreto nuevo en Vault, otra carpeta de Storage, usuarios de Authentication), sumalo al `92` y a su prueba `270`.
- **Tabla nueva que necesita el posnet:** sumala al `09` y a `supabase/powersync_publicacion.sql`.
- **Edge Function nueva:** sumala a `$funciones` del paso 7 (y a "Las diez").
- **Secreto nuevo:** al paso 6.
