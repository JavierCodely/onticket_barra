-- =====================================================================
-- ONTICKET - 33: CAJA ONLINE RRPP (cobra como la Caja online, con free y
-- descuento sobre todo el carrito)
-- Requiere: 01 a 32
--
-- Decidido por el duenio del proyecto el 2026-11-18:
--   * cashier_online_rrpp es un rol nuevo: la misma pantalla que la Caja
--     online (email + contrasena de Supabase Auth, cobra con QR de Mercado
--     Pago, efectivo o mixto, y entrega en el momento), mas lo de la Caja
--     RRPP (reglas 37 a 41): sin impuestos, free y descuento con motivo.
--     Convive con cashier_rrpp del posnet (usuario + PIN).
--   * El beneficio es sobre TODO el carrito, con un solo motivo:
--       free        todas las lineas a $0 (rrpp_kind = 'free'). No hay pago.
--       percentage  el mismo % en cada linea (rrpp_kind = 'percentage').
--       total       precio fijo: lo que se cobra por todo el carrito. La
--                   base reparte el descuento entre las lineas en monto
--                   POR UNIDAD (rrpp_kind = 'fixed' en sale_items), en
--                   centavos enteros: si no se puede repartir exacto (por
--                   ejemplo 3 unidades y $100 de descuento), se cobran los
--                   centavos que sobran. El total que se cobra es el que
--                   devuelve la cotizacion.
--     Ninguna linea baja de su costo (regla 39): un % que la deja abajo o
--     un precio fijo menor que el costo del carrito se rechazan (la caja es
--     online: el servidor puede rechazar antes de cobrar).
--   * Tope por noche (regla 40): esta caja no lo puede pasar (rechaza el
--     cobro). Cuenta descuentos mas el costo de los frees de la persona en
--     la noche, como v_rrpp_night_totals.
--   * Sin promociones en un carrito con free o descuento RRPP: una linea
--     tiene promocion O RRPP (archivo 24). Sin beneficio, cotiza como la
--     Caja online (con promociones) y sin impuestos.
--   * Un free crea la venta al instante (total 0, sin pagos ni impuestos).
--     En Ventas del panel se ve su costo (v_sales_list.rrpp_free_cost).
-- =====================================================================
BEGIN;

-- =====================================================================
-- A) USERS: rol cashier_online_rrpp (email, como la Caja online)
-- =====================================================================
ALTER TABLE public.users DROP CONSTRAINT users_role_check;
ALTER TABLE public.users ADD CONSTRAINT users_role_check
    CHECK (role IN ('club_admin', 'cashier', 'cashier_rrpp', 'cashier_online', 'cashier_online_rrpp', 'bartender'));
ALTER TABLE public.users DROP CONSTRAINT users_login_check;
ALTER TABLE public.users ADD CONSTRAINT users_login_check CHECK (
    (role = 'club_admin' AND email IS NOT NULL)
    OR
    (role IN ('cashier_online', 'cashier_online_rrpp') AND email IS NOT NULL AND username IS NULL AND pin_hash IS NULL)
    OR
    (role IN ('cashier', 'cashier_rrpp', 'bartender') AND username IS NOT NULL AND pin_hash IS NOT NULL)
);
COMMENT ON COLUMN public.users.role IS
    'club_admin (panel), cashier, cashier_rrpp, bartender (usuario + PIN), cashier_online o cashier_online_rrpp (email: cobran con QR de Mercado Pago).';

-- El rol de una Caja online (comun o RRPP) no cambia, ni nadie pasa a serlo.
CREATE OR REPLACE FUNCTION private.users_online_role_fixed()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF (OLD.role IN ('cashier_online', 'cashier_online_rrpp') OR NEW.role IN ('cashier_online', 'cashier_online_rrpp'))
       AND OLD.role IS DISTINCT FROM NEW.role THEN
        RAISE EXCEPTION 'El rol de una Caja online no cambia' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

-- Asignacion: la Caja online RRPP va a una caja activa (reemplaza la del 29).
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

    IF v_role IN ('cashier', 'cashier_rrpp', 'cashier_online', 'cashier_online_rrpp') THEN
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

