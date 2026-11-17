-- PRUEBA 210: Caja online con QR de Mercado Pago (archivo 29).
--   * Rol cashier_online: email (Supabase Auth), sin PIN, rol fijo, no ve el panel.
--   * Cuenta de Mercado Pago por club: secretos en Vault, nunca en tablas ni
--     en la auditoria; reemplazar retira la anterior y borra sus secretos.
--   * Cotizacion de la base: precio de la barra, mejor promocion, impuestos
--     una vez por carrito y proporcionales (pago mixto MP + efectivo).
--   * Cobro: pendiente -> aprobado con la venta entregada (stock, pagos,
--     impuestos, retiro); reintento sin duplicar; monto distinto sin venta;
--     pago tardio de un cobro cancelado se aplica igual y se marca.
--   * Solo efectivo: venta al instante. Sin noche, sin cuenta o sin caja de MP: no cobra.
--   * Lo cotizado no cambia, no se borra; panel solo lee; aislamiento; anon.
BEGIN;
\ir fixture.sql

-- Olga: Caja online del Club A (auth ...d1), asignada a la Caja 1.
INSERT INTO auth.users (id, email) VALUES ('dddddddd-0000-0000-0000-0000000000d1', 'olga@test.com');
INSERT INTO public.users (id, club_id, full_name, role, email, auth_user_id) VALUES
    ('30000000-0000-0000-0000-0000000000d1', 'c0000000-0000-0000-0000-00000000000a', 'Olga', 'cashier_online',
     'olga@test.com', 'dddddddd-0000-0000-0000-0000000000d1');
INSERT INTO public.staff_assignments (club_id, user_id, cash_register_id) VALUES
    ('c0000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-0000000000d1', '20000000-0000-0000-0000-000000000001');
UPDATE public.cash_registers SET mp_external_pos_id = 'CAJA1' WHERE id = '20000000-0000-0000-0000-000000000001';

-- La Caja online no vende sin stock en su barra (archivo 30): Corona pasa de 1 a 2.
INSERT INTO public.inventory_movements (club_id, location_id, product_id, movement_type, quantity) VALUES
    ('c0000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-00000000000a',
     '40000000-0000-0000-0000-000000000001', 'adjustment', 1);

-- Heineken cuesta 7000 en la Barra A; Corona 2x1; impuesto 6 % con Mercado Pago.
INSERT INTO public.product_location_prices (club_id, product_id, location_id, price) VALUES
    ('c0000000-0000-0000-0000-00000000000a', '40000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-00000000000a', 7000);
INSERT INTO public.promotions (id, club_id, product_id, name, kind, buy_quantity, pay_quantity) VALUES
    ('70000000-0000-0000-0000-0000000000d1', 'c0000000-0000-0000-0000-00000000000a',
     '40000000-0000-0000-0000-000000000001', '2x1 Corona', 'nxm', 2, 1);
-- Una promocion de 50 % en Heineken solo en otra barra (no vale en la Caja 1)
-- y un producto inactivo.
INSERT INTO public.inventory_locations (id, club_id, name, kind) VALUES
    ('10000000-0000-0000-0000-0000000000d1', 'c0000000-0000-0000-0000-00000000000a', 'Barra VIP', 'bar');
INSERT INTO public.promotions (id, club_id, product_id, name, kind, percentage) VALUES
    ('70000000-0000-0000-0000-0000000000d2', 'c0000000-0000-0000-0000-00000000000a',
     '40000000-0000-0000-0000-000000000002', 'Heineken VIP', 'percentage', 50);
INSERT INTO public.promotion_locations (club_id, promotion_id, location_id) VALUES
    ('c0000000-0000-0000-0000-00000000000a', '70000000-0000-0000-0000-0000000000d2', '10000000-0000-0000-0000-0000000000d1');
INSERT INTO public.products (id, club_id, name, cost, price, active) VALUES
    ('40000000-0000-0000-0000-0000000000d9', 'c0000000-0000-0000-0000-00000000000a', 'Fernet viejo', 1000, 4000, false);
-- Oscar: otra Caja online del Club A, en la Caja 2.
INSERT INTO auth.users (id, email) VALUES ('dddddddd-0000-0000-0000-0000000000d2', 'oscar@test.com');
INSERT INTO public.users (id, club_id, full_name, role, email, auth_user_id) VALUES
    ('30000000-0000-0000-0000-0000000000d2', 'c0000000-0000-0000-0000-00000000000a', 'Oscar', 'cashier_online',
     'oscar@test.com', 'dddddddd-0000-0000-0000-0000000000d2');
