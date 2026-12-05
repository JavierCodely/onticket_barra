-- PRUEBA 170: retiros de la barra (PWA) y llaves publicas del QR.
--   * Venta ya en el servidor: el escaneo la marca Retirado al instante.
--   * Venta hecha sin conexion ("Sin Internet"): el retiro queda esperando
--     y, cuando la caja sincroniza, la venta pasa a Retirado sola.
--   * Doble escaneo (dos barras sin conexion): vale el primero.
--   * Reintento sin duplicar; solo agregar; solo en una barra.
--   * Control: venta que no llega, total y numero distintos, no es barra,
--     llave desconocida.
--   * Llaves: una vigente por caja y por club, solo publicas, se retiran
--     y no vuelven, no se borran.
--   * Panel solo lee; aislamiento; encargado; anon.
BEGIN;
\ir fixture.sql

-- Llave de firma de la Caja 1 (Ed25519) y de cifrado del club A (X25519).
-- Las escribe una Edge Function (service_role).
SELECT public.t_as_service();
INSERT INTO public.qr_keys (id, club_id, purpose, cash_register_id, algorithm, public_key) VALUES
    ('e0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-00000000000a', 'register_signing',
     '20000000-0000-0000-0000-000000000001', 'Ed25519', 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'),
    ('e0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-00000000000a', 'bar_encryption',
     NULL, 'X25519', 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB');
-- Una sola vigente por caja y por club
SELECT public.t_expect_error($$INSERT INTO public.qr_keys (club_id, purpose, cash_register_id, algorithm, public_key) VALUES
    ('c0000000-0000-0000-0000-00000000000a', 'register_signing', '20000000-0000-0000-0000-000000000001', 'Ed25519',
     'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC')$$, 'uq_qr_keys_active_register');
SELECT public.t_expect_error($$INSERT INTO public.qr_keys (club_id, purpose, algorithm, public_key) VALUES
    ('c0000000-0000-0000-0000-00000000000a', 'bar_encryption', 'X25519',
     'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC')$$, 'uq_qr_keys_active_bar');
-- Algoritmo que corresponde a cada uso; caja solo para firmar
SELECT public.t_expect_error($$INSERT INTO public.qr_keys (club_id, purpose, cash_register_id, algorithm, public_key) VALUES
    ('c0000000-0000-0000-0000-00000000000a', 'register_signing', '20000000-0000-0000-0000-000000000002', 'X25519',
     'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC')$$, 'qr_keys_algorithm_check');
SELECT public.t_expect_error($$INSERT INTO public.qr_keys (club_id, purpose, cash_register_id, algorithm, public_key) VALUES
    ('c0000000-0000-0000-0000-00000000000a', 'bar_encryption', '20000000-0000-0000-0000-000000000002', 'X25519',
     'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC')$$, 'qr_keys_algorithm_check');
-- Solo una llave publica de 32 bytes (una privada en PEM u otro texto no entra)
SELECT public.t_expect_error($$INSERT INTO public.qr_keys (club_id, purpose, cash_register_id, algorithm, public_key) VALUES
    ('c0000000-0000-0000-0000-00000000000a', 'register_signing', '20000000-0000-0000-0000-000000000002', 'Ed25519',
     '-----BEGIN PRIVATE KEY-----')$$, 'qr_keys_public_key_format');
-- La caja de otro club no
SELECT public.t_expect_error($$INSERT INTO public.qr_keys (club_id, purpose, cash_register_id, algorithm, public_key) VALUES
    ('c0000000-0000-0000-0000-00000000000b', 'register_signing', '20000000-0000-0000-0000-000000000002', 'Ed25519',
     'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC')$$, 'qr_keys_register_fk');
-- No cambia su contenido, no se borra
SELECT public.t_expect_error($$UPDATE public.qr_keys SET public_key = 'DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD'
    WHERE id = 'e0000000-0000-0000-0000-000000000001'$$, 'solo cambia si esta vigente');
SELECT public.t_expect_error($$DELETE FROM public.qr_keys WHERE id = 'e0000000-0000-0000-0000-000000000001'$$, 'no se borran');
-- Se retira (con fecha) y no vuelve
SELECT public.t_expect_error($$UPDATE public.qr_keys SET active = false WHERE id = 'e0000000-0000-0000-0000-000000000002'$$,
    'qr_keys_retired_consistency');
UPDATE public.qr_keys SET active = false, retired_at = now() WHERE id = 'e0000000-0000-0000-0000-000000000002';
SELECT public.t_expect_error($$UPDATE public.qr_keys SET active = true, retired_at = NULL
    WHERE id = 'e0000000-0000-0000-0000-000000000002'$$, 'no vuelve');
-- Retirada la anterior, entra la nueva
INSERT INTO public.qr_keys (club_id, purpose, algorithm, public_key) VALUES
    ('c0000000-0000-0000-0000-00000000000a', 'bar_encryption', 'X25519', 'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC');
SELECT public.t_logout();

-- ---------------------------------------------------------------------
-- 1) Venta que YA esta en el servidor (C1-000001): Retirado al instante
-- ---------------------------------------------------------------------
INSERT INTO public.sales (id, club_id, cash_register_id, cash_shift_id, cashier_user_id, ticket_number, total, created_at_device) VALUES
 ('60000000-0000-0000-0000-00000000000a','c0000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-000000000001',
  '50000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','C1-000001',5000,'2026-11-06 23:30-03');

SELECT public.t_as_service();   -- pos-upload
INSERT INTO public.bar_redemptions (id, club_id, sale_id, location_id, scanned_by_user_id, qr_cash_register_id,
    qr_ticket_number, qr_total, qr_created_at, qr_items, qr_key_id, sale_known_at_scan, occurred_at) VALUES
 ('b1000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-00000000000a','60000000-0000-0000-0000-00000000000a',
  '10000000-0000-0000-0000-00000000000a','30000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000001',
  'C1-000001',5000,'2026-11-06 23:30-03','[{"product_id":"40000000-0000-0000-0000-000000000001","quantity":1}]',
  'e0000000-0000-0000-0000-000000000001',true,'2026-11-06 23:40-03')
ON CONFLICT (id) DO NOTHING;
-- Reintento del mismo envio: no duplica
INSERT INTO public.bar_redemptions (id, club_id, sale_id, location_id, scanned_by_user_id, qr_cash_register_id,
    qr_ticket_number, qr_total, qr_created_at, qr_items, qr_key_id, sale_known_at_scan, occurred_at) VALUES
 ('b1000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-00000000000a','60000000-0000-0000-0000-00000000000a',
  '10000000-0000-0000-0000-00000000000a','30000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000001',
  'C1-000001',5000,'2026-11-06 23:30-03','[]','e0000000-0000-0000-0000-000000000001',true,'2026-11-06 23:40-03')
ON CONFLICT (id) DO NOTHING;
SELECT public.t_logout();

DO $$ BEGIN
    ASSERT (SELECT status FROM public.sales WHERE id = '60000000-0000-0000-0000-00000000000a') = 'delivered',
           'Venta ya sincronizada: el escaneo la marca Retirado';
    ASSERT (SELECT delivered_by_user_id FROM public.sales WHERE id = '60000000-0000-0000-0000-00000000000a')
           = '30000000-0000-0000-0000-000000000003', 'Retiro a nombre de Pedro';
    ASSERT (SELECT delivered_at FROM public.sales WHERE id = '60000000-0000-0000-0000-00000000000a')
           = '2026-11-06 23:40-03'::timestamptz, 'Con la hora del escaneo';
    ASSERT (SELECT count(*) FROM public.bar_redemptions) = 1, 'El reintento no duplica el retiro';
    ASSERT (SELECT count(*) FROM public.sale_status_events WHERE sale_id = '60000000-0000-0000-0000-00000000000a') = 1,
           'El reintento no duplica el evento';
    ASSERT (SELECT id FROM public.sale_status_events WHERE sale_id = '60000000-0000-0000-0000-00000000000a')
           = 'b1000000-0000-0000-0000-000000000001', 'El evento usa el id del retiro';
    ASSERT (SELECT status FROM public.v_bar_redemptions WHERE id = 'b1000000-0000-0000-0000-000000000001') = 'delivered',
           'Vista: delivered';
    ASSERT NOT EXISTS (SELECT 1 FROM public.v_bar_redemption_issues WHERE redemption_id = 'b1000000-0000-0000-0000-000000000001'),
           'Un retiro correcto no es un problema';
END $$;

-- ---------------------------------------------------------------------
-- 2) Venta hecha SIN CONEXION (C2-000001): la barra la escanea antes de
--    que la Caja 2 sincronice. Dos barras sin conexion la escanean.
-- ---------------------------------------------------------------------
SELECT public.t_as_service();
INSERT INTO public.bar_redemptions (id, club_id, sale_id, location_id, scanned_by_user_id, qr_cash_register_id,
    qr_ticket_number, qr_total, qr_created_at, qr_items, qr_key_id, sale_known_at_scan, occurred_at) VALUES
 ('b1000000-0000-0000-0000-000000000002','c0000000-0000-0000-0000-00000000000a','60000000-0000-0000-0000-00000000000b',
  '10000000-0000-0000-0000-00000000000a','30000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000002',
  'C2-000001',6000,'2026-11-06 23:31-03','[{"product_id":"40000000-0000-0000-0000-000000000002","quantity":1}]',
  'e0000000-0000-0000-0000-000000000001',false,'2026-11-06 23:45-03');
