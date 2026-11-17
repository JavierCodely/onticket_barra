-- PRUEBA 200: recargas y devoluciones desde la PWA de barra (archivo 28).
--   * Recarga deposito -> barra y devolucion barra -> deposito: dos lineas
--     del libro firmadas por el bartender; el saldo lo mueve el trigger.
--   * Reintento sin duplicar; solo agregar.
--   * Sin internet: si el deposito no alcanzaba se acepta igual (regla 15),
--     queda negativo con su alerta y se marca en la vista de control.
--   * Solo barra -> deposito del mismo club, nunca un combo.
--   * Noche: la sella el servidor; sin noche abierta, se marca.
--   * Escaneos: bar_redemptions.night_id lo pone la base.
--   * Historial del panel con el nombre del bartender.
--   * Panel solo lee (ni la columna nueva del libro); aislamiento; encargado; anon.
BEGIN;
\ir fixture.sql

-- Deposito A con 10 Corona; Barra A ya tiene 1 Corona y 10 Heineken.
INSERT INTO public.inventory_movements (club_id, location_id, product_id, movement_type, quantity) VALUES
    ('c0000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-0000000000ad',
     '40000000-0000-0000-0000-000000000001', 'initial', 10);

-- Noche abierta por Ana
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a1');
INSERT INTO public.club_nights (club_id) VALUES ('c0000000-0000-0000-0000-00000000000a');
SELECT public.t_logout();


-- ---------------------------------------------------------------------
-- 1) Recarga de 4 Corona (pos-upload, con el JWT de Pedro)
-- ---------------------------------------------------------------------
SELECT public.t_as_service();
INSERT INTO public.bar_stock_transfers (id, club_id, location_id, storage_location_id, product_id, direction,
    quantity, user_id, occurred_at, night_id, source_balance, received_at) VALUES
 ('d1000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-00000000000a','10000000-0000-0000-0000-00000000000a',
  '10000000-0000-0000-0000-0000000000ad','40000000-0000-0000-0000-000000000001','to_bar',4,
  '30000000-0000-0000-0000-000000000003','2026-11-06 23:10-03',
  'f0000000-0000-0000-0000-000000000001', 999, '2000-01-01')  -- night_id, source_balance y received_at los pone la base
ON CONFLICT (id) DO NOTHING;
-- Reintento del mismo envio
INSERT INTO public.bar_stock_transfers (id, club_id, location_id, storage_location_id, product_id, direction,
    quantity, user_id, occurred_at) VALUES
 ('d1000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-00000000000a','10000000-0000-0000-0000-00000000000a',
  '10000000-0000-0000-0000-0000000000ad','40000000-0000-0000-0000-000000000001','to_bar',4,
  '30000000-0000-0000-0000-000000000003','2026-11-06 23:10-03')
ON CONFLICT (id) DO NOTHING;
SELECT public.t_logout();

DO $$
DECLARE
    v_t public.bar_stock_transfers%ROWTYPE;
