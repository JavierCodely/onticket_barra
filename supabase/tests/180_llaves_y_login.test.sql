-- PRUEBA 180: llaves del QR en Vault e intentos de PIN (archivo 26).
--   * qr_key_install: publica a qr_keys, privada a Vault (nunca a una
--     tabla de Onticket), sin rotar no duplica, rotar retira la anterior,
--     caja inactiva o de otro club rechazada, formato, auditoria sin la
--     privada.
--   * qr_private_keys_for: el cajero recibe la de SU caja; el bartender
--     las de barra vigentes y retiradas hace menos de 48 h; nadie mas.
--   * pos_login_reserve + pos_login_attempt: cien pedidos a la vez solo
--     comparan 5 PIN; caja desactivada retira su llave.
--   * pos_login_attempt: 5 fallos -> bloqueo de 15 min auditado; acierto
--     limpia; bloqueo vencido arranca de cero.
--   * Solo service_role ejecuta; el panel y anon no.
BEGIN;
\ir fixture.sql

-- Juan (cajero) en la Caja 1, Pedro (barra) en la Barra A
INSERT INTO public.staff_assignments (club_id, user_id, cash_register_id) VALUES
    ('c0000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001');
INSERT INTO public.staff_assignments (club_id, user_id, location_id) VALUES
    ('c0000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-00000000000a');

CREATE TEMP TABLE t_keys (name text PRIMARY KEY, id uuid);
GRANT ALL ON t_keys TO service_role;

SELECT public.t_as_service();
-- Llave de firma de la Caja 1 y de cifrado del club A (actor: Ana)
INSERT INTO t_keys SELECT 'firma1', key_id FROM private.qr_key_install(
    'c0000000-0000-0000-0000-00000000000a', 'register_signing', '20000000-0000-0000-0000-000000000001',
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'PRIVADAFIRMA1xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
    false, 'platform_admin', 'a0000000-0000-0000-0000-000000000001');
INSERT INTO t_keys SELECT 'barra1', key_id FROM private.qr_key_install(
    'c0000000-0000-0000-0000-00000000000a', 'bar_encryption', NULL,
    'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB', 'PRIVADABARRA1xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
    false, 'platform_admin', 'a0000000-0000-0000-0000-000000000001');
-- Llave de la Caja 2 (otra caja del mismo club)
INSERT INTO t_keys SELECT 'firma2', key_id FROM private.qr_key_install(
    'c0000000-0000-0000-0000-00000000000a', 'register_signing', '20000000-0000-0000-0000-000000000002',
    'EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE', 'PRIVADACAJA2xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
    false, 'platform_admin', 'a0000000-0000-0000-0000-000000000001');
-- Sin rotar, un segundo pedido (dos logins a la vez) no crea otra
INSERT INTO t_keys SELECT 'firma1_otra_vez', key_id FROM private.qr_key_install(
    'c0000000-0000-0000-0000-00000000000a', 'register_signing', '20000000-0000-0000-0000-000000000001',
    'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC', 'PRIVADAFIRMA2xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
    false, 'user', '30000000-0000-0000-0000-000000000001');
-- Formato, quien y caja
SELECT public.t_expect_error($$SELECT * FROM private.qr_key_install('c0000000-0000-0000-0000-00000000000a', 'register_signing',
    '20000000-0000-0000-0000-000000000002', 'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC', 'corta', false,
    'platform_admin', 'a0000000-0000-0000-0000-000000000001')$$, '32 bytes');
SELECT public.t_expect_error($$SELECT * FROM private.qr_key_install('c0000000-0000-0000-0000-00000000000a', 'register_signing',
    '20000000-0000-0000-0000-000000000002', 'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC',
    'PRIVADAFIRMA3xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', false, NULL, NULL)$$, 'Falta quien');
SELECT public.t_expect_error($$SELECT * FROM private.qr_key_install('c0000000-0000-0000-0000-00000000000b', 'register_signing',
    '20000000-0000-0000-0000-000000000002', 'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC',
    'PRIVADAFIRMA3xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', false, 'platform_admin', 'a0000000-0000-0000-0000-000000000002')$$,
    'no esta activa en este club');
SELECT public.t_logout();

