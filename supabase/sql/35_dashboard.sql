-- =====================================================================
-- ONTICKET - 35: DASHBOARD DE LA NOCHE (solo lectura)
-- Requiere: 01 a 34.
--
-- Pedido del duenio del proyecto (2026-11-18): un Dashboard para analizar
-- la noche en vivo y compararla con otra noche del mismo club, alineadas
-- por el tiempo desde el inicio (minuto 0 = started_at) o por la hora
-- local del club.
--
-- Todo se agrega en la base (una consulta por serie): el panel nunca suma
-- ventas en el navegador. Nada escribe. Todas las funciones son SECURITY
-- INVOKER: la RLS de cada tabla filtra lo que ve quien llama, y ademas se
-- filtra por p_club_id (regla 26: nunca se cruzan clubs).
--
-- Ventas de la noche = sales.night_id = la noche y no posteriores a su
-- cierre (regla 33: las de despues de parar, o sin noche, se informan
-- aparte en outside_night_*). Efectivo esperado = cambio + ventas en
-- efectivo de TODAS las ventas con esa noche (regla 32, igual que
-- v_night_register_summary: es la plata fisica de la caja).
--
-- "Altura": con p_cut_like_night_id se corta la noche en el mismo tiempo
-- transcurrido que lleva (o llevo, si esta cerrada) la noche de
-- referencia. Asi se compara "a esta misma altura" y no contra el total.
--
--   A) dashboard_night_window   ventana de la noche (ancla, hasta, corte)
--   B) dashboard_night_sales    ventas de la noche (con su impuesto)
--   C) dashboard_night_kpis     indicadores de la noche (o a una altura)
--   D) dashboard_night_series   ventas por franja y acumuladas
--   E) dashboard_night_breakdown por metodo, caja, barra, cajero o producto
--   F) dashboard_bar_stock      stock de cada barra en la noche
--   G) dashboard_alert_counts   cantidad de alertas de control (seccion 8)
--   H) v_dashboard_nights       noches del club con su jornada y totales
-- =====================================================================
BEGIN;

-- ---------------------------------------------------------------------
-- A) Ventana de una noche.
--    anchor_at: minuto 0. 'start' = started_at; 'clock' = inicio de la
--    jornada en la hora local del club (regla 27), asi dos noches se
--    alinean por la hora del reloj.
--    until_at: ahora (noche abierta) o ended_at.
--    cut_at: con p_cut_like_night_id, anchor_at + lo transcurrido en la
--    noche de referencia (desde su ancla hasta su until_at).
--    Sin filas si la noche no es del club o quien llama no la ve.
-- ---------------------------------------------------------------------
CREATE FUNCTION public.dashboard_night_window(
    p_club_id            uuid,
    p_night_id           uuid,
    p_cut_like_night_id  uuid DEFAULT NULL,
    p_align              text DEFAULT 'start'
)
RETURNS TABLE (
    night_id         uuid,
    club_id          uuid,
    started_at       timestamptz,
    ended_at         timestamptz,
    is_open          boolean,
    anchor_at        timestamptz,
    until_at         timestamptz,
    cut_at           timestamptz,
    elapsed_minutes  integer
)
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
#variable_conflict use_column
BEGIN
    IF p_align IS NULL OR p_align NOT IN ('start', 'clock') THEN
        RAISE EXCEPTION 'Alineacion invalida: % (start o clock)', p_align
            USING ERRCODE = 'check_violation';
    END IF;
    IF p_cut_like_night_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.club_nights r WHERE r.id = p_cut_like_night_id AND r.club_id = p_club_id
    ) THEN
        RAISE EXCEPTION 'La noche de comparacion no es de este club'
            USING ERRCODE = 'check_violation';
    END IF;

    RETURN QUERY
    WITH w AS (
        SELECT n.id, n.club_id, n.started_at, n.ended_at,
               CASE WHEN p_align = 'start' THEN n.started_at
                    ELSE ((((n.started_at AT TIME ZONE c.timezone)
                             - make_interval(hours => c.business_day_start_hour))::date
                           + make_interval(hours => c.business_day_start_hour)) AT TIME ZONE c.timezone)
               END AS anchor_at,
               COALESCE(n.ended_at, GREATEST(now(), n.started_at)) AS until_at
          FROM public.club_nights n
          JOIN public.clubs c ON c.id = n.club_id
         WHERE n.club_id = p_club_id
           AND n.id IN (p_night_id, p_cut_like_night_id)
    )
    SELECT cur.id, cur.club_id, cur.started_at, cur.ended_at, cur.ended_at IS NULL,
           cur.anchor_at, cur.until_at,
           CASE WHEN ref.id IS NULL THEN NULL
                ELSE cur.anchor_at + (ref.until_at - ref.anchor_at) END,
           floor(extract(epoch FROM (cur.until_at - cur.anchor_at)) / 60)::integer
      FROM w cur
      LEFT JOIN w ref ON ref.id = p_cut_like_night_id
     WHERE cur.id = p_night_id;
