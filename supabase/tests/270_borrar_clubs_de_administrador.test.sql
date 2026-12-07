-- PRUEBA 270: script 92 (borrar los clubs de un administrador para volver a
-- crearlos). Lo corre de verdad, dentro de la transaccion de esta prueba,
-- con el email y la confirmacion por set_config (como la terminal).
--   * Es SQL puro (sin comandos de psql): se puede pegar en el SQL Editor.
--   * Ensayo (sin confirmar=BORRAR): cuenta y no cambia nada.
--   * Con confirmar=BORRAR: el club de Ana desaparece con todo (ventas,
--     pagos, retiros, noche, cambio, stock, auditoria, llaves y Mercado
--     Pago en Vault, encargado en Authentication), aunque haya libros de
--     solo agregar; los triggers quedan prendidos como estaban.
--   * Ana sigue siendo administradora y puede crear un club con el mismo
--     slug. El club de Luis no se toca (ni sus llaves en Vault).
--   * Un slug de otro administrador no borra nada.
--   * Email desconocido o sin cambiar: error y nada borrado.
BEGIN;
\ir fixture.sql

-- ---- Datos del Club A (de Ana): una noche con ventas y de todo --------
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a1');   -- Ana
INSERT INTO public.club_nights (club_id) VALUES ('c0000000-0000-0000-0000-00000000000a');
INSERT INTO public.cash_register_floats (club_id, night_id, cash_register_id, kind, amount)
SELECT club_id, id, '20000000-0000-0000-0000-000000000001', 'opening', 10000 FROM public.club_nights WHERE ended_at IS NULL;
INSERT INTO public.taxes (club_id, name, kind, percentage) VALUES ('c0000000-0000-0000-0000-00000000000a', 'IIBB', 'percentage', 3);
SELECT public.t_logout();

INSERT INTO public.sales (id, club_id, cash_register_id, cash_shift_id, cashier_user_id, ticket_number, total, created_at_device) VALUES
 ('60000000-0000-0000-0000-00000000000a','c0000000-0000-0000-0000-00000000000a','20000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','C1-000001',5000,now());
INSERT INTO public.sale_items (id, club_id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, line_total) VALUES
 ('70000000-0000-0000-0000-00000000000a','c0000000-0000-0000-0000-00000000000a','60000000-0000-0000-0000-00000000000a','40000000-0000-0000-0000-000000000001','Corona',1,5000,1000,5000);
INSERT INTO public.sale_payments (id, club_id, sale_id, method, amount) VALUES
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','60000000-0000-0000-0000-00000000000a','cash',5000);
INSERT INTO public.sale_status_events (id, club_id, sale_id, scanned_by_user_id, occurred_at) VALUES
 (gen_random_uuid(),'c0000000-0000-0000-0000-00000000000a','60000000-0000-0000-0000-00000000000a','30000000-0000-0000-0000-000000000003',now());

-- Llaves del QR y cuenta de Mercado Pago (secretos en Vault), de A y de B
SELECT public.t_as_service();
SELECT private.qr_key_install('c0000000-0000-0000-0000-00000000000a', 'bar_encryption', NULL,
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'PRIVADAAxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
    false, 'platform_admin', 'a0000000-0000-0000-0000-000000000001');
SELECT private.qr_key_install('c0000000-0000-0000-0000-00000000000b', 'bar_encryption', NULL,
    'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB', 'PRIVADABxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
    false, 'platform_admin', 'a0000000-0000-0000-0000-000000000002');
SELECT private.mp_account_install('c0000000-0000-0000-0000-00000000000a', '123456', 'Club A', true,
    'APP_USR-1111111111111111-111111-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-123', 'secretowebhook1234567890',
    'platform_admin', 'a0000000-0000-0000-0000-000000000001');
SELECT public.t_logout();

-- Fotos del estado antes de borrar
CREATE TEMP TABLE t_b AS
SELECT (SELECT count(*) FROM public.products WHERE club_id = 'c0000000-0000-0000-0000-00000000000b') AS productos,
       (SELECT count(*) FROM public.inventory_locations WHERE club_id = 'c0000000-0000-0000-0000-00000000000b') AS ubicaciones,
       (SELECT count(*) FROM vault.secrets WHERE name IN (SELECT 'onticket_qr_key:' || id FROM public.qr_keys
                                                          WHERE club_id = 'c0000000-0000-0000-0000-00000000000b')) AS secretos;
