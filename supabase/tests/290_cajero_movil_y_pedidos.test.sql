-- PRUEBA 290: Cajero Movil y Pedidos (archivo 38).
--   * Roles cashier_mobile (caja) y orders (barra): email sin PIN, rol fijo.
--   * Venta de mesa con el precio y el inicio que cargo el administrador:
--     venta entregada sin productos, con impuestos, y su table_bookings.
--     Una vigente por mesa y noche; una mesa cobrandose por QR no se vende
--     en otro celular; mesa sin precio no se vende.
--   * Pedido de una mesa vendida: el inicio de consumicion se descuenta una
--     vez por cobro y lo que sobra queda para el proximo (50.000 - 30.000 =
--     20.000); esa parte no paga impuestos (metodo table_credit); el pedido
--     nace pendiente y lo entrega Pedidos de su barra (idempotente).
--   * Varios Cajeros Moviles en la misma caja cobran en efectivo aunque
--     haya un QR pendiente; con QR, de a uno por caja (como la Caja online).
--   * Dashboard: lo pagado con el inicio no se suma dos veces.
--   * Pago tardio de una mesa ya vendida: la venta queda y la mesa nace
--     cancelada; cancelar una mesa cobrada la marca para devolver.
--   * Mesa vendida no se quita del plano; resumen de la caja con Consumo de
--     mesa aparte; sin errores de integridad ni de impuestos; panel solo
--     lee; aislamiento; anon.
BEGIN;
\ir fixture.sql

-- Caja 2 = "Caja Mesas" (vende desde la Barra A), con su caja de Mercado Pago.
UPDATE public.cash_registers SET name = 'Caja Mesas', mp_external_pos_id = 'MESAS'
 WHERE id = '20000000-0000-0000-0000-000000000002';
INSERT INTO public.inventory_locations (id, club_id, name, kind) VALUES
    ('10000000-0000-0000-0000-0000000000e9', 'c0000000-0000-0000-0000-00000000000a', 'Barra VIP', 'bar');
-- Heineken: 10 en la Barra A
SELECT private.mp_account_install('c0000000-0000-0000-0000-00000000000a', '111', 'Club A', false,
    'TEST-0000000000000000-000000-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb-111', 'secretowebhook1234567890',
    'platform_admin', 'a0000000-0000-0000-0000-000000000001');
-- Impuesto de 10 % al efectivo y a Mercado Pago
INSERT INTO public.taxes (id, club_id, name, kind, percentage) VALUES
    ('80000000-0000-0000-0000-0000000000e1', 'c0000000-0000-0000-0000-00000000000a', 'IIBB', 'percentage', 10);
INSERT INTO public.tax_payment_methods (club_id, tax_id, method) VALUES
    ('c0000000-0000-0000-0000-00000000000a', '80000000-0000-0000-0000-0000000000e1', 'cash'),
    ('c0000000-0000-0000-0000-00000000000a', '80000000-0000-0000-0000-0000000000e1', 'mercadopago');

-- Marta y Nico: Cajeros Moviles de la Caja Mesas. Paula: Pedidos de la Barra A. Pia: Pedidos de la Barra VIP.
INSERT INTO auth.users (id, email) VALUES
    ('eeeeeeee-0000-0000-0000-0000000000e1', 'marta@test.com'),
    ('eeeeeeee-0000-0000-0000-0000000000e2', 'nico@test.com'),
    ('eeeeeeee-0000-0000-0000-0000000000e3', 'paula@test.com'),
    ('eeeeeeee-0000-0000-0000-0000000000e4', 'pia@test.com');
INSERT INTO public.users (id, club_id, full_name, role, email, auth_user_id) VALUES
    ('30000000-0000-0000-0000-0000000000e1', 'c0000000-0000-0000-0000-00000000000a', 'Marta', 'cashier_mobile', 'marta@test.com', 'eeeeeeee-0000-0000-0000-0000000000e1'),
    ('30000000-0000-0000-0000-0000000000e2', 'c0000000-0000-0000-0000-00000000000a', 'Nico',  'cashier_mobile', 'nico@test.com',  'eeeeeeee-0000-0000-0000-0000000000e2'),
    ('30000000-0000-0000-0000-0000000000e3', 'c0000000-0000-0000-0000-00000000000a', 'Paula', 'orders',         'paula@test.com', 'eeeeeeee-0000-0000-0000-0000000000e3'),
    ('30000000-0000-0000-0000-0000000000e4', 'c0000000-0000-0000-0000-00000000000a', 'Pia',   'orders',         'pia@test.com',   'eeeeeeee-0000-0000-0000-0000000000e4');
INSERT INTO public.staff_assignments (club_id, user_id, cash_register_id, location_id) VALUES
    ('c0000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-0000000000e1', '20000000-0000-0000-0000-000000000002', NULL),
    ('c0000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-0000000000e2', '20000000-0000-0000-0000-000000000002', NULL),
    ('c0000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-0000000000e3', NULL, '10000000-0000-0000-0000-00000000000a'),
    ('c0000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-0000000000e4', NULL, '10000000-0000-0000-0000-0000000000e9');