-- sales.is_rrpp: tambien la Caja online RRPP (reemplaza la del 24).
CREATE OR REPLACE FUNCTION private.sale_stamp_rrpp()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.is_rrpp := COALESCE((SELECT u.role IN ('cashier_rrpp', 'cashier_online_rrpp')
                               FROM public.users u
                              WHERE u.id = NEW.cashier_user_id AND u.club_id = NEW.club_id), false);
    RETURN NEW;
END;
$$;


-- =====================================================================
-- B) QUIEN ESTA EN LA CAJA ONLINE: suma is_rrpp (cambia el tipo: se
--    vuelve a crear; la usan online_charge_create y online_charge_cancel)
-- =====================================================================
DROP FUNCTION private.online_cashier(uuid);
CREATE FUNCTION private.online_cashier(p_auth_user_id uuid)
RETURNS TABLE (
    user_id            uuid,
    club_id            uuid,
    full_name          text,
    club_name          text,
    cash_register_id   uuid,
    cash_register_name text,
    location_id        uuid,
    location_name      text,
    mp_external_pos_id text,
    is_rrpp            boolean
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT u.id, u.club_id, u.full_name, c.name, r.id, r.name, l.id, l.name, r.mp_external_pos_id,
           u.role = 'cashier_online_rrpp'
      FROM public.users u
      JOIN public.clubs c              ON c.id = u.club_id AND c.deleted_at IS NULL
      JOIN public.staff_assignments a  ON a.user_id = u.id AND a.club_id = u.club_id
      JOIN public.cash_registers r     ON r.id = a.cash_register_id AND r.club_id = u.club_id
                                      AND r.active AND r.deleted_at IS NULL
      JOIN public.inventory_locations l ON l.id = r.inventory_location_id AND l.club_id = u.club_id
     WHERE u.auth_user_id = p_auth_user_id
       AND u.role IN ('cashier_online', 'cashier_online_rrpp')
       AND u.active
       AND u.deleted_at IS NULL;
$$;
COMMENT ON FUNCTION private.online_cashier(uuid) IS
    'La Caja online (comun o RRPP) activa de ese usuario de Supabase Auth, con su caja asignada (activa). Sin fila: no puede cobrar.';


-- =====================================================================
-- C) COTIZACION RRPP: free, % o precio fijo sobre todo el carrito
-- =====================================================================
-- p_kind: 'free' | 'percentage' (p_value = %) | 'total' (p_value = lo que
-- se cobra por el carrito). Devuelve {"lines", "total", "list_total"} con
-- las lineas a precio de lista (el de la barra, sin promociones) y el
-- descuento RRPP de cada una. Rechaza lo que deja una linea bajo su costo.
CREATE OR REPLACE FUNCTION private.online_rrpp_quote(
    p_club_id          uuid,
    p_cash_register_id uuid,
    p_items            jsonb,
    p_kind             text,
    p_value            numeric
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
    v_base  jsonb;
    l       jsonb;
    v_out   jsonb := '[]'::jsonb;
    v_n     integer := 0;
    v_q     integer[] := '{}';
    v_price bigint[]  := '{}';   -- precio por unidad, en centavos
    v_cost  bigint[]  := '{}';   -- costo por unidad, en centavos
    v_unit  bigint[]  := '{}';   -- descuento por unidad asignado (total), en centavos
    v_list  bigint := 0;
    v_costs bigint := 0;
    v_disc  bigint;
    v_rest  bigint;
    v_k     bigint;
    v_total bigint := 0;
    v_line  bigint;
    v_kind  text;
    v_val   numeric(12,2);
    i       integer;
BEGIN
    IF p_kind IS NULL OR p_kind NOT IN ('free', 'percentage', 'total') THEN
        RAISE EXCEPTION 'Tipo de beneficio RRPP invalido' USING ERRCODE = 'check_violation';
    END IF;
    IF p_kind = 'free' AND p_value IS NOT NULL THEN
        RAISE EXCEPTION 'El free no lleva valor' USING ERRCODE = 'check_violation';
    END IF;
    IF p_kind = 'percentage' AND (p_value IS NULL OR p_value <= 0 OR p_value > 100 OR p_value <> ROUND(p_value, 2)) THEN
        RAISE EXCEPTION 'Porcentaje invalido (mas de 0 y hasta 100)' USING ERRCODE = 'check_violation';
    END IF;
    IF p_kind = 'total' AND (p_value IS NULL OR p_value <= 0 OR p_value <> ROUND(p_value, 2)) THEN
        RAISE EXCEPTION 'Precio fijo invalido (para cobrar $0 usa Free)' USING ERRCODE = 'check_violation';
    END IF;

    -- Valida el carrito y trae precio de la barra y costo; la promocion se descarta.
    v_base := private.online_quote(p_club_id, p_cash_register_id, p_items);

    FOR l IN SELECT e FROM jsonb_array_elements(v_base -> 'lines') e LOOP
        v_n := v_n + 1;
        v_q     := v_q     || (l ->> 'quantity')::integer;
        v_price := v_price || ROUND((l ->> 'unit_price')::numeric * 100)::bigint;
        v_cost  := v_cost  || ROUND((l ->> 'unit_cost')::numeric * 100)::bigint;
        v_unit  := v_unit  || 0::bigint;
        v_list  := v_list  + v_q[v_n] * v_price[v_n];
        v_costs := v_costs + v_q[v_n] * v_cost[v_n];
    END LOOP;

    IF p_kind = 'total' THEN
        IF p_value * 100 > v_list THEN
            RAISE EXCEPTION 'El precio fijo supera el total del carrito ($%)', (v_list / 100.0)::numeric(12,2)
                USING ERRCODE = 'check_violation';
        END IF;
        IF p_value * 100 < v_costs THEN
            RAISE EXCEPTION 'El precio fijo no puede ser menor que el costo del carrito ($%)', (v_costs / 100.0)::numeric(12,2)
                USING ERRCODE = 'check_violation';
        END IF;
        v_disc := v_list - ROUND(p_value * 100)::bigint;
        -- Reparto proporcional al subtotal de cada linea, por unidad y sin
        -- bajar del costo; lo que sobra se completa empezando por las lineas
        -- de menos unidades (con 1 unidad el reparto es exacto).
        IF v_disc > 0 THEN
            FOR i IN 1 .. v_n LOOP
                v_unit[i] := LEAST(floor(floor(v_disc::numeric * v_q[i] * v_price[i] / v_list) / v_q[i])::bigint,
                                   GREATEST(v_price[i] - v_cost[i], 0));
            END LOOP;
            v_rest := v_disc;
            FOR i IN 1 .. v_n LOOP
                v_rest := v_rest - v_q[i] * v_unit[i];
            END LOOP;
            FOR i IN SELECT t.ord FROM unnest(v_q) WITH ORDINALITY AS t(q, ord) ORDER BY t.q, t.ord LOOP
                EXIT WHEN v_rest <= 0;
                v_k := LEAST(v_rest / v_q[i], GREATEST(v_price[i] - v_cost[i], 0) - v_unit[i]);
                IF v_k > 0 THEN
                    v_unit[i] := v_unit[i] + v_k;
                    v_rest := v_rest - v_k * v_q[i];
                END IF;
            END LOOP;
        END IF;
    END IF;

    i := 0;
    FOR l IN SELECT e FROM jsonb_array_elements(v_base -> 'lines') e LOOP
        i := i + 1;
        IF p_kind = 'free' THEN
            v_line := 0;
            v_kind := 'free';
            v_val  := NULL;
        ELSIF p_kind = 'percentage' THEN
            v_line := v_q[i] * v_price[i] - ROUND(v_q[i] * v_price[i] * p_value / 100)::bigint;
            v_kind := 'percentage';
            v_val  := p_value;
            IF v_line < v_q[i] * v_cost[i] THEN
                RAISE EXCEPTION 'El descuento deja % por debajo del costo', l ->> 'product_name'
                    USING ERRCODE = 'check_violation';
            END IF;
        ELSE
            v_line := v_q[i] * (v_price[i] - v_unit[i]);
            v_kind := CASE WHEN v_unit[i] > 0 THEN 'fixed' END;
            v_val  := CASE WHEN v_unit[i] > 0 THEN (v_unit[i] / 100.0)::numeric(12,2) END;
        END IF;
        v_total := v_total + v_line;
        v_out := v_out || jsonb_build_object(
            'product_id',      l -> 'product_id',
            'product_name',    l -> 'product_name',
            'quantity',        v_q[i],
            'unit_price',      l -> 'unit_price',
            'unit_cost',       l -> 'unit_cost',
            'discount_amount', ((v_q[i] * v_price[i] - v_line) / 100.0)::numeric(12,2),
            'promotion_id',    NULL,
            'promotion_name',  NULL,
            'rrpp_kind',       v_kind,
            'rrpp_value',      v_val,
            'line_total',      (v_line / 100.0)::numeric(12,2));
    END LOOP;

    RETURN jsonb_build_object('lines', v_out,
                              'total', (v_total / 100.0)::numeric(12,2),
                              'list_total', (v_list / 100.0)::numeric(12,2));
END;
$$;
COMMENT ON FUNCTION private.online_rrpp_quote(uuid, uuid, jsonb, text, numeric) IS
    'Cotizacion de la Caja online RRPP: free, % o precio fijo sobre todo el carrito, a precio de la barra, sin bajar del costo. Solo service_role.';


-- =====================================================================
-- D) COBROS: el beneficio RRPP del cobro (foto) y el total 0 del free
-- =====================================================================
ALTER TABLE public.online_charges
    ADD COLUMN rrpp_kind   text,
    ADD COLUMN rrpp_value  numeric(12,2),
    ADD COLUMN rrpp_reason text;
