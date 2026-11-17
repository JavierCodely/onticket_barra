-- PRUEBA 190: lo que sube el posnet y la barra no se cree a ciegas
-- (revision de seguridad del 2026-11-16, M1 a M3; archivo 27).
--   * M1: la caja del token queda sellada en la venta y el turno;
--     caja distinta a la del token, o venta de un turno de otra caja,
--     aparecen en v_pos_upload_issues. No se rechaza (regla 15).
--   * M2: el costo del catalogo al recibir queda en sale_items; un
--     unit_cost distinto aparece en el control (tambien en Caja RRPP).
--   * M3: nombre, precio (el de la barra si tiene) y costo del producto
--     entregado en una sustitucion salen del catalogo, no del aparato.
--   * Panel solo lee el control; aislamiento; anon.
BEGIN;
\ir fixture.sql

-- Una segunda barra del club A, sin precios propios
INSERT INTO public.inventory_locations (id, club_id, name, kind) VALUES
    ('10000000-0000-0000-0000-00000000000c', 'c0000000-0000-0000-0000-00000000000a', 'Barra VIP', 'bar');
-- La Barra A cobra la Heineken a 6500 (precio por barra)
INSERT INTO public.product_location_prices (club_id, product_id, location_id, price) VALUES
    ('c0000000-0000-0000-0000-00000000000a', '40000000-0000-0000-0000-000000000002',
     '10000000-0000-0000-0000-00000000000a', 6500);

SELECT public.t_as_service();   -- pos-upload
-- Turno abierto por Juan desde la Caja 1 (token de la Caja 1)
INSERT INTO public.cash_shifts (id, club_id, cash_register_id, opened_by_user_id, opened_at, token_cash_register_id) VALUES
 ('51000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000001','2026-11-16 22:00-03','20000000-0000-0000-0000-000000000001'),
 -- Un turno que dice ser de la Caja 2 abierto con el token de la Caja 1
 ('51000000-0000-0000-0000-000000000002','c0000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-000000000002',
  '30000000-0000-0000-0000-000000000001','2026-11-16 22:05-03','20000000-0000-0000-0000-000000000001');

INSERT INTO public.sales (id, club_id, cash_register_id, cash_shift_id, cashier_user_id, ticket_number, total,
                          created_at_device, token_cash_register_id) VALUES
 -- Correcta: Caja 1, turno de la Caja 1, token de la Caja 1
 ('61900000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-000000000001',
  '51000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','C1-000101',5000,'2026-11-16 23:00-03',
  '20000000-0000-0000-0000-000000000001'),
 -- M1: dice Caja 2 (y un turno de la Caja 2) con el token de la Caja 1
 ('61900000-0000-0000-0000-000000000002','c0000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-000000000002',
  '50000000-0000-0000-0000-000000000002','30000000-0000-0000-0000-000000000001','C2-000101',5000,'2026-11-16 23:01-03',
  '20000000-0000-0000-0000-000000000001'),
 -- M1: dice Caja 1 pero usa un turno de la Caja 2
 ('61900000-0000-0000-0000-000000000003','c0000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-000000000001',
  '50000000-0000-0000-0000-000000000002','30000000-0000-0000-0000-000000000001','C1-000102',5000,'2026-11-16 23:02-03',
  '20000000-0000-0000-0000-000000000001');

INSERT INTO public.sale_items (id, club_id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, line_total) VALUES
 -- Costo correcto (Corona cuesta 1000)
 ('62900000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-00000000000a','61900000-0000-0000-0000-000000000001',
  '40000000-0000-0000-0000-000000000001','Corona',1,5000,1000,5000),
 -- M2: el aparato dice que la Corona cuesta 0
 ('62900000-0000-0000-0000-000000000002','c0000000-0000-0000-0000-00000000000a','61900000-0000-0000-0000-000000000002',
  '40000000-0000-0000-0000-000000000001','Corona',1,5000,0,5000);
SELECT public.t_logout();

