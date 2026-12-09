-- =====================================================================
-- ONTICKET - 37: PLANO DEL CLUB (PISOS, SECTORES, MESAS) Y VENTA DE MESAS
-- Requiere: 01 a 36
--
-- Decidido por el duenio del proyecto el 2026-12-08: el administrador o
-- el encargado dibuja el lugar en el panel (editor SVG propio, sin
-- libreria):
--   venue_floors   pisos del club, con su tamanio en metros y el contorno
--                  del lugar (poligono; NULL = el rectangulo entero)
--   venue_sectors  sectores de un piso: poligono, nombre y color
--   venue_items    lo que se coloca en el piso: mesas (numero, nombre,
--                  lugares, precio e inicio de consumicion que carga el
--                  administrador), escenario, cabina de DJ, banios, barra,
--                  entrada y escalera. Rectangulo o circulo, con rotacion.
--                  El sector de un elemento lo calcula la base: el sector
--                  del mismo piso que contiene su centro.
--   table_bookings venta de una mesa en una noche: la hace el Cajero Movil
--                  (archivo 38) y es tambien una venta de su caja (mismo
--                  id). Foto del precio y del inicio de consumicion. Una
--                  vigente por mesa y noche; se cancela con motivo, no se
--                  borra (la venta queda: reembolso futuro). Solo la
--                  inserta la base (archivo 38); el panel solo la cancela.
--
-- Coordenadas en metros desde la esquina superior izquierda del piso.
-- El numero de mesa es unico por club (entre las mesas vigentes); se
-- puede intercambiar entre dos mesas al guardar (UNIQUE diferida).
-- El panel guarda un piso entero con public.venue_floor_save: una sola
-- transaccion y control de revision (dos personas editando el mismo piso
-- no se pisan sin aviso).
-- Nada se borra: pisos, sectores y elementos se dan de baja (deleted_at);
-- la venta de una mesa guarda la foto del numero y el nombre (regla 7).
-- =====================================================================
BEGIN;

