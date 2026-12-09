-- PRUEBA 300: reservas de mesas y venta antes de la noche (archivo 38,
-- decidido por el duenio del proyecto el 2026-12-09).
--   * Sin noche abierta, el Cajero Movil reserva (sin cobrar), vende o sena
--     una mesa "para la proxima noche"; el panel tambien reserva. Los
--     pedidos esperan a la noche.
--   * Al iniciar la noche, reservas, cobros y ventas pasan a esa noche: la
--     plata suma en su resumen de caja y en el Dashboard, y deja de estar
--     fuera de noche.
--   * Sena y resto: la mesa queda Vendida al pagarse entera; el inicio de
--     consumicion se usa solo con la mesa pagada entera.
--   * Cancelar: el Cajero Movil solo una reserva sin cobrar; el panel
--     cualquiera (con motivo).
--   * Al parar la noche las reservas sin pagar entera vencen y la mesa
--     queda libre; una sena vencida queda para devolver.
--   * Guardas: la noche de una venta o de un cobro solo pasa de NULL a la
--     noche que se inicia; una reserva vence sola; el panel no escribe
--     noche, venta, autor ni vencimiento. Aislamiento, encargado, anon.
BEGIN;
\ir fixture.sql

UPDATE public.cash_registers SET name = 'Caja Mesas' WHERE id = '20000000-0000-0000-0000-000000000002';
INSERT INTO auth.users (id, email) VALUES ('eeeeeeee-0000-0000-0000-0000000000e1', 'marta@test.com');
INSERT INTO public.users (id, club_id, full_name, role, email, auth_user_id) VALUES
    ('30000000-0000-0000-0000-0000000000e1', 'c0000000-0000-0000-0000-00000000000a', 'Marta', 'cashier_mobile',
     'marta@test.com', 'eeeeeeee-0000-0000-0000-0000000000e1');
INSERT INTO public.staff_assignments (club_id, user_id, cash_register_id) VALUES
    ('c0000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-0000000000e1', '20000000-0000-0000-0000-000000000002');
-- Impuesto de 10 % al efectivo
INSERT INTO public.taxes (id, club_id, name, kind, percentage) VALUES
    ('80000000-0000-0000-0000-0000000000f1', 'c0000000-0000-0000-0000-00000000000a', 'IIBB', 'percentage', 10);
INSERT INTO public.tax_payment_methods (club_id, tax_id, method) VALUES
    ('c0000000-0000-0000-0000-00000000000a', '80000000-0000-0000-0000-0000000000f1', 'cash');

-- Mesas 5 ($100.000, inicio $50.000), 6 ($30.000), 7 (sin precio), 8 ($20.000), 9 ($40.000), 10 ($10.000)
INSERT INTO public.venue_floors (id, club_id, name) VALUES
    ('f1000000-0000-0000-0000-0000000000f1', 'c0000000-0000-0000-0000-00000000000a', 'PB');
INSERT INTO public.venue_items (id, club_id, floor_id, kind, x, y, width, height, table_number, price, consumption_amount) VALUES
    ('1e000000-0000-0000-0000-0000000000f5', 'c0000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-0000000000f1', 'table', 1, 1, 1, 1, 5, 100000, 50000),
    ('1e000000-0000-0000-0000-0000000000f6', 'c0000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-0000000000f1', 'table', 3, 1, 1, 1, 6, 30000, NULL),
    ('1e000000-0000-0000-0000-0000000000f7', 'c0000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-0000000000f1', 'table', 5, 1, 1, 1, 7, NULL, NULL),
    ('1e000000-0000-0000-0000-0000000000f8', 'c0000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-0000000000f1', 'table', 7, 1, 1, 1, 8, 20000, NULL),
    ('1e000000-0000-0000-0000-0000000000f9', 'c0000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-0000000000f1', 'table', 9, 1, 1, 1, 9, 40000, NULL),
    ('1e000000-0000-0000-0000-0000000000fa', 'c0000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-0000000000f1', 'table', 11, 1, 1, 1, 10, 10000, NULL);

-- ---------------------------------------------------------------------
-- 1) Antes de la noche: reservar, vender y senar
-- ---------------------------------------------------------------------
DO $$
DECLARE
    b  public.table_bookings;
    ch public.online_charges;