-- Plano: mesa 5 ($100.000 con $50.000 de consumicion), mesa 6 ($30.000, sin
-- inicio), mesa 7 (sin precio), mesa 8 ($20.000).
INSERT INTO public.venue_floors (id, club_id, name) VALUES
    ('f1000000-0000-0000-0000-0000000000e1', 'c0000000-0000-0000-0000-00000000000a', 'Planta baja');
INSERT INTO public.venue_items (id, club_id, floor_id, kind, x, y, width, height, table_number, label, price, consumption_amount) VALUES
    ('1e000000-0000-0000-0000-000000000005', 'c0000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-0000000000e1', 'table', 1, 1, 1, 1, 5, 'Rosa', 100000, 50000),
    ('1e000000-0000-0000-0000-000000000006', 'c0000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-0000000000e1', 'table', 3, 1, 1, 1, 6, NULL, 30000, NULL),
    ('1e000000-0000-0000-0000-000000000007', 'c0000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-0000000000e1', 'table', 5, 1, 1, 1, 7, NULL, NULL, NULL),
    ('1e000000-0000-0000-0000-000000000008', 'c0000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-0000000000e1', 'table', 7, 1, 1, 1, 8, NULL, 20000, NULL);

-- ---------------------------------------------------------------------
-- 1) Roles
-- ---------------------------------------------------------------------
DO $$ BEGIN
    PERFORM public.t_expect_error($q$
        INSERT INTO public.users (club_id, full_name, role, username, pin_hash, email)
        VALUES ('c0000000-0000-0000-0000-00000000000a', 'X', 'cashier_mobile', 'x', '$h', 'x@test.com') $q$,
        'users_login_check');
    PERFORM public.t_expect_error($q$
        INSERT INTO public.users (club_id, full_name, role) VALUES ('c0000000-0000-0000-0000-00000000000a', 'X', 'orders') $q$,
        'users_login_check');
    PERFORM public.t_expect_error($q$
        UPDATE public.users SET role = 'cashier_online' WHERE id = '30000000-0000-0000-0000-0000000000e1' $q$, 'no cambia');
    PERFORM public.t_expect_error($q$
        UPDATE public.users SET role = 'orders' WHERE id = '30000000-0000-0000-0000-000000000001' $q$, 'no cambia');
    PERFORM public.t_expect_error($q$
        UPDATE public.staff_assignments SET cash_register_id = '20000000-0000-0000-0000-000000000001', location_id = NULL
         WHERE user_id = '30000000-0000-0000-0000-0000000000e3' $q$, 'se le asigna una barra');
    PERFORM public.t_expect_error($q$
        UPDATE public.staff_assignments SET cash_register_id = NULL, location_id = '10000000-0000-0000-0000-00000000000a'
         WHERE user_id = '30000000-0000-0000-0000-0000000000e1' $q$, 'se le asigna una caja');
    ASSERT (SELECT cash_register_name = 'Caja Mesas' AND is_mobile AND NOT is_rrpp
              FROM private.mobile_cashier('eeeeeeee-0000-0000-0000-0000000000e1')), 'Marta cobra en la Caja Mesas';
    ASSERT NOT EXISTS (SELECT 1 FROM private.online_cashier('eeeeeeee-0000-0000-0000-0000000000e1')),
           'El Cajero Movil no es una Caja online (no cobra sin mesa)';
    ASSERT NOT EXISTS (SELECT 1 FROM private.mobile_cashier('eeeeeeee-0000-0000-0000-0000000000e3')), 'Pedidos no cobra';
    ASSERT (SELECT location_name FROM private.orders_staff('eeeeeeee-0000-0000-0000-0000000000e3')) = 'Barra A',
           'Paula atiende la Barra A';
    ASSERT NOT EXISTS (SELECT 1 FROM private.orders_staff('eeeeeeee-0000-0000-0000-0000000000e1')), 'Marta no es Pedidos';
    ASSERT EXISTS (SELECT 1 FROM public.payment_methods WHERE code = 'table_credit' AND NOT active),
           'Consumo de mesa es un metodo interno (inactivo)';
    PERFORM public.t_expect_error($q$
        INSERT INTO public.tax_payment_methods (club_id, tax_id, method)
        VALUES ('c0000000-0000-0000-0000-00000000000a', '80000000-0000-0000-0000-0000000000e1', 'table_credit') $q$,
        'ya no se usa');
END $$;

-- Sin noche no se cobran pedidos (las mesas si: prueba 300)
DO $$ BEGIN
    PERFORM public.t_expect_error($q$ SELECT private.mobile_charge_create(gen_random_uuid(), 'eeeeeeee-0000-0000-0000-0000000000e1',
        NULL, NULL, gen_random_uuid(), '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]', false, 0) $q$,
        'los pedidos se cobran con la noche iniciada');
END $$;
INSERT INTO public.club_nights (id, club_id) VALUES ('d0000000-0000-0000-0000-0000000000e1', 'c0000000-0000-0000-0000-00000000000a');

-- ---------------------------------------------------------------------
-- 2) Venta de mesa
-- ---------------------------------------------------------------------
DO $$
DECLARE
    ch public.online_charges;
