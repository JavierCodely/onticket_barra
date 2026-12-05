-- PRUEBA 260: numero de la Caja online por club y fecha de los metodos de
-- un impuesto (archivo 36).
--   * Dos Cajas online del mismo club no repiten el numero OL-; otro club
--     arranca en OL-000001.
--   * Un club que ya tenia numeros repetidos no suma repetidos nuevos.
--   * missing_taxes compara con la fecha en que el METODO se sumo al
--     impuesto: una venta anterior no es un error; una posterior si.
--   * En la Caja online vale la hora del cobro (cuando se calcularon los
--     impuestos), no la del pago.
--   * El panel no escribe la fecha del metodo.
BEGIN;
\ir fixture.sql

-- Olga (Caja 1) y Oscar (Caja 2) en el Club A; Berta en el Club B.
INSERT INTO auth.users (id, email) VALUES
    ('dddddddd-0000-0000-0000-0000000000d1', 'olga@test.com'),
    ('dddddddd-0000-0000-0000-0000000000d2', 'oscar@test.com'),
    ('dddddddd-0000-0000-0000-0000000000d3', 'berta@test.com');
INSERT INTO public.users (id, club_id, full_name, role, email, auth_user_id) VALUES
    ('30000000-0000-0000-0000-0000000000d1', 'c0000000-0000-0000-0000-00000000000a', 'Olga', 'cashier_online',
     'olga@test.com', 'dddddddd-0000-0000-0000-0000000000d1'),
    ('30000000-0000-0000-0000-0000000000d2', 'c0000000-0000-0000-0000-00000000000a', 'Oscar', 'cashier_online_rrpp',
     'oscar@test.com', 'dddddddd-0000-0000-0000-0000000000d2'),
    ('30000000-0000-0000-0000-0000000000d3', 'c0000000-0000-0000-0000-00000000000b', 'Berta', 'cashier_online',
     'berta@test.com', 'dddddddd-0000-0000-0000-0000000000d3');
INSERT INTO public.cash_registers (id, club_id, name, inventory_location_id) VALUES
    ('20000000-0000-0000-0000-0000000000b9', 'c0000000-0000-0000-0000-00000000000b', 'Caja B9', '10000000-0000-0000-0000-00000000000b');
INSERT INTO public.staff_assignments (club_id, user_id, cash_register_id) VALUES
    ('c0000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-0000000000d1', '20000000-0000-0000-0000-000000000001'),
    ('c0000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-0000000000d2', '20000000-0000-0000-0000-000000000002'),
    ('c0000000-0000-0000-0000-00000000000b', '30000000-0000-0000-0000-0000000000d3', '20000000-0000-0000-0000-0000000000b9');
INSERT INTO public.club_nights (club_id) VALUES
    ('c0000000-0000-0000-0000-00000000000a'), ('c0000000-0000-0000-0000-00000000000b');
INSERT INTO public.products (id, club_id, name, cost, price) VALUES
    ('40000000-0000-0000-0000-0000000000b9', 'c0000000-0000-0000-0000-00000000000b', 'Agua B9', 100, 500);
INSERT INTO public.inventory_movements (club_id, location_id, product_id, movement_type, quantity) VALUES
    ('c0000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-00000000000a', '40000000-0000-0000-0000-000000000001', 'adjustment', 30),
    ('c0000000-0000-0000-0000-00000000000b', '10000000-0000-0000-0000-00000000000b', '40000000-0000-0000-0000-0000000000b9', 'adjustment', 30);

-- Venta en efectivo de una Corona (o un Agua en el Club B); devuelve su numero.
CREATE FUNCTION pg_temp.vender(p_id uuid, p_auth uuid) RETURNS text
LANGUAGE plpgsql AS $$
BEGIN
    IF p_auth = 'dddddddd-0000-0000-0000-0000000000d3' THEN
        PERFORM private.online_charge_create(p_id, p_auth,
            '[{"product_id": "40000000-0000-0000-0000-0000000000b9", "quantity": 1}]', 500);
    ELSE
        PERFORM private.online_charge_create(p_id, p_auth,
            '[{"product_id": "40000000-0000-0000-0000-000000000001", "quantity": 1}]', 5000);
    END IF;
    RETURN (SELECT s.ticket_number FROM public.sales s WHERE s.id = p_id);
