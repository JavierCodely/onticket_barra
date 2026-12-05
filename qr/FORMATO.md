# QR del ticket: formato OT1

Especificacion del QR que imprime la caja (posnet Kotlin) y lee la barra (PWA). Reglas 17 y 42 a 47 de `CLAUDE.md`. Dueno: agente `qr-crypto-engineer`.

- **Vectores de prueba:** `qr/vectores.json`. La misma tabla la usan las pruebas de TypeScript (`admin/src/lib/qr/qr.test.ts`) y de Kotlin. **Si una implementacion no reproduce un vector, esta mal.**
- **Generador:** `node qr/generar-vectores.mjs` (Node 20+, sin dependencias). `node qr/generar-vectores.mjs --check` falla si el archivo no esta al dia.
- **Modulo de la barra:** `admin/src/lib/qr/` (`verificarYDescifrar`).

Cualquier cambio de bytes, etiquetas, limites o reglas de este documento es un **formato nuevo** (`OT2`), con vectores nuevos. La barra sigue leyendo `OT1` mientras haya tickets impresos con ese formato.

## 1. Resumen

```
caja:   cuerpo --Ed25519 (llave de la caja)--> cuerpo || firma
        cuerpo || firma --X25519 efimera + HKDF-SHA256 + AES-256-GCM (llave de barra del club)--> sobre
        QR = "OT1." + Base45(sobre)

barra:  QR --Base45--> sobre --AES-GCM con la privada de barra--> cuerpo || firma
        --Ed25519 con la publica de la caja--> ticket verificado
```

| Que | Primitiva | Llave (`qr_keys`) |
|---|---|---|
| Firma | Ed25519 puro (RFC 8032, sin prehash ni contexto) | `register_signing`, una por caja |
| Acuerdo | X25519 (RFC 7748) con llave efimera nueva en cada ticket | `bar_encryption`, una por club |
| Derivacion | HKDF-SHA256 (RFC 5869) | |
| Cifrado | AES-256-GCM, nonce de 12 bytes, etiqueta de 16 bytes | |
| Texto | Base45 (RFC 9285) | |

**En claro** solo van: la version (prefijo `OT1.`), el id de la llave de barra (para elegir la privada), la publica efimera y el nonce (lo necesario para descifrar). El id de la llave de firma, el club, la venta, la caja, el numero, el total, la hora y los productos van **adentro** del cifrado. Quien tenga el ticket en la mano no ve nada mas que eso.

### Limites (se dicen siempre)

- Una llave que esta en un aparato la puede extraer quien controle ese aparato. Una caja puede fabricar tickets **de su propia caja** sin venderlos: el servidor marca todo retiro cuya venta no llega (`v_bar_redemption_issues`, `sale_missing`). La barra solo garantiza que el ticket lo firmo una caja del club y que esa caja es la que dice el ticket (`caja_distinta`).
- Firmar no impide mostrar dos veces el mismo QR (foto, captura). Lo frena "Ya retirado" en la barra y `duplicate_scan` en el servidor.
- La privada de barra es una por club y la tienen todos los aparatos de barra del club: si se filtra, se puede **leer** el contenido de los tickets (no fabricarlos). Se rota con `qr-keys`.
- Nada de criptografia propia: solo primitivas estandar.

## 2. Texto del QR

```
QR = "OT1." || Base45(sobre)
```

- Prefijo `OT1.` en mayusculas. La barra lee `^OT(\d{1,3})\.`: si coincide y no es `OT1.`, rechaza con `version`; si no coincide, con `formato`.
- **Base45** (RFC 9285, alfabeto `0-9 A-Z espacio $ % * + - . / :`): cada 2 bytes son 3 caracteres; un byte suelto al final son 2. Un texto con largo % 3 == 1, un caracter fuera del alfabeto o un grupo que se pasa de 65535 (o de 255 en el par final) es `formato`.

**Por que Base45 y no base64url.** Todos los caracteres de `OT1.` + Base45 estan en el **modo alfanumerico** del QR (5,5 bits por caracter); base64url tiene minusculas y obliga al modo byte (8 bits por caracter). Base45 da mas caracteres (426 contra 379 para el ticket tipico de 3 productos) pero un **QR mas chico**: version 13 (69 modulos) contra version 15 (77 modulos) en nivel M. En un ticket de 58 mm eso son modulos mas grandes y un escaneo mas confiable. Es el mismo criterio del certificado COVID europeo (`HC1:` + Base45). Base45 no es criptografia: es una codificacion de texto con RFC y ejemplos.

