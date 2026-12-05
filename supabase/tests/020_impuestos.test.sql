-- PRUEBA 020: impuestos por club (vista previa, calculo UNA VEZ POR
-- CARRITO, pago mixto, activar/desactivar sin perder historial), jornada,
-- estadisticas y totales de cada impuesto por noche y por jornada.
BEGIN;
\ir fixture.sql

-- Impuestos del Club A:  Comision PIX 3 % (PIX)
--                        Imp debitos y creditos 1,2 % (PIX y transferencia)
--                        Tasa fija $50 por venta (todos los metodos)
-- Club B: un impuesto propio, para probar el aislamiento.
INSERT INTO public.taxes (id, club_id, name, kind, percentage, fixed_amount) VALUES
 ('90000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-00000000000a','Comision PIX','percentage',3,NULL),
 ('90000000-0000-0000-0000-000000000002','c0000000-0000-0000-0000-00000000000a','Imp debitos y creditos','percentage',1.2,NULL),
 ('90000000-0000-0000-0000-000000000003','c0000000-0000-0000-0000-00000000000a','Tasa fija','fixed',NULL,50),
 ('90000000-0000-0000-0000-00000000000b','c0000000-0000-0000-0000-00000000000b','Impuesto de B','percentage',5,NULL);
INSERT INTO public.tax_payment_methods (club_id, tax_id, method) VALUES
 ('c0000000-0000-0000-0000-00000000000a','90000000-0000-0000-0000-000000000001','pix'),
 ('c0000000-0000-0000-0000-00000000000a','90000000-0000-0000-0000-000000000002','pix'),
 ('c0000000-0000-0000-0000-00000000000a','90000000-0000-0000-0000-000000000002','transfer'),
 ('c0000000-0000-0000-0000-00000000000b','90000000-0000-0000-0000-00000000000b','pix');
INSERT INTO public.tax_payment_methods (club_id, tax_id, method)
SELECT 'c0000000-0000-0000-0000-00000000000a', '90000000-0000-0000-0000-000000000003', pm.code
  FROM public.payment_methods pm WHERE pm.active;

-- ---- 1) Vista previa al cargar un producto (precio 5000, costo 1000) -
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a1');   -- Ana
DO $$
DECLARE c CONSTANT uuid := 'c0000000-0000-0000-0000-00000000000a';
BEGIN
  ASSERT (SELECT max(total_taxes)        FROM public.product_tax_preview(c,5000,1000) WHERE payment_method='cash')     = 50,   'Efectivo: impuestos 50';
  ASSERT (SELECT max(margin_after_taxes) FROM public.product_tax_preview(c,5000,1000) WHERE payment_method='cash')     = 3950, 'Efectivo: margen 3950';
  ASSERT (SELECT max(total_taxes)        FROM public.product_tax_preview(c,5000,1000) WHERE payment_method='transfer') = 110,  'Transferencia: impuestos 110';
  ASSERT (SELECT max(margin_after_taxes) FROM public.product_tax_preview(c,5000,1000) WHERE payment_method='transfer') = 3890, 'Transferencia: margen 3890';
  ASSERT (SELECT max(total_taxes)        FROM public.product_tax_preview(c,5000,1000) WHERE payment_method='pix')     = 260,  'PIX: impuestos 260';
  ASSERT (SELECT max(net_after_taxes)    FROM public.product_tax_preview(c,5000,1000) WHERE payment_method='pix')     = 4740, 'PIX: neto 4740';
  ASSERT (SELECT max(margin_after_taxes) FROM public.product_tax_preview(c,5000,1000) WHERE payment_method='pix')     = 3740, 'PIX: margen 3740';
  ASSERT (SELECT max(margin_pct)         FROM public.product_tax_preview(c,5000,1000) WHERE payment_method='pix')     = 74.80, 'PIX: margen 74,80 %';
  ASSERT (SELECT count(*) FROM public.product_tax_preview(c,5000,1000) WHERE payment_method='pix') = 3, 'PIX: 3 impuestos, cada uno con su nombre';
  ASSERT (SELECT tax_name FROM public.product_tax_preview(c,5000,1000) WHERE payment_method='cash') = 'Tasa fija', 'Debe mostrar el nombre del impuesto';
  ASSERT (SELECT payment_method_label FROM public.product_tax_preview(c,5000,1000) WHERE payment_method='cash') = 'Efectivo', 'Debe traer la etiqueta del metodo';
  ASSERT (SELECT tax_amount FROM public.product_tax_preview(c,5000,1000) WHERE payment_method='pix' AND tax_name='Comision PIX') = 150, 'Comision PIX: 150';
  -- los metodos salen en orden: PIX, transferencia, efectivo, Mercado Pago (solo los activos; MP del archivo 29)
  ASSERT (SELECT array_agg(y.method ORDER BY y.first_row)
            FROM (SELECT x.payment_method AS method, min(x.rn) AS first_row
                    FROM (SELECT p.payment_method, row_number() OVER () AS rn
                            FROM public.product_tax_preview(c,5000,1000) p) x
                   GROUP BY x.payment_method) y) = ARRAY['pix','transfer','cash','mercadopago'],
         'Orden de los metodos de pago';
  -- sin precio todavia (campo vacio en el formulario): no devuelve filas ni falla
  ASSERT (SELECT count(*) FROM public.product_tax_preview(c,NULL,1000)) = 0, 'Precio vacio: sin filas';
  -- precio 0: no divide por cero
  ASSERT (SELECT max(margin_pct) FROM public.product_tax_preview(c,0,0) WHERE payment_method='pix') IS NULL, 'Precio 0: porcentaje vacio';