BEGIN
    PERFORM public.t_expect_error($q$ SELECT private.mobile_charge_create(gen_random_uuid(), 'eeeeeeee-0000-0000-0000-0000000000e1',
        '1e000000-0000-0000-0000-000000000007', NULL, NULL, NULL, false, 0) $q$, 'no tiene precio');
    PERFORM public.t_expect_error($q$ SELECT private.mobile_charge_create(gen_random_uuid(), 'eeeeeeee-0000-0000-0000-0000000000e1',
        NULL, NULL, NULL, '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]', false, 0) $q$, 'Elegi una mesa');
    PERFORM public.t_expect_error($q$ SELECT private.mobile_charge_create(gen_random_uuid(), 'eeeeeeee-0000-0000-0000-0000000000e1',
        '1e000000-0000-0000-0000-000000000005', NULL, NULL, '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]',
        false, 0) $q$, 'no lleva productos');
    PERFORM public.t_expect_error($q$ SELECT private.mobile_charge_create(gen_random_uuid(), 'eeeeeeee-0000-0000-0000-0000000000e1',
        '1e000000-0000-0000-0000-000000000005', NULL, NULL, NULL, false, 100001) $q$, 'no puede superar');
    PERFORM public.t_expect_error($q$ SELECT private.mobile_charge_create(gen_random_uuid(), 'eeeeeeee-0000-0000-0000-0000000000e3',
        '1e000000-0000-0000-0000-000000000005', NULL, NULL, NULL, false, 100000) $q$, 'No sos un Cajero Movil');

    -- Mesa 5, todo en efectivo
    ch := private.mobile_charge_create('c1000000-0000-0000-0000-0000000000e5', 'eeeeeeee-0000-0000-0000-0000000000e1',
        '1e000000-0000-0000-0000-000000000005', '  Familia Perez ', NULL, NULL, false, 100000);
    ASSERT ch.status = 'approved' AND ch.kind = 'table' AND ch.total = 100000 AND ch.table_consumption = 50000,
           'Cobro de la mesa aprobado al instante';
    -- Reintento: mismo cobro, nada nuevo
    ch := private.mobile_charge_create('c1000000-0000-0000-0000-0000000000e5', 'eeeeeeee-0000-0000-0000-0000000000e1',
        '1e000000-0000-0000-0000-000000000005', NULL, NULL, NULL, false, 1);
    ASSERT ch.total = 100000, 'El reintento devuelve el mismo cobro';
    ASSERT (SELECT count(*) FROM public.table_bookings) = 1, 'Una sola venta de mesa';
END $$;

DO $$ BEGIN
    ASSERT (SELECT status = 'delivered' AND total = 100000 AND ticket_number LIKE 'OL-%'
                   AND cash_register_id = '20000000-0000-0000-0000-000000000002'
                   AND cashier_user_id = '30000000-0000-0000-0000-0000000000e1'
              FROM public.sales WHERE id = 'c1000000-0000-0000-0000-0000000000e5'),
           'La mesa es una venta entregada de la Caja Mesas, de Marta';
    ASSERT NOT EXISTS (SELECT 1 FROM public.sale_items WHERE sale_id = 'c1000000-0000-0000-0000-0000000000e5'), 'Sin productos';
    ASSERT (SELECT sum(amount) FROM public.sale_taxes WHERE sale_id = 'c1000000-0000-0000-0000-0000000000e5') = 10000,
           'La mesa paga sus impuestos (10 % del efectivo)';
    ASSERT (SELECT table_number = 5 AND table_label = 'Rosa' AND price = 100000 AND consumption_amount = 50000
                   AND customer_name = 'Familia Perez' AND sold_by_user_id = '30000000-0000-0000-0000-0000000000e1'
                   AND sale_id = id AND cancelled_at IS NULL
              FROM public.table_bookings WHERE id = 'c1000000-0000-0000-0000-0000000000e5'),
           'La venta de mesa guarda la foto del plano, el cliente y quien vendio';
    ASSERT (SELECT credit_left FROM private.mobile_tables('c0000000-0000-0000-0000-00000000000a') WHERE table_number = 5) = 50000,
           'La mesa 5 tiene $50.000 de saldo';
    ASSERT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'table_booking.created' AND actor_type = 'user'
                     AND actor_id = '30000000-0000-0000-0000-0000000000e1' AND (details ->> 'table_number')::int = 5),
           'En el Historial, firmada por Marta';
    PERFORM public.t_expect_error($q$ SELECT private.mobile_charge_create(gen_random_uuid(), 'eeeeeeee-0000-0000-0000-0000000000e2',
        '1e000000-0000-0000-0000-000000000005', NULL, NULL, NULL, false, 100000) $q$, 'ya esta vendida');
END $$;

-- Mesa 6 por QR (Nico): queda pendiente; nadie mas la vende mientras tanto,
-- pero Marta cobra en efectivo en la misma caja.
DO $$
DECLARE
    ch public.online_charges;