DO $$ BEGIN
    ASSERT (SELECT id FROM t_keys WHERE name = 'firma1_otra_vez') = (SELECT id FROM t_keys WHERE name = 'firma1'),
           'Sin rotar devuelve la llave vigente';
    ASSERT (SELECT count(*) FROM public.qr_keys) = 3, 'Tres llaves, no cuatro';
    ASSERT (SELECT count(*) FROM vault.secrets WHERE name LIKE 'onticket_qr_key:%') = 3, 'Tres privadas en Vault';
    ASSERT (SELECT secret FROM vault.secrets WHERE name = 'onticket_qr_key:' || (SELECT id FROM t_keys WHERE name = 'firma1'))
           = 'PRIVADAFIRMA1xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'La privada queda en Vault con el id de la llave';
    -- La privada no aparece en ninguna tabla de Onticket ni en la auditoria
    ASSERT NOT EXISTS (SELECT 1 FROM public.qr_keys k WHERE to_jsonb(k)::text LIKE '%PRIVADA%'), 'Privada en qr_keys';
    ASSERT NOT EXISTS (SELECT 1 FROM public.audit_log a WHERE a.details::text LIKE '%PRIVADA%'), 'Privada en audit_log';
    ASSERT (SELECT count(*) FROM public.audit_log WHERE action = 'qr_key.created') = 3, 'Altas auditadas';
END $$;

-- Rotar la llave de barra: la anterior queda retirada
SELECT public.t_as_service();
INSERT INTO t_keys SELECT 'barra2', key_id FROM private.qr_key_install(
    'c0000000-0000-0000-0000-00000000000a', 'bar_encryption', NULL,
    'DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD', 'PRIVADABARRA2xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
    true, 'platform_admin', 'a0000000-0000-0000-0000-000000000001');
SELECT public.t_logout();
DO $$ BEGIN
    ASSERT NOT (SELECT active FROM public.qr_keys WHERE id = (SELECT id FROM t_keys WHERE name = 'barra1')),
           'La llave anterior queda retirada';
    ASSERT (SELECT retired_at FROM public.qr_keys WHERE id = (SELECT id FROM t_keys WHERE name = 'barra1')) IS NOT NULL,
           'con fecha';
    ASSERT (SELECT active FROM public.qr_keys WHERE id = (SELECT id FROM t_keys WHERE name = 'barra2')), 'La nueva vigente';
    ASSERT (SELECT details ->> 'replaces' FROM public.audit_log WHERE action = 'qr_key.rotated')
           = (SELECT id FROM t_keys WHERE name = 'barra1')::text, 'La rotacion queda auditada con la que reemplaza';
END $$;

