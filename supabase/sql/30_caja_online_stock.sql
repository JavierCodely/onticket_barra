-- =====================================================================
-- ONTICKET - 30: STOCK EN LA CAJA ONLINE
-- Requiere: 01 a 29.
--
-- Decidido por el duenio del proyecto el 2026-11-17:
--   * La Caja online NO vende lo que no hay en la barra de su caja (el
--     deposito no cuenta: primero se recarga la barra). Excepcion a la
--     regla 11 (stock negativo): la Caja online esta siempre conectada, asi
--     que puede controlar antes de cobrar. El posnet sin conexion sigue
--     igual (no se rechaza una venta ya cobrada).
--
-- A) private.online_bar_stock: disponible por producto en una barra =
--    saldo - lo reservado por cobros pendientes (no vencidos) de esa barra.
--    Un combo tiene lo que permita su producto mas escaso.
-- B) online_charge_create bloquea si no alcanza, con un candado por barra.
--    Confirmar el pago NUNCA se rechaza (la plata ya se cobro): si el
--    stock bajo entretanto (un ajuste manual), la venta se crea igual y la
--    alerta de stock negativo queda abierta (regla 11).
-- C) v_night_register_summary con mercadopago_sales (lo cobrado con QR).
-- =====================================================================
BEGIN;

-- ---------------------------------------------------------------------
-- A) Disponible en la barra
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.online_bar_stock(p_club_id uuid, p_location_id uuid)
RETURNS TABLE (product_id uuid, available integer)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    WITH reservado AS (
        SELECT COALESCE(ci.product_id, (l ->> 'product_id')::uuid) AS product_id,
               sum((l ->> 'quantity')::integer * COALESCE(ci.quantity, 1)) AS qty
          FROM public.online_charges c
          CROSS JOIN LATERAL jsonb_array_elements(c.items) l
          LEFT JOIN public.combo_items ci
                 ON ci.combo_id = (l ->> 'product_id')::uuid AND ci.club_id = c.club_id
         WHERE c.club_id = p_club_id AND c.location_id = p_location_id
           AND c.status = 'pending' AND c.expires_at >= now()
         GROUP BY 1
    ),
    simples AS (
        SELECT p.id AS product_id, COALESCE(b.quantity, 0) - COALESCE(r.qty, 0) AS available
          FROM public.products p
          LEFT JOIN public.inventory_balances b
                 ON b.product_id = p.id AND b.location_id = p_location_id AND b.club_id = p_club_id
          LEFT JOIN reservado r ON r.product_id = p.id
         WHERE p.club_id = p_club_id AND p.kind = 'product'
    )
    SELECT s.product_id, GREATEST(s.available, 0)::integer FROM simples s
    UNION ALL
    SELECT p.id, GREATEST(COALESCE(min(floor(s.available::numeric / ci.quantity)), 0), 0)::integer
      FROM public.products p
      LEFT JOIN public.combo_items ci ON ci.combo_id = p.id AND ci.club_id = p.club_id
      LEFT JOIN simples s ON s.product_id = ci.product_id
     WHERE p.club_id = p_club_id AND p.kind = 'combo'
     GROUP BY p.id
$$;
COMMENT ON FUNCTION private.online_bar_stock(uuid, uuid) IS
    'Disponible por producto en una barra para la Caja online: saldo menos lo reservado por cobros pendientes; combos segun su producto mas escaso. Solo service_role.';

-- ---------------------------------------------------------------------
-- B) Crear el cobro solo si alcanza (reemplaza la funcion del archivo 29)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.online_charge_create(
    p_id           uuid,
    p_auth_user_id uuid,
    p_items        jsonb,
    p_cash_amount  numeric
)
RETURNS public.online_charges
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    who     record;
    ch      public.online_charges;
    v_night uuid;
    v_quote jsonb;
    v_total numeric(12,2);
    v_cash  numeric(12,2);
    v_mp    numeric(12,2);
    v_acc   uuid;
    v_falta record;
BEGIN
    SELECT * INTO who FROM private.online_cashier(p_auth_user_id);
    IF who.user_id IS NULL THEN
        RAISE EXCEPTION 'No sos una Caja online activa con caja asignada' USING ERRCODE = 'check_violation';
    END IF;

    -- Reintento del mismo pedido: devuelve el cobro tal cual (si es suyo).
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

    v_quote := private.online_quote(who.club_id, who.cash_register_id, p_items);
    v_total := (v_quote ->> 'total')::numeric;
    IF v_total <= 0 THEN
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

    -- Un pendiente vencido de esta caja se da por vencido (Mercado Pago
    -- ya no lo cobra); si igual llega el pago, se aplica (late_payment).
    UPDATE public.online_charges c
       SET status = 'expired', settled_at = now()
     WHERE c.cash_register_id = who.cash_register_id AND c.status = 'pending' AND c.expires_at < now();
    IF EXISTS (SELECT 1 FROM public.online_charges c
                WHERE c.cash_register_id = who.cash_register_id AND c.status = 'pending') THEN
        RAISE EXCEPTION 'Hay un cobro pendiente en esta caja: cobralo o cancelalo' USING ERRCODE = 'check_violation';
    END IF;

    -- Stock de la barra (archivo 30): no se cobra lo que no hay. Un candado
    -- por barra: dos cajas de la misma barra no reservan la misma ultima
    -- unidad (lo pendiente de otros cobros ya cuenta como reservado).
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

    INSERT INTO public.online_charges (id, club_id, cash_register_id, location_id, cashier_user_id, night_id,
                                       items, taxes, total, cash_amount, mp_amount, mp_account_id, mp_external_pos_id)
    VALUES (p_id, who.club_id, who.cash_register_id, who.location_id, who.user_id, v_night,
            v_quote -> 'lines', private.online_taxes(who.club_id, v_total, v_cash, v_mp),
            v_total, v_cash, v_mp,
            CASE WHEN v_mp > 0 THEN v_acc END, CASE WHEN v_mp > 0 THEN who.mp_external_pos_id END)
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
COMMENT ON FUNCTION private.online_charge_create(uuid, uuid, jsonb, numeric) IS
    'Crea un cobro de la Caja online con lo que cotiza la base, si alcanza el stock de la barra (archivo 30). Idempotente por id. Solo service_role.';