DO $$ BEGIN
    ASSERT (SELECT catalog_unit_cost FROM public.sale_items WHERE id = '62900000-0000-0000-0000-000000000002') = 1000,
           'El costo del catalogo al recibir queda en la linea';
    ASSERT (SELECT unit_cost FROM public.sale_items WHERE id = '62900000-0000-0000-0000-000000000002') = 0,
           'Lo que mando el aparato se guarda igual: no se rechaza (regla 15)';
    ASSERT (SELECT count(*) FROM public.sales WHERE id::text LIKE '619%') = 3, 'Ninguna venta rechazada';

    ASSERT NOT EXISTS (SELECT 1 FROM public.v_pos_upload_issues WHERE sale_id = '61900000-0000-0000-0000-000000000001'),
           'Una venta correcta no es un problema';
    ASSERT (SELECT array_agg(issue ORDER BY issue) FROM public.v_pos_upload_issues
             WHERE sale_id = '61900000-0000-0000-0000-000000000002')
           = ARRAY['cost_mismatch', 'register_not_in_token'],
           'Caja distinta a la del token y costo falso quedan marcados';
    ASSERT (SELECT expected_cash_register_id FROM public.v_pos_upload_issues
             WHERE sale_id = '61900000-0000-0000-0000-000000000002' AND issue = 'register_not_in_token')
           = '20000000-0000-0000-0000-000000000001', 'Con la caja del token';
    ASSERT (SELECT expected_amount FROM public.v_pos_upload_issues
             WHERE sale_item_id = '62900000-0000-0000-0000-000000000002') = 1000, 'Con el costo del catalogo';
    ASSERT (SELECT array_agg(issue ORDER BY issue) FROM public.v_pos_upload_issues
             WHERE sale_id = '61900000-0000-0000-0000-000000000003') = ARRAY['shift_of_other_register'],
           'Venta de un turno de otra caja: marcada';
    ASSERT (SELECT array_agg(issue ORDER BY issue) FROM public.v_pos_upload_issues
             WHERE cash_shift_id = '51000000-0000-0000-0000-000000000002' AND sale_id IS NULL)
           = ARRAY['shift_not_in_token'], 'Turno de otra caja abierto con el token: marcado';
    ASSERT NOT EXISTS (SELECT 1 FROM public.v_pos_upload_issues
                        WHERE cash_shift_id = '51000000-0000-0000-0000-000000000001' AND sale_id IS NULL),
           'Un turno correcto no es un problema';
    -- Ventas cargadas sin token (datos viejos, pruebas): no se marcan
    ASSERT NOT EXISTS (SELECT 1 FROM public.v_pos_upload_issues
                        WHERE issue = 'register_not_in_token' AND sale_id::text NOT LIKE '619%'),
           'Sin caja del token no hay nada que comparar';
END $$;

-- El costo del catalogo lo pone la base aunque el aparato lo mande
SELECT public.t_as_service();
INSERT INTO public.sale_items (id, club_id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, line_total,
                               catalog_unit_cost) VALUES
 ('62900000-0000-0000-0000-000000000003','c0000000-0000-0000-0000-00000000000a','61900000-0000-0000-0000-000000000001',
  '40000000-0000-0000-0000-000000000002','Heineken',1,6000,2000,6000, 1);
SELECT public.t_logout();
DO $$ BEGIN
    ASSERT (SELECT catalog_unit_cost FROM public.sale_items WHERE id = '62900000-0000-0000-0000-000000000003') = 2000,
           'catalog_unit_cost no lo decide quien inserta';
END $$;

-- ---------------------------------------------------------------------
-- M3: sustitucion. La barra dice que la Heineken cuesta 0 y vale 1
-- ---------------------------------------------------------------------
SELECT public.t_as_service();
INSERT INTO public.sale_item_substitutions (id, club_id, sale_id, sale_item_id, quantity, substitute_product_id,
    substitute_product_name, substitute_unit_price, substitute_unit_cost, original_product_id, original_product_name,
    original_unit_price, original_unit_cost, location_id, authorized_by_user_id, occurred_at) VALUES
 ('63900000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-00000000000a','61900000-0000-0000-0000-000000000001',
  '62900000-0000-0000-0000-000000000001',1,'40000000-0000-0000-0000-000000000002','Agua',1,0,
  '40000000-0000-0000-0000-000000000001','Corona',5000,1000,'10000000-0000-0000-0000-00000000000a',
  '30000000-0000-0000-0000-000000000003','2026-11-16 23:30-03');