INSERT INTO public.staff_assignments (club_id, user_id, cash_register_id) VALUES
    ('c0000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-0000000000d2', '20000000-0000-0000-0000-000000000002');

INSERT INTO public.taxes (id, club_id, name, kind, percentage) VALUES
    ('80000000-0000-0000-0000-0000000000d1', 'c0000000-0000-0000-0000-00000000000a', 'Comision MP', 'percentage', 6);
INSERT INTO public.tax_payment_methods (club_id, tax_id, method) VALUES
    ('c0000000-0000-0000-0000-00000000000a', '80000000-0000-0000-0000-0000000000d1', 'mercadopago');

-- ---------------------------------------------------------------------
-- 1) Rol: email sin PIN, fijo, sin panel
-- ---------------------------------------------------------------------
DO $$ BEGIN
    ASSERT EXISTS (SELECT 1 FROM public.payment_methods WHERE code = 'mercadopago' AND active), 'Mercado Pago es un metodo activo';
    PERFORM public.t_expect_error($q$
        INSERT INTO public.users (club_id, full_name, role, username, pin_hash, email)
        VALUES ('c0000000-0000-0000-0000-00000000000a', 'X', 'cashier_online', 'x', '$h', 'x@test.com') $q$,
        'users_login_check');
    PERFORM public.t_expect_error($q$
        INSERT INTO public.users (club_id, full_name, role) VALUES ('c0000000-0000-0000-0000-00000000000a', 'X', 'cashier_online') $q$,
        'users_login_check');
    PERFORM public.t_expect_error($q$
        UPDATE public.users SET role = 'cashier' WHERE id = '30000000-0000-0000-0000-0000000000d1' $q$,
        'no cambia');
    PERFORM public.t_expect_error($q$
        UPDATE public.users SET role = 'cashier_online' WHERE id = '30000000-0000-0000-0000-000000000001' $q$,
        'no cambia');
    ASSERT (SELECT cash_register_name FROM private.online_cashier('dddddddd-0000-0000-0000-0000000000d1')) = 'Caja 1',
           'Olga cobra en la Caja 1';
    ASSERT NOT EXISTS (SELECT 1 FROM private.online_cashier('bbbbbbbb-0000-0000-0000-0000000000b4')),
           'El encargado no es una Caja online';
END $$;

SELECT public.t_login_as('dddddddd-0000-0000-0000-0000000000d1');
DO $$ BEGIN
    ASSERT NOT public.can_manage_club('c0000000-0000-0000-0000-00000000000a'), 'La Caja online no gestiona el club';
    ASSERT (SELECT count(*) FROM public.clubs) = 0, 'La Caja online no ve el panel';
    ASSERT (SELECT count(*) FROM public.products) = 0, 'Ni los productos por la Data API';
    PERFORM public.t_expect_error($q$ SELECT private.online_cashier('dddddddd-0000-0000-0000-0000000000d1') $q$,
                                  'permission denied');
END $$;
SELECT public.t_logout();

-- ---------------------------------------------------------------------
-- 2) Cuenta de Mercado Pago: secretos en Vault
-- ---------------------------------------------------------------------
-- Sin cuenta todavia: un cobro con Mercado Pago no se crea (y antes, sin noche, nada).
SELECT public.t_as_service();
DO $$ BEGIN
    PERFORM public.t_expect_error($q$
        SELECT private.online_charge_create('e0000000-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-0000000000d1',
            '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]', 0) $q$,
        'noche');
END $$;
SELECT public.t_logout();

SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a1');
INSERT INTO public.club_nights (club_id) VALUES ('c0000000-0000-0000-0000-00000000000a');
SELECT public.t_logout();

SELECT public.t_as_service();
DO $$ BEGIN
    PERFORM public.t_expect_error($q$
        SELECT private.online_charge_create('e0000000-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-0000000000d1',
            '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]', 0) $q$,
        'cuenta de Mercado Pago');
    PERFORM public.t_expect_error($q$
        SELECT private.mp_account_install('c0000000-0000-0000-0000-00000000000a', '123', 'club', true,
            'no-es-un-token', 'secretowebhook1234567890', 'platform_admin', 'a0000000-0000-0000-0000-000000000001') $q$,
        'Access Token');
    PERFORM public.t_expect_error($q$
        SELECT private.mp_account_install('c0000000-0000-0000-0000-00000000000a', '123', 'club', true,
            'TEST-0000000000000000-000000-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb-111', 'secretowebhook1234567890',
            'platform_admin', 'a0000000-0000-0000-0000-000000000001') $q$,
        'es de prueba');