-- ---------------------------------------------------------------------
-- A) Funciones puras de geometria (no leen tablas)
-- ---------------------------------------------------------------------
-- Poligono valido: arreglo de 3 a 100 puntos [x, y], cada uno entre 0 y 500.
CREATE OR REPLACE FUNCTION private.venue_polygon_ok(p_points jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
    v_pt jsonb;
BEGIN
    IF p_points IS NULL OR jsonb_typeof(p_points) <> 'array' THEN
        RETURN false;
    END IF;
    IF jsonb_array_length(p_points) NOT BETWEEN 3 AND 100 THEN
        RETURN false;
    END IF;
    FOR v_pt IN SELECT e FROM jsonb_array_elements(p_points) e LOOP
        IF jsonb_typeof(v_pt) <> 'array' OR jsonb_array_length(v_pt) <> 2
           OR jsonb_typeof(v_pt -> 0) <> 'number' OR jsonb_typeof(v_pt -> 1) <> 'number' THEN
            RETURN false;
        END IF;
        IF (v_pt ->> 0)::numeric NOT BETWEEN 0 AND 500 OR (v_pt ->> 1)::numeric NOT BETWEEN 0 AND 500 THEN
            RETURN false;
        END IF;
    END LOOP;
    RETURN true;
END;
$$;

-- Punto dentro de un poligono (rayo hacia la derecha; el borde puede caer
-- de cualquier lado). Poligono invalido = false.
CREATE OR REPLACE FUNCTION private.venue_point_in_polygon(p_x numeric, p_y numeric, p_points jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
    v_n      int;
    v_i      int;
    v_j      int;
    v_xi     numeric;
    v_yi     numeric;
    v_xj     numeric;
    v_yj     numeric;
    v_inside boolean := false;
BEGIN
    IF NOT private.venue_polygon_ok(p_points) OR p_x IS NULL OR p_y IS NULL THEN
        RETURN false;
    END IF;
    v_n := jsonb_array_length(p_points);
    v_j := v_n - 1;
    FOR v_i IN 0 .. v_n - 1 LOOP
        v_xi := (p_points -> v_i ->> 0)::numeric;
        v_yi := (p_points -> v_i ->> 1)::numeric;
        v_xj := (p_points -> v_j ->> 0)::numeric;
        v_yj := (p_points -> v_j ->> 1)::numeric;
        IF ((v_yi > p_y) <> (v_yj > p_y))
           AND p_x < (v_xj - v_xi) * (p_y - v_yi) / (v_yj - v_yi) + v_xi THEN
            v_inside := NOT v_inside;
        END IF;
        v_j := v_i;
    END LOOP;
    RETURN v_inside;
END;
$$;


-- ---------------------------------------------------------------------
-- B) Tablas
-- ---------------------------------------------------------------------
CREATE TABLE public.venue_floors (
    id          uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
    club_id     uuid         NOT NULL REFERENCES public.clubs (id),
    name        text         NOT NULL,
    sort_order  integer      NOT NULL DEFAULT 0,
    width       numeric(7,2) NOT NULL DEFAULT 40,
    height      numeric(7,2) NOT NULL DEFAULT 25,
    outline     jsonb,
    revision    integer      NOT NULL DEFAULT 0,
    deleted_at  timestamptz,
    created_at  timestamptz  NOT NULL DEFAULT now(),
    updated_at  timestamptz  NOT NULL DEFAULT now(),
    CONSTRAINT venue_floors_name_check CHECK (btrim(name) <> '' AND char_length(name) <= 60),
    CONSTRAINT venue_floors_size_check CHECK (width BETWEEN 5 AND 500 AND height BETWEEN 5 AND 500),
    CONSTRAINT venue_floors_id_club_unique UNIQUE (id, club_id)
);
COMMENT ON TABLE public.venue_floors IS
    'Pisos del plano del club (metros) con el contorno del lugar. Se dan de baja, no se borran.';
CREATE INDEX idx_venue_floors_club ON public.venue_floors (club_id, sort_order);
CREATE UNIQUE INDEX uq_venue_floors_club_name
    ON public.venue_floors (club_id, lower(btrim(name))) WHERE deleted_at IS NULL;

CREATE TABLE public.venue_sectors (
    id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    club_id     uuid        NOT NULL REFERENCES public.clubs (id),
    floor_id    uuid        NOT NULL,
    name        text        NOT NULL,
    color       text        NOT NULL,
    points      jsonb       NOT NULL,
    sort_order  integer     NOT NULL DEFAULT 0,
    deleted_at  timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT venue_sectors_name_check  CHECK (btrim(name) <> '' AND char_length(name) <= 60),
    CONSTRAINT venue_sectors_color_check CHECK (color ~ '^#[0-9a-f]{6}$'),
    CONSTRAINT venue_sectors_id_club_unique UNIQUE (id, club_id),
    CONSTRAINT venue_sectors_floor_fk
        FOREIGN KEY (floor_id, club_id) REFERENCES public.venue_floors (id, club_id)
);
COMMENT ON TABLE public.venue_sectors IS
    'Sectores de un piso: poligono en metros, nombre y color. Se dan de baja, no se borran.';
CREATE INDEX idx_venue_sectors_club  ON public.venue_sectors (club_id);
CREATE INDEX idx_venue_sectors_floor ON public.venue_sectors (floor_id, club_id);

CREATE TABLE public.venue_items (
    id            uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
    club_id       uuid         NOT NULL REFERENCES public.clubs (id),
    floor_id      uuid         NOT NULL,
    sector_id     uuid,
    kind          text         NOT NULL,
    shape         text         NOT NULL DEFAULT 'rect',
    x             numeric(7,2) NOT NULL,
    y             numeric(7,2) NOT NULL,
    width         numeric(7,2) NOT NULL,
    height        numeric(7,2) NOT NULL,
    rotation      numeric(5,1) NOT NULL DEFAULT 0,
    label         text,
    table_number  integer,
    seats         integer,
    price               numeric(12,2),   -- precio de la mesa por noche (solo mesas; NULL = no se vende)
    consumption_amount  numeric(12,2),   -- inicio de consumicion incluido (NULL = desactivado)
    deleted_at    timestamptz,
    created_at    timestamptz  NOT NULL DEFAULT now(),
    updated_at    timestamptz  NOT NULL DEFAULT now(),
    CONSTRAINT venue_items_kind_check  CHECK (kind IN ('table', 'stage', 'dj', 'bathroom', 'bar', 'entrance', 'stairs')),
    CONSTRAINT venue_items_shape_check CHECK (shape IN ('rect', 'circle')),
    CONSTRAINT venue_items_position_check CHECK (x BETWEEN 0 AND 500 AND y BETWEEN 0 AND 500),
    CONSTRAINT venue_items_size_check  CHECK (width BETWEEN 0.2 AND 200 AND height BETWEEN 0.2 AND 200),
    CONSTRAINT venue_items_rotation_check CHECK (rotation >= 0 AND rotation < 360),
    CONSTRAINT venue_items_label_check CHECK (label IS NULL OR (btrim(label) <> '' AND char_length(label) <= 40)),
    -- Una mesa vigente lleva numero; los demas elementos no llevan numero ni lugares.
    CONSTRAINT venue_items_table_check CHECK (
        (kind = 'table' AND (table_number IS NOT NULL OR deleted_at IS NOT NULL))
        OR (kind <> 'table' AND table_number IS NULL AND seats IS NULL)),
    CONSTRAINT venue_items_table_number_range CHECK (table_number IS NULL OR table_number BETWEEN 1 AND 9999),
    CONSTRAINT venue_items_seats_check CHECK (seats IS NULL OR seats BETWEEN 1 AND 100),
    -- Precio e inicio de consumicion: solo mesas; el inicio no supera el precio.
    CONSTRAINT venue_items_price_check CHECK (
        (kind = 'table' OR (price IS NULL AND consumption_amount IS NULL))
        AND (price IS NULL OR price BETWEEN 1 AND 99999999)
        AND (consumption_amount IS NULL
             OR (consumption_amount > 0 AND price IS NOT NULL AND consumption_amount <= price))),
    -- Diferida: al guardar un piso se pueden intercambiar numeros entre mesas.
    CONSTRAINT venue_items_table_number_unique UNIQUE (club_id, table_number) DEFERRABLE INITIALLY DEFERRED,
    CONSTRAINT venue_items_id_club_unique UNIQUE (id, club_id),
    CONSTRAINT venue_items_floor_fk
        FOREIGN KEY (floor_id, club_id) REFERENCES public.venue_floors (id, club_id),
    CONSTRAINT venue_items_sector_fk
        FOREIGN KEY (sector_id, club_id) REFERENCES public.venue_sectors (id, club_id)
);
COMMENT ON TABLE public.venue_items IS
    'Elementos del plano: mesas (numero unico por club), escenario, DJ, banios, barra, entrada, escalera. El sector lo calcula la base.';
CREATE INDEX idx_venue_items_club   ON public.venue_items (club_id);
CREATE INDEX idx_venue_items_floor  ON public.venue_items (floor_id, club_id);
CREATE INDEX idx_venue_items_sector ON public.venue_items (sector_id, club_id);

CREATE TABLE public.table_bookings (
    id                   uuid          PRIMARY KEY,     -- = id del cobro y de la venta (archivo 38)
    club_id              uuid          NOT NULL REFERENCES public.clubs (id),
    night_id             uuid          NOT NULL,
    item_id              uuid          NOT NULL,
    table_number         integer       NOT NULL,        -- foto (regla 7)
    table_label          text,                          -- foto
    price                numeric(12,2) NOT NULL,        -- foto del precio de la mesa
    consumption_amount   numeric(12,2) NOT NULL DEFAULT 0,  -- foto del inicio de consumicion (0 = sin inicio)
    customer_name        text,
    cash_register_id     uuid          NOT NULL,        -- caja que la cobro (ej. Caja Mesas)
    sold_by_user_id      uuid          NOT NULL,        -- Cajero Movil
    sale_id              uuid          NOT NULL,
    created_at           timestamptz   NOT NULL DEFAULT now(),
    cancelled_at         timestamptz,
    cancelled_by_type    text,
    cancelled_by_id      uuid,
    cancel_reason        text,
    CONSTRAINT table_bookings_price_check CHECK (price > 0),
    CONSTRAINT table_bookings_consumption_check CHECK (consumption_amount >= 0 AND consumption_amount <= price),
    CONSTRAINT table_bookings_customer_check CHECK (customer_name IS NULL OR char_length(customer_name) <= 80),
    CONSTRAINT table_bookings_sale_is_booking CHECK (sale_id = id),
    CONSTRAINT table_bookings_cancel_check CHECK (
        (cancelled_at IS NULL AND cancel_reason IS NULL AND cancelled_by_type IS NULL AND cancelled_by_id IS NULL)
        OR (cancelled_at IS NOT NULL AND cancel_reason IS NOT NULL AND btrim(cancel_reason) <> ''
            AND char_length(cancel_reason) <= 200)),
    CONSTRAINT table_bookings_id_club_unique UNIQUE (id, club_id),
    CONSTRAINT table_bookings_night_fk
        FOREIGN KEY (night_id, club_id) REFERENCES public.club_nights (id, club_id),
    CONSTRAINT table_bookings_item_fk
        FOREIGN KEY (item_id, club_id) REFERENCES public.venue_items (id, club_id),
    CONSTRAINT table_bookings_register_fk
        FOREIGN KEY (cash_register_id, club_id) REFERENCES public.cash_registers (id, club_id),
    CONSTRAINT table_bookings_seller_fk
        FOREIGN KEY (sold_by_user_id, club_id) REFERENCES public.users (id, club_id),
    CONSTRAINT table_bookings_sale_fk
        FOREIGN KEY (sale_id, club_id) REFERENCES public.sales (id, club_id)
);
COMMENT ON TABLE public.table_bookings IS
    'Venta de una mesa en una noche (la cobra el Cajero Movil; es tambien una venta). Foto del precio y del inicio de consumicion. Una vigente por mesa y noche; se cancela, no se borra.';
CREATE INDEX idx_table_bookings_club     ON public.table_bookings (club_id);
CREATE INDEX idx_table_bookings_night    ON public.table_bookings (night_id, club_id);
CREATE INDEX idx_table_bookings_item     ON public.table_bookings (item_id, club_id);
CREATE INDEX idx_table_bookings_register ON public.table_bookings (cash_register_id, club_id);
CREATE INDEX idx_table_bookings_seller   ON public.table_bookings (sold_by_user_id, club_id);
CREATE INDEX idx_table_bookings_sale     ON public.table_bookings (sale_id, club_id);
CREATE UNIQUE INDEX uq_table_bookings_one_active
    ON public.table_bookings (night_id, item_id) WHERE cancelled_at IS NULL;


-- ---------------------------------------------------------------------
-- C) Reglas
-- ---------------------------------------------------------------------
-- C1) Piso: contorno valido; cada cambio sube la revision; una baja no
--     vuelve; no se da de baja con una mesa vendida en la noche abierta.
CREATE OR REPLACE FUNCTION private.venue_floor_before_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF NEW.outline IS NOT NULL AND NOT private.venue_polygon_ok(NEW.outline) THEN
        RAISE EXCEPTION 'El contorno del piso no es valido (de 3 a 100 puntos entre 0 y 500 m)'
            USING ERRCODE = 'check_violation';
    END IF;
    IF TG_OP = 'INSERT' THEN
        NEW.revision := 0;
        NEW.deleted_at := NULL;
        RETURN NEW;
    END IF;
    IF OLD.deleted_at IS NOT NULL THEN
        RAISE EXCEPTION 'El piso esta dado de baja: no cambia mas' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.deleted_at IS NOT NULL THEN
        IF EXISTS (SELECT 1 FROM public.table_bookings b
                     JOIN public.venue_items i ON i.id = b.item_id AND i.club_id = b.club_id
                     JOIN public.club_nights n ON n.id = b.night_id AND n.club_id = b.club_id
                    WHERE i.floor_id = NEW.id AND b.cancelled_at IS NULL AND n.ended_at IS NULL) THEN
            RAISE EXCEPTION 'El piso tiene mesas vendidas en la noche en curso: no se puede dar de baja'
                USING ERRCODE = 'check_violation';
        END IF;
        NEW.deleted_at := now();
    END IF;
    NEW.revision := OLD.revision + 1;
    RETURN NEW;
