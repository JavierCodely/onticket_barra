-- =====================================================================
-- ONTICKET - 29: CAJA ONLINE (cobro con QR de Mercado Pago en la barra)
-- Requiere: 01 a 28
--
-- Decidido por el duenio del proyecto el 2026-11-17 (CLAUDE.md, reglas 48
-- a 56):
--   * cashier_online es un rol nuevo: vende como el cajero, pero en vez de
--     imprimir un ticket cobra con un QR de Mercado Pago (Argentina, ARS)
--     en la misma barra y entrega en el momento. Entra con email y
--     contrasena (Supabase Auth), en el modo "Caja online" del login. NO
--     ve el panel: visible_club_ids() y current_actor() solo cuentan
--     club_admin.
--   * Pago mixto: Mercado Pago + efectivo. El QR se genera por la parte
--     de Mercado Pago; el efectivo lo cobra quien esta en la caja.
--   * El aparato manda SOLO productos, cantidades y cuanto se paga en
--     efectivo. Precio (el de la barra si hay), promocion vigente,
--     impuestos (una vez por carrito, regla 21 a 23) y costo los calcula
--     la base al crear el cobro (private.online_quote / online_taxes) y
--     quedan congelados en online_charges.
--   * La venta la crea la base cuando Mercado Pago confirma el pago
--     (private.online_charge_settle, llamada por la Edge Function despues
--     de LEER la orden en la API de Mercado Pago): sales, sale_items,
--     sale_payments, sale_taxes y el retiro (sale_status_events) en una
--     sola transaccion. El id del cobro es el id de la venta: aplicar dos
--     veces el mismo pago no duplica nada.
--   * La plata recibida no se pierde: si Mercado Pago confirma un cobro
--     que ya estaba cancelado o vencido (carrera), la venta se crea igual y
--     queda marcada (late_payment). Si el monto no coincide, NO se crea la
--     venta y queda en v_online_charge_issues.
--   * La cuenta de Mercado Pago es por club (mp_accounts). El Access Token
--     y la clave secreta del webhook viven en Supabase Vault; la tabla
--     guarda solo el usuario de MP (collector_id), su nombre y si es de
--     prueba o produccion. Cada caja online se vincula a su caja de
--     Mercado Pago con cash_registers.mp_external_pos_id.
--   * "Mercado Pago" es un metodo de pago nuevo, igual en todos los clubs
--     (regla 23 bis): los impuestos pueden dispararse con el.
-- =====================================================================
BEGIN;

-- =====================================================================
-- A) USERS: rol cashier_online con login de Supabase Auth (email)
-- =====================================================================
ALTER TABLE public.users DROP CONSTRAINT users_role_check;
ALTER TABLE public.users ADD CONSTRAINT users_role_check
    CHECK (role IN ('club_admin', 'cashier', 'cashier_rrpp', 'cashier_online', 'bartender'));
ALTER TABLE public.users DROP CONSTRAINT users_login_check;
ALTER TABLE public.users ADD CONSTRAINT users_login_check CHECK (
    (role = 'club_admin' AND email IS NOT NULL)
    OR
    (role = 'cashier_online' AND email IS NOT NULL AND username IS NULL AND pin_hash IS NULL)
    OR
    (role IN ('cashier', 'cashier_rrpp', 'bartender') AND username IS NOT NULL AND pin_hash IS NOT NULL)
);
COMMENT ON COLUMN public.users.role IS
    'club_admin (panel), cashier, cashier_rrpp, bartender (usuario + PIN) o cashier_online (Caja online: email, cobra con QR de Mercado Pago).';

-- El rol de una Caja online no cambia (ni nadie pasa a serlo): su login
-- es otro (email, no PIN). Para otro rol se crea otra persona.
CREATE OR REPLACE FUNCTION private.users_online_role_fixed()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF (OLD.role = 'cashier_online') <> (NEW.role = 'cashier_online') THEN
        RAISE EXCEPTION 'El rol de una Caja online no cambia' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER trg_users_online_role_fixed
    BEFORE UPDATE OF role ON public.users
    FOR EACH ROW EXECUTE FUNCTION private.users_online_role_fixed();

-- Asignacion: la Caja online va a una caja activa, como el cajero
-- (reemplaza la funcion del archivo 24).
CREATE OR REPLACE FUNCTION private.staff_assignment_check()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_role text;
BEGIN
    SELECT u.role INTO v_role
      FROM public.users u
     WHERE u.id = NEW.user_id AND u.club_id = NEW.club_id AND u.deleted_at IS NULL;

    IF v_role IS NULL THEN
        RAISE EXCEPTION 'La persona no existe en este club' USING ERRCODE = 'check_violation';
    END IF;

    IF v_role IN ('cashier', 'cashier_rrpp', 'cashier_online') THEN
        IF NEW.cash_register_id IS NULL THEN
            RAISE EXCEPTION 'A un cajero se le asigna una caja' USING ERRCODE = 'check_violation';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.cash_registers r
                        WHERE r.id = NEW.cash_register_id AND r.club_id = NEW.club_id
                          AND r.active AND r.deleted_at IS NULL) THEN
            RAISE EXCEPTION 'La caja no esta activa' USING ERRCODE = 'check_violation';
        END IF;
    ELSIF v_role = 'bartender' THEN
        IF NEW.location_id IS NULL THEN
            RAISE EXCEPTION 'A la barra se le asigna una barra' USING ERRCODE = 'check_violation';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.inventory_locations l
                        WHERE l.id = NEW.location_id AND l.club_id = NEW.club_id
                          AND l.kind = 'bar' AND l.active AND l.deleted_at IS NULL) THEN
            RAISE EXCEPTION 'La ubicacion no es una barra activa' USING ERRCODE = 'check_violation';
        END IF;
    ELSE
        RAISE EXCEPTION 'El encargado no se asigna a una caja ni a una barra' USING ERRCODE = 'check_violation';
    END IF;

    RETURN NEW;
END;
$$;


-- =====================================================================
-- B) METODO DE PAGO: Mercado Pago (comun a todos los clubs)
-- =====================================================================
INSERT INTO public.payment_methods (code, label, sort_order, active)
VALUES ('mercadopago', 'Mercado Pago', 4, true)
ON CONFLICT (code) DO UPDATE SET label = EXCLUDED.label, sort_order = EXCLUDED.sort_order, active = true;