END $$;
SELECT private.mp_account_install('c0000000-0000-0000-0000-00000000000a', '111', 'cuenta vieja', false,
    'TEST-0000000000000000-000000-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb-111', 'secretoviejo1234567890',
    'platform_admin', 'a0000000-0000-0000-0000-000000000001');
SELECT private.mp_account_install('c0000000-0000-0000-0000-00000000000a', '123456', 'Club A SRL', true,
    'APP_USR-1111111111111111-111111-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-123', 'secretowebhook1234567890',
    'platform_admin', 'a0000000-0000-0000-0000-000000000001');
SELECT public.t_logout();

DO $$
DECLARE
    v_cred record;
BEGIN
    SELECT * INTO v_cred FROM private.mp_credentials_for('c0000000-0000-0000-0000-00000000000a');
    ASSERT v_cred.access_token = 'APP_USR-1111111111111111-111111-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-123', 'Token de la cuenta activa';
    ASSERT v_cred.webhook_secret = 'secretowebhook1234567890', 'Clave del webhook de la cuenta activa';
    ASSERT v_cred.collector_id = '123456' AND v_cred.live_mode, 'Usuario de MP y produccion';
    ASSERT (SELECT count(*) FROM public.mp_accounts WHERE club_id = 'c0000000-0000-0000-0000-00000000000a') = 2
       AND (SELECT count(*) FROM public.mp_accounts WHERE club_id = 'c0000000-0000-0000-0000-00000000000a' AND active) = 1,
           'Reemplazar retira la anterior';
    ASSERT (SELECT count(*) FROM vault.secrets WHERE name LIKE 'onticket_mp_%') = 2,
           'Los secretos de la cuenta vieja se borran de Vault';
    ASSERT NOT EXISTS (SELECT 1 FROM public.audit_log
                        WHERE details::text LIKE '%APP_USR%' OR details::text LIKE '%TEST-%'
                           OR details::text LIKE '%secreto%'),
           'La auditoria no guarda secretos';
    ASSERT (SELECT count(*) FROM public.audit_log WHERE action = 'mp_account.connected') = 2, 'Conectar se audita';
    ASSERT NOT EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'mp_accounts'
           AND column_name ~ '(token|secret)'), 'mp_accounts no tiene columnas de secretos';
    PERFORM public.t_expect_error($q$ UPDATE public.mp_accounts SET collector_id = '9' WHERE active $q$, 'solo se desconecta');
    PERFORM public.t_expect_error($q$ DELETE FROM public.mp_accounts $q$, 'no se borran');
END $$;

-- El panel ve la cuenta (sin secretos) y no puede escribir ni leer credenciales.
SELECT public.t_login_as('bbbbbbbb-0000-0000-0000-0000000000b4');
DO $$ BEGIN
    ASSERT (SELECT nickname FROM public.mp_accounts WHERE active) = 'Club A SRL', 'El encargado ve la cuenta conectada';
    ASSERT public.t_sqlstate($q$ INSERT INTO public.mp_accounts (club_id, collector_id, live_mode, connected_by_type, connected_by_id)
        VALUES ('c0000000-0000-0000-0000-00000000000a', '1', true, 'user', '30000000-0000-0000-0000-000000000004') $q$) = '42501',
           'El panel no conecta cuentas directo';
    ASSERT public.t_sqlstate($q$ SELECT * FROM private.mp_credentials_for('c0000000-0000-0000-0000-00000000000a') $q$) = '42501',
           'El panel no lee credenciales';
    ASSERT public.t_sqlstate($q$ SELECT private.mp_account_install('c0000000-0000-0000-0000-00000000000a', '1', 'x', true,
        'APP_USR-1111111111111111-111111-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-123', 'secretowebhook1234567890', 'user',
        '30000000-0000-0000-0000-000000000004') $q$) = '42501', 'El panel no instala cuentas';
END $$;
SELECT public.t_logout();

-- ---------------------------------------------------------------------
-- 3) Cotizacion: lo calcula la base
-- ---------------------------------------------------------------------
SELECT public.t_as_service();
DO $$
DECLARE
    q jsonb;