END $$;
SELECT public.t_logout();

-- Aislamiento: Luis (Club B) no ve ni calcula con los impuestos del Club A
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a2');
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.product_tax_preview('c0000000-0000-0000-0000-00000000000b',5000,1000) WHERE tax_id IS NULL) = 3,
         'Club B: efectivo, transferencia y Mercado Pago no tienen impuestos';
  ASSERT (SELECT max(margin_after_taxes) FROM public.product_tax_preview('c0000000-0000-0000-0000-00000000000b',5000,1000) WHERE payment_method='cash') = 4000,
         'Sin impuestos el margen es precio - costo';
  ASSERT (SELECT count(*) FROM public.taxes) = 1, 'Luis ve solo el impuesto de su club';
  ASSERT (SELECT count(*) FROM public.product_tax_preview('c0000000-0000-0000-0000-00000000000a',5000,1000)) = 0,
         'Luis NO puede previsualizar el Club A';
END $$;
SELECT public.t_logout();

-- ---- 1b) Metodos de pago: los mismos para todos los clubs -----------
-- PIX, Transferencia, Efectivo y Mercado Pago (archivo 29). "Mixto" no es un metodo: es una venta
-- con varias filas de sale_payments (ver seccion 2, venta S3).
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a1');   -- Ana
DO $$ BEGIN
  ASSERT (SELECT array_agg(code ORDER BY sort_order) FROM public.payment_methods WHERE active) = ARRAY['pix','transfer','cash','mercadopago'],
         'Metodos activos: PIX, Transferencia, Efectivo, Mercado Pago';
  ASSERT (SELECT array_agg(label ORDER BY sort_order) FROM public.payment_methods WHERE active) = ARRAY['PIX','Transferencia','Efectivo','Mercado Pago'],
         'Etiquetas de los metodos';
  ASSERT (SELECT count(*) FROM public.payment_methods WHERE code IN ('card','other') AND NOT active) = 2,
         'Tarjeta y Otro quedan inactivos (no se borran: historia)';
  ASSERT (SELECT count(*) FROM public.product_tax_preview('c0000000-0000-0000-0000-00000000000a',5000,1000)
           WHERE payment_method IN ('card','other')) = 0,
         'La vista previa no muestra metodos inactivos';
END $$;
-- Un impuesto no puede sumar un metodo que ya no se usa
SELECT public.t_expect_error($$INSERT INTO public.tax_payment_methods (club_id, tax_id, method) VALUES ('c0000000-0000-0000-0000-00000000000a','90000000-0000-0000-0000-000000000001','card')$$, 'ya no se usa');
-- El catalogo es global: el panel no lo modifica
SELECT public.t_expect_error($$UPDATE public.payment_methods SET active = true WHERE code = 'card'$$, 'permission denied');
SELECT public.t_logout();

-- ---- 2) Ventas con impuestos (la foto la calcula el posnet) ----------
-- Cada impuesto se calcula UNA VEZ POR CARRITO (por venta) y se guarda
-- una fila por venta e impuesto en sale_taxes (archivo 23):
--   porcentaje: ROUND(total cobrado x % x ratio, 2)
--   fijo      : ROUND(monto x ratio, 2)   una vez por venta, NO por unidad
--   ratio     = lo pagado con los metodos del impuesto / total del ticket
SELECT public.t_as_service();
-- Noche del viernes (la hora la pone la base)
INSERT INTO public.club_nights (id, club_id) VALUES
 ('6a000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-00000000000a');

-- S1: viernes 23:30 - Corona x1 = 5000, todo con PIX: 150 + 60 + 50 = 260
INSERT INTO public.sales (id, club_id, cash_register_id, cash_shift_id, cashier_user_id, ticket_number, total, created_at_device, night_id) VALUES
 ('61000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','C1-100',5000,'2026-11-06 23:30-03','6a000000-0000-0000-0000-000000000001');
INSERT INTO public.sale_items (id, club_id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, line_total) VALUES
 ('71000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-00000000000a','61000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','Corona',1,5000,1000,5000);
