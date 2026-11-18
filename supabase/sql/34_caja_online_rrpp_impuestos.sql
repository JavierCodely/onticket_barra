-- =====================================================================
-- 34_caja_online_rrpp_impuestos.sql
-- La Caja online RRPP paga impuestos (decidido por el duenio del proyecto
-- el 2026-11-18). Reemplaza la regla 60 del archivo 33 ("sin impuestos"):
--   * private.online_charge_create: calcula los impuestos tambien para la
--     Caja online RRPP, como la comun (una vez por carrito, sobre lo
--     cobrado ya con el descuento, en proporcion a lo pagado con cada
--     metodo). Un free es $0: no paga nada. Mercado Pago cobra su comision
--     igual, sea quien sea el que vende.
--   * v_rrpp_issues: los impuestos de una venta de la Caja online RRPP ya
--     no son 'taxes_on_rrpp_sale', y si le faltan son 'missing_taxes'.
--     La Caja RRPP del posnet sigue sin impuestos (regla 38).
-- Las ventas ya hechas no cambian (regla 7).
-- Requiere: 33.
-- =====================================================================
BEGIN;

-- =====================================================================
-- A) COBRO: impuestos tambien para la Caja online RRPP
--    (misma funcion del 33; solo cambia la columna taxes del INSERT)
-- =====================================================================
CREATE OR REPLACE FUNCTION private.online_charge_create(
    p_id           uuid,
    p_auth_user_id uuid,
    p_items        jsonb,
    p_cash_amount  numeric,
    p_rrpp_kind    text    DEFAULT NULL,
    p_rrpp_value   numeric DEFAULT NULL,
    p_rrpp_reason  text    DEFAULT NULL
)
RETURNS public.online_charges
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    who       record;
    ch        public.online_charges;
    v_night   uuid;
    v_quote   jsonb;
    v_total   numeric(12,2);
    v_cash    numeric(12,2);
    v_mp      numeric(12,2);
    v_acc     uuid;
    v_falta   record;
    v_limit   numeric(12,2);
    v_used    numeric(12,2);
    v_benefit numeric(12,2);
