#!/bin/sh
# Carga todo el esquema de Onticket en una base de Supabase VACIA
# (supabase/NUEVO_PROYECTO.md, paso 4). Corre dentro de Docker:
#   docker run --rm -e DBURL -v "${PWD}/supabase:/supabase:ro" postgres:17-alpine sh /supabase/cargar_base.sh
# DBURL = cadena de conexion del Session pooler, con la contrasena.
# Orden: 01-08, 10 en adelante y el 09 al final. Saltea los 9x (datos
# opcionales y el reinicio destructivo).
# Para seguir desde un archivo despues de un error: DESDE=25 (por ejemplo).
set -eu
: "${DBURL:?Falta DBURL (paso 3 de NUEVO_PROYECTO.md)}"
DESDE="${DESDE:-01}"
export PGOPTIONS="-c client_min_messages=warning"
cd /supabase/sql

for f in 0[1-8]_*.sql [1-8][0-9]_*.sql 09_*.sql; do
    num="${f%%_*}"
    if [ "$num" != "09" ] && [ "$num" -lt "$DESDE" ] 2>/dev/null; then
        continue
    fi
    echo "== $f"
    if ! psql "$DBURL" -X -q -v ON_ERROR_STOP=1 -f "$f" > /dev/null; then
        echo "FALLO EN $f: corregi y volve a correr con -e DESDE=$num"
        exit 1
    fi
done
echo "== BASE LISTA"
