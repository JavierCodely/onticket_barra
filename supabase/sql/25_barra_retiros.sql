-- =====================================================================
-- ONTICKET - 25: RETIROS DE BARRA (PWA) Y LLAVES PUBLICAS DEL QR
-- Requiere: 01 a 24
--
-- La barra deja el posnet Kotlin y pasa a una PWA (la misma app React
-- del panel, instalada desde Chrome; decidido por el duenio del proyecto
-- el 2026-11-16). El bartender entra con club + usuario + PIN (pos-login)
-- y escanea el QR del ticket.
--
-- A) bar_redemptions: lo que la barra REGISTRA al escanear. A diferencia
--    de sale_status_events, NO tiene clave foranea a sales: si la caja
--    vendio sin conexion, la venta todavia no existe en el servidor y el
--    retiro igual se registra con los datos del QR ("Sin Internet").
--    Cuando la venta llega, un trigger la marca Retirado. Asi la cola de
--    la barra nunca se traba esperando a la caja (regla 15).
--      * Si la venta ya existe: el retiro crea su sale_status_events al
--        instante (mismo id: idempotente).
--      * Si no existe: queda esperando. Al insertarse la venta, los
--        retiros que la esperaban crean sus eventos, en orden de llegada.
--    El primero vale; el resto queda is_duplicate (regla 18, archivo 06).
--    Libro de solo agregar.
--
-- B) qr_keys: llaves PUBLICAS del QR (las privadas NUNCA estan en una
--    tabla: viven en Supabase Vault y las entrega pos-login).
--      register_signing (Ed25519): una por caja. La caja firma el QR con
--        la privada; la barra verifica con la publica y no puede falsificar.
--      bar_encryption (X25519): una por club. La caja cifra el QR con la
--        publica; solo la barra (que recibe la privada en pos-login) lo lee.
--    Una llave retirada (active = false) no firma ni cifra mas, pero sigue
--    sirviendo para leer tickets ya impresos. No se borran.
--
-- C) Vistas: v_bar_redemptions (estado de cada escaneo) y
--    v_bar_redemption_issues (control: venta que no llega, total o numero
--    distintos al QR, ticket escaneado dos veces, quien escanea no es barra).
-- =====================================================================
BEGIN;

-- =====================================================================
-- A) BAR_REDEMPTIONS
-- =====================================================================
CREATE TABLE public.bar_redemptions (
    id                   uuid          PRIMARY KEY,          -- generado en la PWA
    club_id              uuid          NOT NULL REFERENCES public.clubs (id),
    sale_id              uuid          NOT NULL,             -- del QR; SIN clave foranea
    location_id          uuid          NOT NULL,             -- barra que entrega
    scanned_by_user_id   uuid          NOT NULL,
    -- Foto del contenido del QR (ya verificado y descifrado en la barra)
    qr_cash_register_id  uuid          NOT NULL,
    qr_ticket_number     text          NOT NULL,
    qr_total             numeric(12,2) NOT NULL,
    qr_created_at        timestamptz   NOT NULL,             -- hora del posnet que vendio
    qr_items             jsonb         NOT NULL,             -- [{"product_id":..,"quantity":..}]
    qr_key_id            uuid          NOT NULL,             -- llave que firmo el QR
    -- false = la barra no tenia la venta al escanear ("Sin Internet")
    sale_known_at_scan   boolean       NOT NULL,
    occurred_at          timestamptz   NOT NULL,             -- hora de la PWA
    received_at          timestamptz   NOT NULL DEFAULT now(),
    CONSTRAINT bar_redemptions_ticket_not_blank CHECK (btrim(qr_ticket_number) <> ''),
    CONSTRAINT bar_redemptions_total_check      CHECK (qr_total >= 0),
    CONSTRAINT bar_redemptions_items_array      CHECK (jsonb_typeof(qr_items) = 'array'),
    CONSTRAINT bar_redemptions_id_club_unique   UNIQUE (id, club_id),
    CONSTRAINT bar_redemptions_location_fk
        FOREIGN KEY (location_id, club_id) REFERENCES public.inventory_locations (id, club_id),
    CONSTRAINT bar_redemptions_scanned_by_fk
        FOREIGN KEY (scanned_by_user_id, club_id) REFERENCES public.users (id, club_id),
    CONSTRAINT bar_redemptions_register_fk
        FOREIGN KEY (qr_cash_register_id, club_id) REFERENCES public.cash_registers (id, club_id)
);
COMMENT ON TABLE public.bar_redemptions IS
    'Escaneos de la barra (PWA). Sin FK a sales: la venta puede llegar despues. Solo agregar.';