CREATE TEMP TABLE t_triggers AS
SELECT t.tgrelid::regclass::text AS tabla, t.tgname, t.tgenabled
  FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public' AND NOT t.tgisinternal;

DO $$ BEGIN
    ASSERT (SELECT count(*) FROM public.sales WHERE club_id = 'c0000000-0000-0000-0000-00000000000a') = 1, 'Hay una venta';
    ASSERT (SELECT count(*) FROM public.audit_log WHERE club_id = 'c0000000-0000-0000-0000-00000000000a') > 0, 'Hay auditoria';
    ASSERT (SELECT count(*) FROM vault.secrets WHERE name LIKE 'onticket_mp_%') = 2, 'Secretos de Mercado Pago';
    ASSERT (SELECT count(*) FROM public.night_stock_snapshots WHERE club_id = 'c0000000-0000-0000-0000-00000000000a') > 0, 'Foto de stock';
END $$;

-- El email como lo escribiria alguien (mayusculas): igual lo encuentra
SELECT set_config('onticket.admin_email', 'ANA@test.com', true);

-- ---- 1) Ensayo: cuenta y no cambia nada -------------------------------
\ir ../sql/92_borrar_clubs_de_administrador.sql
DO $$ BEGIN
    ASSERT EXISTS (SELECT 1 FROM onticket_borrado WHERE detalle LIKE '== ENSAYO%'), 'Dice que es un ensayo';
    ASSERT (SELECT filas FROM onticket_borrado WHERE detalle = '  public.sales') = 1, 'Cuenta la venta';
    ASSERT (SELECT filas FROM onticket_borrado WHERE detalle = '  vault.secrets') = 3, 'Cuenta los secretos';
    ASSERT (SELECT filas FROM onticket_borrado WHERE detalle = '  auth.users (personal con email)') = 1, 'Cuenta al encargado';
    ASSERT EXISTS (SELECT 1 FROM public.clubs WHERE id = 'c0000000-0000-0000-0000-00000000000a'), 'El ensayo no borra el club';
    ASSERT (SELECT count(*) FROM public.sales WHERE club_id = 'c0000000-0000-0000-0000-00000000000a') = 1, 'Ni las ventas';
    ASSERT (SELECT count(*) FROM vault.secrets WHERE name LIKE 'onticket_mp_%') = 2, 'Ni los secretos';
    ASSERT EXISTS (SELECT 1 FROM auth.users WHERE id = 'bbbbbbbb-0000-0000-0000-0000000000b4'), 'Ni el encargado';
END $$;

-- ---- 2) Con un slug que no es suyo: nada (el Club B es de Luis) --------
SELECT set_config('onticket.club_slug', 'club-b', true);
SELECT set_config('onticket.confirmar', 'BORRAR', true);
\ir ../sql/92_borrar_clubs_de_administrador.sql
DO $$ BEGIN
    ASSERT (SELECT count(*) FROM public.clubs) = 2, 'Un club de otro administrador no se borra aunque se nombre su slug';
    ASSERT EXISTS (SELECT 1 FROM onticket_borrado WHERE detalle LIKE '%no tiene clubs con el slug club-b%'), 'Lo dice';
END $$;
SELECT set_config('onticket.club_slug', '', true);

-- ---- 3) Confirmado: el club de Ana desaparece con todo -----------------
\ir ../sql/92_borrar_clubs_de_administrador.sql
DO $$
DECLARE
    a CONSTANT uuid := 'c0000000-0000-0000-0000-00000000000a';
    t record;
    n bigint;
