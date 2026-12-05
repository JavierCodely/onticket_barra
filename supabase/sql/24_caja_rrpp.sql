-- =====================================================================
-- ONTICKET - 24: CAJA RRPP (rol cashier_rrpp)
-- Requiere: 01 a 23
--
-- Decision del duenio del proyecto (2026-11-16), reglas 37 a 41 de
-- CLAUDE.md:
--   * cashier_rrpp es un rol del posnet (usuario + PIN, como el cajero) y
--     se asigna a una CAJA activa, como el cajero.
--   * sales.is_rrpp: FOTO de que la venta la hizo un cajaRRPP. La calcula
--     el SERVIDOR al insertar, desde users.role del cajero (lo que mande
--     el posnet se ignora: no se puede falsear). No cambia despues aunque
--     la persona cambie de rol (la venta es inmutable, archivo 06).
--   * Sin impuestos: una venta RRPP no lleva filas en sale_taxes. Si
--     llegan no se rechazan (regla 15): aparecen en v_rrpp_issues.
--   * Descuento por linea en sale_items (rrpp_kind, rrpp_value,
--     rrpp_reason), con el monto en discount_amount (el mismo de las
--     promociones; una linea tiene promocion O rrpp, nunca los dos):
--       percentage  rrpp_value = % (0 < v <= 100)
--                   discount_amount = ROUND(quantity * unit_price * v / 100, 2)
--       fixed       rrpp_value = monto POR UNIDAD (> 0), como la promocion
--                   discount_amount = quantity * LEAST(v, unit_price)
--       free        rrpp_value NULL; discount_amount = quantity * unit_price
--                   (line_total = 0; margen = -costo)
--     line_total = quantity * unit_price - discount_amount (sin cambios).
--     Motivo obligatorio (CHECK). Lo cobrado no baja del costo en
--     percentage/fixed: si baja, NO se rechaza (regla 15), se marca.
--   * Tope por noche: club_settings.rrpp_night_limit (NULL = sin tope),
--     por cajaRRPP y noche. Cuenta descuentos (percentage + fixed) mas el
--     COSTO de los frees (quantity * unit_cost, la foto de la venta). El
--     posnet lo controla (club_settings baja por PowerSync); el servidor
--     no rechaza y marca el exceso. El reporte usa el tope VIGENTE del
--     club (cambiarlo queda auditado).
--
-- Cambio de rol: cashier <-> cashier_rrpp conserva la caja asignada (los
-- dos trabajan en una caja); pasar a bartender o a club_admin la quita.
--
-- Reportes (siempre por club):
--   v_rrpp_night_totals  por noche y cajaRRPP: ventas, cobrado, descuentos,
--                        frees (unidades, costo, valor de lista), beneficio
--                        total, tope, exceso.
--   v_rrpp_daily_totals  lo mismo por jornada (sin tope: es por noche).
--   v_rrpp_issues        control: descuento bajo costo, monto mal
--                        calculado, rrpp en venta que no es RRPP,
--                        impuestos en venta RRPP, tope superado, venta
--                        comun sin impuestos (missing_taxes) y venta RRPP
--                        de un cajero inactivo (inactive_cashier).
--   v_sale_item_financials y v_club_daily_stats separan rrpp_discount y
--   rrpp_free_cost de promotion_discount (columnas nuevas al final).
-- =====================================================================
BEGIN;

-- =====================================================================
-- A) USERS: rol nuevo con login de posnet (usuario + PIN)
-- =====================================================================
ALTER TABLE public.users DROP CONSTRAINT users_role_check;
ALTER TABLE public.users ADD CONSTRAINT users_role_check
    CHECK (role IN ('club_admin', 'cashier', 'cashier_rrpp', 'bartender'));
ALTER TABLE public.users DROP CONSTRAINT users_login_check;
ALTER TABLE public.users ADD CONSTRAINT users_login_check CHECK (
    (role = 'club_admin' AND email IS NOT NULL)
    OR
    (role IN ('cashier', 'cashier_rrpp', 'bartender') AND username IS NOT NULL AND pin_hash IS NOT NULL)
);
COMMENT ON COLUMN public.users.role IS
    'club_admin (panel), cashier, cashier_rrpp (cajaRRPP: sin impuestos, descuentos y free con motivo) o bartender (posnet).';