BEGIN
    SELECT * INTO v_t FROM public.bar_stock_transfers WHERE id = 'd1000000-0000-0000-0000-000000000001';
    ASSERT (SELECT quantity FROM public.inventory_balances
             WHERE location_id = '10000000-0000-0000-0000-0000000000ad'
               AND product_id = '40000000-0000-0000-0000-000000000001') = 6, 'Deposito: 10 - 4 = 6';
    ASSERT (SELECT quantity FROM public.inventory_balances
             WHERE location_id = '10000000-0000-0000-0000-00000000000a'
               AND product_id = '40000000-0000-0000-0000-000000000001') = 5, 'Barra: 1 + 4 = 5';
    ASSERT (SELECT count(*) FROM public.bar_stock_transfers) = 1, 'El reintento no duplica';
    ASSERT (SELECT count(*) FROM public.inventory_movements
             WHERE bar_stock_transfer_id = 'd1000000-0000-0000-0000-000000000001') = 2,
           'Dos lineas del libro, una vez';
    ASSERT (SELECT quantity FROM public.inventory_movements
             WHERE bar_stock_transfer_id = 'd1000000-0000-0000-0000-000000000001' AND movement_type = 'transfer_out'
               AND location_id = '10000000-0000-0000-0000-0000000000ad') = -4, 'Sale del deposito';
    ASSERT (SELECT quantity FROM public.inventory_movements
             WHERE bar_stock_transfer_id = 'd1000000-0000-0000-0000-000000000001' AND movement_type = 'transfer_in'
               AND location_id = '10000000-0000-0000-0000-00000000000a') = 4, 'Entra a la barra';
    ASSERT NOT EXISTS (SELECT 1 FROM public.inventory_movements
                        WHERE bar_stock_transfer_id = 'd1000000-0000-0000-0000-000000000001'
                          AND (actor_type IS DISTINCT FROM 'user'
                               OR actor_id IS DISTINCT FROM '30000000-0000-0000-0000-000000000003'
                               OR note IS DISTINCT FROM 'Recarga desde la barra'
                               OR occurred_at <> '2026-11-06 23:10-03'::timestamptz)),
           'Firmadas por Pedro, con nota y la hora de la PWA';
    ASSERT v_t.source_balance = 10, 'Saldo del deposito al recibir (no el que mando el aparato)';
    ASSERT v_t.night_id = (SELECT id FROM public.club_nights WHERE ended_at IS NULL), 'Noche abierta, la pone la base';
    ASSERT v_t.received_at > now() - interval '1 minute', 'Hora del servidor';
    ASSERT NOT EXISTS (SELECT 1 FROM public.v_bar_stock_transfer_issues
                        WHERE transfer_id = 'd1000000-0000-0000-0000-000000000001'), 'Una recarga correcta no es problema';
END $$;

-- ---------------------------------------------------------------------
-- 2) Devolucion de 2 Corona al deposito
-- ---------------------------------------------------------------------
SELECT public.t_as_service();
INSERT INTO public.bar_stock_transfers (id, club_id, location_id, storage_location_id, product_id, direction,
    quantity, user_id, occurred_at) VALUES
 ('d1000000-0000-0000-0000-000000000002','c0000000-0000-0000-0000-00000000000a','10000000-0000-0000-0000-00000000000a',
  '10000000-0000-0000-0000-0000000000ad','40000000-0000-0000-0000-000000000001','to_storage',2,
  '30000000-0000-0000-0000-000000000003','2026-11-06 23:20-03');
SELECT public.t_logout();

DO $$ BEGIN
    ASSERT (SELECT quantity FROM public.inventory_balances
             WHERE location_id = '10000000-0000-0000-0000-00000000000a'
               AND product_id = '40000000-0000-0000-0000-000000000001') = 3, 'Barra: 5 - 2 = 3';
    ASSERT (SELECT quantity FROM public.inventory_balances
             WHERE location_id = '10000000-0000-0000-0000-0000000000ad'
               AND product_id = '40000000-0000-0000-0000-000000000001') = 8, 'Deposito: 6 + 2 = 8';
    ASSERT (SELECT source_balance FROM public.bar_stock_transfers
             WHERE id = 'd1000000-0000-0000-0000-000000000002') = 5, 'En la devolucion el origen es la barra';
    ASSERT (SELECT count(*) FROM public.inventory_movements
             WHERE bar_stock_transfer_id = 'd1000000-0000-0000-0000-000000000002'
               AND note = 'Devolucion desde la barra'
               AND ((movement_type = 'transfer_out' AND location_id = '10000000-0000-0000-0000-00000000000a' AND quantity = -2)
                 OR (movement_type = 'transfer_in'  AND location_id = '10000000-0000-0000-0000-0000000000ad' AND quantity = 2))) = 2,
           'Sale de la barra y entra al deposito';
END $$;

-- ---------------------------------------------------------------------
-- 3) Sin internet: recarga de 3 Heineken con el deposito vacio. Se
--    acepta (regla 15): saldo negativo, alerta y vista de control.
-- ---------------------------------------------------------------------
SELECT public.t_as_service();
INSERT INTO public.bar_stock_transfers (id, club_id, location_id, storage_location_id, product_id, direction,
    quantity, user_id, occurred_at) VALUES
 ('d1000000-0000-0000-0000-000000000003','c0000000-0000-0000-0000-00000000000a','10000000-0000-0000-0000-00000000000a',
  '10000000-0000-0000-0000-0000000000ad','40000000-0000-0000-0000-000000000002','to_bar',3,
  '30000000-0000-0000-0000-000000000003','2026-11-06 23:30-03');