BEGIN
    ASSERT EXISTS (SELECT 1 FROM onticket_borrado WHERE detalle = '== BORRADO =='), 'Dice que borro';
    ASSERT NOT EXISTS (SELECT 1 FROM public.clubs WHERE id = a), 'El club se borro';
    -- Ninguna tabla con club_id conserva una fila del club
    FOR t IN SELECT format('%I.%I', c.table_schema, c.table_name) AS tabla
               FROM information_schema.columns c
               JOIN information_schema.tables tb ON tb.table_schema = c.table_schema AND tb.table_name = c.table_name
              WHERE c.table_schema = 'public' AND c.column_name = 'club_id' AND tb.table_type = 'BASE TABLE'
    LOOP
        EXECUTE format('SELECT count(*) FROM %s WHERE club_id = $1', t.tabla) USING a INTO n;
        ASSERT n = 0, format('Quedaron %s filas del club en %s', n, t.tabla);
    END LOOP;
    -- Vault: sin las llaves ni la cuenta de A; las de B siguen
    ASSERT NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name LIKE 'onticket_mp_%'), 'Secretos de Mercado Pago borrados';
    ASSERT (SELECT count(*) FROM vault.secrets WHERE name LIKE 'onticket_qr_key:%') = (SELECT secretos FROM t_b),
           'Solo quedan las llaves del Club B';
    -- Authentication: el encargado de A se borra; Ana y Luis no
    ASSERT NOT EXISTS (SELECT 1 FROM auth.users WHERE id = 'bbbbbbbb-0000-0000-0000-0000000000b4'), 'Encargado borrado';
    ASSERT EXISTS (SELECT 1 FROM auth.users WHERE id = 'aaaaaaaa-0000-0000-0000-0000000000a1'), 'Ana sigue en Authentication';
    ASSERT EXISTS (SELECT 1 FROM public.platform_admins WHERE id = 'a0000000-0000-0000-0000-000000000001' AND active),
           'Ana sigue siendo administradora';
    -- El Club B de Luis, intacto
    ASSERT EXISTS (SELECT 1 FROM public.clubs WHERE id = 'c0000000-0000-0000-0000-00000000000b'), 'Club B intacto';
    ASSERT (SELECT count(*) FROM public.products WHERE club_id = 'c0000000-0000-0000-0000-00000000000b') = (SELECT productos FROM t_b),
           'Productos de B intactos';
    ASSERT (SELECT count(*) FROM public.inventory_locations WHERE club_id = 'c0000000-0000-0000-0000-00000000000b') = (SELECT ubicaciones FROM t_b),
           'Barras de B intactas';
    -- Los triggers quedaron como estaban (los libros siguen siendo de solo agregar)
    ASSERT NOT EXISTS (
        SELECT 1 FROM t_triggers x
          JOIN pg_trigger tg ON tg.tgrelid = x.tabla::regclass AND tg.tgname = x.tgname
         WHERE tg.tgenabled <> x.tgenabled), 'Triggers como estaban';
END $$;

-- ---- 4) Ana vuelve a crear el club con el mismo slug -------------------
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a1');
INSERT INTO public.clubs (name, slug, timezone, business_day_start_hour, created_by_admin_id)
VALUES ('Club A', 'club-a', 'America/Argentina/Buenos_Aires', 12, 'a0000000-0000-0000-0000-000000000001');
SELECT public.t_logout();
DO $$ BEGIN
    ASSERT (SELECT count(*) FROM public.product_categories pc JOIN public.clubs c ON c.id = pc.club_id
             WHERE c.slug = 'club-a' AND pc.name = 'Vaso') = 1, 'El club nuevo nace con Vaso, como cualquiera';
END $$;

-- ---- 5) Otra vez: se borra el club nuevo; despues no queda nada -------
\ir ../sql/92_borrar_clubs_de_administrador.sql
DO $$ BEGIN
    ASSERT NOT EXISTS (SELECT 1 FROM public.clubs WHERE slug = 'club-a'), 'Se borra el club nuevo';
END $$;
\ir ../sql/92_borrar_clubs_de_administrador.sql
DO $$ BEGIN
    ASSERT EXISTS (SELECT 1 FROM onticket_borrado WHERE detalle LIKE '%no tiene clubs:%'), 'Sin clubs: no hay nada que borrar';
END $$;

-- ---- 6) Email que no es administrador, o sin cambiar: error -----------
SELECT set_config('onticket.admin_email', 'desconocido@test.com', true);
SAVEPOINT s;
\set ON_ERROR_STOP off
\ir ../sql/92_borrar_clubs_de_administrador.sql
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT s;
SELECT set_config('onticket.admin_email', '', true);   -- queda el de ejemplo del archivo
SAVEPOINT s;
\set ON_ERROR_STOP off
\ir ../sql/92_borrar_clubs_de_administrador.sql
\set ON_ERROR_STOP on
ROLLBACK TO SAVEPOINT s;
DO $$ BEGIN
    ASSERT EXISTS (SELECT 1 FROM public.clubs WHERE id = 'c0000000-0000-0000-0000-00000000000b'), 'Club B sigue';
END $$;

ROLLBACK;