-- =====================================================================
-- B) ASIGNACION: el cajaRRPP va a una caja, como el cajero
--    (reemplaza las funciones del archivo 15)
-- =====================================================================
CREATE OR REPLACE FUNCTION private.staff_assignment_check()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_role text;
BEGIN
    SELECT u.role INTO v_role
      FROM public.users u
     WHERE u.id = NEW.user_id AND u.club_id = NEW.club_id AND u.deleted_at IS NULL;

    IF v_role IS NULL THEN
        RAISE EXCEPTION 'La persona no existe en este club' USING ERRCODE = 'check_violation';
    END IF;

    IF v_role IN ('cashier', 'cashier_rrpp') THEN
        IF NEW.cash_register_id IS NULL THEN
            RAISE EXCEPTION 'A un cajero se le asigna una caja' USING ERRCODE = 'check_violation';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.cash_registers r
                        WHERE r.id = NEW.cash_register_id AND r.club_id = NEW.club_id
                          AND r.active AND r.deleted_at IS NULL) THEN
            RAISE EXCEPTION 'La caja no esta activa' USING ERRCODE = 'check_violation';
        END IF;
    ELSIF v_role = 'bartender' THEN
        IF NEW.location_id IS NULL THEN
            RAISE EXCEPTION 'A la barra se le asigna una barra' USING ERRCODE = 'check_violation';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.inventory_locations l
                        WHERE l.id = NEW.location_id AND l.club_id = NEW.club_id
                          AND l.kind = 'bar' AND l.active AND l.deleted_at IS NULL) THEN
            RAISE EXCEPTION 'La ubicacion no es una barra activa' USING ERRCODE = 'check_violation';
        END IF;
    ELSE
        RAISE EXCEPTION 'El encargado no se asigna a una caja ni a una barra' USING ERRCODE = 'check_violation';
    END IF;

    RETURN NEW;
END;
$$;

-- Si cambia el rol, la asignacion se borra solo si ya no corresponde:
-- cashier <-> cashier_rrpp siguen en su caja.
CREATE OR REPLACE FUNCTION private.users_role_change_assignment()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_old_target text;
    v_new_target text;
BEGIN
    v_old_target := CASE WHEN OLD.role IN ('cashier', 'cashier_rrpp') THEN 'register'
                         WHEN OLD.role = 'bartender' THEN 'bar' END;
    v_new_target := CASE WHEN NEW.role IN ('cashier', 'cashier_rrpp') THEN 'register'
                         WHEN NEW.role = 'bartender' THEN 'bar' END;
    IF v_new_target IS NULL OR v_new_target IS DISTINCT FROM v_old_target THEN
        DELETE FROM public.staff_assignments a WHERE a.user_id = NEW.id AND a.club_id = NEW.club_id;
    END IF;
    RETURN NULL;
END;
$$;


-- =====================================================================
-- C) SALES.IS_RRPP  (foto calculada por el servidor)
-- =====================================================================
ALTER TABLE public.sales ADD COLUMN is_rrpp boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.sales.is_rrpp IS
    'Foto: la vendio un cajaRRPP (rol del cajero al recibir la venta). La pone el servidor; no cambia.';

-- El sello usa el rol del cajero AL RECIBIR la venta (no el del momento
-- en que el posnet la hizo): si cambio en el medio, vale el nuevo.
-- IMPORTANTE para pos-upload: cashier_user_id y club_id se toman del JWT
-- del posnet, NUNCA del cuerpo del pedido. Si no, un posnet adulterado
-- podria atribuir la venta a un cajaRRPP (sin impuestos, con descuentos)
-- o a otra persona.
CREATE OR REPLACE FUNCTION private.sale_stamp_rrpp()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.is_rrpp := COALESCE((SELECT u.role = 'cashier_rrpp'
                               FROM public.users u
                              WHERE u.id = NEW.cashier_user_id AND u.club_id = NEW.club_id), false);
    RETURN NEW;
END;
$$;
CREATE TRIGGER trg_sales_stamp_rrpp
    BEFORE INSERT ON public.sales
    FOR EACH ROW EXECUTE FUNCTION private.sale_stamp_rrpp();

-- Los reportes y controles RRPP leen solo las ventas RRPP.
CREATE INDEX idx_sales_rrpp ON public.sales (club_id, night_id, cashier_user_id) WHERE is_rrpp;


-- =====================================================================
-- D) SALE_ITEMS: descuento o free RRPP por linea
-- =====================================================================
ALTER TABLE public.sale_items
    ADD COLUMN rrpp_kind   text,
    ADD COLUMN rrpp_value  numeric(12,2),
    ADD COLUMN rrpp_reason text;
COMMENT ON COLUMN public.sale_items.rrpp_kind IS
    'Descuento RRPP de la linea: percentage, fixed (por unidad) o free. NULL = sin descuento RRPP.';