BEGIN
    ch := private.mobile_charge_create('c1000000-0000-0000-0000-0000000000e6', 'eeeeeeee-0000-0000-0000-0000000000e2',
        '1e000000-0000-0000-0000-000000000006', NULL, NULL, NULL, false, 0);
    ASSERT ch.status = 'pending' AND ch.mp_amount = 30000 AND ch.mp_external_pos_id = 'MESAS', 'QR pendiente por la mesa 6';
    PERFORM public.t_expect_error($q$ SELECT private.mobile_charge_create(gen_random_uuid(), 'eeeeeeee-0000-0000-0000-0000000000e1',
        '1e000000-0000-0000-0000-000000000006', NULL, NULL, NULL, false, 30000) $q$, 'se esta cobrando en otro celular');
    -- Tampoco se reserva mientras se cobra (el respaldo esta en la base).
    PERFORM public.t_expect_error($q$ SELECT private.mobile_table_reserve(gen_random_uuid(), 'eeeeeeee-0000-0000-0000-0000000000e1',
        '1e000000-0000-0000-0000-000000000006', 'Cliente', NULL) $q$, 'se esta cobrando en otro celular');
    PERFORM public.t_expect_error($q$ SELECT private.mobile_charge_create(gen_random_uuid(), 'eeeeeeee-0000-0000-0000-0000000000e1',
        '1e000000-0000-0000-0000-000000000008', NULL, NULL, NULL, false, 0) $q$, 'otro cobro con QR pendiente');
    -- Con ese QR pendiente, Marta cobra un pedido en efectivo en la misma caja
    ch := private.mobile_charge_create('c2000000-0000-0000-0000-000000000000', 'eeeeeeee-0000-0000-0000-0000000000e1',
        NULL, NULL, 'c1000000-0000-0000-0000-0000000000e5', '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]',
        false, 6000);
    ASSERT ch.status = 'approved' AND ch.credit_amount = 0, 'Cobro en efectivo con un QR pendiente en la caja (sin usar el inicio)';
    PERFORM public.t_expect_error($q$ SELECT private.mobile_charge_cancel('c1000000-0000-0000-0000-0000000000e6',
        'eeeeeeee-0000-0000-0000-0000000000e1') $q$, 'no es tuyo');
    -- Mercado Pago confirma: se crea la venta y la mesa
    ch := private.online_charge_settle('c1000000-0000-0000-0000-0000000000e6', 'c0000000-0000-0000-0000-00000000000a',
        'ORD6', 'processed', 'accredited', 'PAY6', 30000);
    ASSERT ch.status = 'approved', 'Mesa 6 cobrada por QR';
    ASSERT EXISTS (SELECT 1 FROM public.table_bookings WHERE id = 'c1000000-0000-0000-0000-0000000000e6' AND consumption_amount = 0
                     AND cancelled_at IS NULL), 'Mesa 6 vendida sin inicio';
END $$;

-- Como en la Caja online: de a un QR por caja. Nico tiene uno pendiente en la
-- Caja Mesas y Marta (misma caja) espera; en efectivo cobra igual.
DO $$
DECLARE
    ch public.online_charges;
BEGIN
    ASSERT (SELECT mp_external_pos_id FROM private.mobile_cashier('eeeeeeee-0000-0000-0000-0000000000e1')) = 'MESAS',
           'Marta cobra con la caja de Mercado Pago de su caja';
    ch := private.mobile_charge_create('c3000000-0000-0000-0000-000000000001', 'eeeeeeee-0000-0000-0000-0000000000e2',
        '1e000000-0000-0000-0000-000000000008', NULL, NULL, NULL, false, 0);
    ASSERT ch.status = 'pending' AND ch.mp_external_pos_id = 'MESAS', 'QR de Nico en la caja de la Caja Mesas';
    PERFORM public.t_expect_error($q$ SELECT private.mobile_charge_create(gen_random_uuid(), 'eeeeeeee-0000-0000-0000-0000000000e1',
        NULL, NULL, 'c1000000-0000-0000-0000-0000000000e6', '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]',
        false, 0) $q$, 'otro cobro con QR pendiente en esta caja de Mercado Pago');
    ch := private.mobile_charge_cancel('c3000000-0000-0000-0000-000000000001', 'eeeeeeee-0000-0000-0000-0000000000e2');
END $$;

-- ---------------------------------------------------------------------
-- 3) Pedidos con el inicio de consumicion
-- ---------------------------------------------------------------------
DO $$
DECLARE
    ch public.online_charges;
