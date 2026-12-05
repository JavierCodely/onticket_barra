-- PRUEBA 160: cajaRRPP (archivo 24, reglas 37 a 41).
-- Alta con PIN y asignacion a una caja; cambio cashier <-> cashier_rrpp
-- conserva la caja; is_rrpp lo pone el servidor y es una foto; venta
-- RRPP sin impuestos; descuento % y fijo; descuento bajo costo marcado
-- (no rechazado); free con margen -costo; motivo obligatorio; promocion y
-- RRPP a la vez rechazado; cajero comun con RRPP marcado; tope por noche
-- (superado, sin tope, auditado); reportes por noche y jornada; reintento
-- sin duplicar; encargado; aislamiento; anon.
BEGIN;
\ir fixture.sql

-- ---- Datos de la prueba (como duenio de la base) ----------------------
-- Noche abierta del club A, impuesto PIX 3 % y una promocion en Corona.
INSERT INTO public.club_nights (id, club_id) VALUES
    ('d1000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-00000000000a');
INSERT INTO public.taxes (id, club_id, name, kind, percentage) VALUES
    ('91000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-00000000000a', 'Comision PIX', 'percentage', 3);
INSERT INTO public.tax_payment_methods (club_id, tax_id, method) VALUES
    ('c0000000-0000-0000-0000-00000000000a', '91000000-0000-0000-0000-000000000001', 'pix');
INSERT INTO public.promotions (id, club_id, product_id, name, kind, percentage) VALUES
    ('e1000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-00000000000a',
     '40000000-0000-0000-0000-000000000001', 'Corona 20 %', 'percentage', 20);

-- ---- 1) Alta del cajaRRPP (Edge Function = service_role) -------------
SELECT public.t_as_service();
INSERT INTO public.users (id, club_id, full_name, role, username, pin_hash) VALUES
    ('31000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-00000000000a', 'Rocio', 'cashier_rrpp', 'rocio', '$hash')
RETURNING id, role;
-- Sin PIN no puede entrar al posnet
SELECT public.t_expect_error($$INSERT INTO public.users (club_id, full_name, role, username) VALUES
    ('c0000000-0000-0000-0000-00000000000a', 'Sin PIN', 'cashier_rrpp', 'sinpin')$$, 'users_login_check');
SELECT public.t_expect_error($$INSERT INTO public.users (club_id, full_name, role, username, pin_hash) VALUES
    ('c0000000-0000-0000-0000-00000000000a', 'Otro rol', 'rrpp', 'otrorol', '$hash')$$, 'violates check constraint "users_');
SELECT public.t_logout();

-- ---- 2) Asignacion a una caja, como el cajero -------------------------
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a1');   -- Ana, club A
INSERT INTO public.staff_assignments (club_id, user_id, cash_register_id) VALUES
    ('c0000000-0000-0000-0000-00000000000a', '31000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002')
RETURNING id;
INSERT INTO public.staff_assignments (club_id, user_id, cash_register_id) VALUES
    ('c0000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001');
SELECT public.t_expect_error($$UPDATE public.staff_assignments SET cash_register_id = NULL, location_id = '10000000-0000-0000-0000-00000000000a'
    WHERE user_id = '31000000-0000-0000-0000-000000000001'$$, 'A un cajero se le asigna una caja');
SELECT public.t_logout();

-- Maria pasa de cajera a cajaRRPP y vuelve: conserva su caja; a barra, la pierde
SELECT public.t_as_service();
UPDATE public.users SET role = 'cashier_rrpp' WHERE id = '30000000-0000-0000-0000-000000000002';
DO $$ BEGIN
    ASSERT (SELECT cash_register_id FROM public.staff_assignments WHERE user_id = '30000000-0000-0000-0000-000000000002')
           = '20000000-0000-0000-0000-000000000001', 'cashier -> cashier_rrpp conserva la caja';
END $$;
UPDATE public.users SET role = 'cashier' WHERE id = '30000000-0000-0000-0000-000000000002';
DO $$ BEGIN
    ASSERT (SELECT count(*) FROM public.staff_assignments WHERE user_id = '30000000-0000-0000-0000-000000000002') = 1,
           'cashier_rrpp -> cashier conserva la caja';
END $$;
UPDATE public.users SET role = 'bartender' WHERE id = '30000000-0000-0000-0000-000000000002';
DO $$ BEGIN
    ASSERT (SELECT count(*) FROM public.staff_assignments WHERE user_id = '30000000-0000-0000-0000-000000000002') = 0,
           'Pasar a barra quita la caja';
    ASSERT (SELECT count(*) FROM public.staff_assignments WHERE user_id = '31000000-0000-0000-0000-000000000001') = 1,
           'Rocio sigue en la Caja 2';