-- =====================================================================
-- C) CAJAS: su caja de Mercado Pago (external_id del POS en MP)
-- =====================================================================
ALTER TABLE public.cash_registers ADD COLUMN mp_external_pos_id text;
ALTER TABLE public.cash_registers ADD CONSTRAINT cash_registers_mp_pos_format
    CHECK (mp_external_pos_id IS NULL OR mp_external_pos_id ~ '^[A-Za-z0-9]{1,40}$');
COMMENT ON COLUMN public.cash_registers.mp_external_pos_id IS
    'external_id de la caja (POS) en Mercado Pago. Lo necesita la Caja online para generar el QR.';
CREATE UNIQUE INDEX uq_cash_registers_club_mp_pos
    ON public.cash_registers (club_id, mp_external_pos_id)
    WHERE mp_external_pos_id IS NOT NULL AND deleted_at IS NULL;

GRANT INSERT (mp_external_pos_id), UPDATE (mp_external_pos_id) ON public.cash_registers TO authenticated;


-- =====================================================================
-- D) CUENTA DE MERCADO PAGO POR CLUB (secretos en Vault)
-- =====================================================================
CREATE TABLE public.mp_accounts (
    id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    club_id            uuid        NOT NULL REFERENCES public.clubs (id),
    collector_id       text        NOT NULL,      -- usuario de Mercado Pago (GET /users/me -> id)
    nickname           text,
    live_mode          boolean     NOT NULL,      -- false: credenciales de prueba
    active             boolean     NOT NULL DEFAULT true,
    connected_by_type  text        NOT NULL,
    connected_by_id    uuid        NOT NULL,
    connected_at       timestamptz NOT NULL DEFAULT now(),
    retired_at         timestamptz,
    CONSTRAINT mp_accounts_collector_format CHECK (collector_id ~ '^[0-9]{1,20}$'),
    CONSTRAINT mp_accounts_nickname_check   CHECK (nickname IS NULL OR length(nickname) <= 120),
    CONSTRAINT mp_accounts_actor_check      CHECK (connected_by_type IN ('platform_admin', 'user')),
    CONSTRAINT mp_accounts_retired_check    CHECK (active = (retired_at IS NULL)),
    CONSTRAINT mp_accounts_id_club_unique   UNIQUE (id, club_id)
);
COMMENT ON TABLE public.mp_accounts IS
    'Cuenta de Mercado Pago de cada club (una activa). El Access Token y la clave del webhook estan en Supabase Vault, nunca aca.';
CREATE INDEX idx_mp_accounts_club ON public.mp_accounts (club_id);
CREATE UNIQUE INDEX uq_mp_accounts_one_active ON public.mp_accounts (club_id) WHERE active;

-- Una cuenta solo se retira (active -> false); nada mas cambia ni se borra.
CREATE OR REPLACE FUNCTION private.mp_account_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Las cuentas de Mercado Pago no se borran: se desconectan' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT OLD.active OR NEW.active
       OR (to_jsonb(NEW) - 'active' - 'retired_at') <> (to_jsonb(OLD) - 'active' - 'retired_at') THEN
        RAISE EXCEPTION 'Una cuenta de Mercado Pago solo se desconecta' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER trg_mp_accounts_guard
    BEFORE UPDATE OR DELETE ON public.mp_accounts
    FOR EACH ROW EXECUTE FUNCTION private.mp_account_guard();


-- Conectar (o reemplazar) la cuenta de un club. Los secretos van a Vault
-- con el id de la cuenta; los de la cuenta anterior se borran. Audita sin
-- secretos. Solo service_role (Edge Function mp-cuenta, que valida el
-- token contra Mercado Pago antes de llamar).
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
COMMENT ON FUNCTION private.mp_account_install(uuid, text, text, boolean, text, text, text, uuid) IS
    'Conecta la cuenta de Mercado Pago de un club: datos publicos a mp_accounts, secretos a Vault. Solo service_role.';