COMMENT ON COLUMN public.bar_redemptions.sale_known_at_scan IS
    'false = la barra no tenia la venta al escanear: se muestra "Sin Internet".';

CREATE INDEX idx_bar_redemptions_club       ON public.bar_redemptions (club_id);
CREATE INDEX idx_bar_redemptions_sale       ON public.bar_redemptions (sale_id, club_id);
CREATE INDEX idx_bar_redemptions_location   ON public.bar_redemptions (location_id, club_id);
CREATE INDEX idx_bar_redemptions_scanned_by ON public.bar_redemptions (scanned_by_user_id, club_id);
CREATE INDEX idx_bar_redemptions_register   ON public.bar_redemptions (qr_cash_register_id, club_id);
CREATE INDEX idx_bar_redemptions_key        ON public.bar_redemptions (qr_key_id, club_id);


-- =====================================================================
-- B) QR_KEYS  (solo llaves publicas)
-- =====================================================================
CREATE TABLE public.qr_keys (
    id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    club_id           uuid        NOT NULL REFERENCES public.clubs (id),
    purpose           text        NOT NULL,
    cash_register_id  uuid,                                  -- solo register_signing
    algorithm         text        NOT NULL,
    public_key        text        NOT NULL,                  -- 32 bytes en base64url sin relleno
    active            boolean     NOT NULL DEFAULT true,
    created_at        timestamptz NOT NULL DEFAULT now(),
    retired_at        timestamptz,
    CONSTRAINT qr_keys_purpose_check CHECK (purpose IN ('register_signing', 'bar_encryption')),
    CONSTRAINT qr_keys_algorithm_check CHECK (
        (purpose = 'register_signing' AND algorithm = 'Ed25519' AND cash_register_id IS NOT NULL)
        OR
        (purpose = 'bar_encryption'   AND algorithm = 'X25519'  AND cash_register_id IS NULL)
    ),
    CONSTRAINT qr_keys_public_key_format CHECK (public_key ~ '^[A-Za-z0-9_-]{43}$'),
    CONSTRAINT qr_keys_retired_consistency CHECK (active = (retired_at IS NULL)),
    CONSTRAINT qr_keys_id_club_unique UNIQUE (id, club_id),
    CONSTRAINT qr_keys_register_fk
        FOREIGN KEY (cash_register_id, club_id) REFERENCES public.cash_registers (id, club_id)
);
COMMENT ON TABLE public.qr_keys IS
    'Llaves PUBLICAS del QR: Ed25519 por caja (firma) y X25519 por club (cifrado para la barra). Las privadas viven en Vault.';

CREATE INDEX idx_qr_keys_club     ON public.qr_keys (club_id);
CREATE INDEX idx_qr_keys_register ON public.qr_keys (cash_register_id, club_id);
-- Una sola llave vigente por caja y una sola de cifrado por club.
CREATE UNIQUE INDEX uq_qr_keys_active_register
    ON public.qr_keys (cash_register_id) WHERE active AND purpose = 'register_signing';
CREATE UNIQUE INDEX uq_qr_keys_active_bar
    ON public.qr_keys (club_id) WHERE active AND purpose = 'bar_encryption';

-- La llave del retiro, si existe, debe ser de su club (la PWA solo
-- conoce llaves de su club). Sin FK: una llave desconocida no traba la
-- cola; queda en v_bar_redemption_issues.


-- =====================================================================
-- C) REGLAS
-- =====================================================================

