# PowerSync: cómo conectarlo

PowerSync es el servicio que copia los datos del club a cada **posnet** y los mantiene al día. Gracias a eso, la caja vende sin internet. Se configura **una sola vez por proyecto**.

**La PWA de barra ya no usa PowerSync** (decidido por el dueño del proyecto el 2026-11-17): está siempre online y habla con la Edge Function `barra`. Si la caja vendió sin internet, la barra registra el retiro como "Sin conexión" con los datos del QR y la base lo pasa a Retirado cuando la caja sincroniza (regla 42). Los streams `barra_*` se quitaron de `sync-config.yaml` (quedan en el historial de git).

| Archivo | Qué es |
|---|---|
| `sync-config.yaml` | Los Sync Streams: qué datos baja cada aparato. Vacío hasta que se construya el posnet |

## Pasos

### 1. Preparar la base de Supabase (SQL Editor)

Ejecutá `27_controles_posnet.sql` y `28_recargas_barra.sql` (si faltan) y `09_powersync.sql`. El `09` crea la publicación `powersync`, la lista de las 28 tablas que se replican.

### 2. Crear la instancia en PowerSync Cloud

Paso a paso, con el SQL y las comprobaciones, en **`supabase/NUEVO_PROYECTO.md`, paso 10.4**. En resumen:

1. En <https://dashboard.powersync.com>, creá un proyecto y una instancia y conectala a Supabase con la **configuración guiada**: crea sola un usuario de solo lectura con replicación (no hace falta el `powersync_role` de la plantilla del `09`).
2. **La configuración guiada publica todas las tablas.** Al terminar, ejecutá el SQL de limpieza de `supabase/powersync_publicacion.sql` (`NUEVO_PROYECTO.md`, paso 10.4) para dejar exactamente las 28.
3. **Client Auth:**
   - No marques "Use Supabase Auth": el posnet no entra con Supabase Auth.
   - En **JWKS URI** poné `https://<ref>.supabase.co/functions/v1/pos-login`. Ese `GET` devuelve solo la llave pública.
   - En **JWT Audience** poné `onticket-powersync`. Es el valor por defecto de `POS_JWT_AUDIENCE`.
   - Tocá **Save and Deploy**. Si solo guardás, PowerSync no busca la llave y el posnet recibe `PSYNC_S2101` ("no key matched the token KID").
4. **Sync Streams:** pegá el contenido de `sync-config.yaml` y desplegalo. El panel valida la sintaxis y avisa si algo no le gusta.
5. Copiá la **URL de la instancia** (algo como `https://xxxx.powersync.journeyapps.com`).

### 3. Decirle al posnet dónde está PowerSync

- **En `pos-login`:** `npx supabase secrets set --remote=<ref> POWERSYNC_URL=https://xxxx.powersync.journeyapps.com`. `pos-login` se la pasa a cada aparato al entrar.

### 4. Probar

Con la app Kotlin del posnet (por construir). La barra se prueba sin PowerSync: ver `supabase/NUEVO_PROYECTO.md`, 8.5.
