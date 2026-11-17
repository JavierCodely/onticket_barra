-- =====================================================================
-- ONTICKET - 28: RECARGAS Y DEVOLUCIONES DESDE LA BARRA (PWA)
-- Requiere: 01 a 27.
--
-- Decidido por el duenio del proyecto el 2026-11-17:
--   * El bartender puede, desde la PWA de barra, RECARGAR su barra desde
--     el deposito y DEVOLVER al deposito, tambien SIN INTERNET: se
--     sincroniza despues.
--   * Queda registrado quien lo hizo: los dos movimientos del libro de
--     stock llevan al bartender como actor y se ven en Inicio y cierre y
--     en el Historial del panel.
--   * Ve el historial de escaneos de TODAS las barras de la noche en curso.
--
-- A) bar_stock_transfers: una fila por recarga o devolucion, con el id
--    generado en la PWA (regla 13). Solo agregar. Al insertarla, la base
--    crea las dos lineas del libro (transfer_out en el origen y
--    transfer_in en el destino): nadie escribe el saldo (regla 10).
-- B) Sin internet no se puede saber si el deposito alcanzaba: el servidor
--    NO rechaza (regla 15). Guarda el saldo del origen al recibir
--    (source_balance) y la vista de control marca lo que no alcanzaba.
--    El stock puede quedar negativo y abre su alerta (regla 11).
-- C) bar_redemptions.night_id: la noche del escaneo, la sella el servidor.
--    Con ella la PWA baja los escaneos de la noche aunque la venta todavia
--    no haya llegado ("Sin Internet").
-- D) Vista de control v_bar_stock_transfer_issues.
-- =====================================================================
BEGIN;

-- =====================================================================
-- A) TRANSFERENCIAS DESDE LA BARRA
-- =====================================================================
CREATE TABLE public.bar_stock_transfers (
    id                   uuid        PRIMARY KEY,             -- generado en la PWA
    club_id              uuid        NOT NULL REFERENCES public.clubs (id),
    location_id          uuid        NOT NULL,                -- la barra (del JWT)
    storage_location_id  uuid        NOT NULL,                -- el deposito
    product_id           uuid        NOT NULL,
    direction            text        NOT NULL,                -- to_bar = recarga; to_storage = devolucion
    quantity             integer     NOT NULL,                -- unidades, siempre positivas
    user_id              uuid        NOT NULL,                -- el bartender (del JWT)
    night_id             uuid,                                -- la pone el servidor
    source_balance       integer,                             -- saldo del origen al recibir (servidor)
    occurred_at          timestamptz NOT NULL,                -- hora de la PWA
    received_at          timestamptz NOT NULL DEFAULT now(),  -- hora del servidor (regla 19)
    CONSTRAINT bar_stock_transfers_direction_check CHECK (direction IN ('to_bar', 'to_storage')),
    CONSTRAINT bar_stock_transfers_quantity_check  CHECK (quantity BETWEEN 1 AND 100000),
    CONSTRAINT bar_stock_transfers_id_club_unique  UNIQUE (id, club_id),
    CONSTRAINT bar_stock_transfers_location_fk
        FOREIGN KEY (location_id, club_id) REFERENCES public.inventory_locations (id, club_id),
    CONSTRAINT bar_stock_transfers_storage_fk
        FOREIGN KEY (storage_location_id, club_id) REFERENCES public.inventory_locations (id, club_id),
    CONSTRAINT bar_stock_transfers_product_fk
        FOREIGN KEY (product_id, club_id) REFERENCES public.products (id, club_id),
    CONSTRAINT bar_stock_transfers_user_fk
        FOREIGN KEY (user_id, club_id) REFERENCES public.users (id, club_id),
    CONSTRAINT bar_stock_transfers_night_fk
        FOREIGN KEY (night_id, club_id) REFERENCES public.club_nights (id, club_id)
);
COMMENT ON TABLE public.bar_stock_transfers IS
    'Recargas (deposito -> barra) y devoluciones (barra -> deposito) hechas por el bartender en la PWA. Solo agregar.';
COMMENT ON COLUMN public.bar_stock_transfers.source_balance IS
    'Saldo del origen cuando llego al servidor (antes de aplicarla). Menor que quantity = no alcanzaba.';

CREATE INDEX idx_bar_stock_transfers_club     ON public.bar_stock_transfers (club_id);
CREATE INDEX idx_bar_stock_transfers_location ON public.bar_stock_transfers (location_id, club_id);
CREATE INDEX idx_bar_stock_transfers_storage  ON public.bar_stock_transfers (storage_location_id, club_id);
CREATE INDEX idx_bar_stock_transfers_product  ON public.bar_stock_transfers (product_id, club_id);
CREATE INDEX idx_bar_stock_transfers_user     ON public.bar_stock_transfers (user_id, club_id);
CREATE INDEX idx_bar_stock_transfers_night    ON public.bar_stock_transfers (night_id, club_id);