CREATE OR REPLACE FUNCTION private.mp_account_disconnect(p_club_id uuid, p_actor_type text, p_actor_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_old uuid;
BEGIN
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
COMMENT ON FUNCTION private.mp_account_disconnect(uuid, text, uuid) IS
    'Desconecta la cuenta de Mercado Pago del club y borra sus secretos de Vault. Solo service_role.';

-- Credenciales de la cuenta activa del club, para hablar con Mercado Pago.
CREATE OR REPLACE FUNCTION private.mp_credentials_for(p_club_id uuid)
RETURNS TABLE (account_id uuid, collector_id text, live_mode boolean, access_token text, webhook_secret text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT a.id, a.collector_id, a.live_mode, t.decrypted_secret, w.decrypted_secret
      FROM public.mp_accounts a
      JOIN vault.decrypted_secrets t ON t.name = 'onticket_mp_token:'   || a.id::text
      JOIN vault.decrypted_secrets w ON w.name = 'onticket_mp_webhook:' || a.id::text
     WHERE a.club_id = p_club_id AND a.active;
$$;
COMMENT ON FUNCTION private.mp_credentials_for(uuid) IS
    'Access Token y clave del webhook de la cuenta activa del club. Solo service_role.';


-- =====================================================================
-- E) QUIEN ESTA EN LA CAJA ONLINE (por su usuario de Supabase Auth)
-- =====================================================================
CREATE OR REPLACE FUNCTION private.online_cashier(p_auth_user_id uuid)
RETURNS TABLE (
    user_id            uuid,
    club_id            uuid,
    full_name          text,
    club_name          text,
    cash_register_id   uuid,
    cash_register_name text,
    location_id        uuid,
    location_name      text,
    mp_external_pos_id text
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT u.id, u.club_id, u.full_name, c.name, r.id, r.name, l.id, l.name, r.mp_external_pos_id
      FROM public.users u
      JOIN public.clubs c              ON c.id = u.club_id AND c.deleted_at IS NULL
      JOIN public.staff_assignments a  ON a.user_id = u.id AND a.club_id = u.club_id
      JOIN public.cash_registers r     ON r.id = a.cash_register_id AND r.club_id = u.club_id
                                      AND r.active AND r.deleted_at IS NULL
      JOIN public.inventory_locations l ON l.id = r.inventory_location_id AND l.club_id = u.club_id
     WHERE u.auth_user_id = p_auth_user_id
       AND u.role = 'cashier_online'
       AND u.active
       AND u.deleted_at IS NULL;
$$;
COMMENT ON FUNCTION private.online_cashier(uuid) IS
    'La Caja online activa de ese usuario de Supabase Auth, con su caja asignada (activa). Sin fila: no puede cobrar.';


-- =====================================================================
-- F) COTIZACION: precio, promocion e impuestos los pone la base
-- =====================================================================
-- p_items: [{"product_id": uuid, "quantity": n}, ...]. Los repetidos se
-- suman. Devuelve {"lines": [...], "total": "..."} con el precio de la
-- caja (el de su barra si hay, archivo 16) y la promocion vigente de
-- mayor descuento (reglas 34 y 35) en la hora local del club.
CREATE OR REPLACE FUNCTION private.online_quote(
    p_club_id          uuid,
    p_cash_register_id uuid,
    p_items            jsonb,
    p_at               timestamptz DEFAULT now()
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
    v_location uuid;
    v_tz       text;
    v_day_hour integer;
    v_lines    jsonb;
    v_total    numeric(12,2);
    v_count    integer;
    v_bad      integer;
BEGIN
    IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'El carrito esta vacio' USING ERRCODE = 'check_violation';
    END IF;
    IF jsonb_array_length(p_items) > 100 THEN
        RAISE EXCEPTION 'Demasiadas lineas en el carrito' USING ERRCODE = 'check_violation';
    END IF;
    SELECT count(*) INTO v_bad
      FROM jsonb_array_elements(p_items) e
     WHERE CASE
               WHEN jsonb_typeof(e) <> 'object' THEN true
               WHEN jsonb_typeof(e -> 'quantity') IS DISTINCT FROM 'number' THEN true
               WHEN COALESCE(e ->> 'product_id', '')
                    !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN true
               WHEN (e ->> 'quantity') !~ '^[0-9]{1,3}$' THEN true
               ELSE (e ->> 'quantity')::integer NOT BETWEEN 1 AND 100
           END;
    IF v_bad > 0 THEN
        RAISE EXCEPTION 'Linea de carrito invalida' USING ERRCODE = 'check_violation';
    END IF;

    SELECT r.inventory_location_id, c.timezone, c.business_day_start_hour
      INTO v_location, v_tz, v_day_hour
      FROM public.cash_registers r
      JOIN public.clubs c ON c.id = r.club_id
     WHERE r.id = p_cash_register_id AND r.club_id = p_club_id AND r.active AND r.deleted_at IS NULL;
    IF v_location IS NULL THEN
        RAISE EXCEPTION 'La caja no esta activa en este club' USING ERRCODE = 'check_violation';
    END IF;

    WITH pedidos AS (
        SELECT (e ->> 'product_id')::uuid AS product_id, sum((e ->> 'quantity')::integer) AS quantity
          FROM jsonb_array_elements(p_items) e
         GROUP BY 1
    ),
    prod AS (
        SELECT q.product_id, q.quantity, p.name, p.cost, COALESCE(plp.price, p.price) AS unit_price
          FROM pedidos q
          JOIN public.products p
            ON p.id = q.product_id AND p.club_id = p_club_id AND p.active AND p.deleted_at IS NULL
          LEFT JOIN public.product_location_prices plp
            ON plp.product_id = p.id AND plp.location_id = v_location AND plp.club_id = p_club_id
    ),
    promo AS (
        SELECT DISTINCT ON (x.product_id) x.product_id, x.promotion_id, x.promotion_name, x.discount
          FROM (
            SELECT pr.product_id, pm.id AS promotion_id, pm.name AS promotion_name,
                   CASE pm.kind
                       WHEN 'percentage'   THEN ROUND(pr.quantity * pr.unit_price * pm.percentage / 100, 2)
                       WHEN 'fixed_amount' THEN pr.quantity * LEAST(pm.fixed_amount, pr.unit_price)
                       ELSE (pr.quantity / pm.buy_quantity) * (pm.buy_quantity - pm.pay_quantity) * pr.unit_price
                   END AS discount
              FROM prod pr
              JOIN public.promotions pm ON pm.product_id = pr.product_id AND pm.club_id = p_club_id AND pm.active
             WHERE private.promotion_in_schedule(pm.starts_on, pm.ends_on, pm.weekdays, pm.start_time, pm.end_time,
                                                 p_at AT TIME ZONE v_tz, v_day_hour)
               AND (NOT EXISTS (SELECT 1 FROM public.promotion_locations pl WHERE pl.promotion_id = pm.id)
                    OR EXISTS (SELECT 1 FROM public.promotion_locations pl
                                WHERE pl.promotion_id = pm.id AND pl.location_id = v_location))
          ) x
         WHERE x.discount > 0
         ORDER BY x.product_id, x.discount DESC, x.promotion_id
    ),
    lineas AS (
        SELECT pr.product_id, pr.name, pr.quantity, pr.unit_price, pr.cost,
               COALESCE(pm.discount, 0) AS discount, pm.promotion_id, pm.promotion_name
          FROM prod pr
          LEFT JOIN promo pm ON pm.product_id = pr.product_id
    )
    SELECT jsonb_agg(jsonb_build_object(
               'product_id',      l.product_id,
               'product_name',    l.name,
               'quantity',        l.quantity,
               'unit_price',      l.unit_price,
               'unit_cost',       l.cost,
               'discount_amount', l.discount,
               'promotion_id',    l.promotion_id,
               'promotion_name',  l.promotion_name,
               'line_total',      l.quantity * l.unit_price - l.discount)
             ORDER BY l.name, l.product_id),
           COALESCE(sum(l.quantity * l.unit_price - l.discount), 0),
           count(*)
      INTO v_lines, v_total, v_count
      FROM lineas l;

    IF v_count <> (SELECT count(DISTINCT e ->> 'product_id') FROM jsonb_array_elements(p_items) e) THEN
        RAISE EXCEPTION 'Hay productos que no existen o no estan activos' USING ERRCODE = 'check_violation';
    END IF;

    RETURN jsonb_build_object('lines', v_lines, 'total', v_total);
END;
$$;
COMMENT ON FUNCTION private.online_quote(uuid, uuid, jsonb, timestamptz) IS
    'Lineas y total de un carrito de la Caja online con el precio de la caja y la mejor promocion vigente.';

-- Impuestos del carrito (reglas 21 a 23): impuestos activos del club con
-- al menos un metodo pagado; porcentaje sobre el total, fijo una vez; los
-- dos por la parte pagada con sus metodos.
CREATE OR REPLACE FUNCTION private.online_taxes(
    p_club_id uuid,
    p_total   numeric,
    p_cash    numeric,
    p_mp      numeric
)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'tax_id',             x.id,
               'tax_name',           x.name,
               'kind',               x.kind,
               'percentage',         x.percentage,
               'fixed_amount',       x.fixed_amount,
               'applies_to_methods', x.methods,
               'taxable_ratio',      x.ratio,
               'amount',             ROUND(CASE x.kind
                                               WHEN 'percentage' THEN p_total * x.percentage / 100 * x.ratio
                                               ELSE x.fixed_amount * x.ratio
                                           END, 2))
             ORDER BY x.name, x.id), '[]'::jsonb)
      FROM (
        SELECT t.id, t.name, t.kind, t.percentage, t.fixed_amount,
               string_agg(tpm.method, ',' ORDER BY tpm.method) AS methods,
               ROUND(LEAST((CASE WHEN bool_or(tpm.method = 'cash') THEN p_cash ELSE 0 END
                          + CASE WHEN bool_or(tpm.method = 'mercadopago') THEN p_mp ELSE 0 END) / p_total, 1), 6)
                   AS ratio
          FROM public.taxes t
          JOIN public.tax_payment_methods tpm ON tpm.tax_id = t.id AND tpm.club_id = t.club_id
         WHERE t.club_id = p_club_id AND t.active AND p_total > 0
         GROUP BY t.id
      ) x
     WHERE x.ratio > 0;