BEGIN
    PERFORM public.t_expect_error($q$ SELECT private.mobile_charge_create(gen_random_uuid(), 'eeeeeeee-0000-0000-0000-0000000000e1',
        NULL, NULL, '1e000000-0000-0000-0000-000000000005', '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]',
        true, 0) $q$, 'no esta vendida');   -- el id de la mesa no es el de la venta
    PERFORM public.t_expect_error($q$ SELECT private.mobile_charge_create(gen_random_uuid(), 'eeeeeeee-0000-0000-0000-0000000000e1',
        NULL, NULL, 'c1000000-0000-0000-0000-0000000000e5', '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 11}]',
        true, 0) $q$, 'Sin stock en la barra');

    -- 5 Heineken = $30.000, todo con el inicio
    ch := private.mobile_charge_create('c2000000-0000-0000-0000-000000000001', 'eeeeeeee-0000-0000-0000-0000000000e1',
        NULL, NULL, 'c1000000-0000-0000-0000-0000000000e5', '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 5}]',
        true, 0);
    ASSERT ch.status = 'approved' AND ch.total = 30000 AND ch.credit_amount = 30000 AND ch.cash_amount = 0 AND ch.mp_amount = 0,
           'Pedido pagado con el inicio';
    ASSERT (SELECT status FROM public.sales WHERE id = ch.id) = 'pending', 'El pedido queda pendiente para Pedidos';
    ASSERT (SELECT method = 'table_credit' AND amount = 30000 FROM public.sale_payments WHERE sale_id = ch.id),
           'Pagado con Consumo de mesa';
    ASSERT (SELECT table_credit_amount = 30000 AND cash_amount = 0 FROM public.v_sales_list WHERE id = ch.id),
           'Ventas ve lo pagado con el inicio (para no sumarlo dos veces)';
    ASSERT NOT EXISTS (SELECT 1 FROM public.sale_taxes WHERE sale_id = ch.id), 'El inicio no vuelve a pagar impuestos';
    ASSERT private.table_credit_left('c1000000-0000-0000-0000-0000000000e5', 'c0000000-0000-0000-0000-00000000000a') = 20000,
           'Quedan $20.000';

    -- 4 Heineken = $24.000: $20.000 del inicio y $4.000 en efectivo (impuesto solo sobre el efectivo)
    PERFORM public.t_expect_error($q$ SELECT private.mobile_charge_create(gen_random_uuid(), 'eeeeeeee-0000-0000-0000-0000000000e2',
        NULL, NULL, 'c1000000-0000-0000-0000-0000000000e5', '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 4}]',
        true, 5000) $q$, 'no puede superar');
    ch := private.mobile_charge_create('c2000000-0000-0000-0000-000000000002', 'eeeeeeee-0000-0000-0000-0000000000e2',
        NULL, NULL, 'c1000000-0000-0000-0000-0000000000e5', '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 4}]',
        true, 4000);
    ASSERT ch.credit_amount = 20000 AND ch.cash_amount = 4000 AND ch.total = 24000, 'El inicio se usa hasta agotarse';
    ASSERT (SELECT sum(amount) FROM public.sale_taxes WHERE sale_id = ch.id) = 400, 'Impuesto: 10 % de los $4.000 en efectivo';
    ASSERT private.table_credit_left('c1000000-0000-0000-0000-0000000000e5', 'c0000000-0000-0000-0000-00000000000a') = 0,
           'Sin saldo';

    -- Sin saldo, o sin usarlo: se cobra todo
    ch := private.mobile_charge_create('c2000000-0000-0000-0000-000000000003', 'eeeeeeee-0000-0000-0000-0000000000e1',
        NULL, NULL, 'c1000000-0000-0000-0000-0000000000e6', '[{"product_id": "40000000-0000-0000-0000-000000000001", "quantity": 1}]',
        true, 5000);
    ASSERT ch.credit_amount = 0 AND ch.cash_amount = 5000, 'La mesa 6 no tiene inicio: todo en efectivo';

    -- Vuelto: el cliente paga $5.000 con $10.000; Ventas ve paga con y vuelto
    PERFORM public.t_expect_error($q$ SELECT private.online_charge_set_cash_tendered('c2000000-0000-0000-0000-000000000003',
        'eeeeeeee-0000-0000-0000-0000000000e2', 10000) $q$, 'no es tuyo');
    PERFORM public.t_expect_error($q$ SELECT private.online_charge_set_cash_tendered('c2000000-0000-0000-0000-000000000003',
        'eeeeeeee-0000-0000-0000-0000000000e1', 5000) $q$, 'mas que el efectivo');
    PERFORM private.online_charge_set_cash_tendered('c2000000-0000-0000-0000-000000000003', 'eeeeeeee-0000-0000-0000-0000000000e1', 10000);
    -- Un reintento no lo cambia
    PERFORM private.online_charge_set_cash_tendered('c2000000-0000-0000-0000-000000000003', 'eeeeeeee-0000-0000-0000-0000000000e1', 20000);
    ASSERT (SELECT cash_tendered = 10000 AND cash_change = 5000 AND cash_amount = 5000
              FROM public.v_sales_list WHERE id = 'c2000000-0000-0000-0000-000000000003'),
           'Ventas ve que pago con $10.000 y se dio $5.000 de vuelto';
    ASSERT (SELECT cash_tendered IS NULL AND cash_change IS NULL FROM public.v_sales_list
             WHERE id = 'c2000000-0000-0000-0000-000000000002'), 'Sin paga con, sin vuelto';
    -- Ni con service_role se cambia despues
    PERFORM public.t_expect_error($q$ UPDATE public.online_charges SET cash_tendered = 50000
         WHERE id = 'c2000000-0000-0000-0000-000000000003' $q$, 'El vuelto de un cobro no cambia');
    -- Un cobro sin efectivo no lleva paga con
    PERFORM public.t_expect_error($q$ SELECT private.online_charge_set_cash_tendered('c2000000-0000-0000-0000-000000000001',
        'eeeeeeee-0000-0000-0000-0000000000e1', 10000) $q$, 'no tiene efectivo');
END $$;