SELECT public.t_logout();
-- Un instante despues llega el escaneo de otra barra (el mismo ticket)
SELECT pg_sleep(0.01);
SELECT public.t_as_service();
INSERT INTO public.bar_redemptions (id, club_id, sale_id, location_id, scanned_by_user_id, qr_cash_register_id,
    qr_ticket_number, qr_total, qr_created_at, qr_items, qr_key_id, sale_known_at_scan, occurred_at) VALUES
 ('b1000000-0000-0000-0000-000000000003','c0000000-0000-0000-0000-00000000000a','60000000-0000-0000-0000-00000000000b',
  '10000000-0000-0000-0000-00000000000a','30000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000002',
  'C2-000001',6000,'2026-11-06 23:31-03','[]','e0000000-0000-0000-0000-000000000001',false,'2026-11-06 23:44-03');
SELECT public.t_logout();

DO $$ BEGIN
    ASSERT (SELECT count(*) FROM public.v_bar_redemptions
             WHERE sale_id = '60000000-0000-0000-0000-00000000000b' AND status = 'waiting_sale' AND offline_sale) = 2,
           'Sin la venta, los retiros quedan esperando y marcados Sin Internet';
    ASSERT (SELECT count(*) FROM public.v_bar_redemption_issues
             WHERE sale_id = '60000000-0000-0000-0000-00000000000b' AND issue = 'sale_missing') = 2,
           'Mientras la venta no llega, el control lo muestra';