COMMENT ON COLUMN public.sale_items.rrpp_value IS
    'percentage: % (0 < v <= 100). fixed: monto por unidad (> 0). free: NULL.';
COMMENT ON COLUMN public.sale_items.rrpp_reason IS 'Motivo del descuento o free RRPP (obligatorio).';
COMMENT ON COLUMN public.sale_items.discount_amount IS
    'Descuento de la linea (promocion o RRPP). line_total = quantity * unit_price - discount_amount.';

-- Descuento con promocion O con rrpp, nunca los dos; sin ninguno, 0.
ALTER TABLE public.sale_items DROP CONSTRAINT sale_items_discount_check;
ALTER TABLE public.sale_items
    ADD CONSTRAINT sale_items_discount_check CHECK (
        discount_amount >= 0
        AND discount_amount <= quantity * unit_price
        AND (promotion_id IS NOT NULL OR rrpp_kind IS NOT NULL OR discount_amount = 0)
        AND NOT (promotion_id IS NOT NULL AND rrpp_kind IS NOT NULL)
        AND ((promotion_id IS NULL) = (promotion_name IS NULL))),
    -- Estructura del descuento RRPP (lo que no depende del posnet).
    ADD CONSTRAINT sale_items_rrpp_check CHECK (
        rrpp_kind IS NULL AND rrpp_value IS NULL
        OR rrpp_kind = 'percentage' AND rrpp_value > 0 AND rrpp_value <= 100
        OR rrpp_kind = 'fixed'      AND rrpp_value > 0
        OR rrpp_kind = 'free'       AND rrpp_value IS NULL AND discount_amount = quantity * unit_price),
    -- Motivo obligatorio y no vacio.
    ADD CONSTRAINT sale_items_rrpp_reason_check CHECK (
        (rrpp_kind IS NULL) = (rrpp_reason IS NULL)
        AND (rrpp_reason IS NULL OR length(btrim(rrpp_reason)) BETWEEN 1 AND 200));

-- Las lineas con descuento o free RRPP (para reportes y controles).
CREATE INDEX idx_sale_items_rrpp ON public.sale_items (sale_id, club_id) WHERE rrpp_kind IS NOT NULL;


-- =====================================================================
-- E) CLUB_SETTINGS: tope por noche (NULL = sin tope)
-- =====================================================================
ALTER TABLE public.club_settings
    ADD COLUMN rrpp_night_limit numeric(12,2),
    ADD CONSTRAINT club_settings_rrpp_night_limit_check
        CHECK (rrpp_night_limit IS NULL OR rrpp_night_limit >= 0);
COMMENT ON COLUMN public.club_settings.rrpp_night_limit IS
    'Tope por cajaRRPP y noche: descuentos + costo de los frees. NULL = sin tope. No rechaza ventas: marca el exceso.';

-- Auditoria (reemplaza la del archivo 20): paleta y tope, con antes y despues.
CREATE OR REPLACE FUNCTION private.club_settings_audit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_actor_type text;
    v_actor_id   uuid;
    v_details    jsonb := '{}'::jsonb;
BEGIN
    IF NEW.palette IS DISTINCT FROM OLD.palette THEN
        v_details := v_details || jsonb_build_object('palette',
            jsonb_build_object('from', OLD.palette, 'to', NEW.palette));
    END IF;
    IF NEW.rrpp_night_limit IS DISTINCT FROM OLD.rrpp_night_limit THEN
        v_details := v_details || jsonb_build_object('rrpp_night_limit',
            jsonb_build_object('from', OLD.rrpp_night_limit, 'to', NEW.rrpp_night_limit));
    END IF;
    IF v_details = '{}'::jsonb THEN
        RETURN NULL;
    END IF;
    SELECT a.actor_type, a.actor_id INTO v_actor_type, v_actor_id FROM private.current_actor() a;
    IF v_actor_id IS NULL THEN
        RETURN NULL;
    END IF;
    INSERT INTO public.audit_log (club_id, actor_type, actor_id, action, entity_type, entity_id, details)
    VALUES (NEW.club_id, v_actor_type, v_actor_id, 'club_settings.updated', 'club', NEW.club_id, v_details);
    RETURN NULL;
END;
$$;


-- =====================================================================
-- F) REPORTES (columnas nuevas al final; las anteriores no cambian)
-- =====================================================================