BEGIN
    q := private.online_quote('c0000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001',
        '[{"product_id": "40000000-0000-0000-0000-000000000001", "quantity": 1},
          {"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1},
          {"product_id": "40000000-0000-0000-0000-000000000001", "quantity": 1}]');
    ASSERT (q ->> 'total')::numeric = 12000, 'Total: Corona 2x1 (5000) + Heineken de barra (7000), fue ' || (q ->> 'total');
    ASSERT jsonb_array_length(q -> 'lines') = 2, 'Las lineas repetidas se suman';
    ASSERT (SELECT (l ->> 'discount_amount')::numeric FROM jsonb_array_elements(q -> 'lines') l
             WHERE l ->> 'product_id' = '40000000-0000-0000-0000-000000000001') = 5000, 'Descuento 2x1';
    ASSERT (SELECT l ->> 'promotion_name' FROM jsonb_array_elements(q -> 'lines') l
             WHERE l ->> 'product_id' = '40000000-0000-0000-0000-000000000001') = '2x1 Corona', 'Foto de la promocion';
    ASSERT (SELECT (l ->> 'unit_price')::numeric FROM jsonb_array_elements(q -> 'lines') l
             WHERE l ->> 'product_id' = '40000000-0000-0000-0000-000000000002') = 7000, 'Precio de la barra';
    ASSERT (SELECT l -> 'promotion_id' FROM jsonb_array_elements(q -> 'lines') l
             WHERE l ->> 'product_id' = '40000000-0000-0000-0000-000000000002') = 'null'::jsonb,
           'La promocion de otra barra no vale en esta caja';
    ASSERT (SELECT (l ->> 'unit_cost')::numeric FROM jsonb_array_elements(q -> 'lines') l
             WHERE l ->> 'product_id' = '40000000-0000-0000-0000-000000000002') = 2000, 'Costo del catalogo';

    PERFORM public.t_expect_error($q$ SELECT private.online_quote('c0000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', '[{"product_id": "40000000-0000-0000-0000-00000000000b", "quantity": 1}]') $q$,
        'no existen');
    PERFORM public.t_expect_error($q$ SELECT private.online_quote('c0000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', '[{"product_id": "40000000-0000-0000-0000-0000000000d9", "quantity": 1}]') $q$,
        'no existen');
    PERFORM public.t_expect_error($q$ SELECT private.online_quote('c0000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', '[{"product_id": "40000000-0000-0000-0000-000000000001", "quantity": 0}]') $q$,
        'invalida');
    PERFORM public.t_expect_error($q$ SELECT private.online_quote('c0000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', '[{"product_id": "40000000-0000-0000-0000-000000000001", "quantity": 1.5}]') $q$,
        'invalida');
    PERFORM public.t_expect_error($q$ SELECT private.online_quote('c0000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', '[{"product_id": "x", "quantity": 1, "unit_price": 1}]') $q$,
        'invalida');
    PERFORM public.t_expect_error($q$ SELECT private.online_quote('c0000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', '[]') $q$, 'vacio');
    PERFORM public.t_expect_error($q$ SELECT private.online_quote('c0000000-0000-0000-0000-00000000000b',
        '20000000-0000-0000-0000-000000000001', '[{"product_id": "40000000-0000-0000-0000-000000000001", "quantity": 1}]') $q$,
        'caja no esta activa');
END $$;
SELECT public.t_logout();

-- ---------------------------------------------------------------------
-- 4) Cobro mixto: 2000 en efectivo + 10000 con Mercado Pago
-- ---------------------------------------------------------------------
SELECT public.t_as_service();
SELECT private.online_charge_create('e0000000-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-0000000000d1',
    '[{"product_id": "40000000-0000-0000-0000-000000000001", "quantity": 2},
      {"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1, "unit_price": 1}]', 2000);
-- Reintento del mismo pedido: el mismo cobro
SELECT private.online_charge_create('e0000000-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-0000000000d1',
    '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 9}]', 0);
SELECT private.online_charge_attach_order('e0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-00000000000a', 'ORD01',
    '00020101021243650016COM.MERCADOLIBRE');
SELECT public.t_logout();

DO $$
DECLARE
    c public.online_charges%ROWTYPE;
    t jsonb;
BEGIN
    SELECT * INTO c FROM public.online_charges WHERE id = 'e0000000-0000-0000-0000-000000000001';
    ASSERT (SELECT count(*) FROM public.online_charges) = 1, 'El reintento no crea otro cobro';
    ASSERT c.status = 'pending' AND c.total = 12000 AND c.cash_amount = 2000 AND c.mp_amount = 10000,
           'Pendiente: 12000 = 2000 efectivo + 10000 MP (el precio que mando el aparato se ignora)';
    ASSERT c.cashier_user_id = '30000000-0000-0000-0000-0000000000d1' AND c.cash_register_id = '20000000-0000-0000-0000-000000000001'
       AND c.location_id = '10000000-0000-0000-0000-00000000000a', 'Persona, caja y barra salen de la base';
    ASSERT c.night_id = (SELECT id FROM public.club_nights WHERE ended_at IS NULL), 'Noche abierta';
    ASSERT c.mp_external_pos_id = 'CAJA1' AND c.mp_order_id = 'ORD01', 'Caja y orden de Mercado Pago';
    ASSERT c.mp_qr_data LIKE '000201%', 'Guarda el QR para volver a mostrarlo';
    t := c.taxes -> 0;
    ASSERT jsonb_array_length(c.taxes) = 1 AND (t ->> 'amount')::numeric = 600,
           'Impuesto 6 % sobre la parte de MP: 12000 x 6 % x 10000/12000 = 600, fue ' || c.taxes::text;
    ASSERT (t ->> 'taxable_ratio')::numeric = 0.833333, 'Proporcion de MP';
    ASSERT NOT EXISTS (SELECT 1 FROM public.sales WHERE id = c.id), 'Sin pago confirmado no hay venta';
    PERFORM public.t_expect_error($q$ SELECT private.online_charge_attach_order('e0000000-0000-0000-0000-000000000001',
        'c0000000-0000-0000-0000-00000000000a', 'ORD99', 'qr') $q$, 'otra orden');
END $$;

-- Un segundo cobro en la misma caja mientras hay uno pendiente: no.
SELECT public.t_as_service();
DO $$ BEGIN
    -- Otra Caja online no puede reusar el id de un cobro ajeno.
    PERFORM public.t_expect_error($q$
        SELECT private.online_charge_create('e0000000-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-0000000000d2',
            '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]', 7000) $q$,
        'no es tuyo');
    PERFORM public.t_expect_error($q$
        SELECT private.online_charge_create('e0000000-0000-0000-0000-000000000002', 'dddddddd-0000-0000-0000-0000000000d1',
            '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]', 0) $q$,
        'cobro pendiente');
    -- Otra orden que no es la del cobro: no se aplica.
    PERFORM public.t_expect_error($q$
        SELECT private.online_charge_settle('e0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-00000000000a',
            'ORD99', 'processed', 'accredited', 'PAY1', 10000) $q$,
        'no es la del cobro');
    -- El cobro de otro club: no existe para el Club B.
    PERFORM public.t_expect_error($q$
        SELECT private.online_charge_settle('e0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-00000000000b',
            'ORD01', 'processed', 'accredited', 'PAY1', 10000) $q$,
        'no existe en este club');
END $$;

-- Mercado Pago confirma (dos veces: webhook + consulta).
SELECT private.online_charge_settle('e0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-00000000000a',
    'ORD01', 'processed', 'accredited', 'PAY1', 10000);
SELECT private.online_charge_settle('e0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-00000000000a',
    'ORD01', 'processed', 'accredited', 'PAY1', 10000);
SELECT public.t_logout();

DO $$
DECLARE
    s public.sales%ROWTYPE;
BEGIN
    SELECT * INTO s FROM public.sales WHERE id = 'e0000000-0000-0000-0000-000000000001';
    ASSERT (SELECT status FROM public.online_charges WHERE id = s.id) = 'approved', 'Cobro aprobado';
    ASSERT (SELECT sale_id FROM public.online_charges WHERE id = s.id) = s.id, 'La venta tiene el id del cobro';
    ASSERT s.total = 12000 AND s.ticket_number = 'OL-000001', 'Venta con su numero de Caja online';
    ASSERT s.status = 'delivered' AND s.delivered_by_user_id = '30000000-0000-0000-0000-0000000000d1',
           'Entregada en el momento por quien cobro';
    ASSERT s.cashier_user_id = '30000000-0000-0000-0000-0000000000d1' AND NOT s.is_rrpp, 'Cajera: Olga, no RRPP';
    ASSERT s.night_id IS NOT NULL AND s.token_cash_register_id = s.cash_register_id, 'Noche y caja selladas';
    ASSERT (SELECT count(*) FROM public.sales) = 1, 'Confirmar dos veces no duplica la venta';
    ASSERT (SELECT count(*) FROM public.sale_items WHERE sale_id = s.id) = 2, 'Dos lineas';
    ASSERT (SELECT sum(line_total) FROM public.sale_items WHERE sale_id = s.id) = 12000, 'Lineas = total';
    ASSERT (SELECT count(*) FROM public.sale_payments WHERE sale_id = s.id) = 2
       AND (SELECT amount FROM public.sale_payments WHERE sale_id = s.id AND method = 'mercadopago') = 10000
       AND (SELECT amount FROM public.sale_payments WHERE sale_id = s.id AND method = 'cash') = 2000, 'Pago mixto';
    ASSERT (SELECT amount FROM public.sale_taxes WHERE sale_id = s.id) = 600, 'Impuesto en sale_taxes';
    ASSERT NOT EXISTS (SELECT 1 FROM public.v_sale_tax_issues WHERE sale_id = s.id), 'El impuesto coincide con el recalculo';
    ASSERT NOT EXISTS (SELECT 1 FROM public.v_sale_promotion_issues WHERE sale_id = s.id), 'La promocion coincide';
    ASSERT NOT EXISTS (SELECT 1 FROM public.v_sales_integrity_issues WHERE sale_id = s.id), 'Pagos = total';
    ASSERT NOT EXISTS (SELECT 1 FROM public.v_pos_upload_issues WHERE sale_id = s.id), 'Sin problemas de caja ni costo';
    ASSERT (SELECT count(*) FROM public.sale_status_events WHERE sale_id = s.id) = 1, 'Un retiro';
    ASSERT (SELECT quantity FROM public.inventory_balances
             WHERE location_id = '10000000-0000-0000-0000-00000000000a'
               AND product_id = '40000000-0000-0000-0000-000000000001') = 0,
           'Stock de la Barra A: 2 - 2 = 0';
    ASSERT (SELECT quantity FROM public.inventory_balances
             WHERE location_id = '10000000-0000-0000-0000-00000000000a'
               AND product_id = '40000000-0000-0000-0000-000000000002') = 9, 'Heineken: 10 - 1';
    ASSERT (SELECT count(*) FROM public.cash_shifts
             WHERE cash_register_id = '20000000-0000-0000-0000-000000000001'
               AND opened_by_user_id = '30000000-0000-0000-0000-0000000000d1') = 1, 'Se abrio un turno de Olga';
    ASSERT NOT EXISTS (SELECT 1 FROM public.v_online_charge_issues), 'Un cobro correcto no es problema';
END $$;

-- Lo cotizado no cambia; nada se borra; aprobado no vuelve atras.
DO $$ BEGIN
    PERFORM public.t_expect_error($q$ UPDATE public.online_charges SET total = 1 WHERE id = 'e0000000-0000-0000-0000-000000000001' $q$,
                                  'no cambia');
    PERFORM public.t_expect_error($q$ UPDATE public.online_charges SET status = 'canceled', sale_id = NULL
                                       WHERE id = 'e0000000-0000-0000-0000-000000000001' $q$, 'no pasa a');
    PERFORM public.t_expect_error($q$ DELETE FROM public.online_charges $q$, 'no se borran');
END $$;

-- ---------------------------------------------------------------------
-- 5) Monto distinto: sin venta, marcado
-- ---------------------------------------------------------------------
SELECT public.t_as_service();
SELECT private.online_charge_create('e0000000-0000-0000-0000-000000000003', 'dddddddd-0000-0000-0000-0000000000d1',
    '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]', 0);
SELECT private.online_charge_settle('e0000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-00000000000a',
    'ORD03', 'processed', 'accredited', 'PAY3', 1);
SELECT public.t_logout();
DO $$ BEGIN
    ASSERT (SELECT status FROM public.online_charges WHERE id = 'e0000000-0000-0000-0000-000000000003') = 'amount_mismatch',
           'Monto distinto';
    ASSERT NOT EXISTS (SELECT 1 FROM public.sales WHERE id = 'e0000000-0000-0000-0000-000000000003'), 'Sin venta';
    ASSERT EXISTS (SELECT 1 FROM public.v_online_charge_issues
                    WHERE charge_id = 'e0000000-0000-0000-0000-000000000003' AND issue = 'amount_mismatch'
                      AND expected_amount = 7000 AND paid_amount = 1), 'Marcado para revisar';
END $$;

-- ---------------------------------------------------------------------
-- 6) Cancelado y despues pagado (carrera): la venta se crea y se marca
-- ---------------------------------------------------------------------
SELECT public.t_as_service();
SELECT private.online_charge_create('e0000000-0000-0000-0000-000000000004', 'dddddddd-0000-0000-0000-0000000000d1',
    '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]', 0);