END $$;

-- La Caja 2 recupera la conexion y sube la venta (pos-upload)
SELECT public.t_as_service();
INSERT INTO public.sales (id, club_id, cash_register_id, cash_shift_id, cashier_user_id, ticket_number, total, created_at_device) VALUES
 ('60000000-0000-0000-0000-00000000000b','c0000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-000000000002',
  '50000000-0000-0000-0000-000000000002','30000000-0000-0000-0000-000000000002','C2-000001',6000,'2026-11-06 23:31-03')
ON CONFLICT (id) DO NOTHING;
SELECT public.t_logout();

DO $$ BEGIN
    ASSERT (SELECT status FROM public.sales WHERE id = '60000000-0000-0000-0000-00000000000b') = 'delivered',
           'Al sincronizar la caja, la venta queda Retirado';
    ASSERT (SELECT delivered_at FROM public.sales WHERE id = '60000000-0000-0000-0000-00000000000b')
           = '2026-11-06 23:45-03'::timestamptz, 'Vale el primer retiro en LLEGAR (no el de hora mas temprana)';
    ASSERT (SELECT status FROM public.v_bar_redemptions WHERE id = 'b1000000-0000-0000-0000-000000000002') = 'delivered',
           'El primero queda delivered';
    ASSERT (SELECT status FROM public.v_bar_redemptions WHERE id = 'b1000000-0000-0000-0000-000000000003') = 'duplicate',
           'El segundo queda duplicate';
    ASSERT (SELECT count(*) FROM public.v_bar_redemption_issues
             WHERE sale_id = '60000000-0000-0000-0000-00000000000b' AND issue = 'duplicate_scan') = 1,
           'El doble escaneo aparece en el control';
    ASSERT (SELECT count(*) FROM public.v_bar_redemption_issues
             WHERE sale_id = '60000000-0000-0000-0000-00000000000b' AND issue = 'key_register_mismatch') = 2,
           'Ticket de la Caja 2 firmado con la llave de la Caja 1: marcado';
    ASSERT NOT EXISTS (SELECT 1 FROM public.v_bar_redemption_issues
                        WHERE sale_id = '60000000-0000-0000-0000-00000000000b' AND issue = 'sale_present_not_applied'),
           'Llegada la venta, sus retiros quedan aplicados';
    ASSERT NOT EXISTS (SELECT 1 FROM public.v_bar_redemption_issues
                        WHERE sale_id = '60000000-0000-0000-0000-00000000000b' AND issue = 'sale_missing'),
           'Llegada la venta, deja de faltar';