END $$;
SELECT public.t_logout();

-- ---- 3) Tope por noche desde el panel ---------------------------------
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a1');
UPDATE public.club_settings SET rrpp_night_limit = 3000
 WHERE club_id = 'c0000000-0000-0000-0000-00000000000a'
RETURNING rrpp_night_limit;
SELECT public.t_expect_error($$UPDATE public.club_settings SET rrpp_night_limit = -1
    WHERE club_id = 'c0000000-0000-0000-0000-00000000000a'$$, 'club_settings_rrpp_night_limit_check');
-- El panel no vende: ni ventas ni lineas
SELECT public.t_expect_error($$INSERT INTO public.sales (id, club_id, cash_register_id, cash_shift_id, cashier_user_id, ticket_number, total, created_at_device) VALUES
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-000000000002','50000000-0000-0000-0000-000000000002','31000000-0000-0000-0000-000000000001','X',0,now())$$, 'permission denied');
SELECT public.t_expect_error($$INSERT INTO public.sale_items (id, club_id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, line_total, discount_amount, rrpp_kind, rrpp_value, rrpp_reason) VALUES
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','63000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','Corona',1,5000,1000,0,5000,'free',NULL,'Desde el panel')$$, 'permission denied');
-- Ni mueve la configuracion a otro club (tambien lo cubre la prueba 140)
SELECT public.t_expect_error($$UPDATE public.club_settings SET club_id = 'c0000000-0000-0000-0000-00000000000b'$$, 'permission denied');
SELECT public.t_logout();
DO $$ BEGIN
    ASSERT EXISTS (SELECT 1 FROM public.audit_log
                    WHERE action = 'club_settings.updated' AND club_id = 'c0000000-0000-0000-0000-00000000000a'
                      AND actor_id = 'a0000000-0000-0000-0000-000000000001'
                      AND details -> 'rrpp_night_limit' ->> 'to' = '3000.00'
                      AND details -> 'rrpp_night_limit' -> 'from' = 'null'::jsonb
                      AND NOT details ? 'palette'),
           'El cambio de tope queda auditado con antes y despues (y sin la paleta, que no cambio)';
END $$;


-- ---- 4) Ventas (como pos-upload: service_role) -----------------------
SELECT public.t_as_service();
-- S1 (Rocio, el posnet manda is_rrpp = false: lo corrige el servidor):
--    Corona x2 al 20 %: lista 10000, descuento 2000, cobrado 8000 (costo 2000)
--    Heineken x1 free: descuento 6000, cobrado 0, costo 2000
INSERT INTO public.sales (id, club_id, cash_register_id, cash_shift_id, cashier_user_id, ticket_number, total, created_at_device, night_id, is_rrpp) VALUES
 ('63000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-000000000002','50000000-0000-0000-0000-000000000002',
  '31000000-0000-0000-0000-000000000001','C2-001',8000,'2026-11-06 23:30-03','d1000000-0000-0000-0000-000000000001', false);
INSERT INTO public.sale_items (id, club_id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, line_total, discount_amount, rrpp_kind, rrpp_value, rrpp_reason) VALUES
 ('73000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-00000000000a','63000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','Corona',2,5000,1000,8000,2000,'percentage',20,'Mesa VIP'),
 ('73000000-0000-0000-0000-000000000002','c0000000-0000-0000-0000-00000000000a','63000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000002','Heineken',1,6000,2000,0,6000,'free',NULL,'Cumpleanios');
INSERT INTO public.sale_payments (id, club_id, sale_id, method, amount) VALUES
 ('83000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-00000000000a','63000000-0000-0000-0000-000000000001','pix',8000);
-- Reintento del mismo envio: no duplica
INSERT INTO public.sales (id, club_id, cash_register_id, cash_shift_id, cashier_user_id, ticket_number, total, created_at_device, night_id) VALUES
 ('63000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-000000000002','50000000-0000-0000-0000-000000000002',
  '31000000-0000-0000-0000-000000000001','C2-001',8000,'2026-11-06 23:30-03','d1000000-0000-0000-0000-000000000001')
 ON CONFLICT (id) DO NOTHING;
INSERT INTO public.sale_items (id, club_id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, line_total, discount_amount, rrpp_kind, rrpp_value, rrpp_reason) VALUES
 ('73000000-0000-0000-0000-000000000002','c0000000-0000-0000-0000-00000000000a','63000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000002','Heineken',1,6000,2000,0,6000,'free',NULL,'Cumpleanios')
 ON CONFLICT (id) DO NOTHING;

-- S2 (Rocio): Corona x1 fijo $1000 (cobrado 4000) y Corona x1 fijo $4500
--    (cobrado 500 < costo 1000: se ACEPTA y se marca). El posnet mando
--    ademas un impuesto (no debia): se acepta y se marca.
INSERT INTO public.sales (id, club_id, cash_register_id, cash_shift_id, cashier_user_id, ticket_number, total, created_at_device, night_id) VALUES
 ('63000000-0000-0000-0000-000000000002','c0000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-000000000002','50000000-0000-0000-0000-000000000002',
  '31000000-0000-0000-0000-000000000001','C2-002',4500,'2026-11-06 23:40-03','d1000000-0000-0000-0000-000000000001');
INSERT INTO public.sale_items (id, club_id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, line_total, discount_amount, rrpp_kind, rrpp_value, rrpp_reason) VALUES
 ('73000000-0000-0000-0000-000000000003','c0000000-0000-0000-0000-00000000000a','63000000-0000-0000-0000-000000000002','40000000-0000-0000-0000-000000000001','Corona',1,5000,1000,4000,1000,'fixed',1000,'Promotor'),
 ('73000000-0000-0000-0000-000000000004','c0000000-0000-0000-0000-00000000000a','63000000-0000-0000-0000-000000000002','40000000-0000-0000-0000-000000000001','Corona',1,5000,1000,500,4500,'fixed',4500,'Amigo');
INSERT INTO public.sale_payments (id, club_id, sale_id, method, amount) VALUES
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','63000000-0000-0000-0000-000000000002','pix',4500);
INSERT INTO public.sale_taxes (id, club_id, sale_id, tax_id, tax_name, kind, percentage, fixed_amount, applies_to_methods, taxable_ratio, amount) VALUES
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','63000000-0000-0000-0000-000000000002','91000000-0000-0000-0000-000000000001','Comision PIX','percentage',3,NULL,'pix',1,135);

-- S3 (Juan, cajero comun; el posnet manda is_rrpp = true: lo corrige el
--    servidor): Corona x1 con 10 % RRPP. Se acepta y se marca.
INSERT INTO public.sales (id, club_id, cash_register_id, cash_shift_id, cashier_user_id, ticket_number, total, created_at_device, night_id, is_rrpp) VALUES
 ('63000000-0000-0000-0000-000000000003','c0000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000001','C1-001',4500,'2026-11-06 23:45-03','d1000000-0000-0000-0000-000000000001', true);
INSERT INTO public.sale_items (id, club_id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, line_total, discount_amount, rrpp_kind, rrpp_value, rrpp_reason) VALUES
 ('73000000-0000-0000-0000-000000000005','c0000000-0000-0000-0000-00000000000a','63000000-0000-0000-0000-000000000003','40000000-0000-0000-0000-000000000001','Corona',1,5000,1000,4500,500,'percentage',10,'Conocido');
INSERT INTO public.sale_payments (id, club_id, sale_id, method, amount) VALUES
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','63000000-0000-0000-0000-000000000003','cash',4500);

-- S4 (Rocio): Corona x1 al 10 % pero el posnet desconto 1000 (mal): se acepta y se marca.
INSERT INTO public.sales (id, club_id, cash_register_id, cash_shift_id, cashier_user_id, ticket_number, total, created_at_device, night_id) VALUES
 ('63000000-0000-0000-0000-000000000004','c0000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-000000000002','50000000-0000-0000-0000-000000000002',
  '31000000-0000-0000-0000-000000000001','C2-003',4000,'2026-11-06 23:50-03','d1000000-0000-0000-0000-000000000001');
INSERT INTO public.sale_items (id, club_id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, line_total, discount_amount, rrpp_kind, rrpp_value, rrpp_reason) VALUES
 ('73000000-0000-0000-0000-000000000006','c0000000-0000-0000-0000-00000000000a','63000000-0000-0000-0000-000000000004','40000000-0000-0000-0000-000000000001','Corona',1,5000,1000,4000,1000,'percentage',10,'Error de calculo');
INSERT INTO public.sale_payments (id, club_id, sale_id, method, amount) VALUES
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','63000000-0000-0000-0000-000000000004','cash',4000);

-- S6, S7 y S8 (Juan, cajero comun, jornada del sabado 07):
--   S6: pagada parte PIX (2000) y parte efectivo, SIN impuestos: se marca missing_taxes por 2000.
--   S7: igual, pero recibida antes de crear el impuesto (historia vieja): no se marca.
--   S8: pagada con PIX y con su impuesto: no se marca.
INSERT INTO public.sales (id, club_id, cash_register_id, cash_shift_id, cashier_user_id, ticket_number, total, created_at_device, night_id, received_at) VALUES
 ('63000000-0000-0000-0000-000000000006','c0000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000001','C1-002',5000,'2026-11-07 20:00-03','d1000000-0000-0000-0000-000000000001', now()),
 ('63000000-0000-0000-0000-000000000007','c0000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000001','C1-003',5000,'2026-01-01 20:00-03',NULL, '2026-01-01 20:05-03'),
 ('63000000-0000-0000-0000-000000000008','c0000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000001','C1-004',5000,'2026-11-07 20:10-03','d1000000-0000-0000-0000-000000000001', now());
INSERT INTO public.sale_items (id, club_id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, line_total) VALUES
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','63000000-0000-0000-0000-000000000006','40000000-0000-0000-0000-000000000001','Corona',1,5000,1000,5000),
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','63000000-0000-0000-0000-000000000007','40000000-0000-0000-0000-000000000001','Corona',1,5000,1000,5000),
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','63000000-0000-0000-0000-000000000008','40000000-0000-0000-0000-000000000001','Corona',1,5000,1000,5000);
INSERT INTO public.sale_payments (id, club_id, sale_id, method, amount) VALUES
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','63000000-0000-0000-0000-000000000006','pix',2000),
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','63000000-0000-0000-0000-000000000006','cash',3000),
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','63000000-0000-0000-0000-000000000007','pix',5000),
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','63000000-0000-0000-0000-000000000008','pix',5000);
INSERT INTO public.sale_taxes (id, club_id, sale_id, tax_id, tax_name, kind, percentage, fixed_amount, applies_to_methods, taxable_ratio, amount) VALUES
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','63000000-0000-0000-0000-000000000008','91000000-0000-0000-0000-000000000001','Comision PIX','percentage',3,NULL,'pix',1,150);

-- Una venta del club A no puede ser de un cajaRRPP del club B (clave compuesta: 23503)
INSERT INTO public.users (id, club_id, full_name, role, username, pin_hash) VALUES
    ('31000000-0000-0000-0000-0000000000b1', 'c0000000-0000-0000-0000-00000000000b', 'RRPP de B', 'cashier_rrpp', 'rrppb', '$hash');
DO $$ BEGIN
    ASSERT public.t_sqlstate($q$INSERT INTO public.sales (id, club_id, cash_register_id, cash_shift_id, cashier_user_id, ticket_number, total, created_at_device) VALUES
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-000000000002','50000000-0000-0000-0000-000000000002',
  '31000000-0000-0000-0000-0000000000b1','C2-999',0,'2026-11-06 23:58-03')$q$) = '23503',
           'Venta del club A con un cajaRRPP del club B: 23503';