-- ---------------------------------------------------------------------
-- 4) Pedidos (Paula entrega en la Barra A)
-- ---------------------------------------------------------------------
DO $$ BEGIN
    ASSERT (SELECT count(*) FROM public.v_mobile_orders WHERE status = 'pending') = 4, 'Cuatro pedidos pendientes';
    ASSERT (SELECT table_number = 5 AND credit_amount = 30000 AND location_name = 'Barra A' AND cashier_name = 'Marta'
              FROM public.v_mobile_orders WHERE sale_id = 'c2000000-0000-0000-0000-000000000001'),
           'El pedido muestra la mesa, cuanto se desconto del inicio, la barra y quien cobro';
    PERFORM public.t_expect_error($q$ SELECT private.order_deliver('c2000000-0000-0000-0000-000000000001',
        'eeeeeeee-0000-0000-0000-0000000000e4') $q$, 'no es de tu barra');
    PERFORM public.t_expect_error($q$ SELECT private.order_deliver('c1000000-0000-0000-0000-0000000000e5',
        'eeeeeeee-0000-0000-0000-0000000000e3') $q$, 'no es de tu barra');   -- la venta de la mesa no es un pedido
    PERFORM public.t_expect_error($q$ SELECT private.order_deliver('c2000000-0000-0000-0000-000000000001',
        'eeeeeeee-0000-0000-0000-0000000000e1') $q$, 'No sos Pedidos');
    ASSERT private.order_deliver('c2000000-0000-0000-0000-000000000001', 'eeeeeeee-0000-0000-0000-0000000000e3') = 'delivered',
           'Paula entrega';
    ASSERT private.order_deliver('c2000000-0000-0000-0000-000000000001', 'eeeeeeee-0000-0000-0000-0000000000e3') = 'already',
           'Entregar dos veces no hace nada';
    ASSERT (SELECT status = 'delivered' AND delivered_by_user_id = '30000000-0000-0000-0000-0000000000e3'
              FROM public.sales WHERE id = 'c2000000-0000-0000-0000-000000000001'), 'Entregado por Paula';
    ASSERT (SELECT count(*) FROM public.sale_status_events WHERE sale_id = 'c2000000-0000-0000-0000-000000000001') = 1,
           'Un solo evento';
END $$;

-- ---------------------------------------------------------------------
-- 5) Pago tardio de una mesa ya vendida
-- ---------------------------------------------------------------------
DO $$
DECLARE
    ch public.online_charges;
BEGIN
    ch := private.mobile_charge_create('c1000000-0000-0000-0000-0000000000e8', 'eeeeeeee-0000-0000-0000-0000000000e2',
        '1e000000-0000-0000-0000-000000000008', NULL, NULL, NULL, false, 0);
    ch := private.mobile_charge_cancel('c1000000-0000-0000-0000-0000000000e8', 'eeeeeeee-0000-0000-0000-0000000000e2');
    ASSERT ch.status = 'canceled', 'Nico cancela el QR de la mesa 8';
    ch := private.mobile_charge_create('c1000000-0000-0000-0000-0000000000f8', 'eeeeeeee-0000-0000-0000-0000000000e1',
        '1e000000-0000-0000-0000-000000000008', NULL, NULL, NULL, false, 20000);
    ASSERT ch.status = 'approved', 'Marta vende la mesa 8 en efectivo';
    ch := private.online_charge_settle('c1000000-0000-0000-0000-0000000000e8', 'c0000000-0000-0000-0000-00000000000a',
        'ORD8', 'processed', 'accredited', 'PAY8', 20000);
    ASSERT ch.status = 'approved' AND ch.late_payment, 'El QR pagado tarde crea la venta igual';
    ASSERT (SELECT cancelled_at IS NOT NULL AND cancel_reason LIKE 'Pago tardio%'
              FROM public.table_bookings WHERE id = 'c1000000-0000-0000-0000-0000000000e8'),
           'La segunda venta de la mesa 8 nace cancelada';
    ASSERT (SELECT count(*) FROM public.table_bookings WHERE item_id = '1e000000-0000-0000-0000-000000000008'
               AND cancelled_at IS NULL) = 1, 'La mesa 8 sigue con una sola venta vigente';
    ASSERT EXISTS (SELECT 1 FROM public.v_table_booking_issues WHERE booking_id = 'c1000000-0000-0000-0000-0000000000e8'
                     AND issue = 'cancelled_paid' AND amount = 20000), 'Marcada para devolver la plata';
END $$;

-- Respaldo de la base aunque alguien salte las funciones (service_role):
-- una sola venta vigente por mesa y noche, y la venta no se modifica.
DO $$ BEGIN
    PERFORM public.t_expect_error($q$
        INSERT INTO public.table_bookings (id, club_id, night_id, item_id, table_number, price, cash_register_id,
                                           sold_by_user_id, sale_id)
        VALUES ('c2000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-00000000000a',
                'd0000000-0000-0000-0000-0000000000e1', '1e000000-0000-0000-0000-000000000005', 5, 100000,
                '20000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-0000000000e1',
                'c2000000-0000-0000-0000-000000000003') $q$, 'uq_table_bookings_one_active');
    PERFORM public.t_expect_error($q$
        UPDATE public.table_bookings SET customer_name = 'Otro', consumption_amount = 90000
         WHERE id = 'c1000000-0000-0000-0000-0000000000e5' $q$, 'solo se cancela');
    -- Ni cancelando de paso: cancelar no cambia nada mas.
    PERFORM public.t_expect_error($q$
        UPDATE public.table_bookings SET cancelled_at = now(), cancel_reason = 'x', price = 1
         WHERE id = 'c1000000-0000-0000-0000-0000000000e5' $q$, 'solo se cancela');
END $$;

