#!/usr/bin/env bash
# PRUEBAS DE MUTACION: las pruebas tambien se prueban.
#
# Rompe UNA regla por vez en una copia temporal del esquema y exige que
# la suite (run.sh) lo detecte. Si una rotura pasa inadvertida, falta
# una prueba. Tarda unos minutos: correrlo al tocar reglas de seguridad,
# stock, impuestos o reportes, y antes de salir a produccion.
#
# Uso (mismas variables PG* que run.sh):
#   PGHOST=127.0.0.1 PGPORT=54322 PGUSER=postgres PGPASSWORD=postgres bash supabase/tests/mutaciones.sh
#
# Cada mutacion reemplaza un texto exacto de un archivo SQL. Si ese
# texto cambio, avisa "MUTACION INVALIDA": hay que actualizarla aca.
# Al agregar una regla nueva, agregar su mutacion al final.
#
# Para que tarde minutos y no horas:
#   - cada corrida de la suite corta en el primer fallo (RUN_FAIL_FAST=1);
#   - MUT_PARTE=k/N corre solo la parte k de N (mutaciones k, k+N, k+2N...);
#   - MUT_FILTRO=<regex> corre solo las que coinciden por descripcion;
#   - MUT_SIN_BASE=1 no vuelve a comprobar que la suite pase sin mutar;
#   - mutaciones_paralelo.sh corre las N partes a la vez y junta el resultado.
set -uo pipefail
SRC="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
MISSED=0
ENV_ERRORS=0
IDX=0
RUN=0
PARTE="${MUT_PARTE:-1/1}"
PARTE_K="${PARTE%/*}"
PARTE_N="${PARTE#*/}"
FILTRO="${MUT_FILTRO:-}"
if ! [[ "$PARTE_K" =~ ^[0-9]+$ && "$PARTE_N" =~ ^[0-9]+$ ]] || [ "$PARTE_N" -lt 1 ]    || [ "$PARTE_K" -lt 1 ] || [ "$PARTE_K" -gt "$PARTE_N" ]; then
    echo "MUT_PARTE invalido: '$PARTE' (usar k/N, por ejemplo 2/8)"; exit 2
fi

run_suite() { (cd "$WORK/supabase/tests" && RUN_FAIL_FAST=1 bash run.sh 2>&1); }
fresh_copy() { rm -rf "$WORK/supabase"; cp -r "$SRC" "$WORK/supabase"; }

if [ "${MUT_SIN_BASE:-0}" != "1" ]; then
    fresh_copy
    if ! run_suite | grep -q "Todas las pruebas pasaron"; then
        echo "La suite falla SIN mutar: arreglar eso primero (bash supabase/tests/run.sh)."
        exit 1
    fi
    echo "Base: la suite pasa sin mutar."
fi

# mutate <descripcion> <archivo> <texto exacto> <reemplazo>   (\n = salto de linea)
# Archivo vigente de funciones que se reemplazaron (lo usan varios bloques).
F38=sql/38_cajero_movil_y_pedidos.sql
mutate() {
    local out
    IDX=$((IDX + 1))
    if [ $(( (IDX - 1) % PARTE_N + 1 )) -ne "$PARTE_K" ]; then return; fi
    if [ -n "$FILTRO" ] && ! grep -Eq -- "$FILTRO" <<<"$1"; then return; fi
    RUN=$((RUN + 1))
    fresh_copy
    if ! python3 - "$WORK/supabase/$2" "$3" "$4" <<'PY'
import sys
path, old, new = sys.argv[1], sys.argv[2].replace('\\n', '\n'), sys.argv[3].replace('\\n', '\n')
text = open(path, encoding='utf-8').read()
if old not in text:
    sys.exit(1)
open(path, 'w', encoding='utf-8').write(text.replace(old, new, 1))
PY
    then
        echo "MUTACION INVALIDA  $1  (el texto ya no existe en $2)"; MISSED=$((MISSED + 1)); return
    fi
    out="$(run_suite)"
    # La suite debe TERMINAR (con o sin fallos). Si se corto (base caida,
    # sin conexion) no se puede afirmar nada sobre la mutacion.
    if ! grep -Eq "fallo\(s\) ==|Todas las pruebas pasaron" <<<"$out"; then
        echo "ERROR DE ENTORNO  $1  (la suite no termino: revisar la conexion a Postgres)"
        ENV_ERRORS=$((ENV_ERRORS + 1)); return
    fi
    if grep -q "== Permisos" <<<"$out" && grep -q "FALLO" <<<"$out"; then
        echo "detectada      $1  [$(grep -m1 FALLO <<<"$out" | sed 's/ *FALLO *//')]"
    else
        echo "NO DETECTADA   $1"; MISSED=$((MISSED + 1))
    fi
}

# ---- Seguridad -------------------------------------------------------
mutate "una tabla sin RLS" sql/08_seguridad.sql \
    "'audit_log', 'sync_errors']\n    LOOP\n        EXECUTE format('ALTER TABLE" \
    "'audit_log']\n    LOOP\n        EXECUTE format('ALTER TABLE"
mutate "pin_hash visible desde el panel" sql/08_seguridad.sql \
    "username, pin_changed_at, created_at" "username, pin_hash, pin_changed_at, created_at"
mutate "funcion publica abierta a anon" sql/08_seguridad.sql \
    "public.product_tax_preview(uuid, numeric, numeric)\nFROM PUBLIC, anon;" \
    "public.product_tax_preview(uuid, numeric, numeric)\nFROM authenticated;"
mutate "service_role sin permisos (Edge Functions)" sql/08_seguridad.sql \
    "EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO service_role', r);" ""
mutate "el panel puede borrar impuestos" sql/08_seguridad.sql \
    "GRANT UPDATE (name, kind, percentage, fixed_amount, active)\n    ON public.taxes TO authenticated;" \
    "GRANT UPDATE (name, kind, percentage, fixed_amount, active)\n    ON public.taxes TO authenticated;\nGRANT DELETE ON public.taxes TO authenticated;\nCREATE POLICY taxes_delete ON public.taxes FOR DELETE TO authenticated USING (true);"
# (las vistas de finanzas las reemplaza el archivo 24: se mutan ahi)
mutate "vista que saltea RLS" sql/24_caja_rrpp.sql \
    "CREATE OR REPLACE VIEW public.v_club_daily_stats\nWITH (security_invoker = true) AS" \
    "CREATE OR REPLACE VIEW public.v_club_daily_stats AS"
mutate "funcion sin search_path" sql/01_base_clubs_usuarios.sql \
    "RETURNS boolean\nLANGUAGE sql\nSTABLE\nSET search_path = ''\n" "RETURNS boolean\nLANGUAGE sql\nSTABLE\n"
mutate "producto que cambia de club" sql/06_reglas_de_negocio.sql \
    "CREATE TRIGGER trg_products_club_fixed\n    BEFORE UPDATE OF club_id ON public.products\n    FOR EACH ROW EXECUTE FUNCTION private.forbid_club_change();" ""
mutate "ajuste de stock sin firma de autor" sql/06_reglas_de_negocio.sql \
    "        NEW.actor_id   := v_actor_id;\n" "        NEW.actor_id   := NULL; NEW.actor_type := NULL;\n"

mutate "crear un club y leerlo en la misma sentencia" sql/08_seguridad.sql \
    "        OR (created_by_admin_id = (SELECT private.current_admin_id()) AND deleted_at IS NULL)\n" ""
mutate "estado del personal de otro club visible" sql/10_estado_personal.sql \
    "       AND p_club_id IN (SELECT private.visible_club_ids());" ";"
mutate "estado del personal abierto a anon" sql/10_estado_personal.sql \
    "REVOKE EXECUTE ON FUNCTION public.club_staff_status(uuid) FROM PUBLIC, anon;" ""
mutate "bloqueo vencido sigue contando" sql/10_estado_personal.sql \
    "COALESCE(u.locked_until > now(), false)" "u.locked_until IS NOT NULL"

# ---- Stock, ventas y retiro ------------------------------------------
mutate "alerta de stock que no se cierra" sql/06_reglas_de_negocio.sql \
    "AND a.status      = 'open';" "AND a.status      = 'nunca';"
# (la venta y la sustitucion las reemplaza el archivo 17: se mutan ahi)
mutate "reversa de stock a la ubicacion actual de la caja" sql/17_combos.sql \
    "SELECT m.location_id INTO v_sale_location\n      FROM public.inventory_movements m\n     WHERE m.sale_item_id = NEW.sale_item_id\n       AND m.product_id = NEW.original_product_id\n       AND m.movement_type = 'sale';" \
    "SELECT cr.inventory_location_id INTO v_sale_location FROM public.sales s JOIN public.cash_registers cr ON cr.id = s.cash_register_id WHERE s.id = NEW.sale_id;"
mutate "se puede sustituir mas de lo vendido" sql/27_controles_posnet.sql \
    "IF v_replaced + NEW.quantity > v_limit THEN" "IF false THEN"
mutate "retiro duplicado cuenta como valido" sql/06_reglas_de_negocio.sql \
    "           AND NOT e.is_duplicate\n    );" "           AND false\n    );"
mutate "ventas modificables" sql/06_reglas_de_negocio.sql \
    "    BEFORE UPDATE OR DELETE ON public.sales\n" "    BEFORE DELETE ON public.sales\n"
mutate "falta un indice de clave foranea" sql/03_ventas.sql \
    "CREATE INDEX idx_sale_items_product ON public.sale_items (product_id, club_id);" ""

# ---- Impuestos y reportes --------------------------------------------
mutate "impuesto inactivo cuenta en la vista previa" sql/11_metodos_de_pago.sql \
    "           AND t.active\n" ""