$$;
COMMENT ON FUNCTION private.online_taxes(uuid, numeric, numeric, numeric) IS
    'Impuestos de un carrito de la Caja online (una vez por carrito, proporcional a lo pagado con sus metodos).';


-- =====================================================================
-- G) COBROS DE LA CAJA ONLINE
-- =====================================================================
CREATE TABLE public.online_charges (
    id                  uuid          PRIMARY KEY,   -- lo genera el aparato; es tambien el id de la venta
    club_id             uuid          NOT NULL REFERENCES public.clubs (id),
    cash_register_id    uuid          NOT NULL,
    location_id         uuid          NOT NULL,
    cashier_user_id     uuid          NOT NULL,
    night_id            uuid          NOT NULL,
    items               jsonb         NOT NULL,      -- foto de la cotizacion (lineas)
    taxes               jsonb         NOT NULL,      -- foto de los impuestos
    total               numeric(12,2) NOT NULL,
    cash_amount         numeric(12,2) NOT NULL,
    mp_amount           numeric(12,2) NOT NULL,
    status              text          NOT NULL DEFAULT 'pending',
    mp_account_id       uuid,
    mp_external_pos_id  text,
    mp_order_id         text,
    mp_qr_data          text,          -- texto EMVCo del QR (no es secreto: lo escanea el cliente)
    mp_payment_id       text,
    mp_status           text,
    mp_status_detail    text,
    paid_amount         numeric(12,2),
    late_payment        boolean       NOT NULL DEFAULT false,
    sale_id             uuid,
    created_at          timestamptz   NOT NULL DEFAULT now(),
    expires_at          timestamptz   NOT NULL DEFAULT now() + interval '10 minutes',
    settled_at          timestamptz,
    updated_at          timestamptz   NOT NULL DEFAULT now(),
    CONSTRAINT online_charges_amounts_check CHECK (
        total > 0 AND cash_amount >= 0 AND mp_amount >= 0 AND total = cash_amount + mp_amount),
    CONSTRAINT online_charges_status_check CHECK (
        status IN ('pending', 'approved', 'canceled', 'expired', 'amount_mismatch')),
    CONSTRAINT online_charges_items_check CHECK (jsonb_typeof(items) = 'array' AND jsonb_array_length(items) > 0),
    CONSTRAINT online_charges_taxes_check CHECK (jsonb_typeof(taxes) = 'array'),
    CONSTRAINT online_charges_mp_check CHECK (
        mp_amount = 0 OR (mp_account_id IS NOT NULL AND mp_external_pos_id IS NOT NULL)),
    CONSTRAINT online_charges_order_format CHECK (mp_order_id IS NULL OR mp_order_id ~ '^[A-Za-z0-9_-]{1,64}$'),
    CONSTRAINT online_charges_qr_check CHECK (mp_qr_data IS NULL OR length(mp_qr_data) <= 2000),
    CONSTRAINT online_charges_sale_check CHECK ((status = 'approved') = (sale_id IS NOT NULL)),
    CONSTRAINT online_charges_sale_is_charge CHECK (sale_id IS NULL OR sale_id = id),
    CONSTRAINT online_charges_id_club_unique UNIQUE (id, club_id),
    CONSTRAINT online_charges_register_fk
        FOREIGN KEY (cash_register_id, club_id) REFERENCES public.cash_registers (id, club_id),
    CONSTRAINT online_charges_location_fk
        FOREIGN KEY (location_id, club_id) REFERENCES public.inventory_locations (id, club_id),
    CONSTRAINT online_charges_cashier_fk
        FOREIGN KEY (cashier_user_id, club_id) REFERENCES public.users (id, club_id),
    CONSTRAINT online_charges_night_fk
        FOREIGN KEY (night_id, club_id) REFERENCES public.club_nights (id, club_id),
    CONSTRAINT online_charges_account_fk
        FOREIGN KEY (mp_account_id, club_id) REFERENCES public.mp_accounts (id, club_id),
    CONSTRAINT online_charges_sale_fk
        FOREIGN KEY (sale_id, club_id) REFERENCES public.sales (id, club_id)
);
COMMENT ON TABLE public.online_charges IS
    'Cobros de la Caja online con QR de Mercado Pago (y efectivo). La base cotiza; la venta se crea al confirmarse el pago.';

