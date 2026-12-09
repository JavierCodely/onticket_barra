-- PRUEBA 280: plano del club y venta de mesas (archivo 37).
-- Pisos (nombre unico, tamanio, contorno), sectores (poligono y color),
-- elementos (mesa con numero unico por club, escenario, DJ, banios), el
-- sector lo calcula la base, guardar un piso entero con control de
-- revision, intercambio de numeros, bajas que liberan el numero, precio e
-- inicio de consumicion de cada mesa (los carga el administrador; la venta
-- de mesa la hace el Cajero Movil: prueba 290), auditoria, aislamiento,
-- encargado y anon.
BEGIN;
\ir fixture.sql

-- ---- Geometria pura -------------------------------------------------
DO $$ BEGIN
    ASSERT private.venue_polygon_ok('[[0,0],[10,0],[10,10]]'), 'Triangulo valido';
    ASSERT NOT private.venue_polygon_ok('[[0,0],[10,0]]'), 'Dos puntos no son un poligono';
    ASSERT NOT private.venue_polygon_ok('[[0,0],[10,0],[10,"a"]]'), 'Coordenada no numerica';
    ASSERT NOT private.venue_polygon_ok('[[0,0],[10,0],[10,600]]'), 'Fuera de los 500 m';
    ASSERT NOT private.venue_polygon_ok('{"a":1}'), 'No es un arreglo';
    ASSERT private.venue_point_in_polygon(5, 5, '[[0,0],[10,0],[10,10],[0,10]]'), 'Centro adentro';
    ASSERT NOT private.venue_point_in_polygon(15, 5, '[[0,0],[10,0],[10,10],[0,10]]'), 'Afuera';
    -- Poligono en L: el hueco no cuenta
    ASSERT NOT private.venue_point_in_polygon(8, 8, '[[0,0],[10,0],[10,5],[5,5],[5,10],[0,10]]'), 'Hueco de la L';
    ASSERT private.venue_point_in_polygon(2, 8, '[[0,0],[10,0],[10,5],[5,5],[5,10],[0,10]]'), 'Pata de la L';
END $$;

-- ---- Pisos ----------------------------------------------------------
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a1');   -- Ana, club A

INSERT INTO public.venue_floors (id, club_id, name, width, height) VALUES
    ('f1000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-00000000000a', 'Planta baja', 30, 20)
RETURNING id, revision;

SELECT public.t_expect_error($$INSERT INTO public.venue_floors (club_id, name) VALUES
    ('c0000000-0000-0000-0000-00000000000a', ' planta BAJA ')$$, 'uq_venue_floors_club_name');
SELECT public.t_expect_error($$INSERT INTO public.venue_floors (club_id, name, width) VALUES
    ('c0000000-0000-0000-0000-00000000000a', 'Chico', 2)$$, 'venue_floors_size_check');
SELECT public.t_expect_error($$INSERT INTO public.venue_floors (club_id, name, outline) VALUES
    ('c0000000-0000-0000-0000-00000000000a', 'Roto', '[[0,0],[1,1]]')$$, 'contorno del piso no es valido');
SELECT public.t_expect_error($$UPDATE public.venue_floors SET revision = 99$$, 'permission denied');
SELECT public.t_expect_error($$UPDATE public.venue_floors SET club_id = 'c0000000-0000-0000-0000-00000000000b'$$, 'permission denied');
SELECT public.t_expect_error($$DELETE FROM public.venue_floors$$, 'permission denied');

-- ---- Guardar el piso entero -----------------------------------------
-- VIP: mitad izquierda (rojo). Pista: mitad derecha (azul).
DO $$
DECLARE
    v_rev int;
