-- PRUEBA 250: Dashboard de la noche (archivo 35).
--   * Ventana: minuto 0 = inicio (o inicio de la jornada local), hasta
--     ahora o el cierre, corte "a la misma altura" de otra noche.
--   * Indicadores: bruto, impuestos, neto, tickets, unidades, costo, margen,
--     efectivo esperado (= v_night_register_summary), fuera de noche
--     aparte (= v_sales_list), completos y a la altura de otra noche.
--   * Serie por franja: franjas vacias, acumulados, alineacion por inicio y
--     por la hora local del club (zona horaria del club).
--   * Desglose por metodo (= v_night_tax_by_method), caja, barra, cajero/a y
--     producto (= v_sale_item_financials).
--   * Stock de la barra en la noche, alertas, noches con su jornada.
--   * Solo lectura (STABLE, SECURITY INVOKER), aislamiento, encargado, anon.
BEGIN;
\ir fixture.sql

-- Club C: otro club de Ana (sirve para ver que no se comparan noches de clubs distintos).
INSERT INTO public.clubs (id, name, slug, created_by_admin_id) VALUES
    ('c0000000-0000-0000-0000-00000000000c', 'Club C', 'club-c', 'a0000000-0000-0000-0000-000000000001');

-- Noches con horas fijas: los triggers ponen now(); se apagan solo aca.
ALTER TABLE public.club_nights DISABLE TRIGGER USER;
ALTER TABLE public.cash_register_floats DISABLE TRIGGER trg_cash_register_floats_before_insert;

-- N1: viernes 06/11 23:00 a 05:00 (-03). N2: viernes 13/11 22:00 a 04:00.
-- N3: abierta, empezo hace 90 minutos. NB: noche del Club B.
INSERT INTO public.club_nights (id, club_id, started_at, ended_at) VALUES
    ('d0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-00000000000a', '2026-11-06 23:00-03', '2026-11-07 05:00-03'),
    ('d0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-00000000000a', '2026-11-13 22:00-03', '2026-11-14 04:00-03'),
    ('d0000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-00000000000a', now() - interval '90 minutes', NULL),
    ('d0000000-0000-0000-0000-0000000000b1', 'c0000000-0000-0000-0000-00000000000b', '2026-11-06 23:00-03', '2026-11-07 05:00-03'),
    ('d0000000-0000-0000-0000-0000000000c1', 'c0000000-0000-0000-0000-00000000000c', '2026-11-06 22:00-03', '2026-11-07 02:00-03');