SELECT public.t_logout();

DO $$ BEGIN
    ASSERT (SELECT quantity FROM public.inventory_balances
             WHERE location_id = '10000000-0000-0000-0000-0000000000ad'
               AND product_id = '40000000-0000-0000-0000-000000000002') = -3, 'Deposito negativo (regla 11)';
    ASSERT EXISTS (SELECT 1 FROM public.stock_alerts
                    WHERE location_id = '10000000-0000-0000-0000-0000000000ad'
                      AND product_id = '40000000-0000-0000-0000-000000000002' AND status = 'open'), 'Abre su alerta';
    ASSERT (SELECT issue FROM public.v_bar_stock_transfer_issues
             WHERE transfer_id = 'd1000000-0000-0000-0000-000000000003') = 'insufficient_source',
           'Marcada: el deposito no alcanzaba';
    ASSERT (SELECT source_balance FROM public.v_bar_stock_transfer_issues
             WHERE transfer_id = 'd1000000-0000-0000-0000-000000000003') = 0, 'Con el saldo que habia';
END $$;

-- ---------------------------------------------------------------------
-- 4) Reglas: barra -> deposito del club, producto (no combo), cantidad
-- ---------------------------------------------------------------------
INSERT INTO public.products (id, club_id, name, cost, price, kind) VALUES
    ('40000000-0000-0000-0000-0000000000c1', 'c0000000-0000-0000-0000-00000000000a', 'Combo', 0, 0, 'combo');
SELECT public.t_as_service();
-- La "barra" es un deposito
SELECT public.t_expect_error($$INSERT INTO public.bar_stock_transfers (id, club_id, location_id, storage_location_id,
    product_id, direction, quantity, user_id, occurred_at) VALUES (gen_random_uuid(), 'c0000000-0000-0000-0000-00000000000a',
    '10000000-0000-0000-0000-0000000000ad', '10000000-0000-0000-0000-0000000000ad', '40000000-0000-0000-0000-000000000001',
    'to_bar', 1, '30000000-0000-0000-0000-000000000003', now())$$, 'se hace en una barra');
-- El "deposito" es una barra
SELECT public.t_expect_error($$INSERT INTO public.bar_stock_transfers (id, club_id, location_id, storage_location_id,
    product_id, direction, quantity, user_id, occurred_at) VALUES (gen_random_uuid(), 'c0000000-0000-0000-0000-00000000000a',
    '10000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-00000000000a', '40000000-0000-0000-0000-000000000001',
    'to_bar', 1, '30000000-0000-0000-0000-000000000003', now())$$, 'sale de un deposito');
-- Un combo no tiene stock propio
SELECT public.t_expect_error($$INSERT INTO public.bar_stock_transfers (id, club_id, location_id, storage_location_id,
    product_id, direction, quantity, user_id, occurred_at) VALUES (gen_random_uuid(), 'c0000000-0000-0000-0000-00000000000a',
    '10000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-0000000000ad', '40000000-0000-0000-0000-0000000000c1',
    'to_bar', 1, '30000000-0000-0000-0000-000000000003', now())$$, 'se recargan sus productos');
-- Cantidad y sentido
SELECT public.t_expect_error($$INSERT INTO public.bar_stock_transfers (id, club_id, location_id, storage_location_id,
    product_id, direction, quantity, user_id, occurred_at) VALUES (gen_random_uuid(), 'c0000000-0000-0000-0000-00000000000a',
    '10000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-0000000000ad', '40000000-0000-0000-0000-000000000001',
    'to_bar', 0, '30000000-0000-0000-0000-000000000003', now())$$, 'bar_stock_transfers_quantity_check');