INSERT INTO public.sale_payments (id, club_id, sale_id, method, amount) VALUES
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','61000000-0000-0000-0000-000000000001','pix',5000);
INSERT INTO public.sale_taxes (id, club_id, sale_id, tax_id, tax_name, kind, percentage, fixed_amount, applies_to_methods, taxable_ratio, amount) VALUES
 ('91000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-00000000000a','61000000-0000-0000-0000-000000000001','90000000-0000-0000-0000-000000000001','Comision PIX','percentage',3,NULL,'pix',1,150),
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','61000000-0000-0000-0000-000000000001','90000000-0000-0000-0000-000000000002','Imp debitos y creditos','percentage',1.2,NULL,'pix,transfer',1,60),
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','61000000-0000-0000-0000-000000000001','90000000-0000-0000-0000-000000000003','Tasa fija','fixed',NULL,50,'pix,transfer,cash',1,50);
-- Reintento del mismo envio: no duplica (regla 13)
INSERT INTO public.sale_taxes (id, club_id, sale_id, tax_id, tax_name, kind, percentage, fixed_amount, applies_to_methods, taxable_ratio, amount) VALUES
 ('91000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-00000000000a','61000000-0000-0000-0000-000000000001','90000000-0000-0000-0000-000000000001','Comision PIX','percentage',3,NULL,'pix',1,150)
 ON CONFLICT (id) DO NOTHING;

-- S3: sabado 03:00 (misma noche) - Heineken x2 = 12000, pago MIXTO:
--     6000 efectivo + 6000 PIX. La PIX cubre la mitad (ratio 0,5):
--     12000 x 3 % x 0,5 = 180 | 12000 x 1,2 % x 0,5 = 72 | fijo 50 una vez = 50
INSERT INTO public.sales (id, club_id, cash_register_id, cash_shift_id, cashier_user_id, ticket_number, total, created_at_device, night_id) VALUES
 ('61000000-0000-0000-0000-000000000003','c0000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-000000000002','50000000-0000-0000-0000-000000000002','30000000-0000-0000-0000-000000000002','C2-100',12000,'2026-11-07 03:00-03','6a000000-0000-0000-0000-000000000001');
INSERT INTO public.sale_items (id, club_id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, line_total) VALUES
 ('71000000-0000-0000-0000-000000000003','c0000000-0000-0000-0000-00000000000a','61000000-0000-0000-0000-000000000003','40000000-0000-0000-0000-000000000002','Heineken',2,6000,2000,12000);
INSERT INTO public.sale_payments (id, club_id, sale_id, method, amount) VALUES
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','61000000-0000-0000-0000-000000000003','cash',6000),
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','61000000-0000-0000-0000-000000000003','pix',6000);
INSERT INTO public.sale_taxes (id, club_id, sale_id, tax_id, tax_name, kind, percentage, fixed_amount, applies_to_methods, taxable_ratio, amount) VALUES
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','61000000-0000-0000-0000-000000000003','90000000-0000-0000-0000-000000000001','Comision PIX','percentage',3,NULL,'pix',0.5,180),
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','61000000-0000-0000-0000-000000000003','90000000-0000-0000-0000-000000000002','Imp debitos y creditos','percentage',1.2,NULL,'pix,transfer',0.5,72),
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','61000000-0000-0000-0000-000000000003','90000000-0000-0000-0000-000000000003','Tasa fija','fixed',NULL,50,'pix,transfer,cash',1,50);

-- S4: sabado 01:00 (misma noche) - carrito de DOS lineas: Corona x2 (10000)
--     + Heineken x1 (6000) = 16000, todo con transferencia:
--     16000 x 1,2 % = 192 | fijo 50 UNA vez (3 unidades, pero un carrito) = 50
INSERT INTO public.sales (id, club_id, cash_register_id, cash_shift_id, cashier_user_id, ticket_number, total, created_at_device, night_id) VALUES
 ('61000000-0000-0000-0000-000000000004','c0000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-000000000002','50000000-0000-0000-0000-000000000002','30000000-0000-0000-0000-000000000002','C2-101',16000,'2026-11-07 01:00-03','6a000000-0000-0000-0000-000000000001');
INSERT INTO public.sale_items (id, club_id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, line_total) VALUES
 ('71000000-0000-0000-0000-000000000004','c0000000-0000-0000-0000-00000000000a','61000000-0000-0000-0000-000000000004','40000000-0000-0000-0000-000000000001','Corona',2,5000,1000,10000),
 ('71000000-0000-0000-0000-000000000005','c0000000-0000-0000-0000-00000000000a','61000000-0000-0000-0000-000000000004','40000000-0000-0000-0000-000000000002','Heineken',1,6000,2000,6000);
INSERT INTO public.sale_payments (id, club_id, sale_id, method, amount) VALUES
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','61000000-0000-0000-0000-000000000004','transfer',16000);
INSERT INTO public.sale_taxes (id, club_id, sale_id, tax_id, tax_name, kind, percentage, fixed_amount, applies_to_methods, taxable_ratio, amount) VALUES
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','61000000-0000-0000-0000-000000000004','90000000-0000-0000-0000-000000000002','Imp debitos y creditos','percentage',1.2,NULL,'pix,transfer',1,192),
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','61000000-0000-0000-0000-000000000004','90000000-0000-0000-0000-000000000003','Tasa fija','fixed',NULL,50,'pix,transfer,cash',1,50);
SELECT public.t_logout();

SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a1');   -- Ana
DO $$
DECLARE
    c CONSTANT uuid := 'c0000000-0000-0000-0000-00000000000a';
    n CONSTANT uuid := '6a000000-0000-0000-0000-000000000001';