-- F1) Finanzas por item: promotion_discount solo cuenta promociones;
--     rrpp_discount (percentage + fixed) y rrpp_free_cost (costo de lo
--     regalado) van aparte. Un free tiene revenue 0 y margen -costo.
CREATE OR REPLACE VIEW public.v_sale_item_financials
WITH (security_invoker = true) AS
SELECT
    si.id                       AS sale_item_id,
    si.club_id,
    si.sale_id,
    s.ticket_number,
    s.created_at_device         AS sold_at,
    ((s.created_at_device AT TIME ZONE c.timezone)
        - make_interval(hours => c.business_day_start_hour))::date AS business_day,
    si.product_id               AS sold_product_id,
    si.product_name             AS sold_product_name,
    si.quantity,
    si.unit_price,
    si.unit_cost,
    COALESCE(sub.quantity, 0)   AS quantity_substituted,
    si.line_total               AS revenue,
    calc.cost_effective,
    calc.list_value_delivered,
    calc.list_value_delivered - si.quantity * si.unit_price      AS substitution_discount,
    si.line_total - calc.cost_effective                          AS gross_margin,
    calc.tax_total,
    si.line_total - calc.cost_effective - calc.tax_total         AS net_margin,
    si.promotion_id,
    si.promotion_name,
    (CASE WHEN si.promotion_id IS NOT NULL THEN si.discount_amount ELSE 0 END)::numeric(12,2) AS promotion_discount,
    s.is_rrpp,
    si.rrpp_kind,
    si.rrpp_value,
    si.rrpp_reason,
    (CASE WHEN si.rrpp_kind IN ('percentage', 'fixed') THEN si.discount_amount ELSE 0 END)::numeric(12,2) AS rrpp_discount,
    (CASE WHEN si.rrpp_kind = 'free' THEN si.quantity * si.unit_cost ELSE 0 END)::numeric(12,2) AS rrpp_free_cost,
    s.night_id,
    s.cashier_user_id
FROM public.sale_items si
JOIN public.sales s ON s.id = si.sale_id AND s.club_id = si.club_id
JOIN public.clubs c ON c.id = si.club_id
LEFT JOIN (
    SELECT x.sale_item_id,
           SUM(x.quantity)                            AS quantity,
           SUM(x.quantity * x.substitute_unit_cost)   AS cost,
           SUM(x.quantity * x.substitute_unit_price)  AS list_value
      FROM public.sale_item_substitutions x
     GROUP BY x.sale_item_id
) sub ON sub.sale_item_id = si.id
LEFT JOIN (
    SELECT t.sale_id, SUM(t.amount) AS amount
      FROM public.sale_taxes t
     GROUP BY t.sale_id
) tax ON tax.sale_id = si.sale_id
CROSS JOIN LATERAL (
    SELECT (si.quantity - COALESCE(sub.quantity, 0)) * si.unit_cost  + COALESCE(sub.cost, 0)       AS cost_effective,
           (si.quantity - COALESCE(sub.quantity, 0)) * si.unit_price + COALESCE(sub.list_value, 0) AS list_value_delivered,
           CASE WHEN s.total > 0
                THEN ROUND(COALESCE(tax.amount, 0) * si.line_total / s.total, 2)
                ELSE 0
           END                                                                                     AS tax_total
) calc;
COMMENT ON VIEW public.v_sale_item_financials IS
    'Finanzas por item vendido: ingreso, costo real, descuentos (sustitucion, promocion, RRPP y costo de frees), impuestos y margenes.';

-- F2) Por jornada, con los totales RRPP al final.
CREATE OR REPLACE VIEW public.v_club_daily_stats
WITH (security_invoker = true) AS
WITH items AS (
    SELECT f.club_id,
           f.business_day,
           COUNT(DISTINCT f.sale_id)     AS tickets,
           SUM(f.quantity)               AS units,
           SUM(f.revenue)                AS revenue,
           SUM(f.cost_effective)         AS cost,
           SUM(f.substitution_discount)  AS substitution_discount,
           SUM(f.gross_margin)           AS gross_margin,
           SUM(f.promotion_discount)     AS promotion_discount,
           SUM(f.rrpp_discount)          AS rrpp_discount,
           SUM(f.rrpp_free_cost)         AS rrpp_free_cost,
           SUM(CASE WHEN f.rrpp_kind = 'free' THEN f.quantity ELSE 0 END) AS rrpp_free_units
      FROM public.v_sale_item_financials f
     GROUP BY f.club_id, f.business_day
),
taxes AS (
    SELECT d.club_id, d.business_day, SUM(d.amount) AS amount
      FROM public.v_sale_taxes_detail d
     GROUP BY d.club_id, d.business_day
)
SELECT
    i.club_id,
    i.business_day,
    i.tickets,
    i.units,
    i.revenue,
    i.cost,
    i.substitution_discount,
    i.gross_margin,
    COALESCE(t.amount, 0)                    AS taxes,
    i.gross_margin - COALESCE(t.amount, 0)   AS net_margin,
    i.promotion_discount,
    i.rrpp_discount,
    i.rrpp_free_cost,
    i.rrpp_free_units