END $$;

-- Escanear de nuevo un ticket ya retirado (captura del QR): duplicate
SELECT public.t_as_service();
INSERT INTO public.bar_redemptions (id, club_id, sale_id, location_id, scanned_by_user_id, qr_cash_register_id,
    qr_ticket_number, qr_total, qr_created_at, qr_items, qr_key_id, sale_known_at_scan, occurred_at) VALUES
 ('b1000000-0000-0000-0000-000000000004','c0000000-0000-0000-0000-00000000000a','60000000-0000-0000-0000-00000000000a',
  '10000000-0000-0000-0000-00000000000a','30000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000001',
  'C1-000001',5000,'2026-11-06 23:30-03','[]','e0000000-0000-0000-0000-000000000001',true,'2026-11-07 00:10-03');
SELECT public.t_logout();
DO $$ BEGIN
    ASSERT (SELECT status FROM public.v_bar_redemptions WHERE id = 'b1000000-0000-0000-0000-000000000004') = 'duplicate',
           'Un ticket ya retirado no se retira dos veces';
    ASSERT (SELECT delivered_at FROM public.sales WHERE id = '60000000-0000-0000-0000-00000000000a')
           = '2026-11-06 23:40-03'::timestamptz, 'El retiro original no cambia';
END $$;

-- Una barra que repite a proposito el id de un evento de OTRA venta no
-- toma el estado de esa venta: su retiro queda sin aplicar y marcado.
INSERT INTO public.sales (id, club_id, cash_register_id, cash_shift_id, cashier_user_id, ticket_number, total, created_at_device) VALUES
 ('60000000-0000-0000-0000-00000000000d','c0000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-000000000001',
  '50000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','C1-000003',5000,'2026-11-07 00:30-03');
SELECT public.t_as_service();
INSERT INTO public.bar_redemptions (id, club_id, sale_id, location_id, scanned_by_user_id, qr_cash_register_id,
    qr_ticket_number, qr_total, qr_created_at, qr_items, qr_key_id, sale_known_at_scan, occurred_at) VALUES
 ('b1000000-0000-0000-0000-000000000007','c0000000-0000-0000-0000-00000000000a','60000000-0000-0000-0000-00000000000d',
  '10000000-0000-0000-0000-00000000000a','30000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000001',
  'C1-000003',5000,'2026-11-07 00:30-03','[]','e0000000-0000-0000-0000-000000000001',true,'2026-11-07 00:35-03');