END;
$$;
COMMENT ON FUNCTION public.dashboard_night_window(uuid, uuid, uuid, text) IS
    'Dashboard: ventana de la noche (minuto 0, hasta donde llega y corte a la altura de otra noche del mismo club).';

-- ---------------------------------------------------------------------
-- B) Ventas de la noche (sin las de despues de parar), cortadas a la
--    altura si corresponde, con el impuesto de cada una (sale_taxes).
-- ---------------------------------------------------------------------
CREATE FUNCTION public.dashboard_night_sales(
    p_club_id            uuid,
    p_night_id           uuid,
    p_cut_like_night_id  uuid DEFAULT NULL,
    p_align              text DEFAULT 'start'
)
RETURNS TABLE (
    sale_id            uuid,
    cash_register_id   uuid,
    cashier_user_id    uuid,
    total              numeric,
    tax_total          numeric,
    is_rrpp            boolean,
    status             text,
    delivered_at       timestamptz,
    created_at_device  timestamptz
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT s.id, s.cash_register_id, s.cashier_user_id, s.total, COALESCE(t.amount, 0),
           s.is_rrpp, s.status, s.delivered_at, s.created_at_device
      FROM public.dashboard_night_window(p_club_id, p_night_id, p_cut_like_night_id, p_align) w
      JOIN public.sales s ON s.club_id = p_club_id AND s.night_id = w.night_id
      LEFT JOIN LATERAL (
            SELECT sum(st.amount) AS amount
              FROM public.sale_taxes st
             WHERE st.sale_id = s.id AND st.club_id = s.club_id
           ) t ON true
     WHERE NOT COALESCE(s.created_at_device > w.ended_at, false)
       AND (w.cut_at IS NULL OR s.created_at_device < w.cut_at)
$$;
COMMENT ON FUNCTION public.dashboard_night_sales(uuid, uuid, uuid, text) IS
    'Dashboard: ventas de la noche (sin las fuera de noche), opcionalmente hasta la altura de otra noche, con su impuesto.';

-- ---------------------------------------------------------------------
-- C) Indicadores de la noche. Una fila (ninguna si la noche no se ve).
--    Costo y descuentos con las mismas formulas que v_sale_item_financials
--    (costo real con sustituciones); impuestos desde sale_taxes (regla 21).
--    Margen despues de impuestos = bruto - impuestos - costo (regla 22).
-- ---------------------------------------------------------------------
CREATE FUNCTION public.dashboard_night_kpis(
    p_club_id            uuid,
    p_night_id           uuid,
    p_cut_like_night_id  uuid DEFAULT NULL,
    p_align              text DEFAULT 'start'
)
RETURNS TABLE (
    night_id             uuid,
    is_open              boolean,
    elapsed_minutes      integer,
    cut_minute           integer,
    tickets              bigint,
    units                bigint,
    gross_total          numeric,
    tax_total            numeric,
    net_total            numeric,
    average_ticket       numeric,
    cost_total           numeric,
    net_margin           numeric,
    promotion_discount   numeric,
    rrpp_discount        numeric,
    rrpp_free_cost       numeric,
    cash_sales           numeric,
    float_total          numeric,
    expected_cash        numeric,
    pending_pickups      bigint,
    outside_night_count  bigint,
    outside_night_total  numeric
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    WITH w AS (
        SELECT * FROM public.dashboard_night_window(p_club_id, p_night_id, p_cut_like_night_id, p_align)
    ),
    v AS (
        SELECT * FROM public.dashboard_night_sales(p_club_id, p_night_id, p_cut_like_night_id, p_align)
    ),
    vt AS (
        SELECT count(*)                       AS tickets,
               COALESCE(sum(v.total), 0)      AS gross,
               COALESCE(sum(v.tax_total), 0)  AS tax,
               count(*) FILTER (WHERE (SELECT w.cut_at FROM w) IS NULL AND v.status = 'pending'
                                   OR (SELECT w.cut_at FROM w) IS NOT NULL
                                      AND (v.delivered_at IS NULL OR v.delivered_at >= (SELECT w.cut_at FROM w)))
                                              AS pending
          FROM v
    ),
    sub AS (
        SELECT x.sale_item_id, sum(x.quantity) AS quantity, sum(x.quantity * x.substitute_unit_cost) AS cost
          FROM public.sale_item_substitutions x
         WHERE x.club_id = p_club_id AND x.sale_id IN (SELECT v.sale_id FROM v)
         GROUP BY x.sale_item_id
    ),
    li AS (
        SELECT COALESCE(sum(si.quantity), 0) AS units,
               COALESCE(sum((si.quantity - COALESCE(sub.quantity, 0)) * si.unit_cost + COALESCE(sub.cost, 0)), 0) AS cost,
               COALESCE(sum(CASE WHEN si.promotion_id IS NOT NULL THEN si.discount_amount ELSE 0 END), 0) AS promo,
               COALESCE(sum(CASE WHEN si.rrpp_kind IN ('percentage', 'fixed') THEN si.discount_amount ELSE 0 END), 0) AS rrpp_disc,
               COALESCE(sum(CASE WHEN si.rrpp_kind = 'free' THEN si.quantity * si.unit_cost ELSE 0 END), 0) AS free_cost
          FROM public.sale_items si
          LEFT JOIN sub ON sub.sale_item_id = si.id
         WHERE si.club_id = p_club_id AND si.sale_id IN (SELECT v.sale_id FROM v)
    ),
    -- Toda venta con esta noche (tambien las de despues de parar): la plata
    -- esta en la caja (regla 32).
    caja_ventas AS (
        SELECT s.id
          FROM public.sales s, w
         WHERE s.club_id = p_club_id AND s.night_id = w.night_id
           AND (w.cut_at IS NULL OR s.created_at_device < w.cut_at)
    ),
    efectivo AS (
        SELECT COALESCE(sum(sp.amount), 0) AS cash
          FROM public.sale_payments sp
         WHERE sp.club_id = p_club_id AND sp.method = 'cash'
           AND sp.sale_id IN (SELECT caja_ventas.id FROM caja_ventas)
    ),
    cambio AS (
        SELECT COALESCE(sum(cf.amount), 0) AS amount
          FROM public.cash_register_floats cf, w
         WHERE cf.club_id = p_club_id AND cf.night_id = w.night_id
           AND (w.cut_at IS NULL OR cf.created_at < w.cut_at)
    ),
    -- Fuera de noche (regla 33): con esta noche pero despues de parar, o sin
    -- noche dentro del horario de la noche. Se informan aparte.
    fuera AS (
        SELECT count(*) AS n, COALESCE(sum(s.total), 0) AS total
          FROM public.sales s, w
         WHERE s.club_id = p_club_id
           AND ((s.night_id = w.night_id AND s.created_at_device > w.ended_at)
                OR (s.night_id IS NULL AND s.created_at_device >= w.started_at
                    AND s.created_at_device <= w.until_at))
           AND (w.cut_at IS NULL OR s.created_at_device < w.cut_at)
    )
    SELECT w.night_id,
           w.is_open,
           w.elapsed_minutes,
           CASE WHEN w.cut_at IS NULL THEN NULL
                ELSE floor(extract(epoch FROM (w.cut_at - w.anchor_at)) / 60)::integer END,
           vt.tickets,
           li.units::bigint,
           vt.gross,
           vt.tax,
           vt.gross - vt.tax,
           CASE WHEN vt.tickets > 0 THEN round(vt.gross / vt.tickets, 2) ELSE 0 END,
           li.cost,
           vt.gross - vt.tax - li.cost,
           li.promo,
           li.rrpp_disc,
           li.free_cost,
           efectivo.cash,
           cambio.amount,
           cambio.amount + efectivo.cash,
           vt.pending,
           fuera.n,
           fuera.total
      FROM w, vt, li, efectivo, cambio, fuera
$$;
COMMENT ON FUNCTION public.dashboard_night_kpis(uuid, uuid, uuid, text) IS
    'Dashboard: indicadores de la noche (bruto, impuestos, neto, tickets, unidades, margen, RRPP, efectivo esperado, retiros pendientes, fuera de noche), completa o a la altura de otra noche.';

-- ---------------------------------------------------------------------
-- D) Serie por franja. bucket_minute = minutos desde el ancla (0, 15,
--    30...). Todas las franjas desde el inicio hasta ahora (o el cierre),
--    tambien las vacias, con los acumulados. Una venta con el reloj del
--    posnet antes del inicio va a la primera franja; despues de "ahora",
--    a la ultima (regla 19).
-- ---------------------------------------------------------------------
CREATE FUNCTION public.dashboard_night_series(
    p_club_id         uuid,
    p_night_id        uuid,
    p_bucket_minutes  integer DEFAULT 15,
    p_align           text DEFAULT 'start'
)
RETURNS TABLE (
    bucket_minute       integer,
    bucket_start        timestamptz,
    tickets             bigint,
    units               bigint,
    gross_total         numeric,
    net_total           numeric,
    cumulative_tickets  bigint,
    cumulative_gross    numeric,
    cumulative_net      numeric
)
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
    v_first  integer;
    v_last   integer;
    v_anchor timestamptz;
