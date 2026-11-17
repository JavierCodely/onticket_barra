#!/usr/bin/env bash
# Crea (o recrea) la base "onticket_funciones" para la prueba de
# integracion de las Edge Functions (supabase/functions/integracion_test.ts):
# el reemplazo de Supabase, todo el esquema y los datos de fixture.sql.
#
# Uso (mismas variables PG* que run.sh):
#   PGHOST=127.0.0.1 PGPORT=5432 PGUSER=... PGPASSWORD=... bash supabase/tests/base_funciones.sh
# y despues, desde la raiz del repo:
#   ONTICKET_TEST_DB_URL=postgres://USUARIO:CLAVE@127.0.0.1:5432/onticket_funciones \
#     npx --yes deno@2.5.6 test --allow-env --allow-net supabase/functions
# Sin ONTICKET_TEST_DB_URL la prueba de integracion se saltea.
set -euo pipefail
cd "$(dirname "$0")"
DB=onticket_funciones
PSQL=(psql -X -q -v ON_ERROR_STOP=1)
export PGOPTIONS="${PGOPTIONS:-} -c client_min_messages=warning"

"${PSQL[@]}" -d postgres -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB" >/dev/null
"${PSQL[@]}" -d "$DB" -v open_defaults=0 -f 00_stub_supabase.sql >/dev/null
for f in ../sql/[0-9][0-9]_*.sql; do
    case "$(basename "$f")" in 90_*|99_*) continue ;; esac
    "${PSQL[@]}" -d "$DB" -f "$f" >/dev/null
done
"${PSQL[@]}" -d "$DB" -f fixture.sql >/dev/null
echo "Base $DB lista."
