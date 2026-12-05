-- PRUEBA 220: stock en la Caja online (archivo 30).
--   * No se cobra lo que no hay en la barra de su caja; el deposito no cuenta.
--   * Lo pendiente de otro cobro de la misma barra cuenta como reservado
--     (dos cajas no venden la misma ultima unidad); al cancelar se libera.
--   * Un combo tiene lo que permita su producto mas escaso.
--   * Confirmar un pago nunca se rechaza: si el stock bajo entretanto, la
--     venta se crea igual (regla 11 para lo ya cobrado).
--   * Solo service_role.
BEGIN;
\ir fixture.sql

-- Olga (Caja 1) y Oscar (Caja 2): Caja online, las dos cajas venden de la Barra A.
INSERT INTO auth.users (id, email) VALUES
    ('dddddddd-0000-0000-0000-0000000000d1', 'olga@test.com'),
    ('dddddddd-0000-0000-0000-0000000000d2', 'oscar@test.com');
INSERT INTO public.users (id, club_id, full_name, role, email, auth_user_id) VALUES
    ('30000000-0000-0000-0000-0000000000d1', 'c0000000-0000-0000-0000-00000000000a', 'Olga', 'cashier_online',
     'olga@test.com', 'dddddddd-0000-0000-0000-0000000000d1'),
    ('30000000-0000-0000-0000-0000000000d2', 'c0000000-0000-0000-0000-00000000000a', 'Oscar', 'cashier_online',
     'oscar@test.com', 'dddddddd-0000-0000-0000-0000000000d2');
INSERT INTO public.staff_assignments (club_id, user_id, cash_register_id) VALUES
    ('c0000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-0000000000d1', '20000000-0000-0000-0000-000000000001'),
    ('c0000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-0000000000d2', '20000000-0000-0000-0000-000000000002');
UPDATE public.cash_registers SET mp_external_pos_id = 'CAJA1' WHERE id = '20000000-0000-0000-0000-000000000001';
SELECT private.mp_account_install('c0000000-0000-0000-0000-00000000000a', '123456', 'Club A SRL', true,
    'APP_USR-1111111111111111-111111-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-123', 'secretowebhook1234567890',
    'platform_admin', 'a0000000-0000-0000-0000-000000000001');
INSERT INTO public.club_nights (club_id) VALUES ('c0000000-0000-0000-0000-00000000000a');

-- Skyy: 3 en el Deposito A y 0 en la Barra A. Barra A: 1 Corona y 10 Heineken (fixture).
INSERT INTO public.products (id, club_id, name, cost, price) VALUES
    ('40000000-0000-0000-0000-0000000000e1', 'c0000000-0000-0000-0000-00000000000a', 'Skyy', 1000, 3000);
INSERT INTO public.inventory_movements (club_id, location_id, product_id, movement_type, quantity) VALUES
    ('c0000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-0000000000ad',
     '40000000-0000-0000-0000-0000000000e1', 'initial', 3);
-- Combo: 1 Corona + 2 Heineken.
INSERT INTO public.products (id, club_id, name, kind, cost, price) VALUES
    ('40000000-0000-0000-0000-0000000000e2', 'c0000000-0000-0000-0000-00000000000a', 'Combo C+2H', 'combo', 0, 0);
INSERT INTO public.combo_items (club_id, combo_id, product_id, quantity, unit_price) VALUES
    ('c0000000-0000-0000-0000-00000000000a', '40000000-0000-0000-0000-0000000000e2', '40000000-0000-0000-0000-000000000001', 1, 4000),
    ('c0000000-0000-0000-0000-00000000000a', '40000000-0000-0000-0000-0000000000e2', '40000000-0000-0000-0000-000000000002', 2, 5000);

-- Cobro solo en efectivo (se vende al instante) por el total que cotiza la base.
CREATE FUNCTION pg_temp.en_efectivo(p_id uuid, p_auth uuid, p_caja uuid, p_items jsonb) RETURNS text
LANGUAGE sql AS $$
    SELECT (private.online_charge_create(p_id, p_auth, p_items,
            (private.online_quote('c0000000-0000-0000-0000-00000000000a', p_caja, p_items) ->> 'total')::numeric)).status
$$;
CREATE FUNCTION pg_temp.disponible(p_producto uuid) RETURNS integer
LANGUAGE sql AS $$
    SELECT available FROM private.online_bar_stock('c0000000-0000-0000-0000-00000000000a',
                                                   '10000000-0000-0000-0000-00000000000a')
     WHERE product_id = p_producto
$$;