mutate "metodo de pago inactivo en la vista previa" sql/11_metodos_de_pago.sql \
    "         WHERE pm.active\n           AND p_club_id" "         WHERE p_club_id"
mutate "impuesto con un metodo de pago inactivo" sql/11_metodos_de_pago.sql \
    "                WHERE pm.code = NEW.method AND NOT pm.active) THEN" "                WHERE false) THEN"
mutate "margen neto sin restar impuestos" sql/24_caja_rrpp.sql \
    "si.line_total - calc.cost_effective - calc.tax_total         AS net_margin" \
    "si.line_total - calc.cost_effective                          AS net_margin"
mutate "impuesto mal calculado no se detecta" sql/23_impuestos_por_venta.sql \
    "WHERE ABS(t.amount - expected.amount) > 0.01" "WHERE false"
mutate "jornada = dia calendario" sql/24_caja_rrpp.sql \
    "- make_interval(hours => c.business_day_start_hour))::date AS business_day,\n    si.product_id" \
    "- make_interval(hours => 0))::date AS business_day,\n    si.product_id"
mutate "jornada de los impuestos = dia calendario" sql/23_impuestos_por_venta.sql \
    "make_interval(hours => c.business_day_start_hour)" "make_interval(hours => 0)"

# ---- Impuestos una vez por carrito (archivo 23) ------------------------
mutate "impuesto fijo por unidad no se detecta" sql/23_impuestos_por_venta.sql \
    "ELSE t.fixed_amount * t.taxable_ratio" \
    "ELSE t.fixed_amount * (SELECT SUM(si.quantity) FROM public.sale_items si WHERE si.sale_id = t.sale_id) * t.taxable_ratio"
mutate "impuestos de la jornada sin contar" sql/24_caja_rrpp.sql \
    "    COALESCE(t.amount, 0)                    AS taxes," "    0::numeric                               AS taxes,"
mutate "venta sin noche suma a una noche" sql/23_impuestos_por_venta.sql \
    "JOIN public.club_nights n ON n.id = d.night_id AND n.club_id = d.club_id" \
    "JOIN public.club_nights n ON n.club_id = d.club_id"
mutate "impuestos de ventas de otro club visibles" sql/23_impuestos_por_venta.sql \
    "    USING (club_id IN (SELECT private.visible_club_ids()));" "    USING (true);"
mutate "impuestos de ventas modificables" sql/23_impuestos_por_venta.sql \
    "CREATE TRIGGER trg_sale_taxes_append_only\n    BEFORE UPDATE OR DELETE ON public.sale_taxes\n    FOR EACH ROW EXECUTE FUNCTION private.forbid_update_delete();" ""
mutate "mismo impuesto dos veces en un carrito" sql/23_impuestos_por_venta.sql \
    "    CONSTRAINT sale_taxes_one_per_sale   UNIQUE (sale_id, tax_id)," ""

# ---- Noche, cambio y ventas ------------------------------------------
mutate "dos noches abiertas en un club" sql/12_noches_y_cambio.sql \
    "CREATE UNIQUE INDEX uq_club_nights_one_open ON public.club_nights (club_id) WHERE ended_at IS NULL;" ""
mutate "una noche cerrada se reabre" sql/12_noches_y_cambio.sql \
    "    IF OLD.ended_at IS NOT NULL THEN\n        RAISE EXCEPTION 'La noche ya esta cerrada" \
    "    IF false THEN\n        RAISE EXCEPTION 'La noche ya esta cerrada"
mutate "parar no cierra las cajas" sql/12_noches_y_cambio.sql \
    "         WHERE s.club_id = NEW.club_id\n           AND s.closed_at IS NULL;" \
    "         WHERE false;"
mutate "cambio cargado con la noche cerrada" sql/12_noches_y_cambio.sql \
    "                      AND n.ended_at IS NULL) THEN" "                      ) THEN"
mutate "efectivo esperado sin el cambio" $F38 \
    "COALESCE(f.opening_float, 0) + COALESCE(f.added_float, 0) + COALESCE(pay.cash_sales, 0) AS expected_cash" \
    "COALESCE(pay.cash_sales, 0) AS expected_cash"
mutate "venta despues de parar no se marca" $F38 \
    "(s.night_id IS NULL OR COALESCE(s.created_at_device > n.ended_at, false)) AS outside_night" \
    "(s.night_id IS NULL) AS outside_night"
mutate "ventas sin tiempo real" sql/12_noches_y_cambio.sql \
    "ARRAY['sales', 'sale_payments', 'club_nights', 'cash_register_floats'] LOOP" \
    "ARRAY['sale_payments', 'club_nights', 'cash_register_floats'] LOOP"

# ---- Categorias ------------------------------------------------------
mutate "club nuevo sin categoria Vaso" sql/13_categorias.sql \
    "    INSERT INTO public.product_categories (club_id, name, sort_order)\n    VALUES (NEW.id, 'Vaso', 0);" ""
mutate "producto con categoria de otro club" sql/13_categorias.sql \
    "    FOREIGN KEY (category_id, club_id) REFERENCES public.product_categories (id, club_id);" \
    "    FOREIGN KEY (category_id) REFERENCES public.product_categories (id);"

# ---- Fotos de productos ----------------------------------------------
mutate "foto subida en la carpeta de otro club" sql/14_fotos_productos.sql \
    "    WITH CHECK (bucket_id = 'product-images'\n                AND (storage.foldername(name))[1] IN (SELECT v::text FROM private.visible_club_ids() AS v));\n\nCREATE POLICY product_images_update" \
    "    WITH CHECK (bucket_id = 'product-images');\n\nCREATE POLICY product_images_update"
mutate "fotos de otro club visibles" sql/14_fotos_productos.sql \
    "    FOR SELECT TO authenticated\n    USING (bucket_id = 'product-images'\n           AND (storage.foldername(name))[1] IN (SELECT v::text FROM private.visible_club_ids() AS v));" \
    "    FOR SELECT TO authenticated\n    USING (bucket_id = 'product-images');"
mutate "image_url a cualquier sitio" sql/14_fotos_productos.sql \
    "    OR image_url ~ ('^https?://[^/?#]+/storage/v1/object/public/product-images/'\n                    || club_id::text || '/[^/?#]+\$')" \
    "    OR true"

# ---- Asignacion de personal ------------------------------------------
mutate "cajero asignado a una barra" $F38 \
    "        IF NEW.cash_register_id IS NULL THEN\n            RAISE EXCEPTION 'A un cajero se le asigna una caja' USING ERRCODE = 'check_violation';\n        END IF;" ""
mutate "asignaciones de otro club visibles" sql/15_asignaciones_personal.sql \
    "    FOR SELECT TO authenticated USING (club_id IN (SELECT private.visible_club_ids()));" \
    "    FOR SELECT TO authenticated USING (true);"
mutate "cambio de rol mantiene la asignacion" sql/24_caja_rrpp.sql \
    "        DELETE FROM public.staff_assignments a WHERE a.user_id = NEW.id AND a.club_id = NEW.club_id;" ""

# ---- Precio por barra ------------------------------------------------
mutate "precio de barra en un deposito" sql/16_precios_por_barra.sql     "                      AND l.kind = 'bar' AND l.deleted_at IS NULL) THEN"     "                      AND l.deleted_at IS NULL) THEN"
mutate "precios de barra de otro club visibles" sql/16_precios_por_barra.sql     "CREATE POLICY product_location_prices_select ON public.product_location_prices
    FOR SELECT TO authenticated USING (club_id IN (SELECT private.visible_club_ids()));"     "CREATE POLICY product_location_prices_select ON public.product_location_prices
    FOR SELECT TO authenticated USING (true);"
mutate "caja de la barra VIP cobra el precio general" sql/16_precios_por_barra.sql     "       COALESCE(plp.price, p.price)  AS effective_price"     "       p.price                       AS effective_price"
mutate "precio de barra sin auditoria" sql/16_precios_por_barra.sql     "        CASE TG_OP WHEN 'INSERT' THEN 'product_price.bar_set'"     "        CASE TG_OP WHEN 'INSERT' THEN 'product_price.set'"

# ---- Combos ---------------------------------------------------------
mutate "combo con precio escrito a mano" sql/17_combos.sql \
    "    IF NEW.price <> v_price OR NEW.cost <> v_cost THEN" "    IF false THEN"
mutate "combo que no se recalcula" sql/17_combos.sql \
    "CREATE TRIGGER trg_combo_items_recalc\n    AFTER INSERT OR UPDATE OR DELETE ON public.combo_items\n    FOR EACH ROW EXECUTE FUNCTION private.combo_items_after_change();" ""
mutate "costo de un producto no llega al combo" sql/17_combos.sql \
    "CREATE TRIGGER trg_products_cost_to_combos\n    AFTER UPDATE OF cost ON public.products\n    FOR EACH ROW EXECUTE FUNCTION private.product_cost_to_combos();" ""
mutate "combo dentro de un combo" sql/17_combos.sql \
    "                      AND p.kind = 'product' AND p.deleted_at IS NULL) THEN" \
    "                      AND p.deleted_at IS NULL) THEN"
mutate "combo con stock propio" sql/17_combos.sql \
    "CREATE TRIGGER trg_inventory_movements_not_combo\n    BEFORE INSERT ON public.inventory_movements\n    FOR EACH ROW EXECUTE FUNCTION private.movement_not_on_combo();" ""
mutate "combo vendido no descuenta sus productos" sql/17_combos.sql \
    "        SELECT NEW.club_id, v_location, c.product_id, 'sale', -(NEW.quantity * c.quantity), NEW.id, v_at" \
    "        SELECT NEW.club_id, v_location, c.product_id, 'sale', -c.quantity, NEW.id, v_at"
