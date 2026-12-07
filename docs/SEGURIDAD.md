# Seguridad de Onticket: estado, auditorías y tareas

Registro vivo de la seguridad del proyecto: qué protección existe hoy, qué encontró cada auditoría y qué falta hacer. Cada tarea tiene casilla, responsable de capa y cómo verificarla. Al cerrar una tarea: marcar `[x]`, poner la fecha y dejar la evidencia (comando, prueba o captura).

- Fuente de verdad de las reglas: `CLAUDE.md` (secciones 3, 4 y 5).
- Proyecto de Supabase de desarrollo: ref `ozkdunuakisdyefecozk` (la URL no es secreta; las claves nunca van a este archivo).
- Hosting del panel: Vercel (sitio estático). **Vercel solo sirve los archivos del panel**: el navegador, el posnet y Mercado Pago hablan directo con Supabase. Ningún firewall ni anti-bot de Vercel protege la base ni las Edge Functions.

---

## 1. Qué protección hay hoy

| Área | Protección | Dónde vive | Prueba |
|---|---|---|---|
| Aislamiento entre clubs | `club_id` en todo, claves foráneas compuestas, una fila nunca cambia de club | `supabase/sql/01` a `35` | `030_seguridad`, `040_calidad_esquema` y cada prueba de aislamiento |
| Permisos del panel | GRANT por columna + RLS por fila; `anon` sin acceso (solo fotos públicas de productos) | `08_seguridad.sql` y siguientes | `030_seguridad`, `040_calidad_esquema` |
| Edge Functions | Validan la sesión ellas mismas (`auth.getUser` o JWT propio de `pos-login`); club, persona y rol salen de la sesión o de la base, nunca del pedido | `supabase/functions/*` | `deno test` (173) + integración contra Postgres |
| HTTPS | Vercel redirige http → https; Supabase solo atiende por https | hosting | — |
| Contenido del sitio (CSP) | Política agregada al compilar: scripts propios y conexiones solo al sitio y a `VITE_SUPABASE_URL` | `admin/src/lib/csp.ts`, `admin/vite.config.ts` | `csp.test.ts` |
| Secretos | Llaves privadas del QR, Access Token y clave del webhook de Mercado Pago en **Supabase Vault**; al navegador solo la clave publicable | archivos `26`, `29`, `32` | `180_llaves_y_login`, `210_caja_online` |
| PIN (posnet y barra) | Hash bcrypt, 6 a 12 letras o números no triviales; **5 fallos = bloqueo de 15 min** por usuario, reservado en la base antes de comparar (100 pedidos a la vez comparan como mucho 5); misma respuesta 401 para club, usuario o PIN equivocados | `pos-login`, archivo `26` | `180_llaves_y_login`, integración |
| Login con email (panel, Caja online) | Supabase Auth, con sus límites por IP (configurables en el dashboard) | Supabase | — |
| QR del ticket | Firma Ed25519 por caja + cifrado X25519/AES-GCM para la barra; **el servidor vuelve a verificar la firma** al retirar | `qr/`, `admin/src/lib/qr/`, `barra` | 66 pruebas del QR, `barra` |
| Mercado Pago | Firma del webhook en tiempo constante, ventana de `ts`, la orden se lee de la API y debe coincidir en caja, cuenta y monto; solo el administrador conecta la cuenta | `mp-webhook`, `caja-online`, archivo `32` | `mercadopago_test.ts`, `230_mp_solo_administrador` |
| Caja online RRPP | Solo ese rol da free o descuentos (403 y la base lo repite), nunca bajo el costo, motivo obligatorio, tope por noche en el servidor | archivo `33`, `caja-online` | `240_caja_online_rrpp` + 21 mutaciones |
| Errores | 500 con CORS y sin detalles internos; nunca se loguea un PIN, hash, token ni contraseña | `_shared/http.ts` | pruebas de cada función |
| Dependencias | `npm audit --omit=dev` = 0 | `admin/package.json` | `npm audit` |

