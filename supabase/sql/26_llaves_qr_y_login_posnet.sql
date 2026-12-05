-- =====================================================================
-- ONTICKET - 26: LLAVES DEL QR EN VAULT E INTENTOS DE PIN
-- Requiere: 01 a 25 y la extension Vault de Supabase (viene activa).
--
-- Funciones que usan las Edge Functions pos-login y qr-keys. Las llaman
-- por conexion directa a Postgres (SUPABASE_DB_URL) con
-- SET LOCAL ROLE service_role: el esquema private no esta en la Data API.
-- Ninguna la ejecuta el panel ni anon.
--
-- A) private.qr_key_install: guarda una llave del QR. La publica va a
--    public.qr_keys; la PRIVADA a Supabase Vault (cifrada en reposo),
--    nunca a una tabla de Onticket (regla 45). Sin p_rotate, si ya hay
--    una vigente para ese lugar no hace nada y devuelve la existente
--    (dos logins a la vez no crean dos llaves). Con p_rotate retira la
--    vigente y guarda la nueva. Audita sin la llave privada.
-- B) private.qr_private_keys_for: las privadas que pos-login entrega a
--    quien inicia sesion: al cajero (y Caja RRPP) la de firma de SU caja;
--    al bartender las de cifrado de barra del club vigentes o retiradas
--    hace menos de 48 h (para leer tickets ya impresos, regla 46).
-- C) private.pos_login_reserve y private.pos_login_attempt: intentos de
--    PIN. El intento se RESERVA antes de comparar el PIN (cuenta como
--    fallo hasta que acierte): asi cien pedidos a la vez no pasan todos
--    el control. 5 fallos seguidos -> bloqueo de 15 minutos (seccion 3).
-- D) private.qr_keys_retire_on_register_off: al desactivar o dar de baja
--    una caja se retira su llave de firma (posnet perdido o robado).
--
-- SECURITY DEFINER en A y B: leen y escriben Vault, que service_role no
-- toca. Es el tercer caso aceptado (ademas de los de la seccion 6 de
-- CLAUDE.md): acceso a un secreto de Vault, solo para service_role.
-- =====================================================================
BEGIN;