BEGIN
    v_rev := public.venue_floor_save('f1000000-0000-0000-0000-000000000001', 0,
        '{"name": "Planta baja", "width": 30, "height": 20, "outline": [[0,0],[30,0],[30,20],[0,20]]}',
        '[{"id": "5e000000-0000-0000-0000-000000000001", "name": "VIP",   "color": "#e11d48", "points": [[0,0],[15,0],[15,20],[0,20]], "sort_order": 0},
          {"id": "5e000000-0000-0000-0000-000000000002", "name": "Pista", "color": "#2563eb", "points": [[15,0],[30,0],[30,20],[15,20]], "sort_order": 1}]',
        '[{"id": "1e000000-0000-0000-0000-000000000001", "kind": "table", "shape": "circle", "x": 2, "y": 2, "width": 2, "height": 2, "label": "Mesa Rosa", "table_number": 1, "seats": 6},
          {"id": "1e000000-0000-0000-0000-000000000002", "kind": "table", "shape": "rect", "x": 20, "y": 2, "width": 2, "height": 1.5, "table_number": 2, "rotation": 45},
          {"id": "1e000000-0000-0000-0000-000000000003", "kind": "stage", "x": 10, "y": 15, "width": 10, "height": 4, "label": "Escenario"},
          {"id": "1e000000-0000-0000-0000-000000000004", "kind": "dj", "x": 13, "y": 12, "width": 3, "height": 2, "table_number": 7},
          {"id": "1e000000-0000-0000-0000-000000000005", "kind": "bathroom", "x": 27, "y": 17, "width": 3, "height": 3, "label": "Banios"}]');
    ASSERT v_rev = 1, 'Guardar sube la revision a 1';
    ASSERT (SELECT sector_id FROM public.venue_items WHERE id = '1e000000-0000-0000-0000-000000000001')
           = '5e000000-0000-0000-0000-000000000001', 'La mesa 1 queda en VIP (lo calcula la base)';
    ASSERT (SELECT sector_id FROM public.venue_items WHERE id = '1e000000-0000-0000-0000-000000000002')
           = '5e000000-0000-0000-0000-000000000002', 'La mesa 2 queda en Pista';
    ASSERT (SELECT table_number IS NULL FROM public.venue_items WHERE id = '1e000000-0000-0000-0000-000000000004'),
           'La cabina de DJ no lleva numero de mesa aunque lo manden';
    ASSERT (SELECT count(*) FROM public.venue_items WHERE floor_id = 'f1000000-0000-0000-0000-000000000001') = 5,
           'Cinco elementos';
    ASSERT (SELECT outline FROM public.venue_floors WHERE id = 'f1000000-0000-0000-0000-000000000001')
           = '[[0,0],[30,0],[30,20],[0,20]]'::jsonb, 'Contorno guardado';
END $$;

-- Revision vieja: otra persona guardo antes
SELECT public.t_expect_error($$SELECT public.venue_floor_save('f1000000-0000-0000-0000-000000000001', 0,
    '{}', '[]', '[]')$$, 'Otra persona guardo este piso');
-- Mesa sin numero, sin id, color invalido, sector roto
SELECT public.t_expect_error($$SELECT public.venue_floor_save('f1000000-0000-0000-0000-000000000001', 1, '{}', '[]',
    '[{"id": "1e000000-0000-0000-0000-000000000009", "kind": "table", "x": 1, "y": 1, "width": 1, "height": 1}]')$$,
    'La mesa necesita un numero');
SELECT public.t_expect_error($$SELECT public.venue_floor_save('f1000000-0000-0000-0000-000000000001', 1, '{}', '[]',
    '[{"kind": "stage", "x": 1, "y": 1, "width": 1, "height": 1}]')$$, 'necesita su id');
SELECT public.t_expect_error($$SELECT public.venue_floor_save('f1000000-0000-0000-0000-000000000001', 1, '{}',
    '[{"id": "5e000000-0000-0000-0000-000000000009", "name": "X", "color": "rojo", "points": [[0,0],[1,0],[1,1]]}]', '[]')$$,
    'venue_sectors_color_check');
SELECT public.t_expect_error($$SELECT public.venue_floor_save('f1000000-0000-0000-0000-000000000001', 1, '{}',
    '[{"id": "5e000000-0000-0000-0000-000000000009", "name": "X", "color": "#000000", "points": [[0,0],[1,0]]}]', '[]')$$,
    'El sector no es valido');