FROM items i
LEFT JOIN taxes t ON t.club_id = i.club_id AND t.business_day = i.business_day;
COMMENT ON VIEW public.v_club_daily_stats IS 'Totales por club y jornada. Siempre filtrar por club_id.';

-- F3) Lista de ventas del panel: se suma is_rrpp al final (archivo 12).
CREATE OR REPLACE VIEW public.v_sales_list
WITH (security_invoker = true) AS
SELECT s.id,
       s.club_id,
       s.night_id,
       s.ticket_number,
       s.total,
       s.status,
       s.created_at_device,
       s.received_at,
       s.delivered_at,
       s.cash_register_id,
       cr.name                                     AS cash_register_name,
       s.cashier_user_id,
       cu.full_name                                AS cashier_name,
       du.full_name                                AS delivered_by_name,
       COALESCE(p.methods, ARRAY[]::text[])        AS payment_methods,
       COALESCE(cardinality(p.methods), 0) > 1     AS is_mixed,
       COALESCE(p.cash_amount, 0)                  AS cash_amount,
       COALESCE(p.pix_amount, 0)                   AS pix_amount,
       COALESCE(p.transfer_amount, 0)              AS transfer_amount,
       COALESCE(p.paid_total, 0)                   AS paid_total,
       (s.night_id IS NULL OR COALESCE(s.created_at_device > n.ended_at, false)) AS outside_night,
       s.is_rrpp
  FROM public.sales s
  JOIN public.cash_registers cr ON cr.id = s.cash_register_id AND cr.club_id = s.club_id
  JOIN public.users cu          ON cu.id = s.cashier_user_id  AND cu.club_id = s.club_id
  LEFT JOIN public.users du     ON du.id = s.delivered_by_user_id AND du.club_id = s.club_id
  LEFT JOIN public.club_nights n ON n.id = s.night_id AND n.club_id = s.club_id
  LEFT JOIN LATERAL (
        SELECT array_agg(x.method ORDER BY x.sort_order)          AS methods,
               sum(x.amount) FILTER (WHERE x.method = 'cash')     AS cash_amount,
               sum(x.amount) FILTER (WHERE x.method = 'pix')      AS pix_amount,
               sum(x.amount) FILTER (WHERE x.method = 'transfer') AS transfer_amount,
               sum(x.amount)                                      AS paid_total
          FROM (SELECT sp.method, pm.sort_order, sum(sp.amount) AS amount
                  FROM public.sale_payments sp
                  JOIN public.payment_methods pm ON pm.code = sp.method
                 WHERE sp.sale_id = s.id AND sp.club_id = s.club_id
                 GROUP BY sp.method, pm.sort_order) x
       ) p ON true;
COMMENT ON VIEW public.v_sales_list IS
    'Ventas para el panel: cajero, caja, metodos, monto por metodo, retiro, si quedo fuera de noche y si es RRPP.';