END;
$$;

-- ---------------------------------------------------------------------
-- 1) Numero por club
-- ---------------------------------------------------------------------
DO $$
DECLARE
    v_olga  uuid := 'dddddddd-0000-0000-0000-0000000000d1';
    v_oscar uuid := 'dddddddd-0000-0000-0000-0000000000d2';
    v_berta uuid := 'dddddddd-0000-0000-0000-0000000000d3';
BEGIN
    ASSERT pg_temp.vender('e0000000-0000-0000-0000-000000000601', v_olga)  = 'OL-000001', 'Caja 1: OL-000001';
    ASSERT pg_temp.vender('e0000000-0000-0000-0000-000000000602', v_oscar) = 'OL-000002', 'Caja 2 del mismo club sigue la cuenta';
    ASSERT pg_temp.vender('e0000000-0000-0000-0000-000000000603', v_olga)  = 'OL-000003', 'Caja 1 sigue la cuenta del club';
    ASSERT pg_temp.vender('e0000000-0000-0000-0000-000000000604', v_berta) = 'OL-000001', 'Otro club arranca de uno';
    ASSERT pg_temp.vender('e0000000-0000-0000-0000-000000000603', v_olga)  = 'OL-000003', 'Reintento sin numero nuevo';
    ASSERT NOT EXISTS (SELECT 1 FROM public.v_ticket_number_conflicts WHERE ticket_number LIKE 'OL-%'),
           'Sin numeros repetidos en el club';
END $$;

-- Un candado por club: dos cajas a la vez no toman el mismo numero.
DO $$ BEGIN
    ASSERT EXISTS (SELECT 1 FROM pg_locks l
                    WHERE l.locktype = 'advisory' AND l.pid = pg_backend_pid() AND l.objsubid = 1
                      AND ((l.classid::bigint << 32) | l.objid::bigint)
                          = hashtextextended('online_ticket:c0000000-0000-0000-0000-00000000000a', 0)),
           'La numeracion toma el candado del club';
END $$;

-- Historia con numeros repetidos (antes se numeraba por caja): no se toca,
-- y el proximo numero no repite ninguno.
INSERT INTO public.sales (id, club_id, cash_register_id, cash_shift_id, cashier_user_id, ticket_number, total, created_at_device)
SELECT 'e0000000-0000-0000-0000-000000000609', s.club_id, s.cash_register_id, s.cash_shift_id, s.cashier_user_id,
       'OL-000002', 100, now()
  FROM public.sales s WHERE s.id = 'e0000000-0000-0000-0000-000000000601';
DO $$ BEGIN
    ASSERT pg_temp.vender('e0000000-0000-0000-0000-000000000605', 'dddddddd-0000-0000-0000-0000000000d2') = 'OL-000005',
           'Con un repetido viejo, el proximo es nuevo';
    ASSERT (SELECT count(*) FROM public.v_ticket_number_conflicts WHERE ticket_number LIKE 'OL-%') = 1,
           'Solo queda el repetido viejo';
END $$;

-- ---------------------------------------------------------------------
-- 2) missing_taxes: la fecha en que el metodo se sumo al impuesto
--    (el impuesto existe desde hace un dia; el metodo se suma recien)
-- ---------------------------------------------------------------------
INSERT INTO public.taxes (id, club_id, name, kind, percentage, created_at) VALUES
    ('60000000-0000-0000-0000-0000000000f1', 'c0000000-0000-0000-0000-00000000000a', 'Comision', 'percentage', 6, now() - interval '1 day');
INSERT INTO public.sale_payments (id, club_id, sale_id, method, amount) VALUES
    (gen_random_uuid(), 'c0000000-0000-0000-0000-00000000000a', 'e0000000-0000-0000-0000-000000000609', 'cash', 100);
-- Todas las ventas son de hace una hora. La 605 se cotizo hace una hora y
-- se pago despues de sumar el metodo.
ALTER TABLE public.sales DISABLE TRIGGER USER;
ALTER TABLE public.online_charges DISABLE TRIGGER USER;
UPDATE public.sales SET received_at = now() - interval '1 hour'
 WHERE id::text LIKE 'e0000000-0000-0000-0000-00000000060%';