SELECT public.t_expect_error($$SELECT public.venue_floor_save('f1000000-0000-0000-0000-000000000001', 1, '{}', '[]',
    '[{"id": "1e000000-0000-0000-0000-000000000009", "kind": "sofa", "x": 1, "y": 1, "width": 1, "height": 1}]')$$,
    'venue_items_kind_check');
-- Dos mesas con el mismo numero
SELECT public.t_expect_error($$SELECT public.venue_floor_save('f1000000-0000-0000-0000-000000000001', 1, '{}',
    '[{"id": "5e000000-0000-0000-0000-000000000001", "name": "VIP",   "color": "#e11d48", "points": [[0,0],[15,0],[15,20],[0,20]]},
      {"id": "5e000000-0000-0000-0000-000000000002", "name": "Pista", "color": "#2563eb", "points": [[15,0],[30,0],[30,20],[15,20]], "sort_order": 1}]',
    '[{"id": "1e000000-0000-0000-0000-000000000001", "kind": "table", "x": 2, "y": 2, "width": 2, "height": 2, "table_number": 1},
      {"id": "1e000000-0000-0000-0000-000000000002", "kind": "table", "x": 20, "y": 2, "width": 2, "height": 2, "table_number": 1}]')$$,
    'mismo numero');
-- Un fallo no deja nada a medias
DO $$ BEGIN
    ASSERT (SELECT revision FROM public.venue_floors WHERE id = 'f1000000-0000-0000-0000-000000000001') = 1,
           'Los guardados rechazados no cambian la revision';
    ASSERT (SELECT count(*) FROM public.venue_items WHERE deleted_at IS NULL) = 5, 'Ni los elementos';
END $$;

-- Intercambiar numeros, mover VIP (la mesa 1 sale del sector) y quitar
-- escenario y banio (bajas), en un solo guardado.
DO $$
DECLARE
    v_rev int;
BEGIN
    v_rev := public.venue_floor_save('f1000000-0000-0000-0000-000000000001', 1,
        '{"name": "Planta principal", "width": 30, "height": 20}',
        '[{"id": "5e000000-0000-0000-0000-000000000001", "name": "VIP",   "color": "#e11d48", "points": [[5,5],[15,5],[15,20],[5,20]]},
          {"id": "5e000000-0000-0000-0000-000000000002", "name": "Pista", "color": "#2563eb", "points": [[15,0],[30,0],[30,20],[15,20]], "sort_order": 1}]',
        '[{"id": "1e000000-0000-0000-0000-000000000001", "kind": "table", "shape": "circle", "x": 2, "y": 2, "width": 2, "height": 2, "label": "Mesa Rosa", "table_number": 2, "seats": 6},
          {"id": "1e000000-0000-0000-0000-000000000002", "kind": "table", "x": 20, "y": 2, "width": 2, "height": 1.5, "table_number": 1},
          {"id": "1e000000-0000-0000-0000-000000000004", "kind": "dj", "x": 13, "y": 12, "width": 3, "height": 2}]');
    ASSERT v_rev = 2, 'Revision 2';
    ASSERT (SELECT table_number FROM public.venue_items WHERE id = '1e000000-0000-0000-0000-000000000001') = 2,
           'Numeros intercambiados (1 -> 2)';
    ASSERT (SELECT table_number FROM public.venue_items WHERE id = '1e000000-0000-0000-0000-000000000002') = 1,
           'Numeros intercambiados (2 -> 1)';
    ASSERT (SELECT sector_id IS NULL FROM public.venue_items WHERE id = '1e000000-0000-0000-0000-000000000001'),
           'La mesa queda fuera del VIP movido: sin sector';
    ASSERT (SELECT count(*) FROM public.venue_items WHERE deleted_at IS NOT NULL) = 2, 'Escenario y banio dados de baja';
    ASSERT (SELECT outline IS NULL AND name = 'Planta principal' FROM public.venue_floors
             WHERE id = 'f1000000-0000-0000-0000-000000000001'), 'Sin contorno = el rectangulo entero; nombre nuevo';
