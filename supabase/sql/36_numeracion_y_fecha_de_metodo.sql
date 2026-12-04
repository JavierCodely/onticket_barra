-- =====================================================================
-- 36_numeracion_y_fecha_de_metodo.sql
-- Dos correcciones (2026-11-30):
--   * Numero de la Caja online POR CLUB (regla 50). El 29 y el 33 contaban
--     por caja: con dos Cajas online salian dos OL-000001 en el mismo club
--     (v_ticket_number_conflicts). Las ventas ya hechas no cambian (regla
--     9); el numero nuevo es la cantidad de ventas OL- del club mas uno,
--     siempre mayor que todos los anteriores.
--   * tax_payment_methods.created_at: desde cuando un metodo de pago
--     dispara un impuesto. v_rrpp_issues marcaba missing_taxes en ventas
--     anteriores a sumar el metodo (solo miraba la fecha del impuesto). En
--     la Caja online se compara con la hora del cobro, que es cuando la
--     base calculo los impuestos.
-- Requiere: 34.
-- =====================================================================
BEGIN;

-- =====================================================================
-- A) DESDE CUANDO UN METODO DISPARA UN IMPUESTO
--    La pone la base (el panel inserta solo club_id, tax_id y method).
--    Filas existentes: la ultima vez que se sumo segun la auditoria; si no
--    figura, la fecha del impuesto (se sumo al crearlo).
-- =====================================================================
ALTER TABLE public.tax_payment_methods ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
COMMENT ON COLUMN public.tax_payment_methods.created_at IS
    'Desde cuando el metodo dispara el impuesto. La pone la base.';

UPDATE public.tax_payment_methods m
   SET created_at = COALESCE(
        (SELECT max(a.created_at)
           FROM public.audit_log a
          WHERE a.club_id = m.club_id
            AND a.action = 'tax.method_added'
            AND a.entity_type = 'tax'
            AND a.entity_id = m.tax_id
            AND a.details ->> 'method' = m.method),
        (SELECT tx.created_at FROM public.taxes tx WHERE tx.id = m.tax_id AND tx.club_id = m.club_id));


-- =====================================================================
-- B) NUMERO DE LA CAJA ONLINE POR CLUB
--    (misma funcion del 33; cambian el candado y la cuenta)
-- =====================================================================
CREATE INDEX idx_sales_club_online_ticket ON public.sales (club_id) WHERE ticket_number LIKE 'OL-%';

