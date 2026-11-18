-- PRUEBA 240: Caja online RRPP (archivo 33).
--   * Rol cashier_online_rrpp: email, sin PIN, rol fijo; online_cashier dice is_rrpp.
--   * Cotizacion RRPP sobre todo el carrito: free ($0), % (no baja del costo)
--     y precio fijo (reparto por unidad en centavos; no menos que el costo
--     ni mas que el total).
--   * Solo la Caja online RRPP da beneficios; motivo obligatorio.
--   * Free: venta al instante sin pagos ni impuestos (total $0), lineas free con motivo,
--     stock descontado, costo visible en v_sales_list.
--   * % y precio fijo, en efectivo y por Mercado Pago, con impuestos sobre lo
--     cobrado (archivo 34) y sin problemas en v_rrpp_issues.
--   * Tope de la noche: no se pasa. Reintento sin duplicar. Solo service_role.
BEGIN;
\ir fixture.sql

-- Rita: Caja online RRPP (Caja 1, con Mercado Pago). Olga: Caja online comun (Caja 2).
INSERT INTO auth.users (id, email) VALUES
    ('dddddddd-0000-0000-0000-0000000000e1', 'rita@test.com'),
    ('dddddddd-0000-0000-0000-0000000000d1', 'olga@test.com');
INSERT INTO public.users (id, club_id, full_name, role, email, auth_user_id) VALUES
    ('30000000-0000-0000-0000-0000000000e1', 'c0000000-0000-0000-0000-00000000000a', 'Rita', 'cashier_online_rrpp',
     'rita@test.com', 'dddddddd-0000-0000-0000-0000000000e1'),
    ('30000000-0000-0000-0000-0000000000d1', 'c0000000-0000-0000-0000-00000000000a', 'Olga', 'cashier_online',
     'olga@test.com', 'dddddddd-0000-0000-0000-0000000000d1');
INSERT INTO public.staff_assignments (club_id, user_id, cash_register_id) VALUES
    ('c0000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-0000000000e1', '20000000-0000-0000-0000-000000000001'),
    ('c0000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-0000000000d1', '20000000-0000-0000-0000-000000000002');
UPDATE public.cash_registers SET mp_external_pos_id = 'CAJA1' WHERE id = '20000000-0000-0000-0000-000000000001';
SELECT private.mp_account_install('c0000000-0000-0000-0000-00000000000a', '123456', 'Club A SRL', true,
    'APP_USR-1111111111111111-111111-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-123', 'secretowebhook1234567890',
    'platform_admin', 'a0000000-0000-0000-0000-000000000001');
INSERT INTO public.club_nights (club_id) VALUES ('c0000000-0000-0000-0000-00000000000a');
-- Barra A: 20 Corona (costo 1000, precio 5000) y 20 Heineken (costo 2000, precio 6000).
INSERT INTO public.inventory_movements (club_id, location_id, product_id, movement_type, quantity) VALUES
    ('c0000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-00000000000a', '40000000-0000-0000-0000-000000000001', 'adjustment', 19),
    ('c0000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-00000000000a', '40000000-0000-0000-0000-000000000002', 'adjustment', 10);
-- Impuesto del 6 % con efectivo y Mercado Pago: desde el archivo 34 la Caja online
-- RRPP lo paga como la comun, sobre lo cobrado (un free es $0: no paga).
INSERT INTO public.taxes (id, club_id, name, kind, percentage) VALUES
    ('60000000-0000-0000-0000-0000000000e1', 'c0000000-0000-0000-0000-00000000000a', 'IIBB', 'percentage', 6);
INSERT INTO public.tax_payment_methods (club_id, tax_id, method) VALUES
    ('c0000000-0000-0000-0000-00000000000a', '60000000-0000-0000-0000-0000000000e1', 'cash'),
    ('c0000000-0000-0000-0000-00000000000a', '60000000-0000-0000-0000-0000000000e1', 'mercadopago');

CREATE FUNCTION pg_temp.q(p_items jsonb, p_kind text, p_value numeric) RETURNS jsonb
LANGUAGE sql AS $$
    SELECT private.online_rrpp_quote('c0000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001',
                                     p_items, p_kind, p_value)