END $$;

-- Un sector cambiado directamente tambien recalcula los elementos
UPDATE public.venue_sectors SET points = '[[0,0],[15,0],[15,20],[0,20]]'
 WHERE id = '5e000000-0000-0000-0000-000000000001';
DO $$ BEGIN
    ASSERT (SELECT sector_id FROM public.venue_items WHERE id = '1e000000-0000-0000-0000-000000000001')
           = '5e000000-0000-0000-0000-000000000001', 'La mesa vuelve al VIP al agrandar el sector';
END $$;
-- Ni el panel escribe el sector ni un elemento cambia de tipo o de piso
SELECT public.t_expect_error($$UPDATE public.venue_items SET sector_id = NULL$$, 'permission denied');
SELECT public.t_expect_error($$UPDATE public.venue_items SET kind = 'stage'$$, 'permission denied');
SELECT public.t_expect_error($$DELETE FROM public.venue_items$$, 'permission denied');

-- El numero es unico por club, tambien entre pisos
INSERT INTO public.venue_floors (id, club_id, name) VALUES
    ('f1000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-00000000000a', 'Planta alta');
SELECT public.t_expect_error($$SELECT public.venue_floor_save('f1000000-0000-0000-0000-000000000002', 0, '{}', '[]',
    '[{"id": "1e000000-0000-0000-0000-000000000010", "kind": "table", "x": 1, "y": 1, "width": 1, "height": 1, "table_number": 2}]')$$,
    'mismo numero');
-- Una mesa dada de baja libera su numero (el escenario no tenia; probamos con una mesa)
SELECT public.venue_floor_save('f1000000-0000-0000-0000-000000000002', 0, '{}', '[]',
    '[{"id": "1e000000-0000-0000-0000-000000000010", "kind": "table", "x": 1, "y": 1, "width": 1, "height": 1, "table_number": 10}]');
SELECT public.venue_floor_save('f1000000-0000-0000-0000-000000000002', 1, '{}', '[]', '[]');
SELECT public.venue_floor_save('f1000000-0000-0000-0000-000000000002', 2, '{}', '[]',
    '[{"id": "1e000000-0000-0000-0000-000000000011", "kind": "table", "x": 1, "y": 1, "width": 1, "height": 1, "table_number": 10}]');
-- Un elemento de otro piso no se mueve de piso al guardar (choca su id)
SELECT public.t_expect_error($$SELECT public.venue_floor_save('f1000000-0000-0000-0000-000000000002', 3, '{}', '[]',
    '[{"id": "1e000000-0000-0000-0000-000000000011", "kind": "table", "x": 1, "y": 1, "width": 1, "height": 1, "table_number": 10},
      {"id": "1e000000-0000-0000-0000-000000000001", "kind": "table", "x": 1, "y": 1, "width": 1, "height": 1, "table_number": 2}]')$$,
    'venue_items_pkey');
DO $$ BEGIN
    ASSERT (SELECT table_number IS NULL AND deleted_at IS NOT NULL FROM public.venue_items
             WHERE id = '1e000000-0000-0000-0000-000000000010'), 'La mesa dada de baja libero el 10';
    ASSERT (SELECT floor_id FROM public.venue_items WHERE id = '1e000000-0000-0000-0000-000000000001')
           = 'f1000000-0000-0000-0000-000000000001', 'La mesa sigue en su piso';
END $$;
SELECT public.t_expect_error($$UPDATE public.venue_items SET deleted_at = NULL WHERE id = '1e000000-0000-0000-0000-000000000010'$$,
    'dado de baja');

