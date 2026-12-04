#!/usr/bin/env bash
# Corre mutaciones.sh partido en N partes A LA VEZ (minutos en vez de horas).
#
# Uso (mismas variables PG* que run.sh; N por defecto = 6):
#   bash supabase/tests/mutaciones_paralelo.sh [N]
#   MUT_FILTRO='dashboard' bash supabase/tests/mutaciones_paralelo.sh 4
#
# Comprueba una sola vez que la suite pase sin mutar, lanza las N partes
# (cada una con sus bases temporales) y junta el resultado. La salida de
# cada parte queda en $MUT_LOGS (por defecto /tmp/mutaciones).
# Codigo de salida: 0 todas detectadas, 1 alguna sin detectar o invalida,
# 2 problema de entorno.
set -uo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
N="${1:-6}"
LOGS="${MUT_LOGS:-/tmp/mutaciones}"
mkdir -p "$LOGS"
rm -f "$LOGS"/parte_*.log

if ! [[ "$N" =~ ^[0-9]+$ ]] || [ "$N" -lt 1 ]; then
    echo "N invalido: '$N'"; exit 2
fi

echo "Base: corriendo la suite sin mutar..."
if ! (cd "$DIR" && bash run.sh 2>&1) | grep -q "Todas las pruebas pasaron"; then
    echo "La suite falla SIN mutar: arreglar eso primero (bash supabase/tests/run.sh)."
    exit 1
fi
echo "Base: la suite pasa sin mutar. Lanzando $N partes..."

INICIO=$(date +%s)
PIDS=()
for k in $(seq 1 "$N"); do
    MUT_PARTE="$k/$N" MUT_SIN_BASE=1 bash "$DIR/mutaciones.sh" >"$LOGS/parte_$k.log" 2>&1 &
    PIDS+=("$!")
done

PEOR=0
for i in "${!PIDS[@]}"; do
    wait "${PIDS[$i]}"; rc=$?
    echo "   parte $((i + 1))/$N termino (codigo $rc)"
    if [ "$rc" -eq 2 ] || { [ "$rc" -ne 0 ] && [ "$rc" -ne 1 ]; }; then PEOR=2
    elif [ "$rc" -eq 1 ] && [ "$PEOR" -eq 0 ]; then PEOR=1; fi
done

cat "$LOGS"/parte_*.log >"$LOGS/todo.log"
DET=$(grep -c '^detectada' "$LOGS/todo.log")
NODET=$(grep -c '^NO DETECTADA' "$LOGS/todo.log")
INV=$(grep -c '^MUTACION INVALIDA' "$LOGS/todo.log")
ENV=$(grep -c '^ERROR DE ENTORNO' "$LOGS/todo.log")
echo
grep -E '^(NO DETECTADA|MUTACION INVALIDA|ERROR DE ENTORNO)' "$LOGS/todo.log" || true
echo "== $DET detectadas, $NODET sin detectar, $INV invalidas, $ENV errores de entorno ($(( $(date +%s) - INICIO )) s) =="
echo "   Detalle: $LOGS/todo.log"
exit "$PEOR"