SELECT public.t_logout();
DO $$ BEGIN
    ASSERT (SELECT status FROM public.v_bar_redemptions WHERE id = 'b1000000-0000-0000-0000-000000000007') = 'delivered',
           'Un retiro normal de la venta nueva';
END $$;
-- Evento ajeno (de la venta C1-000001) con el id que la barra va a repetir
SELECT public.t_as_service();
INSERT INTO public.sale_status_events (id, club_id, sale_id, event_type, scanned_by_user_id, occurred_at) VALUES
 ('b1000000-0000-0000-0000-000000000008','c0000000-0000-0000-0000-00000000000a','60000000-0000-0000-0000-00000000000a',
  'delivered','30000000-0000-0000-0000-000000000003','2026-11-07 00:40-03');
INSERT INTO public.bar_redemptions (id, club_id, sale_id, location_id, scanned_by_user_id, qr_cash_register_id,
    qr_ticket_number, qr_total, qr_created_at, qr_items, qr_key_id, sale_known_at_scan, occurred_at) VALUES
 ('b1000000-0000-0000-0000-000000000008','c0000000-0000-0000-0000-00000000000a','60000000-0000-0000-0000-00000000000d',
  '10000000-0000-0000-0000-00000000000a','30000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000001',
  'C1-000003',5000,'2026-11-07 00:30-03','[]','e0000000-0000-0000-0000-000000000001',true,'2026-11-07 00:41-03');
SELECT public.t_logout();
DO $$ BEGIN
    ASSERT (SELECT status FROM public.v_bar_redemptions WHERE id = 'b1000000-0000-0000-0000-000000000008') = 'waiting_sale',
           'El evento de otra venta no le da estado a este retiro';
    ASSERT (SELECT array_agg(issue ORDER BY issue) FROM public.v_bar_redemption_issues
             WHERE redemption_id = 'b1000000-0000-0000-0000-000000000008') = ARRAY['sale_present_not_applied'],
           'La venta esta y el retiro no la marco: queda en el control';
END $$;

-- ---------------------------------------------------------------------
-- 3) Control: QR que no coincide con la venta, quien no es barra,
--    llave desconocida, venta que nunca llega
-- ---------------------------------------------------------------------
INSERT INTO public.sales (id, club_id, cash_register_id, cash_shift_id, cashier_user_id, ticket_number, total, created_at_device) VALUES
 ('60000000-0000-0000-0000-00000000000c','c0000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-000000000001',
  '50000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','C1-000002',5000,'2026-11-07 00:20-03');
SELECT public.t_as_service();
INSERT INTO public.bar_redemptions (id, club_id, sale_id, location_id, scanned_by_user_id, qr_cash_register_id,
    qr_ticket_number, qr_total, qr_created_at, qr_items, qr_key_id, sale_known_at_scan, occurred_at) VALUES
 -- total y numero distintos, escaneado por un cajero, con una llave que no existe
 ('b1000000-0000-0000-0000-000000000005','c0000000-0000-0000-0000-00000000000a','60000000-0000-0000-0000-00000000000c',
  '10000000-0000-0000-0000-00000000000a','30000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000002',
  'C9-999999',1,'2026-11-07 00:20-03','[]','e0000000-0000-0000-0000-0000000000ff',true,'2026-11-07 00:25-03'),
 -- la llave de cifrado no es una llave de firma
 ('b1000000-0000-0000-0000-000000000006','c0000000-0000-0000-0000-00000000000a','60000000-0000-0000-0000-0000000000ff',
  '10000000-0000-0000-0000-00000000000a','30000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000001',
  'C1-000099',5000,'2026-11-07 00:20-03','[]','e0000000-0000-0000-0000-000000000002',false,'2026-11-07 00:26-03');