BEGIN
    IF p_bucket_minutes IS NULL OR p_bucket_minutes NOT IN (1, 5, 10, 15, 30, 60) THEN
        RAISE EXCEPTION 'Franja invalida: % minutos (1, 5, 10, 15, 30 o 60)', p_bucket_minutes
            USING ERRCODE = 'check_violation';
    END IF;

    SELECT w.anchor_at,
           floor(extract(epoch FROM (w.started_at - w.anchor_at)) / 60 / p_bucket_minutes)::integer,
           floor(extract(epoch FROM (w.until_at - w.anchor_at)) / 60 / p_bucket_minutes)::integer
      INTO v_anchor, v_first, v_last
      FROM public.dashboard_night_window(p_club_id, p_night_id, NULL, p_align) w;
    IF v_anchor IS NULL THEN
        RETURN;   -- la noche no es del club o no se ve
    END IF;
    IF v_last - v_first > 10000 THEN
        RAISE EXCEPTION 'Franja demasiado chica para la duracion de esta noche'
            USING ERRCODE = 'check_violation';
    END IF;

    RETURN QUERY
    WITH v AS (
        SELECT LEAST(GREATEST(floor(extract(epoch FROM (s.created_at_device - v_anchor)) / 60 / p_bucket_minutes)::integer,
                              v_first), v_last) AS idx,
               s.sale_id, s.total, s.tax_total
          FROM public.dashboard_night_sales(p_club_id, p_night_id, NULL, p_align) s
    ),
    u AS (
        SELECT si.sale_id, sum(si.quantity) AS units
          FROM public.sale_items si
         WHERE si.club_id = p_club_id AND si.sale_id IN (SELECT v.sale_id FROM v)
         GROUP BY si.sale_id
    ),
    b AS (
        SELECT g.idx,
               count(v.sale_id)                         AS tickets,
               COALESCE(sum(u.units), 0)::bigint        AS units,
               COALESCE(sum(v.total), 0)                AS gross,
               COALESCE(sum(v.total - v.tax_total), 0)  AS net
          FROM generate_series(v_first, v_last) AS g(idx)
          LEFT JOIN v ON v.idx = g.idx
          LEFT JOIN u ON u.sale_id = v.sale_id
         GROUP BY g.idx
    )
    SELECT b.idx * p_bucket_minutes,
           v_anchor + make_interval(mins => b.idx * p_bucket_minutes),
           b.tickets,
           b.units,
           b.gross,
           b.net,
           (sum(b.tickets) OVER (ORDER BY b.idx))::bigint,
           sum(b.gross) OVER (ORDER BY b.idx),
           sum(b.net) OVER (ORDER BY b.idx)
      FROM b
     ORDER BY b.idx;