END $$;

-- Datos imposibles: los frena la base (pos-upload los manda a sync_errors)
-- Motivo obligatorio y no vacio
SELECT public.t_expect_error($$INSERT INTO public.sale_items (id, club_id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, line_total, discount_amount, rrpp_kind, rrpp_value) VALUES
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','63000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','Corona',1,5000,1000,4500,500,'percentage',10)$$, 'sale_items_rrpp_reason_check');
SELECT public.t_expect_error($$INSERT INTO public.sale_items (id, club_id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, line_total, discount_amount, rrpp_kind, rrpp_value, rrpp_reason) VALUES
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','63000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','Corona',1,5000,1000,0,5000,'free',NULL,'   ')$$, 'sale_items_rrpp_reason_check');
SELECT public.t_expect_error($$INSERT INTO public.sale_items (id, club_id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, line_total, rrpp_reason) VALUES
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','63000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','Corona',1,5000,1000,5000,'Motivo sin descuento')$$, 'sale_items_rrpp_reason_check');
-- Promocion y RRPP en la misma linea: no
SELECT public.t_expect_error($$INSERT INTO public.sale_items (id, club_id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, line_total, discount_amount, promotion_id, promotion_name, rrpp_kind, rrpp_value, rrpp_reason) VALUES
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','63000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','Corona',1,5000,1000,4000,1000,
  'e1000000-0000-0000-0000-000000000001','Corona 20 %','fixed',1000,'Doble')$$, 'sale_items_discount_check');
-- Descuento sin promocion ni RRPP: no
SELECT public.t_expect_error($$INSERT INTO public.sale_items (id, club_id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, line_total, discount_amount) VALUES
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','63000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','Corona',1,5000,1000,4000,1000)$$, 'sale_items_discount_check');
-- Estructura del RRPP: free cobra 0 y sin valor; porcentaje entre 0 y 100; tipo conocido
SELECT public.t_expect_error($$INSERT INTO public.sale_items (id, club_id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, line_total, discount_amount, rrpp_kind, rrpp_reason) VALUES
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','63000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','Corona',2,5000,1000,5000,5000,'free','Medio free')$$, 'sale_items_rrpp_check');
SELECT public.t_expect_error($$INSERT INTO public.sale_items (id, club_id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, line_total, discount_amount, rrpp_kind, rrpp_value, rrpp_reason) VALUES
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','63000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','Corona',1,5000,1000,0,5000,'free',100,'Free con valor')$$, 'sale_items_rrpp_check');
SELECT public.t_expect_error($$INSERT INTO public.sale_items (id, club_id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, line_total, discount_amount, rrpp_kind, rrpp_value, rrpp_reason) VALUES
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','63000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','Corona',1,5000,1000,5000,0,'percentage',0,'Cero')$$, 'sale_items_rrpp_check');
SELECT public.t_expect_error($$INSERT INTO public.sale_items (id, club_id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, line_total, discount_amount, rrpp_kind, rrpp_value, rrpp_reason) VALUES
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','63000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','Corona',1,5000,1000,0,5000,'percentage',101,'Mas de 100')$$, 'sale_items_rrpp_check');
SELECT public.t_expect_error($$INSERT INTO public.sale_items (id, club_id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, line_total, discount_amount, rrpp_kind, rrpp_value, rrpp_reason) VALUES
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','63000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','Corona',1,5000,1000,4000,1000,'gift',1000,'Otro tipo')$$, 'sale_items_rrpp_check');
-- is_rrpp no se cambia despues (ni service_role), ni se edita la linea
SELECT public.t_expect_error($$UPDATE public.sales SET is_rrpp = false WHERE id = '63000000-0000-0000-0000-000000000001'$$, 'solo puede cambiar el estado de retiro');
SELECT public.t_expect_error($$UPDATE public.sale_items SET rrpp_reason = 'otro' WHERE id = '73000000-0000-0000-0000-000000000001'$$, 'solo agregar');
SELECT public.t_logout();

DO $$ BEGIN
    ASSERT (SELECT is_rrpp FROM public.sales WHERE id = '63000000-0000-0000-0000-000000000001'),
           'Venta de un cajaRRPP: is_rrpp = true aunque el posnet mande false';
    ASSERT NOT (SELECT is_rrpp FROM public.sales WHERE id = '63000000-0000-0000-0000-000000000003'),
           'Venta de un cajero comun: is_rrpp = false aunque el posnet mande true';
    ASSERT (SELECT count(*) FROM public.sale_items WHERE sale_id = '63000000-0000-0000-0000-000000000001') = 2,
           'El reintento no duplica lineas';
    ASSERT (SELECT count(*) FROM public.sale_taxes WHERE sale_id = '63000000-0000-0000-0000-000000000001') = 0,
           'Venta RRPP sin impuestos';
    ASSERT (SELECT count(*) FROM public.inventory_movements
             WHERE sale_item_id = '73000000-0000-0000-0000-000000000002' AND movement_type = 'sale' AND quantity = -1) = 1,
           'El free descuenta stock como cualquier venta';
END $$;


-- ---- 5) Reportes (panel) ----------------------------------------------
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a1');
DO $$
DECLARE
    f record;
BEGIN
    -- Linea al 20 %
    SELECT * INTO f FROM public.v_sale_item_financials WHERE sale_item_id = '73000000-0000-0000-0000-000000000001';
    ASSERT f.revenue = 8000 AND f.rrpp_discount = 2000 AND f.promotion_discount = 0 AND f.rrpp_free_cost = 0,
           'Descuento RRPP aparte de la promocion';
    ASSERT f.tax_total = 0 AND f.net_margin = 6000, 'Venta RRPP sin impuestos: margen neto = 8000 - 2000';
    ASSERT f.is_rrpp AND f.rrpp_kind = 'percentage' AND f.rrpp_value = 20 AND f.rrpp_reason = 'Mesa VIP',
           'La linea muestra tipo, valor y motivo';
    ASSERT f.night_id = 'd1000000-0000-0000-0000-000000000001' AND f.cashier_user_id = '31000000-0000-0000-0000-000000000001',
           'La linea muestra noche y cajero';
    -- Free
    SELECT * INTO f FROM public.v_sale_item_financials WHERE sale_item_id = '73000000-0000-0000-0000-000000000002';
    ASSERT f.revenue = 0,             'Free: ingreso 0';
    ASSERT f.gross_margin = -2000,    'Free: margen bruto = -costo';
    ASSERT f.net_margin = -2000,      'Free: margen neto = -costo (sin impuestos)';
    ASSERT f.rrpp_free_cost = 2000,   'Free: costo regalado';
    ASSERT f.rrpp_discount = 0 AND f.promotion_discount = 0, 'Free: no es descuento ni promocion';

    -- Jornada del viernes 06
    SELECT * INTO f FROM public.v_club_daily_stats
     WHERE club_id = 'c0000000-0000-0000-0000-00000000000a' AND business_day = DATE '2026-11-06';
    ASSERT f.rrpp_discount = 9000,  'Jornada: descuentos RRPP 2000 + 1000 + 4500 + 500 (venta comun) + 1000';
    ASSERT f.rrpp_free_cost = 2000, 'Jornada: costo de los frees';
    ASSERT f.rrpp_free_units = 1,   'Jornada: unidades free';
    ASSERT f.promotion_discount = 0, 'Jornada: sin promociones';
    ASSERT f.revenue = 21000,       'Jornada: lo cobrado (8000 + 4500 + 4500 + 4000)';

    -- Lista de ventas
    ASSERT (SELECT is_rrpp FROM public.v_sales_list WHERE id = '63000000-0000-0000-0000-000000000002'),
           'La lista de ventas marca la venta RRPP';
    ASSERT NOT (SELECT is_rrpp FROM public.v_sales_list WHERE id = '63000000-0000-0000-0000-000000000003'),
           'Y no la del cajero comun';

    -- Por noche y cajaRRPP (tope 3000)
    SELECT * INTO f FROM public.v_rrpp_night_totals
     WHERE night_id = 'd1000000-0000-0000-0000-000000000001' AND cashier_user_id = '31000000-0000-0000-0000-000000000001';
    ASSERT f.cashier_name = 'Rocio',     'Noche: nombre del cajaRRPP';
    ASSERT f.sales_count = 3,            'Noche: 3 ventas RRPP';
    ASSERT f.collected = 16500,          'Noche: cobrado 8000 + 4500 + 4000';
    ASSERT f.discount_lines = 4,         'Noche: 4 lineas con descuento';
    ASSERT f.discount_amount = 8500,     'Noche: descuentos 2000 + 1000 + 4500 + 1000';
    ASSERT f.free_units = 1 AND f.free_cost = 2000 AND f.free_list_value = 6000, 'Noche: frees a costo y a lista';
    ASSERT f.total_benefit = 10500,      'Noche: beneficio = descuentos + costo de frees';
    ASSERT f.night_limit = 3000,         'Noche: tope del club';
    ASSERT f.excess_amount = 7500,       'Noche: exceso';
    ASSERT f.limit_exceeded,             'Noche: tope superado';
    ASSERT (SELECT count(*) FROM public.v_rrpp_night_totals) = 1, 'El cajero comun no figura como cajaRRPP';

    -- Por jornada
    SELECT * INTO f FROM public.v_rrpp_daily_totals
     WHERE business_day = DATE '2026-11-06' AND cashier_user_id = '31000000-0000-0000-0000-000000000001';
    ASSERT f.sales_count = 3 AND f.collected = 16500 AND f.discount_amount = 8500
           AND f.free_units = 1 AND f.free_cost = 2000 AND f.total_benefit = 10500,
           'Jornada por cajaRRPP: mismos numeros que la noche';

    -- Control: exactamente estos problemas
    ASSERT (SELECT array_agg(issue || ':' || COALESCE(ticket_number, '-') ORDER BY issue, ticket_number)
              FROM public.v_rrpp_issues)
           = ARRAY['below_cost:C2-002', 'missing_taxes:C1-002', 'night_limit_exceeded:-', 'not_rrpp_sale:C1-001',
                   'taxes_on_rrpp_sale:C2-002', 'wrong_amount:C2-003'],
           'Control: bajo costo, venta comun sin impuestos (no la vieja ni la que los tiene), tope, RRPP en venta comun, impuestos en RRPP y monto mal calculado';
    SELECT * INTO f FROM public.v_rrpp_issues WHERE issue = 'missing_taxes';
    ASSERT f.amount = 2000 AND f.cashier_name = 'Juan' AND f.sale_id = '63000000-0000-0000-0000-000000000006',
           'Venta comun sin impuestos: lo pagado con el metodo del impuesto (2000 de PIX)';
    SELECT * INTO f FROM public.v_rrpp_issues WHERE issue = 'below_cost';
    ASSERT f.sale_item_id = '73000000-0000-0000-0000-000000000004' AND f.amount = 500 AND f.expected_amount = 1000
           AND f.rrpp_reason = 'Amigo' AND f.cashier_name = 'Rocio',
           'Bajo costo: cobrado 500 contra costo 1000, con motivo y quien';
    SELECT * INTO f FROM public.v_rrpp_issues WHERE issue = 'wrong_amount';
    ASSERT f.amount = 1000 AND f.expected_amount = 500, 'Monto mal calculado: 1000 contra 500 (10 % de 5000)';
    SELECT * INTO f FROM public.v_rrpp_issues WHERE issue = 'taxes_on_rrpp_sale';
    ASSERT f.amount = 135, 'Impuestos en venta RRPP: su suma';
    SELECT * INTO f FROM public.v_rrpp_issues WHERE issue = 'night_limit_exceeded';
    ASSERT f.amount = 10500 AND f.expected_amount = 3000 AND f.night_id = 'd1000000-0000-0000-0000-000000000001',
           'Tope superado: beneficio contra tope';
    SELECT * INTO f FROM public.v_rrpp_issues WHERE issue = 'not_rrpp_sale';
    ASSERT f.cashier_name = 'Juan' AND f.amount = 500, 'RRPP dado por un cajero comun';
END $$;

-- Sin tope (NULL) no marca; con tope alto tampoco
UPDATE public.club_settings SET rrpp_night_limit = NULL WHERE club_id = 'c0000000-0000-0000-0000-00000000000a';
DO $$ BEGIN
    ASSERT (SELECT NOT limit_exceeded AND excess_amount = 0 AND night_limit IS NULL FROM public.v_rrpp_night_totals),
           'Sin tope: no hay exceso';
    ASSERT NOT EXISTS (SELECT 1 FROM public.v_rrpp_issues WHERE issue = 'night_limit_exceeded'), 'Sin tope: no se marca';
END $$;
UPDATE public.club_settings SET rrpp_night_limit = 10500 WHERE club_id = 'c0000000-0000-0000-0000-00000000000a';
DO $$ BEGIN
    ASSERT (SELECT NOT limit_exceeded AND excess_amount = 0 FROM public.v_rrpp_night_totals),
           'Beneficio igual al tope: no se pasa';
END $$;
UPDATE public.club_settings SET rrpp_night_limit = 10000 WHERE club_id = 'c0000000-0000-0000-0000-00000000000a';
DO $$ BEGIN
    ASSERT (SELECT limit_exceeded AND excess_amount = 500 FROM public.v_rrpp_night_totals),
           'El tope cuenta tambien el costo de los frees (8500 + 2000 > 10000)';
END $$;
SELECT public.t_logout();

DO $$ BEGIN
    ASSERT (SELECT count(*) FROM public.audit_log
             WHERE action = 'club_settings.updated' AND details ? 'rrpp_night_limit') = 4,
           'Cada cambio de tope queda auditado';
END $$;


-- ---- 6) is_rrpp es una foto: cambiar el rol despues no la toca --------
SELECT public.t_as_service();
UPDATE public.users SET role = 'cashier' WHERE id = '31000000-0000-0000-0000-000000000001';
INSERT INTO public.sales (id, club_id, cash_register_id, cash_shift_id, cashier_user_id, ticket_number, total, created_at_device, night_id) VALUES
 ('63000000-0000-0000-0000-000000000005','c0000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-000000000002','50000000-0000-0000-0000-000000000002',
  '31000000-0000-0000-0000-000000000001','C2-004',5000,'2026-11-06 23:55-03','d1000000-0000-0000-0000-000000000001');
SELECT public.t_logout();
DO $$ BEGIN
    ASSERT (SELECT is_rrpp FROM public.sales WHERE id = '63000000-0000-0000-0000-000000000001'),
           'La venta RRPP sigue siendo RRPP aunque la persona ya sea cajera';
    ASSERT NOT (SELECT is_rrpp FROM public.sales WHERE id = '63000000-0000-0000-0000-000000000005'),
           'Su venta nueva, como cajera, no es RRPP';
    ASSERT (SELECT sales_count FROM public.v_rrpp_night_totals) = 3, 'El reporte de la noche no cambia';
    ASSERT (SELECT count(*) FROM public.staff_assignments WHERE user_id = '31000000-0000-0000-0000-000000000001') = 1,
           'cashier_rrpp -> cashier conserva la caja';
END $$;


-- ---- 7) Encargado, aislamiento y anon ---------------------------------
SELECT public.t_login_as('bbbbbbbb-0000-0000-0000-0000000000b4');   -- Encargado A
UPDATE public.club_settings SET rrpp_night_limit = 50000 WHERE club_id = 'c0000000-0000-0000-0000-00000000000a';
DO $$ BEGIN
    ASSERT (SELECT count(*) FROM public.v_rrpp_night_totals) = 1, 'El encargado ve el reporte de su club';
    ASSERT (SELECT count(*) FROM public.v_rrpp_daily_totals) = 1, 'Y el de la jornada';
    ASSERT (SELECT count(*) FROM public.v_rrpp_issues) > 0,       'Y los controles';
    ASSERT (SELECT rrpp_night_limit FROM public.club_settings) = 50000, 'El encargado cambia el tope';
END $$;
SELECT public.t_logout();

SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a2');   -- Luis, club B
UPDATE public.club_settings SET rrpp_night_limit = 1 WHERE club_id = 'c0000000-0000-0000-0000-00000000000a';
DO $$ BEGIN
    ASSERT (SELECT count(*) FROM public.v_rrpp_night_totals) = 0, 'Luis no ve el reporte por noche del club A';
    ASSERT (SELECT count(*) FROM public.v_rrpp_daily_totals) = 0, 'Ni el de la jornada';
    ASSERT (SELECT count(*) FROM public.v_rrpp_issues) = 0,       'Ni los controles';
    ASSERT (SELECT count(*) FROM public.sale_items WHERE rrpp_kind IS NOT NULL) = 0, 'Ni las lineas RRPP';
    ASSERT (SELECT count(*) FROM public.v_sale_item_financials) = 0, 'Ni las finanzas';
END $$;
SELECT public.t_logout();
DO $$ BEGIN
    ASSERT (SELECT rrpp_night_limit FROM public.club_settings WHERE club_id = 'c0000000-0000-0000-0000-00000000000a') = 50000,
           'Luis no cambia el tope del club A';
END $$;

-- ---- 8) Ventas RRPP de un cajero inactivo o borrado -------------------
SELECT public.t_as_service();
UPDATE public.users SET active = false WHERE id = '31000000-0000-0000-0000-000000000001';
SELECT public.t_logout();
DO $$ BEGIN
    ASSERT (SELECT array_agg(ticket_number ORDER BY ticket_number) FROM public.v_rrpp_issues WHERE issue = 'inactive_cashier')
           = ARRAY['C2-001', 'C2-002', 'C2-003'],
           'Cajero inactivo: se marcan sus ventas RRPP (no la venta comun C2-004)';
    ASSERT (SELECT amount FROM public.v_rrpp_issues WHERE issue = 'inactive_cashier' AND ticket_number = 'C2-001') = 8000,
           'Cajero inactivo: monto = total de la venta';
END $$;
SELECT public.t_as_service();
UPDATE public.users SET active = true, deleted_at = now() WHERE id = '31000000-0000-0000-0000-000000000001';
SELECT public.t_logout();
DO $$ BEGIN
    ASSERT (SELECT count(*) FROM public.v_rrpp_issues WHERE issue = 'inactive_cashier') = 3,
           'Cajero borrado: tambien se marca';
END $$;
SELECT public.t_as_service();
UPDATE public.users SET deleted_at = NULL WHERE id = '31000000-0000-0000-0000-000000000001';
SELECT public.t_logout();
DO $$ BEGIN
    ASSERT (SELECT count(*) FROM public.v_rrpp_issues WHERE issue = 'inactive_cashier') = 0,
           'Cajero activo: no se marca';
END $$;

SET LOCAL ROLE anon;
SELECT public.t_expect_error('SELECT * FROM public.v_rrpp_night_totals', 'permission denied');
SELECT public.t_expect_error('SELECT * FROM public.v_rrpp_daily_totals', 'permission denied');
SELECT public.t_expect_error('SELECT * FROM public.v_rrpp_issues', 'permission denied');
SELECT public.t_expect_error('SELECT rrpp_night_limit FROM public.club_settings', 'permission denied');
RESET ROLE;

ROLLBACK;
