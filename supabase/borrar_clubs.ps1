# Borra TODOS los datos de los clubs de un administrador de plataforma (o de
# uno solo, por su slug) para volver a crearlos. El administrador se
# conserva. *** DESTRUCTIVO ***  Detalle en sql/92_borrar_clubs_de_administrador.sql.
#
# Lo mas simple es el SQL Editor de Supabase: pegar el 92, cambiar el email
# arriba y Run (ver el archivo). Este script hace lo mismo desde la terminal,
# sin editar el archivo.
#
# Uso, desde la carpeta raiz del repo, en PowerShell:
#   $env:DBURL = "postgresql://postgres.<ref>:<contrasena>@<host>:5432/postgres"   # Session pooler (NUEVO_PROYECTO.md, paso 3)
#   .\supabase\borrar_clubs.ps1 -Email admin@gmail.com                  # ENSAYO: muestra que borraria, no borra
#   .\supabase\borrar_clubs.ps1 -Email admin@gmail.com -Confirmar       # borra (pide escribir BORRAR)
#   .\supabase\borrar_clubs.ps1 -Email admin@gmail.com -Club mi-club -Confirmar   # solo ese club
#
# Necesita Docker (corre psql en un contenedor, como cargar_base.sh).
# Las fotos de productos quedan en Storage: el resultado dice cuantas.
param(
    [Parameter(Mandatory = $true)] [string] $Email,
    [string] $Club = "",
    [switch] $Confirmar,
    # Solo para automatizar: no pide escribir BORRAR.
    [switch] $SinPreguntar
)
$ErrorActionPreference = "Stop"

if (-not $env:DBURL) {
    Write-Error 'Falta $env:DBURL: la cadena de conexion del Session pooler, con la contrasena (supabase/NUEVO_PROYECTO.md, paso 3).'
}
# Solo caracteres de un email y de un slug: van dentro de comillas de SQL.
if ($Email -notmatch '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+$') { Write-Error "El email no es valido: $Email" }
if ($Club -and $Club -notmatch '^[a-z0-9-]+$') { Write-Error "El slug del club no es valido: $Club" }

# Los datos viajan como variables de entorno del contenedor (no como
# argumentos: PowerShell 5.1 parte los argumentos que llevan comillas).
# Adentro se arman los set_config, como en el SQL Editor se escriben arriba
# del archivo. Email y slug ya estan validados: no traen comillas ni espacios.
$env:OT_EMAIL = $Email
$env:OT_CLUB = $Club
$env:OT_CONFIRMAR = ""
if ($Confirmar) {
    $que = if ($Club) { "el club '$Club'" } else { "TODOS los clubs" }
    Write-Host "Se van a BORRAR $que del administrador $Email, con ventas, stock, personal y todo. No tiene vuelta atras." -ForegroundColor Red
    if (-not $SinPreguntar) {
        $r = Read-Host "Escribi BORRAR para seguir"
        if ($r -cne "BORRAR") { Write-Host "Cancelado: no se borro nada."; exit 1 }
    }
    $env:OT_CONFIRMAR = "BORRAR"
} else {
    Write-Host "ENSAYO: se muestra lo que se borraria y no se borra nada. Para borrar, agrega -Confirmar." -ForegroundColor Yellow
}

# psql corre en Docker. Sin comillas dobles en el comando (PowerShell 5.1);
# set -f para que la contrasena de DBURL llegue tal cual. tr saca los
# retornos de carro (Windows). Los set_config van con $q$ (sin comillas).
$comando = 'set -f; tr -d ''\r'' < /supabase/sql/92_borrar_clubs_de_administrador.sql > /tmp/92.sql && { printf ''%s\n'' ''\o /dev/null''; for v in admin_email:$OT_EMAIL club_slug:$OT_CLUB confirmar:$OT_CONFIRMAR; do printf ''select set_config($q$onticket.%s$q$, $q$%s$q$, false);\n'' ${v%%:*} ${v#*:}; done; printf ''%s\n'' ''\o''; } > /tmp/pre.sql && exec psql $DBURL -X -q -v ON_ERROR_STOP=1 -f /tmp/pre.sql -f /tmp/92.sql'
# Lo que psql escribe en stderr no corta el script: decide su codigo de salida.
$ErrorActionPreference = "Continue"
docker run --rm -e DBURL -e OT_EMAIL -e OT_CLUB -e OT_CONFIRMAR -v "${PSScriptRoot}:/supabase:ro" postgres:17-alpine sh -c $comando
$salida = $LASTEXITCODE
Remove-Item Env:OT_EMAIL, Env:OT_CLUB, Env:OT_CONFIRMAR -ErrorAction SilentlyContinue
if ($salida -ne 0) { Write-Host "Fallo: no se borro nada (todo o nada)." -ForegroundColor Red; exit $salida }