COMMENT ON COLUMN public.online_charges.rrpp_kind IS
    'Beneficio RRPP sobre todo el carrito: free, percentage o total (precio fijo). NULL = sin beneficio.';
COMMENT ON COLUMN public.online_charges.rrpp_value IS 'percentage: %. total: lo que se pidio cobrar. free: NULL.';
COMMENT ON COLUMN public.online_charges.rrpp_reason IS 'Motivo del free o del descuento (obligatorio).';

ALTER TABLE public.online_charges ADD CONSTRAINT online_charges_rrpp_check CHECK (
    (rrpp_kind IS NULL AND rrpp_value IS NULL AND rrpp_reason IS NULL)
    OR (rrpp_kind = 'free' AND rrpp_value IS NULL AND total = 0)
    OR (rrpp_kind = 'percentage' AND rrpp_value > 0 AND rrpp_value <= 100)
    OR (rrpp_kind = 'total' AND rrpp_value > 0));
ALTER TABLE public.online_charges ADD CONSTRAINT online_charges_rrpp_reason_check CHECK (
    (rrpp_kind IS NULL) = (rrpp_reason IS NULL)
    AND (rrpp_reason IS NULL OR length(btrim(rrpp_reason)) BETWEEN 1 AND 200));
-- Un cobro de $0 solo con beneficio RRPP.
ALTER TABLE public.online_charges DROP CONSTRAINT online_charges_amounts_check;
ALTER TABLE public.online_charges ADD CONSTRAINT online_charges_amounts_check CHECK (
    total >= 0 AND cash_amount >= 0 AND mp_amount >= 0 AND total = cash_amount + mp_amount
    AND (total > 0 OR rrpp_kind IS NOT NULL));