mutate "sustituir en un combo sin decir que producto" sql/27_controles_posnet.sql \
    "        IF NEW.component_product_id IS NULL THEN\n            RAISE EXCEPTION 'En un combo hay que indicar que producto se sustituye'\n                USING ERRCODE = 'check_violation';\n        END IF;" ""
mutate "productos de combos de otro club visibles" sql/17_combos.sql \
    "CREATE POLICY combo_items_select ON public.combo_items\n    FOR SELECT TO authenticated USING (club_id IN (SELECT private.visible_club_ids()));" \
    "CREATE POLICY combo_items_select ON public.combo_items\n    FOR SELECT TO authenticated USING (true);"

# ---- Promociones -----------------------------------------------------
mutate "promocion sobre un combo" sql/18_promociones.sql \
    "           AND p.kind = 'product' AND p.deleted_at IS NULL) THEN" \
    "           AND p.deleted_at IS NULL) THEN"
mutate "condiciones de una promocion modificables" sql/18_promociones.sql \
    "         OR NEW.percentage   IS DISTINCT FROM OLD.percentage\n" ""
mutate "promocion limitada a un deposito" sql/18_promociones.sql \
    "                      AND l.kind = 'bar' AND l.deleted_at IS NULL) THEN\n        RAISE EXCEPTION 'Una promocion solo" \
    "                      AND l.deleted_at IS NULL) THEN\n        RAISE EXCEPTION 'Una promocion solo"
mutate "descuento mayor que la linea" sql/24_caja_rrpp.sql \
    "        AND discount_amount <= quantity * unit_price\n" ""
mutate "linea cobrada sin restar el descuento" sql/18_promociones.sql \
    "CHECK (line_total = quantity * unit_price - discount_amount)" "CHECK (line_total = quantity * unit_price - discount_amount OR true)"
mutate "descuento de promocion contado como sustitucion" sql/24_caja_rrpp.sql \
    "calc.list_value_delivered - si.quantity * si.unit_price      AS substitution_discount" \
    "calc.list_value_delivered - si.line_total                    AS substitution_discount"
mutate "2x1 que regala de mas" sql/18_promociones.sql \
    "ELSE (si.quantity / p.buy_quantity) * (p.buy_quantity - p.pay_quantity) * si.unit_price" \
    "ELSE (si.quantity::numeric / p.buy_quantity) * (p.buy_quantity - p.pay_quantity) * si.unit_price"
mutate "monto fijo sin tope en el precio" sql/18_promociones.sql \
    "si.quantity * LEAST(p.fixed_amount, si.unit_price)" "si.quantity * p.fixed_amount"
mutate "franja que no cruza la medianoche" sql/18_promociones.sql \
    "               ELSE p_local_ts::time >= p_start_time OR p_local_ts::time < p_end_time" \
    "               ELSE p_local_ts::time >= p_start_time AND p_local_ts::time < p_end_time"
mutate "fechas de la promocion por reloj y no por jornada" sql/18_promociones.sql \
    "       AND (p_ends_on   IS NULL OR d.business_day <= p_ends_on)" \
    "       AND (p_ends_on   IS NULL OR p_local_ts::date <= p_ends_on)"
mutate "dias de la promocion por reloj y no por jornada" sql/18_promociones.sql \
    "       AND (p_weekdays & (1 << (extract(isodow FROM d.business_day)::int - 1))) <> 0" \
    "       AND (p_weekdays & (1 << (extract(isodow FROM p_local_ts)::int - 1))) <> 0"
mutate "promociones de otro club visibles" sql/18_promociones.sql \
    "CREATE POLICY promotions_select ON public.promotions\n    FOR SELECT TO authenticated USING (club_id IN (SELECT private.visible_club_ids()));" \
    "CREATE POLICY promotions_select ON public.promotions\n    FOR SELECT TO authenticated USING (true);"
mutate "panel cambia las condiciones de una promocion" sql/18_promociones.sql \
    "GRANT UPDATE (name, starts_on, ends_on, weekdays, start_time, end_time, active)" \
    "GRANT UPDATE (name, starts_on, ends_on, weekdays, start_time, end_time, active, percentage)"

# ---- Perfil e historial (19) ------------------------------------------
mutate "nombre del administrador visible a cualquier club" sql/19_historial_y_perfil.sql \
    "       AND p_club_id IN (SELECT private.visible_club_ids());" ";"
mutate "telefono sin control de formato" sql/19_historial_y_perfil.sql \
    "CHECK (phone IS NULL OR phone ~" "CHECK (true OR phone ~"
mutate "administrador cambia su email desde el panel" sql/19_historial_y_perfil.sql \
    "GRANT UPDATE (first_name, last_name, phone)" "GRANT UPDATE (first_name, last_name, phone, email)"
mutate "auditoria guarda el telefono" sql/19_historial_y_perfil.sql \
    "jsonb_build_object('phone_changed', true)" "jsonb_build_object('phone_changed', true, 'phone', NEW.phone)"
mutate "historial con dias en UTC" sql/19_historial_y_perfil.sql \
    "(x.occurred_at AT TIME ZONE c.timezone)::date" "(x.occurred_at AT TIME ZONE 'UTC')::date"
mutate "historial corta un dia antes" sql/19_historial_y_perfil.sql \
    "AND a.occurred_at <  ((p_to + 1)::timestamp" "AND a.occurred_at <  ((p_to)::timestamp"
mutate "historial sin los movimientos de stock" sql/19_historial_y_perfil.sql \
    "     WHERE m.actor_id IS NOT NULL" "     WHERE false"
mutate "historial con movimientos del posnet" sql/19_historial_y_perfil.sql \
    "     WHERE m.actor_id IS NOT NULL" "     WHERE true"
mutate "historial sin tope de dias" sql/19_historial_y_perfil.sql     "BETWEEN 0 AND 400" "BETWEEN 0 AND 4000"

# ---- Configuracion del club (20) ----------------------------------------
mutate "paleta de otro club visible" sql/20_configuracion_club.sql     "FOR SELECT TO authenticated USING (club_id IN (SELECT private.visible_club_ids()));"     "FOR SELECT TO authenticated USING (true);"
mutate "panel cambia el club de la configuracion" sql/20_configuracion_club.sql     "GRANT UPDATE (palette) ON public.club_settings" "GRANT UPDATE (palette, club_id) ON public.club_settings"
mutate "club nuevo sin configuracion" sql/20_configuracion_club.sql     "    INSERT INTO public.club_settings (club_id) VALUES (NEW.id)
    ON CONFLICT (club_id) DO NOTHING;" "    NULL;"
mutate "cambio de paleta sin auditar" sql/24_caja_rrpp.sql     "    IF NEW.palette IS DISTINCT FROM OLD.palette THEN" "    IF false THEN"
mutate "paletas nuevas rechazadas" sql/21_mas_paletas.sql     "     'rojo', 'naranja'," "     'naranja',"
mutate "paleta sin control de valores" sql/21_mas_paletas.sql     "CHECK (palette IN" "CHECK (true OR palette IN"

# ---- Unidades por caja (22) ---------------------------------------------
mutate "caja con una sola unidad" sql/22_unidades_por_caja.sql     "BETWEEN 2 AND 1000" "BETWEEN 1 AND 1000"
mutate "combo que viene por caja" sql/22_unidades_por_caja.sql     "CHECK (units_per_box IS NULL OR kind = 'product')" "CHECK (true)"
mutate "panel no puede editar unidades por caja" sql/22_unidades_por_caja.sql     "GRANT UPDATE (units_per_box) ON public.products TO authenticated;" ""

# ---- CajaRRPP (24) -------------------------------------------------------
# v_rrpp_issues y online_sale_create: el vigente es el archivo 36 (se mutan ahi).
F36=sql/36_numeracion_y_fecha_de_metodo.sql
mutate "cajaRRPP sin PIN" $F38 \
    "(role IN ('cashier', 'cashier_rrpp', 'bartender') AND username IS NOT NULL AND pin_hash IS NOT NULL)" \
    "(role IN ('cashier', 'bartender') AND username IS NOT NULL AND pin_hash IS NOT NULL) OR role = 'cashier_rrpp'"
mutate "cajaRRPP no se asigna a una caja" $F38 \
    "    IF v_role IN ('cashier', 'cashier_rrpp', 'cashier_online', 'cashier_online_rrpp', 'cashier_mobile') THEN" "    IF v_role IN ('cashier', 'cashier_online', 'cashier_online_rrpp', 'cashier_mobile') THEN"
mutate "cajero a cajaRRPP pierde la caja" sql/24_caja_rrpp.sql \
    "    IF v_new_target IS NULL OR v_new_target IS DISTINCT FROM v_old_target THEN" \
    "    IF NEW.role IS DISTINCT FROM OLD.role THEN"
mutate "is_rrpp lo decide el posnet" sql/24_caja_rrpp.sql \
    "CREATE TRIGGER trg_sales_stamp_rrpp\n    BEFORE INSERT ON public.sales\n    FOR EACH ROW EXECUTE FUNCTION private.sale_stamp_rrpp();" ""
mutate "descuento RRPP sin motivo" sql/24_caja_rrpp.sql \
    "(rrpp_kind IS NULL) = (rrpp_reason IS NULL)" "true"
mutate "promocion y RRPP en la misma linea" sql/24_caja_rrpp.sql \
    "        AND NOT (promotion_id IS NOT NULL AND rrpp_kind IS NOT NULL)\n" ""
mutate "free que cobra algo" sql/24_caja_rrpp.sql \
    "AND rrpp_value IS NULL AND discount_amount = quantity * unit_price" "AND rrpp_value IS NULL"
mutate "RRPP bajo costo no se marca" $F36 \
    "AND si.line_total < si.quantity * si.unit_cost" "AND false"
mutate "RRPP con monto mal calculado no se marca" $F36 \
    "SELECT 2 WHERE ABS(si.discount_amount - e.amount) > 0.01" "SELECT 2 WHERE false"