-- Cambio de N1: inicial 10000 al empezar y refuerzo 2000 a los 120 minutos.
INSERT INTO public.cash_register_floats (club_id, night_id, cash_register_id, kind, amount, created_at) VALUES
    ('c0000000-0000-0000-0000-00000000000a', 'd0000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'opening', 10000, '2026-11-06 23:00-03'),
    ('c0000000-0000-0000-0000-00000000000a', 'd0000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'top_up', 2000, '2026-11-07 01:00-03');
-- Foto de inicio de N3 en la Barra A.
INSERT INTO public.night_stock_snapshots (club_id, night_id, location_id, product_id, kind, quantity) VALUES
    ('c0000000-0000-0000-0000-00000000000a', 'd0000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-00000000000a', '40000000-0000-0000-0000-000000000001', 'opening', 5),
    ('c0000000-0000-0000-0000-00000000000a', 'd0000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-00000000000a', '40000000-0000-0000-0000-000000000002', 'opening', 8);
ALTER TABLE public.club_nights ENABLE TRIGGER USER;
ALTER TABLE public.cash_register_floats ENABLE TRIGGER trg_cash_register_floats_before_insert;

-- Recarga de N3: 4 Heineken del deposito a la Barra A hace 20 minutos (y 2 antes
-- de empezar la noche, que no cuentan como recarga de la noche).
INSERT INTO public.inventory_movements (club_id, location_id, product_id, movement_type, quantity, occurred_at) VALUES
    ('c0000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-0000000000ad', '40000000-0000-0000-0000-000000000002', 'purchase', 10, now() - interval '1 day'),
    ('c0000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-0000000000ad', '40000000-0000-0000-0000-000000000002', 'transfer_out', -2, now() - interval '3 hours'),
    ('c0000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-00000000000a', '40000000-0000-0000-0000-000000000002', 'transfer_in', 2, now() - interval '3 hours'),
    ('c0000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-0000000000ad', '40000000-0000-0000-0000-000000000002', 'transfer_out', -4, now() - interval '20 minutes'),
    ('c0000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-00000000000a', '40000000-0000-0000-0000-000000000002', 'transfer_in', 4, now() - interval '20 minutes');

-- Impuesto del 10 % sobre PIX.
INSERT INTO public.taxes (id, club_id, name, kind, percentage) VALUES
    ('60000000-0000-0000-0000-000000000250', 'c0000000-0000-0000-0000-00000000000a', 'IIBB', 'percentage', 10);

-- Venta de prueba: id, caja, cajero, ticket, producto, cantidad, precio, costo, hora, noche, pagos.
CREATE FUNCTION pg_temp.venta(p_id uuid, p_caja int, p_ticket text, p_producto int, p_cant int, p_precio numeric,
                              p_costo numeric, p_hora timestamptz, p_noche uuid, p_pagos jsonb)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    c constant uuid := 'c0000000-0000-0000-0000-00000000000a';
    pago record;
BEGIN
    INSERT INTO public.sales (id, club_id, cash_register_id, cash_shift_id, cashier_user_id, ticket_number, total,
                              created_at_device, night_id)
    VALUES (p_id, c, ('20000000-0000-0000-0000-00000000000' || p_caja)::uuid,
            ('50000000-0000-0000-0000-00000000000' || p_caja)::uuid, ('30000000-0000-0000-0000-00000000000' || p_caja)::uuid,
            p_ticket, p_cant * p_precio, p_hora, p_noche);
    INSERT INTO public.sale_items (id, club_id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, line_total)
    VALUES (gen_random_uuid(), c, p_id, ('40000000-0000-0000-0000-00000000000' || p_producto)::uuid,
            CASE p_producto WHEN 1 THEN 'Corona' ELSE 'Heineken' END, p_cant, p_precio, p_costo, p_cant * p_precio);
    FOR pago IN SELECT key, value::numeric AS amount FROM jsonb_each_text(p_pagos) LOOP
        INSERT INTO public.sale_payments (id, club_id, sale_id, method, amount)
        VALUES (gen_random_uuid(), c, p_id, pago.key, pago.amount);
    END LOOP;
END;
$$;
CREATE FUNCTION pg_temp.iibb(p_venta uuid, p_ratio numeric, p_monto numeric) RETURNS void LANGUAGE sql AS $$
    INSERT INTO public.sale_taxes (id, club_id, sale_id, tax_id, tax_name, kind, percentage, applies_to_methods, taxable_ratio, amount)
    VALUES (gen_random_uuid(), 'c0000000-0000-0000-0000-00000000000a', p_venta, '60000000-0000-0000-0000-000000000250',
            'IIBB', 'percentage', 10, 'pix', p_ratio, p_monto)
$$;

SELECT public.t_as_service();
-- N1: A1 +10 min Caja 1 Corona mixto 3000 efectivo + 2000 PIX (IIBB 200); A2 +40 Caja 2
-- 2 Heineken por transferencia; A3 +130 Caja 1 Heineken en efectivo; A4 despues de parar.
SELECT pg_temp.venta('e2500000-0000-0000-0000-0000000000a1', 1, 'C1-1', 1, 1, 5000, 1000, '2026-11-06 23:10-03',
                     'd0000000-0000-0000-0000-000000000001', '{"cash": 3000, "pix": 2000}');
SELECT pg_temp.iibb('e2500000-0000-0000-0000-0000000000a1', 0.4, 200);
SELECT pg_temp.venta('e2500000-0000-0000-0000-0000000000a2', 2, 'C2-1', 2, 2, 6000, 2000, '2026-11-06 23:40-03',
                     'd0000000-0000-0000-0000-000000000001', '{"transfer": 12000}');
SELECT pg_temp.venta('e2500000-0000-0000-0000-0000000000a3', 1, 'C1-2', 2, 1, 6000, 2000, '2026-11-07 01:10-03',
                     'd0000000-0000-0000-0000-000000000001', '{"cash": 6000}');
SELECT pg_temp.venta('e2500000-0000-0000-0000-0000000000a4', 2, 'C2-2', 1, 1, 5000, 1000, '2026-11-07 05:10-03',
                     'd0000000-0000-0000-0000-000000000001', '{"cash": 5000}');
-- N2: B1 22:20 Heineken en efectivo; B2 23:10 Corona por transferencia.
SELECT pg_temp.venta('e2500000-0000-0000-0000-0000000000b1', 1, 'C1-3', 2, 1, 6000, 2000, '2026-11-13 22:20-03',
                     'd0000000-0000-0000-0000-000000000002', '{"cash": 6000}');
SELECT pg_temp.venta('e2500000-0000-0000-0000-0000000000b2', 2, 'C2-3', 1, 1, 5000, 1000, '2026-11-13 23:10-03',
                     'd0000000-0000-0000-0000-000000000002', '{"transfer": 5000}');
-- N3 (en curso): C1 a los 10 minutos Corona por PIX (IIBB 500); C2 a los 60 Heineken en efectivo.
SELECT pg_temp.venta('e2500000-0000-0000-0000-0000000000c1', 1, 'C1-4', 1, 1, 5000, 1000, now() - interval '80 minutes',
                     'd0000000-0000-0000-0000-000000000003', '{"pix": 5000}');
SELECT pg_temp.iibb('e2500000-0000-0000-0000-0000000000c1', 1, 500);
SELECT pg_temp.venta('e2500000-0000-0000-0000-0000000000c2', 2, 'C2-4', 2, 1, 6000, 2000, now() - interval '30 minutes',
                     'd0000000-0000-0000-0000-000000000003', '{"cash": 6000}');
SELECT public.t_logout();

SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a1');   -- Ana, en el panel

-- ---------------------------------------------------------------------
-- 1) Ventana
-- ---------------------------------------------------------------------
DO $$
DECLARE
    c constant uuid := 'c0000000-0000-0000-0000-00000000000a';
    w record;
BEGIN
    SELECT * INTO w FROM public.dashboard_night_window(c, 'd0000000-0000-0000-0000-000000000001');
    ASSERT w.anchor_at = '2026-11-06 23:00-03' AND w.until_at = '2026-11-07 05:00-03', 'N1: minuto 0 al inicio, hasta el cierre';
    ASSERT w.elapsed_minutes = 360 AND NOT w.is_open AND w.cut_at IS NULL, 'N1: 360 minutos, cerrada, sin corte';
    SELECT * INTO w FROM public.dashboard_night_window(c, 'd0000000-0000-0000-0000-000000000003');
    ASSERT w.is_open AND w.elapsed_minutes = 90 AND w.until_at = now(), 'N3: abierta, 90 minutos hasta ahora';
    -- N1 a la altura de N3: 23:00 + 90 minutos
    SELECT * INTO w FROM public.dashboard_night_window(c, 'd0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000003');
    ASSERT w.cut_at = '2026-11-07 00:30-03', 'Corte de N1 a la altura de N3: 00:30';
    -- Por hora local: el minuto 0 es el inicio de la jornada (12:00 del club)
    SELECT * INTO w FROM public.dashboard_night_window(c, 'd0000000-0000-0000-0000-000000000002', NULL, 'clock');
    ASSERT w.anchor_at = '2026-11-13 12:00-03' AND w.elapsed_minutes = 960, 'N2 por reloj: desde las 12:00, 16 horas';
    -- N1 a la altura de N2 por reloj: N2 llego hasta las 04:00 -> N1 cortada a las 04:00
    SELECT * INTO w FROM public.dashboard_night_window(c, 'd0000000-0000-0000-0000-000000000001',
                                                       'd0000000-0000-0000-0000-000000000002', 'clock');
    ASSERT w.cut_at = '2026-11-07 04:00-03', 'Por reloj, N1 se corta a la misma hora: 04:00';
    -- Por inicio: N2 duro 6 horas -> N1 cortada a las 05:00
    SELECT * INTO w FROM public.dashboard_night_window(c, 'd0000000-0000-0000-0000-000000000001',
                                                       'd0000000-0000-0000-0000-000000000002');
    ASSERT w.cut_at = '2026-11-07 05:00-03', 'Por inicio, N1 se corta a las 6 horas';

    PERFORM public.t_expect_error($q$ SELECT * FROM public.dashboard_night_window('c0000000-0000-0000-0000-00000000000a',
        'd0000000-0000-0000-0000-000000000001', NULL, 'reloj') $q$, 'Alineacion invalida');
    -- La comparacion es entre noches del mismo club (regla 26)
    PERFORM public.t_expect_error($q$ SELECT * FROM public.dashboard_night_window('c0000000-0000-0000-0000-00000000000a',
        'd0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-0000000000b1') $q$, 'no es de este club');
    -- Ni siquiera con otro club propio: Ana ve el Club C, pero no se mezcla con el A
    PERFORM public.t_expect_error($q$ SELECT * FROM public.dashboard_night_kpis('c0000000-0000-0000-0000-00000000000a',
        'd0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-0000000000c1') $q$, 'no es de este club');
    ASSERT NOT EXISTS (SELECT 1 FROM public.dashboard_night_kpis('c0000000-0000-0000-0000-00000000000a',
                       'd0000000-0000-0000-0000-0000000000c1')), 'Noche del Club C pedida como del Club A: nada';
END $$;

-- ---------------------------------------------------------------------
-- 2) Indicadores: completos y a la misma altura
-- ---------------------------------------------------------------------
DO $$
DECLARE
    c  constant uuid := 'c0000000-0000-0000-0000-00000000000a';
    n1 constant uuid := 'd0000000-0000-0000-0000-000000000001';
    k record;