-- C1) El retiro se hace en una barra del club.
CREATE OR REPLACE FUNCTION private.bar_redemption_check()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.inventory_locations l
                    WHERE l.id = NEW.location_id AND l.club_id = NEW.club_id AND l.kind = 'bar') THEN
        RAISE EXCEPTION 'El retiro se registra en una barra' USING ERRCODE = 'check_violation';
    END IF;
    -- Hora del servidor (regla 19). clock_timestamp y no now(): dos
    -- retiros del mismo envio quedan en el orden en que se aplicaron.
    NEW.received_at := clock_timestamp();
    RETURN NEW;
END;
$$;
CREATE TRIGGER trg_bar_redemptions_check
    BEFORE INSERT ON public.bar_redemptions
    FOR EACH ROW EXECUTE FUNCTION private.bar_redemption_check();

-- C2) Si la venta ya esta en el servidor, el retiro la marca al instante.
--     El evento usa el MISMO id que el retiro: reintentar no duplica.
--     C2 y C3 toman el mismo candado por venta: si la venta y su retiro
--     llegan en transacciones simultaneas, la segunda espera a la primera
--     y ve su fila (si no, ninguna veria a la otra y el retiro quedaria
--     esperando para siempre).
CREATE OR REPLACE FUNCTION private.bar_redemption_apply()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('sale_redemption:' || NEW.sale_id::text, 0));
    IF EXISTS (SELECT 1 FROM public.sales s WHERE s.id = NEW.sale_id AND s.club_id = NEW.club_id) THEN
        INSERT INTO public.sale_status_events (id, club_id, sale_id, event_type, scanned_by_user_id, occurred_at)
        VALUES (NEW.id, NEW.club_id, NEW.sale_id, 'delivered', NEW.scanned_by_user_id, NEW.occurred_at)
        ON CONFLICT (id) DO NOTHING;
    END IF;
    RETURN NULL;
END;
$$;
CREATE TRIGGER trg_bar_redemptions_apply
    AFTER INSERT ON public.bar_redemptions
    FOR EACH ROW EXECUTE FUNCTION private.bar_redemption_apply();

-- C3) Cuando llega una venta (la caja estaba sin conexion), aplica los
--     retiros que la esperaban, en orden de llegada al servidor.
CREATE OR REPLACE FUNCTION private.sale_apply_waiting_redemptions()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    r record;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('sale_redemption:' || NEW.id::text, 0));
    FOR r IN
        SELECT b.id, b.club_id, b.sale_id, b.scanned_by_user_id, b.occurred_at
          FROM public.bar_redemptions b
         WHERE b.sale_id = NEW.id AND b.club_id = NEW.club_id
         ORDER BY b.received_at, b.occurred_at, b.id
    LOOP
        INSERT INTO public.sale_status_events (id, club_id, sale_id, event_type, scanned_by_user_id, occurred_at)
        VALUES (r.id, r.club_id, r.sale_id, 'delivered', r.scanned_by_user_id, r.occurred_at)
        ON CONFLICT (id) DO NOTHING;
    END LOOP;
    RETURN NULL;
END;
$$;
CREATE TRIGGER trg_sales_apply_waiting_redemptions
    AFTER INSERT ON public.sales
    FOR EACH ROW EXECUTE FUNCTION private.sale_apply_waiting_redemptions();

-- C4) Libro de solo agregar.
CREATE TRIGGER trg_bar_redemptions_append_only
    BEFORE UPDATE OR DELETE ON public.bar_redemptions
    FOR EACH ROW EXECUTE FUNCTION private.forbid_update_delete();

-- C5) Llaves: solo se retiran. No se borran, no se reactivan y su
--     contenido no cambia (una llave nueva es otra fila).
CREATE OR REPLACE FUNCTION private.qr_key_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Las llaves del QR no se borran: se retiran' USING ERRCODE = 'check_violation';
    END IF;
    IF (to_jsonb(NEW) - ARRAY['active', 'retired_at']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['active', 'retired_at']) THEN
        RAISE EXCEPTION 'De una llave del QR solo cambia si esta vigente' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT OLD.active AND NEW.active THEN
        RAISE EXCEPTION 'Una llave retirada no vuelve: se crea otra' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER trg_qr_keys_guard
    BEFORE UPDATE OR DELETE ON public.qr_keys
    FOR EACH ROW EXECUTE FUNCTION private.qr_key_guard();