-- Venta del cobro (reemplaza la del 29): las lineas llevan el beneficio
-- RRPP con el motivo del cobro.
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

    PERFORM pg_advisory_xact_lock(hashtextextended('online_ticket:' || ch.cash_register_id::text, 0));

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
                                       line_total, promotion_id, promotion_name, discount_amount,
                                       rrpp_kind, rrpp_value, rrpp_reason)
        VALUES (gen_random_uuid(), ch.club_id, ch.id, (l ->> 'product_id')::uuid, l ->> 'product_name',
                (l ->> 'quantity')::integer, (l ->> 'unit_price')::numeric, (l ->> 'unit_cost')::numeric,
                (l ->> 'line_total')::numeric, (l ->> 'promotion_id')::uuid, l ->> 'promotion_name',
                (l ->> 'discount_amount')::numeric,
                l ->> 'rrpp_kind', (l ->> 'rrpp_value')::numeric,
                CASE WHEN l ->> 'rrpp_kind' IS NOT NULL THEN btrim(ch.rrpp_reason) END);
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

    INSERT INTO public.sale_status_events (id, club_id, sale_id, event_type, scanned_by_user_id, occurred_at)
    VALUES (ch.id, ch.club_id, ch.id, 'delivered', ch.cashier_user_id, now());

    RETURN ch.id;
END;
$$;
COMMENT ON FUNCTION private.online_sale_create(uuid, uuid) IS
    'Crea la venta (entregada) de un cobro de la Caja online con lo que cotizo la base, con el beneficio RRPP si hay. Idempotente.';