BEGIN
    SELECT * INTO k FROM public.dashboard_night_kpis(c, n1);
    ASSERT k.tickets = 3 AND k.gross_total = 23000, 'N1: 3 tickets, 23000 (sin la venta de despues de parar)';
    ASSERT k.tax_total = 200 AND k.net_total = 22800, 'N1: impuestos 200, neto 22800';
    ASSERT k.units = 4 AND k.cost_total = 7000 AND k.net_margin = 15800, 'N1: 4 unidades, costo 7000, margen 15800';
    ASSERT k.average_ticket = 7666.67, 'Ticket promedio 7666,67';
    ASSERT k.cash_sales = 14000 AND k.float_total = 12000 AND k.expected_cash = 26000,
        'Efectivo esperado = cambio 12000 + efectivo 14000 (tambien la venta de despues de parar: esta en la caja)';
    ASSERT k.outside_night_count = 1 AND k.outside_night_total = 5000, 'Fuera de noche aparte: 1 venta de 5000';
    ASSERT k.pending_pickups = 3 AND k.cut_minute IS NULL, '3 sin retirar, sin corte';
    -- Coincide con las vistas de Ventas
    ASSERT k.gross_total = (SELECT sum(total) FROM public.v_sales_list WHERE night_id = n1 AND NOT outside_night),
        'Bruto = v_sales_list de la noche (sin fuera de noche)';
    ASSERT k.tickets = (SELECT count(*) FROM public.v_sales_list WHERE night_id = n1 AND NOT outside_night), 'Tickets = v_sales_list';
    ASSERT k.outside_night_total = (SELECT sum(total) FROM public.v_sales_list WHERE night_id = n1 AND outside_night),
        'Fuera de noche = v_sales_list';
    ASSERT k.expected_cash = (SELECT sum(expected_cash) FROM public.v_night_register_summary WHERE night_id = n1),
        'Efectivo esperado = v_night_register_summary';
    ASSERT k.gross_total + k.outside_night_total = (SELECT sum(sales_total) FROM public.v_night_register_summary WHERE night_id = n1),
        'Bruto + fuera de noche = ventas del resumen de la noche';
    ASSERT k.tax_total = (SELECT sum(amount) FROM public.v_night_tax_by_method WHERE night_id = n1), 'Impuestos = v_night_tax_by_method';

    -- N1 a la altura de N3 (90 minutos): A1 y A2; el cambio del inicio; sin el refuerzo de los 120 minutos.
    SELECT * INTO k FROM public.dashboard_night_kpis(c, n1, 'd0000000-0000-0000-0000-000000000003');
    ASSERT k.cut_minute = 90, 'Cortada a los 90 minutos';
    ASSERT k.tickets = 2 AND k.gross_total = 17000 AND k.tax_total = 200 AND k.units = 3, 'A la altura: 2 tickets, 17000';
    ASSERT k.float_total = 10000 AND k.cash_sales = 3000 AND k.expected_cash = 13000, 'A la altura: cambio 10000 + efectivo 3000';
    ASSERT k.outside_night_count = 0, 'A la altura no hay fuera de noche todavia';

    -- Noche en curso
    SELECT * INTO k FROM public.dashboard_night_kpis(c, 'd0000000-0000-0000-0000-000000000003');
    ASSERT k.is_open AND k.elapsed_minutes = 90 AND k.gross_total = 11000 AND k.tax_total = 500 AND k.net_total = 10500,
        'N3 en vivo: 11000 bruto, 500 de impuestos, 10500 neto';