BEGIN
  ASSERT (SELECT count(*) FROM public.v_sale_tax_issues) = 0, 'Montos correctos (incluido el pago mixto): sin problemas';
  ASSERT (SELECT count(*) FROM public.sale_taxes WHERE sale_id='61000000-0000-0000-0000-000000000001') = 3, 'El reintento no duplica';
  -- El fijo se cobra una vez por carrito, no por unidad
  ASSERT (SELECT amount FROM public.v_sale_taxes_detail WHERE sale_id='61000000-0000-0000-0000-000000000004' AND tax_name='Tasa fija') = 50,
         'Carrito de 3 unidades: la tasa fija se cobra una vez (50, no 150)';
  ASSERT (SELECT sum(amount) FROM public.v_sale_taxes_detail WHERE sale_id='61000000-0000-0000-0000-000000000004') = 242, 'S4 impuestos 242';
  ASSERT (SELECT count(*) FROM public.v_sale_taxes_detail WHERE sale_id='61000000-0000-0000-0000-000000000004') = 2, 'S4: una fila por impuesto';
  ASSERT (SELECT bool_and(night_id = n AND business_day = DATE '2026-11-06') FROM public.v_sale_taxes_detail),
         'El detalle trae la noche y la jornada de cada venta';
  -- Por item: el impuesto del carrito se reparte segun lo cobrado en cada linea
  ASSERT (SELECT tax_total  FROM public.v_sale_item_financials WHERE sale_item_id='71000000-0000-0000-0000-000000000001') = 260,  'S1 impuestos 260';
  ASSERT (SELECT net_margin FROM public.v_sale_item_financials WHERE sale_item_id='71000000-0000-0000-0000-000000000001') = 3740, 'S1 margen neto 3740';
  ASSERT (SELECT tax_total  FROM public.v_sale_item_financials WHERE sale_item_id='71000000-0000-0000-0000-000000000003') = 302,  'S3 impuestos 302';
  ASSERT (SELECT net_margin FROM public.v_sale_item_financials WHERE sale_item_id='71000000-0000-0000-0000-000000000003') = 7698, 'S3 margen neto 7698';
  ASSERT (SELECT tax_total  FROM public.v_sale_item_financials WHERE sale_item_id='71000000-0000-0000-0000-000000000004') = 151.25, 'S4 Corona: 10000/16000 de 242';
  ASSERT (SELECT tax_total  FROM public.v_sale_item_financials WHERE sale_item_id='71000000-0000-0000-0000-000000000005') = 90.75,  'S4 Heineken: 6000/16000 de 242';
  ASSERT (SELECT net_margin FROM public.v_sale_item_financials WHERE sale_item_id='71000000-0000-0000-0000-000000000004') = 7848.75, 'S4 Corona margen neto';
  -- JORNADA: la venta del sabado 03:00 pertenece a la noche del viernes
  ASSERT (SELECT business_day FROM public.v_sale_item_financials WHERE sale_item_id='71000000-0000-0000-0000-000000000003') = DATE '2026-11-06',
         'La venta de las 03:00 del sabado es de la jornada del viernes';
  ASSERT (SELECT count(*) FROM public.v_club_daily_stats WHERE club_id = c) = 1, 'Toda la noche es UNA jornada';
  ASSERT (SELECT business_day FROM public.v_club_daily_stats WHERE club_id = c) = DATE '2026-11-06', 'Jornada = viernes';
  ASSERT (SELECT tickets      FROM public.v_club_daily_stats WHERE club_id = c) = 3,     'Tickets 3';
  ASSERT (SELECT units        FROM public.v_club_daily_stats WHERE club_id = c) = 6,     'Unidades 6';
  ASSERT (SELECT revenue      FROM public.v_club_daily_stats WHERE club_id = c) = 33000, 'Ingresos 33000';
  ASSERT (SELECT cost         FROM public.v_club_daily_stats WHERE club_id = c) = 9000,  'Costo 9000';
  ASSERT (SELECT gross_margin FROM public.v_club_daily_stats WHERE club_id = c) = 24000, 'Margen bruto 24000';
  ASSERT (SELECT taxes        FROM public.v_club_daily_stats WHERE club_id = c) = 804,   'Impuestos 804 (260 + 302 + 242)';
  ASSERT (SELECT net_margin   FROM public.v_club_daily_stats WHERE club_id = c) = 23196, 'Margen neto 23196';
  ASSERT (SELECT count(*) FROM public.v_club_daily_stats WHERE club_id='c0000000-0000-0000-0000-00000000000b') = 0, 'El Club B no tiene estadisticas del A';

  -- TOTALES POR NOCHE: cuanto se pago de cada impuesto
  ASSERT (SELECT amount FROM public.v_night_tax_totals WHERE night_id = n AND tax_id='90000000-0000-0000-0000-000000000001') = 330,
         'Comision PIX en la noche: 150 + 180';
  ASSERT (SELECT taxed_amount FROM public.v_night_tax_totals WHERE night_id = n AND tax_id='90000000-0000-0000-0000-000000000001') = 11000,
         'Comision PIX: se cobro con PIX 5000 + 6000';
  ASSERT (SELECT sales_count FROM public.v_night_tax_totals WHERE night_id = n AND tax_id='90000000-0000-0000-0000-000000000001') = 2,
         'Comision PIX: 2 ventas';
  ASSERT (SELECT amount FROM public.v_night_tax_totals WHERE night_id = n AND tax_id='90000000-0000-0000-0000-000000000002') = 324,
         'Imp debitos y creditos: 60 + 72 + 192';
  ASSERT (SELECT amount FROM public.v_night_tax_totals WHERE night_id = n AND tax_id='90000000-0000-0000-0000-000000000003') = 150,
         'Tasa fija: 3 carritos x 50 (no 6 unidades x 50)';
  ASSERT (SELECT sales_count FROM public.v_night_tax_totals WHERE night_id = n AND tax_id='90000000-0000-0000-0000-000000000003') = 3,
         'Tasa fija: 3 ventas';
  ASSERT (SELECT sum(amount) FROM public.v_night_tax_totals WHERE night_id = n) = 804, 'Total de impuestos de la noche 804';
  -- POR METODO (archivo 31): cuanto impuesto cae en cada metodo de pago.
  -- S1 PIX 5000: 150 + 60 + 50 a PIX. S3 mixto efectivo 6000 + PIX 6000:
  -- Comision 180 y debitos 72 a PIX; la tasa fija 50 se reparte 25 / 25.
  -- S4 transferencia: 192 + 50.
  ASSERT (SELECT sum(amount) FROM public.v_night_tax_by_method WHERE night_id = n AND method = 'pix') = 537,
         'Impuestos en PIX: 260 + 180 + 72 + 25';
  ASSERT (SELECT sum(amount) FROM public.v_night_tax_by_method WHERE night_id = n AND method = 'cash') = 25,
         'Impuestos en efectivo: la mitad de la tasa fija del pago mixto';
  ASSERT (SELECT sum(amount) FROM public.v_night_tax_by_method WHERE night_id = n AND method = 'transfer') = 242,
         'Impuestos en transferencia: 192 + 50';
  ASSERT (SELECT sum(amount) FROM public.v_night_tax_by_method WHERE night_id = n) = 804, 'Por metodo suma lo mismo que el total';
  ASSERT (SELECT amount FROM public.v_night_tax_by_method
           WHERE night_id = n AND method = 'cash' AND tax_id = '90000000-0000-0000-0000-000000000003') = 25,
         'Tasa fija en efectivo, por nombre';
  ASSERT (SELECT tax_name FROM public.v_night_tax_by_method
           WHERE night_id = n AND method = 'cash') = 'Tasa fija', 'Trae el nombre del impuesto';
  ASSERT (SELECT count(DISTINCT cash_register_id) FROM public.v_night_tax_by_method WHERE night_id = n) >= 2,
         'Por caja';
  ASSERT (SELECT bool_and(club_id = c AND started_at IS NOT NULL AND ended_at IS NULL) FROM public.v_night_tax_totals),
         'Cada fila trae el club y el horario de la noche';
  -- TOTALES POR JORNADA (para sumar semanas, meses o un rango)
  ASSERT (SELECT amount FROM public.v_club_daily_tax_totals WHERE club_id = c AND business_day = DATE '2026-11-06'
            AND tax_id='90000000-0000-0000-0000-000000000003') = 150, 'Jornada del viernes: tasa fija 150';
  ASSERT (SELECT sum(amount) FROM public.v_club_daily_tax_totals WHERE club_id = c AND business_day = DATE '2026-11-06') = 804,
         'Jornada del viernes: impuestos 804, igual que v_club_daily_stats';