END;
$$;

-- C2) Al dar de baja un piso, bajan sus sectores y elementos.
--     SECURITY DEFINER: escribe filas con el mismo permiso que el piso.
CREATE OR REPLACE FUNCTION private.venue_floor_after_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_actor_type text;
    v_actor_id   uuid;
BEGIN
    IF TG_OP = 'UPDATE' AND NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
        UPDATE public.venue_items SET deleted_at = NEW.deleted_at
         WHERE floor_id = NEW.id AND club_id = NEW.club_id AND deleted_at IS NULL;
        UPDATE public.venue_sectors SET deleted_at = NEW.deleted_at
         WHERE floor_id = NEW.id AND club_id = NEW.club_id AND deleted_at IS NULL;
    END IF;

    SELECT a.actor_type, a.actor_id INTO v_actor_type, v_actor_id FROM private.current_actor() a;
    IF v_actor_id IS NULL THEN
        RETURN NULL;
    END IF;
    INSERT INTO public.audit_log (club_id, actor_type, actor_id, action, entity_type, entity_id, details)
    VALUES (
        NEW.club_id, v_actor_type, v_actor_id,
        CASE WHEN TG_OP = 'INSERT' THEN 'venue_floor.created'
             WHEN NEW.deleted_at IS NOT NULL THEN 'venue_floor.deleted'
             ELSE 'venue_floor.updated' END,
        'venue_floor', NEW.id,
        jsonb_strip_nulls(jsonb_build_object(
            'name', CASE WHEN TG_OP = 'UPDATE' AND NEW.name IS DISTINCT FROM OLD.name
                         THEN jsonb_build_object('from', OLD.name, 'to', NEW.name)
                         ELSE to_jsonb(NEW.name) END,
            'revision', NEW.revision,
            'tables', (SELECT count(*) FROM public.venue_items i
                        WHERE i.floor_id = NEW.id AND i.club_id = NEW.club_id
                          AND i.kind = 'table' AND i.deleted_at IS NULL))));
    RETURN NULL;