END;
$$;
COMMENT ON FUNCTION public.dashboard_night_series(uuid, uuid, integer, text) IS
    'Dashboard: ventas de la noche por franja (minutos desde el inicio o desde el inicio de la jornada local), con acumulados.';

-- ---------------------------------------------------------------------
-- E) Desglose de la noche (o a la altura de otra) por:
--    method   metodo de pago: lo pagado con cada uno (un Mixto se reparte
--             por sus pagos) y el impuesto que cae en cada metodo, con el
--             mismo reparto que v_night_tax_by_method (archivo 31).
--    register caja; bar: barra de la caja; cashier: cajero/a.
--    product  producto o combo vendido (unidades, cobrado, impuesto
--             repartido por linea como v_sale_item_financials, costo real
--             y margen despues de impuestos).
-- ---------------------------------------------------------------------
CREATE FUNCTION public.dashboard_night_breakdown(
    p_club_id            uuid,
    p_night_id           uuid,
    p_dimension          text,
    p_cut_like_night_id  uuid DEFAULT NULL,
    p_align              text DEFAULT 'start'
)
RETURNS TABLE (
    item_key     text,
    item_label   text,
    item_kind    text,
    tickets      bigint,
    units        bigint,
    gross_total  numeric,
    tax_total    numeric,
    net_total    numeric,
    cost_total   numeric,
    net_margin   numeric
)
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
#variable_conflict use_column
BEGIN
    IF p_dimension IS NULL OR p_dimension NOT IN ('method', 'register', 'bar', 'cashier', 'product') THEN
        RAISE EXCEPTION 'Desglose invalido: % (method, register, bar, cashier o product)', p_dimension
            USING ERRCODE = 'check_violation';
    END IF;

    IF p_dimension = 'method' THEN
        RETURN QUERY
        WITH v AS (
            SELECT * FROM public.dashboard_night_sales(p_club_id, p_night_id, p_cut_like_night_id, p_align)
        ),
        pagos AS (
            SELECT sp.sale_id, sp.method, sum(sp.amount) AS amount
              FROM public.sale_payments sp
             WHERE sp.club_id = p_club_id AND sp.sale_id IN (SELECT v.sale_id FROM v)
             GROUP BY sp.sale_id, sp.method
        ),
        reparto AS (
            SELECT t.id AS sale_tax_id, t.amount AS tax_amount,
                   COALESCE(p.method, 'other') AS method,
                   p.amount AS paid,
                   sum(p.amount) OVER (PARTITION BY t.id) AS paid_taxed,
                   row_number() OVER (PARTITION BY t.id ORDER BY p.method) AS n,
                   count(*) OVER (PARTITION BY t.id) AS lineas
              FROM public.sale_taxes t
              LEFT JOIN pagos p
                     ON p.sale_id = t.sale_id
                    AND p.method = ANY (string_to_array(t.applies_to_methods, ','))
                    AND p.amount > 0
             WHERE t.club_id = p_club_id AND t.sale_id IN (SELECT v.sale_id FROM v)
        ),
        partes AS (
            SELECT r.*,
                   CASE WHEN r.paid IS NULL OR r.paid_taxed IS NULL OR r.paid_taxed = 0 THEN r.tax_amount
                        ELSE ROUND(r.tax_amount * r.paid / r.paid_taxed, 2) END AS parte
              FROM reparto r
        ),
        ajustado AS (
            SELECT p.method,
                   CASE WHEN p.n = p.lineas
                        THEN p.tax_amount - COALESCE(sum(p.parte) OVER (PARTITION BY p.sale_tax_id) - p.parte, 0)
                        ELSE p.parte END AS amount
              FROM partes p
        ),
        imp AS (
            SELECT a.method, sum(a.amount) AS amount FROM ajustado a GROUP BY a.method
        ),
        cobrado AS (
            SELECT p.method, count(DISTINCT p.sale_id) AS tickets, sum(p.amount) AS amount
              FROM pagos p GROUP BY p.method
        )
        SELECT COALESCE(c.method, i.method),
               COALESCE(pm.label, 'Otro'),
               NULL::text,
               COALESCE(c.tickets, 0),
               NULL::bigint,
               COALESCE(c.amount, 0),
               COALESCE(i.amount, 0),
               COALESCE(c.amount, 0) - COALESCE(i.amount, 0),
               NULL::numeric,
               NULL::numeric
          FROM cobrado c
          FULL JOIN imp i ON i.method = c.method
          LEFT JOIN public.payment_methods pm ON pm.code = COALESCE(c.method, i.method)
         ORDER BY COALESCE(c.amount, 0) DESC, COALESCE(pm.sort_order, 999);
        RETURN;
    END IF;

    IF p_dimension = 'product' THEN
        RETURN QUERY
        WITH v AS (
            SELECT * FROM public.dashboard_night_sales(p_club_id, p_night_id, p_cut_like_night_id, p_align)
        ),
        sub AS (
            SELECT x.sale_item_id, sum(x.quantity) AS quantity, sum(x.quantity * x.substitute_unit_cost) AS cost
              FROM public.sale_item_substitutions x
             WHERE x.club_id = p_club_id AND x.sale_id IN (SELECT v.sale_id FROM v)
             GROUP BY x.sale_item_id
        ),
        li AS (
            SELECT si.product_id, si.product_name, si.sale_id, si.quantity, si.line_total,
                   (si.quantity - COALESCE(sub.quantity, 0)) * si.unit_cost + COALESCE(sub.cost, 0) AS cost,
                   CASE WHEN v.total > 0 THEN ROUND(v.tax_total * si.line_total / v.total, 2) ELSE 0 END AS tax
              FROM public.sale_items si
              JOIN v ON v.sale_id = si.sale_id
              LEFT JOIN sub ON sub.sale_item_id = si.id
             WHERE si.club_id = p_club_id
        )
        SELECT li.product_id::text,
               COALESCE(max(pr.name), max(li.product_name)),
               COALESCE(max(pr.kind), 'product'),
               count(DISTINCT li.sale_id),
               sum(li.quantity)::bigint,
               sum(li.line_total),
               sum(li.tax),
               sum(li.line_total) - sum(li.tax),
               sum(li.cost),
               sum(li.line_total) - sum(li.tax) - sum(li.cost)
          FROM li
          LEFT JOIN public.products pr ON pr.id = li.product_id AND pr.club_id = p_club_id
         GROUP BY li.product_id
         ORDER BY sum(li.line_total) DESC, sum(li.quantity) DESC;
        RETURN;
    END IF;

    -- register, bar, cashier: por venta, con sus unidades y su costo real.
    RETURN QUERY
    WITH v AS (
        SELECT * FROM public.dashboard_night_sales(p_club_id, p_night_id, p_cut_like_night_id, p_align)
    ),
    sub AS (
        SELECT x.sale_item_id, sum(x.quantity) AS quantity, sum(x.quantity * x.substitute_unit_cost) AS cost
          FROM public.sale_item_substitutions x
         WHERE x.club_id = p_club_id AND x.sale_id IN (SELECT v.sale_id FROM v)
         GROUP BY x.sale_item_id
    ),
    lv AS (
        SELECT si.sale_id,
               sum(si.quantity) AS units,
               sum((si.quantity - COALESCE(sub.quantity, 0)) * si.unit_cost + COALESCE(sub.cost, 0)) AS cost
          FROM public.sale_items si
          LEFT JOIN sub ON sub.sale_item_id = si.id
         WHERE si.club_id = p_club_id AND si.sale_id IN (SELECT v.sale_id FROM v)
         GROUP BY si.sale_id
    ),
    k AS (
        SELECT CASE p_dimension
                    WHEN 'register' THEN v.cash_register_id::text
                    WHEN 'bar'      THEN cr.inventory_location_id::text
                    ELSE v.cashier_user_id::text END AS key,
               CASE p_dimension
                    WHEN 'register' THEN cr.name
                    WHEN 'bar'      THEN l.name
                    ELSE u.full_name END AS label,
               CASE WHEN p_dimension = 'cashier' THEN u.role END AS kind,
               v.sale_id, v.total, v.tax_total,
               COALESCE(lv.units, 0) AS units, COALESCE(lv.cost, 0) AS cost
          FROM v
          JOIN public.cash_registers cr     ON cr.id = v.cash_register_id AND cr.club_id = p_club_id
          JOIN public.inventory_locations l ON l.id = cr.inventory_location_id AND l.club_id = p_club_id
          JOIN public.users u               ON u.id = v.cashier_user_id AND u.club_id = p_club_id
          LEFT JOIN lv ON lv.sale_id = v.sale_id
    )
    SELECT k.key, max(k.label), max(k.kind),
           count(*),
           sum(k.units)::bigint,
           sum(k.total),
           sum(k.tax_total),
           sum(k.total) - sum(k.tax_total),
           sum(k.cost),
           sum(k.total) - sum(k.tax_total) - sum(k.cost)
      FROM k
     GROUP BY k.key
     ORDER BY sum(k.total) DESC, max(k.label);