END $$;
-- El panel no escribe impuestos de ventas (los manda el posnet)
SELECT public.t_expect_error($$INSERT INTO public.sale_taxes (id, club_id, sale_id, tax_id, tax_name, kind, percentage, applies_to_methods, taxable_ratio, amount)
   VALUES (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','61000000-0000-0000-0000-000000000001','90000000-0000-0000-0000-000000000002','X','percentage',1,'pix',1,1)$$, 'permission denied');
SELECT public.t_logout();

-- El encargado del club ve los totales; otro administrador no
SELECT public.t_login_as('bbbbbbbb-0000-0000-0000-0000000000b4');
DO $$ BEGIN
  ASSERT (SELECT sum(amount) FROM public.v_night_tax_totals) = 804, 'El encargado ve los impuestos de la noche de su club';
  ASSERT (SELECT sum(amount) FROM public.v_night_tax_by_method) = 804, 'El encargado ve los impuestos por metodo';
END $$;
SELECT public.t_logout();
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a2');   -- Luis (Club B)
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.sale_taxes) = 0,              'Luis no ve impuestos de ventas del Club A';
  ASSERT (SELECT count(*) FROM public.v_night_tax_totals) = 0,      'Luis no ve los totales por noche del Club A';
  ASSERT (SELECT count(*) FROM public.v_night_tax_by_method) = 0,   'Luis no ve los impuestos por metodo del Club A';
  ASSERT (SELECT count(*) FROM public.v_club_daily_tax_totals) = 0, 'Luis no ve los totales por jornada del Club A';
  ASSERT (SELECT count(*) FROM public.v_sale_taxes_detail) = 0,     'Luis no ve el detalle del Club A';
END $$;
SELECT public.t_logout();

-- ---- 3) DESACTIVAR un impuesto desde el panel ------------------------
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a1');   -- Ana
UPDATE public.taxes SET active = false WHERE id = '90000000-0000-0000-0000-000000000001';
DO $$
DECLARE c CONSTANT uuid := 'c0000000-0000-0000-0000-00000000000a';
BEGIN
  -- Las ventas NUEVAS ya no lo incluyen
  ASSERT (SELECT max(total_taxes) FROM public.product_tax_preview(c,5000,1000) WHERE payment_method='pix') = 110, 'PIX sin la comision: 110';
  ASSERT (SELECT count(*) FROM public.product_tax_preview(c,5000,1000) WHERE payment_method='pix') = 2, 'PIX: quedan 2 impuestos';
  ASSERT (SELECT max(margin_after_taxes) FROM public.product_tax_preview(c,5000,1000) WHERE payment_method='pix') = 3890, 'PIX: margen 3890';
  -- El impuesto sigue existiendo (no se borra), solo esta inactivo
  ASSERT (SELECT count(*) FROM public.taxes WHERE NOT active) = 1, 'El impuesto desactivado sigue en la lista';
  -- Queda registrado quien lo desactivo
  ASSERT (SELECT count(*) FROM public.audit_log WHERE action='tax.deactivated' AND actor_type='platform_admin'
            AND actor_id='a0000000-0000-0000-0000-000000000001' AND entity_id='90000000-0000-0000-0000-000000000001') = 1,
         'Debia auditarse tax.deactivated con su autor';