END;
$$;

CREATE TRIGGER trg_venue_floors_validate
    BEFORE INSERT OR UPDATE ON public.venue_floors
    FOR EACH ROW EXECUTE FUNCTION private.venue_floor_before_write();
CREATE TRIGGER trg_venue_floors_club_fixed
    BEFORE UPDATE OF club_id ON public.venue_floors
    FOR EACH ROW EXECUTE FUNCTION private.forbid_club_change();
CREATE TRIGGER trg_venue_floors_updated_at
    BEFORE UPDATE ON public.venue_floors
    FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();
CREATE TRIGGER trg_venue_floors_after_write
    AFTER INSERT OR UPDATE ON public.venue_floors
    FOR EACH ROW EXECUTE FUNCTION private.venue_floor_after_write();

-- C3) Sector: piso vigente del club, poligono valido, no cambia de piso,
--     una baja no vuelve.
CREATE OR REPLACE FUNCTION private.venue_sector_before_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.floor_id IS DISTINCT FROM OLD.floor_id THEN
            RAISE EXCEPTION 'El sector no cambia de piso' USING ERRCODE = 'check_violation';
        END IF;
        IF OLD.deleted_at IS NOT NULL THEN
            RAISE EXCEPTION 'El sector esta dado de baja: no cambia mas' USING ERRCODE = 'check_violation';
        END IF;
        IF NEW.deleted_at IS NOT NULL THEN
            NEW.deleted_at := now();
            RETURN NEW;
        END IF;
    ELSE
        NEW.deleted_at := NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.venue_floors f
                    WHERE f.id = NEW.floor_id AND f.club_id = NEW.club_id AND f.deleted_at IS NULL) THEN
        RAISE EXCEPTION 'El piso no existe o esta dado de baja' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT private.venue_polygon_ok(NEW.points) THEN
        RAISE EXCEPTION 'El sector no es valido (de 3 a 100 puntos entre 0 y 500 m)'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