-- Crear un cobro (reemplaza la del 30; suma el beneficio RRPP). Con
-- beneficio: solo la Caja online RRPP, motivo obligatorio, sin bajar del
-- costo y sin pasar el tope de la noche. La Caja online RRPP no paga
-- impuestos (regla 38).
DROP FUNCTION private.online_charge_create(uuid, uuid, jsonb, numeric);
CREATE FUNCTION private.online_charge_create(
    p_id           uuid,
    p_auth_user_id uuid,
    p_items        jsonb,
    p_cash_amount  numeric,
    p_rrpp_kind    text    DEFAULT NULL,
    p_rrpp_value   numeric DEFAULT NULL,
    p_rrpp_reason  text    DEFAULT NULL
)
RETURNS public.online_charges
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    who       record;
    ch        public.online_charges;
    v_night   uuid;
    v_quote   jsonb;
    v_total   numeric(12,2);
    v_cash    numeric(12,2);
    v_mp      numeric(12,2);
    v_acc     uuid;
    v_falta   record;
    v_limit   numeric(12,2);
    v_used    numeric(12,2);
    v_benefit numeric(12,2);
BEGIN
    SELECT * INTO who FROM private.online_cashier(p_auth_user_id);
    IF who.user_id IS NULL THEN
        RAISE EXCEPTION 'No sos una Caja online activa con caja asignada' USING ERRCODE = 'check_violation';
    END IF;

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

    IF p_rrpp_kind IS NOT NULL THEN
        IF NOT who.is_rrpp THEN
            RAISE EXCEPTION 'Solo una Caja online RRPP da free o descuentos' USING ERRCODE = 'check_violation';
        END IF;
        IF p_rrpp_reason IS NULL OR length(btrim(p_rrpp_reason)) NOT BETWEEN 1 AND 200 THEN
            RAISE EXCEPTION 'Escribi el motivo (hasta 200 caracteres)' USING ERRCODE = 'check_violation';
        END IF;
        v_quote := private.online_rrpp_quote(who.club_id, who.cash_register_id, p_items, p_rrpp_kind, p_rrpp_value);
    ELSE
        v_quote := private.online_quote(who.club_id, who.cash_register_id, p_items);
    END IF;
    v_total := (v_quote ->> 'total')::numeric;
    IF v_total <= 0 AND p_rrpp_kind IS NULL THEN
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

    UPDATE public.online_charges c
       SET status = 'expired', settled_at = now()
     WHERE c.cash_register_id = who.cash_register_id AND c.status = 'pending' AND c.expires_at < now();
    IF EXISTS (SELECT 1 FROM public.online_charges c
                WHERE c.cash_register_id = who.cash_register_id AND c.status = 'pending') THEN
        RAISE EXCEPTION 'Hay un cobro pendiente en esta caja: cobralo o cancelalo' USING ERRCODE = 'check_violation';
    END IF;

    -- Stock de la barra (archivo 30), con candado por barra.
    PERFORM pg_advisory_xact_lock(hashtextextended('onticket:online_stock:' || who.location_id::text, 0));
    SELECT p.name, pe.qty, s.available INTO v_falta
      FROM (SELECT COALESCE(ci.product_id, (l ->> 'product_id')::uuid) AS product_id,
                   sum((l ->> 'quantity')::integer * COALESCE(ci.quantity, 1)) AS qty
              FROM jsonb_array_elements(v_quote -> 'lines') l
              LEFT JOIN public.combo_items ci
                     ON ci.combo_id = (l ->> 'product_id')::uuid AND ci.club_id = who.club_id
             GROUP BY 1) pe
      JOIN private.online_bar_stock(who.club_id, who.location_id) s ON s.product_id = pe.product_id
      JOIN public.products p ON p.id = pe.product_id AND p.club_id = who.club_id
     WHERE pe.qty > s.available
     ORDER BY p.name
     LIMIT 1;
    IF v_falta.name IS NOT NULL THEN
        RAISE EXCEPTION 'Sin stock en la barra: % (quedan %)', v_falta.name, v_falta.available
            USING ERRCODE = 'check_violation';
    END IF;

    -- Tope de la noche (regla 40): descuentos + costo de los frees de esta
    -- persona en la noche. Candado por persona: dos cobros a la vez no lo pasan.
    IF p_rrpp_kind IS NOT NULL THEN
        SELECT cs.rrpp_night_limit INTO v_limit FROM public.club_settings cs WHERE cs.club_id = who.club_id;
        IF v_limit IS NOT NULL THEN
            PERFORM pg_advisory_xact_lock(hashtextextended('onticket:rrpp_limit:' || who.user_id::text, 0));
            SELECT COALESCE(sum(CASE WHEN (l ->> 'rrpp_kind') = 'free'
                                     THEN (l ->> 'quantity')::integer * (l ->> 'unit_cost')::numeric
                                     WHEN (l ->> 'rrpp_kind') IS NOT NULL
                                     THEN (l ->> 'discount_amount')::numeric
                                     ELSE 0 END), 0)
              INTO v_benefit
              FROM jsonb_array_elements(v_quote -> 'lines') l;
            SELECT COALESCE(sum(CASE WHEN si.rrpp_kind = 'free' THEN si.quantity * si.unit_cost
                                     ELSE si.discount_amount END), 0)
              INTO v_used
              FROM public.sales s
              JOIN public.sale_items si ON si.sale_id = s.id AND si.club_id = s.club_id
             WHERE s.club_id = who.club_id AND s.night_id = v_night AND s.cashier_user_id = who.user_id
               AND s.is_rrpp AND si.rrpp_kind IS NOT NULL;
            IF v_used + v_benefit > v_limit THEN
                RAISE EXCEPTION 'Supera el tope de la noche: te quedan $%', GREATEST(v_limit - v_used, 0)
                    USING ERRCODE = 'check_violation';
            END IF;
        END IF;
    END IF;

    INSERT INTO public.online_charges (id, club_id, cash_register_id, location_id, cashier_user_id, night_id,
                                       items, taxes, total, cash_amount, mp_amount, mp_account_id, mp_external_pos_id,
                                       rrpp_kind, rrpp_value, rrpp_reason)
    VALUES (p_id, who.club_id, who.cash_register_id, who.location_id, who.user_id, v_night,
            v_quote -> 'lines',
            CASE WHEN who.is_rrpp THEN '[]'::jsonb ELSE private.online_taxes(who.club_id, v_total, v_cash, v_mp) END,
            v_total, v_cash, v_mp,
            CASE WHEN v_mp > 0 THEN v_acc END, CASE WHEN v_mp > 0 THEN who.mp_external_pos_id END,
            p_rrpp_kind, CASE WHEN p_rrpp_kind <> 'free' THEN p_rrpp_value END,
            CASE WHEN p_rrpp_kind IS NOT NULL THEN btrim(p_rrpp_reason) END)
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
COMMENT ON FUNCTION private.online_charge_create(uuid, uuid, jsonb, numeric, text, numeric, text) IS
    'Crea un cobro de la Caja online (comun o RRPP) con lo que cotiza la base, si alcanza el stock de la barra. Idempotente por id. Solo service_role.';