mutate "RRPP de un cajero comun no se marca" $F36 \
    "SELECT 3 WHERE NOT s.is_rrpp" "SELECT 3 WHERE false"
mutate "impuestos en venta RRPP no se marcan" $F36 \
    "     WHERE s.is_rrpp\n       AND tx.amount IS NOT NULL" "     WHERE false\n       AND tx.amount IS NOT NULL"
mutate "venta comun sin impuestos no se marca" $F36 \
    "     WHERE (NOT s.is_rrpp\n            -- Archivo 34" "     WHERE (false\n            -- Archivo 34"
mutate "historia anterior al impuesto marcada sin impuestos" $F36 \
    "AND tx.created_at <= COALESCE(och.created_at, s.received_at)" "AND true"
mutate "venta con impuestos marcada sin impuestos" $F36 \
    "       AND NOT EXISTS (SELECT 1 FROM public.sale_taxes st" "       AND true OR NOT EXISTS (SELECT 1 FROM public.sale_taxes st"
mutate "venta RRPP de cajero inactivo no se marca" $F36 \
    "AND (NOT cu.active OR cu.deleted_at IS NOT NULL)" "AND false"
mutate "venta RRPP de cajero borrado no se marca" $F36 \
    "AND (NOT cu.active OR cu.deleted_at IS NOT NULL)" "AND (NOT cu.active)"
mutate "tope RRPP ignorado" sql/24_caja_rrpp.sql \
    "COALESCE(t.discount_amount + t.free_cost > cs.rrpp_night_limit, false) AS limit_exceeded" "false AS limit_exceeded"
mutate "tope RRPP sin el costo de los frees" sql/24_caja_rrpp.sql \
    "COALESCE(t.discount_amount + t.free_cost > cs.rrpp_night_limit, false) AS limit_exceeded" \
    "COALESCE(t.discount_amount > cs.rrpp_night_limit, false) AS limit_exceeded"
mutate "tope RRPP cuenta ventas de cajeros comunes" sql/24_caja_rrpp.sql \
    "     WHERE s.is_rrpp\n       AND s.night_id IS NOT NULL" "     WHERE s.night_id IS NOT NULL"
mutate "tope RRPP negativo" sql/24_caja_rrpp.sql \
    "CHECK (rrpp_night_limit IS NULL OR rrpp_night_limit >= 0)" "CHECK (true)"
mutate "panel no puede cambiar el tope RRPP" sql/24_caja_rrpp.sql \
    "GRANT UPDATE (rrpp_night_limit) ON public.club_settings TO authenticated;" ""
mutate "cambio de tope RRPP sin auditar" sql/24_caja_rrpp.sql \
    "    IF NEW.rrpp_night_limit IS DISTINCT FROM OLD.rrpp_night_limit THEN" "    IF false THEN"
mutate "free sin costo en el reporte" sql/24_caja_rrpp.sql \
    "(CASE WHEN si.rrpp_kind = 'free' THEN si.quantity * si.unit_cost ELSE 0 END)::numeric(12,2) AS rrpp_free_cost" \
    "0::numeric(12,2) AS rrpp_free_cost"
mutate "descuento RRPP contado como promocion" sql/24_caja_rrpp.sql \
    "(CASE WHEN si.promotion_id IS NOT NULL THEN si.discount_amount ELSE 0 END)::numeric(12,2) AS promotion_discount" \
    "si.discount_amount AS promotion_discount"
# (v_sales_list la reemplaza el archivo 38 y la asignacion de personal el 33: se mutan ahi)
mutate "venta RRPP no marcada en la lista" $F38 \
    "       s.is_rrpp,\n       COALESCE(r.free_cost, 0)" "       false AS is_rrpp,\n       COALESCE(r.free_cost, 0)"
mutate "reporte RRPP de otro club visible" sql/24_caja_rrpp.sql \
    "CREATE VIEW public.v_rrpp_night_totals\nWITH (security_invoker = true) AS" "CREATE VIEW public.v_rrpp_night_totals AS"
mutate "reportes RRPP abiertos a anon" sql/24_caja_rrpp.sql \
    "GRANT SELECT ON public.v_rrpp_night_totals, public.v_rrpp_daily_totals, public.v_rrpp_issues\n    TO authenticated, service_role;" \
    "GRANT SELECT ON public.v_rrpp_night_totals, public.v_rrpp_daily_totals, public.v_rrpp_issues\n    TO authenticated, service_role, anon;"

# ---- PowerSync -------------------------------------------------------
mutate "publicacion con tablas internas" sql/09_powersync.sql \
    "    public.sync_errors;" "    public.sync_errors,\n    public.audit_log;"

# ---- Retiros de barra y llaves del QR (25) -----------------------------
F25=sql/25_barra_retiros.sql
mutate "retiro de venta sin conexion nunca se aplica" $F25 \
    "CREATE TRIGGER trg_sales_apply_waiting_redemptions\n    AFTER INSERT ON public.sales" \
    "CREATE TRIGGER trg_sales_apply_waiting_redemptions\n    AFTER INSERT ON public.club_nights"
mutate "retiro de venta sincronizada no marca Retirado" $F25 \
    "    IF EXISTS (SELECT 1 FROM public.sales s WHERE s.id = NEW.sale_id" \
    "    IF false AND EXISTS (SELECT 1 FROM public.sales s WHERE s.id = NEW.sale_id"
mutate "retiros sin conexion por hora del aparato y no de llegada" $F25 \
    "ORDER BY b.received_at, b.occurred_at, b.id" "ORDER BY b.occurred_at, b.id"
mutate "received_at del retiro lo elige quien sube" $F25 \
    "    NEW.received_at := clock_timestamp();" ""
mutate "retiro en un deposito" $F25 \
    "AND l.club_id = NEW.club_id AND l.kind = 'bar') THEN" "AND l.club_id = NEW.club_id) THEN"
mutate "retiros sin candado de solo agregar" $F25 \
    "CREATE TRIGGER trg_bar_redemptions_append_only\n    BEFORE UPDATE OR DELETE ON public.bar_redemptions\n    FOR EACH ROW EXECUTE FUNCTION private.forbid_update_delete();" \
    ""
mutate "panel puede escribir retiros y llaves" $F25 \
    "GRANT SELECT ON public.bar_redemptions, public.qr_keys TO authenticated;" \
    "GRANT SELECT, INSERT, UPDATE ON public.bar_redemptions, public.qr_keys TO authenticated;\nCREATE POLICY t_ins ON public.bar_redemptions FOR INSERT TO authenticated WITH CHECK (true);\nCREATE POLICY t_ins ON public.qr_keys FOR ALL TO authenticated USING (true) WITH CHECK (true);"
mutate "retiros de otro club visibles" $F25 \
    "CREATE OR REPLACE VIEW public.v_bar_redemptions\nWITH (security_invoker = true) AS" \
    "CREATE OR REPLACE VIEW public.v_bar_redemptions AS"
mutate "control sin venta que no llega" $F25 \
    "FROM base WHERE found_sale_id IS NULL" "FROM base WHERE false"
mutate "control sin total distinto" $F25 \
    "found_sale_id IS NOT NULL AND sale_total <> qr_total" "false"
mutate "control sin doble escaneo" $F25 \
    "FROM base WHERE is_duplicate" "FROM base WHERE false"
mutate "control acepta a cualquiera como barra" $F25 \
    "scanner_role IS DISTINCT FROM 'bartender'" "scanner_role IS DISTINCT FROM scanner_role"
mutate "llave de cifrado aceptada como firma" $F25 \
    "\n                                           AND k.purpose = 'register_signing'" ""
mutate "dos llaves vigentes por caja" $F25 \
    "CREATE UNIQUE INDEX uq_qr_keys_active_register" "CREATE INDEX uq_qr_keys_active_register"
mutate "llave retirada vuelve a usarse" $F25 \
    "IF NOT OLD.active AND NEW.active THEN" "IF false THEN"
mutate "llave privada o texto libre en qr_keys" $F25 \
    "public_key ~ '^[A-Za-z0-9_-]{43}\$'" "public_key <> ''"

# ---- Llaves del QR en Vault e intentos de PIN (26) ---------------------
F26=sql/26_llaves_qr_y_login_posnet.sql
mutate "la barra recibe tambien las llaves de firma" $F26 \
    "JOIN public.qr_keys k ON k.club_id = p_club_id AND k.purpose = 'bar_encryption'" \
    "JOIN public.qr_keys k ON k.club_id = p_club_id AND k.purpose IN ('bar_encryption', 'register_signing')"
mutate "el cajero recibe la llave de otra caja" $F26 \
    "AND k.cash_register_id = a.cash_register_id AND k.active" "AND k.active"
mutate "llave de barra retirada hace dias se sigue entregando" $F26 \
    "AND (k.active OR k.retired_at > now() - interval '48 hours')" ""
mutate "persona inactiva recibe llaves" $F26 \
    "AND u.active AND u.deleted_at IS NULL" "AND u.deleted_at IS NULL"
mutate "sin rotar crea otra llave" $F26 \
    "IF v_existing IS NOT NULL AND NOT p_rotate THEN" "IF false THEN"
mutate "la llave privada queda en la auditoria" $F26 \
    "'public_key', p_public_key, 'replaces', v_existing" "'public_key', p_public_key, 'private_key', p_private_key, 'replaces', v_existing"
mutate "bloqueo recien a los 50 fallos" $F26 \
    "c_max_fallos CONSTANT integer  := 5;" "c_max_fallos CONSTANT integer  := 50;"
mutate "un acierto no limpia los fallos" $F26 \
    "           SET failed_attempts = 0\n         WHERE id = p_user_id AND (locked_until" \
    "           SET locked_until = locked_until\n         WHERE id = p_user_id AND (locked_until"