BEGIN
    ASSERT NOT EXISTS (SELECT 1 FROM public.club_nights WHERE club_id = 'c0000000-0000-0000-0000-00000000000a'),
           'No hay noche';
    ASSERT (SELECT bool_and(NOT night_open AND status = 'free')
              FROM private.mobile_tables('c0000000-0000-0000-0000-00000000000a')),
           'Sin noche se ven las mesas, todas libres';

    -- Reserva sin cobrar de la mesa 6
    PERFORM public.t_expect_error($q$ SELECT private.mobile_table_reserve(gen_random_uuid(), 'eeeeeeee-0000-0000-0000-0000000000e1',
        '1e000000-0000-0000-0000-0000000000f6', '  ', NULL) $q$, 'nombre del cliente');
    PERFORM public.t_expect_error($q$ SELECT private.mobile_table_reserve(gen_random_uuid(), 'eeeeeeee-0000-0000-0000-0000000000e1',
        '1e000000-0000-0000-0000-0000000000f7', 'Gomez', NULL) $q$, 'no tiene precio');
    PERFORM public.t_expect_error($q$ SELECT private.mobile_table_reserve(gen_random_uuid(), 'eeeeeeee-0000-0000-0000-0000000000e1',
        '1e000000-0000-0000-0000-0000000000f6', 'Gomez', 'llamame') $q$, 'table_bookings_phone_check');
    PERFORM public.t_expect_error($q$ SELECT private.mobile_table_reserve(gen_random_uuid(), '30000000-0000-0000-0000-000000000001',
        '1e000000-0000-0000-0000-0000000000f6', 'Gomez', NULL) $q$, 'No sos un Cajero Movil');
    b := private.mobile_table_reserve('b0000000-0000-0000-0000-0000000000f6', 'eeeeeeee-0000-0000-0000-0000000000e1',
        '1e000000-0000-0000-0000-0000000000f6', ' Gomez ', '+54 11 5555-0000');
    ASSERT b.night_id IS NULL AND b.sale_id IS NULL AND b.price = 30000 AND b.table_number = 6
           AND b.customer_name = 'Gomez' AND b.created_by_type = 'user'
           AND b.created_by_id = '30000000-0000-0000-0000-0000000000e1',
           'Reserva para la proxima noche con la foto de la mesa y quien la hizo';
    b := private.mobile_table_reserve('b0000000-0000-0000-0000-0000000000f6', 'eeeeeeee-0000-0000-0000-0000000000e1',
        '1e000000-0000-0000-0000-0000000000f6', 'Otro', NULL);
    ASSERT b.customer_name = 'Gomez', 'Reintento: la misma reserva';
    PERFORM public.t_expect_error($q$ SELECT private.mobile_table_reserve(gen_random_uuid(), 'eeeeeeee-0000-0000-0000-0000000000e1',
        '1e000000-0000-0000-0000-0000000000f6', 'Lopez', NULL) $q$, 'ya esta reservada o vendida');

    -- Mesa 5 vendida entera en efectivo, para la proxima noche
    ch := private.mobile_charge_create('c1000000-0000-0000-0000-0000000000f5', 'eeeeeeee-0000-0000-0000-0000000000e1',
        '1e000000-0000-0000-0000-0000000000f5', 'Perez', NULL, NULL, false, 100000);
    ASSERT ch.status = 'approved' AND ch.night_id IS NULL AND ch.total = 100000, 'Venta de mesa sin noche';
    ASSERT (SELECT night_id IS NULL AND status = 'delivered' FROM public.sales WHERE id = ch.id),
           'La venta nace sin noche (todavia fuera de noche)';
    ASSERT EXISTS (SELECT 1 FROM public.v_sales_outside_night WHERE sale_id = ch.id), 'Hasta iniciar, fuera de noche';

    -- Mesa 8 con sena de $5.000 en efectivo
    PERFORM public.t_expect_error($q$ SELECT private.mobile_charge_create(gen_random_uuid(), 'eeeeeeee-0000-0000-0000-0000000000e1',
        '1e000000-0000-0000-0000-0000000000f8', 'Diaz', NULL, NULL, false, 0, 20001) $q$, 'hasta 20000');
    PERFORM public.t_expect_error($q$ SELECT private.mobile_charge_create(gen_random_uuid(), 'eeeeeeee-0000-0000-0000-0000000000e1',
        '1e000000-0000-0000-0000-0000000000f8', 'Diaz', NULL, NULL, false, 0, 0) $q$, 'mayor a cero');
    PERFORM public.t_expect_error($q$ SELECT private.mobile_charge_create(gen_random_uuid(), 'eeeeeeee-0000-0000-0000-0000000000e1',
        '1e000000-0000-0000-0000-0000000000f8', 'Diaz', NULL, NULL, false, 6000, 5000) $q$, 'no puede superar');
    ch := private.mobile_charge_create('c1000000-0000-0000-0000-0000000000f8', 'eeeeeeee-0000-0000-0000-0000000000e1',
        '1e000000-0000-0000-0000-0000000000f8', 'Diaz', NULL, NULL, false, 5000, 5000);
    ASSERT ch.status = 'approved' AND ch.total = 5000 AND ch.table_price = 20000, 'Sena aprobada';
    ASSERT (SELECT taxes -> 0 ->> 'amount' FROM public.online_charges WHERE id = ch.id)::numeric = 500,
           'La sena paga sus impuestos sobre lo cobrado';

    ASSERT (SELECT string_agg(table_number || ':' || status || ':' || paid, ',' ORDER BY table_number)
              FROM private.mobile_tables('c0000000-0000-0000-0000-00000000000a') WHERE status <> 'free')
         = '5:sold:100000.00,6:reserved:0.00,8:deposit:5000.00',
           'Estados para la proxima noche: vendida, reservada y senada';
    ASSERT (SELECT credit_left IS NULL FROM private.mobile_tables('c0000000-0000-0000-0000-00000000000a') WHERE table_number = 8),
           'Una mesa senada no tiene inicio para usar';
    -- Pedido sin noche: no
    PERFORM public.t_expect_error($q$ SELECT private.mobile_charge_create(gen_random_uuid(), 'eeeeeeee-0000-0000-0000-0000000000e1',
        NULL, NULL, 'c1000000-0000-0000-0000-0000000000f5', '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]',
        true, 0) $q$, 'los pedidos se cobran con la noche iniciada');

    -- Cancelar: el Cajero Movil no cancela una mesa con plata
    PERFORM public.t_expect_error($q$ SELECT private.mobile_booking_cancel('c1000000-0000-0000-0000-0000000000f8',
        'eeeeeeee-0000-0000-0000-0000000000e1', 'no vino') $q$, 'ya tiene plata cobrada');
    PERFORM public.t_expect_error($q$ SELECT private.mobile_booking_cancel('b0000000-0000-0000-0000-0000000000f6',
        'eeeeeeee-0000-0000-0000-0000000000e1', '  ') $q$, 'hace falta un motivo');