DO $$ BEGIN
    PERFORM public.t_expect_error($q$ SELECT private.online_charge_cancel('e0000000-0000-0000-0000-000000000004',
        'bbbbbbbb-0000-0000-0000-0000000000b4') $q$, 'Caja online activa');
END $$;
SELECT private.online_charge_cancel('e0000000-0000-0000-0000-000000000004', 'dddddddd-0000-0000-0000-0000000000d1');
SELECT private.online_charge_settle('e0000000-0000-0000-0000-000000000004', 'c0000000-0000-0000-0000-00000000000a',
    'ORD04', 'processed', 'accredited', 'PAY4', 7000);
-- Despues: expirado informado por MP en un cobro nuevo
SELECT private.online_charge_create('e0000000-0000-0000-0000-000000000005', 'dddddddd-0000-0000-0000-0000000000d1',
    '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]', 0);
SELECT private.online_charge_settle('e0000000-0000-0000-0000-000000000005', 'c0000000-0000-0000-0000-00000000000a',
    'ORD05', 'expired', 'expired', NULL, NULL);
SELECT public.t_logout();
DO $$ BEGIN
    ASSERT (SELECT status = 'approved' AND late_payment FROM public.online_charges
             WHERE id = 'e0000000-0000-0000-0000-000000000004'), 'Pago tardio: aprobado y marcado';
    ASSERT EXISTS (SELECT 1 FROM public.sales WHERE id = 'e0000000-0000-0000-0000-000000000004' AND ticket_number = 'OL-000002'),
           'La plata recibida no se pierde';
    ASSERT EXISTS (SELECT 1 FROM public.v_online_charge_issues
                    WHERE charge_id = 'e0000000-0000-0000-0000-000000000004' AND issue = 'late_payment'), 'Marcado';
    ASSERT (SELECT status FROM public.online_charges WHERE id = 'e0000000-0000-0000-0000-000000000005') = 'expired',
           'Vencido segun Mercado Pago';
    ASSERT NOT EXISTS (SELECT 1 FROM public.sales WHERE id = 'e0000000-0000-0000-0000-000000000005'), 'Vencido: sin venta';