END $$;

-- ---------------------------------------------------------------------
-- 3) Serie por franja
-- ---------------------------------------------------------------------
DO $$
DECLARE
    c  constant uuid := 'c0000000-0000-0000-0000-00000000000a';
    n1 constant uuid := 'd0000000-0000-0000-0000-000000000001';
    r record;
BEGIN
    -- N1 en franjas de 15: de 0 a 360, tambien las vacias
    ASSERT (SELECT count(*) FROM public.dashboard_night_series(c, n1, 15)) = 25, 'N1: 25 franjas de 15 minutos';
    ASSERT (SELECT gross_total FROM public.dashboard_night_series(c, n1, 15) WHERE bucket_minute = 0) = 5000, 'A1 en la franja 0';
    ASSERT (SELECT gross_total FROM public.dashboard_night_series(c, n1, 15) WHERE bucket_minute = 30) = 12000, 'A2 en la franja 30';
    ASSERT (SELECT gross_total FROM public.dashboard_night_series(c, n1, 15) WHERE bucket_minute = 120) = 6000, 'A3 en la franja 120';
    ASSERT (SELECT gross_total FROM public.dashboard_night_series(c, n1, 15) WHERE bucket_minute = 15) = 0, 'Franja vacia en 0';
    ASSERT (SELECT bucket_start FROM public.dashboard_night_series(c, n1, 15) WHERE bucket_minute = 120) = '2026-11-07 01:00-03',
        'La franja 120 empieza a la 01:00';
    SELECT * INTO r FROM public.dashboard_night_series(c, n1, 15) ORDER BY bucket_minute DESC LIMIT 1;
    ASSERT r.bucket_minute = 360 AND r.cumulative_gross = 23000 AND r.cumulative_net = 22800 AND r.cumulative_tickets = 3,
        'El acumulado final coincide con los indicadores';
    ASSERT (SELECT sum(gross_total) FROM public.dashboard_night_series(c, n1, 5))
         = (SELECT gross_total FROM public.dashboard_night_kpis(c, n1)), 'Serie de 5 minutos suma lo mismo';
    ASSERT (SELECT sum(units) FROM public.dashboard_night_series(c, n1, 60)) = 4, 'Unidades por franja';

    -- Por hora local (jornada desde las 12:00): N1 empieza en el minuto 660 y N2 en el 600
    ASSERT (SELECT min(bucket_minute) FROM public.dashboard_night_series(c, n1, 60, 'clock')) = 660, 'N1 por reloj: desde las 23:00';
    ASSERT (SELECT gross_total FROM public.dashboard_night_series(c, n1, 60, 'clock') WHERE bucket_minute = 660) = 17000,
        'N1 por reloj: A1 y A2 en la franja de las 23';
    ASSERT (SELECT gross_total FROM public.dashboard_night_series(c, n1, 60, 'clock') WHERE bucket_minute = 780) = 6000,
        'N1 por reloj: A3 en la franja de la 01';
    ASSERT (SELECT gross_total FROM public.dashboard_night_series(c, 'd0000000-0000-0000-0000-000000000002', 60, 'clock')
             WHERE bucket_minute = 660) = 5000, 'N2 por reloj: B2 (23:10) en la franja de las 23, alineada con N1';
    ASSERT (SELECT gross_total FROM public.dashboard_night_series(c, 'd0000000-0000-0000-0000-000000000002', 60)
             WHERE bucket_minute = 60) = 5000, 'N2 por inicio: B2 a los 70 minutos, franja 60';

    -- Noche en curso: hasta ahora
    ASSERT (SELECT count(*) FROM public.dashboard_night_series(c, 'd0000000-0000-0000-0000-000000000003', 15)) = 7,
        'N3: 7 franjas hasta ahora';
    ASSERT (SELECT gross_total FROM public.dashboard_night_series(c, 'd0000000-0000-0000-0000-000000000003', 15)
             WHERE bucket_minute = 60) = 6000, 'N3: C2 a los 60 minutos';

    PERFORM public.t_expect_error($q$ SELECT * FROM public.dashboard_night_series('c0000000-0000-0000-0000-00000000000a',
        'd0000000-0000-0000-0000-000000000001', 7) $q$, 'Franja invalida');