-- F4) Totales RRPP por noche y cajaRRPP (solo ventas con is_rrpp; las
--     ventas sin noche no suman a ninguna: ver v_sales_outside_night).
--     total_benefit = descuentos + costo de los frees (lo que cuenta el tope).
--     Rendimiento: se filtran las ventas RRPP y sus lineas RRPP ANTES de
--     agrupar (indices parciales idx_sales_rrpp e idx_sale_items_rrpp).
CREATE VIEW public.v_rrpp_night_totals
WITH (security_invoker = true) AS
WITH rrpp_sales AS (
    SELECT s.id, s.club_id, s.night_id, s.cashier_user_id, s.total
      FROM public.sales s
     WHERE s.is_rrpp
       AND s.night_id IS NOT NULL
),
lines AS (
    SELECT si.sale_id,
           si.club_id,
           COUNT(*) FILTER (WHERE si.rrpp_kind IN ('percentage', 'fixed'))                     AS discount_lines,
           COALESCE(SUM(si.discount_amount) FILTER (WHERE si.rrpp_kind IN ('percentage', 'fixed')), 0) AS discount_amount,
           COALESCE(SUM(si.quantity) FILTER (WHERE si.rrpp_kind = 'free'), 0)                  AS free_units,
           COALESCE(SUM(si.quantity * si.unit_cost) FILTER (WHERE si.rrpp_kind = 'free'), 0)   AS free_cost,
           COALESCE(SUM(si.discount_amount) FILTER (WHERE si.rrpp_kind = 'free'), 0)           AS free_list_value
      FROM public.sale_items si
      JOIN rrpp_sales rs ON rs.id = si.sale_id AND rs.club_id = si.club_id
     WHERE si.rrpp_kind IS NOT NULL
     GROUP BY si.sale_id, si.club_id
),
totals AS (
    SELECT s.club_id,
           s.night_id,
           s.cashier_user_id,
           COUNT(*)                                  AS sales_count,
           SUM(s.total)                              AS collected,
           COALESCE(SUM(l.discount_lines), 0)        AS discount_lines,
           COALESCE(SUM(l.discount_amount), 0)       AS discount_amount,
           COALESCE(SUM(l.free_units), 0)            AS free_units,
           COALESCE(SUM(l.free_cost), 0)             AS free_cost,
           COALESCE(SUM(l.free_list_value), 0)       AS free_list_value
      FROM rrpp_sales s
      LEFT JOIN lines l ON l.sale_id = s.id AND l.club_id = s.club_id
     GROUP BY s.club_id, s.night_id, s.cashier_user_id
)
SELECT
    t.club_id,
    t.night_id,
    n.started_at,
    n.ended_at,
    t.cashier_user_id,
    u.full_name                                     AS cashier_name,
    t.sales_count,
    t.collected,
    t.discount_lines,
    t.discount_amount,
    t.free_units,
    t.free_cost,
    t.free_list_value,
    t.discount_amount + t.free_cost                 AS total_benefit,
    cs.rrpp_night_limit                             AS night_limit,
    CASE WHEN cs.rrpp_night_limit IS NULL THEN 0
         ELSE GREATEST(t.discount_amount + t.free_cost - cs.rrpp_night_limit, 0)
    END                                             AS excess_amount,
    COALESCE(t.discount_amount + t.free_cost > cs.rrpp_night_limit, false) AS limit_exceeded
FROM totals t
JOIN public.club_nights n     ON n.id = t.night_id AND n.club_id = t.club_id
JOIN public.users u           ON u.id = t.cashier_user_id AND u.club_id = t.club_id
LEFT JOIN public.club_settings cs ON cs.club_id = t.club_id;
COMMENT ON VIEW public.v_rrpp_night_totals IS
    'Por noche y cajaRRPP: ventas, cobrado, descuentos, frees (a costo y a lista), beneficio total, tope vigente del club y exceso.';

-- F5) Totales RRPP por jornada y cajaRRPP (para sumar periodos). Lee solo
--     las ventas RRPP y sus lineas (no toda v_sale_item_financials).
--     collected = suma de lo cobrado en sus lineas.
CREATE VIEW public.v_rrpp_daily_totals
WITH (security_invoker = true) AS
WITH rrpp_sales AS (
    SELECT s.id, s.club_id, s.cashier_user_id,
           ((s.created_at_device AT TIME ZONE c.timezone)
               - make_interval(hours => c.business_day_start_hour))::date AS business_day
      FROM public.sales s
      JOIN public.clubs c ON c.id = s.club_id
     WHERE s.is_rrpp
)
SELECT
    s.club_id,
    s.business_day,
    s.cashier_user_id,
    u.full_name                                                                  AS cashier_name,
    COUNT(DISTINCT s.id)                                                         AS sales_count,
    SUM(si.line_total)                                                           AS collected,
    COUNT(*) FILTER (WHERE si.rrpp_kind IN ('percentage', 'fixed'))              AS discount_lines,
    COALESCE(SUM(si.discount_amount) FILTER (WHERE si.rrpp_kind IN ('percentage', 'fixed')), 0) AS discount_amount,
    COALESCE(SUM(si.quantity) FILTER (WHERE si.rrpp_kind = 'free'), 0)           AS free_units,
    COALESCE(SUM(si.quantity * si.unit_cost) FILTER (WHERE si.rrpp_kind = 'free'), 0) AS free_cost,
    COALESCE(SUM(si.discount_amount) FILTER (WHERE si.rrpp_kind IN ('percentage', 'fixed')), 0)
      + COALESCE(SUM(si.quantity * si.unit_cost) FILTER (WHERE si.rrpp_kind = 'free'), 0) AS total_benefit
FROM rrpp_sales s
JOIN public.sale_items si ON si.sale_id = s.id AND si.club_id = s.club_id
JOIN public.users u       ON u.id = s.cashier_user_id AND u.club_id = s.club_id
GROUP BY s.club_id, s.business_day, s.cashier_user_id, u.full_name;
COMMENT ON VIEW public.v_rrpp_daily_totals IS
    'Por jornada y cajaRRPP: ventas, cobrado, descuentos y frees. El tope es por noche: ver v_rrpp_night_totals.';