-- Cada linea del libro sabe de que transferencia de barra salio.
ALTER TABLE public.inventory_movements ADD COLUMN IF NOT EXISTS bar_stock_transfer_id uuid;
ALTER TABLE public.inventory_movements
    ADD CONSTRAINT inventory_movements_bar_transfer_fk
        FOREIGN KEY (bar_stock_transfer_id, club_id) REFERENCES public.bar_stock_transfers (id, club_id);
CREATE INDEX IF NOT EXISTS idx_inventory_movements_bar_transfer
    ON public.inventory_movements (bar_stock_transfer_id, club_id);
-- Una salida y una entrada por transferencia, nunca mas.
CREATE UNIQUE INDEX IF NOT EXISTS uq_inventory_movements_bar_transfer_type
    ON public.inventory_movements (bar_stock_transfer_id, movement_type)
    WHERE bar_stock_transfer_id IS NOT NULL;
COMMENT ON COLUMN public.inventory_movements.bar_stock_transfer_id IS
    'Transferencia hecha desde la PWA de barra que genero esta linea (la pone la base).';

-- A1) Antes de insertar: origen y destino validos, hora, noche y saldo del
--     origen. El candado sobre el saldo ordena dos recargas simultaneas
--     del mismo producto: la segunda ve el saldo que dejo la primera.
CREATE OR REPLACE FUNCTION private.bar_stock_transfer_check()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_origen uuid;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.inventory_locations l
                    WHERE l.id = NEW.location_id AND l.club_id = NEW.club_id AND l.kind = 'bar') THEN
        RAISE EXCEPTION 'La recarga se hace en una barra' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.inventory_locations l
                    WHERE l.id = NEW.storage_location_id AND l.club_id = NEW.club_id AND l.kind = 'storage') THEN
        RAISE EXCEPTION 'La recarga sale de un deposito' USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM public.products p
                WHERE p.id = NEW.product_id AND p.club_id = NEW.club_id AND p.kind = 'combo') THEN
        RAISE EXCEPTION 'Un combo no tiene stock propio: se recargan sus productos'
            USING ERRCODE = 'check_violation';
    END IF;

    NEW.received_at := clock_timestamp();
    NEW.night_id := (SELECT n.id FROM public.club_nights n
                      WHERE n.club_id = NEW.club_id AND n.ended_at IS NULL
                      ORDER BY n.started_at DESC LIMIT 1);

    v_origen := CASE WHEN NEW.direction = 'to_bar' THEN NEW.storage_location_id ELSE NEW.location_id END;
    PERFORM pg_advisory_xact_lock(hashtextextended('stock:' || v_origen::text || ':' || NEW.product_id::text, 0));
    NEW.source_balance := COALESCE((SELECT b.quantity FROM public.inventory_balances b
                                     WHERE b.location_id = v_origen AND b.product_id = NEW.product_id), 0);
    RETURN NEW;
END;
$$;
CREATE TRIGGER trg_bar_stock_transfers_check
    BEFORE INSERT ON public.bar_stock_transfers
    FOR EACH ROW EXECUTE FUNCTION private.bar_stock_transfer_check();

-- A2) Despues de insertar: las dos lineas del libro, firmadas por el
--     bartender. Con la hora de la PWA: es cuando paso de verdad (Inicio y
--     cierre cuenta las recargas dentro del horario de la noche).
CREATE OR REPLACE FUNCTION private.bar_stock_transfer_apply()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_desde uuid;
    v_hacia uuid;
    v_nota  text;
BEGIN
    IF NEW.direction = 'to_bar' THEN
        v_desde := NEW.storage_location_id; v_hacia := NEW.location_id; v_nota := 'Recarga desde la barra';
    ELSE
        v_desde := NEW.location_id; v_hacia := NEW.storage_location_id; v_nota := 'Devolucion desde la barra';
    END IF;

    INSERT INTO public.inventory_movements
        (club_id, location_id, product_id, movement_type, quantity, note,
         actor_type, actor_id, occurred_at, bar_stock_transfer_id)
    VALUES
        (NEW.club_id, v_desde, NEW.product_id, 'transfer_out', -NEW.quantity, v_nota,
         'user', NEW.user_id, NEW.occurred_at, NEW.id),
        (NEW.club_id, v_hacia, NEW.product_id, 'transfer_in',   NEW.quantity, v_nota,
         'user', NEW.user_id, NEW.occurred_at, NEW.id);
    RETURN NULL;
END;
$$;
CREATE TRIGGER trg_bar_stock_transfers_apply
    AFTER INSERT ON public.bar_stock_transfers
    FOR EACH ROW EXECUTE FUNCTION private.bar_stock_transfer_apply();

-- A3) Libro de solo agregar.
CREATE TRIGGER trg_bar_stock_transfers_append_only
    BEFORE UPDATE OR DELETE ON public.bar_stock_transfers
    FOR EACH ROW EXECUTE FUNCTION private.forbid_update_delete();


-- =====================================================================
-- C) NOCHE DE CADA ESCANEO
-- =====================================================================
ALTER TABLE public.bar_redemptions ADD COLUMN IF NOT EXISTS night_id uuid;
ALTER TABLE public.bar_redemptions
    ADD CONSTRAINT bar_redemptions_night_fk
        FOREIGN KEY (night_id, club_id) REFERENCES public.club_nights (id, club_id);