END $$;

-- ---------------------------------------------------------------------
-- 4) Desglose
-- ---------------------------------------------------------------------
DO $$
DECLARE
    c  constant uuid := 'c0000000-0000-0000-0000-00000000000a';
    n1 constant uuid := 'd0000000-0000-0000-0000-000000000001';
    n3 constant uuid := 'd0000000-0000-0000-0000-000000000003';
    r record;
BEGIN
    -- Metodo: el mixto se reparte por sus pagos; el impuesto cae en PIX
    SELECT * INTO r FROM public.dashboard_night_breakdown(c, n1, 'method') WHERE item_key = 'cash';
    ASSERT r.gross_total = 9000 AND r.tickets = 2 AND r.tax_total = 0 AND r.item_label = 'Efectivo', 'Efectivo 9000 en 2 ventas';
    SELECT * INTO r FROM public.dashboard_night_breakdown(c, n1, 'method') WHERE item_key = 'pix';
    ASSERT r.gross_total = 2000 AND r.tax_total = 200 AND r.net_total = 1800, 'PIX 2000, impuesto 200, neto 1800';
    ASSERT (SELECT gross_total FROM public.dashboard_night_breakdown(c, n1, 'method') WHERE item_key = 'transfer') = 12000, 'Transferencia';
    ASSERT (SELECT sum(tax_total) FROM public.dashboard_night_breakdown(c, n1, 'method') WHERE item_key = 'pix')
         = (SELECT sum(amount) FROM public.v_night_tax_by_method WHERE night_id = n1 AND method = 'pix'),
        'Impuesto por metodo = v_night_tax_by_method';
    -- Caja, barra, cajero/a
    SELECT * INTO r FROM public.dashboard_night_breakdown(c, n1, 'register') WHERE item_label = 'Caja 1';
    ASSERT r.gross_total = 11000 AND r.tickets = 2 AND r.tax_total = 200 AND r.units = 2 AND r.cost_total = 3000
           AND r.net_margin = 7800, 'Caja 1: 11000, margen 7800';
    ASSERT (SELECT gross_total FROM public.dashboard_night_breakdown(c, n1, 'register') WHERE item_label = 'Caja 2') = 12000, 'Caja 2';
    ASSERT (SELECT sum(gross_total) FROM public.dashboard_night_breakdown(c, n1, 'bar')) = 23000
       AND (SELECT item_label FROM public.dashboard_night_breakdown(c, n1, 'bar')) = 'Barra A', 'Barra A: todo';
    ASSERT (SELECT gross_total FROM public.dashboard_night_breakdown(c, n1, 'cashier') WHERE item_label = 'Maria') = 12000, 'Maria';
    ASSERT (SELECT item_kind FROM public.dashboard_night_breakdown(c, n1, 'cashier') WHERE item_label = 'Juan') = 'cashier', 'Rol';
    -- Producto: con el mismo reparto de impuesto y costo que v_sale_item_financials
    SELECT * INTO r FROM public.dashboard_night_breakdown(c, n1, 'product') WHERE item_label = 'Heineken';
    ASSERT r.units = 3 AND r.gross_total = 18000 AND r.cost_total = 6000 AND r.item_kind = 'product', 'Heineken 3 u, 18000';
    SELECT * INTO r FROM public.dashboard_night_breakdown(c, n1, 'product') WHERE item_label = 'Corona';
    ASSERT r.units = 1 AND r.tax_total = 200 AND r.net_margin = 3800, 'Corona: impuesto 200, margen 3800';
    ASSERT (SELECT item_label FROM public.dashboard_night_breakdown(c, n1, 'product') LIMIT 1) = 'Heineken', 'Ordenado por lo vendido';
    ASSERT (SELECT sum(net_margin) FROM public.dashboard_night_breakdown(c, n1, 'product'))
         = (SELECT sum(f.net_margin) FROM public.v_sale_item_financials f
              JOIN public.v_sales_list s ON s.id = f.sale_id
             WHERE f.night_id = n1 AND NOT s.outside_night), 'Margen por producto = v_sale_item_financials';
    -- A la altura de N3 (90 minutos): sin A3
    ASSERT (SELECT gross_total FROM public.dashboard_night_breakdown(c, n1, 'method', n3) WHERE item_key = 'cash') = 3000,
        'Efectivo a la altura: 3000';
    ASSERT (SELECT gross_total FROM public.dashboard_night_breakdown(c, n1, 'register', n3) WHERE item_label = 'Caja 1') = 5000,
        'Caja 1 a la altura: 5000';
    PERFORM public.t_expect_error($q$ SELECT * FROM public.dashboard_night_breakdown('c0000000-0000-0000-0000-00000000000a',
        'd0000000-0000-0000-0000-000000000001', 'mesa') $q$, 'Desglose invalido');