END $$;

-- Renombrar, cambiar la tasa y reactivar
UPDATE public.taxes SET name = 'Comision PIX VISA', percentage = 3.5 WHERE id = '90000000-0000-0000-0000-000000000001';
UPDATE public.taxes SET active = true WHERE id = '90000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.audit_log WHERE action='tax.updated'
            AND details -> 'percentage' ->> 'from' = '3.0000' AND details -> 'percentage' ->> 'to' = '3.5000') = 1,
         'tax.updated guarda el valor anterior y el nuevo';
  ASSERT (SELECT count(*) FROM public.audit_log WHERE action='tax.activated') = 1, 'Debia auditarse tax.activated';
END $$;
UPDATE public.taxes SET active = false WHERE id = '90000000-0000-0000-0000-000000000001';

-- Alta de un impuesto nuevo con sus metodos; quitar un metodo
INSERT INTO public.taxes (club_id, name, kind, fixed_amount) VALUES ('c0000000-0000-0000-0000-00000000000a','Impuesto nuevo','fixed',10);
INSERT INTO public.tax_payment_methods (club_id, tax_id, method)
SELECT t.club_id, t.id, 'cash' FROM public.taxes t WHERE t.name = 'Impuesto nuevo';
DELETE FROM public.tax_payment_methods
 WHERE tax_id = '90000000-0000-0000-0000-000000000003' AND method = 'cash';
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.audit_log WHERE action='tax.created') = 1, 'Debia auditarse tax.created';
  ASSERT (SELECT count(*) FROM public.audit_log WHERE action='tax.method_added') = 1, 'Debia auditarse tax.method_added';
  ASSERT (SELECT count(*) FROM public.audit_log WHERE action='tax.method_removed' AND details ->> 'method' = 'cash') = 1, 'Debia auditarse tax.method_removed';
  ASSERT (SELECT max(total_taxes) FROM public.product_tax_preview('c0000000-0000-0000-0000-00000000000a',5000,1000) WHERE payment_method='cash') = 10,
         'Efectivo: ya no paga la tasa fija, solo el impuesto nuevo';
END $$;

-- Lo que el panel NO puede hacer con impuestos
SELECT public.t_expect_error('DELETE FROM public.taxes', 'permission denied');                    -- no se borran
SELECT public.t_expect_error($$UPDATE public.taxes SET club_id = 'c0000000-0000-0000-0000-00000000000b'$$, 'permission denied');
SELECT public.t_expect_error($$INSERT INTO public.taxes (club_id, name, kind, percentage) VALUES ('c0000000-0000-0000-0000-00000000000b','Ajeno','percentage',1)$$, 'row-level security');
SELECT public.t_expect_error($$INSERT INTO public.tax_payment_methods (club_id, tax_id, method) VALUES ('c0000000-0000-0000-0000-00000000000b','90000000-0000-0000-0000-00000000000b','cash')$$, 'row-level security');
SELECT public.t_expect_error('UPDATE public.sale_taxes SET amount = 0', 'permission denied');
SELECT public.t_logout();