CREATE OR REPLACE FUNCTION private.online_sale_create(p_charge_id uuid, p_club_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    ch       public.online_charges;
    v_shift  uuid;
    v_number text;
    l        jsonb;
    t        jsonb;
BEGIN
    SELECT * INTO ch FROM public.online_charges c WHERE c.id = p_charge_id AND c.club_id = p_club_id;
    IF ch.id IS NULL THEN
        RAISE EXCEPTION 'El cobro no existe' USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM public.sales s WHERE s.id = ch.id) THEN
        RETURN ch.id;
    END IF;

    -- Archivo 36: el numero es por club, asi que el candado tambien.
    PERFORM pg_advisory_xact_lock(hashtextextended('online_ticket:' || ch.club_id::text, 0));

    SELECT s.id INTO v_shift
      FROM public.cash_shifts s
     WHERE s.cash_register_id = ch.cash_register_id AND s.club_id = ch.club_id
       AND s.opened_by_user_id = ch.cashier_user_id AND s.closed_at IS NULL
     ORDER BY s.opened_at DESC
     LIMIT 1;
    IF v_shift IS NULL THEN
        v_shift := gen_random_uuid();
        INSERT INTO public.cash_shifts (id, club_id, cash_register_id, opened_by_user_id, opened_at, token_cash_register_id)
        VALUES (v_shift, ch.club_id, ch.cash_register_id, ch.cashier_user_id, now(), ch.cash_register_id);
    END IF;

    SELECT 'OL-' || lpad((count(*) + 1)::text, 6, '0') INTO v_number
      FROM public.sales s
     WHERE s.club_id = ch.club_id
       AND s.ticket_number LIKE 'OL-%';

    INSERT INTO public.sales (id, club_id, cash_register_id, cash_shift_id, cashier_user_id, ticket_number,
                              total, created_at_device, night_id, token_cash_register_id)
    VALUES (ch.id, ch.club_id, ch.cash_register_id, v_shift, ch.cashier_user_id, v_number,
            ch.total, now(), ch.night_id, ch.cash_register_id);

    FOR l IN SELECT * FROM jsonb_array_elements(ch.items) LOOP
        INSERT INTO public.sale_items (id, club_id, sale_id, product_id, product_name, quantity, unit_price, unit_cost,
                                       line_total, promotion_id, promotion_name, discount_amount,
                                       rrpp_kind, rrpp_value, rrpp_reason)
        VALUES (gen_random_uuid(), ch.club_id, ch.id, (l ->> 'product_id')::uuid, l ->> 'product_name',
                (l ->> 'quantity')::integer, (l ->> 'unit_price')::numeric, (l ->> 'unit_cost')::numeric,
                (l ->> 'line_total')::numeric, (l ->> 'promotion_id')::uuid, l ->> 'promotion_name',
                (l ->> 'discount_amount')::numeric,
                l ->> 'rrpp_kind', (l ->> 'rrpp_value')::numeric,
                CASE WHEN l ->> 'rrpp_kind' IS NOT NULL THEN btrim(ch.rrpp_reason) END);
    END LOOP;

    IF ch.mp_amount > 0 THEN
        INSERT INTO public.sale_payments (id, club_id, sale_id, method, amount)
        VALUES (gen_random_uuid(), ch.club_id, ch.id, 'mercadopago', ch.mp_amount);
    END IF;
    IF ch.cash_amount > 0 THEN
        INSERT INTO public.sale_payments (id, club_id, sale_id, method, amount)
        VALUES (gen_random_uuid(), ch.club_id, ch.id, 'cash', ch.cash_amount);
    END IF;

    FOR t IN SELECT * FROM jsonb_array_elements(ch.taxes) LOOP
        INSERT INTO public.sale_taxes (id, club_id, sale_id, tax_id, tax_name, kind, percentage, fixed_amount,
                                       applies_to_methods, taxable_ratio, amount)
        VALUES (gen_random_uuid(), ch.club_id, ch.id, (t ->> 'tax_id')::uuid, t ->> 'tax_name', t ->> 'kind',
                (t ->> 'percentage')::numeric, (t ->> 'fixed_amount')::numeric, t ->> 'applies_to_methods',
                (t ->> 'taxable_ratio')::numeric, (t ->> 'amount')::numeric);
    END LOOP;

    INSERT INTO public.sale_status_events (id, club_id, sale_id, event_type, scanned_by_user_id, occurred_at)
    VALUES (ch.id, ch.club_id, ch.id, 'delivered', ch.cashier_user_id, now());

    RETURN ch.id;
END;
$$;
COMMENT ON FUNCTION private.online_sale_create(uuid, uuid) IS
    'Crea la venta (entregada) de un cobro de la Caja online con lo que cotizo la base, con el beneficio RRPP si hay. Numero OL- por club. Idempotente.';


-- =====================================================================
-- C) CONTROL: missing_taxes desde que el metodo dispara el impuesto
--    (misma vista del 34; cambia el filtro de fechas de missing_taxes.
--    Mismas columnas: CREATE OR REPLACE conserva permisos)
-- =====================================================================
CREATE OR REPLACE VIEW public.v_rrpp_issues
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
       -- Archivo 34: la Caja online RRPP paga impuestos (no es un error)
       AND NOT EXISTS (SELECT 1 FROM public.online_charges oc
                        WHERE oc.id = s.id AND oc.club_id = s.club_id)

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
      -- Archivo 36: cuando se calcularon sus impuestos (Caja online: al
      -- cotizar el cobro; el resto: al recibir la venta)
      LEFT JOIN public.online_charges och ON och.id = s.id AND och.club_id = s.club_id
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
                          AND tx.created_at <= COALESCE(och.created_at, s.received_at)
                          AND m.created_at  <= COALESCE(och.created_at, s.received_at))
     ) pay
     WHERE (NOT s.is_rrpp
            -- Archivo 34: la Caja online RRPP tambien tiene que tener impuestos
            OR EXISTS (SELECT 1 FROM public.online_charges oc
                        WHERE oc.id = s.id AND oc.club_id = s.club_id))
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
    'Control RRPP e impuestos: descuento bajo costo o mal calculado, RRPP en venta comun, impuestos en venta RRPP del posnet, tope superado, venta comun o de Caja online RRPP sin los impuestos que ya regian y venta RRPP de cajero inactivo.';


-- Permisos: CREATE OR REPLACE los conserva; se repiten por las dudas.
REVOKE EXECUTE ON FUNCTION private.online_sale_create(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.online_sale_create(uuid, uuid) TO service_role;

COMMIT;