END $$;

-- ---------------------------------------------------------------------
-- 5) Stock de la barra, alertas y noches
-- ---------------------------------------------------------------------
DO $$
DECLARE
    c  constant uuid := 'c0000000-0000-0000-0000-00000000000a';
    r record;
BEGIN
    SELECT * INTO r FROM public.dashboard_bar_stock(c, 'd0000000-0000-0000-0000-000000000003')
     WHERE product_name = 'Heineken';
    ASSERT r.location_name = 'Barra A' AND r.opening_quantity = 8 AND r.refill_quantity = 4 AND r.sold_quantity = 1,
        'Heineken: inicio 8, recarga 4, vendida 1';
    ASSERT r.current_quantity = 11 AND r.sold_last_hour = 1 AND r.minutes_left = 660 AND NOT r.open_alert,
        'Heineken: quedan 11, 1 por hora: 660 minutos';
    SELECT * INTO r FROM public.dashboard_bar_stock(c, 'd0000000-0000-0000-0000-000000000003')
     WHERE product_name = 'Corona';
    ASSERT r.current_quantity = -3 AND r.open_alert AND r.sold_quantity = 1 AND r.sold_last_hour = 0 AND r.minutes_left IS NULL,
        'Corona: saldo -3 con alerta abierta';
    ASSERT NOT EXISTS (SELECT 1 FROM public.dashboard_bar_stock(c, 'd0000000-0000-0000-0000-000000000003')
                        WHERE location_name = 'Deposito A'), 'Solo barras';
    -- Noche cerrada: sin ritmo
    ASSERT (SELECT bool_and(sold_last_hour IS NULL AND minutes_left IS NULL)
              FROM public.dashboard_bar_stock(c, 'd0000000-0000-0000-0000-000000000001')), 'Cerrada: sin ritmo';
    ASSERT (SELECT sold_quantity FROM public.dashboard_bar_stock(c, 'd0000000-0000-0000-0000-000000000001')
             WHERE product_name = 'Heineken')
         = (SELECT 3), 'N1: 3 Heineken vendidas';

    ASSERT (SELECT issues FROM public.dashboard_alert_counts(c) WHERE alert = 'stock_alerts') >= 1, 'Alerta de stock abierta';
    ASSERT (SELECT count(*) FROM public.dashboard_alert_counts(c)) = 11, 'Once controles';

    SELECT * INTO r FROM public.v_dashboard_nights WHERE night_id = 'd0000000-0000-0000-0000-000000000001';
    ASSERT r.business_day = '2026-11-06' AND r.business_weekday = 5 AND r.duration_minutes = 360, 'N1: jornada viernes 06/11';
    ASSERT r.tickets = 3 AND r.gross_total = 23000 AND r.tax_total = 200 AND r.net_total = 22800, 'N1: totales sin fuera de noche';
    ASSERT (SELECT duration_minutes FROM public.v_dashboard_nights WHERE night_id = 'd0000000-0000-0000-0000-000000000003') = 90,
        'N3: 90 minutos hasta ahora';
    ASSERT (SELECT count(*) FROM public.v_dashboard_nights) = 4, 'Ana ve las noches de sus clubs (A y C), no las del B';
    ASSERT (SELECT count(*) FROM public.v_dashboard_nights WHERE club_id = c) = 3, 'Tres noches del Club A';

    -- Solo lectura: STABLE e INVOKER
    ASSERT NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'dashboard\_%' AND pronamespace = 'public'::regnamespace
                          AND (prosecdef OR provolatile <> 's')), 'Funciones del Dashboard: STABLE y SECURITY INVOKER';