-- ---------------------------------------------------------------------
-- A) Instalar una llave
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.qr_key_install(
    p_club_id          uuid,
    p_purpose          text,
    p_cash_register_id uuid,
    p_public_key       text,
    p_private_key      text,
    p_rotate           boolean,
    p_actor_type       text,
    p_actor_id         uuid
)
RETURNS TABLE (key_id uuid, created boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_existing uuid;
    v_new      uuid;
BEGIN
    IF p_private_key IS NULL OR p_private_key !~ '^[A-Za-z0-9_-]{43}$' THEN
        RAISE EXCEPTION 'La llave privada debe ser de 32 bytes en base64url' USING ERRCODE = 'check_violation';
    END IF;
    IF p_actor_type IS NULL OR p_actor_id IS NULL THEN
        RAISE EXCEPTION 'Falta quien instala la llave' USING ERRCODE = 'check_violation';
    END IF;
    IF p_purpose = 'register_signing' AND NOT EXISTS (
           SELECT 1 FROM public.cash_registers r
            WHERE r.id = p_cash_register_id AND r.club_id = p_club_id
              AND r.active AND r.deleted_at IS NULL) THEN
        RAISE EXCEPTION 'La caja no esta activa en este club' USING ERRCODE = 'check_violation';
    END IF;

    -- Un lugar (caja o barra del club) se procesa de a uno.
    PERFORM pg_advisory_xact_lock(hashtextextended(
        'qr_key:' || p_club_id::text || ':' || p_purpose || ':' || coalesce(p_cash_register_id::text, ''), 0));

    SELECT k.id INTO v_existing
      FROM public.qr_keys k
     WHERE k.club_id = p_club_id AND k.purpose = p_purpose AND k.active
       AND k.cash_register_id IS NOT DISTINCT FROM p_cash_register_id;

    IF v_existing IS NOT NULL AND NOT p_rotate THEN
        RETURN QUERY SELECT v_existing, false;
        RETURN;
    END IF;

    IF v_existing IS NOT NULL THEN
        UPDATE public.qr_keys SET active = false, retired_at = now() WHERE id = v_existing;
    END IF;

    INSERT INTO public.qr_keys (club_id, purpose, cash_register_id, algorithm, public_key)
    VALUES (p_club_id, p_purpose, p_cash_register_id,
            CASE p_purpose WHEN 'register_signing' THEN 'Ed25519' ELSE 'X25519' END,
            p_public_key)
    RETURNING id INTO v_new;

    PERFORM vault.create_secret(p_private_key, 'onticket_qr_key:' || v_new::text,
                                'Llave privada del QR de Onticket');

    INSERT INTO public.audit_log (club_id, actor_type, actor_id, action, entity_type, entity_id, details)
    VALUES (p_club_id, p_actor_type, p_actor_id,
            CASE WHEN v_existing IS NULL THEN 'qr_key.created' ELSE 'qr_key.rotated' END,
            'qr_key', v_new,
            jsonb_build_object('purpose', p_purpose, 'cash_register_id', p_cash_register_id,
                               'public_key', p_public_key, 'replaces', v_existing));

    RETURN QUERY SELECT v_new, true;
END;
$$;
COMMENT ON FUNCTION private.qr_key_install(uuid, text, uuid, text, text, boolean, text, uuid) IS
    'Guarda una llave del QR: publica en qr_keys, privada en Vault. Solo service_role.';

-- ---------------------------------------------------------------------
-- B) Llaves privadas para quien inicia sesion
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.qr_private_keys_for(p_club_id uuid, p_user_id uuid)
RETURNS TABLE (
    key_id           uuid,
    purpose          text,
    algorithm        text,
    cash_register_id uuid,
    private_key      text,
    active           boolean,
    retired_at       timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH u AS (
        SELECT u.id, u.role
          FROM public.users u
         WHERE u.id = p_user_id AND u.club_id = p_club_id
           AND u.active AND u.deleted_at IS NULL
    )
    SELECT k.id, k.purpose, k.algorithm, k.cash_register_id, s.decrypted_secret, k.active, k.retired_at
      FROM u
      JOIN public.staff_assignments a ON a.user_id = u.id AND a.club_id = p_club_id
      JOIN public.qr_keys k ON k.club_id = p_club_id AND k.purpose = 'register_signing'
                           AND k.cash_register_id = a.cash_register_id AND k.active
      JOIN vault.decrypted_secrets s ON s.name = 'onticket_qr_key:' || k.id::text
     WHERE u.role IN ('cashier', 'cashier_rrpp')
    UNION ALL
    SELECT k.id, k.purpose, k.algorithm, k.cash_register_id, s.decrypted_secret, k.active, k.retired_at
      FROM u
      JOIN public.qr_keys k ON k.club_id = p_club_id AND k.purpose = 'bar_encryption'
                           AND (k.active OR k.retired_at > now() - interval '48 hours')
      JOIN vault.decrypted_secrets s ON s.name = 'onticket_qr_key:' || k.id::text
     WHERE u.role = 'bartender';
$$;
COMMENT ON FUNCTION private.qr_private_keys_for(uuid, uuid) IS
    'Llaves privadas del QR que corresponden a una persona del posnet o de la barra. Solo service_role (pos-login).';

-- ---------------------------------------------------------------------
-- C) Intento de PIN
-- ---------------------------------------------------------------------
-- Reserva un intento ANTES de comparar el PIN. Devuelve el bloqueo vigente
-- (NULL = puede comparar). Es una sola sentencia UPDATE: los pedidos del
-- mismo usuario se ordenan por la fila y como mucho 5 llegan a comparar.
CREATE OR REPLACE FUNCTION private.pos_login_reserve(p_user_id uuid)
RETURNS timestamptz
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    c_max_fallos CONSTANT integer  := 5;
    c_bloqueo    CONSTANT interval := interval '15 minutes';
    v_club     uuid;
    v_fallos   integer;
    v_locked   timestamptz;
BEGIN
    -- Un bloqueo vencido arranca la cuenta de nuevo.
    UPDATE public.users u
       SET failed_attempts = CASE WHEN u.locked_until IS NOT NULL THEN 1 ELSE u.failed_attempts + 1 END,
           locked_until    = NULL
     WHERE u.id = p_user_id AND (u.locked_until IS NULL OR u.locked_until <= now())
    RETURNING u.club_id, u.failed_attempts INTO v_club, v_fallos;

    IF NOT FOUND THEN
        SELECT u.locked_until INTO v_locked FROM public.users u WHERE u.id = p_user_id;
        RETURN v_locked;
    END IF;

    -- Ya hubo 5 intentos sin acertar (en curso o fallados): bloquear.
    IF v_fallos > c_max_fallos THEN
        UPDATE public.users
           SET failed_attempts = 0, locked_until = now() + c_bloqueo
         WHERE id = p_user_id
        RETURNING locked_until INTO v_locked;
        INSERT INTO public.audit_log (club_id, actor_type, actor_id, action, entity_type, entity_id, details)
        VALUES (v_club, 'user', p_user_id, 'user.locked', 'user', p_user_id,
                jsonb_build_object('locked_until', v_locked, 'failed_attempts', c_max_fallos));
        RETURN v_locked;
    END IF;
    RETURN NULL;