END $$;

-- ---------------------------------------------------------------------
-- 7) Solo efectivo: venta al instante, sin impuesto de MP
-- ---------------------------------------------------------------------
SELECT public.t_as_service();
SELECT private.online_charge_create('e0000000-0000-0000-0000-000000000006', 'dddddddd-0000-0000-0000-0000000000d1',
    '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 2}]', 14000);
DO $$ BEGIN
    PERFORM public.t_expect_error($q$
        SELECT private.online_charge_create('e0000000-0000-0000-0000-000000000007', 'dddddddd-0000-0000-0000-0000000000d1',
            '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]', 8000) $q$,
        'no puede superar');
    PERFORM public.t_expect_error($q$
        SELECT private.online_charge_settle('e0000000-0000-0000-0000-000000000006', 'c0000000-0000-0000-0000-00000000000a',
            'ORD06', 'processed', 'accredited', 'PAY6', 0) $q$,
        'no tiene parte de Mercado Pago');
END $$;
SELECT public.t_logout();
DO $$ BEGIN
    ASSERT (SELECT status FROM public.online_charges WHERE id = 'e0000000-0000-0000-0000-000000000006') = 'approved', 'Aprobado';
    ASSERT (SELECT count(*) FROM public.sale_payments WHERE sale_id = 'e0000000-0000-0000-0000-000000000006' AND method = 'cash') = 1
       AND NOT EXISTS (SELECT 1 FROM public.sale_payments WHERE sale_id = 'e0000000-0000-0000-0000-000000000006'
                                                              AND method = 'mercadopago'), 'Solo efectivo';
    ASSERT NOT EXISTS (SELECT 1 FROM public.sale_taxes WHERE sale_id = 'e0000000-0000-0000-0000-000000000006'),
           'Sin impuesto de Mercado Pago';
    ASSERT (SELECT status FROM public.sales WHERE id = 'e0000000-0000-0000-0000-000000000006') = 'delivered', 'Entregada';
