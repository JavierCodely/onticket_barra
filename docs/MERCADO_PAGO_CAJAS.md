# Mercado Pago: crear sucursales y cajas (comandos)

Comandos para crear en Mercado Pago la **sucursal** (store) de cada club y una **caja** (POS) por cada caja de Onticket que cobra con QR. Se hace **una sola vez** por caja, desde una terminal. La guía general (cuenta, webhook, pruebas) está en [MERCADO_PAGO.md](MERCADO_PAGO.md).

> **Lo más fácil (Windows):** un asistente que pregunta todo: **[MERCADO_PAGO_CREAR_CAJA.md](MERCADO_PAGO_CREAR_CAJA.md)**.

```
Cuenta de Mercado Pago
├── Sucursal "Club A"   (external_id CLUBA)
│   ├── Caja CLUBACAJA1  ← Onticket: Club A, Caja 1
│   └── Caja CLUBACAJA2  ← Onticket: Club A, Caja 2
└── Sucursal "Club B"   (external_id CLUBB)
    ├── Caja CLUBBCAJA1  ← Onticket: Club B, Caja 1
    └── Caja CLUBBCAJA2  ← Onticket: Club B, Caja 2
```

**Reglas de los códigos (`external_id`):**
- Solo letras y números, sin espacios, guiones ni tildes (Onticket acepta de 1 a 40).
- **Únicos en toda la cuenta de Mercado Pago**, aunque sean de clubs distintos: dos clubs con la misma cuenta no pueden tener los dos `CAJA1`. Usá el club en el código (`CLUBACAJA1`).
- El de la caja es el que después se escribe en Onticket (Cajas/Barras → Caja de Mercado Pago).

**Prueba y producción:** con credenciales de prueba se crea todo en la cuenta de prueba; al pasar a producción hay que repetir estos pasos con el token de producción (son otras sucursales y cajas).

Si usás la misma cuenta de Mercado Pago para varios clubs con **una aplicación por club**, cualquiera de sus Access Token sirve para crear todo: las sucursales y cajas son de la cuenta, no de la aplicación.

---

## Windows (PowerShell)

### 1. Cargar el Access Token sin que quede en pantalla ni en el historial

```powershell
$seguro = Read-Host "Access Token de Mercado Pago" -AsSecureString
$MP_TOKEN = [System.Net.NetworkCredential]::new("", $seguro).Password
$MP = @{ Authorization = "Bearer $MP_TOKEN" }

# Para mandar JSON con tildes sin problemas
function Enviar($metodo, $url, $cuerpo) {
  $json = $cuerpo | ConvertTo-Json -Depth 5
  Invoke-RestMethod -Method $metodo -Uri $url -Headers ($MP + @{ "X-Idempotency-Key" = [guid]::NewGuid().ToString() }) `
    -ContentType "application/json; charset=utf-8" -Body ([System.Text.Encoding]::UTF8.GetBytes($json))
}
```

No pegues el token en un comando ni en un archivo, y no se lo pases a nadie.

### 2. Ver el id de tu usuario

```powershell
$yo = Invoke-RestMethod -Uri "https://api.mercadopago.com/users/me" -Headers $MP
$yo | Select-Object id, nickname, site_id
```

Tiene que decir `site_id` = `MLA` (Argentina). Guardá el `id`:

```powershell
$USER_ID = $yo.id
```

### 3. Crear la sucursal de cada club

Cambiá nombre, código y dirección. La ciudad y la provincia tienen que existir en Mercado Pago (escribilas como en el mapa: `Córdoba`, `Capital Federal`, `Buenos Aires`…).

```powershell
$sucursalA = Enviar POST "https://api.mercadopago.com/users/$USER_ID/stores" @{
  name        = "Club A"
  external_id = "CLUBA"
  location    = @{
    street_name   = "Av. Siempre Viva"
    street_number = "742"
    city_name     = "Córdoba"
    state_name    = "Córdoba"
    latitude      = -31.4167
    longitude     = -64.1833
    reference     = "Entrada por la calle lateral"
  }
}
$sucursalA | Select-Object id, name, external_id
```

Repetí con el otro club (`$sucursalB`, `name = "Club B"`, `external_id = "CLUBB"` y su dirección).

### 4. Crear las cajas

Una por cada caja de Onticket que cobra con QR. `pdv` = caja atendida por una persona (el QR dinámico lo genera Onticket en cada cobro).

```powershell
$cajas = @(
  @{ name = "Club A Caja 1"; external_id = "CLUBACAJA1"; tienda = "CLUBA" },
  @{ name = "Club A Caja 2"; external_id = "CLUBACAJA2"; tienda = "CLUBA" },
  @{ name = "Club B Caja 1"; external_id = "CLUBBCAJA1"; tienda = "CLUBB" },
  @{ name = "Club B Caja 2"; external_id = "CLUBBCAJA2"; tienda = "CLUBB" }
)
foreach ($c in $cajas) {
  $r = Enviar POST "https://api.mercadopago.com/v2/pos" @{
    name              = $c.name
    external_store_id = $c.tienda
    external_id       = $c.external_id
    config            = @{ qr = @{ operating_mode = "pdv" } }
  }
  "{0}  ->  id {1}" -f $r.external_id, $r.id
}
```

### 5. Comprobar

```powershell
# Sucursales de la cuenta
(Invoke-RestMethod -Uri "https://api.mercadopago.com/users/$USER_ID/stores/search" -Headers $MP).results |
  Select-Object id, name, external_id

