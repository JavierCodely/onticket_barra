# Publicar en Supabase después de cargar los scripts

Esta guía es para el proyecto de desarrollo (`ozkdunuakisdyefecozk`), después de reiniciar con el `99` y cargar del `01` al `38`. Para un proyecto nuevo desde cero, seguí `NUEVO_PROYECTO.md`.

Todos los comandos se corren en **PowerShell**, desde la carpeta raíz del repo (`onticket/`).

---

## 1. Volver a ser administrador

El `99` borra a los administradores de plataforma. En el SQL Editor de Supabase, abrí `supabase/sql/91_primer_administrador.sql`, cambiá el email donde dice `<<< CAMBIAR` por el tuyo y ejecutalo.

---

## 2. Entrar a la CLI de Supabase

```powershell
npx supabase login
```

---

## 3. Publicar las Edge Functions

Son 12 y todas llevan `--no-verify-jwt`, porque cada función valida la sesión ella misma.

Copiá y pegá de a una línea, o todas juntas:

```powershell
npx supabase functions deploy pos-login --remote=ozkdunuakisdyefecozk --no-verify-jwt
npx supabase functions deploy pos-upload --remote=ozkdunuakisdyefecozk --no-verify-jwt
npx supabase functions deploy barra --remote=ozkdunuakisdyefecozk --no-verify-jwt
npx supabase functions deploy qr-keys --remote=ozkdunuakisdyefecozk --no-verify-jwt
npx supabase functions deploy admin-create-user --remote=ozkdunuakisdyefecozk --no-verify-jwt
npx supabase functions deploy admin-update-user --remote=ozkdunuakisdyefecozk --no-verify-jwt
npx supabase functions deploy admin-reset-pin --remote=ozkdunuakisdyefecozk --no-verify-jwt
npx supabase functions deploy admin-reset-password --remote=ozkdunuakisdyefecozk --no-verify-jwt
npx supabase functions deploy caja-online --remote=ozkdunuakisdyefecozk --no-verify-jwt
npx supabase functions deploy mp-webhook --remote=ozkdunuakisdyefecozk --no-verify-jwt
npx supabase functions deploy mp-cuenta --remote=ozkdunuakisdyefecozk --no-verify-jwt
npx supabase functions deploy pedidos --remote=ozkdunuakisdyefecozk --no-verify-jwt
```

También se pueden publicar todas de una vez; el bucle se corta si alguna falla:

```powershell
$funciones = "pos-login","pos-upload","barra","qr-keys","admin-create-user","admin-update-user","admin-reset-pin","admin-reset-password","caja-online","mp-webhook","mp-cuenta","pedidos"
foreach ($f in $funciones) {
  npx supabase functions deploy $f --remote=ozkdunuakisdyefecozk --no-verify-jwt
  if ($LASTEXITCODE -ne 0) { Write-Host "FALLO: $f" -ForegroundColor Red; break }
}
```

### Comprobar

```powershell
# Las 12 tienen que figurar como ACTIVE
npx supabase functions list --remote=ozkdunuakisdyefecozk

# Los secretos: tienen que estar POS_JWT_PRIVATE_JWK y PANEL_ORIGIN
npx supabase secrets list --remote=ozkdunuakisdyefecozk

# El JWKS de pos-login: solo la llave pública ("kty":"RSA" y sin "d")
curl.exe -s "https://ozkdunuakisdyefecozk.supabase.co/functions/v1/pos-login"
```

Los secretos no se borran con el `99`: quedan cargados. Solo si falta alguno, se carga con el paso 6 de `NUEVO_PROYECTO.md`.

---

## 4. Publicar el panel en Vercel

El panel cambió: Pedidos con combos y promociones, vuelto en Ventas, Cambiar contraseña, el consumo de mesa fuera del total y la sesión que se renueva sola.

- Si Vercel publica solo desde git, hacé commit y push de la rama que publica.
- Si no, publicalo desde Vercel (Deployments → Redeploy) o con `npx vercel --prod` dentro de `admin/`.

Las variables de Vercel no cambian. Tienen que estar estas tres:

| Variable | Valor |
|---|---|
| `VITE_SUPABASE_URL` | `https://ozkdunuakisdyefecozk.supabase.co` |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | la clave publicable (`sb_publishable_...`) |
| `VITE_SUPABASE_FUNCTIONS_REGION` | `us-west-2` |

---

## 5. Volver a cargar lo que el `99` borró

El `99` borra todos los datos, así que hay que volver a armarlos desde el panel:

1. **Clubs**: crear el club o los clubs.
2. **Cajas/Barras**: crear cajas y barras.
3. **Mercado Pago** (Configuración, solo el administrador): pegar otra vez el **Access Token** y la **clave del webhook**. El `99` borra esos secretos de Vault.
4. **Local en Mercado Pago** (Configuración): elegir el local que ya existe o crearlo.
5. **Cajas/Barras → Activar cobro con QR** en cada caja que cobra con QR. Si la caja ya existía en Mercado Pago con el mismo nombre, se reutiliza.
6. **Productos, combos, promociones, impuestos y Mesas** (el plano, con precio e inicio de cada mesa).
7. **Personal**: crear los usuarios y asignarlos a su caja o barra.

Las llaves del QR del ticket se crean solas la primera vez que entra un cajero o un bartender (`pos-login`).

---

## 6. Seguridad de Auth (una sola vez, en el tablero de Supabase)

En **Authentication → Sign In / Providers**:

- Apagar **Allow new users to sign up**. El personal lo crea el panel.
- Prender la protección de **contraseñas filtradas**, si el plan la tiene.

---

## 7. Salir de la CLI

El token de la CLI administra toda la cuenta de Supabase, así que al terminar conviene cerrarlo:

```powershell
npx supabase logout
```

---

## 8. Probar

- **Panel:** entrar, ir a Personal y crear un usuario de **Pedidos**. Si dice "Tu sesión se cerró", cerrá sesión y volvé a entrar.
- **Caja online:** cobrar en efectivo con "Paga con" mayor al total y mirar en Ventas el vuelto y la hora.
- **Cajero Móvil:** reservar una mesa, iniciar la noche, cobrar un pedido con el inicio y entregarlo desde **Pedidos** (ahí se ve si cada línea es Normal, Combo o Promo).
- **Ventas:** el Total de la caja y el de la lista no suman el "Consumo de mesa".