mutate "un acierto levanta un bloqueo puesto por otro pedido" $F26 \
    "         WHERE id = p_user_id AND (locked_until IS NULL OR locked_until <= now());\n        RETURN NULL;" \
    "         WHERE id = p_user_id;\n        UPDATE public.users SET locked_until = NULL WHERE id = p_user_id;\n        RETURN NULL;"
mutate "pedidos simultaneos: la reserva no mira el bloqueo" $F26 \
    "     WHERE u.id = p_user_id AND (u.locked_until IS NULL OR u.locked_until <= now())\n    RETURNING u.club_id, u.failed_attempts INTO v_club, v_fallos;" \
    "     WHERE u.id = p_user_id\n    RETURNING u.club_id, u.failed_attempts INTO v_club, v_fallos;"
mutate "pedidos simultaneos: el sexto no bloquea" $F26 \
    "    IF v_fallos > c_max_fallos THEN" "    IF false THEN"
mutate "caja desactivada conserva su llave" $F26 \
    "         WHERE q.club_id = NEW.club_id AND q.cash_register_id = NEW.id AND q.active" \
    "         WHERE false"
mutate "el panel ejecuta las funciones del login" $F26 \
    "GRANT EXECUTE ON FUNCTION private.pos_login_attempt(uuid, boolean)                            TO service_role;" \
    "GRANT EXECUTE ON FUNCTION private.pos_login_attempt(uuid, boolean)                            TO service_role, authenticated;"

# ---- Retiros de barra: controles de la revision de seguridad (25) ------
mutate "llave de otra caja sin marcar" sql/25_barra_retiros.sql \
    "  FROM base WHERE found_key_id IS NOT NULL AND key_cash_register_id IS DISTINCT FROM qr_cash_register_id" \
    "  FROM base WHERE false"
mutate "evento de otra venta da estado al retiro" sql/25_barra_retiros.sql \
    "LEFT JOIN public.sale_status_events e ON e.id = b.id AND e.club_id = b.club_id AND e.sale_id = b.sale_id;" \
    "LEFT JOIN public.sale_status_events e ON e.id = b.id AND e.club_id = b.club_id;"
mutate "venta presente sin aplicar sin marcar" sql/25_barra_retiros.sql \
    "  FROM base WHERE found_sale_id IS NOT NULL AND event_id IS NULL;" "  FROM base WHERE false;"

# ---- Controles de lo que sube el posnet (27) -----------------------------
F27=sql/27_controles_posnet.sql
mutate "caja distinta a la del token sin marcar" $F27 \
    " WHERE s.token_cash_register_id IS NOT NULL AND s.cash_register_id <> s.token_cash_register_id" " WHERE false"
mutate "venta de un turno de otra caja sin marcar" $F27 \
    " WHERE sh.cash_register_id <> s.cash_register_id" " WHERE false"
mutate "turno de otra caja sin marcar" $F27 \
    " WHERE sh.token_cash_register_id IS NOT NULL AND sh.cash_register_id <> sh.token_cash_register_id" " WHERE false"
mutate "costo falso sin marcar" $F27 \
    " WHERE si.catalog_unit_cost IS NOT NULL AND si.unit_cost <> si.catalog_unit_cost;" " WHERE false;"
mutate "el costo del catalogo lo decide quien inserta" $F27 \
    "    NEW.catalog_unit_cost := (SELECT p.cost" \
    "    IF NEW.catalog_unit_cost IS NOT NULL THEN RETURN NEW; END IF;\n    NEW.catalog_unit_cost := (SELECT p.cost"
mutate "sustitucion: el costo del entregado lo dice la barra" $F27 \
    "        NEW.substitute_unit_cost    := v_sub.cost;" ""
mutate "sustitucion: sin precio de barra" $F27 \
    "SELECT p.name, p.cost, COALESCE(lp.price, p.price) AS price INTO v_sub" "SELECT p.name, p.cost, p.price AS price INTO v_sub"

F28=sql/28_recargas_barra.sql
mutate "recarga desde la barra sin mover el stock" $F28 \
    "    INSERT INTO public.inventory_movements\n        (club_id, location_id, product_id, movement_type, quantity, note," \
    "    RETURN NULL;\n    INSERT INTO public.inventory_movements\n        (club_id, location_id, product_id, movement_type, quantity, note,"
mutate "recarga desde la barra sin firmar por el bartender" $F28 \
    "         'user', NEW.user_id, NEW.occurred_at, NEW.id),\n" "         NULL, NULL, NEW.occurred_at, NEW.id),\n"
mutate "devolucion que mueve al reves" $F28 \
    "        v_desde := NEW.location_id; v_hacia := NEW.storage_location_id;" \
    "        v_desde := NEW.storage_location_id; v_hacia := NEW.location_id;"
mutate "recarga en algo que no es una barra" $F28 \
    "WHERE l.id = NEW.location_id AND l.club_id = NEW.club_id AND l.kind = 'bar') THEN" \
    "WHERE l.id = NEW.location_id AND l.club_id = NEW.club_id) THEN"
mutate "recarga de un combo" $F28 \
    "WHERE p.id = NEW.product_id AND p.club_id = NEW.club_id AND p.kind = 'combo') THEN" "WHERE false) THEN"
mutate "el saldo del origen lo decide el aparato" $F28 \
    "    NEW.source_balance := COALESCE(" \
    "    IF NEW.source_balance IS NOT NULL THEN RETURN NEW; END IF;\n    NEW.source_balance := COALESCE("
mutate "deposito insuficiente sin marcar" $F28 " WHERE t.source_balance < t.quantity" " WHERE false"
mutate "recarga fuera de noche sin marcar" $F28 " WHERE t.night_id IS NULL;" " WHERE false;"
mutate "la noche del escaneo la decide el aparato" $F28 \
    "    -- Siempre lo pone la base: lo que mande quien inserta se ignora.\n    NEW.night_id :=" \
    "    IF NEW.night_id IS NOT NULL THEN RETURN NEW; END IF;\n    NEW.night_id :="
mutate "la recarga queda en una noche que no es la abierta" $F28 \
    "                      ORDER BY n.started_at DESC LIMIT 1);\n\n    v_origen" \
    "                      ORDER BY n.started_at DESC LIMIT 1);\n    NEW.night_id := 'f0000000-0000-0000-0000-000000000001';\n\n    v_origen"
mutate "recargas de barra que se pueden modificar" $F28 \
    "    BEFORE UPDATE OR DELETE ON public.bar_stock_transfers\n    FOR EACH ROW" \
    "    AFTER INSERT ON public.bar_stock_transfers\n    FOR EACH ROW WHEN (false)"
mutate "el panel inserta recargas de barra" $F28 \
    "GRANT SELECT ON public.bar_stock_transfers TO authenticated;" \
    "GRANT SELECT, INSERT ON public.bar_stock_transfers TO authenticated;\nCREATE POLICY bar_stock_transfers_insert ON public.bar_stock_transfers FOR INSERT TO authenticated WITH CHECK (true);"

# ---- Caja online con Mercado Pago (archivo 29) ------------------------
# Las funciones que reemplaza el archivo 33 se mutan ahi (F33).
F33=sql/33_caja_online_rrpp.sql
F34=sql/34_caja_online_rrpp_impuestos.sql
F29=sql/29_caja_online.sql
F32=sql/32_mp_solo_administrador.sql
mutate "caja online con PIN" $F38 \
    "(role IN ('cashier_online', 'cashier_online_rrpp') AND email IS NOT NULL AND username IS NULL AND pin_hash IS NULL)" \
    "(role IN ('cashier_online', 'cashier_online_rrpp') AND email IS NOT NULL)"
mutate "el rol de la caja online cambia" $F38 \
    "       AND OLD.role IS DISTINCT FROM NEW.role THEN" "       AND false THEN"
mutate "caja online inactiva cobra" $F33 \
    "       AND u.active\n       AND u.deleted_at IS NULL;\n\$\$;" "       AND u.deleted_at IS NULL;\n\$\$;"
mutate "los secretos de la cuenta vieja quedan en Vault" $F32 \
    "        UPDATE public.mp_accounts SET active = false, retired_at = now() WHERE id = v_old;\n        DELETE FROM vault.secrets s\n         WHERE s.name IN ('onticket_mp_token:' || v_old::text, 'onticket_mp_webhook:' || v_old::text);\n    END IF;\n\n    INSERT" \
    "        UPDATE public.mp_accounts SET active = false, retired_at = now() WHERE id = v_old;\n    END IF;\n\n    INSERT"
mutate "el Access Token en la auditoria" $F32 \
    "                               'live_mode', p_live_mode, 'replaces', v_old));" \
    "                               'live_mode', p_live_mode, 'replaces', v_old, 'token', p_access_token));"
mutate "token de prueba guardado como produccion" $F32 \
    "    IF p_live_mode AND p_access_token LIKE 'TEST-%' THEN" "    IF false THEN"
mutate "la cuenta de Mercado Pago se modifica" $F29 \
    "    IF NOT OLD.active OR NEW.active\n       OR" "    IF false\n       AND"
mutate "el panel lee las credenciales de Mercado Pago" $F29 \
    "GRANT EXECUTE ON FUNCTION private.mp_credentials_for(uuid) TO service_role;" \
    "GRANT EXECUTE ON FUNCTION private.mp_credentials_for(uuid) TO service_role, authenticated;"
mutate "la caja online cobra el precio general y no el de su barra" $F29 \
    "p.cost, COALESCE(plp.price, p.price) AS unit_price" "p.cost, p.price AS unit_price"
mutate "la caja online no aplica promociones" $F29 "         WHERE x.discount > 0\n" "         WHERE false\n"
mutate "promocion de otra barra en la caja online" $F29 \
    "               AND (NOT EXISTS (SELECT 1 FROM public.promotion_locations pl WHERE pl.promotion_id = pm.id)" \
    "               AND (true"