END $$;

-- Una caja sin su caja de Mercado Pago no cobra con QR.
UPDATE public.cash_registers SET mp_external_pos_id = NULL WHERE id = '20000000-0000-0000-0000-000000000001';
SELECT public.t_as_service();
DO $$ BEGIN
    PERFORM public.t_expect_error($q$
        SELECT private.online_charge_create('e0000000-0000-0000-0000-000000000008', 'dddddddd-0000-0000-0000-0000000000d1',
            '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]', 0) $q$,
        'caja de Mercado Pago');
END $$;
SELECT public.t_logout();
DO $$ BEGIN
    PERFORM public.t_expect_error($q$ UPDATE public.cash_registers SET mp_external_pos_id = 'con espacio'
                                       WHERE id = '20000000-0000-0000-0000-000000000001' $q$, 'mp_pos_format');
END $$;

-- Una Caja online inactiva no cobra.
UPDATE public.users SET active = false WHERE id = '30000000-0000-0000-0000-0000000000d1';
SELECT public.t_as_service();
DO $$ BEGIN
    PERFORM public.t_expect_error($q$
        SELECT private.online_charge_create('e0000000-0000-0000-0000-000000000009', 'dddddddd-0000-0000-0000-0000000000d1',
            '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]', 7000) $q$,
        'Caja online activa');