-- ---- Precio e inicio de consumicion (los carga el administrador) ----
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a1');
UPDATE public.venue_items SET price = 100000, consumption_amount = 50000 WHERE id = '1e000000-0000-0000-0000-000000000001';
UPDATE public.venue_items SET price = 80000 WHERE id = '1e000000-0000-0000-0000-000000000002';
-- El DJ no lleva precio (la base lo limpia)
UPDATE public.venue_items SET price = 5 WHERE id = '1e000000-0000-0000-0000-000000000004';
SELECT public.t_expect_error($$UPDATE public.venue_items SET consumption_amount = 200000
    WHERE id = '1e000000-0000-0000-0000-000000000001'$$, 'venue_items_price_check');   -- el inicio no supera el precio
SELECT public.t_expect_error($$UPDATE public.venue_items SET consumption_amount = 0
    WHERE id = '1e000000-0000-0000-0000-000000000001'$$, 'venue_items_price_check');   -- desactivado = NULL
SELECT public.t_expect_error($$UPDATE public.venue_items SET price = 0
    WHERE id = '1e000000-0000-0000-0000-000000000002'$$, 'venue_items_price_check');
SELECT public.t_expect_error($$UPDATE public.venue_items SET price = NULL
    WHERE id = '1e000000-0000-0000-0000-000000000001'$$, 'venue_items_price_check');   -- sin precio no hay inicio
-- El panel no vende mesas: las vende el Cajero Movil (archivo 38)
SELECT public.t_expect_error($$INSERT INTO public.table_bookings (id, club_id, night_id, item_id, table_number, price,
        cash_register_id, sold_by_user_id, sale_id)
    VALUES (gen_random_uuid(), 'c0000000-0000-0000-0000-00000000000a', gen_random_uuid(),
            '1e000000-0000-0000-0000-000000000001', 1, 1, '20000000-0000-0000-0000-000000000001',
            '30000000-0000-0000-0000-000000000001', gen_random_uuid())$$, 'permission denied');
SELECT public.t_logout();
DO $$ BEGIN
    ASSERT (SELECT price = 100000 AND consumption_amount = 50000 FROM public.venue_items
             WHERE id = '1e000000-0000-0000-0000-000000000001'), 'Mesa 2: $100.000 con $50.000 de consumicion';
    ASSERT (SELECT price IS NULL FROM public.venue_items WHERE id = '1e000000-0000-0000-0000-000000000004'),
           'El DJ no tiene precio';
END $$;

-- Auditoria
DO $$ BEGIN
    ASSERT (SELECT array_agg(DISTINCT action ORDER BY action) FROM public.audit_log
             WHERE action LIKE 'venue_floor.%' OR action LIKE 'table_booking.%')
           = ARRAY['venue_floor.created', 'venue_floor.updated'],
           'Los pisos quedan auditados';
    ASSERT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'venue_floor.updated'
                     AND details -> 'name' = '{"from": "Planta baja", "to": "Planta principal"}'::jsonb),
           'El cambio de nombre del piso guarda antes y despues';
END $$;

-- ---- Aislamiento ----------------------------------------------------
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a2');   -- Luis, club B
DO $$ BEGIN
    ASSERT (SELECT count(*) FROM public.venue_floors) = 0, 'Luis no ve pisos del club A';
    ASSERT (SELECT count(*) FROM public.venue_sectors) = 0, 'Luis no ve sectores del club A';
    ASSERT (SELECT count(*) FROM public.venue_items) = 0, 'Luis no ve elementos del club A';
    ASSERT (SELECT count(*) FROM public.table_bookings) = 0, 'Luis no ve ventas de mesa del club A';
END $$;
SELECT public.t_expect_error($$SELECT public.venue_floor_save('f1000000-0000-0000-0000-000000000002', 3, '{}', '[]', '[]')$$,
    'no existe');
SELECT public.t_expect_error($$INSERT INTO public.venue_floors (club_id, name) VALUES ('c0000000-0000-0000-0000-00000000000a', 'Intruso')$$,
    'row-level security');
SELECT public.t_expect_error($$INSERT INTO public.venue_sectors (club_id, floor_id, name, color, points) VALUES
    ('c0000000-0000-0000-0000-00000000000a', 'f1000000-0000-0000-0000-000000000002', 'X', '#000000', '[[0,0],[1,0],[1,1]]')$$,
    'no existe');