-- ---------------------------------------------------------------------
-- 6) Panel: lee, no quita una mesa vendida, cancela con motivo
-- ---------------------------------------------------------------------
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a1');
DO $$ BEGIN
    ASSERT (SELECT consumption_used = 50000 AND consumption_left = 0 AND sold_by_name = 'Marta'
                   AND cash_register_name = 'Caja Mesas'
              FROM public.v_table_bookings WHERE id = 'c1000000-0000-0000-0000-0000000000e5'),
           'El panel ve la mesa 5: quien, con que caja y el inicio usado';
    ASSERT (SELECT table_credit_sales = 50000 AND cash_sales = 100000 + 6000 + 4000 + 5000 + 20000 AND other_sales = 0
                   AND mercadopago_sales = 30000 + 20000
              FROM public.v_night_register_summary
             WHERE cash_register_id = '20000000-0000-0000-0000-000000000002'
               AND night_id = 'd0000000-0000-0000-0000-0000000000e1'),
           'La Caja Mesas suma a todos sus Cajeros Moviles, con el Consumo de mesa aparte';
    -- Dashboard: lo pagado con el inicio (50.000) no se suma dos veces
    ASSERT (SELECT gross_total FROM public.dashboard_night_kpis('c0000000-0000-0000-0000-00000000000a',
                                                                'd0000000-0000-0000-0000-0000000000e1'))
         = (SELECT sum(sales_total) - sum(table_credit_sales) FROM public.v_night_register_summary
             WHERE night_id = 'd0000000-0000-0000-0000-0000000000e1'),
           'Dashboard: vendido = cobrado sin el consumo de mesa (como Ventas)';
    ASSERT (SELECT gross_total FROM public.v_dashboard_nights WHERE night_id = 'd0000000-0000-0000-0000-0000000000e1')
         = (SELECT gross_total FROM public.dashboard_night_kpis('c0000000-0000-0000-0000-00000000000a',
                                                                'd0000000-0000-0000-0000-0000000000e1')),
           'La lista de noches suma lo mismo';
    ASSERT (SELECT sum(gross_total) FROM public.dashboard_night_series('c0000000-0000-0000-0000-00000000000a',
                                                                       'd0000000-0000-0000-0000-0000000000e1', 60, 'start'))
         = (SELECT gross_total FROM public.dashboard_night_kpis('c0000000-0000-0000-0000-00000000000a',
                                                                'd0000000-0000-0000-0000-0000000000e1')),
           'La serie suma lo mismo';
    ASSERT NOT EXISTS (SELECT 1 FROM public.dashboard_night_breakdown('c0000000-0000-0000-0000-00000000000a',
                          'd0000000-0000-0000-0000-0000000000e1', 'method') WHERE item_key = 'table_credit'),
           'Por metodo no aparece el Consumo de mesa';
    ASSERT (SELECT sum(gross_total) FROM public.dashboard_night_breakdown('c0000000-0000-0000-0000-00000000000a',
                'd0000000-0000-0000-0000-0000000000e1', 'method'))
         = (SELECT gross_total FROM public.dashboard_night_kpis('c0000000-0000-0000-0000-00000000000a',
                                                                'd0000000-0000-0000-0000-0000000000e1')),
           'Los metodos suman lo vendido';
    ASSERT (SELECT sum(gross_total) FROM public.dashboard_night_breakdown('c0000000-0000-0000-0000-00000000000a',
                'd0000000-0000-0000-0000-0000000000e1', 'register'))
         = (SELECT gross_total FROM public.dashboard_night_kpis('c0000000-0000-0000-0000-00000000000a',
                                                                'd0000000-0000-0000-0000-0000000000e1')),
           'Las cajas suman lo vendido';
    -- Por producto: lo consumido (tambien con el inicio) y el impuesto de cada
    -- pedido repartido entero entre sus lineas (el de 24.000 pago 400).
    ASSERT (SELECT sum(tax_total) FROM public.dashboard_night_breakdown('c0000000-0000-0000-0000-00000000000a',
                'd0000000-0000-0000-0000-0000000000e1', 'product'))
         = (SELECT sum(t.amount) FROM public.sale_taxes t
             WHERE t.sale_id IN (SELECT si.sale_id FROM public.sale_items si)
               AND t.sale_id IN (SELECT s.id FROM public.sales s WHERE s.night_id = 'd0000000-0000-0000-0000-0000000000e1')),
           'Por producto, los impuestos de los pedidos no se inflan con el consumo de mesa';
    ASSERT NOT EXISTS (SELECT 1 FROM public.v_sales_integrity_issues), 'Las ventas de mesa no son errores de integridad';
    ASSERT NOT EXISTS (SELECT 1 FROM public.v_sale_tax_issues), 'Los impuestos coinciden con el recalculo';
    ASSERT NOT EXISTS (SELECT 1 FROM public.v_rrpp_issues WHERE issue = 'missing_taxes'),
           'Un pedido pagado con el inicio no es una venta sin impuestos';
    PERFORM public.t_expect_error($q$ SELECT private.mobile_charge_create(gen_random_uuid(), 'eeeeeeee-0000-0000-0000-0000000000e1',
        '1e000000-0000-0000-0000-000000000005', NULL, NULL, NULL, false, 0) $q$, 'permission denied');
    PERFORM public.t_expect_error($q$ SELECT private.order_deliver(gen_random_uuid(), gen_random_uuid()) $q$, 'permission denied');
    PERFORM public.t_expect_error($q$ UPDATE public.online_charges SET credit_amount = 0 $q$, 'permission denied');
    -- La mesa vendida no se quita ni su piso se da de baja
    PERFORM public.t_expect_error($q$ UPDATE public.venue_items SET deleted_at = now()
        WHERE id = '1e000000-0000-0000-0000-000000000005' $q$, 'esta vendida en la noche en curso');
    PERFORM public.t_expect_error($q$ UPDATE public.venue_floors SET deleted_at = now()
        WHERE id = 'f1000000-0000-0000-0000-0000000000e1' $q$, 'mesas vendidas en la noche en curso');
    PERFORM public.t_expect_error($q$ UPDATE public.table_bookings SET cancelled_at = now()
        WHERE id = 'c1000000-0000-0000-0000-0000000000e6' $q$, 'hace falta un motivo');
    PERFORM public.t_expect_error($q$ UPDATE public.table_bookings SET price = 1 $q$, 'permission denied');
    PERFORM public.t_expect_error($q$ DELETE FROM public.table_bookings $q$, 'permission denied');