---

## 2. Historial de auditorías

### 2026-11-16: revisión de seguridad (posnet, barra, llaves)
Corregidos y probados: bloqueo con pedidos simultáneos, venta y retiro simultáneos, llave de una caja desactivada (se retira sola), controles `key_register_mismatch` y `sale_present_not_applied`, tamaño del lote de `pos-upload`, errores que trababan la cola, JWKS por lista blanca, secretos mal pegados en los logs, caja del token sellada en ventas y turnos, costo del catálogo al recibir y sustitución con datos del catálogo (archivo `27`, `v_pos_upload_issues`).

Quedaron abiertos: ver tareas **P2**, **P3**, **T6.2** a **T6.4**.

### 2026-11-17: `cybersecurity-auditor` (foco Caja online y Mercado Pago)
Sin hallazgos críticos.

| Id | Hallazgo | Estado |
|---|---|---|
| A1 | La barra confiaba en la PWA para la firma del QR | Corregido: `barra` verifica la firma en el servidor |
| M1 | El webhook tocaba la base antes de validar la firma | Corregido |
| M2 | Una cuenta de prueba podía figurar en producción | Corregido (falta ver el tag `test_user` con la cuenta de prueba real) |
| M3 | Un encargado podía conectar su propia cuenta de Mercado Pago | Corregido: archivo `32` |
| M4 | Sin Content-Security-Policy | Corregido en el `index.html`; **falta** `frame-ancestors` como encabezado (tarea **T2**) |
| M5 | Dependencias de compilación vulnerables | Corregido con `overrides`; `picomatch` sin versión corregida (solo se usa al compilar) |
| B1 | La orden de Mercado Pago no se cotejaba con el cobro | Corregido: regla 57 |
| B2 | Sin ventana de tiempo en el webhook | Corregido |
| B3 | `caja-online` mostraba mensajes internos de la base | Corregido |
| B4 | CORS abierto (`*`) | Corregido: `PANEL_ORIGIN` cargado (2026-11-30). Falta sacar `localhost` antes de producción (tarea **T1**) |
| I1 | `online_cashier` no mira si la barra está activa | **Abierto** (tarea **T6.1**) |
| I3 | La pantalla dependía de la dirección | Corregido: el rol decide la pantalla |

### Próxima auditoría
- [ ] Auditoría completa con `cybersecurity-auditor` después de cerrar la sección 3 y antes de producción. Anotar aquí la fecha y los hallazgos con el mismo formato.

---

## 3. Antes de usarlo con clubs reales

### T1. Cargar `PANEL_ORIGIN` (CORS)
Sin él, las Edge Functions responden `Access-Control-Allow-Origin: *`.
- [x] 2026-11-30: cargado. Un origen ajeno recibe `access-control-allow-origin: http://localhost:5173` (el primero de la lista), no `*`, en `caja-online`, `barra` y `mp-cuenta`.
- [ ] Confirmar que la URL publicada del panel esté en la lista (el valor del secreto no se puede leer) y, antes de producción, sacar `localhost`.
- Cómo: en Supabase → Edge Functions → Secrets, `PANEL_ORIGIN` = la URL de Vercel. Si también probás en local, agregala separada por coma, por ejemplo `https://onticket.vercel.app,http://localhost:5173`. Antes de producción, sacá `localhost`.
- O por CLI, desde la raíz del repo: `npx supabase secrets set PANEL_ORIGIN=https://<tu-sitio>.vercel.app --remote=ozkdunuakisdyefecozk`.
- **Verificar:** en el navegador, pestaña Red, un pedido a `/functions/v1/caja-online` responde con `access-control-allow-origin` igual a tu sitio, no `*`.