UPDATE public.venue_items SET x = 0;
UPDATE public.table_bookings SET cancelled_at = now(), cancel_reason = 'x';
-- Su propio piso no puede apuntar a una mesa del club A
INSERT INTO public.venue_floors (id, club_id, name) VALUES
    ('f2000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-00000000000b', 'Unica');
SELECT public.t_expect_error($$INSERT INTO public.venue_items (club_id, floor_id, kind, x, y, width, height, table_number) VALUES
    ('c0000000-0000-0000-0000-00000000000b', 'f1000000-0000-0000-0000-000000000001', 'table', 1, 1, 1, 1, 50)$$,
    'no existe');
-- El numero es por club: Luis puede tener su mesa 1
SELECT public.venue_floor_save('f2000000-0000-0000-0000-000000000001', 0, '{}', '[]',
    '[{"id": "1e000000-0000-0000-0000-0000000000b1", "kind": "table", "x": 1, "y": 1, "width": 1, "height": 1, "table_number": 1}]');
SELECT public.t_logout();
DO $$ BEGIN
    ASSERT (SELECT x FROM public.venue_items WHERE id = '1e000000-0000-0000-0000-000000000001') = 2, 'La mesa del club A sigue en su lugar';
END $$;

-- El encargado del club A edita el plano, con el precio de la mesa
SELECT public.t_login_as('bbbbbbbb-0000-0000-0000-0000000000b4');
SELECT public.venue_floor_save('f1000000-0000-0000-0000-000000000002', 3, '{"name": "Terraza"}', '[]',
    '[{"id": "1e000000-0000-0000-0000-000000000011", "kind": "table", "x": 3, "y": 1, "width": 1, "height": 1, "table_number": 10,
       "price": 60000, "consumption_amount": 60000}]');
DO $$ BEGIN
    ASSERT (SELECT price = 60000 AND consumption_amount = 60000 FROM public.venue_items
             WHERE id = '1e000000-0000-0000-0000-000000000011'), 'Guardar el piso guarda el precio y el inicio';
END $$;
SELECT public.t_logout();

-- El piso se da de baja con todo lo suyo
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a1');
UPDATE public.venue_floors SET deleted_at = now() WHERE id = 'f1000000-0000-0000-0000-000000000001';
DO $$ BEGIN
    ASSERT (SELECT count(*) FROM public.venue_items
             WHERE floor_id = 'f1000000-0000-0000-0000-000000000001' AND deleted_at IS NULL) = 0, 'Sin elementos vigentes';
    ASSERT (SELECT count(*) FROM public.venue_sectors
             WHERE floor_id = 'f1000000-0000-0000-0000-000000000001' AND deleted_at IS NULL) = 0, 'Sin sectores vigentes';
END $$;
SELECT public.t_expect_error($$UPDATE public.venue_floors SET name = 'Otra' WHERE id = 'f1000000-0000-0000-0000-000000000001'$$,
    'dado de baja');
-- El nombre de un piso dado de baja se puede usar otra vez
INSERT INTO public.venue_floors (club_id, name) VALUES ('c0000000-0000-0000-0000-00000000000a', 'Planta principal');
SELECT public.t_logout();
DO $$ BEGIN
    ASSERT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'venue_floor.deleted'), 'La baja del piso queda auditada';
END $$;

-- anon: nada
SET LOCAL ROLE anon;
SELECT public.t_expect_error('SELECT * FROM public.venue_floors', 'permission denied');
SELECT public.t_expect_error('SELECT * FROM public.venue_sectors', 'permission denied');
SELECT public.t_expect_error('SELECT * FROM public.venue_items', 'permission denied');
SELECT public.t_expect_error('SELECT * FROM public.table_bookings', 'permission denied');
SELECT public.t_expect_error($$SELECT public.venue_floor_save('f1000000-0000-0000-0000-000000000002', 0, '{}', '[]', '[]')$$,
    'permission denied');
RESET ROLE;

ROLLBACK;