$$;
CREATE FUNCTION pg_temp.linea(p_q jsonb, p_producto text) RETURNS jsonb
LANGUAGE sql AS $$
    SELECT e FROM jsonb_array_elements(p_q -> 'lines') e WHERE e ->> 'product_id' = p_producto
$$;

-- ---------------------------------------------------------------------
-- 1) Rol: email, sin PIN, fijo; online_cashier dice si es RRPP
-- ---------------------------------------------------------------------
DO $$ BEGIN
    ASSERT (SELECT is_rrpp FROM private.online_cashier('dddddddd-0000-0000-0000-0000000000e1')), 'Rita es RRPP';
    ASSERT NOT (SELECT is_rrpp FROM private.online_cashier('dddddddd-0000-0000-0000-0000000000d1')), 'Olga no';
    PERFORM public.t_expect_error($q$
        INSERT INTO public.users (club_id, full_name, role, username, pin_hash)
        VALUES ('c0000000-0000-0000-0000-00000000000a', 'X', 'cashier_online_rrpp', 'x', 'hash') $q$, 'users_login_check');
    PERFORM public.t_expect_error($q$
        UPDATE public.users SET role = 'cashier_online' WHERE id = '30000000-0000-0000-0000-0000000000e1' $q$,
        'El rol de una Caja online no cambia');
    PERFORM public.t_expect_error($q$
        UPDATE public.users SET role = 'cashier_online_rrpp' WHERE id = '30000000-0000-0000-0000-0000000000d1' $q$,
        'El rol de una Caja online no cambia');
END $$;