END $$;
UPDATE public.table_bookings SET cancelled_at = now(), cancel_reason = 'Se fueron temprano'
 WHERE id = 'c1000000-0000-0000-0000-0000000000e6';
SELECT public.t_logout();
DO $$ BEGIN
    ASSERT (SELECT cancelled_by_type = 'platform_admin' FROM public.table_bookings WHERE id = 'c1000000-0000-0000-0000-0000000000e6'),
           'Cancelada por la administradora';
    ASSERT EXISTS (SELECT 1 FROM public.sales WHERE id = 'c1000000-0000-0000-0000-0000000000e6'), 'La venta queda';
    ASSERT EXISTS (SELECT 1 FROM public.v_table_booking_issues WHERE booking_id = 'c1000000-0000-0000-0000-0000000000e6'
                     AND amount = 30000), 'Mesa cancelada con cobro: devolver $30.000';
    ASSERT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'table_booking.cancelled'
                     AND details ->> 'reason' = 'Se fueron temprano'), 'La cancelacion queda en el Historial';
    ASSERT private.table_credit_left('c1000000-0000-0000-0000-0000000000e6', 'c0000000-0000-0000-0000-00000000000a') IS NULL,
           'Una mesa cancelada no tiene saldo';
    PERFORM public.t_expect_error($q$ SELECT private.mobile_charge_create(gen_random_uuid(), 'eeeeeeee-0000-0000-0000-0000000000e1',
        NULL, NULL, 'c1000000-0000-0000-0000-0000000000e6', '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]',
        false, 6000) $q$, 'no esta vendida');
    ASSERT (SELECT booking_id IS NULL FROM private.mobile_tables('c0000000-0000-0000-0000-00000000000a') WHERE table_number = 6),
           'La mesa 6 queda libre para venderla otra vez';
    PERFORM public.t_expect_error($q$ DELETE FROM public.table_bookings $q$, 'no se borra');
END $$;

-- ---------------------------------------------------------------------
-- 7) Aislamiento, encargado y anon
-- ---------------------------------------------------------------------
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a1');
DO $$ BEGIN
    PERFORM public.t_expect_error($q$ UPDATE public.staff_assignments SET user_id = user_id $q$, 'permission denied');
END $$;
SELECT public.t_logout();
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a2');   -- Luis, club B
DO $$ BEGIN
    ASSERT (SELECT count(*) FROM public.table_bookings) = 0, 'Luis no ve mesas vendidas del club A';
    ASSERT (SELECT count(*) FROM public.v_table_bookings) = 0, 'Ni en la vista';
    ASSERT (SELECT count(*) FROM public.v_mobile_orders) = 0, 'Ni los pedidos';
    ASSERT (SELECT count(*) FROM public.v_table_booking_issues) = 0, 'Ni las alertas';
END $$;
UPDATE public.table_bookings SET cancelled_at = now(), cancel_reason = 'x';
SELECT public.t_logout();
DO $$ BEGIN
    ASSERT (SELECT count(*) FROM public.table_bookings WHERE cancelled_at IS NULL) = 2, 'Luis no cancela nada del club A';
END $$;
SELECT public.t_login_as('bbbbbbbb-0000-0000-0000-0000000000b4');   -- encargado del club A
DO $$ BEGIN
    ASSERT (SELECT count(*) FROM public.v_mobile_orders) = 4, 'El encargado ve los pedidos';
END $$;
SELECT public.t_logout();
-- Pedidos y el Cajero Movil no ven el panel
SELECT public.t_login_as('eeeeeeee-0000-0000-0000-0000000000e3');
DO $$ BEGIN
    ASSERT (SELECT count(*) FROM public.v_mobile_orders) = 0, 'Pedidos no lee por la Data API (va por la Edge Function)';
    ASSERT (SELECT count(*) FROM public.clubs) = 0, 'Pedidos no ve el panel';
END $$;
SELECT public.t_logout();
SET LOCAL ROLE anon;
SELECT public.t_expect_error('SELECT * FROM public.v_table_bookings', 'permission denied');
SELECT public.t_expect_error('SELECT * FROM public.v_mobile_orders', 'permission denied');
SELECT public.t_expect_error('SELECT * FROM public.v_table_booking_issues', 'permission denied');
RESET ROLE;

ROLLBACK;