### T2. Encabezados de seguridad en Vercel
- [x] 2026-11-18: creado `admin/vercel.json` (Root Directory de Vercel = `admin`). Trae:
  - `frame-ancestors 'none'` y `X-Frame-Options: DENY`;
  - `nosniff`, `Referrer-Policy` y `Cross-Origin-Opener-Policy`;
  - `Permissions-Policy` con la cámara solo para el propio sitio, por el escáner de la barra;
  - HSTS de 2 años, sin `preload` (que compromete al dominio);
  - `sw.js` e `index.html` sin caché, para que la versión nueva llegue a los teléfonos.

  Prueba: `admin/src/lib/vercel.test.ts`.
- [ ] Verificar después de publicar en Vercel: `curl.exe -sI https://<tu-sitio>.vercel.app` muestra los encabezados (o securityheaders.com: nota A).

### T3. Configuración de Supabase Auth (dashboard)
- [ ] Authentication → Sign In / Providers: **desactivar el registro abierto** ("Allow new users to sign up"). Los usuarios los crean el administrador o `admin-create-user`. **Verificado el 2026-11-30: sigue abierto** (`/auth/v1/settings` → `disable_signup: false`).
- [ ] Authentication → Attack Protection: activar **protección de contraseñas filtradas** (HaveIBeenPwned).
- [ ] Authentication → Rate Limits: revisar los límites de inicio de sesión y de envío de emails. Dejar los valores por defecto o bajarlos; anotar aquí lo que quedó.
- [ ] Authentication → URL Configuration: Site URL = la URL de Vercel; Redirect URLs solo tus dominios.
- **Verificar:** un `signUp` desde la consola del navegador responde "Signups not allowed".

### T4. Claves y entorno del panel publicado
- [ ] En Vercel → Environment Variables solo `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` y `VITE_SUPABASE_FUNCTIONS_REGION`. **Nunca** la clave secreta (todo lo que empieza con `VITE_` termina en el navegador).
- [ ] Borrar `VITE_POWERSYNC_URL` si quedó: ya no se usa.
- [ ] Compilar con el proyecto correcto: la CSP solo deja conectar con `VITE_SUPABASE_URL`.

### T5. Publicar lo pendiente
- [x] 2026-11-30: SQL `32` a `35` aplicado. Las 89 funciones de `public` y `private` tienen el mismo cuerpo que el repo.
- [x] 2026-11-30: las diez funciones publicadas, sin `verify_jwt`; código bajado y comparado con el repo (solo difieren comentarios y copias anteriores de módulos compartidos, sin efecto). Para volver a publicar, desde la raíz del repo:
  ```
  npx supabase functions deploy caja-online --remote=ozkdunuakisdyefecozk --no-verify-jwt
  npx supabase functions deploy admin-create-user --remote=ozkdunuakisdyefecozk --no-verify-jwt
  npx supabase functions deploy admin-update-user --remote=ozkdunuakisdyefecozk --no-verify-jwt
  npx supabase functions deploy admin-reset-pin --remote=ozkdunuakisdyefecozk --no-verify-jwt
  npx supabase functions deploy pos-login --remote=ozkdunuakisdyefecozk --no-verify-jwt
  ```
  (`admin-reset-pin` y `pos-login` llevan el PIN con letras del 2026-11-18.)
- [ ] `npx supabase logout` al terminar: el token de la CLI administra toda la cuenta.

### T6. Pendientes menores de las auditorías
- [ ] **T6.1 (I1)** `private.online_cashier` no exige que la barra de la caja esté activa (`inventory_locations.active` y `deleted_at IS NULL`). Archivo SQL nuevo (`37`), con su prueba y su mutación. Capa: `db-architect`.
- [ ] **T6.2** Rol de conexión propio para las Edge Functions en lugar de `postgres` (hoy cada transacción hace `SET LOCAL ROLE service_role`, pero la conexión es de superusuario).
- [ ] **T6.3** Borrar de Vault las llaves privadas retiradas hace más de 48 h, y un "revocar ya" sin las 48 h de gracia para un posnet robado.
- [ ] **T6.4** Tope de `sync_errors` por aparato y hora: un posnet adulterado podría llenar la tabla.
- [ ] **T6.5** Actualizar `picomatch` cuando salga la versión corregida (`npm audit` completo).