-- =====================================================================
-- E) VISTAS (columnas nuevas al final)
-- =====================================================================
CREATE OR REPLACE VIEW public.v_online_charges
WITH (security_invoker = true) AS
SELECT oc.id, oc.club_id, oc.night_id, oc.cash_register_id, r.name AS cash_register_name,
       oc.location_id, l.name AS location_name, oc.cashier_user_id, u.full_name AS cashier_name,
       oc.total, oc.cash_amount, oc.mp_amount, oc.status, oc.late_payment, oc.mp_order_id, oc.mp_payment_id,
       oc.mp_status, oc.paid_amount, oc.sale_id, oc.created_at, oc.expires_at, oc.settled_at,
       oc.rrpp_kind, oc.rrpp_value, oc.rrpp_reason
  FROM public.online_charges oc
  JOIN public.cash_registers r      ON r.id = oc.cash_register_id AND r.club_id = oc.club_id
  JOIN public.inventory_locations l ON l.id = oc.location_id      AND l.club_id = oc.club_id
  JOIN public.users u               ON u.id = oc.cashier_user_id  AND u.club_id = oc.club_id;

-- Ventas del panel: el costo de los frees y el descuento RRPP de la venta.
CREATE OR REPLACE VIEW public.v_sales_list
WITH (security_invoker = true) AS
SELECT s.id,
       s.club_id,
       s.night_id,
       s.ticket_number,
       s.total,
       s.status,
       s.created_at_device,
       s.received_at,
       s.delivered_at,
       s.cash_register_id,
       cr.name                                     AS cash_register_name,
       s.cashier_user_id,
       cu.full_name                                AS cashier_name,
       du.full_name                                AS delivered_by_name,
       COALESCE(p.methods, ARRAY[]::text[])        AS payment_methods,
       COALESCE(cardinality(p.methods), 0) > 1     AS is_mixed,
       COALESCE(p.cash_amount, 0)                  AS cash_amount,
       COALESCE(p.pix_amount, 0)                   AS pix_amount,
       COALESCE(p.transfer_amount, 0)              AS transfer_amount,
       COALESCE(p.paid_total, 0)                   AS paid_total,
       (s.night_id IS NULL OR COALESCE(s.created_at_device > n.ended_at, false)) AS outside_night,
       s.is_rrpp,
       COALESCE(r.free_cost, 0)::numeric(12,2)     AS rrpp_free_cost,
       COALESCE(r.discount, 0)::numeric(12,2)      AS rrpp_discount
  FROM public.sales s
  JOIN public.cash_registers cr ON cr.id = s.cash_register_id AND cr.club_id = s.club_id
  JOIN public.users cu          ON cu.id = s.cashier_user_id  AND cu.club_id = s.club_id
  LEFT JOIN public.users du     ON du.id = s.delivered_by_user_id AND du.club_id = s.club_id
  LEFT JOIN public.club_nights n ON n.id = s.night_id AND n.club_id = s.club_id
  LEFT JOIN LATERAL (
        SELECT array_agg(x.method ORDER BY x.sort_order)          AS methods,
               sum(x.amount) FILTER (WHERE x.method = 'cash')     AS cash_amount,
               sum(x.amount) FILTER (WHERE x.method = 'pix')      AS pix_amount,
               sum(x.amount) FILTER (WHERE x.method = 'transfer') AS transfer_amount,
               sum(x.amount)                                      AS paid_total
          FROM (SELECT sp.method, pm.sort_order, sum(sp.amount) AS amount
                  FROM public.sale_payments sp
                  JOIN public.payment_methods pm ON pm.code = sp.method
                 WHERE sp.sale_id = s.id AND sp.club_id = s.club_id
                 GROUP BY sp.method, pm.sort_order) x
       ) p ON true
  LEFT JOIN LATERAL (
        SELECT sum(si.quantity * si.unit_cost) FILTER (WHERE si.rrpp_kind = 'free')          AS free_cost,
               sum(si.discount_amount) FILTER (WHERE si.rrpp_kind IN ('percentage', 'fixed')) AS discount
          FROM public.sale_items si
         WHERE s.is_rrpp AND si.sale_id = s.id AND si.club_id = s.club_id AND si.rrpp_kind IS NOT NULL
       ) r ON true;