-- =====================================================================
-- D) VISTAS
-- =====================================================================
-- Estado de cada escaneo:
--   delivered    : el retiro valido de su venta (Retirado)
--   duplicate    : la venta ya estaba retirada (segundo escaneo)
--   waiting_sale : la venta todavia no llego al servidor
CREATE OR REPLACE VIEW public.v_bar_redemptions
WITH (security_invoker = true) AS
SELECT
    b.id,
    b.club_id,
    b.sale_id,
    b.location_id,
    l.name                AS location_name,
    b.scanned_by_user_id,
    u.full_name           AS scanned_by_name,
    b.qr_cash_register_id,
    b.qr_ticket_number,
    b.qr_total,
    b.qr_created_at,
    b.sale_known_at_scan,
    NOT b.sale_known_at_scan AS offline_sale,
    b.occurred_at,
    b.received_at,
    CASE
        WHEN e.id IS NULL   THEN 'waiting_sale'
        WHEN e.is_duplicate THEN 'duplicate'
        ELSE 'delivered'
    END AS status
FROM public.bar_redemptions b
JOIN public.inventory_locations l ON l.id = b.location_id AND l.club_id = b.club_id
JOIN public.users u               ON u.id = b.scanned_by_user_id AND u.club_id = b.club_id
LEFT JOIN public.sale_status_events e ON e.id = b.id AND e.club_id = b.club_id AND e.sale_id = b.sale_id;
COMMENT ON VIEW public.v_bar_redemptions IS
    'Escaneos de la barra con su estado: delivered, duplicate o waiting_sale (la venta no llego).';

-- Control para el encargado. No rechaza nada (regla 15): solo marca.
--   sale_missing    : la venta no llego al servidor (la caja sigue sin
--                     sincronizar, o el ticket es falso)
--   total_mismatch  : el total del QR no coincide con el de la venta
--   ticket_mismatch : el numero o la caja del QR no coinciden
--   duplicate_scan  : el ticket se escaneo mas de una vez
--   not_bartender   : quien escaneo no tiene hoy el rol de barra
--   unknown_key     : el QR dice una llave que el club no tiene
--   key_register_mismatch : la llave que firmo es de otra caja que la
--                     que dice el QR
--   sale_present_not_applied : la venta esta pero el retiro no la marco
--                     (no deberia pasar; por ejemplo, un id de retiro
--                     repetido a proposito con el de otro evento)
CREATE OR REPLACE VIEW public.v_bar_redemption_issues
WITH (security_invoker = true) AS
WITH base AS (
    SELECT b.*, s.id AS found_sale_id, s.total AS sale_total, s.ticket_number AS sale_ticket_number,
           s.cash_register_id AS sale_cash_register_id, e.is_duplicate, u.role AS scanner_role,
           k.id AS found_key_id, k.cash_register_id AS key_cash_register_id, e.id AS event_id
      FROM public.bar_redemptions b
      LEFT JOIN public.sales s              ON s.id = b.sale_id AND s.club_id = b.club_id
      LEFT JOIN public.sale_status_events e ON e.id = b.id AND e.club_id = b.club_id AND e.sale_id = b.sale_id
      LEFT JOIN public.users u              ON u.id = b.scanned_by_user_id AND u.club_id = b.club_id
      LEFT JOIN public.qr_keys k            ON k.id = b.qr_key_id AND k.club_id = b.club_id
                                           AND k.purpose = 'register_signing'
)
SELECT id AS redemption_id, club_id, sale_id, qr_ticket_number, location_id, scanned_by_user_id,
       received_at, 'sale_missing'::text AS issue
  FROM base WHERE found_sale_id IS NULL
UNION ALL
SELECT id, club_id, sale_id, qr_ticket_number, location_id, scanned_by_user_id, received_at, 'total_mismatch'
  FROM base WHERE found_sale_id IS NOT NULL AND sale_total <> qr_total