BEGIN
    SELECT * INTO who FROM private.online_cashier(p_auth_user_id);
    IF who.user_id IS NULL THEN
        RAISE EXCEPTION 'No sos una Caja online activa con caja asignada' USING ERRCODE = 'check_violation';
    END IF;

    SELECT * INTO ch FROM public.online_charges c WHERE c.id = p_id;
    IF ch.id IS NOT NULL THEN
        IF ch.club_id <> who.club_id OR ch.cashier_user_id <> who.user_id THEN
            RAISE EXCEPTION 'El cobro no es tuyo' USING ERRCODE = 'check_violation';
        END IF;
        RETURN ch;
    END IF;

    SELECT n.id INTO v_night FROM public.club_nights n WHERE n.club_id = who.club_id AND n.ended_at IS NULL;
    IF v_night IS NULL THEN
        RAISE EXCEPTION 'No hay una noche iniciada: no se puede vender' USING ERRCODE = 'check_violation';
    END IF;

    IF p_cash_amount IS NULL OR p_cash_amount < 0 OR p_cash_amount <> ROUND(p_cash_amount, 2) THEN
        RAISE EXCEPTION 'Efectivo invalido' USING ERRCODE = 'check_violation';
    END IF;

    IF p_rrpp_kind IS NOT NULL THEN
        IF NOT who.is_rrpp THEN
            RAISE EXCEPTION 'Solo una Caja online RRPP da free o descuentos' USING ERRCODE = 'check_violation';
        END IF;
        IF p_rrpp_reason IS NULL OR length(btrim(p_rrpp_reason)) NOT BETWEEN 1 AND 200 THEN
            RAISE EXCEPTION 'Escribi el motivo (hasta 200 caracteres)' USING ERRCODE = 'check_violation';
        END IF;
        v_quote := private.online_rrpp_quote(who.club_id, who.cash_register_id, p_items, p_rrpp_kind, p_rrpp_value);
    ELSE
        v_quote := private.online_quote(who.club_id, who.cash_register_id, p_items);
    END IF;
    v_total := (v_quote ->> 'total')::numeric;
    IF v_total <= 0 AND p_rrpp_kind IS NULL THEN
        RAISE EXCEPTION 'El total tiene que ser mayor a cero' USING ERRCODE = 'check_violation';
    END IF;
    v_cash := p_cash_amount;
    IF v_cash > v_total THEN
        RAISE EXCEPTION 'El efectivo no puede superar el total' USING ERRCODE = 'check_violation';
    END IF;
    v_mp := v_total - v_cash;

    IF v_mp > 0 THEN
        SELECT a.id INTO v_acc FROM public.mp_accounts a WHERE a.club_id = who.club_id AND a.active;
        IF v_acc IS NULL THEN
            RAISE EXCEPTION 'El club no tiene una cuenta de Mercado Pago conectada' USING ERRCODE = 'check_violation';
        END IF;
        IF who.mp_external_pos_id IS NULL THEN
            RAISE EXCEPTION 'La caja no tiene su caja de Mercado Pago configurada' USING ERRCODE = 'check_violation';
        END IF;
    END IF;

    UPDATE public.online_charges c
       SET status = 'expired', settled_at = now()
     WHERE c.cash_register_id = who.cash_register_id AND c.status = 'pending' AND c.expires_at < now();
    IF EXISTS (SELECT 1 FROM public.online_charges c
                WHERE c.cash_register_id = who.cash_register_id AND c.status = 'pending') THEN
        RAISE EXCEPTION 'Hay un cobro pendiente en esta caja: cobralo o cancelalo' USING ERRCODE = 'check_violation';
    END IF;

    -- Stock de la barra (archivo 30), con candado por barra.
    PERFORM pg_advisory_xact_lock(hashtextextended('onticket:online_stock:' || who.location_id::text, 0));
    SELECT p.name, pe.qty, s.available INTO v_falta
      FROM (SELECT COALESCE(ci.product_id, (l ->> 'product_id')::uuid) AS product_id,
                   sum((l ->> 'quantity')::integer * COALESCE(ci.quantity, 1)) AS qty
              FROM jsonb_array_elements(v_quote -> 'lines') l
              LEFT JOIN public.combo_items ci
                     ON ci.combo_id = (l ->> 'product_id')::uuid AND ci.club_id = who.club_id
             GROUP BY 1) pe
      JOIN private.online_bar_stock(who.club_id, who.location_id) s ON s.product_id = pe.product_id
      JOIN public.products p ON p.id = pe.product_id AND p.club_id = who.club_id
     WHERE pe.qty > s.available
     ORDER BY p.name
     LIMIT 1;
    IF v_falta.name IS NOT NULL THEN
        RAISE EXCEPTION 'Sin stock en la barra: % (quedan %)', v_falta.name, v_falta.available
            USING ERRCODE = 'check_violation';
    END IF;

    -- Tope de la noche (regla 40): descuentos + costo de los frees de esta
    -- persona en la noche. Candado por persona: dos cobros a la vez no lo pasan.
    IF p_rrpp_kind IS NOT NULL THEN
        SELECT cs.rrpp_night_limit INTO v_limit FROM public.club_settings cs WHERE cs.club_id = who.club_id;
        IF v_limit IS NOT NULL THEN
            PERFORM pg_advisory_xact_lock(hashtextextended('onticket:rrpp_limit:' || who.user_id::text, 0));
            SELECT COALESCE(sum(CASE WHEN (l ->> 'rrpp_kind') = 'free'
                                     THEN (l ->> 'quantity')::integer * (l ->> 'unit_cost')::numeric
                                     WHEN (l ->> 'rrpp_kind') IS NOT NULL
                                     THEN (l ->> 'discount_amount')::numeric
                                     ELSE 0 END), 0)
              INTO v_benefit
              FROM jsonb_array_elements(v_quote -> 'lines') l;
            SELECT COALESCE(sum(CASE WHEN si.rrpp_kind = 'free' THEN si.quantity * si.unit_cost
                                     ELSE si.discount_amount END), 0)
              INTO v_used
              FROM public.sales s
              JOIN public.sale_items si ON si.sale_id = s.id AND si.club_id = s.club_id
             WHERE s.club_id = who.club_id AND s.night_id = v_night AND s.cashier_user_id = who.user_id
               AND s.is_rrpp AND si.rrpp_kind IS NOT NULL;
            IF v_used + v_benefit > v_limit THEN
                RAISE EXCEPTION 'Supera el tope de la noche: te quedan $%', GREATEST(v_limit - v_used, 0)
                    USING ERRCODE = 'check_violation';
            END IF;
        END IF;
    END IF;

    INSERT INTO public.online_charges (id, club_id, cash_register_id, location_id, cashier_user_id, night_id,
                                       items, taxes, total, cash_amount, mp_amount, mp_account_id, mp_external_pos_id,
                                       rrpp_kind, rrpp_value, rrpp_reason)
    VALUES (p_id, who.club_id, who.cash_register_id, who.location_id, who.user_id, v_night,
            v_quote -> 'lines',
            -- Archivo 34: la Caja online RRPP paga impuestos como la comun, sobre lo
            -- cobrado (con el descuento). Un free es $0: online_taxes no devuelve nada.
            private.online_taxes(who.club_id, v_total, v_cash, v_mp),
            v_total, v_cash, v_mp,
            CASE WHEN v_mp > 0 THEN v_acc END, CASE WHEN v_mp > 0 THEN who.mp_external_pos_id END,
            p_rrpp_kind, CASE WHEN p_rrpp_kind <> 'free' THEN p_rrpp_value END,
            CASE WHEN p_rrpp_kind IS NOT NULL THEN btrim(p_rrpp_reason) END)
    RETURNING * INTO ch;

    IF v_mp = 0 THEN
        PERFORM private.online_sale_create(p_id, who.club_id);
        UPDATE public.online_charges c
           SET status = 'approved', sale_id = c.id, settled_at = now()
         WHERE c.id = p_id
        RETURNING * INTO ch;
    END IF;
    RETURN ch;
END;
$$;
COMMENT ON FUNCTION private.online_charge_create(uuid, uuid, jsonb, numeric, text, numeric, text) IS
    'Crea un cobro de la Caja online (comun o RRPP, las dos con impuestos) con lo que cotiza la base, si alcanza el stock de la barra. Idempotente por id. Solo service_role.';


-- =====================================================================
-- B) CONTROL RRPP: impuestos de la Caja online RRPP
--    (misma vista del 24; cambian los filtros de taxes_on_rrpp_sale y
--    missing_taxes. Mismas columnas: CREATE OR REPLACE conserva permisos)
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
    'Control RRPP e impuestos: descuento bajo costo o mal calculado, RRPP en venta comun, impuestos en venta RRPP del posnet, tope superado, venta comun o de Caja online RRPP sin impuestos y venta RRPP de cajero inactivo.';


-- Permisos: CREATE OR REPLACE conserva los del 33 y el 24; se repiten por las dudas.
REVOKE EXECUTE ON FUNCTION private.online_charge_create(uuid, uuid, jsonb, numeric, text, numeric, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.online_charge_create(uuid, uuid, jsonb, numeric, text, numeric, text) TO service_role;

COMMIT;