-- ---------------------------------------------------------------------
-- 1) Lo que no hay en la barra no se cobra (el deposito no cuenta)
-- ---------------------------------------------------------------------
DO $$ BEGIN
    ASSERT pg_temp.disponible('40000000-0000-0000-0000-0000000000e1') = 0, 'Skyy: 0 en la barra (3 en el deposito)';
    ASSERT pg_temp.disponible('40000000-0000-0000-0000-000000000001') = 1, 'Corona: 1';
    ASSERT pg_temp.disponible('40000000-0000-0000-0000-000000000002') = 10, 'Heineken: 10';
    ASSERT pg_temp.disponible('40000000-0000-0000-0000-0000000000e2') = 1, 'Combo: lo que permite la Corona';

    PERFORM public.t_expect_error($q$
        SELECT pg_temp.en_efectivo('e0000000-0000-0000-0000-000000000101', 'dddddddd-0000-0000-0000-0000000000d1',
            '20000000-0000-0000-0000-000000000001', '[{"product_id": "40000000-0000-0000-0000-0000000000e1", "quantity": 10}]') $q$,
        'Sin stock en la barra: Skyy (quedan 0)');
    PERFORM public.t_expect_error($q$
        SELECT pg_temp.en_efectivo('e0000000-0000-0000-0000-000000000102', 'dddddddd-0000-0000-0000-0000000000d1',
            '20000000-0000-0000-0000-000000000001', '[{"product_id": "40000000-0000-0000-0000-000000000001", "quantity": 2}]') $q$,
        'Sin stock en la barra: Corona (quedan 1)');
    -- El mismo producto en dos lineas suma
    PERFORM public.t_expect_error($q$
        SELECT pg_temp.en_efectivo('e0000000-0000-0000-0000-000000000103', 'dddddddd-0000-0000-0000-0000000000d1',
            '20000000-0000-0000-0000-000000000001',
            '[{"product_id": "40000000-0000-0000-0000-000000000001", "quantity": 1},
              {"product_id": "40000000-0000-0000-0000-0000000000e2", "quantity": 1}]') $q$,
        'Sin stock en la barra: Corona (quedan 1)');
    ASSERT NOT EXISTS (SELECT 1 FROM public.online_charges), 'Ningun cobro creado';
    ASSERT public.t_sqlstate($q$ SELECT pg_temp.en_efectivo('e0000000-0000-0000-0000-000000000104',
        'dddddddd-0000-0000-0000-0000000000d1', '20000000-0000-0000-0000-000000000001',
        '[{"product_id": "40000000-0000-0000-0000-0000000000e1", "quantity": 1}]') $q$) = '23514',
           'Regla de negocio: check_violation (la Edge Function responde 422)';
END $$;

-- El combo lleva la ultima Corona y 2 Heineken.
DO $$ BEGIN
    ASSERT pg_temp.en_efectivo('e0000000-0000-0000-0000-000000000110', 'dddddddd-0000-0000-0000-0000000000d1',
        '20000000-0000-0000-0000-000000000001', '[{"product_id": "40000000-0000-0000-0000-0000000000e2", "quantity": 1}]') = 'approved',
           'Combo vendido';
    ASSERT pg_temp.disponible('40000000-0000-0000-0000-000000000001') = 0, 'Corona: 0';
    ASSERT pg_temp.disponible('40000000-0000-0000-0000-000000000002') = 8, 'Heineken: 8';
    ASSERT pg_temp.disponible('40000000-0000-0000-0000-0000000000e2') = 0, 'Combo: sin Corona no hay';
    PERFORM public.t_expect_error($q$
        SELECT pg_temp.en_efectivo('e0000000-0000-0000-0000-000000000111', 'dddddddd-0000-0000-0000-0000000000d1',
            '20000000-0000-0000-0000-000000000001', '[{"product_id": "40000000-0000-0000-0000-0000000000e2", "quantity": 1}]') $q$,
        'Sin stock en la barra: Corona (quedan 0)');
END $$;

-- ---------------------------------------------------------------------
-- 2) Lo pendiente de otra caja de la misma barra esta reservado
-- ---------------------------------------------------------------------
-- Olga deja pendiente un QR por 7 Heineken (quedan 8).
SELECT private.online_charge_create('e0000000-0000-0000-0000-000000000120', 'dddddddd-0000-0000-0000-0000000000d1',
    '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 7}]', 0);
DO $$ BEGIN
    ASSERT pg_temp.disponible('40000000-0000-0000-0000-000000000002') = 1, 'Heineken: 8 - 7 reservadas';
    -- Oscar, en la Caja 2 de la misma barra, no puede llevarse 2
    PERFORM public.t_expect_error($q$
        SELECT pg_temp.en_efectivo('e0000000-0000-0000-0000-000000000121', 'dddddddd-0000-0000-0000-0000000000d2',
            '20000000-0000-0000-0000-000000000002', '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 2}]') $q$,
        'Sin stock en la barra: Heineken (quedan 1)');
    ASSERT pg_temp.en_efectivo('e0000000-0000-0000-0000-000000000122', 'dddddddd-0000-0000-0000-0000000000d2',
        '20000000-0000-0000-0000-000000000002', '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 1}]') = 'approved',
           'Oscar vende la que queda';
    ASSERT pg_temp.disponible('40000000-0000-0000-0000-000000000002') = 0, 'Heineken: todo reservado o vendido';