END $$;

-- El panel reserva la mesa 9 (sin cobrar); no escribe noche, venta ni autor
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a1');
INSERT INTO public.table_bookings (id, club_id, item_id, customer_name, customer_phone)
VALUES ('b0000000-0000-0000-0000-0000000000f9', 'c0000000-0000-0000-0000-00000000000a',
        '1e000000-0000-0000-0000-0000000000f9', 'Sosa', '1155550000')
RETURNING id;
DO $$ BEGIN
    ASSERT (SELECT status = 'reserved' AND night_id IS NULL AND sold_by_name = 'Ana' AND paid_amount = 0
                   AND created_by_type = 'platform_admin' AND customer_phone = '1155550000'
              FROM public.v_table_bookings WHERE id = 'b0000000-0000-0000-0000-0000000000f9'),
           'El panel ve su reserva con quien la hizo';
    PERFORM public.t_expect_error($q$ INSERT INTO public.table_bookings (id, club_id, item_id, customer_name, night_id)
        VALUES (gen_random_uuid(), 'c0000000-0000-0000-0000-00000000000a', '1e000000-0000-0000-0000-0000000000fa', 'X',
                NULL) $q$, 'permission denied');
    PERFORM public.t_expect_error($q$ INSERT INTO public.table_bookings (id, club_id, item_id, customer_name, sale_id)
        VALUES (gen_random_uuid(), 'c0000000-0000-0000-0000-00000000000a', '1e000000-0000-0000-0000-0000000000fa', 'X',
                'c1000000-0000-0000-0000-0000000000f5') $q$, 'permission denied');
    PERFORM public.t_expect_error($q$ INSERT INTO public.table_bookings (id, club_id, item_id)
        VALUES (gen_random_uuid(), 'c0000000-0000-0000-0000-00000000000a', '1e000000-0000-0000-0000-0000000000fa') $q$,
        'nombre del cliente');
    PERFORM public.t_expect_error($q$ INSERT INTO public.table_bookings (id, club_id, item_id, customer_name)
        VALUES (gen_random_uuid(), 'c0000000-0000-0000-0000-00000000000a', '1e000000-0000-0000-0000-0000000000f5', 'X') $q$,
        'ya esta reservada o vendida');
    PERFORM public.t_expect_error($q$ UPDATE public.table_bookings SET expired_at = now()
        WHERE id = 'b0000000-0000-0000-0000-0000000000f9' $q$, 'permission denied');