SELECT public.t_expect_error($$INSERT INTO public.bar_stock_transfers (id, club_id, location_id, storage_location_id,
    product_id, direction, quantity, user_id, occurred_at) VALUES (gen_random_uuid(), 'c0000000-0000-0000-0000-00000000000a',
    '10000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-0000000000ad', '40000000-0000-0000-0000-000000000001',
    'sideways', 1, '30000000-0000-0000-0000-000000000003', now())$$, 'bar_stock_transfers_direction_check');
-- Barra, producto o persona de otro club
SELECT public.t_expect_error($$INSERT INTO public.bar_stock_transfers (id, club_id, location_id, storage_location_id,
    product_id, direction, quantity, user_id, occurred_at) VALUES (gen_random_uuid(), 'c0000000-0000-0000-0000-00000000000a',
    '10000000-0000-0000-0000-00000000000b', '10000000-0000-0000-0000-0000000000ad', '40000000-0000-0000-0000-000000000001',
    'to_bar', 1, '30000000-0000-0000-0000-000000000003', now())$$, 'se hace en una barra');
SELECT public.t_expect_error($$INSERT INTO public.bar_stock_transfers (id, club_id, location_id, storage_location_id,
    product_id, direction, quantity, user_id, occurred_at) VALUES (gen_random_uuid(), 'c0000000-0000-0000-0000-00000000000a',
    '10000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-0000000000ad', '40000000-0000-0000-0000-00000000000b',
    'to_bar', 1, '30000000-0000-0000-0000-000000000003', now())$$, 'bar_stock_transfers_product_fk');
-- El codigo de error es de negocio (pos-upload lo manda a sync_errors y sigue)
DO $$ BEGIN
    ASSERT public.t_sqlstate($q$INSERT INTO public.bar_stock_transfers (id, club_id, location_id, storage_location_id,
        product_id, direction, quantity, user_id, occurred_at) VALUES (gen_random_uuid(), 'c0000000-0000-0000-0000-00000000000a',
        '10000000-0000-0000-0000-0000000000ad', '10000000-0000-0000-0000-0000000000ad', '40000000-0000-0000-0000-000000000001',
        'to_bar', 1, '30000000-0000-0000-0000-000000000003', now())$q$) = '23514', 'check_violation';
END $$;
-- Solo agregar
SELECT public.t_expect_error($$UPDATE public.bar_stock_transfers SET quantity = 40
    WHERE id = 'd1000000-0000-0000-0000-000000000001'$$, 'solo agregar');
SELECT public.t_expect_error($$DELETE FROM public.bar_stock_transfers
    WHERE id = 'd1000000-0000-0000-0000-000000000001'$$, 'solo agregar');
SELECT public.t_logout();

-- ---------------------------------------------------------------------
-- 5) Escaneos: la noche la pone la base (lo que mande el aparato se ignora)
-- ---------------------------------------------------------------------
SELECT public.t_as_service();
INSERT INTO public.bar_redemptions (id, club_id, sale_id, location_id, scanned_by_user_id, qr_cash_register_id,
    qr_ticket_number, qr_total, qr_created_at, qr_items, qr_key_id, sale_known_at_scan, occurred_at, night_id) VALUES
 ('b2000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-00000000000a','60000000-0000-0000-0000-0000000000ff',
  '10000000-0000-0000-0000-00000000000a','30000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000001',
  'C1-000099',5000,'2026-11-06 23:30-03','[]','e0000000-0000-0000-0000-000000000001',false,'2026-11-06 23:40-03',
  'f0000000-0000-0000-0000-000000000001');                  -- una noche inventada: la base la pisa
SELECT public.t_logout();
DO $$ BEGIN
    ASSERT (SELECT night_id FROM public.bar_redemptions WHERE id = 'b2000000-0000-0000-0000-000000000001')
           = (SELECT id FROM public.club_nights WHERE ended_at IS NULL), 'El escaneo queda en la noche abierta';
END $$;

-- ---------------------------------------------------------------------
-- 6) Historial del panel: la recarga figura con el nombre de Pedro
-- ---------------------------------------------------------------------
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a1');
DO $$ BEGIN
    ASSERT (SELECT count(*) FROM public.v_club_activity
             WHERE club_id = 'c0000000-0000-0000-0000-00000000000a' AND actor_name = 'Pedro'
               AND action IN ('stock.transfer_in', 'stock.transfer_out')) = 6,
           'Tres transferencias, dos lineas cada una, a nombre de Pedro';
    ASSERT (SELECT count(*) FROM public.bar_stock_transfers) = 3, 'Ana ve las de su club';
    ASSERT (SELECT count(*) FROM public.v_bar_stock_transfer_issues) = 1, 'Ana ve los problemas de su club';