CREATE INDEX idx_online_charges_club_created ON public.online_charges (club_id, created_at DESC);
CREATE INDEX idx_online_charges_register     ON public.online_charges (cash_register_id, club_id);
CREATE INDEX idx_online_charges_location     ON public.online_charges (location_id, club_id);
CREATE INDEX idx_online_charges_cashier      ON public.online_charges (cashier_user_id, club_id);
CREATE INDEX idx_online_charges_night        ON public.online_charges (night_id, club_id);
CREATE INDEX idx_online_charges_account      ON public.online_charges (mp_account_id, club_id);
CREATE INDEX idx_online_charges_sale         ON public.online_charges (sale_id, club_id);
CREATE UNIQUE INDEX uq_online_charges_mp_order ON public.online_charges (mp_order_id) WHERE mp_order_id IS NOT NULL;
-- Un solo cobro pendiente por caja: el QR de la pantalla es uno.
CREATE UNIQUE INDEX uq_online_charges_one_pending
    ON public.online_charges (cash_register_id) WHERE status = 'pending';

CREATE TRIGGER trg_online_charges_updated_at
    BEFORE UPDATE ON public.online_charges
    FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

-- Lo cotizado no cambia; el estado solo avanza:
--   pending -> approved | canceled | expired | amount_mismatch
--   canceled | expired -> approved (pago que llego tarde: late_payment)
--   approved -> approved (Mercado Pago informa un reembolso: mp_status)
-- Nunca se borra.
CREATE OR REPLACE FUNCTION private.online_charge_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    c_mutable CONSTANT text[] := ARRAY['status', 'mp_order_id', 'mp_qr_data', 'mp_payment_id', 'mp_status', 'mp_status_detail',
                                       'paid_amount', 'late_payment', 'sale_id', 'settled_at', 'updated_at'];
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Los cobros no se borran' USING ERRCODE = 'check_violation';
    END IF;
    IF (to_jsonb(NEW) - c_mutable) <> (to_jsonb(OLD) - c_mutable) THEN
        RAISE EXCEPTION 'Lo cotizado de un cobro no cambia' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.mp_order_id IS NOT NULL AND NEW.mp_order_id IS DISTINCT FROM OLD.mp_order_id THEN
        RAISE EXCEPTION 'La orden de Mercado Pago de un cobro no cambia' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT (OLD.status = NEW.status
            OR (OLD.status = 'pending')
            OR (OLD.status IN ('canceled', 'expired') AND NEW.status = 'approved')) THEN
        RAISE EXCEPTION 'Un cobro % no pasa a %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.status = 'approved' AND (NEW.sale_id IS DISTINCT FROM OLD.sale_id OR NEW.paid_amount IS DISTINCT FROM OLD.paid_amount) THEN
        RAISE EXCEPTION 'Un cobro aprobado no cambia' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER trg_online_charges_guard
    BEFORE UPDATE OR DELETE ON public.online_charges
    FOR EACH ROW EXECUTE FUNCTION private.online_charge_guard();


-- Crea la venta de un cobro (sales, items, pagos, impuestos y el retiro:
-- se entrega en el momento). Idempotente: si la venta ya existe no hace
-- nada. Llamada solo desde online_charge_settle / online_charge_create.
CREATE OR REPLACE FUNCTION private.online_sale_create(p_charge_id uuid, p_club_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    ch       public.online_charges;
    v_shift  uuid;
    v_number text;
    l        jsonb;
    t        jsonb;
BEGIN
    SELECT * INTO ch FROM public.online_charges c WHERE c.id = p_charge_id AND c.club_id = p_club_id;
    IF ch.id IS NULL THEN
        RAISE EXCEPTION 'El cobro no existe' USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM public.sales s WHERE s.id = ch.id) THEN
        RETURN ch.id;
    END IF;

    -- Numeros de ticket de la caja de a uno (la etiqueta no es unica en la
    -- base, regla 16, pero asi no se repite).
    PERFORM pg_advisory_xact_lock(hashtextextended('online_ticket:' || ch.cash_register_id::text, 0));

    -- Turno abierto de esta persona en esta caja; si no hay, se abre uno.
    SELECT s.id INTO v_shift
      FROM public.cash_shifts s
     WHERE s.cash_register_id = ch.cash_register_id AND s.club_id = ch.club_id
       AND s.opened_by_user_id = ch.cashier_user_id AND s.closed_at IS NULL
     ORDER BY s.opened_at DESC
     LIMIT 1;
    IF v_shift IS NULL THEN
        v_shift := gen_random_uuid();
        INSERT INTO public.cash_shifts (id, club_id, cash_register_id, opened_by_user_id, opened_at, token_cash_register_id)
        VALUES (v_shift, ch.club_id, ch.cash_register_id, ch.cashier_user_id, now(), ch.cash_register_id);
    END IF;

    SELECT 'OL-' || lpad((count(*) + 1)::text, 6, '0') INTO v_number
      FROM public.sales s
     WHERE s.cash_register_id = ch.cash_register_id AND s.club_id = ch.club_id
       AND s.ticket_number LIKE 'OL-%';

    INSERT INTO public.sales (id, club_id, cash_register_id, cash_shift_id, cashier_user_id, ticket_number,
                              total, created_at_device, night_id, token_cash_register_id)
    VALUES (ch.id, ch.club_id, ch.cash_register_id, v_shift, ch.cashier_user_id, v_number,
            ch.total, now(), ch.night_id, ch.cash_register_id);

    FOR l IN SELECT * FROM jsonb_array_elements(ch.items) LOOP
        INSERT INTO public.sale_items (id, club_id, sale_id, product_id, product_name, quantity, unit_price, unit_cost,
                                       line_total, promotion_id, promotion_name, discount_amount)
        VALUES (gen_random_uuid(), ch.club_id, ch.id, (l ->> 'product_id')::uuid, l ->> 'product_name',
                (l ->> 'quantity')::integer, (l ->> 'unit_price')::numeric, (l ->> 'unit_cost')::numeric,
                (l ->> 'line_total')::numeric, (l ->> 'promotion_id')::uuid, l ->> 'promotion_name',
                (l ->> 'discount_amount')::numeric);
    END LOOP;

    IF ch.mp_amount > 0 THEN
        INSERT INTO public.sale_payments (id, club_id, sale_id, method, amount)
        VALUES (gen_random_uuid(), ch.club_id, ch.id, 'mercadopago', ch.mp_amount);
    END IF;
    IF ch.cash_amount > 0 THEN
        INSERT INTO public.sale_payments (id, club_id, sale_id, method, amount)
        VALUES (gen_random_uuid(), ch.club_id, ch.id, 'cash', ch.cash_amount);
    END IF;

    FOR t IN SELECT * FROM jsonb_array_elements(ch.taxes) LOOP
        INSERT INTO public.sale_taxes (id, club_id, sale_id, tax_id, tax_name, kind, percentage, fixed_amount,
                                       applies_to_methods, taxable_ratio, amount)
        VALUES (gen_random_uuid(), ch.club_id, ch.id, (t ->> 'tax_id')::uuid, t ->> 'tax_name', t ->> 'kind',
                (t ->> 'percentage')::numeric, (t ->> 'fixed_amount')::numeric, t ->> 'applies_to_methods',
                (t ->> 'taxable_ratio')::numeric, (t ->> 'amount')::numeric);
    END LOOP;

    -- Se entrega en el momento: el retiro lo firma quien cobro.
    INSERT INTO public.sale_status_events (id, club_id, sale_id, event_type, scanned_by_user_id, occurred_at)
    VALUES (ch.id, ch.club_id, ch.id, 'delivered', ch.cashier_user_id, now());

    RETURN ch.id;