END $$;
SELECT public.t_logout();

-- El Cajero Movil cancela la reserva de la mesa 9 (sin cobrar)
DO $$
DECLARE
    b public.table_bookings;
BEGIN
    b := private.mobile_booking_cancel('b0000000-0000-0000-0000-0000000000f9', 'eeeeeeee-0000-0000-0000-0000000000e1',
                                       ' No viene ');
    ASSERT b.cancelled_at IS NOT NULL AND b.cancel_reason = 'No viene' AND b.cancelled_by_type = 'user'
           AND b.cancelled_by_id = '30000000-0000-0000-0000-0000000000e1', 'Cancelada por Marta';
    ASSERT EXISTS (SELECT 1 FROM public.audit_log WHERE entity_id = b.id AND action = 'table_booking.cancelled'
                      AND actor_id = '30000000-0000-0000-0000-0000000000e1'), 'Cancelacion en el historial';
    ASSERT EXISTS (SELECT 1 FROM public.audit_log WHERE entity_id = b.id AND action = 'table_booking.reserved'
                      AND actor_type = 'platform_admin'), 'Reserva del panel en el historial';
    ASSERT EXISTS (SELECT 1 FROM public.audit_log WHERE entity_id = 'b0000000-0000-0000-0000-0000000000f6'
                      AND action = 'table_booking.reserved' AND actor_id = '30000000-0000-0000-0000-0000000000e1'
                      AND details ->> 'customer_name' = 'Gomez'), 'Reserva del Cajero Movil en el historial';
    ASSERT (SELECT status FROM private.mobile_tables('c0000000-0000-0000-0000-00000000000a') WHERE table_number = 9) = 'free',
           'La mesa 9 vuelve a estar libre';
END $$;