mutate "la caja online vende un producto inactivo" $F29 \
    "ON p.id = q.product_id AND p.club_id = p_club_id AND p.active AND p.deleted_at IS NULL" \
    "ON p.id = q.product_id AND p.club_id = p_club_id AND p.deleted_at IS NULL"
mutate "impuesto de la caja online sin proporcion" $F29 \
    "ELSE 0 END) / p_total, 1), 6)" "ELSE 0 END) / p_total * 0 + 1, 1), 6)"
mutate "la caja online vende sin noche" $F34 \
    "    IF v_night IS NULL THEN\n        RAISE EXCEPTION 'No hay una noche iniciada" \
    "    IF false THEN\n        RAISE EXCEPTION 'No hay una noche iniciada"
mutate "otra caja online reusa un cobro ajeno" $F34 \
    "        IF ch.club_id <> who.club_id OR ch.cashier_user_id <> who.user_id THEN" "        IF false THEN"
mutate "dos cobros pendientes en la misma caja" $F34 \
    "    IF EXISTS (SELECT 1 FROM public.online_charges c\n                WHERE c.cash_register_id = who.cash_register_id AND c.status = 'pending') THEN" "    IF false THEN"
mutate "cobro con Mercado Pago sin caja de Mercado Pago" $F34 \
    "        IF who.mp_external_pos_id IS NULL THEN" "        IF false THEN"
mutate "un monto distinto crea la venta" $F29 \
    "        IF p_paid_amount IS DISTINCT FROM ch.mp_amount THEN" "        IF false THEN"
mutate "una orden ajena se aplica al cobro" $F29 \
    "    IF ch.mp_order_id IS NOT NULL AND ch.mp_order_id <> p_mp_order_id THEN\n        RAISE EXCEPTION 'La orden no es la del cobro'" \
    "    IF false THEN\n        RAISE EXCEPTION 'La orden no es la del cobro'"
mutate "el cobro de otro club se aplica" $F29 \
    "    SELECT * INTO ch FROM public.online_charges c WHERE c.id = p_id AND c.club_id = p_club_id FOR UPDATE;\n    IF ch.id IS NULL THEN\n        RAISE EXCEPTION 'El cobro no existe en este club'" \
    "    SELECT * INTO ch FROM public.online_charges c WHERE c.id = p_id FOR UPDATE;\n    IF ch.id IS NULL THEN\n        RAISE EXCEPTION 'El cobro no existe en este club'"
mutate "pago tardio sin marcar" $F29 "late_payment = (c.status <> 'pending')" "late_payment = false"
mutate "pago tardio que se pierde" $F38 \
    "            OR (OLD.status IN ('canceled', 'expired') AND NEW.status = 'approved')) THEN" ") THEN"
mutate "la venta de la caja online no queda entregada" $F38 \
    "        INSERT INTO public.sale_status_events (id, club_id, sale_id, event_type, scanned_by_user_id, occurred_at)\n        VALUES (ch.id, ch.club_id, ch.id, 'delivered', ch.cashier_user_id, now());" ""
mutate "la venta de la caja online sin impuestos" $F38 \
    "    FOR t IN SELECT * FROM jsonb_array_elements(ch.taxes) LOOP" "    FOR t IN SELECT * FROM jsonb_array_elements('[]'::jsonb) LOOP"
mutate "confirmar dos veces vuelve a aplicar el cobro" $F29 \
    "        IF ch.status = 'approved' THEN" "        IF false THEN"
mutate "lo cotizado de un cobro cambia" $F38 \
    "    IF (to_jsonb(NEW) - c_mutable) <> (to_jsonb(OLD) - c_mutable) THEN" "    IF false THEN"
mutate "el panel crea cobros" $F29 \
    "    TO authenticated;\n\nREVOKE EXECUTE ON FUNCTION private.users_online_role_fixed()" \
    "    TO authenticated;\nGRANT INSERT ON public.online_charges TO authenticated;\nCREATE POLICY online_charges_insert ON public.online_charges FOR INSERT TO authenticated WITH CHECK (true);\n\nREVOKE EXECUTE ON FUNCTION private.users_online_role_fixed()"

F30=sql/30_caja_online_stock.sql
mutate "la caja online vende sin stock en la barra" $F34 \
    "     WHERE pe.qty > s.available" "     WHERE false"
mutate "lo pendiente de otra caja no se reserva" $F30 \
    "           AND c.status = 'pending' AND c.expires_at >= now()" "           AND false"
mutate "la caja online cuenta el deposito" $F30 \
    "                 ON b.product_id = p.id AND b.location_id = p_location_id AND b.club_id = p_club_id" \
    "                 ON b.product_id = p.id AND b.club_id = p_club_id"
mutate "el combo no mira sus productos" $F30 \
    "    SELECT p.id, GREATEST(COALESCE(min(floor(s.available::numeric / ci.quantity)), 0), 0)::integer" \
    "    SELECT p.id, 1000"
mutate "el disponible queda negativo" $F30 \
    "    SELECT s.product_id, GREATEST(s.available, 0)::integer FROM simples s" \
    "    SELECT s.product_id, s.available::integer FROM simples s"
mutate "mercado pago no figura en el resumen de la noche" $F38 \
    "           COALESCE(sum(sp.amount) FILTER (WHERE sp.method = 'mercadopago'), 0) AS mercadopago_sales" \
    "           0::numeric AS mercadopago_sales"

F31=sql/31_impuestos_por_metodo.sql
mutate "impuesto de un pago mixto no se reparte por metodo" $F31 \
    "                ELSE ROUND(r.tax_amount * r.paid / r.paid_taxed, 2) END AS parte" \
    "                ELSE r.tax_amount END AS parte"
mutate "impuesto en un metodo que no lo dispara" $F31 \
    "            AND p.method = ANY (string_to_array(t.applies_to_methods, ','))" \
    "            AND true"

mutate "un encargado conecta la cuenta de Mercado Pago" $F32     "    IF p_actor_type IS DISTINCT FROM 'platform_admin' OR NOT EXISTS ("     "    IF false AND NOT EXISTS ("
mutate "un administrador de otro club conecta la cuenta" $F32     "           AND pa.id = p_actor_id AND pa.active AND pa.deleted_at IS NULL"     "           AND pa.active AND pa.deleted_at IS NULL"

# ---- Caja online RRPP (archivo 33) -----------------------------------
mutate "una caja online comun da free o descuentos" $F34 \
    "        IF NOT who.is_rrpp THEN" "        IF false THEN"
mutate "beneficio RRPP sin motivo" $F34 \
    "        IF p_rrpp_reason IS NULL OR length(btrim(p_rrpp_reason)) NOT BETWEEN 1 AND 200 THEN" "        IF false THEN"
mutate "el descuento RRPP deja una linea bajo el costo" $F33 \
    "            IF v_line < v_q[i] * v_cost[i] THEN" "            IF false THEN"
mutate "precio fijo menor que el costo" $F33 \
    "        IF p_value * 100 < v_costs THEN" "        IF false THEN"
mutate "precio fijo mayor que el total" $F33 \
    "        IF p_value * 100 > v_list THEN" "        IF false THEN"
mutate "el precio fijo no se reparte por unidad" $F33 \
    "            v_line := v_q[i] * (v_price[i] - v_unit[i]);" "            v_line := v_q[i] * v_price[i] - v_unit[i];"
mutate "la caja online RRPP pasa el tope de la noche" $F34 \
    "            IF v_used + v_benefit > v_limit THEN" "            IF false THEN"
mutate "la venta de la caja online RRPP no se marca RRPP" $F33 \
    "u.role IN ('cashier_rrpp', 'cashier_online_rrpp')" "u.role = 'cashier_rrpp'"
mutate "el costo del free no se ve en Ventas" $F38 \
    "        SELECT sum(si.quantity * si.unit_cost) FILTER (WHERE si.rrpp_kind = 'free')          AS free_cost," \
    "        SELECT 0::numeric AS free_cost,"
# Archivo 34: la Caja online RRPP paga impuestos
mutate "un free paga el impuesto fijo" $F29     "         WHERE t.club_id = p_club_id AND t.active AND p_total > 0"     "         WHERE t.club_id = p_club_id AND t.active"
mutate "la caja online RRPP no paga impuestos" $F34 \
    "            private.online_taxes(who.club_id, v_total, v_cash, v_mp)," \
    "            CASE WHEN who.is_rrpp THEN '[]'::jsonb ELSE private.online_taxes(who.club_id, v_total, v_cash, v_mp) END,"
mutate "los impuestos de la caja online RRPP se marcan como error" $F36 \
    "       AND NOT EXISTS (SELECT 1 FROM public.online_charges oc" \
    "       AND true OR NOT EXISTS (SELECT 1 FROM public.online_charges oc"
mutate "caja online RRPP sin impuestos no se marca" $F36 \
    "            OR EXISTS (SELECT 1 FROM public.online_charges oc" \
    "            OR false AND EXISTS (SELECT 1 FROM public.online_charges oc"
mutate "la cotizacion RRPP abierta al panel" $F33 \
    "GRANT EXECUTE ON FUNCTION private.online_rrpp_quote(uuid, uuid, jsonb, text, numeric) TO service_role;" \
    "GRANT EXECUTE ON FUNCTION private.online_rrpp_quote(uuid, uuid, jsonb, text, numeric) TO service_role, authenticated;"

# ---- Dashboard de la noche (archivo 35) ------------------------------
F35=sql/35_dashboard.sql
mutate "dashboard: la venta de despues de parar entra en la noche" $F38 \
    "     WHERE NOT COALESCE(s.created_at_device > w.ended_at, false)\n       AND (w.cut_at IS NULL" \
    "     WHERE true\n       AND (w.cut_at IS NULL"