**Por que binario y no JSON.** El contenido tiene 4 UUID y uno por producto: en texto son 36 caracteres cada uno, en binario 16 bytes. Un JSON del ticket tipico pasa los 450 bytes antes de firmar y cifrar; el cuerpo binario son 141 bytes. Ademas el binario de largo fijo no tiene ambiguedades de serializacion (espacios, orden de claves, numeros) entre TypeScript y Kotlin.

## 3. Bytes

Enteros sin signo en **big-endian**. UUID = 16 bytes en el orden del texto (`f1a10000-0000-4000-8000-000000000001` -> `f1 a1 00 00 00 00 40 00 80 00 00 00 00 00 00 01`; en Kotlin, `ByteBuffer.putLong(uuid.mostSignificantBits).putLong(uuid.leastSignificantBits)`). La barra devuelve los UUID en minusculas.

### 3.1 Sobre (lo que va en Base45)

| Offset | Largo | Campo |
|---|---|---|
| 0 | 16 | `bar_key_id`: `qr_keys.id` de la llave X25519 de barra con que se cifro |
| 16 | 32 | Publica X25519 efimera (RFC 7748, u-coordinate) |
| 48 | 12 | Nonce de AES-GCM (aleatorio) |
| 60 | n + 16 | `AES-256-GCM(texto plano)` seguido de la etiqueta de 16 bytes |

`cabecera` = bytes 0 a 59. Largo del sobre: 237 a 826 bytes.

### 3.2 Cifrado

```
secreto  = X25519(efimera_privada, barra_publica)                      32 bytes
           (la barra: X25519(barra_privada, efimera_publica); si da 32 ceros -> descifrado_fallido)
info     = ASCII("onticket-qr-v1/cifrado") || efimera_publica(32) || barra_publica(32)
clave    = HKDF-SHA256(IKM = secreto, salt = vacio, info, L = 32)       (salt vacio = 32 ceros, RFC 5869)
sobre    = cabecera || AES-256-GCM(clave, nonce, AAD = cabecera, texto_plano)  (etiqueta de 128 bits al final)
```

- La caja genera **una efimera nueva y un nonce aleatorio nuevo por ticket** (generador seguro del sistema). El nonce explicito cuesta 16 caracteres, pero si alguna vez el generador repitiera la efimera, el nonce distinto evita reusar (clave, nonce) en GCM.
- La cabecera entera es el AAD: cambiar el id de llave, la efimera o el nonce hace fallar el descifrado.
- `barra_publica` es `qr_keys.public_key` de `bar_key_id` decodificada (32 bytes).
- No se usa HPKE (RFC 9180) porque WebCrypto no lo trae y armarlo a mano (Extract y Expand separados) es mas codigo propio que esta composicion, que es la del contrato (ECDH + HKDF + AES-GCM).

### 3.3 Texto plano = cuerpo || firma

**Cuerpo** (97 a 686 bytes):

| Offset | Largo | Campo | Columna de `bar_redemptions` |
|---|---|---|---|
| 0 | 16 | `signing_key_id`: `qr_keys.id` de la llave Ed25519 de la caja | `qr_key_id` |
| 16 | 16 | `club_id` | `club_id` (debe ser el de la sesion) |
| 32 | 16 | `sale_id` | `sale_id` |
| 48 | 16 | `cash_register_id` | `qr_cash_register_id` |
| 64 | 6 | `created_at`: ms desde 1970-01-01 UTC (uint48) | `qr_created_at` |
| 70 | 6 | `total` en **centavos** enteros (uint48), 0 a 999.999.999.999 | `qr_total` (= centavos / 100, texto exacto) |
| 76 | 1 | `T` = largo del numero de ticket, 1 a 32 | |
| 77 | T | `ticket_number` en ASCII visible (0x21 a 0x7E, sin espacios) | `qr_ticket_number` |
| 77+T | 1 | `N` = cantidad de productos distintos, 1 a 32 | |
| 78+T | 18 x N | por producto: `product_id` (16) + `quantity` (uint16, 1 a 65535) | `qr_items` |