END $$;
SELECT public.t_logout();

-- ---------------------------------------------------------------------
-- 6) Zona horaria del club: la jornada se arma en la hora local
-- ---------------------------------------------------------------------
UPDATE public.clubs SET timezone = 'America/Mexico_City' WHERE id = 'c0000000-0000-0000-0000-00000000000a';
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a1');
DO $$ BEGIN
    -- 23:00 en Buenos Aires = 20:00 en Mexico: 8 horas desde las 12:00 locales
    ASSERT (SELECT min(bucket_minute) FROM public.dashboard_night_series('c0000000-0000-0000-0000-00000000000a',
             'd0000000-0000-0000-0000-000000000001', 60, 'clock')) = 480, 'Por reloj en Mexico: desde las 20:00 locales';
    ASSERT (SELECT anchor_at FROM public.dashboard_night_window('c0000000-0000-0000-0000-00000000000a',
             'd0000000-0000-0000-0000-000000000001', NULL, 'clock')) = '2026-11-06 12:00-06', 'Minuto 0 = 12:00 de Mexico';
END $$;
SELECT public.t_logout();
-- Jornada desde las 23: las 20:00 de Mexico del 06/11 son de la jornada del 05/11 (regla 27)
UPDATE public.clubs SET business_day_start_hour = 23 WHERE id = 'c0000000-0000-0000-0000-00000000000a';
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a1');
DO $$ BEGIN
    ASSERT (SELECT business_day FROM public.v_dashboard_nights WHERE night_id = 'd0000000-0000-0000-0000-000000000001')
         = '2026-11-05', 'Jornada en la hora local del club y su hora de inicio';
    ASSERT (SELECT anchor_at FROM public.dashboard_night_window('c0000000-0000-0000-0000-00000000000a',
             'd0000000-0000-0000-0000-000000000001', NULL, 'clock')) = '2026-11-05 23:00-06', 'Minuto 0 = 23:00 del 05/11';