-- ---------------------------------------------------------------------
-- 2) Iniciar la noche (desde el panel): todo pasa a la noche
-- ---------------------------------------------------------------------
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a1');
INSERT INTO public.club_nights (club_id) VALUES ('c0000000-0000-0000-0000-00000000000a')
RETURNING id;
SELECT public.t_logout();
DO $$ BEGIN
    ASSERT (SELECT count(*) FROM public.table_bookings
             WHERE club_id = 'c0000000-0000-0000-0000-00000000000a' AND night_id IS NULL) = 0,
           'Las reservas (tambien la cancelada) tomaron la noche';
    ASSERT (SELECT count(*) FROM public.online_charges WHERE night_id = (SELECT n.id FROM public.club_nights n WHERE n.club_id = 'c0000000-0000-0000-0000-00000000000a')) = 2
       AND (SELECT count(*) FROM public.sales WHERE night_id = (SELECT n.id FROM public.club_nights n WHERE n.club_id = 'c0000000-0000-0000-0000-00000000000a')) = 2,
           'Los cobros y las ventas de antes tomaron la noche';
    ASSERT NOT EXISTS (SELECT 1 FROM public.v_sales_outside_night
                        WHERE club_id = 'c0000000-0000-0000-0000-00000000000a'), 'Ya no estan fuera de noche';
    ASSERT (SELECT cash_sales = 105000 FROM public.v_night_register_summary
             WHERE night_id = (SELECT n.id FROM public.club_nights n WHERE n.club_id = 'c0000000-0000-0000-0000-00000000000a') AND cash_register_id = '20000000-0000-0000-0000-000000000002'),
           'La plata de antes suma en el efectivo de la Caja Mesas de esta noche';
    ASSERT (SELECT gross_total FROM public.dashboard_night_kpis('c0000000-0000-0000-0000-00000000000a',
                                                                (SELECT n.id FROM public.club_nights n WHERE n.club_id = 'c0000000-0000-0000-0000-00000000000a'))) = 105000,
           'Y en el Dashboard';
    ASSERT (SELECT sum(gross_total) FROM public.dashboard_night_series('c0000000-0000-0000-0000-00000000000a',
                                                                       (SELECT n.id FROM public.club_nights n WHERE n.club_id = 'c0000000-0000-0000-0000-00000000000a'), 15, 'start')) = 105000,
           'Tambien en la serie';
    ASSERT (SELECT bool_and(night_open) FROM private.mobile_tables('c0000000-0000-0000-0000-00000000000a')),
           'Ahora la noche esta abierta';
    ASSERT (SELECT string_agg(table_number || ':' || status, ',' ORDER BY table_number)
              FROM private.mobile_tables('c0000000-0000-0000-0000-00000000000a') WHERE status <> 'free')
         = '5:sold,6:reserved,8:deposit', 'Las mismas mesas siguen tomadas en la noche';
    -- Guardas: la noche de una venta o de un cobro no cambia mas
    PERFORM public.t_expect_error($q$ UPDATE public.sales SET night_id = NULL
        WHERE id = 'c1000000-0000-0000-0000-0000000000f5' $q$, 'solo puede cambiar el estado');
    PERFORM public.t_expect_error($q$ UPDATE public.online_charges SET night_id = NULL
        WHERE id = 'c1000000-0000-0000-0000-0000000000f5' $q$, 'no cambia');
    PERFORM public.t_expect_error($q$ UPDATE public.table_bookings SET night_id = NULL
        WHERE id = 'c1000000-0000-0000-0000-0000000000f5' $q$, 'no cambia');
    PERFORM public.t_expect_error($q$ UPDATE public.table_bookings SET expired_at = now()
        WHERE id = 'b0000000-0000-0000-0000-0000000000f6' $q$, 'vence sola');
END $$;

-- Una venta comun sin noche no toma la noche por su cuenta
DO $$ BEGIN
    INSERT INTO public.sales (id, club_id, cash_register_id, cash_shift_id, cashier_user_id, ticket_number, total, created_at_device)
    VALUES ('5a000000-0000-0000-0000-0000000000f1', 'c0000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001',
            '50000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'C1-000001', 0, now());
    PERFORM public.t_expect_error($q$ UPDATE public.sales SET night_id = (SELECT n.id FROM public.club_nights n WHERE n.club_id = 'c0000000-0000-0000-0000-00000000000a')
        WHERE id = '5a000000-0000-0000-0000-0000000000f1' $q$, 'solo puede cambiar el estado');
END $$;

-- ---------------------------------------------------------------------
-- 3) Durante la noche: resto de la sena, pago de la reserva, pedidos
-- ---------------------------------------------------------------------
DO $$
DECLARE
    ch public.online_charges;