- El cuerpo se consume **exacto**: un byte de mas o de menos es `formato`.
- **Un producto por linea**: la caja agrupa las lineas de `sale_items` del mismo `product_id` (o combo) sumando cantidades. Un `product_id` repetido es `formato`. El orden es el que elija la caja (no se ordena).
- `total`: en Kotlin `sale.total.movePointRight(2).longValueExact()` (BigDecimal, regla 6). Nunca `Double`.
- `created_at`: el mismo instante que la caja sube como `sales.created_at`, truncado a milisegundos.
- **Sin `night_id`**: `bar_redemptions` no lo guarda, la venta lo trae al sincronizar, y para avisar "ticket viejo" alcanza `created_at`. Agregarlo costaria 16 bytes (unos 24 caracteres) en cada ticket.

**Firma** (64 bytes al final):

```
firma = Ed25519_sign(privada_caja, ASCII("onticket-qr-v1/firma") || cuerpo)
```

La etiqueta separa este uso de cualquier otro uso de la llave. Ed25519 es determinista: con la misma llave y el mismo cuerpo la firma es la misma (por eso los vectores son reproducibles).

## 4. Rotacion: regla exacta de la ventana

Una llave esta **retirada** si `active` es falso o tiene `retired_at` (`R`). Ventana `V` = 48 h (172.800.000 ms; configurable hacia arriba en la barra). Con `ahora` = reloj de la barra y `t` = `created_at` del ticket:

- **Llave de firma retirada:** se rechaza (`llave_retirada`) si `ahora > R + V` **o** `t > R + V`. En el limite exacto (`= R + V`) vale.
- **Llave de barra retirada:** igual. `ahora > R + V` se mira antes de descifrar; `t > R + V`, despues.
- Llave inactiva sin `retired_at` legible: se rechaza (falla cerrado).

Por que las dos horas: `t` la escribe la caja que firma; si la llave retirada se filtro, quien la tiene pone la hora que quiere, asi que un control solo con `t` no protege nada. El reloj de la barra si corta: 48 h despues del retiro, esa llave no vale mas en ninguna barra. El control con `t` agrega que una caja sin conexion que siguio firmando con la llave vieja no pueda emitir tickets de mas de 48 h despues del retiro. Una caja sin conexion que todavia no se entero del retiro **sigue vendiendo**: sus tickets valen mientras la barra los escanee dentro de la ventana.

La caja **nunca firma ni cifra con una llave retirada** cuando lo sabe (al reconectar o al volver a entrar baja las llaves vigentes).

## 5. Verificacion en la barra

`verificarYDescifrar(qr, llaves, { ahora })`, en este orden. Ningun dato del contenido se usa antes de verificar la firma, salvo para elegir la llave.

| Paso | Control | Motivo si falla |
|---|---|---|
| 1 | Prefijo `OT<n>.`; `n` = 1 | `formato` / `version` |
| 2 | Largo del texto <= 1243, Base45 valido, sobre de 237 a 826 bytes | `formato` |
| 3 | `bar_key_id` es una fila `bar_encryption`/`X25519` del club de la sesion y el aparato tiene su privada | `llave_desconocida` |
| 4 | Ventana de la llave de barra con `ahora` | `llave_retirada` |
| 5 | X25519 (no cero) + HKDF + AES-GCM | `descifrado_fallido` |
| 6 | Cuerpo exacto y dentro de los limites | `formato` |
| 7 | `signing_key_id` es una fila `register_signing`/`Ed25519` del club de la sesion | `llave_desconocida` |
| 8 | Firma Ed25519 | `firma_invalida` |
| 9 | `club_id` del contenido = club de la sesion | `otro_club` |
| 10 | `cash_register_id` del contenido = `cash_register_id` de la llave de firma | `caja_distinta` |
| 11 | Ventanas de las dos llaves con `ahora` y con `created_at` | `llave_retirada` |

- Un ticket de otro club casi siempre cae en el paso 3 (`llave_desconocida`): esta cifrado para la barra de otro club. `otro_club` aparece solo si una caja del club firma un contenido que dice otro club.
- Una llave de cifrado usada como firma (o al reves) es `llave_desconocida`: la busqueda exige `purpose` y `algorithm`.
- La PWA muestra **Ticket invalido** ante cualquier rechazo y no registra nada (CLAUDE.md, 3 bis). El motivo sirve para el registro tecnico.
- Si es valido, `camposRetiro(ticket)` devuelve las columnas `qr_*` de `bar_redemptions`.

## 6. Tamano y ticket termico

Nivel de correccion **M**. Ticket de 9 caracteres (`C2-000123`):