END;
$$;
COMMENT ON FUNCTION public.dashboard_night_breakdown(uuid, uuid, text, uuid, text) IS
    'Dashboard: ventas de la noche por metodo de pago, caja, barra, cajero/a o producto (cobrado, impuestos, neto, costo y margen).';

-- ---------------------------------------------------------------------
-- F) Stock de cada barra en la noche: inicio (foto), recargas
--    (transfer_in dentro de la noche), vendido (como v_night_stock_summary),
--    saldo (actual con la noche abierta; foto de cierre si esta cerrada),
--    vendido en la ultima hora y minutos que quedan a ese ritmo (solo con
--    la noche abierta) y si tiene una alerta de stock abierta.
-- ---------------------------------------------------------------------
CREATE FUNCTION public.dashboard_bar_stock(p_club_id uuid, p_night_id uuid)
RETURNS TABLE (
    location_id        uuid,
    location_name      text,
    product_id         uuid,
    product_name       text,
    opening_quantity   integer,
    refill_quantity    bigint,
    sold_quantity      bigint,
    current_quantity   integer,
    sold_last_hour     bigint,
    minutes_left       integer,
    open_alert         boolean
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    WITH w AS (
        SELECT * FROM public.dashboard_night_window(p_club_id, p_night_id, NULL, 'start')
    ),
    barras AS (
        SELECT l.id, l.name FROM public.inventory_locations l
         WHERE l.club_id = p_club_id AND l.kind = 'bar' AND l.deleted_at IS NULL
    ),
    inicio AS (
        SELECT ns.location_id, ns.product_id, ns.quantity
          FROM public.night_stock_snapshots ns, w
         WHERE ns.club_id = p_club_id AND ns.night_id = w.night_id AND ns.kind = 'opening'
    ),
    cierre AS (
        SELECT ns.location_id, ns.product_id, ns.quantity
          FROM public.night_stock_snapshots ns, w
         WHERE ns.club_id = p_club_id AND ns.night_id = w.night_id AND ns.kind = 'closing'
    ),
    saldo AS (
        SELECT b.location_id, b.product_id, b.quantity
          FROM public.inventory_balances b
         WHERE b.club_id = p_club_id AND b.location_id IN (SELECT barras.id FROM barras)
    ),
    recargas AS (
        SELECT m.location_id, m.product_id, sum(m.quantity) AS quantity
          FROM public.inventory_movements m, w
         WHERE m.club_id = p_club_id AND m.movement_type = 'transfer_in'
           AND m.location_id IN (SELECT barras.id FROM barras)
           AND m.occurred_at >= w.started_at AND m.occurred_at <= w.until_at
         GROUP BY m.location_id, m.product_id
    ),
    vendido AS (
        SELECT m.location_id, m.product_id,
               -sum(m.quantity) AS quantity,
               -sum(m.quantity) FILTER (WHERE m.occurred_at >= (SELECT w.until_at FROM w) - interval '1 hour')
                                  AS last_hour
          FROM public.inventory_movements m
          JOIN public.sale_items si ON si.id = m.sale_item_id AND si.club_id = m.club_id
          JOIN public.sales s       ON s.id = si.sale_id AND s.club_id = si.club_id
         WHERE m.club_id = p_club_id AND m.movement_type = 'sale'
           AND m.location_id IN (SELECT barras.id FROM barras)
           AND s.night_id = (SELECT w.night_id FROM w)
         GROUP BY m.location_id, m.product_id
    ),
    alertas AS (
        SELECT DISTINCT a.location_id, a.product_id
          FROM public.stock_alerts a
         WHERE a.club_id = p_club_id AND a.status = 'open'
    ),
    claves AS (
        SELECT x.location_id, x.product_id FROM inicio x
        UNION SELECT x.location_id, x.product_id FROM recargas x
        UNION SELECT x.location_id, x.product_id FROM vendido x
        UNION SELECT x.location_id, x.product_id FROM saldo x WHERE x.quantity <> 0
        UNION SELECT x.location_id, x.product_id FROM alertas x WHERE x.location_id IN (SELECT barras.id FROM barras)
    )
    SELECT k.location_id,
           br.name,
           k.product_id,
           p.name,
           COALESCE(i.quantity, 0),
           COALESCE(r.quantity, 0)::bigint,
           COALESCE(vd.quantity, 0)::bigint,
           CASE WHEN w.is_open THEN COALESCE(sa.quantity, 0) ELSE COALESCE(ci.quantity, sa.quantity, 0) END,
           CASE WHEN w.is_open THEN COALESCE(vd.last_hour, 0)::bigint ELSE NULL END,
           CASE WHEN w.is_open AND COALESCE(vd.last_hour, 0) > 0
                THEN floor(GREATEST(COALESCE(sa.quantity, 0), 0) * 60.0 / vd.last_hour)::integer END,
           al.product_id IS NOT NULL
      FROM claves k
      CROSS JOIN w
      JOIN barras br         ON br.id = k.location_id
      JOIN public.products p ON p.id = k.product_id AND p.club_id = p_club_id AND p.kind = 'product'
      LEFT JOIN inicio i     ON i.location_id = k.location_id AND i.product_id = k.product_id
      LEFT JOIN cierre ci    ON ci.location_id = k.location_id AND ci.product_id = k.product_id
      LEFT JOIN saldo sa     ON sa.location_id = k.location_id AND sa.product_id = k.product_id
      LEFT JOIN recargas r   ON r.location_id = k.location_id AND r.product_id = k.product_id
      LEFT JOIN vendido vd   ON vd.location_id = k.location_id AND vd.product_id = k.product_id
      LEFT JOIN alertas al   ON al.location_id = k.location_id AND al.product_id = k.product_id
     ORDER BY br.name, p.name
$$;
COMMENT ON FUNCTION public.dashboard_bar_stock(uuid, uuid) IS
    'Dashboard: por barra y producto, inicio, recargas, vendido y saldo de la noche, ritmo de la ultima hora y alertas de stock abiertas.';

-- ---------------------------------------------------------------------
-- G) Alertas de control del club (seccion 8): solo cuantas hay de cada una.
--    No recalcula nada: cuenta las filas de cada vista de control.
-- ---------------------------------------------------------------------
CREATE FUNCTION public.dashboard_alert_counts(p_club_id uuid)
RETURNS TABLE (alert text, issues bigint)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT 'stock_alerts', count(*) FROM public.stock_alerts x WHERE x.club_id = p_club_id AND x.status = 'open'
    UNION ALL
    SELECT 'sync_errors', count(*) FROM public.sync_errors x WHERE x.club_id = p_club_id AND x.resolved_at IS NULL
    UNION ALL
    SELECT 'sale_tax_issues', count(*) FROM public.v_sale_tax_issues x WHERE x.club_id = p_club_id
    UNION ALL
    SELECT 'sale_promotion_issues', count(*) FROM public.v_sale_promotion_issues x WHERE x.club_id = p_club_id
    UNION ALL
    SELECT 'rrpp_issues', count(*) FROM public.v_rrpp_issues x WHERE x.club_id = p_club_id
    UNION ALL
    SELECT 'sales_integrity_issues', count(*) FROM public.v_sales_integrity_issues x WHERE x.club_id = p_club_id
    UNION ALL
    SELECT 'ticket_number_conflicts', count(*) FROM public.v_ticket_number_conflicts x WHERE x.club_id = p_club_id
    UNION ALL
    SELECT 'bar_redemption_issues', count(*) FROM public.v_bar_redemption_issues x WHERE x.club_id = p_club_id
    UNION ALL
    SELECT 'pos_upload_issues', count(*) FROM public.v_pos_upload_issues x WHERE x.club_id = p_club_id
    UNION ALL
    SELECT 'bar_stock_transfer_issues', count(*) FROM public.v_bar_stock_transfer_issues x WHERE x.club_id = p_club_id
    UNION ALL
    SELECT 'online_charge_issues', count(*) FROM public.v_online_charge_issues x WHERE x.club_id = p_club_id