UPDATE public.online_charges SET created_at = now() - interval '1 hour'
 WHERE id::text LIKE 'e0000000-0000-0000-0000-00000000060%';
UPDATE public.sales SET received_at = now() + interval '1 minute' WHERE id = 'e0000000-0000-0000-0000-000000000605';
ALTER TABLE public.sales ENABLE TRIGGER USER;
ALTER TABLE public.online_charges ENABLE TRIGGER USER;

INSERT INTO public.tax_payment_methods (club_id, tax_id, method) VALUES
    ('c0000000-0000-0000-0000-00000000000a', '60000000-0000-0000-0000-0000000000f1', 'cash');
DO $$ BEGIN
    ASSERT NOT EXISTS (SELECT 1 FROM public.v_rrpp_issues WHERE issue = 'missing_taxes'
                        AND sale_id IN ('e0000000-0000-0000-0000-000000000601', 'e0000000-0000-0000-0000-000000000602')),
           'Venta online anterior al metodo: no le falta el impuesto';
    ASSERT NOT EXISTS (SELECT 1 FROM public.v_rrpp_issues WHERE issue = 'missing_taxes'
                        AND sale_id = 'e0000000-0000-0000-0000-000000000609'),
           'Venta del posnet anterior al metodo: no le falta el impuesto';
    ASSERT NOT EXISTS (SELECT 1 FROM public.v_rrpp_issues WHERE issue = 'missing_taxes'
                        AND sale_id = 'e0000000-0000-0000-0000-000000000605'),
           'Cotizada antes de sumar el metodo y pagada despues: no le falta';
END $$;

-- Con el metodo sumado hace dos horas, si les falta.
UPDATE public.tax_payment_methods SET created_at = now() - interval '2 hours'
 WHERE tax_id = '60000000-0000-0000-0000-0000000000f1';
DO $$ BEGIN
    ASSERT (SELECT count(*) FROM public.v_rrpp_issues WHERE issue = 'missing_taxes'
             AND sale_id IN ('e0000000-0000-0000-0000-000000000601', 'e0000000-0000-0000-0000-000000000602',
                             'e0000000-0000-0000-0000-000000000605', 'e0000000-0000-0000-0000-000000000609')) = 4,
           'Ventas posteriores al metodo sin impuesto: missing_taxes';
END $$;
-- Si el impuesto se creo despues del cobro, tampoco les falta.
UPDATE public.taxes SET created_at = now() WHERE id = '60000000-0000-0000-0000-0000000000f1';
DO $$ BEGIN
    ASSERT NOT EXISTS (SELECT 1 FROM public.v_rrpp_issues WHERE issue = 'missing_taxes'
                        AND sale_id IN ('e0000000-0000-0000-0000-000000000601', 'e0000000-0000-0000-0000-000000000605',
                                        'e0000000-0000-0000-0000-000000000609')),
           'Impuesto creado despues de la venta: no les falta';
END $$;

-- ---------------------------------------------------------------------
-- 3) El panel suma metodos, pero la fecha la pone la base
-- ---------------------------------------------------------------------
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a1');
DO $$ BEGIN
    PERFORM public.t_expect_error($q$
        INSERT INTO public.tax_payment_methods (club_id, tax_id, method, created_at)
        VALUES ('c0000000-0000-0000-0000-00000000000a', '60000000-0000-0000-0000-0000000000f1', 'pix', now() + interval '1 day') $q$,
        'permission denied');
    PERFORM public.t_expect_error($q$
        UPDATE public.tax_payment_methods SET created_at = now() $q$, 'permission denied');
    INSERT INTO public.tax_payment_methods (club_id, tax_id, method)
    VALUES ('c0000000-0000-0000-0000-00000000000a', '60000000-0000-0000-0000-0000000000f1', 'pix');
    ASSERT (SELECT created_at FROM public.tax_payment_methods
             WHERE tax_id = '60000000-0000-0000-0000-0000000000f1' AND method = 'pix') = now(), 'Fecha de la base';
END $$;
SELECT public.t_logout();

ROLLBACK;
