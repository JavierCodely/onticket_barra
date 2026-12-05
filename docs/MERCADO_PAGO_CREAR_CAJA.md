# Crear la sucursal y la caja de Mercado Pago (asistente)

> **Ya no hace falta la terminal:** el panel crea el local y las cajas (**Configuración → Mercado Pago → Local en Mercado Pago** y **Cajas/Barras → Activar cobro con QR**; ver [MERCADO_PAGO.md](MERCADO_PAGO.md), paso 3). Este asistente queda como alternativa.

Para cobrar con QR, cada **caja de Onticket** necesita su **caja (POS) de Mercado Pago**, dentro de una **sucursal**. El asistente [`mp-crear-caja.ps1`](mp-crear-caja.ps1) las crea preguntando los datos. Se hace **una sola vez por caja**.

Guía completa: [MERCADO_PAGO.md](MERCADO_PAGO.md). Comandos a mano (también Mac y Linux): [MERCADO_PAGO_CAJAS.md](MERCADO_PAGO_CAJAS.md).

## 1. Qué tener a mano

- El **Access Token** de la cuenta del club: Mercado Pago → **Tus integraciones** → la aplicación → **Credenciales de producción** (tiene que ser el mismo que se conectó en Onticket). No es la *Public Key*, que también empieza con `APP_USR-` pero es más corta (44 caracteres; el Access Token tiene unos 75).
- La dirección del local y sus coordenadas: en Google Maps, clic derecho sobre el local. El primer número es la latitud y el segundo, la longitud.
- Un **código de sucursal** y un **código por caja**, inventados: solo letras y números, sin espacios ni tildes, de 1 a 40. No se pueden repetir en la misma cuenta de Mercado Pago.

> **Nunca** pegues el Access Token ni la clave del webhook en un chat, un mail, un archivo o el código.

## 2. Correr el asistente

En **PowerShell**, desde la carpeta raíz del repo:

```powershell
powershell -ExecutionPolicy Bypass -File docs\mp-crear-caja.ps1
```

| Pregunta | Ejemplo | Atención |
|---|---|---|
| Access Token | | No se ve al pegarlo (clic derecho pega) |
| ¿Es la cuenta del club? | `s` | Mirá el nombre de la cuenta: ahí entra la plata. Otra respuesta cancela sin crear nada |
| Código de la sucursal | `MICLUB` | Si ya existe, la usa y no pide la dirección |
| Nombre del club | `Mi Club` | |
| Calle / Número | `Av. Siempre Viva` / `742` | La dirección real |
| Ciudad | `Iguazú` | **Con tilde** y de la lista de Mercado Pago (ver abajo) |
| Provincia | `Misiones` | Con tilde si lleva (`Córdoba`) |
| Latitud / Longitud | `-26.021917` / `-54.606702` | Con **punto**, no coma |
| Código de la caja | `MICLUBCAJA1` | Es el que se carga en Onticket |

Termina con **LISTO** y el código de la caja. Se puede repetir sin riesgo: lo que ya existe no se vuelve a crear. Para **otra caja**, corrélo de nuevo con el **mismo** código de sucursal y otro de caja. Respetá mayúsculas y minúsculas: `miclub` y `MICLUB` no son lo mismo para el asistente.

### La ciudad

Mercado Pago tiene su propia lista por provincia y no figuran todas las localidades. Si la tuya no está, el error muestra los valores válidos: usá el **departamento** o la localidad que corresponda, escrita **igual** (con tildes). Por ejemplo, Puerto Esperanza (Misiones) no figura: va `Iguazú`. Las coordenadas siguen siendo las del local.

## 3. Cargarla en Onticket

1. Panel → el club → **Cajas/Barras** → la caja → **Caja de Mercado Pago**: escribí el código, igual.
2. **Guardar** y **Verificar**: tiene que decir que existe.
3. **Personal:** asigná esa caja a la persona de **Caja online**.

## 4. Si sale un error

| Error | Qué hacer |
|---|---|
| `location.city_name was invalid` | Copiá una ciudad de la lista del mensaje, con su tilde (`Iguazu` sin tilde falla) |
| `location.state_name was invalid` | Escribí la provincia como en Mercado Pago, con tilde |
| `401` / `unauthorized` | Token equivocado, incompleto o renovado |
| Avisa que es una cuenta de **PRUEBA** | Para cobrar de verdad, usá el token de la cuenta real |
| `La cuenta no es de Argentina` | Onticket solo acepta cuentas argentinas |
| `pos_already_exists` | Ese código ya existe: usá otro |
| `store_not_found` al buscar la sucursal | Versión vieja del asistente: actualizá el repo |
| **Verificar** dice que no existe | El código no es idéntico, o el club tiene conectada otra cuenta |

Al pasar de **prueba a producción** hay que repetir todo con el token real: las sucursales y cajas de prueba no sirven.

El asistente no guarda el token ni lo muestra.
