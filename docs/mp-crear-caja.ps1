# Crea en Mercado Pago la sucursal y una caja (POS) para la Caja online.
# Uso, desde la raiz del repo:
#   powershell -ExecutionPolicy Bypass -File docs\mp-crear-caja.ps1
# Pregunta todo. El Access Token no se muestra ni se guarda. Si la sucursal
# o la caja ya existen, no las vuelve a crear. Sin tildes a proposito: PowerShell 5.1.
$ErrorActionPreference = 'Stop'
$API = 'https://api.mercadopago.com'

function Pedir($texto, $regex, $ayuda) {
  while ($true) {
    $v = (Read-Host $texto).Trim()
    if ($v -match $regex) { return $v }
    Write-Host "  $ayuda" -ForegroundColor Yellow
  }
}
function Numero($v) { [double]::Parse($v, [Globalization.CultureInfo]::InvariantCulture) }
# Busca por external_id. Mercado Pago responde 404 si todavia no existe.
function Buscar($url, $codigo) {
  try { $r = Invoke-RestMethod -Uri $url -Headers $MP }
  catch {
    $estado = 0
    if ($_.Exception.Response) { $estado = [int]$_.Exception.Response.StatusCode }
    if ($estado -eq 404 -or ($_.ErrorDetails -and $_.ErrorDetails.Message -match '"status"\s*:\s*404')) { return }
    throw
  }
  $r.results | Where-Object { $_.external_id -ceq $codigo }
}
function Enviar($url, $cuerpo) {
  $bytes = [Text.Encoding]::UTF8.GetBytes(($cuerpo | ConvertTo-Json -Depth 5))
  $h = $MP + @{ 'X-Idempotency-Key' = [guid]::NewGuid().ToString() }
  Invoke-RestMethod -Method POST -Uri $url -Headers $h -ContentType 'application/json; charset=utf-8' -Body $bytes
}

try {
  $seguro = Read-Host 'Access Token de PRODUCCION (no se ve al pegarlo)' -AsSecureString
  $MP = @{ Authorization = 'Bearer ' + [Net.NetworkCredential]::new('', $seguro).Password.Trim() }
  $yo = Invoke-RestMethod -Uri "$API/users/me" -Headers $MP
  Write-Host "Cuenta: $($yo.nickname) (id $($yo.id), pais $($yo.site_id))" -ForegroundColor Cyan
  if ($yo.site_id -ne 'MLA') { throw 'La cuenta no es de Argentina.' }
  if (@($yo.tags) -contains 'test_user') { Write-Host 'OJO: es una cuenta de PRUEBA.' -ForegroundColor Yellow }
  if ((Read-Host 'Es la cuenta del club? (s/n)') -ne 's') { throw 'Cancelado: no se creo nada.' }

  $codigo = '^[A-Za-z0-9]{1,40}$'
  $sucursal = Pedir 'Codigo de la sucursal (ej: MICLUB)' $codigo 'Solo letras y numeros, sin espacios.'
  $hay = @(Buscar "$API/users/$($yo.id)/stores/search?external_id=$sucursal" $sucursal)
  if ($hay.Count -gt 0) {
    Write-Host 'La sucursal ya existe: se usa esa.' -ForegroundColor Green
  } else {
    $num = '^-?\d{1,3}\.\d+$'
    $cuerpo = @{
      name = Pedir 'Nombre del club' '.+' 'Escribi un nombre.'
      external_id = $sucursal
      location = @{
        street_name   = Pedir 'Calle' '.+' 'Escribi la calle.'
        street_number = Pedir 'Numero' '.+' 'Escribi el numero.'
        city_name     = Pedir 'Ciudad (con tildes)' '.+' 'Escribi la ciudad.'
        state_name    = Pedir 'Provincia (con tildes)' '.+' 'Escribi la provincia.'
        latitude      = Numero (Pedir 'Latitud (Google Maps, ej: -31.4167)' $num 'Con punto, ej: -31.4167')
        longitude     = Numero (Pedir 'Longitud (Google Maps, ej: -64.1833)' $num 'Con punto, ej: -64.1833')
        reference     = 'Entrada'
      }
    }
    [void](Enviar "$API/users/$($yo.id)/stores" $cuerpo)
    Write-Host 'Sucursal creada.' -ForegroundColor Green
  }

  $caja = Pedir 'Codigo de la caja (ej: MICLUBCAJA1)' $codigo 'Solo letras y numeros, sin espacios.'
  $hay = @(Buscar "$API/pos?external_id=$caja" $caja)
  if ($hay.Count -gt 0) {
    Write-Host 'La caja ya existe.' -ForegroundColor Green
  } else {
    [void](Enviar "$API/v2/pos" @{ name = $caja; external_store_id = $sucursal; external_id = $caja; config = @{ qr = @{ operating_mode = 'pdv' } } })
    Write-Host 'Caja creada.' -ForegroundColor Green
  }
  Write-Host "LISTO. En Onticket, Cajas/Barras, Caja de Mercado Pago: $caja" -ForegroundColor Green
} catch {
  $detalle = if ($_.ErrorDetails) { $_.ErrorDetails.Message } else { $_.Exception.Message }
  Write-Host "ERROR: $detalle" -ForegroundColor Red
  exit 1
} finally {
  Remove-Variable MP, seguro -ErrorAction SilentlyContinue
}