-- C4) Si un sector cambia de forma o se da de baja, los elementos de su
--     piso vuelven a calcular su sector (el trigger de venue_items lo hace).
--     SECURITY DEFINER: el panel no escribe venue_items.sector_id.
CREATE OR REPLACE FUNCTION private.venue_sector_after_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    UPDATE public.venue_items i SET sector_id = NULL
     WHERE i.floor_id = NEW.floor_id AND i.club_id = NEW.club_id AND i.deleted_at IS NULL;
    RETURN NULL;
END;
$$;

CREATE TRIGGER trg_venue_sectors_validate
    BEFORE INSERT OR UPDATE ON public.venue_sectors
    FOR EACH ROW EXECUTE FUNCTION private.venue_sector_before_write();
CREATE TRIGGER trg_venue_sectors_club_fixed
    BEFORE UPDATE OF club_id ON public.venue_sectors
    FOR EACH ROW EXECUTE FUNCTION private.forbid_club_change();
CREATE TRIGGER trg_venue_sectors_updated_at
    BEFORE UPDATE ON public.venue_sectors
    FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();
CREATE TRIGGER trg_venue_sectors_items
    AFTER INSERT OR UPDATE OF points, deleted_at ON public.venue_sectors
    FOR EACH ROW EXECUTE FUNCTION private.venue_sector_after_write();

-- C5) Elemento: piso vigente del club, no cambia de piso ni de tipo, una
--     baja no vuelve y libera el numero de mesa; una mesa vendida en la
--     noche abierta no se da de baja. El sector lo pone la base (el ultimo
--     sector del piso, por orden, que contiene el centro).
CREATE OR REPLACE FUNCTION private.venue_item_before_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.floor_id IS DISTINCT FROM OLD.floor_id OR NEW.kind IS DISTINCT FROM OLD.kind THEN
            RAISE EXCEPTION 'El elemento no cambia de piso ni de tipo' USING ERRCODE = 'check_violation';
        END IF;
        IF OLD.deleted_at IS NOT NULL THEN
            RAISE EXCEPTION 'El elemento esta dado de baja: no cambia mas' USING ERRCODE = 'check_violation';
        END IF;
        IF NEW.deleted_at IS NOT NULL THEN
            IF EXISTS (SELECT 1 FROM public.table_bookings b
                         JOIN public.club_nights n ON n.id = b.night_id AND n.club_id = b.club_id
                        WHERE b.item_id = NEW.id AND b.club_id = NEW.club_id
                          AND b.cancelled_at IS NULL AND n.ended_at IS NULL) THEN
                RAISE EXCEPTION 'La mesa % esta vendida en la noche en curso: no se puede quitar', OLD.table_number
                    USING ERRCODE = 'check_violation';
            END IF;
            NEW.deleted_at   := now();
            NEW.table_number := NULL;
            NEW.sector_id    := NULL;
            RETURN NEW;
        END IF;
    ELSE
        NEW.deleted_at := NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.venue_floors f
                    WHERE f.id = NEW.floor_id AND f.club_id = NEW.club_id AND f.deleted_at IS NULL) THEN
        RAISE EXCEPTION 'El piso no existe o esta dado de baja' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.kind <> 'table' THEN
        NEW.table_number := NULL;
        NEW.seats := NULL;
        NEW.price := NULL;
        NEW.consumption_amount := NULL;
    ELSIF NEW.table_number IS NULL THEN
        RAISE EXCEPTION 'La mesa necesita un numero' USING ERRCODE = 'check_violation';
    END IF;
    NEW.sector_id := (
        SELECT s.id FROM public.venue_sectors s
         WHERE s.floor_id = NEW.floor_id AND s.club_id = NEW.club_id AND s.deleted_at IS NULL
           AND private.venue_point_in_polygon(NEW.x + NEW.width / 2, NEW.y + NEW.height / 2, s.points)
         ORDER BY s.sort_order DESC, s.created_at DESC, s.id
         LIMIT 1);
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_venue_items_validate
    BEFORE INSERT OR UPDATE ON public.venue_items
    FOR EACH ROW EXECUTE FUNCTION private.venue_item_before_write();
CREATE TRIGGER trg_venue_items_club_fixed
    BEFORE UPDATE OF club_id ON public.venue_items
    FOR EACH ROW EXECUTE FUNCTION private.forbid_club_change();