-- F6) Control RRPP y de impuestos. No bloquea nada (regla 15). Una fila
--     por problema (issue):
--   below_cost            percentage/fixed que cobra menos que el costo
--                         (amount = cobrado, expected_amount = costo)
--   wrong_amount          descuento distinto del recalculo (1 centavo)
--                         (amount = descuento, expected_amount = recalculo)
--   not_rrpp_sale         descuento o free RRPP en una venta que no es RRPP
--                         (amount = descuento)
--   taxes_on_rrpp_sale    impuestos en una venta RRPP (amount = su suma,
--                         expected_amount = 0)
--   night_limit_exceeded  tope de la noche superado, por noche y cajaRRPP
--                         (amount = beneficio, expected_amount = tope;
--                         sale_id vacio)
--   missing_taxes         venta COMUN (no RRPP) sin ninguna fila en
--                         sale_taxes, pagada en todo o en parte con un
--                         metodo de un impuesto ACTIVO del club creado
--                         antes de recibirla (taxes.created_at <=
--                         sales.received_at: la historia vieja no se marca).
--                         amount = lo pagado con esos metodos. Limite:
--                         tax_payment_methods no guarda fecha, asi que un
--                         metodo sumado despues a un impuesto viejo puede
--                         marcar ventas anteriores a ese cambio.
--   inactive_cashier      venta RRPP cuyo cajero HOY esta inactivo o
--                         borrado (active = false o deleted_at no nulo).
--                         Es el estado actual: users no guarda desde cuando
--                         esta inactivo. amount = total de la venta.
-- El motivo vacio no puede existir: lo frena sale_items_rrpp_reason_check.
CREATE VIEW public.v_rrpp_issues
WITH (security_invoker = true) AS
SELECT
    x.issue,
    x.club_id,
    x.night_id,
    x.sale_id,
    x.ticket_number,
    x.sale_item_id,
    x.cashier_user_id,
    u.full_name AS cashier_name,
    x.product_id,
    x.product_name,
    x.rrpp_kind,
    x.rrpp_reason,
    x.amount,
    x.expected_amount,
    x.occurred_at