-- ---------------------------------------------------------------------
-- Llaves que entrega pos-login
-- ---------------------------------------------------------------------
SELECT public.t_as_service();
DO $$ BEGIN
    -- Juan (cajero, Caja 1): solo la de firma de su caja
    ASSERT (SELECT array_agg(private_key) FROM private.qr_private_keys_for(
                'c0000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-000000000001'))
           = ARRAY['PRIVADAFIRMA1xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'], 'El cajero recibe la firma de su caja y no la de otra';
    -- Pedro (barra): las dos de barra (la retirada hace menos de 48 h tambien)
    ASSERT (SELECT array_agg(private_key ORDER BY private_key) FROM private.qr_private_keys_for(
                'c0000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-000000000003'))
           = ARRAY['PRIVADABARRA1xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'PRIVADABARRA2xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'],
           'La barra recibe las de barra, nunca las de firma';
    -- Maria (cajera sin caja asignada) y el encargado: nada
    ASSERT NOT EXISTS (SELECT 1 FROM private.qr_private_keys_for(
                'c0000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-000000000002')), 'Sin caja, sin llave';
    ASSERT NOT EXISTS (SELECT 1 FROM private.qr_private_keys_for(
                'c0000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-000000000004')), 'El encargado no recibe llaves';
    -- Pedro pidiendo con otro club: nada
    ASSERT NOT EXISTS (SELECT 1 FROM private.qr_private_keys_for(
                'c0000000-0000-0000-0000-00000000000b', '30000000-0000-0000-0000-000000000003')), 'Otro club, nada';
END $$;
SELECT public.t_logout();

-- Retirada hace mas de 48 h: ya no se entrega. Persona inactiva: nada.
ALTER TABLE public.qr_keys DISABLE TRIGGER trg_qr_keys_guard;
UPDATE public.qr_keys SET retired_at = now() - interval '49 hours' WHERE id = (SELECT id FROM t_keys WHERE name = 'barra1');
ALTER TABLE public.qr_keys ENABLE TRIGGER trg_qr_keys_guard;
UPDATE public.users SET active = false WHERE id = '30000000-0000-0000-0000-000000000001';
SELECT public.t_as_service();
DO $$ BEGIN
    ASSERT (SELECT array_agg(private_key) FROM private.qr_private_keys_for(
                'c0000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-000000000003'))
           = ARRAY['PRIVADABARRA2xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'], 'La retirada hace mas de 48 h no se entrega';
    ASSERT NOT EXISTS (SELECT 1 FROM private.qr_private_keys_for(
                'c0000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-000000000001')), 'Inactivo, nada';
END $$;
SELECT public.t_logout();

-- ---------------------------------------------------------------------
-- Intentos de PIN (Pedro)
-- ---------------------------------------------------------------------
SELECT public.t_as_service();
DO $$
DECLARE i integer; v timestamptz;
BEGIN
    -- Cada intento: reservar (antes de comparar el PIN) y registrar el resultado
    FOR i IN 1..4 LOOP
        ASSERT private.pos_login_reserve('30000000-0000-0000-0000-000000000003') IS NULL, 'Reserva concedida';
        v := private.pos_login_attempt('30000000-0000-0000-0000-000000000003', false);
        ASSERT v IS NULL, 'Menos de 5 fallos no bloquea';
    END LOOP;
    ASSERT (SELECT failed_attempts FROM public.users WHERE id = '30000000-0000-0000-0000-000000000003') = 4, 'Cuenta 4';
    -- Un acierto limpia la cuenta
    ASSERT private.pos_login_reserve('30000000-0000-0000-0000-000000000003') IS NULL, 'Quinto intento concedido';
    PERFORM private.pos_login_attempt('30000000-0000-0000-0000-000000000003', true);
    ASSERT (SELECT failed_attempts FROM public.users WHERE id = '30000000-0000-0000-0000-000000000003') = 0, 'Acierto limpia';
    FOR i IN 1..5 LOOP
        PERFORM private.pos_login_reserve('30000000-0000-0000-0000-000000000003');
        v := private.pos_login_attempt('30000000-0000-0000-0000-000000000003', false);
    END LOOP;
    ASSERT v BETWEEN now() + interval '14 minutes' AND now() + interval '16 minutes', '5 fallos seguidos: 15 minutos';
    ASSERT (SELECT locked_until FROM public.users WHERE id = '30000000-0000-0000-0000-000000000003') = v, 'Queda en users';
    ASSERT (SELECT count(*) FROM public.audit_log WHERE action = 'user.locked' AND entity_id = '30000000-0000-0000-0000-000000000003') = 1,
           'El bloqueo queda auditado';
    ASSERT NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'user.locked' AND details::text LIKE '%hash%'),
           'Sin datos del PIN en la auditoria';
    -- Bloqueado: no se concede otro intento y un acierto no lo levanta
    ASSERT private.pos_login_reserve('30000000-0000-0000-0000-000000000003') = v, 'Bloqueado: sin reserva';
    PERFORM private.pos_login_attempt('30000000-0000-0000-0000-000000000003', true);
    ASSERT (SELECT locked_until FROM public.users WHERE id = '30000000-0000-0000-0000-000000000003') = v, 'Un acierto no levanta el bloqueo';
END $$;
SELECT public.t_logout();
-- Bloqueo vencido: el siguiente intento cuenta como el primero
UPDATE public.users SET locked_until = now() - interval '1 minute' WHERE id = '30000000-0000-0000-0000-000000000003';
SELECT public.t_as_service();
DO $$ BEGIN
    ASSERT private.pos_login_reserve('30000000-0000-0000-0000-000000000003') IS NULL, 'Vencido: no sigue bloqueado';
    ASSERT (SELECT failed_attempts FROM public.users WHERE id = '30000000-0000-0000-0000-000000000003') = 1, 'La cuenta vuelve a empezar';
    ASSERT private.pos_login_attempt('30000000-0000-0000-0000-000000000003', false) IS NULL, 'Un fallo no bloquea';