END $$;
SELECT public.t_logout();
UPDATE public.users SET active = true WHERE id = '30000000-0000-0000-0000-0000000000d1';

-- ---------------------------------------------------------------------
-- 8) Panel: solo lee, encargado ve, otro administrador no, anon nada
-- ---------------------------------------------------------------------
SELECT public.t_login_as('bbbbbbbb-0000-0000-0000-0000000000b4');
DO $$ BEGIN
    ASSERT (SELECT count(*) FROM public.v_online_charges) = 5, 'El encargado ve los cobros de su club';
    ASSERT (SELECT count(*) FROM public.v_online_charge_issues) = 2, 'Y los controles';
    ASSERT public.t_sqlstate($q$ UPDATE public.online_charges SET status = 'canceled' $q$) = '42501', 'El panel no cambia cobros';
    ASSERT public.t_sqlstate($q$ INSERT INTO public.online_charges (id, club_id, cash_register_id, location_id,
        cashier_user_id, night_id, items, taxes, total, cash_amount, mp_amount)
        SELECT gen_random_uuid(), club_id, cash_register_id, location_id, cashier_user_id, night_id, items, taxes,
               total, cash_amount, mp_amount FROM public.online_charges LIMIT 1 $q$) = '42501', 'El panel no crea cobros';
    ASSERT public.t_sqlstate($q$ SELECT private.online_charge_create('e0000000-0000-0000-0000-00000000000a',
        'dddddddd-0000-0000-0000-0000000000d1', '[]', 0) $q$) = '42501', 'El panel no ejecuta las funciones del cobro';
END $$;
UPDATE public.cash_registers SET mp_external_pos_id = 'CAJA1B' WHERE id = '20000000-0000-0000-0000-000000000002';
SELECT public.t_logout();
DO $$ BEGIN
    ASSERT (SELECT mp_external_pos_id FROM public.cash_registers WHERE id = '20000000-0000-0000-0000-000000000002') = 'CAJA1B',
           'El encargado configura la caja de Mercado Pago';
END $$;

SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a2');
DO $$ BEGIN
    ASSERT (SELECT count(*) FROM public.online_charges) = 0, 'Otro administrador no ve los cobros';
    ASSERT (SELECT count(*) FROM public.mp_accounts) = 0, 'Ni la cuenta de Mercado Pago';
END $$;
SELECT public.t_logout();

SET LOCAL ROLE anon;
DO $$ BEGIN
    ASSERT public.t_sqlstate('SELECT 1 FROM public.online_charges') = '42501', 'anon no lee cobros';
    ASSERT public.t_sqlstate('SELECT 1 FROM public.mp_accounts') = '42501', 'anon no lee cuentas';
END $$;
RESET ROLE;

ROLLBACK;