FROM (
    -- Lineas RRPP (filtradas antes de recalcular)
    SELECT CASE WHEN chk.issue = 1 THEN 'below_cost'
                WHEN chk.issue = 2 THEN 'wrong_amount'
                ELSE 'not_rrpp_sale' END                    AS issue,
           si.club_id, s.night_id, si.sale_id, s.ticket_number, si.id AS sale_item_id,
           s.cashier_user_id, si.product_id, si.product_name, si.rrpp_kind, si.rrpp_reason,
           CASE chk.issue WHEN 1 THEN si.line_total ELSE si.discount_amount END::numeric AS amount,
           CASE chk.issue WHEN 1 THEN si.quantity * si.unit_cost
                          WHEN 2 THEN e.amount END::numeric                               AS expected_amount,
           s.created_at_device                              AS occurred_at
      FROM public.sale_items si
      JOIN public.sales s ON s.id = si.sale_id AND s.club_id = si.club_id
     CROSS JOIN LATERAL (
        SELECT CASE si.rrpp_kind
                   WHEN 'percentage' THEN ROUND(si.quantity * si.unit_price * si.rrpp_value / 100, 2)
                   WHEN 'fixed'      THEN si.quantity * LEAST(si.rrpp_value, si.unit_price)
                   ELSE si.quantity * si.unit_price
               END AS amount
     ) e
     CROSS JOIN LATERAL (
        SELECT 1 AS issue WHERE si.rrpp_kind IN ('percentage', 'fixed')
                            AND si.line_total < si.quantity * si.unit_cost
        UNION ALL
        SELECT 2 WHERE ABS(si.discount_amount - e.amount) > 0.01
        UNION ALL
        SELECT 3 WHERE NOT s.is_rrpp
     ) chk
     WHERE si.rrpp_kind IS NOT NULL

    UNION ALL

    -- Impuestos en ventas RRPP (solo ventas RRPP; suma por venta)
    SELECT 'taxes_on_rrpp_sale', s.club_id, s.night_id, s.id, s.ticket_number, NULL::uuid,
           s.cashier_user_id, NULL::uuid, NULL::text, NULL::text, NULL::text,
           tx.amount, 0::numeric, s.created_at_device
      FROM public.sales s
     CROSS JOIN LATERAL (
        SELECT SUM(t.amount)::numeric AS amount
          FROM public.sale_taxes t
         WHERE t.sale_id = s.id AND t.club_id = s.club_id
     ) tx
     WHERE s.is_rrpp
       AND tx.amount IS NOT NULL

    UNION ALL

    SELECT 'night_limit_exceeded', t.club_id, t.night_id, NULL::uuid, NULL::text, NULL::uuid,
           t.cashier_user_id, NULL::uuid, NULL::text, NULL::text, NULL::text,
           t.total_benefit::numeric, t.night_limit::numeric, t.started_at
      FROM public.v_rrpp_night_totals t
     WHERE t.limit_exceeded

    UNION ALL

    -- Venta comun sin impuestos que debia tenerlos
    SELECT 'missing_taxes', s.club_id, s.night_id, s.id, s.ticket_number, NULL::uuid,
           s.cashier_user_id, NULL::uuid, NULL::text, NULL::text, NULL::text,
           pay.amount, NULL::numeric, s.created_at_device
      FROM public.sales s
     CROSS JOIN LATERAL (
        SELECT SUM(sp.amount)::numeric AS amount
          FROM public.sale_payments sp
         WHERE sp.sale_id = s.id AND sp.club_id = s.club_id
           AND EXISTS (SELECT 1
                         FROM public.tax_payment_methods m
                         JOIN public.taxes tx ON tx.id = m.tax_id AND tx.club_id = m.club_id
                        WHERE m.club_id = s.club_id
                          AND m.method = sp.method
                          AND tx.active
                          AND tx.created_at <= s.received_at)
     ) pay
     WHERE NOT s.is_rrpp
       AND pay.amount IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.sale_taxes st
                        WHERE st.sale_id = s.id AND st.club_id = s.club_id)

    UNION ALL

    -- Venta RRPP de un cajero hoy inactivo o borrado
    SELECT 'inactive_cashier', s.club_id, s.night_id, s.id, s.ticket_number, NULL::uuid,
           s.cashier_user_id, NULL::uuid, NULL::text, NULL::text, NULL::text,
           s.total::numeric, NULL::numeric, s.created_at_device
      FROM public.sales s
      JOIN public.users cu ON cu.id = s.cashier_user_id AND cu.club_id = s.club_id
     WHERE s.is_rrpp
       AND (NOT cu.active OR cu.deleted_at IS NOT NULL)
) x
JOIN public.users u ON u.id = x.cashier_user_id AND u.club_id = x.club_id;
COMMENT ON VIEW public.v_rrpp_issues IS
    'Control RRPP e impuestos: descuento bajo costo o mal calculado, RRPP en venta comun, impuestos en venta RRPP, tope superado, venta comun sin impuestos y venta RRPP de cajero inactivo.';


-- =====================================================================
-- G) SEGURIDAD (mismo patron que 08)
--   * sales y sale_items: el panel ya las lee completas (GRANT por tabla,
--     archivo 08) y no las escribe. Las columnas nuevas no cambian eso.
--   * club_settings: el panel puede cambiar el tope (como la paleta).
--   * Vistas nuevas: solo lectura, security_invoker (RLS de cada tabla).
-- =====================================================================
GRANT UPDATE (rrpp_night_limit) ON public.club_settings TO authenticated;

REVOKE ALL ON public.v_rrpp_night_totals, public.v_rrpp_daily_totals, public.v_rrpp_issues
    FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.v_rrpp_night_totals, public.v_rrpp_daily_totals, public.v_rrpp_issues
    TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION private.sale_stamp_rrpp() FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION private.sale_stamp_rrpp() TO service_role;
-- Reemplazadas: CREATE OR REPLACE conserva sus permisos; se repiten por claridad.
REVOKE EXECUTE ON FUNCTION private.staff_assignment_check()       FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.users_role_change_assignment() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.club_settings_audit()          FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION private.staff_assignment_check()       TO service_role;
GRANT  EXECUTE ON FUNCTION private.users_role_change_assignment() TO service_role;
GRANT  EXECUTE ON FUNCTION private.club_settings_audit()          TO service_role;


-- =====================================================================
-- H) POWERSYNC: el posnet necesita el tope (club_settings). sales y
--    sale_items ya estan publicadas: sus columnas nuevas viajan solas.
--    Si la publicacion todavia no existe, la crea el 09 con esta tabla.
-- =====================================================================
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'powersync')
       AND NOT EXISTS (SELECT 1 FROM pg_publication_tables
                        WHERE pubname = 'powersync' AND schemaname = 'public' AND tablename = 'club_settings') THEN
        ALTER PUBLICATION powersync ADD TABLE public.club_settings;
    END IF;
END;
$$;

COMMIT;