mutate "dashboard: sin corte a la misma altura" $F38 \
    "       AND (w.cut_at IS NULL OR s.created_at_device < w.cut_at)\n\$\$;" "\n\$\$;"
mutate "dashboard: la altura se mide con la noche equivocada" $F35 \
    "ELSE cur.anchor_at + (ref.until_at - ref.anchor_at) END" "ELSE cur.anchor_at + (cur.until_at - ref.anchor_at) END"
mutate "dashboard: compara contra una noche de otro club" $F35 \
    "WHERE r.id = p_cut_like_night_id AND r.club_id = p_club_id" "WHERE r.id = p_cut_like_night_id"
mutate "dashboard: neto sin restar impuestos" $F35 \
    "           vt.gross - vt.tax,\n           CASE WHEN vt.tickets" "           vt.gross,\n           CASE WHEN vt.tickets"
mutate "dashboard: efectivo esperado sin el cambio" $F35 \
    "           cambio.amount + efectivo.cash," "           efectivo.cash,"
mutate "dashboard: jornada por reloj sin la zona del club" $F35 \
    "ELSE ((((n.started_at AT TIME ZONE c.timezone)" "ELSE ((((n.started_at AT TIME ZONE 'UTC')"
mutate "dashboard: jornada de las noches = dia calendario" $F38 \
    "make_interval(hours => c.business_day_start_hour))::date\n               AS business_day" \
    "make_interval(hours => 0))::date\n               AS business_day"
mutate "dashboard: se pierden las franjas vacias" $F35 \
    "          FROM generate_series(v_first, v_last) AS g(idx)\n          LEFT JOIN v ON v.idx = g.idx" \
    "          FROM generate_series(v_first, v_last) AS g(idx)\n          JOIN v ON v.idx = g.idx"
mutate "dashboard: impuesto de un mixto en un metodo que no lo dispara" $F38 \
    "                    AND p.method = ANY (string_to_array(t.applies_to_methods, ','))\n                    AND p.amount > 0\n             WHERE t.club_id = p_club_id" \
    "                    AND p.amount > 0\n             WHERE t.club_id = p_club_id"
mutate "dashboard: recargas de antes de la noche" $F35 \
    "AND m.occurred_at >= w.started_at AND m.occurred_at <= w.until_at" "AND true"
mutate "dashboard: minutos de stock mal calculados" $F35 \
    "* 60.0 / vd.last_hour" "* 30.0 / vd.last_hour"
mutate "dashboard: indicadores que saltean RLS" $F35 \
    "LANGUAGE sql\nSTABLE\nSET search_path = ''\nAS \$\$\n    WITH w AS (\n        SELECT * FROM public.dashboard_night_window(p_club_id, p_night_id, p_cut_like_night_id, p_align)\n    ),\n    v AS" \
    "LANGUAGE sql\nSTABLE\nSECURITY DEFINER\nSET search_path = ''\nAS \$\$\n    WITH w AS (\n        SELECT * FROM public.dashboard_night_window(p_club_id, p_night_id, p_cut_like_night_id, p_align)\n    ),\n    v AS"
mutate "dashboard: noches sin security_invoker" $F38 \
    "CREATE OR REPLACE VIEW public.v_dashboard_nights\nWITH (security_invoker = true) AS" "CREATE OR REPLACE VIEW public.v_dashboard_nights AS"
mutate "dashboard: indicadores abiertos a anon" $F35 \
    "REVOKE EXECUTE ON FUNCTION public.dashboard_night_kpis(uuid, uuid, uuid, text) FROM PUBLIC, anon;" ""

# ---- Numero por club y fecha del metodo (archivo 36) -----------------
mutate "caja online numerada por caja" $F38 \
    "     WHERE s.club_id = ch.club_id\n       AND s.ticket_number LIKE 'OL-%'" \
    "     WHERE s.cash_register_id = ch.cash_register_id AND s.club_id = ch.club_id\n       AND s.ticket_number LIKE 'OL-%'"
mutate "caja online numerada entre clubs" $F38 \
    "     WHERE s.club_id = ch.club_id\n       AND s.ticket_number LIKE 'OL-%'" \
    "     WHERE s.ticket_number LIKE 'OL-%'"
mutate "el candado del numero es por caja" $F38 \
    "'online_ticket:' || ch.club_id::text" "'online_ticket:' || ch.cash_register_id::text"
mutate "venta anterior al metodo marcada sin impuestos" $F36 \
    "                          AND m.created_at  <= COALESCE(och.created_at, s.received_at))" ")"
mutate "sin impuestos por la hora del pago y no la del cobro" $F36 \
    "                          AND m.created_at  <= COALESCE(och.created_at, s.received_at))" \
    "                          AND m.created_at  <= s.received_at)"
mutate "el panel escribe la fecha del metodo" $F36 \
    "\nCOMMIT;\n" \
    "\nGRANT INSERT (created_at) ON public.tax_payment_methods TO authenticated;\nCOMMIT;\n"

# ---- Plano y mesas (archivo 37) ---------------------------------------
F37=sql/37_plano_y_mesas.sql
mutate "plano: el sector no mira si contiene al elemento" $F37 \
    "AND private.venue_point_in_polygon(NEW.x + NEW.width / 2, NEW.y + NEW.height / 2, s.points)" "AND true"
mutate "plano: guardar sin control de revision" $F37 \
    "IF v_floor.revision <> p_revision THEN" "IF false THEN"
mutate "plano: guardar el piso salteando la RLS" $F37 \
    "RETURNS integer\nLANGUAGE plpgsql\nSET search_path = ''" "RETURNS integer\nLANGUAGE plpgsql\nSECURITY DEFINER\nSET search_path = ''"
mutate "plano: sector con poligono invalido" $F37 \
    "IF NOT private.venue_polygon_ok(NEW.points) THEN" "IF false THEN"
mutate "plano: cambiar un sector no recalcula los elementos" $F37 \
    "UPDATE public.venue_items i SET sector_id = NULL\n     WHERE i.floor_id = NEW.floor_id" \
    "UPDATE public.venue_items i SET sector_id = NULL\n     WHERE false AND i.floor_id = NEW.floor_id"
mutate "plano: la mesa dada de baja no libera su numero" $F37 \
    "            NEW.table_number := NULL;\n            NEW.sector_id    := NULL;" "            NEW.sector_id    := NULL;"
mutate "plano: el piso dado de baja deja sus elementos" $F37 \
    "WHERE floor_id = NEW.id AND club_id = NEW.club_id AND deleted_at IS NULL;\n        UPDATE public.venue_sectors" \
    "WHERE false;\n        UPDATE public.venue_sectors"
mutate "plano: el panel escribe el sector" $F37 \
    "GRANT UPDATE (shape, x, y," "GRANT UPDATE (sector_id, shape, x, y,"
mutate "plano: otros clubs ven el plano" $F37 \
    "USING (club_id IN (SELECT private.visible_club_ids()))', t || '_select'" "USING (true)', t || '_select'"
mutate "mesas: dos ventas vigentes de la misma mesa" $F38 \
    "CREATE UNIQUE INDEX uq_table_bookings_one_active" "CREATE INDEX uq_table_bookings_one_active"
mutate "mesas: la venta se modifica en vez de cancelarse" $F38 \
    "IF (to_jsonb(NEW) - v_fixed) IS DISTINCT FROM (to_jsonb(OLD) - v_fixed) THEN" "IF false THEN"
mutate "mesas: cancelar sin motivo" $F38 \
    "IF NULLIF(btrim(NEW.cancel_reason), '') IS NULL THEN" "IF false THEN"
mutate "mesas: el panel vende mesas (escribe venta y noche)" $F38 \
    "GRANT INSERT (id, club_id, item_id, customer_name, customer_phone) ON public.table_bookings TO authenticated;" \
    "GRANT INSERT ON public.table_bookings TO authenticated;"
mutate "mesas: el inicio supera el precio" $F37 \
    "(consumption_amount > 0 AND price IS NOT NULL AND consumption_amount <= price)" "(consumption_amount > 0)"
mutate "mesas: quitar una mesa vendida en la noche" $F37 \
    "WHERE b.item_id = NEW.id AND b.club_id = NEW.club_id" "WHERE false AND b.item_id = NEW.id"
mutate "mesas: dar de baja un piso con mesas vendidas" $F37 \
    "WHERE i.floor_id = NEW.id AND b.cancelled_at IS NULL" "WHERE false"


# ---- Cajero Movil y Pedidos (archivo 38) -----------------------------
mutate "movil: mesa sin precio se vende" $F38 "        IF v_item.price IS NULL THEN" "        IF false THEN"
mutate "movil: la misma mesa se vende dos veces" $F38 \
    "            IF v_due <= 0 THEN" "            IF false THEN"
mutate "movil: una mesa cobrandose por QR se vende en otro celular" $F38 \
    "                      AND c.status = 'pending' AND c.expires_at >= now()) THEN\n            RAISE EXCEPTION 'La mesa % se esta cobrando" \
    "                      AND false) THEN\n            RAISE EXCEPTION 'La mesa % se esta cobrando"
mutate "movil: el saldo usado no se descuenta" $F38 \
    "(c.status = 'approved' OR (c.status = 'pending' AND c.expires_at >= now()))" "(c.status = 'pending' AND c.expires_at >= now())"
mutate "movil: el saldo supera el total del carrito" $F38 \
    "LEAST(COALESCE(private.table_credit_left(v_book.id, who.club_id), 0), v_total)" \
    "COALESCE(private.table_credit_left(v_book.id, who.club_id), 0)"