---

## 3 bis. Comandos (PowerShell, desde la raíz del repo)

> Para el proyecto de **producción** (un Supabase nuevo), seguí `supabase/NUEVO_PROYECTO.md`, paso 10: son los mismos comandos, pero sin `localhost`. Estos de acá son para el proyecto de desarrollo.

Estos comandos hacen T1, T3 y T5 desde la terminal. Necesitan un **token de acceso personal** de Supabase (supabase.com/dashboard/account/tokens); lo usan la CLI y la Management API. Al terminar se borra de la sesión y se revoca en el dashboard.

```powershell
cd C:\Users\javie\OneDrive\Desktop\onticket\onticket
$REF   = "ozkdunuakisdyefecozk"
$SITIO = "https://TU-SITIO.vercel.app"   # tu URL de Vercel, sin barra al final

# Token sin que quede en pantalla ni en el historial
$sec = Read-Host "Token de Supabase (sbp_...)" -AsSecureString
$env:SUPABASE_ACCESS_TOKEN = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))

# T5 (ya hecho, 2026-11-30): SQL 33 y verificacion, con psql en Docker ($env:DBURL: NUEVO_PROYECTO.md, paso 3).
# Ojo: "npx supabase db query --file" NO sirve (no acepta varias sentencias por archivo).
docker run --rm -e DBURL -v "${PWD}/supabase/sql:/sql:ro" postgres:17-alpine psql "$env:DBURL" -X -v ON_ERROR_STOP=1 -f /sql/33_caja_online_rrpp.sql
docker run --rm -e DBURL postgres:17-alpine psql "$env:DBURL" -X -c "select to_regprocedure('private.online_rrpp_quote(uuid,uuid,jsonb,text,numeric)') as archivo_33"

# T1: CORS (sacar localhost antes de produccion)
npx supabase secrets set "PANEL_ORIGIN=$SITIO,http://localhost:5173" --remote=$REF
npx supabase secrets list --remote=$REF

# T5: funciones
foreach ($f in "caja-online","admin-create-user","admin-update-user","admin-reset-pin","pos-login") {
  npx supabase functions deploy $f --remote=$REF --no-verify-jwt
}

# T3: Supabase Auth (Management API). Primero ver como esta:
$h   = @{ Authorization = "Bearer $env:SUPABASE_ACCESS_TOKEN" }
$api = "https://api.supabase.com/v1/projects/$REF/config/auth"
Invoke-RestMethod $api -Headers $h | Format-List disable_signup, password_hibp_enabled, site_url, uri_allow_list, rate_limit_*

# Cerrar el registro abierto, fijar URLs y activar contrasenas filtradas
$body = @{
  disable_signup        = $true
  password_hibp_enabled = $true
  site_url              = $SITIO
  uri_allow_list        = "$SITIO/**,http://localhost:5173/**"
} | ConvertTo-Json
Invoke-RestMethod $api -Method Patch -Headers $h -ContentType "application/json" -Body $body |
  Format-List disable_signup, password_hibp_enabled, site_url, uri_allow_list

# Verificar CORS: un origen ajeno NO tiene que volver en la respuesta
curl.exe -s -D - -o NUL -X OPTIONS "https://$REF.supabase.co/functions/v1/caja-online" -H "Origin: https://otro-sitio.example" -H "Access-Control-Request-Method: POST" | Select-String "access-control-allow-origin"

# Cerrar
Remove-Item Env:SUPABASE_ACCESS_TOKEN
npx supabase logout
```

- Si `password_hibp_enabled` da error, es porque esa protección depende del plan de Supabase. Repetí el `Patch` sin esa línea y anotalo acá.
- Los `rate_limit_*` que muestra el primer `Invoke-RestMethod` son los límites de Auth: anotá sus valores en T3.