END;
$$;
COMMENT ON FUNCTION private.online_sale_create(uuid, uuid) IS
    'Crea la venta (entregada) de un cobro de la Caja online con lo que cotizo la base. Idempotente.';


-- Crear un cobro. Quien cobra se identifica por su usuario de Auth (lo
-- verifica la Edge Function); la caja, el club y la noche salen de la
-- base. Solo efectivo: la venta se crea al instante. Con Mercado Pago:
-- queda pendiente hasta que la Edge Function confirme el pago.
CREATE OR REPLACE FUNCTION private.online_charge_create(
    p_id           uuid,
    p_auth_user_id uuid,
    p_items        jsonb,
    p_cash_amount  numeric
)
RETURNS public.online_charges
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    who     record;
    ch      public.online_charges;
    v_night uuid;
    v_quote jsonb;
    v_total numeric(12,2);
    v_cash  numeric(12,2);
    v_mp    numeric(12,2);
    v_acc   uuid;
BEGIN
    SELECT * INTO who FROM private.online_cashier(p_auth_user_id);
    IF who.user_id IS NULL THEN
        RAISE EXCEPTION 'No sos una Caja online activa con caja asignada' USING ERRCODE = 'check_violation';
    END IF;

    -- Reintento del mismo pedido: devuelve el cobro tal cual (si es suyo).
    SELECT * INTO ch FROM public.online_charges c WHERE c.id = p_id;
    IF ch.id IS NOT NULL THEN
        IF ch.club_id <> who.club_id OR ch.cashier_user_id <> who.user_id THEN
            RAISE EXCEPTION 'El cobro no es tuyo' USING ERRCODE = 'check_violation';
        END IF;
        RETURN ch;
    END IF;

    SELECT n.id INTO v_night FROM public.club_nights n WHERE n.club_id = who.club_id AND n.ended_at IS NULL;
    IF v_night IS NULL THEN
        RAISE EXCEPTION 'No hay una noche iniciada: no se puede vender' USING ERRCODE = 'check_violation';
    END IF;

    IF p_cash_amount IS NULL OR p_cash_amount < 0 OR p_cash_amount <> ROUND(p_cash_amount, 2) THEN
        RAISE EXCEPTION 'Efectivo invalido' USING ERRCODE = 'check_violation';
    END IF;

    v_quote := private.online_quote(who.club_id, who.cash_register_id, p_items);
    v_total := (v_quote ->> 'total')::numeric;
    IF v_total <= 0 THEN
        RAISE EXCEPTION 'El total tiene que ser mayor a cero' USING ERRCODE = 'check_violation';
    END IF;
    v_cash := p_cash_amount;
    IF v_cash > v_total THEN
        RAISE EXCEPTION 'El efectivo no puede superar el total' USING ERRCODE = 'check_violation';
    END IF;
    v_mp := v_total - v_cash;

    IF v_mp > 0 THEN
        SELECT a.id INTO v_acc FROM public.mp_accounts a WHERE a.club_id = who.club_id AND a.active;
        IF v_acc IS NULL THEN
            RAISE EXCEPTION 'El club no tiene una cuenta de Mercado Pago conectada' USING ERRCODE = 'check_violation';
        END IF;
        IF who.mp_external_pos_id IS NULL THEN
            RAISE EXCEPTION 'La caja no tiene su caja de Mercado Pago configurada' USING ERRCODE = 'check_violation';
        END IF;
    END IF;

    -- Un pendiente vencido de esta caja se da por vencido (Mercado Pago
    -- ya no lo cobra); si igual llega el pago, se aplica (late_payment).
    UPDATE public.online_charges c
       SET status = 'expired', settled_at = now()
     WHERE c.cash_register_id = who.cash_register_id AND c.status = 'pending' AND c.expires_at < now();
    IF EXISTS (SELECT 1 FROM public.online_charges c
                WHERE c.cash_register_id = who.cash_register_id AND c.status = 'pending') THEN
        RAISE EXCEPTION 'Hay un cobro pendiente en esta caja: cobralo o cancelalo' USING ERRCODE = 'check_violation';
    END IF;

    INSERT INTO public.online_charges (id, club_id, cash_register_id, location_id, cashier_user_id, night_id,
                                       items, taxes, total, cash_amount, mp_amount, mp_account_id, mp_external_pos_id)
    VALUES (p_id, who.club_id, who.cash_register_id, who.location_id, who.user_id, v_night,
            v_quote -> 'lines', private.online_taxes(who.club_id, v_total, v_cash, v_mp),
            v_total, v_cash, v_mp,
            CASE WHEN v_mp > 0 THEN v_acc END, CASE WHEN v_mp > 0 THEN who.mp_external_pos_id END)
    RETURNING * INTO ch;

    IF v_mp = 0 THEN
        PERFORM private.online_sale_create(p_id, who.club_id);
        UPDATE public.online_charges c
           SET status = 'approved', sale_id = c.id, settled_at = now()
         WHERE c.id = p_id
        RETURNING * INTO ch;
    END IF;
    RETURN ch;