-- ---- 4) El historial NO cambia al desactivar, renombrar o cambiar la tasa
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.sale_taxes WHERE sale_id='61000000-0000-0000-0000-000000000001') = 3,
         'La venta anterior sigue mostrando sus 3 impuestos';
  ASSERT (SELECT tax_name FROM public.sale_taxes WHERE tax_id='90000000-0000-0000-0000-000000000001' AND sale_id='61000000-0000-0000-0000-000000000001') = 'Comision PIX',
         'Conserva el nombre que tenia al vender';
  ASSERT (SELECT percentage FROM public.sale_taxes WHERE tax_id='90000000-0000-0000-0000-000000000001' AND sale_id='61000000-0000-0000-0000-000000000001') = 3,
         'Conserva la tasa que tenia al vender';
  ASSERT (SELECT amount FROM public.sale_taxes WHERE tax_id='90000000-0000-0000-0000-000000000001' AND sale_id='61000000-0000-0000-0000-000000000001') = 150,
         'El monto historico no cambia';
  ASSERT (SELECT net_margin FROM public.v_sale_item_financials WHERE sale_item_id='71000000-0000-0000-0000-000000000001') = 3740,
         'El margen neto de la venta anterior no cambia';
  ASSERT (SELECT sum(amount) FROM public.v_sale_taxes_detail WHERE sale_id='61000000-0000-0000-0000-000000000001') = 260,
         'El detalle por venta sigue sumando 260';
  ASSERT (SELECT count(*) FROM public.v_sale_tax_issues) = 0, 'Cambiar el impuesto no vuelve "incorrectas" las ventas viejas';
  -- Los totales agrupan por impuesto (aunque se haya renombrado) y muestran el nombre de hoy
  ASSERT (SELECT amount FROM public.v_night_tax_totals WHERE tax_id='90000000-0000-0000-0000-000000000001') = 330,
         'El total de la noche no cambia al renombrar o cambiar la tasa';
  ASSERT (SELECT tax_name FROM public.v_night_tax_totals WHERE tax_id='90000000-0000-0000-0000-000000000001') = 'Comision PIX VISA',
         'El total muestra el nombre actual del impuesto';
  ASSERT NOT (SELECT tax_active FROM public.v_night_tax_totals WHERE tax_id='90000000-0000-0000-0000-000000000001'),
         'El total indica que el impuesto hoy esta inactivo';
END $$;

-- ---- 5) Montos mal calculados: se listan para revisar, no se bloquean -
-- Sabado 13:00: ya es OTRA jornada, y la venta no tiene noche.
SELECT public.t_as_service();
INSERT INTO public.sales (id, club_id, cash_register_id, cash_shift_id, cashier_user_id, ticket_number, total, created_at_device) VALUES
 ('61000000-0000-0000-0000-000000000002','c0000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','C1-101',5000,'2026-11-07 13:00-03'),
 ('61000000-0000-0000-0000-000000000005','c0000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','C1-102',12000,'2026-11-07 13:10-03');
INSERT INTO public.sale_items (id, club_id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, line_total) VALUES
 ('71000000-0000-0000-0000-000000000002','c0000000-0000-0000-0000-00000000000a','61000000-0000-0000-0000-000000000002','40000000-0000-0000-0000-000000000001','Corona',1,5000,1000,5000),
 ('71000000-0000-0000-0000-000000000006','c0000000-0000-0000-0000-00000000000a','61000000-0000-0000-0000-000000000005','40000000-0000-0000-0000-000000000002','Heineken',2,6000,2000,12000);
INSERT INTO public.sale_payments (id, club_id, sale_id, method, amount) VALUES
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','61000000-0000-0000-0000-000000000002','cash',5000),
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','61000000-0000-0000-0000-000000000005','cash',12000);
INSERT INTO public.sale_taxes (id, club_id, sale_id, tax_id, tax_name, kind, percentage, fixed_amount, applies_to_methods, taxable_ratio, amount) VALUES
 -- monto mal calculado (debia ser 50)
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','61000000-0000-0000-0000-000000000002','90000000-0000-0000-0000-000000000003','Tasa fija','fixed',NULL,50,'pix,transfer,cash',1,999),
 -- comision de PIX en una venta cobrada en efectivo
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','61000000-0000-0000-0000-000000000002','90000000-0000-0000-0000-000000000001','Comision PIX','percentage',3,NULL,'pix',1,150),
 -- tasa fija cobrada POR UNIDAD (2 x 50): debia ser 50, una vez por carrito
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','61000000-0000-0000-0000-000000000005','90000000-0000-0000-0000-000000000003','Tasa fija','fixed',NULL,50,'pix,transfer,cash',1,100);
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.v_sale_tax_issues WHERE ticket_number='C1-101') = 2, 'Debian detectarse los 2 impuestos mal calculados';
  ASSERT (SELECT expected_amount FROM public.v_sale_tax_issues WHERE ticket_number='C1-102') = 50,
         'Tasa fija cobrada por unidad: se esperaba 50 por carrito';
  ASSERT (SELECT count(*) FROM public.v_sale_tax_issues WHERE ticket_number IN ('C1-100','C2-100','C2-101')) = 0, 'Las ventas correctas no se marcan';
  ASSERT (SELECT count(*) FROM public.v_club_daily_stats WHERE club_id='c0000000-0000-0000-0000-00000000000a') = 2, 'La venta del sabado 13:00 abre otra jornada';
  ASSERT (SELECT business_day FROM public.v_sale_item_financials WHERE sale_item_id='71000000-0000-0000-0000-000000000002') = DATE '2026-11-07', 'Jornada = sabado';
  ASSERT (SELECT taxes FROM public.v_club_daily_stats WHERE business_day = DATE '2026-11-07') = 1249, 'Jornada del sabado: 999 + 150 + 100 (lo registrado)';
  ASSERT (SELECT sum(amount) FROM public.v_club_daily_tax_totals WHERE business_day = DATE '2026-11-07') = 1249, 'Totales por jornada del sabado';
  ASSERT (SELECT sum(amount) FROM public.v_night_tax_totals) = 804, 'Las ventas sin noche no suman a ninguna noche';