END $$;

-- Olga cancela: se libera la reserva.
SELECT private.online_charge_cancel('e0000000-0000-0000-0000-000000000120', 'dddddddd-0000-0000-0000-0000000000d1');
DO $$ BEGIN
    ASSERT pg_temp.disponible('40000000-0000-0000-0000-000000000002') = 7, 'Heineken: 7 libres otra vez';
END $$;

-- ---------------------------------------------------------------------
-- 3) Un pago confirmado nunca se rechaza
-- ---------------------------------------------------------------------
SELECT private.online_charge_create('e0000000-0000-0000-0000-000000000130', 'dddddddd-0000-0000-0000-0000000000d1',
    '[{"product_id": "40000000-0000-0000-0000-000000000002", "quantity": 7}]', 0);
SELECT private.online_charge_attach_order('e0000000-0000-0000-0000-000000000130', 'c0000000-0000-0000-0000-00000000000a',
    'ORD130', '00020101021243650016COM.MERCADOLIBRE');
-- Mientras se paga, alguien corrige el conteo de la barra: faltaban 5.
INSERT INTO public.inventory_movements (club_id, location_id, product_id, movement_type, quantity) VALUES
    ('c0000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-00000000000a',
     '40000000-0000-0000-0000-000000000002', 'adjustment', -5);
SELECT private.online_charge_settle('e0000000-0000-0000-0000-000000000130', 'c0000000-0000-0000-0000-00000000000a',
    'ORD130', 'processed', 'accredited', 'PAY130',
    (SELECT mp_amount FROM public.online_charges WHERE id = 'e0000000-0000-0000-0000-000000000130'));
DO $$ BEGIN
    ASSERT (SELECT status FROM public.online_charges WHERE id = 'e0000000-0000-0000-0000-000000000130') = 'approved',
           'Pagado: aprobado aunque el stock bajo';
    ASSERT EXISTS (SELECT 1 FROM public.sales WHERE id = 'e0000000-0000-0000-0000-000000000130'), 'La venta existe';
    ASSERT (SELECT quantity FROM public.inventory_balances
             WHERE location_id = '10000000-0000-0000-0000-00000000000a'
               AND product_id = '40000000-0000-0000-0000-000000000002') = -5, 'Barra: 7 - 5 - 7 = -5';
    ASSERT EXISTS (SELECT 1 FROM public.stock_alerts
                    WHERE location_id = '10000000-0000-0000-0000-00000000000a'
                      AND product_id = '40000000-0000-0000-0000-000000000002' AND resolved_at IS NULL),
           'Alerta de stock negativo abierta';
    ASSERT pg_temp.disponible('40000000-0000-0000-0000-000000000002') = 0, 'Disponible nunca negativo';
END $$;

-- ---------------------------------------------------------------------
-- 3 bis) Resumen de la noche: lo cobrado por Mercado Pago tiene su columna
-- ---------------------------------------------------------------------
DO $$
DECLARE
    r record;
BEGIN
    SELECT * INTO r FROM public.v_night_register_summary
     WHERE cash_register_id = '20000000-0000-0000-0000-000000000001'
       AND night_id = (SELECT id FROM public.club_nights WHERE ended_at IS NULL);
    ASSERT r.mercadopago_sales = (SELECT mp_amount FROM public.online_charges WHERE id = 'e0000000-0000-0000-0000-000000000130'),
           'Mercado Pago de la Caja 1 en el resumen';
    ASSERT r.mercadopago_sales > 0 AND r.transfer_sales = 0 AND r.other_sales = 0, 'No se mezcla con transferencia ni otros';
    ASSERT r.cash_sales + r.pix_sales + r.transfer_sales + r.mercadopago_sales = r.sales_total, 'Metodos = total';
END $$;

-- ---------------------------------------------------------------------
-- 4) Solo service_role
-- ---------------------------------------------------------------------
SELECT public.t_login_as('bbbbbbbb-0000-0000-0000-0000000000b4');
DO $$ BEGIN
    PERFORM public.t_expect_error($q$ SELECT * FROM private.online_bar_stock('c0000000-0000-0000-0000-00000000000a',
        '10000000-0000-0000-0000-00000000000a') $q$, 'permission denied');
END $$;
SELECT public.t_logout();

ROLLBACK;