END;
$$;
COMMENT ON FUNCTION private.online_charge_create(uuid, uuid, jsonb, numeric) IS
    'Crea un cobro de la Caja online con lo que cotiza la base. Idempotente por id. Solo service_role.';

-- Guarda la orden de Mercado Pago que se creo para el cobro.
CREATE OR REPLACE FUNCTION private.online_charge_attach_order(p_id uuid, p_club_id uuid, p_mp_order_id text, p_qr_data text)
RETURNS public.online_charges
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    ch public.online_charges;
BEGIN
    SELECT * INTO ch FROM public.online_charges c WHERE c.id = p_id AND c.club_id = p_club_id FOR UPDATE;
    IF ch.id IS NULL THEN
        RAISE EXCEPTION 'El cobro no existe' USING ERRCODE = 'check_violation';
    END IF;
    IF ch.mp_order_id IS NOT NULL THEN
        IF ch.mp_order_id <> p_mp_order_id THEN
            RAISE EXCEPTION 'El cobro ya tiene otra orden de Mercado Pago' USING ERRCODE = 'check_violation';
        END IF;
        RETURN ch;
    END IF;
    UPDATE public.online_charges c SET mp_order_id = p_mp_order_id, mp_qr_data = p_qr_data
     WHERE c.id = p_id RETURNING * INTO ch;
    RETURN ch;
END;
$$;

-- Aplica lo que dice Mercado Pago de la orden (la Edge Function la LEE de
-- la API con el token del club; nunca se usa el cuerpo del webhook).
--   processed + monto igual    -> approved y se crea la venta (aunque el
--                                 cobro estuviera cancelado o vencido:
--                                 late_payment; la plata ya se recibio)
--   processed + monto distinto -> amount_mismatch, sin venta
--   canceled / expired         -> si estaba pendiente, ese estado
--   refunded u otro            -> solo se anota (mp_status)
CREATE OR REPLACE FUNCTION private.online_charge_settle(
    p_id               uuid,
    p_club_id          uuid,
    p_mp_order_id      text,
    p_mp_status        text,
    p_mp_status_detail text,
    p_mp_payment_id    text,
    p_paid_amount      numeric
)
RETURNS public.online_charges
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    ch public.online_charges;
BEGIN
    -- Mismo candado que la venta y el retiro (archivo 25).
    PERFORM pg_advisory_xact_lock(hashtextextended('sale_redemption:' || p_id::text, 0));
    SELECT * INTO ch FROM public.online_charges c WHERE c.id = p_id AND c.club_id = p_club_id FOR UPDATE;
    IF ch.id IS NULL THEN
        RAISE EXCEPTION 'El cobro no existe en este club' USING ERRCODE = 'check_violation';
    END IF;
    IF ch.mp_amount = 0 THEN
        RAISE EXCEPTION 'El cobro no tiene parte de Mercado Pago' USING ERRCODE = 'check_violation';
    END IF;
    IF ch.mp_order_id IS NOT NULL AND ch.mp_order_id <> p_mp_order_id THEN
        RAISE EXCEPTION 'La orden no es la del cobro' USING ERRCODE = 'check_violation';
    END IF;

    IF p_mp_status = 'processed' THEN
        IF ch.status = 'approved' THEN
            UPDATE public.online_charges c
               SET mp_status = p_mp_status, mp_status_detail = p_mp_status_detail
             WHERE c.id = p_id RETURNING * INTO ch;
            RETURN ch;
        END IF;
        IF ch.status = 'amount_mismatch' THEN
            RETURN ch;
        END IF;
        IF p_paid_amount IS DISTINCT FROM ch.mp_amount THEN
            UPDATE public.online_charges c
               SET status = CASE WHEN c.status = 'pending' THEN 'amount_mismatch' ELSE c.status END,
                   mp_order_id = p_mp_order_id, mp_payment_id = p_mp_payment_id, mp_status = p_mp_status,
                   mp_status_detail = p_mp_status_detail, paid_amount = p_paid_amount, settled_at = now()
             WHERE c.id = p_id RETURNING * INTO ch;
            RETURN ch;
        END IF;
        PERFORM private.online_sale_create(p_id, p_club_id);
        UPDATE public.online_charges c
           SET status = 'approved', sale_id = c.id, late_payment = (c.status <> 'pending'),
               mp_order_id = p_mp_order_id, mp_payment_id = p_mp_payment_id, mp_status = p_mp_status,
               mp_status_detail = p_mp_status_detail, paid_amount = p_paid_amount, settled_at = now()
         WHERE c.id = p_id RETURNING * INTO ch;
        RETURN ch;
    END IF;

    UPDATE public.online_charges c
       SET status = CASE WHEN c.status = 'pending' AND p_mp_status IN ('canceled', 'expired') THEN p_mp_status
                         ELSE c.status END,
           settled_at = CASE WHEN c.status = 'pending' AND p_mp_status IN ('canceled', 'expired') THEN now()
                             ELSE c.settled_at END,
           mp_order_id = COALESCE(c.mp_order_id, p_mp_order_id),
           mp_status = p_mp_status, mp_status_detail = p_mp_status_detail
     WHERE c.id = p_id RETURNING * INTO ch;
    RETURN ch;
END;
$$;
COMMENT ON FUNCTION private.online_charge_settle(uuid, uuid, text, text, text, text, numeric) IS
    'Aplica el estado de la orden de Mercado Pago (leido de la API) a un cobro; crea la venta si se cobro el monto exacto.';

-- Cancelar un cobro pendiente (la Edge Function cancela antes la orden en
-- Mercado Pago). Solo quien esta en esa caja.
CREATE OR REPLACE FUNCTION private.online_charge_cancel(p_id uuid, p_auth_user_id uuid)
RETURNS public.online_charges
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    who record;
    ch  public.online_charges;