SELECT public.t_logout();
DO $$ BEGIN
    ASSERT (SELECT array_agg(issue ORDER BY issue) FROM public.v_bar_redemption_issues
             WHERE redemption_id = 'b1000000-0000-0000-0000-000000000005')
           = ARRAY['not_bartender', 'ticket_mismatch', 'total_mismatch', 'unknown_key'],
           'Total, numero y caja distintos, cajero y llave desconocida quedan marcados';
    ASSERT (SELECT status FROM public.sales WHERE id = '60000000-0000-0000-0000-00000000000c') = 'delivered',
           'El control marca, no rechaza (regla 15)';
    ASSERT (SELECT array_agg(issue ORDER BY issue) FROM public.v_bar_redemption_issues
             WHERE redemption_id = 'b1000000-0000-0000-0000-000000000006')
           = ARRAY['sale_missing', 'unknown_key'], 'Venta que no llega y llave de cifrado usada para firmar';
END $$;

-- ---------------------------------------------------------------------
-- 4) Reglas de la tabla
-- ---------------------------------------------------------------------
SELECT public.t_as_service();
-- Solo en una barra (no en el deposito)
SELECT public.t_expect_error($$INSERT INTO public.bar_redemptions (id, club_id, sale_id, location_id, scanned_by_user_id,
    qr_cash_register_id, qr_ticket_number, qr_total, qr_created_at, qr_items, qr_key_id, sale_known_at_scan, occurred_at) VALUES
 ('b1000000-0000-0000-0000-000000000010','c0000000-0000-0000-0000-00000000000a','60000000-0000-0000-0000-00000000000c',
  '10000000-0000-0000-0000-0000000000ad','30000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000001',
  'C1-000002',5000,now(),'[]','e0000000-0000-0000-0000-000000000001',true,now())$$, 'se registra en una barra');
-- Ni en la barra de otro club, ni con personal de otro club
SELECT public.t_expect_error($$INSERT INTO public.bar_redemptions (id, club_id, sale_id, location_id, scanned_by_user_id,
    qr_cash_register_id, qr_ticket_number, qr_total, qr_created_at, qr_items, qr_key_id, sale_known_at_scan, occurred_at) VALUES
 ('b1000000-0000-0000-0000-000000000011','c0000000-0000-0000-0000-00000000000b','60000000-0000-0000-0000-00000000000c',
  '10000000-0000-0000-0000-00000000000b','30000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000001',
  'C1-000002',5000,now(),'[]','e0000000-0000-0000-0000-000000000001',true,now())$$, 'foreign key constraint');
-- Libro de solo agregar (tambien para service_role)
SELECT public.t_expect_error($$UPDATE public.bar_redemptions SET qr_total = 0$$, 'solo agregar');
SELECT public.t_expect_error($$DELETE FROM public.bar_redemptions$$, 'solo agregar');
-- items tiene que ser una lista
SELECT public.t_expect_error($$INSERT INTO public.bar_redemptions (id, club_id, sale_id, location_id, scanned_by_user_id,
    qr_cash_register_id, qr_ticket_number, qr_total, qr_created_at, qr_items, qr_key_id, sale_known_at_scan, occurred_at) VALUES
 ('b1000000-0000-0000-0000-000000000012','c0000000-0000-0000-0000-00000000000a','60000000-0000-0000-0000-00000000000c',
  '10000000-0000-0000-0000-00000000000a','30000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000001',
  'C1-000002',5000,now(),'{}','e0000000-0000-0000-0000-000000000001',true,now())$$, 'bar_redemptions_items_array');