mutate "movil: el inicio vuelve a pagar impuestos" $F38 \
    "private.online_taxes(who.club_id, v_total, v_cash, v_mp)" "private.online_taxes(who.club_id, v_total, v_cash + v_credit, v_mp)"
mutate "movil: la parte del inicio sin pago" $F38 \
    "        VALUES (gen_random_uuid(), ch.club_id, ch.id, 'table_credit', ch.credit_amount);" "        PERFORM 1;"
mutate "movil: el pedido nace entregado" $F38 "    IF ch.kind = 'table' OR ch.table_booking_id IS NULL THEN" "    IF true THEN"
mutate "movil: la venta de mesa no crea la mesa" $F38 "    IF ch.kind = 'table' AND ch.table_booking_id IS NULL THEN" "    IF false THEN"
mutate "movil: el pago tardio vende dos veces la mesa" $F38 \
    "                CASE WHEN EXISTS (SELECT 1 FROM public.table_bookings b" "                CASE WHEN false AND EXISTS (SELECT 1 FROM public.table_bookings b"
mutate "movil: pedido de una mesa cancelada" $F38 \
    "AND b.cancelled_at IS NULL AND b.expired_at IS NULL;\n        IF v_book.id IS NULL" "AND b.expired_at IS NULL;\n        IF v_book.id IS NULL"
mutate "pedidos: entrega pedidos de otra barra" $F38 \
    "AND c.kind = 'products' AND c.table_booking_id IS NOT NULL AND c.location_id = who.location_id;" "AND c.kind = 'products' AND c.table_booking_id IS NOT NULL;"
mutate "pedidos: entrega ventas que no son pedidos" $F38 \
    "AND c.kind = 'products' AND c.table_booking_id IS NOT NULL AND c.location_id = who.location_id;" "AND c.location_id = who.location_id;"
mutate "pedidos: entregar dos veces" $F38 "    IF v_status = 'delivered' THEN\n        RETURN 'already';" "    IF false THEN\n        RETURN 'already';"
mutate "integridad: la venta de mesa es un error" $F38 "COALESCE(i.items_total, 0) + COALESCE(oc.total, 0)" "COALESCE(i.items_total, 0)"
mutate "resumen: el consumo de mesa cae en otros" $F38 \
    "sp.method NOT IN ('cash', 'pix', 'transfer', 'mercadopago', 'table_credit')" "sp.method NOT IN ('cash', 'pix', 'transfer', 'mercadopago')"
mutate "mesas: la mesa cancelada con cobro no se marca" $F38 \
    "     WHERE b.cancelled_at IS NOT NULL OR b.expired_at IS NOT NULL" "     WHERE b.expired_at IS NOT NULL"
mutate "movil: Ventas no ve lo pagado con el inicio" $F38 \
    "sum(x.amount) FILTER (WHERE x.method = 'table_credit') AS table_credit_amount" \
    "NULL::numeric AS table_credit_amount"
mutate "vuelto: se cambia despues de guardado" $F38 \
    "    IF OLD.cash_tendered IS NOT NULL AND NEW.cash_tendered IS DISTINCT FROM OLD.cash_tendered THEN" \
    "    IF false THEN"
mutate "vuelto: un reintento lo pisa" $F38 \
    "    IF ch.cash_tendered IS NOT NULL THEN\n        RETURN;" \
    "    IF false THEN\n        RETURN;"
mutate "vuelto: lo guarda otra persona" $F38 \
    "     WHERE c.id = p_id AND u.auth_user_id = p_auth_user_id" \
    "     WHERE c.id = p_id"
mutate "vuelto: Ventas no lo muestra" $F38 \
    "       (oc.cash_tendered - oc.cash_amount)::numeric(12,2) AS cash_change" \
    "       NULL::numeric(12,2) AS cash_change"
mutate "movil: el panel cobra como Cajero Movil" $F38 \
    "    private.table_bookings_on_night()\nTO service_role;" "    private.table_bookings_on_night()\nTO service_role, authenticated;"
mutate "movil: dos QR en la misma caja de Mercado Pago" $F38 \
    "                      AND c.status = 'pending' AND c.mp_amount > 0) THEN" "                      AND false) THEN"
mutate "dashboard: el consumo de mesa se suma dos veces" $F38 \
    "s.total - COALESCE(cr.amount, 0), COALESCE(t.amount, 0)," "s.total, COALESCE(t.amount, 0),"
mutate "dashboard: el consumo de mesa figura como metodo" $F38 \
    "AND sp.method <> 'table_credit'   -- consumo de mesa: ya cobrado con la mesa (archivo 38)" "AND true"
mutate "dashboard: impuesto por producto sobre el total sin el consumo" $F38 \
    "THEN ROUND(v.tax_total * si.line_total / sum(si.line_total) OVER (PARTITION BY si.sale_id), 2)" \
    "THEN ROUND(v.tax_total * si.line_total / NULLIF(v.total, 0), 2)"
mutate "dashboard: la lista de noches suma el consumo de mesa" $F38 \
    "AND sp.method = 'table_credit'), 0)) AS gross_total," "AND false), 0)) AS gross_total,"

mutate "reservas: al iniciar la noche las ventas de antes no la toman" $F38 \
    "        UPDATE public.sales s
           SET night_id = NEW.id" \n    "        UPDATE public.sales s
           SET night_id = s.night_id"

mutate "reservas: al iniciar la noche las reservas de antes no la toman" $F38 \
    "         WHERE b.club_id = NEW.club_id AND b.night_id IS NULL;" \
    "         WHERE b.club_id = NEW.club_id AND false;"

mutate "reservas: al parar la noche no vence la senada" $F38 \
    "           AND private.table_booking_paid(b.id, b.club_id) < b.price;" \
    "           AND private.table_booking_paid(b.id, b.club_id) <= 0;"

mutate "reservas: el inicio se usa con la mesa senada" $F38 \
    "       AND private.table_booking_paid(b.id, b.club_id) >= b.price;" \
    "       AND true;"

mutate "reservas: el Cajero Movil cancela una mesa con plata" $F38 \
    "    IF private.table_booking_paid(b.id, b.club_id) > 0
       OR EXISTS" \n    "    IF false
       OR EXISTS"

mutate "reservas: la sena supera lo que falta" $F38 \
    "(p_table_amount <= 0 OR p_table_amount > v_due OR" \
    "(p_table_amount <= 0 OR false OR"

mutate "reservas: el resto crea otra reserva" $F38 \
    "    IF ch.kind = 'table' AND ch.table_booking_id IS NULL THEN" \
    "    IF ch.kind = 'table' THEN"

mutate "reservas: el pago de una mesa va a Pedidos" $F38 \
    "    IF ch.kind = 'table' OR ch.table_booking_id IS NULL THEN" \
    "    IF ch.table_booking_id IS NULL THEN"

mutate "reservas: la noche de cualquier venta cambia" $F38 \
    "       AND NOT (OLD.night_id IS NULL
                AND EXISTS (SELECT 1 FROM public.online_charges c" \n    "       AND NOT (true
                OR EXISTS (SELECT 1 FROM public.online_charges c"

mutate "reservas: la noche de cualquier cobro cambia" $F38 \
    "    IF NEW.night_id IS DISTINCT FROM OLD.night_id
       AND NOT (OLD.night_id IS NULL AND OLD.kind = 'table'" \n    "    IF false
       AND NOT (OLD.night_id IS NULL AND OLD.kind = 'table'"

mutate "reservas: dos reservas vigentes de la misma mesa" $F38 \
    "                      AND b.night_id IS NOT DISTINCT FROM NEW.night_id) THEN" \
    "                      AND false) THEN"

mutate "reservas: reserva sin cliente" $F38 \
    "        IF NEW.customer_name IS NULL THEN
            RAISE EXCEPTION 'Para reservar" \n    "        IF false THEN
            RAISE EXCEPTION 'Para reservar"

mutate "reservas: una reserva vence a mano con la noche abierta" $F38 \
    "                               WHERE n.id = OLD.night_id AND n.club_id = OLD.club_id AND n.ended_at IS NOT NULL) THEN" \
    "                               WHERE false) THEN"

mutate "reservas: la mesa senada figura reservada" $F38 \
    "WHEN m.b_paid > 0 THEN 'deposit'" \
    "WHEN m.b_paid > 0 THEN 'reserved'"

mutate "reservas: la sena vencida no queda para devolver" $F38 \
    "     WHERE b.cancelled_at IS NOT NULL OR b.expired_at IS NOT NULL" \
    "     WHERE b.cancelled_at IS NOT NULL"

mutate "reservas: pedidos sin noche" $F38 \
    "    IF v_night IS NULL AND p_table_item_id IS NULL THEN" \
    "    IF false THEN"

mutate "reservas: el resto no toma el cliente de la reserva" $F38 \
    "                 WHEN v_res.id IS NOT NULL THEN v_res.customer_name END," \
    "                 END,"

mutate "reservas: la reserva del panel no firma quien la hizo" $F38 \
    "            NEW.created_by_type := v_actor_type;
            NEW.created_by_id   := v_actor_id;
        ELSIF" \n    "            NEW.created_by_type := 'user';
            NEW.created_by_id   := v_actor_id;
        ELSIF"

mutate "reservas: el historial no registra la reserva vencida" $F38 \
    "        v_action := 'table_booking.expired';" \
    "        RETURN NULL;"

echo "== Parte $PARTE: $RUN de $IDX mutaciones evaluadas =="
if [ "$ENV_ERRORS" -ne 0 ]; then
    echo "== $ENV_ERRORS mutacion(es) sin evaluar por un problema de entorno: volver a correr =="
    exit 2
fi
if [ "$MISSED" -ne 0 ]; then
    echo "== $MISSED mutacion(es) sin detectar o invalidas: faltan pruebas =="
    exit 1
fi
echo "== Todas las mutaciones fueron detectadas =="