END $$;
SELECT public.t_logout();
-- Cien pedidos a la vez (A1 de la revision de seguridad): cada uno
-- reserva antes de comparar el PIN; solo 5 llegan a comparar, el sexto
-- bloquea y el resto encuentra el bloqueo.
UPDATE public.users SET failed_attempts = 0, locked_until = NULL WHERE id = '30000000-0000-0000-0000-000000000003';
SELECT public.t_as_service();
DO $$
DECLARE i integer; concedidos integer := 0; v timestamptz;
BEGIN
    FOR i IN 1..100 LOOP
        v := private.pos_login_reserve('30000000-0000-0000-0000-000000000003');
        IF v IS NULL THEN concedidos := concedidos + 1; END IF;
    END LOOP;
    ASSERT concedidos = 5, format('Solo 5 comparan el PIN, no %s', concedidos);
    ASSERT (SELECT locked_until FROM public.users WHERE id = '30000000-0000-0000-0000-000000000003') > now() + interval '14 minutes', 'Queda bloqueado';
    ASSERT (SELECT count(*) FROM public.audit_log WHERE action = 'user.locked' AND entity_id = '30000000-0000-0000-0000-000000000003') = 2,
           'El segundo bloqueo tambien se audita';
    -- Los que estaban comparando terminan: no levantan ni alargan el bloqueo
    v := (SELECT locked_until FROM public.users WHERE id = '30000000-0000-0000-0000-000000000003');
    PERFORM private.pos_login_attempt('30000000-0000-0000-0000-000000000003', false);
    PERFORM private.pos_login_attempt('30000000-0000-0000-0000-000000000003', true);
    ASSERT (SELECT locked_until FROM public.users WHERE id = '30000000-0000-0000-0000-000000000003') = v, 'El bloqueo no cambia';
END $$;
SELECT public.t_logout();

-- ---------------------------------------------------------------------
-- Caja desactivada (posnet perdido o robado): su llave se retira sola
-- ---------------------------------------------------------------------
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a1');   -- Ana, desde el panel
UPDATE public.cash_registers SET active = false WHERE id = '20000000-0000-0000-0000-000000000002';
SELECT public.t_logout();
DO $$ BEGIN
    ASSERT NOT EXISTS (SELECT 1 FROM public.qr_keys WHERE cash_register_id = '20000000-0000-0000-0000-000000000002' AND active),
           'La llave de la caja desactivada queda retirada';
    ASSERT (SELECT retired_at FROM public.qr_keys WHERE cash_register_id = '20000000-0000-0000-0000-000000000002')
           IS NOT NULL, 'Con fecha de retiro';
    ASSERT (SELECT count(*) FROM public.audit_log WHERE action = 'qr_key.retired'
             AND details->>'cash_register_id' = '20000000-0000-0000-0000-000000000002') = 1,
           'El retiro queda auditado con quien desactivo la caja';
    ASSERT EXISTS (SELECT 1 FROM public.qr_keys WHERE cash_register_id = '20000000-0000-0000-0000-000000000001' AND active),
           'La llave de la otra caja sigue vigente';
END $$;

-- ---------------------------------------------------------------------
-- Nadie mas las ejecuta
-- ---------------------------------------------------------------------
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a1');   -- Ana, administradora
SELECT public.t_expect_error($$SELECT * FROM private.qr_private_keys_for('c0000000-0000-0000-0000-00000000000a',
    '30000000-0000-0000-0000-000000000003')$$, 'permission denied');
SELECT public.t_expect_error($$SELECT * FROM private.qr_key_install('c0000000-0000-0000-0000-00000000000a', 'bar_encryption',
    NULL, 'EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE', 'PRIVADABARRA3xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', true,
    'platform_admin', 'a0000000-0000-0000-0000-000000000001')$$, 'permission denied');
SELECT public.t_expect_error($$SELECT private.pos_login_attempt('30000000-0000-0000-0000-000000000003', true)$$,
    'permission denied');
SELECT public.t_expect_error($$SELECT private.pos_login_reserve('30000000-0000-0000-0000-000000000003')$$,
    'permission denied');
SELECT public.t_expect_error('SELECT * FROM vault.decrypted_secrets', 'permission denied');
SELECT public.t_logout();
SET LOCAL ROLE service_role;
SELECT public.t_expect_error('SELECT * FROM vault.decrypted_secrets', 'permission denied');
RESET ROLE;
SET LOCAL ROLE anon;
SELECT public.t_expect_error($$SELECT private.pos_login_attempt('30000000-0000-0000-0000-000000000003', true)$$,
    'permission denied');
RESET ROLE;

ROLLBACK;