-- ---------------------------------------------------------------------
-- 2) Cotizacion: free, % y precio fijo sobre todo el carrito
-- ---------------------------------------------------------------------
DO $$
DECLARE
    items constant jsonb := '[{"product_id": "40000000-0000-0000-0000-000000000001", "quantity": 2},
                              {"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]';
    q jsonb;
BEGIN
    -- Free: todo a $0
    q := pg_temp.q(items, 'free', NULL);
    ASSERT (q ->> 'total')::numeric = 0 AND (q ->> 'list_total')::numeric = 16000, 'Free: $0 de $16000';
    ASSERT (pg_temp.linea(q, '40000000-0000-0000-0000-000000000001') ->> 'rrpp_kind') = 'free', 'Linea free';
    ASSERT (pg_temp.linea(q, '40000000-0000-0000-0000-000000000001') ->> 'discount_amount')::numeric = 10000, 'Descuento = lista';

    -- 50 %: Corona 2500 (costo 1000), Heineken 3000 (costo 2000)
    q := pg_temp.q(items, 'percentage', 50);
    ASSERT (q ->> 'total')::numeric = 8000, '50 %: 8000';
    ASSERT (pg_temp.linea(q, '40000000-0000-0000-0000-000000000002') ->> 'rrpp_value')::numeric = 50, 'Valor 50';
    -- 70 % deja la Heineken en 1800 < 2000
    PERFORM public.t_expect_error($q$ SELECT pg_temp.q('[{"product_id": "40000000-0000-0000-0000-000000000001", "quantity": 2},
        {"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]', 'percentage', 70) $q$,
        'El descuento deja Heineken por debajo del costo');
    PERFORM public.t_expect_error($q$ SELECT pg_temp.q('[{"product_id": "40000000-0000-0000-0000-000000000001", "quantity": 1}]',
        'percentage', 0) $q$, 'Porcentaje invalido');

    -- Precio fijo $10000: descuento 6000 repartido 3750 / 2250 (por unidad 1875 y 2250)
    q := pg_temp.q(items, 'total', 10000);
    ASSERT (q ->> 'total')::numeric = 10000, 'Precio fijo: se cobra 10000';
    ASSERT (pg_temp.linea(q, '40000000-0000-0000-0000-000000000001') ->> 'rrpp_kind') = 'fixed', 'Linea fixed';
    ASSERT (pg_temp.linea(q, '40000000-0000-0000-0000-000000000001') ->> 'rrpp_value')::numeric = 1875, 'Corona 1875 c/u';
    ASSERT (pg_temp.linea(q, '40000000-0000-0000-0000-000000000002') ->> 'discount_amount')::numeric = 2250, 'Heineken 2250';
    -- Al costo justo ($4000) se puede; menos no; mas que la lista tampoco
    ASSERT (pg_temp.q(items, 'total', 4000) ->> 'total')::numeric = 4000, 'Al costo';
    PERFORM public.t_expect_error($q$ SELECT pg_temp.q('[{"product_id": "40000000-0000-0000-0000-000000000001", "quantity": 2},
        {"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]', 'total', 3999.99) $q$,
        'El precio fijo no puede ser menor que el costo del carrito ($4000.00)');
    PERFORM public.t_expect_error($q$ SELECT pg_temp.q('[{"product_id": "40000000-0000-0000-0000-000000000001", "quantity": 1}]',
        'total', 5000.01) $q$, 'El precio fijo supera el total del carrito');
    -- 3 Heineken a $17900: $100 en 3 unidades no se reparte exacto: se cobra un centavo mas
    q := pg_temp.q('[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 3}]', 'total', 17900);
    ASSERT (q ->> 'total')::numeric = 17900.01, 'Sobra un centavo: 17900.01';
    ASSERT (pg_temp.linea(q, '40000000-0000-0000-0000-000000000002') ->> 'rrpp_value')::numeric = 33.33, '33,33 c/u';
END $$;

-- ---------------------------------------------------------------------
-- 3) Solo la Caja online RRPP, con motivo
-- ---------------------------------------------------------------------
DO $$ BEGIN
    PERFORM public.t_expect_error($q$ SELECT private.online_charge_create('e0000000-0000-0000-0000-000000000201',
        'dddddddd-0000-0000-0000-0000000000d1', '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]',
        0, 'free', NULL, 'Amigo') $q$, 'Solo una Caja online RRPP da free o descuentos');
    PERFORM public.t_expect_error($q$ SELECT private.online_charge_create('e0000000-0000-0000-0000-000000000202',
        'dddddddd-0000-0000-0000-0000000000e1', '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]',
        0, 'free', NULL, '   ') $q$, 'Escribi el motivo');
    ASSERT NOT EXISTS (SELECT 1 FROM public.online_charges), 'Ningun cobro';
END $$;

-- ---------------------------------------------------------------------
-- 4) Free: venta al instante, sin pagos ni impuestos, con su costo
-- ---------------------------------------------------------------------
SELECT private.online_charge_create('e0000000-0000-0000-0000-000000000210', 'dddddddd-0000-0000-0000-0000000000e1',
    '[{"product_id": "40000000-0000-0000-0000-000000000001", "quantity": 2},
      {"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]', 0, 'free', NULL, '  Cumple de Juan ');
DO $$
DECLARE
    v record;
BEGIN
    ASSERT (SELECT status FROM public.online_charges WHERE id = 'e0000000-0000-0000-0000-000000000210') = 'approved', 'Aprobado';
    ASSERT (SELECT rrpp_reason FROM public.online_charges WHERE id = 'e0000000-0000-0000-0000-000000000210') = 'Cumple de Juan',
           'Motivo sin espacios de mas';
    SELECT * INTO v FROM public.v_sales_list WHERE id = 'e0000000-0000-0000-0000-000000000210';
    ASSERT v.total = 0 AND v.is_rrpp AND v.status = 'delivered', 'Venta RRPP de $0 entregada';
    ASSERT v.rrpp_free_cost = 4000 AND v.rrpp_discount = 0, 'Costo del free: 2 x 1000 + 2000';
    ASSERT cardinality(v.payment_methods) = 0, 'Sin pagos';
    ASSERT NOT EXISTS (SELECT 1 FROM public.sale_taxes WHERE sale_id = 'e0000000-0000-0000-0000-000000000210'), 'Sin impuestos';
    ASSERT (SELECT count(*) FROM public.sale_items WHERE sale_id = 'e0000000-0000-0000-0000-000000000210'
             AND rrpp_kind = 'free' AND rrpp_reason = 'Cumple de Juan' AND line_total = 0) = 2, 'Dos lineas free con motivo';
    ASSERT (SELECT quantity FROM public.inventory_balances WHERE location_id = '10000000-0000-0000-0000-00000000000a'
             AND product_id = '40000000-0000-0000-0000-000000000001') = 18, 'Stock: 20 - 2';
    ASSERT (SELECT free_cost FROM public.v_rrpp_night_totals WHERE cashier_user_id = '30000000-0000-0000-0000-0000000000e1') = 4000,
           'En el reporte RRPP de la noche';
    -- Reintento: el mismo cobro, sin otra venta
    ASSERT (private.online_charge_create('e0000000-0000-0000-0000-000000000210', 'dddddddd-0000-0000-0000-0000000000e1',
        '[{"product_id": "40000000-0000-0000-0000-000000000001", "quantity": 2}]', 0, 'free', NULL, 'Otro')).total = 0,
           'Reintento devuelve el mismo';
    ASSERT (SELECT count(*) FROM public.sales WHERE cashier_user_id = '30000000-0000-0000-0000-0000000000e1') = 1, 'Una venta';
END $$;

-- ---------------------------------------------------------------------
-- 5) 50 % en efectivo y precio fijo por Mercado Pago
-- ---------------------------------------------------------------------
SELECT private.online_charge_create('e0000000-0000-0000-0000-000000000220', 'dddddddd-0000-0000-0000-0000000000e1',
    '[{"product_id": "40000000-0000-0000-0000-000000000001", "quantity": 2},
      {"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]', 8000, 'percentage', 50, 'Mesa VIP');
SELECT private.online_charge_create('e0000000-0000-0000-0000-000000000230', 'dddddddd-0000-0000-0000-0000000000e1',
    '[{"product_id": "40000000-0000-0000-0000-000000000001", "quantity": 2},
      {"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]', 0, 'total', 10000, 'Promo RRPP');
SELECT private.online_charge_attach_order('e0000000-0000-0000-0000-000000000230', 'c0000000-0000-0000-0000-00000000000a',
    'ORD230', '000201');
SELECT private.online_charge_settle('e0000000-0000-0000-0000-000000000230', 'c0000000-0000-0000-0000-00000000000a',
    'ORD230', 'processed', 'accredited', 'PAY230', 10000);
DO $$ BEGIN
    ASSERT (SELECT total FROM public.sales WHERE id = 'e0000000-0000-0000-0000-000000000220') = 8000, '50 %: 8000';
    ASSERT (SELECT sum(amount) FROM public.sale_payments WHERE sale_id = 'e0000000-0000-0000-0000-000000000220' AND method = 'cash') = 8000,
           'Pagado en efectivo';
    ASSERT (SELECT rrpp_discount FROM public.v_sales_list WHERE id = 'e0000000-0000-0000-0000-000000000220') = 8000, 'Descuento 8000';
    ASSERT (SELECT status FROM public.online_charges WHERE id = 'e0000000-0000-0000-0000-000000000230') = 'approved', 'MP aprobado';
    ASSERT (SELECT total FROM public.sales WHERE id = 'e0000000-0000-0000-0000-000000000230') = 10000, 'Precio fijo 10000';
    ASSERT (SELECT count(*) FROM public.sale_items WHERE sale_id = 'e0000000-0000-0000-0000-000000000230'
             AND rrpp_kind = 'fixed' AND rrpp_reason = 'Promo RRPP') = 2, 'Lineas fixed con motivo';
    -- Archivo 34: impuestos sobre lo cobrado ya con el descuento
    ASSERT (SELECT amount FROM public.sale_taxes WHERE sale_id = 'e0000000-0000-0000-0000-000000000220') = 480,
           '50 % en efectivo: 6 % de 8000 = 480';
    ASSERT (SELECT amount FROM public.sale_taxes WHERE sale_id = 'e0000000-0000-0000-0000-000000000230') = 600,
           'Precio fijo por Mercado Pago: 6 % de 10000 = 600';
    ASSERT (SELECT sum(amount) FROM public.v_night_tax_by_method
             WHERE cash_register_id = '20000000-0000-0000-0000-000000000001' AND method = 'mercadopago') = 600,
           'Ventas: la comision de Mercado Pago de la Caja online RRPP';
    ASSERT NOT EXISTS (SELECT 1 FROM public.v_sale_tax_issues WHERE sale_id IN
             ('e0000000-0000-0000-0000-000000000220', 'e0000000-0000-0000-0000-000000000230')), 'Bien calculados';
    ASSERT NOT EXISTS (SELECT 1 FROM public.v_rrpp_issues WHERE cashier_user_id = '30000000-0000-0000-0000-0000000000e1'),
           'Sin problemas en el control RRPP (sus impuestos no son un error)';
    ASSERT (SELECT bool_and(is_rrpp) FROM public.sales WHERE cashier_user_id = '30000000-0000-0000-0000-0000000000e1'), 'Todas RRPP';
END $$;

-- Sin beneficio: vende como la Caja online, con impuestos.
SELECT private.online_charge_create('e0000000-0000-0000-0000-000000000240', 'dddddddd-0000-0000-0000-0000000000e1',
    '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]', 6000);
DO $$ BEGIN
    ASSERT (SELECT total FROM public.sales WHERE id = 'e0000000-0000-0000-0000-000000000240') = 6000, 'Precio de lista';
    ASSERT (SELECT amount FROM public.sale_taxes WHERE sale_id = 'e0000000-0000-0000-0000-000000000240') = 360, 'Con impuestos: 6 %';
    ASSERT (SELECT rrpp_kind FROM public.online_charges WHERE id = 'e0000000-0000-0000-0000-000000000240') IS NULL, 'Sin beneficio';
END $$;

-- La Caja online comun sigue pagando impuestos.
SELECT private.online_charge_create('e0000000-0000-0000-0000-000000000250', 'dddddddd-0000-0000-0000-0000000000d1',
    '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]', 6000);
DO $$ BEGIN
    ASSERT (SELECT amount FROM public.sale_taxes WHERE sale_id = 'e0000000-0000-0000-0000-000000000250') = 360, 'Olga: 6 %';
    ASSERT NOT (SELECT is_rrpp FROM public.sales WHERE id = 'e0000000-0000-0000-0000-000000000250'), 'No RRPP';
END $$;

-- ---------------------------------------------------------------------
-- 6) Tope de la noche: usado 4000 (free) + 8000 + 6000 = 18000
-- ---------------------------------------------------------------------
UPDATE public.club_settings SET rrpp_night_limit = 20000 WHERE club_id = 'c0000000-0000-0000-0000-00000000000a';
DO $$ BEGIN
    -- Un free de 1 Heineken cuesta 2000: llega justo al tope
    ASSERT (private.online_charge_create('e0000000-0000-0000-0000-000000000260', 'dddddddd-0000-0000-0000-0000000000e1',
        '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]', 0, 'free', NULL, 'DJ')).status = 'approved',
           'Hasta el tope se puede';
    PERFORM public.t_expect_error($q$ SELECT private.online_charge_create('e0000000-0000-0000-0000-000000000261',
        'dddddddd-0000-0000-0000-0000000000e1', '[{"product_id": "40000000-0000-0000-0000-000000000001", "quantity": 1}]',
        0, 'free', NULL, 'DJ') $q$, 'Supera el tope de la noche: te quedan $0');
    ASSERT NOT EXISTS (SELECT 1 FROM public.online_charges WHERE id = 'e0000000-0000-0000-0000-000000000261'), 'No se creo';
    -- Sin beneficio se sigue vendiendo
    ASSERT (private.online_charge_create('e0000000-0000-0000-0000-000000000262', 'dddddddd-0000-0000-0000-0000000000e1',
        '[{"product_id": "40000000-0000-0000-0000-000000000001", "quantity": 1}]', 5000)).status = 'approved',
           'Sin beneficio no cuenta el tope';
END $$;

-- ---------------------------------------------------------------------
-- 6 bis) Archivo 34: una venta de la Caja online RRPP sin impuestos que
--        debia tenerlos se marca 'missing_taxes' (como una comun); la del
--        posnet RRPP sigue sin impuestos (regla 38).
-- ---------------------------------------------------------------------
UPDATE public.taxes SET active = false WHERE id = '60000000-0000-0000-0000-0000000000e1';
SELECT private.online_charge_create('e0000000-0000-0000-0000-000000000270', 'dddddddd-0000-0000-0000-0000000000e1',
    '[{"product_id": "40000000-0000-0000-0000-000000000001", "quantity": 1}]', 5000);
UPDATE public.taxes SET active = true WHERE id = '60000000-0000-0000-0000-0000000000e1';
DO $$ BEGIN
    ASSERT NOT EXISTS (SELECT 1 FROM public.sale_taxes WHERE sale_id = 'e0000000-0000-0000-0000-000000000270'),
           'Con el impuesto apagado, sin impuestos';
    ASSERT EXISTS (SELECT 1 FROM public.v_rrpp_issues WHERE sale_id = 'e0000000-0000-0000-0000-000000000270'
                    AND issue = 'missing_taxes'), 'Caja online RRPP sin impuestos: missing_taxes';
    ASSERT NOT EXISTS (SELECT 1 FROM public.v_rrpp_issues WHERE cashier_user_id = '30000000-0000-0000-0000-0000000000e1'
                        AND issue = 'taxes_on_rrpp_sale'), 'Sus impuestos no son taxes_on_rrpp_sale';
END $$;

-- ---------------------------------------------------------------------
-- 7) Lo cotizado (el beneficio) no cambia; solo service_role
-- ---------------------------------------------------------------------
DO $$ BEGIN
    PERFORM public.t_expect_error($q$ UPDATE public.online_charges SET rrpp_kind = NULL
        WHERE id = 'e0000000-0000-0000-0000-000000000210' $q$, 'Lo cotizado de un cobro no cambia');
END $$;
-- ---------------------------------------------------------------------
-- 7 bis) Un free no paga impuestos, tampoco uno FIJO por venta
--        (decidido por el duenio del proyecto el 2026-11-18)
-- ---------------------------------------------------------------------
UPDATE public.club_settings SET rrpp_night_limit = NULL WHERE club_id = 'c0000000-0000-0000-0000-00000000000a';
INSERT INTO public.taxes (id, club_id, name, kind, fixed_amount) VALUES
    ('60000000-0000-0000-0000-0000000000e2', 'c0000000-0000-0000-0000-00000000000a', 'Tasa fija', 'fixed', 50);
INSERT INTO public.tax_payment_methods (club_id, tax_id, method) VALUES
    ('c0000000-0000-0000-0000-00000000000a', '60000000-0000-0000-0000-0000000000e2', 'cash'),
    ('c0000000-0000-0000-0000-00000000000a', '60000000-0000-0000-0000-0000000000e2', 'mercadopago');
DO $$ BEGIN
    ASSERT (private.online_charge_create('e0000000-0000-0000-0000-000000000280', 'dddddddd-0000-0000-0000-0000000000e1',
        '[{"product_id": "40000000-0000-0000-0000-000000000001", "quantity": 1}]', 0, 'free', NULL, 'Cumple')).status = 'approved',
           'Free con impuesto fijo activo';
    ASSERT (SELECT taxes FROM public.online_charges WHERE id = 'e0000000-0000-0000-0000-000000000280') = '[]'::jsonb,
           'El cobro free no tiene impuestos';
    ASSERT NOT EXISTS (SELECT 1 FROM public.sale_taxes WHERE sale_id = 'e0000000-0000-0000-0000-000000000280'),
           'Free: ni el % ni el fijo';
    ASSERT NOT EXISTS (SELECT 1 FROM public.v_rrpp_issues WHERE sale_id = 'e0000000-0000-0000-0000-000000000280'),
           'Un free sin impuestos no es missing_taxes';
    -- Con un descuento (no free) el fijo si se paga: $50 por venta
    ASSERT (private.online_charge_create('e0000000-0000-0000-0000-000000000281', 'dddddddd-0000-0000-0000-0000000000e1',
        '[{"product_id": "40000000-0000-0000-0000-000000000001", "quantity": 1}]', 4000, 'percentage', 20, 'Amigo')).status = 'approved',
           'Descuento 20 % en efectivo';
    ASSERT (SELECT amount FROM public.sale_taxes WHERE sale_id = 'e0000000-0000-0000-0000-000000000281'
             AND tax_name = 'Tasa fija') = 50, 'Con descuento, el fijo se paga';
END $$;

SELECT public.t_login_as('bbbbbbbb-0000-0000-0000-0000000000b4');
DO $$ BEGIN
    PERFORM public.t_expect_error($q$ SELECT private.online_rrpp_quote('c0000000-0000-0000-0000-00000000000a',
        '20000000-0000-0000-0000-000000000001', '[]', 'free', NULL) $q$, 'permission denied');
END $$;
SELECT public.t_logout();

ROLLBACK;