COMMENT ON VIEW public.v_sales_list IS
    'Ventas para el panel: cajero, caja, metodos, monto por metodo, retiro, fuera de noche, RRPP, costo de los frees y descuento RRPP.';


-- =====================================================================
-- F) SEGURIDAD
-- =====================================================================
REVOKE ALL ON public.v_online_charges, public.v_sales_list FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.v_online_charges, public.v_sales_list TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION private.online_cashier(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.online_rrpp_quote(uuid, uuid, jsonb, text, numeric) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.online_charge_create(uuid, uuid, jsonb, numeric, text, numeric, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.online_sale_create(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.users_online_role_fixed() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.staff_assignment_check() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION private.sale_stamp_rrpp() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION private.online_cashier(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION private.online_rrpp_quote(uuid, uuid, jsonb, text, numeric) TO service_role;
GRANT EXECUTE ON FUNCTION private.online_charge_create(uuid, uuid, jsonb, numeric, text, numeric, text) TO service_role;
GRANT EXECUTE ON FUNCTION private.online_sale_create(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION private.users_online_role_fixed() TO service_role;
GRANT EXECUTE ON FUNCTION private.staff_assignment_check() TO service_role;
GRANT EXECUTE ON FUNCTION private.sale_stamp_rrpp() TO service_role;

COMMIT;