END;
$$;
COMMENT ON FUNCTION private.pos_login_reserve(uuid) IS
    'Reserva un intento de PIN antes de compararlo; devuelve el bloqueo vigente. Solo service_role (pos-login).';

-- Resultado de un intento ya reservado. Devuelve el bloqueo vigente
-- (NULL = no bloqueado). El fallo ya se conto al reservar.
CREATE OR REPLACE FUNCTION private.pos_login_attempt(p_user_id uuid, p_success boolean)
RETURNS timestamptz
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    c_max_fallos CONSTANT integer  := 5;
    c_bloqueo    CONSTANT interval := interval '15 minutes';
    v_club     uuid;
    v_locked   timestamptz;
    v_fallos   integer;
BEGIN
    IF p_success THEN
        -- Un acierto limpia la cuenta, pero no levanta un bloqueo que otro
        -- pedido puso mientras tanto.
        UPDATE public.users
           SET failed_attempts = 0
         WHERE id = p_user_id AND (locked_until IS NULL OR locked_until <= now());
        RETURN NULL;
    END IF;

    SELECT u.club_id, u.failed_attempts, u.locked_until INTO v_club, v_fallos, v_locked
      FROM public.users u WHERE u.id = p_user_id FOR UPDATE;
    IF v_locked IS NOT NULL AND v_locked > now() THEN
        RETURN v_locked;
    END IF;

    IF v_fallos >= c_max_fallos THEN
        UPDATE public.users
           SET failed_attempts = 0, locked_until = now() + c_bloqueo
         WHERE id = p_user_id
        RETURNING locked_until INTO v_locked;
        INSERT INTO public.audit_log (club_id, actor_type, actor_id, action, entity_type, entity_id, details)
        VALUES (v_club, 'user', p_user_id, 'user.locked', 'user', p_user_id,
                jsonb_build_object('locked_until', v_locked, 'failed_attempts', c_max_fallos));
        RETURN v_locked;
    END IF;
    RETURN NULL;
END;
$$;
COMMENT ON FUNCTION private.pos_login_attempt(uuid, boolean) IS
    'Resultado de un intento de PIN reservado: 5 fallos seguidos bloquean 15 minutos. Solo service_role (pos-login).';

-- ---------------------------------------------------------------------
-- D) Caja desactivada o dada de baja: se retira su llave de firma
-- ---------------------------------------------------------------------
-- SECURITY DEFINER: lo dispara el panel (authenticated), que no puede
-- escribir qr_keys (caso 1 de la seccion 6 de CLAUDE.md).
CREATE OR REPLACE FUNCTION private.qr_keys_retire_on_register_off()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    k record;
BEGIN
    IF (NEW.active AND NEW.deleted_at IS NULL) OR NOT (OLD.active AND OLD.deleted_at IS NULL) THEN
        RETURN NULL;
    END IF;
    FOR k IN
        UPDATE public.qr_keys q SET active = false, retired_at = now()
         WHERE q.club_id = NEW.club_id AND q.cash_register_id = NEW.id AND q.active
        RETURNING q.id
    LOOP
        INSERT INTO public.audit_log (club_id, actor_type, actor_id, action, entity_type, entity_id, details)
        SELECT NEW.club_id, a.actor_type, a.actor_id, 'qr_key.retired', 'qr_key', k.id,
               jsonb_build_object('cash_register_id', NEW.id, 'reason', 'register_inactive')
          FROM private.current_actor() a;
    END LOOP;
    RETURN NULL;
END;
$$;
COMMENT ON FUNCTION private.qr_keys_retire_on_register_off() IS
    'Al desactivar o dar de baja una caja, retira su llave de firma del QR.';
CREATE TRIGGER trg_cash_registers_retire_qr_key
    AFTER UPDATE OF active, deleted_at ON public.cash_registers
    FOR EACH ROW EXECUTE FUNCTION private.qr_keys_retire_on_register_off();


-- ---------------------------------------------------------------------
-- Seguridad: solo service_role
-- ---------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION private.qr_key_install(uuid, text, uuid, text, text, boolean, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.qr_private_keys_for(uuid, uuid)                             FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.pos_login_attempt(uuid, boolean)                            FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.pos_login_reserve(uuid)                                     FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.qr_keys_retire_on_register_off()                            FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.qr_key_install(uuid, text, uuid, text, text, boolean, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION private.qr_private_keys_for(uuid, uuid)                             TO service_role;
GRANT EXECUTE ON FUNCTION private.pos_login_attempt(uuid, boolean)                            TO service_role;
GRANT EXECUTE ON FUNCTION private.pos_login_reserve(uuid)                                     TO service_role;
GRANT EXECUTE ON FUNCTION private.qr_keys_retire_on_register_off()                            TO service_role;

COMMIT;