-- received_at lo pone el servidor (regla 19)
INSERT INTO public.bar_redemptions (id, club_id, sale_id, location_id, scanned_by_user_id, qr_cash_register_id,
    qr_ticket_number, qr_total, qr_created_at, qr_items, qr_key_id, sale_known_at_scan, occurred_at, received_at) VALUES
 ('b1000000-0000-0000-0000-000000000013','c0000000-0000-0000-0000-00000000000a','60000000-0000-0000-0000-0000000000fe',
  '10000000-0000-0000-0000-00000000000a','30000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000001',
  'C1-000098',5000,now(),'[]','e0000000-0000-0000-0000-000000000001',false,now(),'2020-01-01');
SELECT public.t_logout();
DO $$ BEGIN
    ASSERT (SELECT received_at FROM public.bar_redemptions WHERE id = 'b1000000-0000-0000-0000-000000000013') > '2025-01-01',
           'received_at no lo elige quien sube';
END $$;

-- ---------------------------------------------------------------------
-- 5) Permisos: el panel solo lee, por club
-- ---------------------------------------------------------------------
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a1');   -- Ana, club A
DO $$ BEGIN
    ASSERT (SELECT count(*) FROM public.bar_redemptions) = 9, 'Ana ve los retiros de su club';
    ASSERT (SELECT count(*) FROM public.v_bar_redemptions) = 9, 'y su estado';
    ASSERT (SELECT count(*) FROM public.qr_keys) = 3, 'Ana ve las llaves publicas de su club';
    ASSERT (SELECT count(*) FROM public.v_bar_redemption_issues) > 0, 'y el control';
END $$;
SELECT public.t_expect_error($$INSERT INTO public.bar_redemptions (id, club_id, sale_id, location_id, scanned_by_user_id,
    qr_cash_register_id, qr_ticket_number, qr_total, qr_created_at, qr_items, qr_key_id, sale_known_at_scan, occurred_at) VALUES
 ('b1000000-0000-0000-0000-000000000020','c0000000-0000-0000-0000-00000000000a','60000000-0000-0000-0000-00000000000c',
  '10000000-0000-0000-0000-00000000000a','30000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000001',
  'C1-000002',5000,now(),'[]','e0000000-0000-0000-0000-000000000001',true,now())$$, 'permission denied');
SELECT public.t_expect_error($$INSERT INTO public.qr_keys (club_id, purpose, cash_register_id, algorithm, public_key) VALUES
    ('c0000000-0000-0000-0000-00000000000a', 'register_signing', '20000000-0000-0000-0000-000000000002', 'Ed25519',
     'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC')$$, 'permission denied');
SELECT public.t_expect_error($$UPDATE public.qr_keys SET active = false, retired_at = now()$$, 'permission denied');
SELECT public.t_logout();

-- El encargado del club A tambien lee
SELECT public.t_login_as('bbbbbbbb-0000-0000-0000-0000000000b4');
DO $$ BEGIN
    ASSERT (SELECT count(*) FROM public.v_bar_redemptions) = 9, 'El encargado ve los retiros';
END $$;
SELECT public.t_logout();

-- Luis (club B) no ve nada del club A
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a2');
DO $$ BEGIN
    ASSERT (SELECT count(*) FROM public.bar_redemptions) = 0, 'Luis no ve retiros del club A';
    ASSERT (SELECT count(*) FROM public.v_bar_redemptions) = 0, 'ni su estado';
    ASSERT (SELECT count(*) FROM public.v_bar_redemption_issues) = 0, 'ni el control';
    ASSERT (SELECT count(*) FROM public.qr_keys) = 0, 'ni las llaves';
END $$;
SELECT public.t_logout();

SET LOCAL ROLE anon;
SELECT public.t_expect_error('SELECT * FROM public.bar_redemptions', 'permission denied');
SELECT public.t_expect_error('SELECT * FROM public.qr_keys', 'permission denied');
SELECT public.t_expect_error('SELECT * FROM public.v_bar_redemptions', 'permission denied');
SELECT public.t_expect_error('SELECT * FROM public.v_bar_redemption_issues', 'permission denied');
RESET ROLE;

ROLLBACK;