**Script destructivo `supabase/borrar_clubs.ps1`** (archivo `92`, desde el 2026-12-05): borra todos los clubs de un administrador con sus ventas, su auditoría, sus secretos de Vault y los usuarios de Authentication de su personal. Necesita la contraseña de la base (`$env:DBURL`, la de `postgres`), así que solo lo puede correr quien ya tiene acceso total. Sin `-Confirmar` es un ensayo; con `-Confirmar` pide escribir `BORRAR`. Apaga los triggers de solo agregar solo dentro de su transacción (la prueba `270` verifica que queden como estaban). En producción: solo con un backup reciente, y borrar `$env:DBURL` al terminar.

## 4. Para producción (decidido el 2026-11-18: se hacen antes de salir a producción)

### P2. Anti-bots (captcha)
Supabase Auth trae **Cloudflare Turnstile** y **hCaptcha** integrados.
- [ ] Crear el sitio en Cloudflare Turnstile (gratis); la clave secreta va al dashboard de Supabase (Authentication → Attack Protection → Enable CAPTCHA protection) y **nunca** al repo.
- [ ] Panel: widget de Turnstile en el login (modos Administración y Caja online); el token va en `signInWithPassword({ email, password, options: { captchaToken } })`. Sumar `challenges.cloudflare.com` a la CSP (`script-src` y `frame-src`).
- [ ] Login de barra (`pos-login`): verificar el token de Turnstile en la función (`https://challenges.cloudflare.com/turnstile/v0/siteverify`) con un secreto propio (`TURNSTILE_SECRET`). El posnet Kotlin no tiene navegador: para él, límite por IP (P3) en lugar de captcha.
- [ ] Pruebas: login sin token rechazado, token inválido rechazado, token válido pasa (Turnstile tiene claves de prueba que siempre aprueban o siempre fallan).

### P3. Límite de pedidos a la API (rate limiting)
Ni la Data API ni las Edge Functions tienen límite por IP propio.
- [ ] **`pos-login` primero.** Hoy cualquiera puede **bloquear a propósito** a una persona del personal (5 PIN errados), y el 423 deja saber que el usuario existe. Hacer:
  - límite por IP (`x-forwarded-for` de Supabase) con demora progresiva, en una tabla `private` de solo `service_role`, con ventana y limpieza;
  - el bloqueo por usuario sigue, pero sin revelar existencia: misma respuesta y demora para usuario inexistente.
- [ ] Límite por sesión o IP en `caja-online` (`cobrar`), `barra` (`retirar`, `recargar`) y `admin-*` (altas y cambios de PIN).
- [ ] `pos-upload`: tope por aparato (con T6.4).
- [ ] Data API: tope de filas (`max_rows` de PostgREST en el dashboard de Supabase, API Settings) y revisar que los listados del panel pidan con `limit`.
- [ ] Mutaciones: quitar el límite tiene que hacer fallar una prueba.
- [ ] Opcional: un proxy con WAF delante de Supabase (Cloudflare) si aparece abuso real.

### Antes de abrir producción
- [ ] Sección 3 cerrada.
- [ ] P2 y P3 cerrados.
- [ ] Auditoría completa con `cybersecurity-auditor` sin hallazgos críticos ni altos abiertos.
- [ ] `PANEL_ORIGIN` sin `localhost`.
- [x] 2026-11-30: cuenta de Mercado Pago de producción conectada en un club (otro club conserva la de prueba). **Ya se cobra plata real con las tareas de la sección 3 abiertas.**
- [ ] Backups de la base activos (plan de Supabase) y probado restaurar uno.

---

## 5. Cómo se verifica todo
| Capa | Comando |
|---|---|
| Base | `bash supabase/tests/run.sh` y `bash supabase/tests/mutaciones.sh` |
| Edge Functions | `npx --yes deno@2.5.6 test --allow-env supabase/functions` (integración: `--allow-net` con `ONTICKET_TEST_DB_URL`) |
| Panel | `npm test` y `npm run build` en `admin/` |
| Dependencias | `npm audit --omit=dev` en `admin/` |
| Encabezados | `curl -sI https://<tu-sitio>.vercel.app` |