BEGIN
    SELECT * INTO who FROM private.online_cashier(p_auth_user_id);
    IF who.user_id IS NULL THEN
        RAISE EXCEPTION 'No sos una Caja online activa con caja asignada' USING ERRCODE = 'check_violation';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('sale_redemption:' || p_id::text, 0));
    SELECT * INTO ch FROM public.online_charges c
     WHERE c.id = p_id AND c.club_id = who.club_id AND c.cash_register_id = who.cash_register_id FOR UPDATE;
    IF ch.id IS NULL THEN
        RAISE EXCEPTION 'El cobro no es de esta caja' USING ERRCODE = 'check_violation';
    END IF;
    IF ch.status <> 'pending' THEN
        RETURN ch;
    END IF;
    UPDATE public.online_charges c SET status = 'canceled', settled_at = now() WHERE c.id = p_id RETURNING * INTO ch;
    RETURN ch;
END;
$$;


-- =====================================================================
-- H) VISTAS
-- =====================================================================
CREATE VIEW public.v_online_charges
WITH (security_invoker = true) AS
SELECT oc.id, oc.club_id, oc.night_id, oc.cash_register_id, r.name AS cash_register_name,
       oc.location_id, l.name AS location_name, oc.cashier_user_id, u.full_name AS cashier_name,
       oc.total, oc.cash_amount, oc.mp_amount, oc.status, oc.late_payment, oc.mp_order_id, oc.mp_payment_id,
       oc.mp_status, oc.paid_amount, oc.sale_id, oc.created_at, oc.expires_at, oc.settled_at
  FROM public.online_charges oc
  JOIN public.cash_registers r      ON r.id = oc.cash_register_id AND r.club_id = oc.club_id
  JOIN public.inventory_locations l ON l.id = oc.location_id      AND l.club_id = oc.club_id
  JOIN public.users u               ON u.id = oc.cashier_user_id  AND u.club_id = oc.club_id;
COMMENT ON VIEW public.v_online_charges IS 'Cobros de la Caja online con caja, barra y persona.';

-- Control (no bloquea nada):
--   late_payment      Mercado Pago cobro un cobro ya cancelado o vencido (la venta se creo igual)
--   amount_mismatch   Mercado Pago informo un monto distinto del cobro (no hay venta)
--   refunded          la orden de una venta se reembolso en Mercado Pago (la venta sigue: futuro reembolso)
--   stale_pending     pendiente hace mas de 30 minutos (el webhook no llego)
CREATE VIEW public.v_online_charge_issues
WITH (security_invoker = true) AS
SELECT oc.id AS charge_id, oc.club_id, oc.night_id, oc.cash_register_id, oc.cashier_user_id,
       x.issue, oc.mp_amount AS expected_amount, oc.paid_amount, oc.mp_order_id, oc.created_at
  FROM public.online_charges oc
 CROSS JOIN LATERAL (
       SELECT 'late_payment'::text AS issue WHERE oc.late_payment
       UNION ALL SELECT 'amount_mismatch' WHERE oc.status = 'amount_mismatch'
       UNION ALL SELECT 'refunded' WHERE oc.status = 'approved' AND oc.mp_status = 'refunded'
       UNION ALL SELECT 'stale_pending' WHERE oc.status = 'pending' AND oc.created_at < now() - interval '30 minutes'
 ) x;
COMMENT ON VIEW public.v_online_charge_issues IS
    'Cobros de la Caja online para revisar: pago tardio, monto distinto, reembolsado o pendiente viejo.';


-- =====================================================================
-- I) SEGURIDAD
-- =====================================================================
ALTER TABLE public.mp_accounts    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.online_charges ENABLE ROW LEVEL SECURITY;

CREATE POLICY mp_accounts_select ON public.mp_accounts
    FOR SELECT TO authenticated USING (club_id IN (SELECT private.visible_club_ids()));
CREATE POLICY online_charges_select ON public.online_charges
    FOR SELECT TO authenticated USING (club_id IN (SELECT private.visible_club_ids()));

REVOKE ALL ON public.mp_accounts, public.online_charges, public.v_online_charges, public.v_online_charge_issues
    FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.mp_accounts, public.online_charges TO service_role;
GRANT SELECT ON public.v_online_charges, public.v_online_charge_issues TO service_role;
-- El panel solo lee (escribir: Edge Functions mp-cuenta y caja-online).
GRANT SELECT ON public.mp_accounts, public.online_charges, public.v_online_charges, public.v_online_charge_issues
    TO authenticated;

REVOKE EXECUTE ON FUNCTION private.users_online_role_fixed() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.mp_account_guard() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.online_charge_guard() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.mp_account_install(uuid, text, text, boolean, text, text, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.mp_account_disconnect(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.mp_credentials_for(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.online_cashier(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.online_quote(uuid, uuid, jsonb, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.online_taxes(uuid, numeric, numeric, numeric) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.online_sale_create(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.online_charge_create(uuid, uuid, jsonb, numeric) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.online_charge_attach_order(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.online_charge_settle(uuid, uuid, text, text, text, text, numeric) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.online_charge_cancel(uuid, uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION private.users_online_role_fixed() TO service_role;
GRANT EXECUTE ON FUNCTION private.mp_account_guard() TO service_role;
GRANT EXECUTE ON FUNCTION private.online_charge_guard() TO service_role;
GRANT EXECUTE ON FUNCTION private.mp_account_install(uuid, text, text, boolean, text, text, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION private.mp_account_disconnect(uuid, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION private.mp_credentials_for(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION private.online_cashier(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION private.online_quote(uuid, uuid, jsonb, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION private.online_taxes(uuid, numeric, numeric, numeric) TO service_role;
GRANT EXECUTE ON FUNCTION private.online_sale_create(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION private.online_charge_create(uuid, uuid, jsonb, numeric) TO service_role;
GRANT EXECUTE ON FUNCTION private.online_charge_attach_order(uuid, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION private.online_charge_settle(uuid, uuid, text, text, text, text, numeric) TO service_role;
GRANT EXECUTE ON FUNCTION private.online_charge_cancel(uuid, uuid) TO service_role;

COMMIT;