BEGIN
    -- Mesa 8: resto de $15.000 (sin monto = lo que falta)
    ch := private.mobile_charge_create('c2000000-0000-0000-0000-0000000000f8', 'eeeeeeee-0000-0000-0000-0000000000e1',
        '1e000000-0000-0000-0000-0000000000f8', 'Otro nombre', NULL, NULL, false, 15000);
    ASSERT ch.status = 'approved' AND ch.total = 15000 AND ch.table_booking_id = 'c1000000-0000-0000-0000-0000000000f8'
           AND ch.customer_name = 'Diaz' AND ch.night_id = (SELECT n.id FROM public.club_nights n WHERE n.club_id = 'c0000000-0000-0000-0000-00000000000a'),
           'El resto paga la reserva senada (el cliente es el de la reserva)';
    ASSERT (SELECT count(*) FROM public.table_bookings WHERE item_id = '1e000000-0000-0000-0000-0000000000f8') = 1,
           'El resto no crea otra reserva';
    ASSERT (SELECT status = 'sold' AND paid_amount = 20000 FROM public.v_table_bookings
             WHERE id = 'c1000000-0000-0000-0000-0000000000f8'), 'Mesa 8 vendida';
    PERFORM public.t_expect_error($q$ SELECT private.mobile_charge_create(gen_random_uuid(), 'eeeeeeee-0000-0000-0000-0000000000e1',
        '1e000000-0000-0000-0000-0000000000f8', NULL, NULL, NULL, false, 0) $q$, 'ya esta vendida');

    -- Mesa 6 (reservada sin cobrar): pedido sin inicio, y despues se paga entera
    ch := private.mobile_charge_create('c3000000-0000-0000-0000-0000000000f6', 'eeeeeeee-0000-0000-0000-0000000000e1',
        NULL, NULL, 'b0000000-0000-0000-0000-0000000000f6', '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]',
        true, 6000);
    ASSERT ch.status = 'approved' AND ch.credit_amount = 0, 'Una reserva sin pagar no tiene inicio que usar';
    ASSERT (SELECT status FROM public.sales WHERE id = ch.id) = 'pending', 'El pedido espera a Pedidos';
    ch := private.mobile_charge_create('c4000000-0000-0000-0000-0000000000f6', 'eeeeeeee-0000-0000-0000-0000000000e1',
        '1e000000-0000-0000-0000-0000000000f6', NULL, NULL, NULL, false, 30000);
    ASSERT (SELECT status FROM public.sales WHERE id = ch.id) = 'delivered', 'El pago de la mesa no va a Pedidos';
    ASSERT NOT EXISTS (SELECT 1 FROM public.v_mobile_orders WHERE sale_id = ch.id), 'Y no figura como pedido';
    ASSERT (SELECT status = 'sold' AND sale_id IS NULL AND paid_amount = 30000 FROM public.v_table_bookings
             WHERE id = 'b0000000-0000-0000-0000-0000000000f6'), 'Mesa 6 pagada entera';

    -- Mesa 5 (vendida antes de la noche): el inicio se usa
    ch := private.mobile_charge_create('c5000000-0000-0000-0000-0000000000f5', 'eeeeeeee-0000-0000-0000-0000000000e1',
        NULL, NULL, 'c1000000-0000-0000-0000-0000000000f5', '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]',
        true, 0);
    ASSERT ch.credit_amount = 6000, 'El inicio de la mesa vendida antes de la noche se usa en la noche';

    -- Mesa 10 reservada y mesa 9 senada durante la noche (no se pagan enteras)
    PERFORM private.mobile_table_reserve('b0000000-0000-0000-0000-0000000000fa', 'eeeeeeee-0000-0000-0000-0000000000e1',
        '1e000000-0000-0000-0000-0000000000fa', 'Ruiz', NULL);
    ch := private.mobile_charge_create('c1000000-0000-0000-0000-0000000000f9', 'eeeeeeee-0000-0000-0000-0000000000e1',
        '1e000000-0000-0000-0000-0000000000f9', 'Vega', NULL, NULL, false, 10000, 10000);
    ASSERT (SELECT night_id FROM public.table_bookings WHERE id = 'b0000000-0000-0000-0000-0000000000fa')
         = (SELECT n.id FROM public.club_nights n WHERE n.club_id = 'c0000000-0000-0000-0000-00000000000a'), 'Con la noche abierta, la reserva es de esa noche';

    ASSERT NOT EXISTS (SELECT 1 FROM public.v_sales_integrity_issues WHERE club_id = 'c0000000-0000-0000-0000-00000000000a'),
           'Sena, resto, venta y pedidos sin errores de integridad';
    ASSERT NOT EXISTS (SELECT 1 FROM public.v_sale_tax_issues WHERE club_id = 'c0000000-0000-0000-0000-00000000000a'),
           'Ni de impuestos';
END $$;