END $$;

-- ---- 6) Reglas de la base --------------------------------------------
SELECT public.t_expect_error($$INSERT INTO public.taxes (club_id,name,kind,percentage,fixed_amount) VALUES ('c0000000-0000-0000-0000-00000000000a','Doble','percentage',3,50)$$, 'taxes_value_check');
SELECT public.t_expect_error($$INSERT INTO public.taxes (club_id,name,kind,percentage) VALUES ('c0000000-0000-0000-0000-00000000000a','Mayor a 100','percentage',150)$$, 'taxes_value_check');
SELECT public.t_expect_error($$INSERT INTO public.taxes (club_id,name,kind) VALUES ('c0000000-0000-0000-0000-00000000000a','Fijo sin valor','fixed')$$, 'taxes_value_check');
SELECT public.t_expect_error($$INSERT INTO public.taxes (club_id,name,kind) VALUES ('c0000000-0000-0000-0000-00000000000a','Porcentaje sin valor','percentage')$$, 'taxes_value_check');
SELECT public.t_expect_error($$INSERT INTO public.taxes (club_id,name,kind,fixed_amount) VALUES ('c0000000-0000-0000-0000-00000000000a','   ','fixed',5)$$, 'taxes_name_not_blank');
SELECT public.t_expect_error($$INSERT INTO public.taxes (club_id,name,kind,percentage) VALUES ('c0000000-0000-0000-0000-00000000000a','tasa FIJA','percentage',1)$$, 'uq_taxes_club_name');
SELECT public.t_expect_error($$INSERT INTO public.tax_payment_methods (club_id,tax_id,method) VALUES ('c0000000-0000-0000-0000-00000000000a','90000000-0000-0000-0000-000000000003','transfer')$$, 'tax_payment_methods_unique');
SELECT public.t_expect_error($$INSERT INTO public.tax_payment_methods (club_id,tax_id,method) VALUES ('c0000000-0000-0000-0000-00000000000a','90000000-0000-0000-0000-000000000003','bitcoin')$$, 'foreign key');
SELECT public.t_expect_error('UPDATE public.sale_taxes SET amount = 0', 'solo agregar');
SELECT public.t_expect_error('DELETE FROM public.sale_taxes', 'solo agregar');
-- impuesto de OTRO club en una venta
SELECT public.t_expect_error($$INSERT INTO public.sale_taxes (id, club_id, sale_id, tax_id, tax_name, kind, percentage, applies_to_methods, taxable_ratio, amount)
   VALUES (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','61000000-0000-0000-0000-000000000001','90000000-0000-0000-0000-00000000000b','Ajeno','percentage',5,'pix',1,1)$$, 'foreign key');
-- el mismo impuesto dos veces en el mismo carrito
SELECT public.t_expect_error($$INSERT INTO public.sale_taxes (id, club_id, sale_id, tax_id, tax_name, kind, percentage, applies_to_methods, taxable_ratio, amount)
   VALUES (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','61000000-0000-0000-0000-000000000001','90000000-0000-0000-0000-000000000001','Comision PIX','percentage',3,'pix',1,150)$$, 'sale_taxes_one_per_sale');
-- ratio fuera de rango y monto negativo
SELECT public.t_expect_error($$INSERT INTO public.sale_taxes (id, club_id, sale_id, tax_id, tax_name, kind, percentage, applies_to_methods, taxable_ratio, amount)
   VALUES (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','61000000-0000-0000-0000-000000000005','90000000-0000-0000-0000-000000000002','X','percentage',1,'pix',0,0)$$, 'sale_taxes_ratio_check');
SELECT public.t_expect_error($$INSERT INTO public.sale_taxes (id, club_id, sale_id, tax_id, tax_name, kind, percentage, applies_to_methods, taxable_ratio, amount)
   VALUES (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','61000000-0000-0000-0000-000000000005','90000000-0000-0000-0000-000000000002','X','percentage',1,'pix',1,-1)$$, 'sale_taxes_amount_check');
-- la venta tiene que existir antes (pos-upload reintenta: 23503)
DO $$ BEGIN
  ASSERT public.t_sqlstate($q$INSERT INTO public.sale_taxes (id, club_id, sale_id, tax_id, tax_name, kind, percentage, applies_to_methods, taxable_ratio, amount)
     VALUES (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','61000000-0000-0000-0000-0000000000ff','90000000-0000-0000-0000-000000000002','X','percentage',1,'pix',1,1)$q$) = '23503',
         'Impuesto antes que su venta: falta el padre (23503)';
  -- La tabla por item ya no existe: el impuesto es del carrito
  ASSERT to_regclass('public.sale_item_taxes') IS NULL, 'sale_item_taxes se reemplazo por sale_taxes';
END $$;

ROLLBACK;