END $$;
SELECT public.t_logout();

-- ---------------------------------------------------------------------
-- 7) Aislamiento, encargado y anon
-- ---------------------------------------------------------------------
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a2');   -- Luis, Club B
DO $$
DECLARE
    c  constant uuid := 'c0000000-0000-0000-0000-00000000000a';
    n1 constant uuid := 'd0000000-0000-0000-0000-000000000001';
BEGIN
    ASSERT NOT EXISTS (SELECT 1 FROM public.dashboard_night_window(c, n1)), 'Luis: sin ventana';
    ASSERT NOT EXISTS (SELECT 1 FROM public.dashboard_night_kpis(c, n1)), 'Luis: sin indicadores';
    ASSERT NOT EXISTS (SELECT 1 FROM public.dashboard_night_series(c, n1, 15)), 'Luis: sin serie';
    ASSERT NOT EXISTS (SELECT 1 FROM public.dashboard_night_breakdown(c, n1, 'product')), 'Luis: sin desglose';
    ASSERT NOT EXISTS (SELECT 1 FROM public.dashboard_bar_stock(c, n1)), 'Luis: sin stock';
    ASSERT (SELECT sum(issues) FROM public.dashboard_alert_counts(c)) = 0, 'Luis: sin alertas del Club A';
    ASSERT NOT EXISTS (SELECT 1 FROM public.v_dashboard_nights WHERE club_id = c), 'Luis: sin noches del Club A';
    -- Ni pasando su club con una noche ajena
    ASSERT NOT EXISTS (SELECT 1 FROM public.dashboard_night_kpis('c0000000-0000-0000-0000-00000000000b', n1)),
        'Una noche de otro club con el club propio: nada';
    ASSERT (SELECT tickets FROM public.dashboard_night_kpis('c0000000-0000-0000-0000-00000000000b',
             'd0000000-0000-0000-0000-0000000000b1')) = 0, 'Luis ve su noche, sin ventas';
END $$;
SELECT public.t_logout();

SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a1');   -- Ana con el club B
DO $$ BEGIN
    ASSERT NOT EXISTS (SELECT 1 FROM public.dashboard_night_kpis('c0000000-0000-0000-0000-00000000000b',
                       'd0000000-0000-0000-0000-0000000000b1')), 'Ana no ve la noche del Club B';
    ASSERT NOT EXISTS (SELECT 1 FROM public.dashboard_night_kpis('c0000000-0000-0000-0000-00000000000b',
                       'd0000000-0000-0000-0000-000000000001')), 'Club ajeno con noche propia: nada';
END $$;
SELECT public.t_logout();

SELECT public.t_login_as('bbbbbbbb-0000-0000-0000-0000000000b4');   -- Encargado A
DO $$ BEGIN
    ASSERT (SELECT gross_total FROM public.dashboard_night_kpis('c0000000-0000-0000-0000-00000000000a',
             'd0000000-0000-0000-0000-000000000001')) = 23000, 'El encargado ve el Dashboard de su club';
    ASSERT (SELECT count(*) FROM public.v_dashboard_nights) = 3, 'El encargado ve las noches';
END $$;
SELECT public.t_logout();

SET LOCAL ROLE anon;
SELECT public.t_expect_error($q$ SELECT * FROM public.dashboard_night_kpis('c0000000-0000-0000-0000-00000000000a',
    'd0000000-0000-0000-0000-000000000001') $q$, 'permission denied');
SELECT public.t_expect_error($q$ SELECT * FROM public.dashboard_night_series('c0000000-0000-0000-0000-00000000000a',
    'd0000000-0000-0000-0000-000000000001') $q$, 'permission denied');
SELECT public.t_expect_error($q$ SELECT * FROM public.dashboard_alert_counts('c0000000-0000-0000-0000-00000000000a') $q$,
    'permission denied');
SELECT public.t_expect_error('SELECT * FROM public.v_dashboard_nights', 'permission denied');
RESET ROLE;

ROLLBACK;