-- ---------------------------------------------------------------------
-- 4) Parar la noche: se reinicia todo
-- ---------------------------------------------------------------------
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a1');
UPDATE public.club_nights SET ended_at = now() WHERE id = (SELECT n.id FROM public.club_nights n WHERE n.club_id = 'c0000000-0000-0000-0000-00000000000a') RETURNING id;
SELECT public.t_logout();
DO $$ BEGIN
    ASSERT (SELECT string_agg(table_number::text, ',' ORDER BY table_number) FROM public.table_bookings
             WHERE club_id = 'c0000000-0000-0000-0000-00000000000a' AND expired_at IS NOT NULL) = '9,10',
           'Vencen la reserva sin cobrar y la senada; las pagadas enteras no';
    ASSERT (SELECT count(*) FROM public.audit_log WHERE action = 'table_booking.expired'
              AND actor_id = 'a0000000-0000-0000-0000-000000000001') = 2, 'Vencidas en el historial, con quien paro la noche';
    ASSERT (SELECT issue = 'expired_deposit' AND amount = 10000 FROM public.v_table_booking_issues
             WHERE booking_id = 'c1000000-0000-0000-0000-0000000000f9'), 'La sena vencida queda para devolver';
    ASSERT NOT EXISTS (SELECT 1 FROM public.v_table_booking_issues WHERE booking_id = 'b0000000-0000-0000-0000-0000000000fa'),
           'Una reserva sin cobrar que vence no es un problema';
    ASSERT (SELECT bool_and(status = 'free' AND NOT night_open) FROM private.mobile_tables('c0000000-0000-0000-0000-00000000000a')),
           'Todas las mesas libres para la proxima noche';
    PERFORM public.t_expect_error($q$ UPDATE public.table_bookings SET cancelled_at = now(), cancel_reason = 'x'
        WHERE id = 'b0000000-0000-0000-0000-0000000000fa' $q$, 'ya vencio');
    -- La mesa 5 se puede volver a reservar para la proxima noche
    PERFORM private.mobile_table_reserve(gen_random_uuid(), 'eeeeeeee-0000-0000-0000-0000000000e1',
        '1e000000-0000-0000-0000-0000000000f5', 'Nueva', NULL);
    ASSERT (SELECT status FROM private.mobile_tables('c0000000-0000-0000-0000-00000000000a') WHERE table_number = 5) = 'reserved',
           'Mesa 5 reservada para la proxima';
END $$;

-- El panel cancela una mesa con plata (queda para devolver)
SELECT public.t_login_as('bbbbbbbb-0000-0000-0000-0000000000b4');   -- Encargado A
INSERT INTO public.table_bookings (id, club_id, item_id, customer_name)
VALUES ('b0000000-0000-0000-0000-0000000000e8', 'c0000000-0000-0000-0000-00000000000a',
        '1e000000-0000-0000-0000-0000000000f8', 'Encargo') RETURNING id;
UPDATE public.table_bookings SET cancelled_at = now(), cancel_reason = 'Cambio de planes'
 WHERE id = 'b0000000-0000-0000-0000-0000000000e8' RETURNING id;
DO $$ BEGIN
    ASSERT (SELECT created_by_type = 'user' AND created_by_id = '30000000-0000-0000-0000-000000000004'
                   AND cancelled_by_id = '30000000-0000-0000-0000-000000000004'
              FROM public.table_bookings WHERE id = 'b0000000-0000-0000-0000-0000000000e8'),
           'El encargado reserva y cancela con su nombre';
END $$;
SELECT public.t_logout();

-- ---------------------------------------------------------------------
-- 5) Aislamiento y anon
-- ---------------------------------------------------------------------
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a2');   -- Luis, club B
DO $$ BEGIN
    ASSERT NOT EXISTS (SELECT 1 FROM public.v_table_bookings), 'Luis no ve las reservas del club A';
    PERFORM public.t_expect_error($q$ INSERT INTO public.table_bookings (id, club_id, item_id, customer_name)
        VALUES (gen_random_uuid(), 'c0000000-0000-0000-0000-00000000000a', '1e000000-0000-0000-0000-0000000000f6', 'X') $q$,
        'Solo se vende una mesa del plano');   -- no ve la mesa del club A (RLS)
    PERFORM public.t_expect_error($q$ INSERT INTO public.table_bookings (id, club_id, item_id, customer_name)
        VALUES (gen_random_uuid(), 'c0000000-0000-0000-0000-00000000000b', '1e000000-0000-0000-0000-0000000000f6', 'X') $q$,
        'Solo se vende una mesa del plano');
END $$;
SELECT public.t_logout();

SET LOCAL ROLE anon;
DO $$ BEGIN
    PERFORM public.t_expect_error($q$ SELECT 1 FROM public.table_bookings $q$, 'permission denied');
    PERFORM public.t_expect_error($q$ INSERT INTO public.table_bookings (id, club_id, item_id, customer_name)
        VALUES (gen_random_uuid(), 'c0000000-0000-0000-0000-00000000000a', '1e000000-0000-0000-0000-0000000000f6', 'X') $q$,
        'permission denied');
END $$;
RESET ROLE;

ROLLBACK;