-- ---------------------------------------------------------------------
-- C) Resumen de la noche con Mercado Pago (reemplaza la vista del archivo
--    12; la columna nueva va al final). Antes lo cobrado con QR caia en
--    other_sales y el panel no lo mostraba.
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_night_register_summary
WITH (security_invoker = true) AS
WITH f AS (
    SELECT cf.night_id, cf.cash_register_id,
           COALESCE(sum(cf.amount) FILTER (WHERE cf.kind = 'opening'), 0) AS opening_float,
           COALESCE(sum(cf.amount) FILTER (WHERE cf.kind <> 'opening'), 0) AS added_float
      FROM public.cash_register_floats cf
     GROUP BY cf.night_id, cf.cash_register_id
),
v AS (
    SELECT s.night_id, s.cash_register_id,
           count(*)                                          AS tickets,
           sum(s.total)                                      AS sales_total
      FROM public.sales s
     WHERE s.night_id IS NOT NULL
     GROUP BY s.night_id, s.cash_register_id
),
pay AS (
    SELECT s.night_id, s.cash_register_id,
           COALESCE(sum(sp.amount) FILTER (WHERE sp.method = 'cash'), 0)     AS cash_sales,
           COALESCE(sum(sp.amount) FILTER (WHERE sp.method = 'pix'), 0)      AS pix_sales,
           COALESCE(sum(sp.amount) FILTER (WHERE sp.method = 'transfer'), 0) AS transfer_sales,
           COALESCE(sum(sp.amount) FILTER (WHERE sp.method NOT IN ('cash', 'pix', 'transfer', 'mercadopago')), 0) AS other_sales,
           COALESCE(sum(sp.amount) FILTER (WHERE sp.method = 'mercadopago'), 0) AS mercadopago_sales
      FROM public.sales s
      JOIN public.sale_payments sp ON sp.sale_id = s.id AND sp.club_id = s.club_id
     WHERE s.night_id IS NOT NULL
     GROUP BY s.night_id, s.cash_register_id
)
SELECT n.id                                              AS night_id,
       n.club_id,
       cr.id                                             AS cash_register_id,
       cr.name                                           AS cash_register_name,
       COALESCE(f.opening_float, 0)                      AS opening_float,
       COALESCE(f.added_float, 0)                        AS added_float,
       COALESCE(f.opening_float, 0) + COALESCE(f.added_float, 0) AS float_total,
       COALESCE(v.tickets, 0)                            AS tickets,
       COALESCE(v.sales_total, 0)                        AS sales_total,
       COALESCE(pay.cash_sales, 0)                       AS cash_sales,
       COALESCE(pay.pix_sales, 0)                        AS pix_sales,
       COALESCE(pay.transfer_sales, 0)                   AS transfer_sales,
       COALESCE(pay.other_sales, 0)                      AS other_sales,
       COALESCE(f.opening_float, 0) + COALESCE(f.added_float, 0) + COALESCE(pay.cash_sales, 0) AS expected_cash,
       COALESCE(pay.mercadopago_sales, 0)                AS mercadopago_sales
  FROM public.club_nights n
  JOIN public.cash_registers cr ON cr.club_id = n.club_id
  LEFT JOIN f   ON f.night_id = n.id   AND f.cash_register_id = cr.id
  LEFT JOIN v   ON v.night_id = n.id   AND v.cash_register_id = cr.id
  LEFT JOIN pay ON pay.night_id = n.id AND pay.cash_register_id = cr.id
 WHERE (cr.deleted_at IS NULL AND cr.active) OR f.night_id IS NOT NULL OR v.night_id IS NOT NULL;
COMMENT ON VIEW public.v_night_register_summary IS
    'Por noche y caja: cambio, ventas por metodo (con Mercado Pago aparte) y efectivo esperado (cambio + ventas en efectivo).';
COMMENT ON COLUMN public.v_night_register_summary.mercadopago_sales IS 'Cobrado con QR de Mercado Pago (Caja online, archivo 29).';

REVOKE EXECUTE ON FUNCTION private.online_bar_stock(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.online_charge_create(uuid, uuid, jsonb, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.online_bar_stock(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION private.online_charge_create(uuid, uuid, jsonb, numeric) TO service_role;

COMMIT;