| Productos distintos | Sobre (bytes) | Caracteres | Version QR | Modulos |
|---|---|---|---|---|
| 1 | 245 | 372 | 12 | 65 |
| 2 | 263 | 399 | 12 | 65 |
| 3 | 281 | 426 | 13 | 69 |
| 4 | 299 | 453 | 13 | 69 |
| 6 | 335 | 507 | 14 | 73 |
| 8 | 371 | 561 | 15 | 77 |
| 12 | 443 | 669 | 17 | 85 |
| 16 | 515 | 777 | 18 | 89 |
| 24 | 659 | 993 | 21 | 101 |
| 32 (maximo) | 803 | 1209 | 23 | 109 |

Formula: `sobre = 218 + T + 18 x N` (`T` = largo del ticket, `N` = productos distintos) y `caracteres = 4 + 3 x floor(sobre / 2) + 2 x (sobre mod 2)`. La tabla la calcula el generador (`tamanos` en `vectores.json`).

- **Maximo absoluto del formato** (32 productos, ticket de 32 caracteres): 826 bytes, **1243 caracteres, version 23-M (109 modulos)**. Vector `valido_maximo`.
- **58 mm a 203 dpi** = 384 puntos de ancho util (unos 48 mm). Con zona de silencio de 4 modulos:
  - hasta la version 15 (77 + 8 = 85 modulos): **4 puntos por modulo** (0,5 mm), 340 puntos. Cubre hasta 8 productos distintos.
  - hasta la version 23 (109 + 8 = 117 modulos): 3 puntos por modulo (0,375 mm), 351 puntos. Se lee con la camara de un telefono de cerca.
- La caja arma el QR en **modo alfanumerico** (ZXing lo elige solo si todos los caracteres son alfanumericos; si se usa el comando QR de la impresora, verificar que no fuerce modo byte) y lo imprime como imagen con el tamano de modulo de arriba.
- Mas de 32 productos distintos no entran en un QR: la caja tiene que avisarlo **antes de cobrar** (partir la venta). Una venta ya cobrada no se rechaza (regla 15), por eso el control va antes.

## 7. Llaves

Todas son **32 bytes crudos en base64url sin relleno (43 caracteres)**:

| Llave | Contenido | Donde |
|---|---|---|
| Publica Ed25519 | Punto comprimido de RFC 8032 | `qr_keys.public_key` |
| Privada Ed25519 | **Semilla** de RFC 8032 (no la llave expandida de 64 bytes, no PKCS#8) | Vault; `pos-login` al cajero de esa caja |
| Publica X25519 | u-coordinate de RFC 7748 | `qr_keys.public_key` |
| Privada X25519 | **Escalar** de RFC 7748 tal cual (sin recortar: el recorte lo hace la funcion X25519) | Vault; `pos-login` al bartender |

- **Generar** (Edge Function `qr-keys`, Deno): `crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])` (o `"X25519"`, `["deriveBits"]`) y `exportKey("jwk", privateKey)`: `jwk.d` es exactamente la privada y `jwk.x` la publica en este formato. La privada va a Vault; la publica a `qr_keys`. Nunca se loguea ni se audita la privada.
- **pos-login, cajero / Caja RRPP:** la privada **vigente** de la caja asignada con su `qr_keys.id`. La caja tambien necesita el id y la publica de la llave de barra **vigente** del club (estan en `qr_keys`, publicas).
- **pos-login, bartender:** las privadas de **todas** las llaves `bar_encryption` del club que esten vigentes o retiradas hace menos de 48 h (mejor con margen, por ejemplo 72 h), cada una con su `qr_keys.id`. Sin la privada de una llave retirada, la barra no lee los tickets ya impresos con ella.
- **Importar en la PWA:** `importarPrivadaBarra(d)` arma el PKCS#8 de RFC 8410 (`302e020100300506032b656e04220420` + 32 bytes) y la importa **no extraible**; esa `CryptoKey` se guarda en IndexedDB (regla 45). Prefijo Ed25519: `302e020100300506032b657004220420`.
- **Compatibilidad:** WebCrypto con X25519 desde Chrome 133 y Ed25519 desde Chrome 137 (Node 20+ y Deno tambien). La PWA debe comprobar al iniciar que el navegador los tiene y, si no, pedir actualizar Chrome. Si hiciera falta un respaldo, la opcion es `@noble/curves` (auditada); hoy no se usa.

### Kotlin (posnet)

- Sugerido: **BouncyCastle** (`bcprov-jdk18on`), API liviana: `Ed25519PrivateKeyParameters(semilla)` + `Ed25519Signer`; `X25519PrivateKeyParameters` + `X25519Agreement`; `HKDFBytesGenerator(SHA256Digest())` con `HKDFParameters(ikm, salt vacio, info)`; AES-GCM con `GCMBlockCipher` (o JCA `AES/GCM/NoPadding`, que pone la etiqueta al final, igual que aca). Las clases `subtle.X25519` de Tink estan marcadas `@Alpha` en su documentacion.
- Para reproducir los vectores, la funcion de cifrado recibe la efimera y el nonce (en produccion: `SecureRandom`). La prueba usa `intermedios.efimera_privada_b64url` y `intermedios.nonce_hex` de cada vector con `reproducible: true` y compara `qr` exacto (y antes `cuerpo_hex`, `firma_hex`, `clave_aes_hex`, `sobre_hex` para encontrar el paso que falla).
- Base45 es una funcion corta (seccion 2); los ejemplos de RFC 9285 estan en `primitivas.base45_rfc9285`.
- Antes de usar las librerias, comprobar los vectores de `primitivas` (RFC 8032, 7748, 5869).
- Android Keystore no guarda directamente una semilla Ed25519 importada en todas las versiones: lo habitual es cifrar la semilla con una llave AES del Keystore y descifrarla en memoria al firmar. Lo decide `pos-android-dev`; nunca en texto plano en disco ni en logs.

## 8. Vectores (`qr/vectores.json`)

- `llaves`: filas como en `qr_keys` mas `private_key_solo_prueba`. **SOLO PRUEBA: estan en el repositorio, nunca se usan en Vault ni en un aparato real.** Salen de `SHA-256("ONTICKET SOLO PRUEBA / llave <nombre>")`.
- `barra`: lo que tiene una barra del club A (publicas de su club y privadas de barra).
- `primitivas`: RFC 8032 (Ed25519), RFC 7748 (X25519), RFC 5869 (HKDF) y RFC 9285 (Base45).
- `vectores`: cada uno con `ahora` (reloj de la barra), `entrada` (contenido y llaves), `intermedios` (cuerpo, firma, efimera, nonce, secreto, clave, sobre), `qr` y `esperado` (`ok` con el ticket, o el `motivo`). `reproducible: true` = el QR es exactamente lo que produce una caja correcta.

Casos: QR valido (1, 3 y el maximo de productos; total cero; otra caja), firma alterada, contenido alterado, cifrado y cabecera alterados, llave retirada dentro, en el limite y fuera de la ventana (por reloj de la barra y por hora del ticket; firma y barra), ticket de otro club, firma de otro club cifrada para este, otro club en el contenido, caja distinta, llave de cifrado usada como firma y al reves, llave desconocida, version desconocida, prefijo invalido, QR truncado (corto, bytes de menos, Base45 roto), caracter fuera de Base45, cuerpo con un byte de mas, producto repetido y efimera de orden bajo.

Regenerar: `node qr/generar-vectores.mjs`. El generador usa la API clasica de `node:crypto` (no WebCrypto), asi los vectores salen de una implementacion distinta de la que prueba la barra, y comprueba los vectores de los RFC antes de escribir.

## 9. Ejemplo

Vector `valido_tres_productos` (llaves SOLO PRUEBA): caja A1, venta `5a1e0000-0000-4000-8000-000000000001`, ticket `C2-000123`, total $18500.00, 2 + 1 + 3 unidades, `2026-11-16T03:12:45.123Z`.

```
cuerpo (141 bytes)
f1a10000000040008000000000000001  signing_key_id
11111111111141118111111111111111  club_id
5a1e0000000040008000000000000001  sale_id
a10000000000400080000000000000a1  cash_register_id
01a1e257c443                      created_at = 1763262765123 ms
0000001c3a90                      total = 1850000 centavos
09 43322d303030313233             "C2-000123"
03                                3 productos
9d000000000040008000000000000001 0002
9d000000000040008000000000000002 0001
9d000000000040008000000000000003 0003

sobre: 281 bytes -> QR de 426 caracteres, version 13-M
OT1.GNN00000044888G000000400SJJT4DIT4$/DX9UT22L-08.NE4AWADE:H1/R%WD.+45NM7*UVH7QCVFESGJP7DKRN4:ZAMZJ17CS6O.:HPHL$NIHLU4 ...
```

Los bytes exactos de cada paso estan en `intermedios` del vector.