UNION ALL
SELECT id, club_id, sale_id, qr_ticket_number, location_id, scanned_by_user_id, received_at, 'ticket_mismatch'
  FROM base WHERE found_sale_id IS NOT NULL
             AND (sale_ticket_number <> qr_ticket_number OR sale_cash_register_id <> qr_cash_register_id)
UNION ALL
SELECT id, club_id, sale_id, qr_ticket_number, location_id, scanned_by_user_id, received_at, 'duplicate_scan'
  FROM base WHERE is_duplicate
UNION ALL
SELECT id, club_id, sale_id, qr_ticket_number, location_id, scanned_by_user_id, received_at, 'not_bartender'
  FROM base WHERE scanner_role IS DISTINCT FROM 'bartender'
UNION ALL
SELECT id, club_id, sale_id, qr_ticket_number, location_id, scanned_by_user_id, received_at, 'unknown_key'
  FROM base WHERE found_key_id IS NULL
UNION ALL
SELECT id, club_id, sale_id, qr_ticket_number, location_id, scanned_by_user_id, received_at, 'key_register_mismatch'
  FROM base WHERE found_key_id IS NOT NULL AND key_cash_register_id IS DISTINCT FROM qr_cash_register_id
UNION ALL
SELECT id, club_id, sale_id, qr_ticket_number, location_id, scanned_by_user_id, received_at, 'sale_present_not_applied'
  FROM base WHERE found_sale_id IS NOT NULL AND event_id IS NULL;
COMMENT ON VIEW public.v_bar_redemption_issues IS
    'Control de retiros de barra: venta que no llega, total o numero distintos, doble escaneo, no es barra, llave desconocida o de otra caja, venta presente sin aplicar.';


-- =====================================================================
-- E) SEGURIDAD
-- El panel solo LEE. Escriben pos-upload (retiros) y la Edge Function de
-- llaves (qr_keys), las dos como service_role.
-- =====================================================================
ALTER TABLE public.bar_redemptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qr_keys         ENABLE ROW LEVEL SECURITY;

CREATE POLICY bar_redemptions_select ON public.bar_redemptions
    FOR SELECT TO authenticated USING (club_id IN (SELECT private.visible_club_ids()));
CREATE POLICY qr_keys_select ON public.qr_keys
    FOR SELECT TO authenticated USING (club_id IN (SELECT private.visible_club_ids()));

REVOKE ALL ON public.bar_redemptions, public.qr_keys FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.bar_redemptions, public.qr_keys TO service_role;
GRANT SELECT ON public.bar_redemptions, public.qr_keys TO authenticated;

REVOKE ALL ON public.v_bar_redemptions, public.v_bar_redemption_issues FROM PUBLIC, anon;
GRANT SELECT ON public.v_bar_redemptions, public.v_bar_redemption_issues TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION private.bar_redemption_check()           FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.bar_redemption_apply()           FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.sale_apply_waiting_redemptions() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.qr_key_guard()                   FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.bar_redemption_check()           TO service_role;
GRANT EXECUTE ON FUNCTION private.bar_redemption_apply()           TO service_role;
GRANT EXECUTE ON FUNCTION private.sale_apply_waiting_redemptions() TO service_role;
GRANT EXECUTE ON FUNCTION private.qr_key_guard()                   TO service_role;


-- =====================================================================
-- F) PUBLICACIONES
--   powersync         : la PWA ve los retiros de las otras barras (para
--                       avisar "ya retirado") y las llaves publicas.
--   supabase_realtime : el panel ve en vivo los retiros que esperan venta.
-- =====================================================================
DO $$
DECLARE
    t text;
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'powersync') THEN
        FOREACH t IN ARRAY ARRAY['bar_redemptions', 'qr_keys'] LOOP
            IF NOT EXISTS (SELECT 1 FROM pg_publication_tables
                            WHERE pubname = 'powersync' AND schemaname = 'public' AND tablename = t) THEN
                EXECUTE format('ALTER PUBLICATION powersync ADD TABLE public.%I', t);
            END IF;
        END LOOP;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime' AND NOT puballtables)
       AND NOT EXISTS (SELECT 1 FROM pg_publication_tables
                        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'bar_redemptions') THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.bar_redemptions;
    END IF;
END;
$$;

COMMIT;