SELECT public.t_logout();
DO $$
DECLARE s public.sale_item_substitutions%ROWTYPE;
BEGIN
    SELECT * INTO s FROM public.sale_item_substitutions WHERE id = '63900000-0000-0000-0000-000000000001';
    ASSERT s.substitute_product_name = 'Heineken', 'El nombre del entregado sale del catalogo';
    ASSERT s.substitute_unit_cost = 2000, 'El costo del entregado sale del catalogo (regla 20)';
    ASSERT s.substitute_unit_price = 6500, 'El precio del entregado es el de la barra que lo entrega';
    ASSERT s.cost_difference = 1000, 'Costo extra para el club = 2000 - 1000';
    ASSERT s.price_difference = 1500, 'Diferencia de lista = 6500 - 5000';
END $$;

-- En otra barra (sin precio propio) vale el precio general
INSERT INTO public.sale_items (id, club_id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, line_total) VALUES
 ('62900000-0000-0000-0000-000000000004','c0000000-0000-0000-0000-00000000000a','61900000-0000-0000-0000-000000000001',
  '40000000-0000-0000-0000-000000000001','Corona',1,5000,1000,5000);
SELECT public.t_as_service();
INSERT INTO public.sale_item_substitutions (id, club_id, sale_id, sale_item_id, quantity, substitute_product_id,
    substitute_product_name, substitute_unit_price, substitute_unit_cost, original_product_id, original_product_name,
    original_unit_price, original_unit_cost, location_id, authorized_by_user_id, occurred_at) VALUES
 ('63900000-0000-0000-0000-000000000002','c0000000-0000-0000-0000-00000000000a','61900000-0000-0000-0000-000000000001',
  '62900000-0000-0000-0000-000000000004',1,'40000000-0000-0000-0000-000000000002','x',0,0,
  '40000000-0000-0000-0000-000000000001','Corona',5000,1000,'10000000-0000-0000-0000-00000000000c',
  '30000000-0000-0000-0000-000000000003','2026-11-16 23:31-03');
SELECT public.t_logout();
DO $$ BEGIN
    ASSERT (SELECT substitute_unit_price FROM public.sale_item_substitutions
             WHERE id = '63900000-0000-0000-0000-000000000002') = 6000, 'Sin precio de barra: el general';
END $$;

-- ---------------------------------------------------------------------
-- Panel: solo lee; aislamiento; anon
-- ---------------------------------------------------------------------
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a1');   -- Ana, club A
DO $$ BEGIN
    ASSERT (SELECT count(*) FROM public.v_pos_upload_issues) >= 4, 'Ana ve el control de su club';
END $$;
SELECT public.t_expect_error($$UPDATE public.sales SET token_cash_register_id = NULL
    WHERE id = '61900000-0000-0000-0000-000000000002'$$, 'permission denied');
SELECT public.t_expect_error($$UPDATE public.sale_items SET catalog_unit_cost = 0
    WHERE id = '62900000-0000-0000-0000-000000000002'$$, 'permission denied');
SELECT public.t_logout();
SELECT public.t_login_as('bbbbbbbb-0000-0000-0000-0000000000b4');   -- encargado del club A
DO $$ BEGIN
    ASSERT (SELECT count(*) FROM public.v_pos_upload_issues) >= 4, 'El encargado ve el control de su club';
END $$;
SELECT public.t_logout();
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a2');   -- Luis, administra solo el club B
DO $$ BEGIN
    ASSERT (SELECT count(*) FROM public.v_pos_upload_issues) = 0, 'Luis no ve el control del club A';
END $$;
SELECT public.t_logout();
SET LOCAL ROLE anon;
SELECT public.t_expect_error('SELECT * FROM public.v_pos_upload_issues', 'permission denied');
RESET ROLE;

ROLLBACK;
