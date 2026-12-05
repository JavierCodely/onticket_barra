-- =====================================================================
-- ONTICKET - 32: SOLO EL ADMINISTRADOR CONECTA MERCADO PAGO
-- Requiere: 01 a 31.
--
-- Revision de seguridad del 2026-11-17 (hallazgo M3): un encargado podia
-- reemplazar la cuenta de Mercado Pago del club por la suya en plena noche
-- y los QR siguientes le cobraban a el. Decidido por el duenio del
-- proyecto (2026-11-17): conectar, reemplazar y desconectar la cuenta lo
-- hace SOLO el administrador de plataforma que creo el club. El encargado
-- ve el estado y sigue pudiendo verificar la caja de Mercado Pago.
--
-- La Edge Function mp-cuenta ya lo controla (403); esto lo repite en la
-- base (regla 3): las dos funciones de Vault rechazan a cualquier otro
-- actor aunque se las llame directo como service_role.
-- =====================================================================
BEGIN;

CREATE OR REPLACE FUNCTION private.mp_account_require_admin(p_club_id uuid, p_actor_type text, p_actor_id uuid)
RETURNS void
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
BEGIN
    IF p_actor_type IS DISTINCT FROM 'platform_admin' OR NOT EXISTS (
        SELECT 1
          FROM public.clubs c
          JOIN public.platform_admins pa ON pa.id = c.created_by_admin_id
         WHERE c.id = p_club_id AND c.deleted_at IS NULL
           AND pa.id = p_actor_id AND pa.active AND pa.deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'Solo el administrador del club conecta o desconecta la cuenta de Mercado Pago'
            USING ERRCODE = 'check_violation';
    END IF;
END;
$$;
COMMENT ON FUNCTION private.mp_account_require_admin(uuid, text, uuid) IS
    'Corta si quien conecta o desconecta la cuenta de Mercado Pago no es el administrador de plataforma que creo el club (archivo 32).';

-- Mismas funciones que el archivo 29, con el control al principio.
CREATE OR REPLACE FUNCTION private.mp_account_install(
    p_club_id        uuid,
    p_collector_id   text,
    p_nickname       text,
    p_live_mode      boolean,
    p_access_token   text,
    p_webhook_secret text,
    p_actor_type     text,
    p_actor_id       uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_old uuid;
    v_new uuid;
BEGIN
    PERFORM private.mp_account_require_admin(p_club_id, p_actor_type, p_actor_id);
    IF NOT EXISTS (SELECT 1 FROM public.clubs c WHERE c.id = p_club_id AND c.deleted_at IS NULL) THEN
        RAISE EXCEPTION 'El club no existe' USING ERRCODE = 'check_violation';
    END IF;
    IF p_access_token IS NULL OR p_access_token !~ '^(APP_USR|TEST)-[A-Za-z0-9_-]{20,250}$' THEN
        RAISE EXCEPTION 'Access Token con formato invalido' USING ERRCODE = 'check_violation';
    END IF;
    -- Las credenciales de prueba nuevas tambien empiezan con APP_USR-: el
    -- modo lo marca quien conecta. Solo un token TEST- (formato viejo) es
    -- siempre de prueba.
    IF p_live_mode AND p_access_token LIKE 'TEST-%' THEN
        RAISE EXCEPTION 'Un Access Token TEST- es de prueba: no se guarda como produccion' USING ERRCODE = 'check_violation';
    END IF;
    IF p_webhook_secret IS NULL OR p_webhook_secret !~ '^[A-Za-z0-9_-]{16,200}$' THEN
        RAISE EXCEPTION 'Clave del webhook con formato invalido' USING ERRCODE = 'check_violation';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended('mp_account:' || p_club_id::text, 0));

    SELECT a.id INTO v_old FROM public.mp_accounts a WHERE a.club_id = p_club_id AND a.active;
    IF v_old IS NOT NULL THEN
        UPDATE public.mp_accounts SET active = false, retired_at = now() WHERE id = v_old;
        DELETE FROM vault.secrets s
         WHERE s.name IN ('onticket_mp_token:' || v_old::text, 'onticket_mp_webhook:' || v_old::text);
    END IF;

    INSERT INTO public.mp_accounts (club_id, collector_id, nickname, live_mode, connected_by_type, connected_by_id)
    VALUES (p_club_id, p_collector_id, NULLIF(left(btrim(p_nickname), 120), ''), p_live_mode, p_actor_type, p_actor_id)
    RETURNING id INTO v_new;

    PERFORM vault.create_secret(p_access_token,   'onticket_mp_token:'   || v_new::text,
                                'Access Token de Mercado Pago de un club de Onticket');
    PERFORM vault.create_secret(p_webhook_secret, 'onticket_mp_webhook:' || v_new::text,
                                'Clave secreta del webhook de Mercado Pago de un club de Onticket');

    INSERT INTO public.audit_log (club_id, actor_type, actor_id, action, entity_type, entity_id, details)
    VALUES (p_club_id, p_actor_type, p_actor_id, 'mp_account.connected', 'mp_account', v_new,
            jsonb_build_object('collector_id', p_collector_id, 'nickname', p_nickname,
                               'live_mode', p_live_mode, 'replaces', v_old));
    RETURN v_new;
END;
$$;

CREATE OR REPLACE FUNCTION private.mp_account_disconnect(p_club_id uuid, p_actor_type text, p_actor_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_old uuid;
BEGIN
    PERFORM private.mp_account_require_admin(p_club_id, p_actor_type, p_actor_id);
    PERFORM pg_advisory_xact_lock(hashtextextended('mp_account:' || p_club_id::text, 0));
    SELECT a.id INTO v_old FROM public.mp_accounts a WHERE a.club_id = p_club_id AND a.active;
    IF v_old IS NULL THEN
        RETURN false;
    END IF;
    UPDATE public.mp_accounts SET active = false, retired_at = now() WHERE id = v_old;
    DELETE FROM vault.secrets s
     WHERE s.name IN ('onticket_mp_token:' || v_old::text, 'onticket_mp_webhook:' || v_old::text);
    INSERT INTO public.audit_log (club_id, actor_type, actor_id, action, entity_type, entity_id, details)
    VALUES (p_club_id, p_actor_type, p_actor_id, 'mp_account.disconnected', 'mp_account', v_old, '{}'::jsonb);
    RETURN true;
END;
$$;

REVOKE EXECUTE ON FUNCTION private.mp_account_require_admin(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.mp_account_install(uuid, text, text, boolean, text, text, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.mp_account_disconnect(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.mp_account_require_admin(uuid, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION private.mp_account_install(uuid, text, text, boolean, text, text, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION private.mp_account_disconnect(uuid, text, uuid) TO service_role;

COMMIT;