CREATE TRIGGER trg_venue_items_updated_at
    BEFORE UPDATE ON public.venue_items
    FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

-- C6) Venta de mesa: la inserta la base al cobrarla el Cajero Movil
--     (archivo 38, solo service_role) con la foto del cobro. Despues solo
--     se cancela (una vez, con motivo; la venta queda). No se borra.
CREATE OR REPLACE FUNCTION private.table_booking_before_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_actor_type text;
    v_actor_id   uuid;
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'La venta de una mesa no se borra: se cancela' USING ERRCODE = 'check_violation';
    END IF;

    IF TG_OP = 'UPDATE' THEN
        SELECT a.actor_type, a.actor_id INTO v_actor_type, v_actor_id FROM private.current_actor() a;
        IF OLD.cancelled_at IS NOT NULL THEN
            RAISE EXCEPTION 'La venta de la mesa ya esta cancelada' USING ERRCODE = 'check_violation';
        END IF;
        IF NEW.cancelled_at IS NULL
           OR (to_jsonb(NEW) - ARRAY['cancelled_at', 'cancel_reason', 'cancelled_by_type', 'cancelled_by_id'])
              IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['cancelled_at', 'cancel_reason', 'cancelled_by_type', 'cancelled_by_id']) THEN
            RAISE EXCEPTION 'La venta de una mesa solo se cancela' USING ERRCODE = 'check_violation';
        END IF;
        IF NULLIF(btrim(NEW.cancel_reason), '') IS NULL THEN
            RAISE EXCEPTION 'Para cancelar la venta de una mesa hace falta un motivo' USING ERRCODE = 'check_violation';
        END IF;
        NEW.cancel_reason     := btrim(NEW.cancel_reason);
        NEW.cancelled_at      := now();
        NEW.cancelled_by_type := v_actor_type;
        NEW.cancelled_by_id   := v_actor_id;
        RETURN NEW;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.venue_items i
                    WHERE i.id = NEW.item_id AND i.club_id = NEW.club_id AND i.kind = 'table') THEN
        RAISE EXCEPTION 'Solo se vende una mesa del plano' USING ERRCODE = 'check_violation';
    END IF;
    NEW.customer_name := NULLIF(btrim(NEW.customer_name), '');
    NEW.created_at    := now();
    -- Puede nacer cancelada (archivo 38: un pago tardio de una mesa que ya
    -- se habia vendido a otro); entonces trae su motivo y nadie la cancelo.
    NEW.cancelled_by_type := NULL;
    NEW.cancelled_by_id   := NULL;
    NEW.cancelled_at      := CASE WHEN NEW.cancel_reason IS NOT NULL THEN now() END;
    RETURN NEW;
END;
$$;

-- Historial: la venta la firma el Cajero Movil; la cancelacion, quien cancela.
CREATE OR REPLACE FUNCTION private.table_booking_audit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_actor_type text;
    v_actor_id   uuid;
BEGIN
    IF TG_OP = 'INSERT' THEN
        v_actor_type := 'user';
        v_actor_id   := NEW.sold_by_user_id;
    ELSE
        SELECT a.actor_type, a.actor_id INTO v_actor_type, v_actor_id FROM private.current_actor() a;
        IF v_actor_id IS NULL THEN
            RETURN NULL;
        END IF;
    END IF;
    INSERT INTO public.audit_log (club_id, actor_type, actor_id, action, entity_type, entity_id, details)
    VALUES (
        NEW.club_id, v_actor_type, v_actor_id,
        CASE TG_OP WHEN 'INSERT' THEN 'table_booking.created' ELSE 'table_booking.cancelled' END,
        'table_booking', NEW.id,
        jsonb_strip_nulls(jsonb_build_object(
            'table_number', NEW.table_number,
            'price', NEW.price,
            'consumption_amount', NEW.consumption_amount,
            'reason', NEW.cancel_reason)));
    RETURN NULL;
END;
$$;

CREATE TRIGGER trg_table_bookings_validate
    BEFORE INSERT OR UPDATE OR DELETE ON public.table_bookings
    FOR EACH ROW EXECUTE FUNCTION private.table_booking_before_write();
CREATE TRIGGER trg_table_bookings_club_fixed
    BEFORE UPDATE OF club_id ON public.table_bookings
    FOR EACH ROW EXECUTE FUNCTION private.forbid_club_change();
CREATE TRIGGER trg_table_bookings_audit
    AFTER INSERT OR UPDATE ON public.table_bookings
    FOR EACH ROW EXECUTE FUNCTION private.table_booking_audit();


-- ---------------------------------------------------------------------
-- D) Guardar un piso entero (lo llama el editor del panel)
--   p_floor   {name, width, height, outline}
--   p_sectors [{id, name, color, points, sort_order}]
--   p_items   [{id, kind, shape, x, y, width, height, rotation, label, table_number, seats,
--              price, consumption_amount}]
-- Lo que no viene en la lista se da de baja. SECURITY INVOKER: corre con
-- la RLS y los permisos de quien llama. Devuelve la revision nueva.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.venue_floor_save(
    p_floor_id uuid, p_revision integer, p_floor jsonb, p_sectors jsonb, p_items jsonb)
