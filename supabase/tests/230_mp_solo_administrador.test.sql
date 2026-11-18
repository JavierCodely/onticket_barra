-- PRUEBA 230: solo el administrador conecta Mercado Pago (archivo 32;
-- revision de seguridad M3, decidido por el duenio del proyecto el 2026-11-17).
--   * El administrador que creo el club conecta, reemplaza y desconecta.
--   * Un encargado del club, otro administrador o un actor vacio no, aunque
--     la funcion se llame como service_role; la cuenta del club no cambia.
--   * Un administrador inactivo tampoco.
--   * Solo service_role ejecuta el control.
BEGIN;
\ir fixture.sql

SELECT public.t_as_service();
DO $$
DECLARE
    v_tok text := 'APP_USR-1111111111111111-111111-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-123';
    v_cuenta uuid;
BEGIN
    -- Ana creo el Club A: conecta, y reemplaza su propia cuenta
    PERFORM private.mp_account_install('c0000000-0000-0000-0000-00000000000a', '111', 'Primera', true,
        v_tok, 'secretowebhook1234567890', 'platform_admin', 'a0000000-0000-0000-0000-000000000001');
    v_cuenta := private.mp_account_install('c0000000-0000-0000-0000-00000000000a', '123456', 'Club A', true,
        v_tok, 'secretowebhook1234567890', 'platform_admin', 'a0000000-0000-0000-0000-000000000001');

    -- El encargado del Club A no conecta ni desconecta
    PERFORM public.t_expect_error(format($q$
        SELECT private.mp_account_install('c0000000-0000-0000-0000-00000000000a', '999', 'del encargado', true,
            %L, 'secretoencargado1234567', 'user', '30000000-0000-0000-0000-000000000004') $q$, v_tok),
        'Solo el administrador');
    PERFORM public.t_expect_error($q$
        SELECT private.mp_account_disconnect('c0000000-0000-0000-0000-00000000000a', 'user',
            '30000000-0000-0000-0000-000000000004') $q$, 'Solo el administrador');
    -- Luis es administrador, pero de otro club
    PERFORM public.t_expect_error(format($q$
        SELECT private.mp_account_install('c0000000-0000-0000-0000-00000000000a', '999', 'de Luis', true,
            %L, 'secretoluis12345678901', 'platform_admin', 'a0000000-0000-0000-0000-000000000002') $q$, v_tok),
        'Solo el administrador');
    -- Actor vacio
    PERFORM public.t_expect_error(format($q$
        SELECT private.mp_account_install('c0000000-0000-0000-0000-00000000000a', '999', 'x', true,
            %L, 'secretoxxxxxxxxxxxxxxx', NULL, NULL) $q$, v_tok),
        'Solo el administrador');

    ASSERT (SELECT a.id FROM public.mp_accounts a
             WHERE a.club_id = 'c0000000-0000-0000-0000-00000000000a' AND a.active) = v_cuenta,
           'La cuenta del club no cambio';
    ASSERT (SELECT a.collector_id FROM public.mp_accounts a
             WHERE a.club_id = 'c0000000-0000-0000-0000-00000000000a' AND a.active) = '123456',
           'Sigue cobrando a la cuenta que conecto el administrador';

    -- Un administrador desactivado tampoco
    UPDATE public.platform_admins SET active = false WHERE id = 'a0000000-0000-0000-0000-000000000001';
    PERFORM public.t_expect_error($q$
        SELECT private.mp_account_disconnect('c0000000-0000-0000-0000-00000000000a', 'platform_admin',
            'a0000000-0000-0000-0000-000000000001') $q$, 'Solo el administrador');
    UPDATE public.platform_admins SET active = true WHERE id = 'a0000000-0000-0000-0000-000000000001';

    -- El administrador del club si desconecta
    ASSERT private.mp_account_disconnect('c0000000-0000-0000-0000-00000000000a', 'platform_admin',
        'a0000000-0000-0000-0000-000000000001'), 'El administrador desconecta';
    ASSERT NOT EXISTS (SELECT 1 FROM public.mp_accounts a
                        WHERE a.club_id = 'c0000000-0000-0000-0000-00000000000a' AND a.active),
           'Sin cuenta activa';
END $$;
SELECT public.t_logout();

-- Nadie mas ejecuta el control
SELECT public.t_login_as('aaaaaaaa-0000-0000-0000-0000000000a1');
DO $$ BEGIN
    ASSERT public.t_sqlstate($q$ SELECT private.mp_account_require_admin('c0000000-0000-0000-0000-00000000000a',
        'platform_admin', 'a0000000-0000-0000-0000-000000000001') $q$) = '42501', 'El panel no ejecuta el control';
END $$;
SELECT public.t_logout();

ROLLBACK;