$$;
COMMENT ON FUNCTION public.dashboard_alert_counts(uuid) IS
    'Dashboard: cuantas alertas de control hay en el club (stock, sincronizacion, impuestos, promociones, RRPP, integridad, barra, posnet, Caja online).';

-- ---------------------------------------------------------------------
-- H) Noches del club para elegir y comparar: jornada (regla 27), dia de la
--    semana de la jornada (1 = lunes), duracion y totales de la noche (sin
--    las ventas fuera de noche).
-- ---------------------------------------------------------------------
CREATE VIEW public.v_dashboard_nights
WITH (security_invoker = true) AS
SELECT n.id                                   AS night_id,
       n.club_id,
       n.started_at,
       n.ended_at,
       d.business_day,
       extract(isodow FROM d.business_day)::integer AS business_weekday,
       floor(extract(epoch FROM (COALESCE(n.ended_at, GREATEST(now(), n.started_at)) - n.started_at)) / 60)::integer
                                              AS duration_minutes,
       COALESCE(t.tickets, 0)                 AS tickets,
       COALESCE(t.gross_total, 0)             AS gross_total,
       COALESCE(t.tax_total, 0)               AS tax_total,
       COALESCE(t.gross_total, 0) - COALESCE(t.tax_total, 0) AS net_total
  FROM public.club_nights n
  JOIN public.clubs c ON c.id = n.club_id
  CROSS JOIN LATERAL (
        SELECT ((n.started_at AT TIME ZONE c.timezone) - make_interval(hours => c.business_day_start_hour))::date
               AS business_day
       ) d
  LEFT JOIN LATERAL (
        SELECT count(*) AS tickets,
               sum(s.total) AS gross_total,
               sum((SELECT sum(st.amount) FROM public.sale_taxes st
                     WHERE st.sale_id = s.id AND st.club_id = s.club_id)) AS tax_total
          FROM public.sales s
         WHERE s.night_id = n.id AND s.club_id = n.club_id
           AND NOT COALESCE(s.created_at_device > n.ended_at, false)
       ) t ON true;
COMMENT ON VIEW public.v_dashboard_nights IS
    'Dashboard: noches del club con su jornada, dia de la semana, duracion y totales (bruto, impuestos, neto, tickets) sin las ventas fuera de noche.';

-- ---------------------------------------------------------------------
-- I) SEGURIDAD: el panel solo lee. Nada para anon.
-- ---------------------------------------------------------------------
REVOKE ALL ON public.v_dashboard_nights FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.v_dashboard_nights TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.dashboard_night_window(uuid, uuid, uuid, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.dashboard_night_sales(uuid, uuid, uuid, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.dashboard_night_kpis(uuid, uuid, uuid, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.dashboard_night_series(uuid, uuid, integer, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.dashboard_night_breakdown(uuid, uuid, text, uuid, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.dashboard_bar_stock(uuid, uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.dashboard_alert_counts(uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.dashboard_night_window(uuid, uuid, uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.dashboard_night_sales(uuid, uuid, uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.dashboard_night_kpis(uuid, uuid, uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.dashboard_night_series(uuid, uuid, integer, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.dashboard_night_breakdown(uuid, uuid, text, uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.dashboard_bar_stock(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.dashboard_alert_counts(uuid) TO authenticated, service_role;

COMMIT;