RETURNS integer
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_floor public.venue_floors;
    v_s     jsonb;
    v_i     jsonb;
BEGIN
    IF jsonb_typeof(p_floor) IS DISTINCT FROM 'object'
       OR jsonb_typeof(p_sectors) IS DISTINCT FROM 'array'
       OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Plano mal armado' USING ERRCODE = 'check_violation';
    END IF;
    IF jsonb_array_length(p_sectors) > 200 OR jsonb_array_length(p_items) > 2000 THEN
        RAISE EXCEPTION 'El piso tiene demasiados elementos' USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_sectors || p_items) e
                WHERE jsonb_typeof(e) <> 'object' OR NULLIF(e ->> 'id', '') IS NULL) THEN
        RAISE EXCEPTION 'Cada sector y cada elemento necesita su id' USING ERRCODE = 'check_violation';
    END IF;

    SELECT * INTO v_floor FROM public.venue_floors f
     WHERE f.id = p_floor_id AND f.deleted_at IS NULL
       FOR UPDATE;
    IF v_floor.id IS NULL THEN
        RAISE EXCEPTION 'El piso no existe o esta dado de baja' USING ERRCODE = 'check_violation';
    END IF;
    IF v_floor.revision <> p_revision THEN
        RAISE EXCEPTION 'Otra persona guardo este piso mientras lo editabas: volve a cargarlo'
            USING ERRCODE = 'check_violation';
    END IF;

    -- Bajas primero (liberan numeros de mesa y sectores).
    UPDATE public.venue_items i SET deleted_at = now()
     WHERE i.floor_id = v_floor.id AND i.club_id = v_floor.club_id AND i.deleted_at IS NULL
       AND i.id NOT IN (SELECT (e ->> 'id')::uuid FROM jsonb_array_elements(p_items) e);
    UPDATE public.venue_sectors s SET deleted_at = now()
     WHERE s.floor_id = v_floor.id AND s.club_id = v_floor.club_id AND s.deleted_at IS NULL
       AND s.id NOT IN (SELECT (e ->> 'id')::uuid FROM jsonb_array_elements(p_sectors) e);

    FOR v_s IN SELECT e FROM jsonb_array_elements(p_sectors) e LOOP
        UPDATE public.venue_sectors s
           SET name = v_s ->> 'name', color = v_s ->> 'color', points = v_s -> 'points',
               sort_order = COALESCE((v_s ->> 'sort_order')::integer, 0)
         WHERE s.id = (v_s ->> 'id')::uuid AND s.floor_id = v_floor.id AND s.club_id = v_floor.club_id
           AND s.deleted_at IS NULL
           AND (s.name, s.color, s.points, s.sort_order) IS DISTINCT FROM
               (v_s ->> 'name', v_s ->> 'color', v_s -> 'points', COALESCE((v_s ->> 'sort_order')::integer, 0));
        IF NOT FOUND AND NOT EXISTS (SELECT 1 FROM public.venue_sectors s
                                      WHERE s.id = (v_s ->> 'id')::uuid AND s.floor_id = v_floor.id
                                        AND s.deleted_at IS NULL) THEN
            INSERT INTO public.venue_sectors (id, club_id, floor_id, name, color, points, sort_order)
            VALUES ((v_s ->> 'id')::uuid, v_floor.club_id, v_floor.id, v_s ->> 'name', v_s ->> 'color',
                    v_s -> 'points', COALESCE((v_s ->> 'sort_order')::integer, 0));
        END IF;
    END LOOP;

    FOR v_i IN SELECT e FROM jsonb_array_elements(p_items) e LOOP
        UPDATE public.venue_items i
           SET shape = COALESCE(v_i ->> 'shape', 'rect'),
               x = (v_i ->> 'x')::numeric, y = (v_i ->> 'y')::numeric,
               width = (v_i ->> 'width')::numeric, height = (v_i ->> 'height')::numeric,
               rotation = COALESCE((v_i ->> 'rotation')::numeric, 0),
               label = NULLIF(btrim(v_i ->> 'label'), ''),
               table_number = (v_i ->> 'table_number')::integer,
               seats = (v_i ->> 'seats')::integer,
               price = (v_i ->> 'price')::numeric,
               consumption_amount = (v_i ->> 'consumption_amount')::numeric
         WHERE i.id = (v_i ->> 'id')::uuid AND i.floor_id = v_floor.id AND i.club_id = v_floor.club_id
           AND i.deleted_at IS NULL;
        IF NOT FOUND THEN
            INSERT INTO public.venue_items (id, club_id, floor_id, kind, shape, x, y, width, height,
                                            rotation, label, table_number, seats, price, consumption_amount)
            VALUES ((v_i ->> 'id')::uuid, v_floor.club_id, v_floor.id, v_i ->> 'kind',
                    COALESCE(v_i ->> 'shape', 'rect'),
                    (v_i ->> 'x')::numeric, (v_i ->> 'y')::numeric,
                    (v_i ->> 'width')::numeric, (v_i ->> 'height')::numeric,
                    COALESCE((v_i ->> 'rotation')::numeric, 0),
                    NULLIF(btrim(v_i ->> 'label'), ''),
                    (v_i ->> 'table_number')::integer, (v_i ->> 'seats')::integer,
                    (v_i ->> 'price')::numeric, (v_i ->> 'consumption_amount')::numeric);
        END IF;
    END LOOP;

    -- Numeros de mesa repetidos: el error sale aca, no al confirmar.
    BEGIN
        SET CONSTRAINTS public.venue_items_table_number_unique IMMEDIATE;
    EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION 'Hay dos mesas con el mismo numero en el club' USING ERRCODE = 'unique_violation';
    END;
    SET CONSTRAINTS public.venue_items_table_number_unique DEFERRED;

    UPDATE public.venue_floors f
       SET name = COALESCE(NULLIF(btrim(p_floor ->> 'name'), ''), f.name),
           width = COALESCE((p_floor ->> 'width')::numeric, f.width),
           height = COALESCE((p_floor ->> 'height')::numeric, f.height),
           outline = CASE WHEN jsonb_typeof(p_floor -> 'outline') = 'array' THEN p_floor -> 'outline' END
     WHERE f.id = v_floor.id
    RETURNING f.revision INTO v_floor.revision;
    RETURN v_floor.revision;