CREATE INDEX IF NOT EXISTS idx_bar_redemptions_night ON public.bar_redemptions (night_id, club_id);
COMMENT ON COLUMN public.bar_redemptions.night_id IS
    'Noche abierta cuando el escaneo llego al servidor (la pone la base). NULL si no habia.';

-- Los escaneos que ya estaban quedan con NULL: bar_redemptions es solo
-- agregar y no se reescribe la historia.

CREATE OR REPLACE FUNCTION private.bar_redemption_stamp_night()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    -- Siempre lo pone la base: lo que mande quien inserta se ignora.
    NEW.night_id := (SELECT n.id FROM public.club_nights n
                      WHERE n.club_id = NEW.club_id AND n.ended_at IS NULL
                      ORDER BY n.started_at DESC LIMIT 1);
    RETURN NEW;
END;
$$;
CREATE TRIGGER trg_bar_redemptions_stamp_night
    BEFORE INSERT ON public.bar_redemptions
    FOR EACH ROW EXECUTE FUNCTION private.bar_redemption_stamp_night();


-- =====================================================================
-- D) VISTA DE CONTROL
-- =====================================================================
--   insufficient_source  el origen no alcanzaba cuando llego al servidor
--                        (dos barras recargaron lo mismo sin conexion, o
--                        se devolvio mas de lo que habia en la barra)
--   outside_night        llego sin noche abierta
-- No se rechaza nada (regla 15): el encargado lo revisa.
CREATE OR REPLACE VIEW public.v_bar_stock_transfer_issues
WITH (security_invoker = true) AS
SELECT 'insufficient_source'::text AS issue, t.club_id, t.id AS transfer_id, t.direction,
       t.location_id, t.storage_location_id, t.product_id, t.quantity, t.source_balance,
       t.user_id, t.night_id, t.occurred_at, t.received_at
  FROM public.bar_stock_transfers t
 WHERE t.source_balance < t.quantity
UNION ALL
SELECT 'outside_night', t.club_id, t.id, t.direction,
       t.location_id, t.storage_location_id, t.product_id, t.quantity, t.source_balance,
       t.user_id, t.night_id, t.occurred_at, t.received_at
  FROM public.bar_stock_transfers t
 WHERE t.night_id IS NULL;
COMMENT ON VIEW public.v_bar_stock_transfer_issues IS
    'Control de recargas y devoluciones desde la barra: origen sin stock suficiente al recibir, fuera de noche.';


-- =====================================================================
-- E) SEGURIDAD
-- El panel solo LEE. Escribe pos-upload (service_role) con el JWT del
-- bartender: barra y persona salen del token, no del aparato.
-- =====================================================================
ALTER TABLE public.bar_stock_transfers ENABLE ROW LEVEL SECURITY;
CREATE POLICY bar_stock_transfers_select ON public.bar_stock_transfers
    FOR SELECT TO authenticated USING (club_id IN (SELECT private.visible_club_ids()));

REVOKE ALL ON public.bar_stock_transfers FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.bar_stock_transfers TO service_role;
GRANT SELECT ON public.bar_stock_transfers TO authenticated;

REVOKE ALL ON public.v_bar_stock_transfer_issues FROM PUBLIC, anon;
GRANT SELECT ON public.v_bar_stock_transfer_issues TO authenticated, service_role;

-- inventory_movements.bar_stock_transfer_id: el panel inserta por columna
-- (08) y esta no esta en su lista: no la puede escribir.

REVOKE EXECUTE ON FUNCTION private.bar_stock_transfer_check()    FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.bar_stock_transfer_apply()    FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.bar_redemption_stamp_night() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.bar_stock_transfer_check()    TO service_role;
GRANT EXECUTE ON FUNCTION private.bar_stock_transfer_apply()    TO service_role;
GRANT EXECUTE ON FUNCTION private.bar_redemption_stamp_night() TO service_role;


-- =====================================================================
-- F) PUBLICACION: la PWA ve sus recargas (para mostrar el stock con lo
--    que todavia no subio) y los saldos.
-- =====================================================================
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'powersync')
       AND NOT EXISTS (SELECT 1 FROM pg_publication_tables
                        WHERE pubname = 'powersync' AND schemaname = 'public' AND tablename = 'bar_stock_transfers') THEN
        ALTER PUBLICATION powersync ADD TABLE public.bar_stock_transfers;
    END IF;
END;
$$;


-- El usuario de replicacion que crea la configuracion guiada de PowerSync
-- (powersync_<algo>) recibio SELECT solo sobre las tablas que existian ese
-- dia: sin esto, PowerSync responde "permission denied for table
-- bar_stock_transfers". Solo lectura; no hace nada si no hay ese usuario.
DO $$
DECLARE
    r record;
BEGIN
    FOR r IN SELECT rolname FROM pg_roles WHERE rolreplication AND rolname LIKE 'powersync%' LOOP
        EXECUTE format('GRANT SELECT ON public.bar_stock_transfers TO %I', r.rolname);
    END LOOP;
END;
$$;

COMMIT;