END $$;
-- Panel solo lee: ni el permiso de insertar tiene
DO $$ BEGIN
    ASSERT NOT has_table_privilege('authenticated', 'public.bar_stock_transfers', 'INSERT'),
           'El panel no inserta recargas de barra (las sube pos-upload)';
    ASSERT NOT has_table_privilege('authenticated', 'public.bar_stock_transfers', 'UPDATE')
       AND NOT has_table_privilege('authenticated', 'public.bar_stock_transfers', 'DELETE'), 'Ni modifica ni borra';
END $$;
SELECT public.t_expect_error($$INSERT INTO public.bar_stock_transfers (id, club_id, location_id, storage_location_id,
    product_id, direction, quantity, user_id, occurred_at) VALUES (gen_random_uuid(), 'c0000000-0000-0000-0000-00000000000a',
    '10000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-0000000000ad', '40000000-0000-0000-0000-000000000001',
    'to_bar', 1, '30000000-0000-0000-0000-000000000003', now())$$, 'permission denied');
-- ...ni puede atribuir un movimiento manual a una transferencia de barra
SELECT public.t_expect_error($$INSERT INTO public.inventory_movements (club_id, location_id, product_id, movement_type,
    quantity, bar_stock_transfer_id) VALUES ('c0000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-00000000000a',
    '40000000-0000-0000-0000-000000000001', 'adjustment', 1, 'd1000000-0000-0000-0000-000000000001')$$, 'permission denied');
SELECT public.t_logout();

-- Encargado del club A: ve; Luis (club B): nada; anon: nada
SELECT public.t_login_as('bbbbbbbb-0000-0000-0000-0000000000b4');
DO $$ BEGIN
    ASSERT (SELECT count(*) FROM public.bar_stock_transfers) = 3, 'El encargado ve las de su club';
END $$;
SELECT public.t_logout();
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a2');
DO $$ BEGIN
    ASSERT (SELECT count(*) FROM public.bar_stock_transfers) = 0, 'Luis no ve las del club A';
    ASSERT (SELECT count(*) FROM public.v_bar_stock_transfer_issues) = 0, 'Ni sus problemas';
END $$;
SELECT public.t_logout();
SET LOCAL ROLE anon;
SELECT public.t_expect_error($$SELECT 1 FROM public.bar_stock_transfers$$, 'permission denied');
SELECT public.t_expect_error($$SELECT 1 FROM public.v_bar_stock_transfer_issues$$, 'permission denied');
RESET ROLE;

-- ---------------------------------------------------------------------
-- 7) Sin noche abierta: se acepta y se marca
-- ---------------------------------------------------------------------
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a1');
UPDATE public.club_nights SET ended_at = now() WHERE ended_at IS NULL;
SELECT public.t_logout();
SELECT public.t_as_service();
INSERT INTO public.bar_stock_transfers (id, club_id, location_id, storage_location_id, product_id, direction,
    quantity, user_id, occurred_at) VALUES
 ('d1000000-0000-0000-0000-000000000004','c0000000-0000-0000-0000-00000000000a','10000000-0000-0000-0000-00000000000a',
  '10000000-0000-0000-0000-0000000000ad','40000000-0000-0000-0000-000000000001','to_bar',1,
  '30000000-0000-0000-0000-000000000003', now());
SELECT public.t_logout();
DO $$ BEGIN
    ASSERT (SELECT night_id FROM public.bar_stock_transfers WHERE id = 'd1000000-0000-0000-0000-000000000004') IS NULL,
           'Sin noche abierta';
    ASSERT EXISTS (SELECT 1 FROM public.v_bar_stock_transfer_issues
                    WHERE transfer_id = 'd1000000-0000-0000-0000-000000000004' AND issue = 'outside_night'),
           'Marcada fuera de noche';
END $$;

ROLLBACK;