END;
$$;
COMMENT ON FUNCTION public.venue_floor_save(uuid, integer, jsonb, jsonb, jsonb) IS
    'Guarda un piso entero del plano (sectores y elementos) en una transaccion, con control de revision.';


-- ---------------------------------------------------------------------
-- E) Seguridad
-- ---------------------------------------------------------------------
ALTER TABLE public.venue_floors   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.venue_sectors  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.venue_items    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.table_bookings ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['venue_floors', 'venue_sectors', 'venue_items', 'table_bookings'] LOOP
        EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated
                          USING (club_id IN (SELECT private.visible_club_ids()))', t || '_select', t);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated
                          WITH CHECK (club_id IN (SELECT private.visible_club_ids()))', t || '_insert', t);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated
                          USING (club_id IN (SELECT private.visible_club_ids()))
                          WITH CHECK (club_id IN (SELECT private.visible_club_ids()))', t || '_update', t);
        EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO service_role', t);
        EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    END LOOP;
END;
$$;

GRANT INSERT (id, club_id, name, sort_order, width, height, outline) ON public.venue_floors TO authenticated;
GRANT UPDATE (name, sort_order, width, height, outline, deleted_at)  ON public.venue_floors TO authenticated;
GRANT INSERT (id, club_id, floor_id, name, color, points, sort_order) ON public.venue_sectors TO authenticated;
GRANT UPDATE (name, color, points, sort_order, deleted_at)            ON public.venue_sectors TO authenticated;
GRANT INSERT (id, club_id, floor_id, kind, shape, x, y, width, height, rotation, label, table_number, seats,
              price, consumption_amount)
    ON public.venue_items TO authenticated;
GRANT UPDATE (shape, x, y, width, height, rotation, label, table_number, seats, price, consumption_amount,
              deleted_at)
    ON public.venue_items TO authenticated;
-- table_bookings: el panel no inserta (la venta la crea la base, archivo 38); solo cancela.
GRANT UPDATE (cancelled_at, cancel_reason) ON public.table_bookings TO authenticated;

REVOKE EXECUTE ON FUNCTION
    private.venue_polygon_ok(jsonb),
    private.venue_point_in_polygon(numeric, numeric, jsonb),
    private.venue_floor_before_write(),
    private.venue_floor_after_write(),
    private.venue_sector_before_write(),
    private.venue_sector_after_write(),
    private.venue_item_before_write(),
    private.table_booking_before_write(),
    private.table_booking_audit(),
    public.venue_floor_save(uuid, integer, jsonb, jsonb, jsonb)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
    private.venue_polygon_ok(jsonb),
    private.venue_point_in_polygon(numeric, numeric, jsonb),
    private.venue_floor_before_write(),
    private.venue_floor_after_write(),
    private.venue_sector_before_write(),
    private.venue_sector_after_write(),
    private.venue_item_before_write(),
    private.table_booking_before_write(),
    private.table_booking_audit(),
    public.venue_floor_save(uuid, integer, jsonb, jsonb, jsonb)
TO service_role;
-- Las triggers de quien escribe llaman a estas dos (puras: no leen tablas).
GRANT EXECUTE ON FUNCTION
    private.venue_polygon_ok(jsonb),
    private.venue_point_in_polygon(numeric, numeric, jsonb),
    public.venue_floor_save(uuid, integer, jsonb, jsonb, jsonb)
TO authenticated;

COMMIT;