# Una caja por su código (lo mismo que hace el botón Verificar de Onticket)
(Invoke-RestMethod -Uri "https://api.mercadopago.com/pos?external_id=CLUBACAJA1" -Headers $MP).results |
  Select-Object id, name, external_id, store_id
```

### 6. Borrar el token de la terminal

```powershell
Remove-Variable MP_TOKEN, MP, seguro
```

---

## Mac o Linux (bash), o Git Bash en Windows

```bash
# 1. Token sin que quede en pantalla ni en el historial
read -s -p "Access Token: " MP_TOKEN; echo

# 2. Tu usuario
curl -s https://api.mercadopago.com/users/me -H "Authorization: Bearer $MP_TOKEN"
USER_ID=123456789   # el "id" de la respuesta

# 3. Sucursal (una por club)
curl -s -X POST "https://api.mercadopago.com/users/$USER_ID/stores" \
  -H "Authorization: Bearer $MP_TOKEN" -H "Content-Type: application/json" \
  -d '{
    "name": "Club A",
    "external_id": "CLUBA",
    "location": {
      "street_name": "Av. Siempre Viva", "street_number": "742",
      "city_name": "Córdoba", "state_name": "Córdoba",
      "latitude": -31.4167, "longitude": -64.1833,
      "reference": "Entrada por la calle lateral"
    }
  }'

# 4. Cajas (una por cada caja de Onticket)
for caja in "CLUBA CLUBACAJA1 Club A Caja 1" "CLUBA CLUBACAJA2 Club A Caja 2" \
            "CLUBB CLUBBCAJA1 Club B Caja 1" "CLUBB CLUBBCAJA2 Club B Caja 2"; do
  set -- $caja; tienda=$1; codigo=$2; shift 2; nombre="$*"
  curl -s -X POST https://api.mercadopago.com/v2/pos \
    -H "Authorization: Bearer $MP_TOKEN" -H "Content-Type: application/json" \
    -H "X-Idempotency-Key: $(uuidgen 2>/dev/null || cat /proc/sys/kernel/random/uuid)" \
    -d "{\"name\":\"$nombre\",\"external_store_id\":\"$tienda\",\"external_id\":\"$codigo\",\"config\":{\"qr\":{\"operating_mode\":\"pdv\"}}}"
  echo
done

# 5. Comprobar
curl -s "https://api.mercadopago.com/users/$USER_ID/stores/search" -H "Authorization: Bearer $MP_TOKEN"
curl -s "https://api.mercadopago.com/pos?external_id=CLUBACAJA1" -H "Authorization: Bearer $MP_TOKEN"

# 6. Borrar el token
unset MP_TOKEN
```

---

## 7. Cargarlo en Onticket

Para cada club, en el panel → **Cajas/Barras**:

1. En cada caja, en **Caja de Mercado Pago**, escribí su código (`CLUBACAJA1`…).
2. **Guardar** y después **Verificar**: tiene que decir que la caja existe en la cuenta conectada del club.
3. Asigná la Caja online a esa caja en **Personal → Asignar**.

## Errores comunes

| Respuesta de Mercado Pago | Qué pasa | Qué hacer |
|---|---|---|
| `401` / `unauthorized` | Token equivocado, vencido o de otra cuenta; o la sucursal no es de esa cuenta | Volvé al paso 1 con el token correcto |
| `409` / `pos_already_exists` | Ya hay una caja con ese `external_id` en la cuenta | No hace falta crearla otra vez (mirala con el paso 5) o usá otro código |
| `invalid_external_store_id` | La sucursal no existe o no coincide | Revisá el `external_id` de la sucursal (paso 5) |
| Error de `location`, `city_name` o `state_name` | La ciudad o provincia no está en el catálogo de Mercado Pago | Escribila como figura en Mercado Pago (con tildes) y revisá latitud y longitud |
| `site_id` distinto de `MLA` | La cuenta no es de Argentina | Onticket solo acepta cuentas de Argentina |
| En Onticket, **Verificar** dice que no existe | El código en Onticket no es igual al de Mercado Pago, o el club tiene conectada otra cuenta | Copiá el código exacto (mayúsculas incluidas) |

Referencia oficial: [crear sucursal y caja](https://www.mercadopago.com.ar/developers/es/docs/qr-code/create-store-and-pos) y [API de cajas (POS)](https://www.mercadopago.com.ar/developers/es/reference/in-person-payments/qr-code/pos/create-pos/post).
