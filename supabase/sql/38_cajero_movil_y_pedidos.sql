-- =====================================================================
-- ONTICKET - 38: CAJERO MOVIL Y PEDIDOS
-- Requiere: 01 a 37
--
-- Decidido por el duenio del proyecto el 2026-12-08:
--   * cashier_mobile (Cajero Movil): entra con email y contrasena
--     (Supabase Auth), rol fijo, asignado a una CAJA (por ejemplo "Caja
--     Mesas": el total de todos los Cajeros Moviles se ve en esa caja).
--     Cobra como la Caja online (efectivo, QR de Mercado Pago o mixto, con
--     los impuestos del club) y hace dos cosas:
--       1) VENDE UNA MESA del plano con el precio y el inicio de
--          consumicion que cargo el administrador (venue_items, archivo
--          37). Es una venta de su caja sin productos; nace entregada y
--          crea su table_bookings (mismo id).
--       2) COBRA UN PEDIDO de una mesa vendida esa noche. Puede usar el
--          saldo del inicio de consumicion: se descuenta una vez por
--          cobro, hasta el total del carrito, y lo que sobra queda para el
--          proximo pedido de la noche (inicio $50.000, gasta $40.000 ->
--          quedan $10.000). Esa parte se paga con el metodo 'table_credit'
--          (Consumo de mesa), que no paga impuestos: ya los pago la mesa.
--          La venta nace PENDIENTE: la entrega Pedidos.
--   * orders (Pedidos): email y contrasena, rol fijo, asignado a una
--     BARRA. Ve los pedidos de los Cajeros Moviles cuyas cajas venden
--     desde su barra (mesa, productos, como se pago, cuanto se desconto
--     del inicio) y los marca Entregado.
--   * Cancelar una mesa ya cobrada: la venta queda (los reembolsos son
--     futuros) y aparece en v_table_booking_issues ('cancelled_paid').
--
-- Reservas (decidido por el duenio del proyecto el 2026-12-09):
--   * Las mesas se reservan y se venden tambien ANTES de iniciar la noche:
--     sin noche abierta, todo es "para la proxima noche" (night_id NULL).
--     Al Iniciar noche la base pasa esas reservas, sus cobros y sus ventas
--     a la noche nueva: la plata suma en esa noche (Ventas, efectivo de la
--     caja, Dashboard).
--   * Reservar: sin cobrar (cliente obligatorio, telefono opcional) o con
--     sena (un cobro de una parte del precio). Despues se cobra el resto
--     (uno o varios cobros) y la mesa queda Vendida. El inicio de
--     consumicion se usa solo con la mesa pagada entera.
--   * Reservan y cancelan el Cajero Movil (solo reservas sin cobrar) y el
--     administrador o el encargado (panel; cualquiera, con motivo).
--   * Al Parar la noche se reinicia todo: las reservas que no se pagaron
--     enteras vencen solas (expired_at) y la mesa vuelve a estar libre. Una
--     sena de una reserva vencida queda en v_table_booking_issues.
--   * Los pedidos se cobran solo con la noche iniciada.
--
-- El aparato no decide precios (regla 48): precio de la mesa, inicio,
-- productos, promociones e impuestos los pone la base. Todo lo nuevo es
-- solo service_role (Edge Functions caja-online y pedidos).
-- =====================================================================
BEGIN;

-- =====================================================================
-- A) ROLES
-- =====================================================================
ALTER TABLE public.users DROP CONSTRAINT users_role_check;
ALTER TABLE public.users ADD CONSTRAINT users_role_check
    CHECK (role IN ('club_admin', 'cashier', 'cashier_rrpp', 'cashier_online', 'cashier_online_rrpp',
                    'cashier_mobile', 'orders', 'bartender'));
ALTER TABLE public.users DROP CONSTRAINT users_login_check;
ALTER TABLE public.users ADD CONSTRAINT users_login_check CHECK (
    (role = 'club_admin' AND email IS NOT NULL)
    OR
    (role IN ('cashier_online', 'cashier_online_rrpp') AND email IS NOT NULL AND username IS NULL AND pin_hash IS NULL)
    OR
    (role IN ('cashier_mobile', 'orders') AND email IS NOT NULL AND username IS NULL AND pin_hash IS NULL)
    OR
    (role IN ('cashier', 'cashier_rrpp', 'bartender') AND username IS NOT NULL AND pin_hash IS NOT NULL)
);
COMMENT ON COLUMN public.users.role IS
    'club_admin (panel), cashier, cashier_rrpp, bartender (usuario + PIN), cashier_online, cashier_online_rrpp, cashier_mobile u orders (email).';

-- El rol de quien entra con email (salvo el encargado) no cambia, ni nadie pasa a serlo.
CREATE OR REPLACE FUNCTION private.users_online_role_fixed()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF (OLD.role IN ('cashier_online', 'cashier_online_rrpp', 'cashier_mobile', 'orders')
        OR NEW.role IN ('cashier_online', 'cashier_online_rrpp', 'cashier_mobile', 'orders'))
       AND OLD.role IS DISTINCT FROM NEW.role THEN
        RAISE EXCEPTION 'El rol de una Caja online no cambia (ni el de un Cajero Movil o Pedidos)' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

-- Asignacion: el Cajero Movil va a una caja activa y Pedidos a una barra
-- activa (reemplaza la del 33).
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

    IF v_role IN ('cashier', 'cashier_rrpp', 'cashier_online', 'cashier_online_rrpp', 'cashier_mobile') THEN
        IF NEW.cash_register_id IS NULL THEN
            RAISE EXCEPTION 'A un cajero se le asigna una caja' USING ERRCODE = 'check_violation';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.cash_registers r
                        WHERE r.id = NEW.cash_register_id AND r.club_id = NEW.club_id
                          AND r.active AND r.deleted_at IS NULL) THEN
            RAISE EXCEPTION 'La caja no esta activa' USING ERRCODE = 'check_violation';
        END IF;
    ELSIF v_role IN ('bartender', 'orders') THEN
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
-- B) METODO "CONSUMO DE MESA"
--    Inactivo: no se ofrece a mano ni lo puede sumar un impuesto (archivo
--    11). Lo usa solo la base para la parte pagada con el inicio.
-- =====================================================================
INSERT INTO public.payment_methods (code, label, sort_order, active)
VALUES ('table_credit', 'Consumo de mesa', 5, false)
ON CONFLICT (code) DO UPDATE SET label = EXCLUDED.label, sort_order = EXCLUDED.sort_order, active = false;


-- =====================================================================
-- C) COBROS: venta de mesa y pedido con inicio de consumicion
-- =====================================================================
ALTER TABLE public.online_charges
    ADD COLUMN kind              text          NOT NULL DEFAULT 'products',
    ADD COLUMN table_item_id     uuid,
    ADD COLUMN table_number      integer,
    ADD COLUMN table_label       text,
    ADD COLUMN table_price       numeric(12,2),
    ADD COLUMN table_consumption numeric(12,2),
    ADD COLUMN customer_name     text,
    ADD COLUMN table_booking_id  uuid,
    ADD COLUMN credit_amount     numeric(12,2) NOT NULL DEFAULT 0;
COMMENT ON COLUMN public.online_charges.kind IS
    'products: carrito de productos. table: cobro de una mesa del plano (venta entera, sena o resto; Cajero Movil; sin productos).';
COMMENT ON COLUMN public.online_charges.table_booking_id IS
    'products: la mesa a la que se lleva el pedido. table: la reserva que se termina de pagar (NULL = el cobro crea la reserva).';

-- Sin noche abierta solo se cobran mesas (para la proxima noche): al
-- iniciarla, la base les pone la noche (section L).
ALTER TABLE public.online_charges ALTER COLUMN night_id DROP NOT NULL;
ALTER TABLE public.online_charges ADD CONSTRAINT online_charges_night_check
    CHECK (night_id IS NOT NULL OR kind = 'table');
COMMENT ON COLUMN public.online_charges.credit_amount IS
    'Parte pagada con el inicio de consumicion de la mesa (metodo table_credit, sin impuestos).';

ALTER TABLE public.online_charges DROP CONSTRAINT online_charges_items_check;
ALTER TABLE public.online_charges ADD CONSTRAINT online_charges_items_check CHECK (jsonb_typeof(items) = 'array');
ALTER TABLE public.online_charges DROP CONSTRAINT online_charges_amounts_check;
ALTER TABLE public.online_charges ADD CONSTRAINT online_charges_amounts_check CHECK (
    total >= 0 AND cash_amount >= 0 AND mp_amount >= 0 AND credit_amount >= 0
    AND total = cash_amount + mp_amount + credit_amount
    AND (total > 0 OR rrpp_kind IS NOT NULL));
ALTER TABLE public.online_charges ADD CONSTRAINT online_charges_kind_check CHECK (
    (kind = 'table'
        AND table_item_id IS NOT NULL AND table_number IS NOT NULL AND table_price IS NOT NULL
        AND table_consumption IS NOT NULL AND table_consumption >= 0 AND table_consumption <= table_price
        AND total > 0 AND total <= table_price AND jsonb_array_length(items) = 0
        AND credit_amount = 0 AND rrpp_kind IS NULL
        AND (customer_name IS NULL OR char_length(customer_name) <= 80))
    OR
    (kind = 'products'
        AND table_item_id IS NULL AND table_number IS NULL AND table_label IS NULL AND table_price IS NULL
        AND table_consumption IS NULL AND customer_name IS NULL AND jsonb_array_length(items) > 0));
ALTER TABLE public.online_charges ADD CONSTRAINT online_charges_credit_check CHECK (
    credit_amount = 0 OR (table_booking_id IS NOT NULL AND rrpp_kind IS NULL));
ALTER TABLE public.online_charges ADD CONSTRAINT online_charges_table_item_fk
    FOREIGN KEY (table_item_id, club_id) REFERENCES public.venue_items (id, club_id);
ALTER TABLE public.online_charges ADD CONSTRAINT online_charges_booking_fk
    FOREIGN KEY (table_booking_id, club_id) REFERENCES public.table_bookings (id, club_id);
CREATE INDEX idx_online_charges_table_item ON public.online_charges (table_item_id, club_id);
CREATE INDEX idx_online_charges_booking    ON public.online_charges (table_booking_id, club_id);

-- Con cuanto pago el cliente en efectivo (paga con). El vuelto que sale de
-- la caja es cash_tendered - cash_amount: el panel lo muestra en Ventas con
-- la hora, para controlarlo con la camara. Se guarda una vez y no cambia.
ALTER TABLE public.online_charges ADD COLUMN cash_tendered numeric(12,2);
ALTER TABLE public.online_charges ADD CONSTRAINT online_charges_cash_tendered_check CHECK (
    cash_tendered IS NULL OR (cash_amount > 0 AND cash_tendered > cash_amount AND cash_tendered <= 99999999.99));
COMMENT ON COLUMN public.online_charges.cash_tendered IS
    'Efectivo que entrego el cliente (paga con), solo si hubo vuelto. Vuelto = cash_tendered - cash_amount.';

-- Un solo QR pendiente por caja de Mercado Pago (cada orden QR va a una):
-- como en la Caja online, de a un QR por caja. Un cobro sin parte de Mercado
-- Pago no queda pendiente: varios Cajeros Moviles de la misma caja cobran en
-- efectivo a la vez.
DROP INDEX public.uq_online_charges_one_pending;
CREATE UNIQUE INDEX uq_online_charges_one_pending
    ON public.online_charges (club_id, mp_external_pos_id) WHERE status = 'pending' AND mp_amount > 0;

-- Lo cotizado no cambia (reemplaza la del 29): la unica excepcion es la
-- noche de un cobro de mesa hecho antes de iniciarla (NULL -> la noche que
-- se inicia; la pone la base, section L).
CREATE OR REPLACE FUNCTION private.online_charge_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    c_mutable CONSTANT text[] := ARRAY['status', 'mp_order_id', 'mp_qr_data', 'mp_payment_id', 'mp_status', 'mp_status_detail',
                                       'paid_amount', 'late_payment', 'sale_id', 'settled_at', 'updated_at', 'night_id',
                                       'cash_tendered'];
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Los cobros no se borran' USING ERRCODE = 'check_violation';
    END IF;
    IF (to_jsonb(NEW) - c_mutable) <> (to_jsonb(OLD) - c_mutable) THEN
        RAISE EXCEPTION 'Lo cotizado de un cobro no cambia' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.night_id IS DISTINCT FROM OLD.night_id
       AND NOT (OLD.night_id IS NULL AND OLD.kind = 'table'
                AND EXISTS (SELECT 1 FROM public.club_nights n
                             WHERE n.id = NEW.night_id AND n.club_id = NEW.club_id AND n.ended_at IS NULL)) THEN
        RAISE EXCEPTION 'La noche de un cobro no cambia' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.cash_tendered IS NOT NULL AND NEW.cash_tendered IS DISTINCT FROM OLD.cash_tendered THEN
        RAISE EXCEPTION 'El vuelto de un cobro no cambia' USING ERRCODE = 'check_violation';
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

-- Una venta no cambia (reemplaza la del 06): la unica excepcion es la
-- noche de la venta de una mesa cobrada antes de iniciarla (NULL -> la
-- noche de su cobro, que la base ya paso a la noche nueva).
CREATE OR REPLACE FUNCTION private.guard_sale_changes()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    c_mutable CONSTANT text[] := ARRAY['status', 'delivered_at', 'delivered_by_user_id', 'updated_at', 'night_id'];
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Las ventas no se borran'
            USING ERRCODE = 'check_violation';
    END IF;
    IF (to_jsonb(NEW) - c_mutable) IS DISTINCT FROM (to_jsonb(OLD) - c_mutable) THEN
        RAISE EXCEPTION 'De una venta solo puede cambiar el estado de retiro'
            USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.night_id IS DISTINCT FROM OLD.night_id
       AND NOT (OLD.night_id IS NULL
                AND EXISTS (SELECT 1 FROM public.online_charges c
                             WHERE c.id = NEW.id AND c.club_id = NEW.club_id AND c.kind = 'table'
                               AND c.night_id = NEW.night_id)) THEN
        RAISE EXCEPTION 'De una venta solo puede cambiar el estado de retiro'
            USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.status = 'delivered' AND NEW.status <> 'delivered' THEN
        RAISE EXCEPTION 'Un ticket entregado no vuelve a pendiente'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;


-- =====================================================================
-- C2) RESERVAS DE MESAS (2026-12-09)
--     Una reserva puede no tener venta (reservada sin cobrar) y no tener
--     noche (para la proxima noche). Vence al parar su noche si no se pago
--     entera. La paga uno o varios cobros 'table' del Cajero Movil.
-- =====================================================================
ALTER TABLE public.table_bookings ALTER COLUMN night_id DROP NOT NULL;
ALTER TABLE public.table_bookings ALTER COLUMN sale_id DROP NOT NULL;
ALTER TABLE public.table_bookings ALTER COLUMN cash_register_id DROP NOT NULL;
ALTER TABLE public.table_bookings ALTER COLUMN sold_by_user_id DROP NOT NULL;
ALTER TABLE public.table_bookings
    ADD COLUMN customer_phone   text,
    ADD COLUMN created_by_type  text,
    ADD COLUMN created_by_id    uuid,
    ADD COLUMN expired_at       timestamptz;
COMMENT ON COLUMN public.table_bookings.night_id IS 'Noche de la reserva. NULL = para la proxima noche (se pone al iniciarla).';
COMMENT ON COLUMN public.table_bookings.sale_id IS 'Venta del cobro que creo la reserva (= id). NULL = reservada sin cobrar.';
COMMENT ON COLUMN public.table_bookings.created_by_type IS 'Quien la reservo o la vendio: user (Cajero Movil o encargado) o platform_admin.';
COMMENT ON COLUMN public.table_bookings.expired_at IS 'Vencio al parar su noche sin estar pagada entera (la mesa quedo libre).';
ALTER TABLE public.table_bookings DROP CONSTRAINT table_bookings_sale_is_booking;
ALTER TABLE public.table_bookings ADD CONSTRAINT table_bookings_sale_is_booking CHECK (sale_id IS NULL OR sale_id = id);
ALTER TABLE public.table_bookings ADD CONSTRAINT table_bookings_seller_check CHECK (
    (sale_id IS NULL) = (cash_register_id IS NULL) AND (sale_id IS NULL) = (sold_by_user_id IS NULL));
ALTER TABLE public.table_bookings ADD CONSTRAINT table_bookings_phone_check
    CHECK (customer_phone IS NULL OR (char_length(customer_phone) <= 30 AND customer_phone ~ '^[0-9+() -]+$'));
ALTER TABLE public.table_bookings ADD CONSTRAINT table_bookings_created_by_check
    CHECK (created_by_type IS NULL OR created_by_type IN ('user', 'platform_admin'));
ALTER TABLE public.table_bookings ADD CONSTRAINT table_bookings_reservation_check
    CHECK (sale_id IS NOT NULL OR (customer_name IS NOT NULL AND created_by_id IS NOT NULL));
COMMENT ON TABLE public.table_bookings IS
    'Reserva o venta de una mesa para una noche (o para la proxima, sin noche). Sin cobrar, con sena o pagada; la cobra el Cajero Movil. Una vigente por mesa y noche; se cancela o vence, no se borra.';

DROP INDEX public.uq_table_bookings_one_active;
CREATE UNIQUE INDEX uq_table_bookings_one_active
    ON public.table_bookings (night_id, item_id) WHERE cancelled_at IS NULL AND expired_at IS NULL;
CREATE UNIQUE INDEX uq_table_bookings_one_next
    ON public.table_bookings (item_id) WHERE night_id IS NULL AND cancelled_at IS NULL AND expired_at IS NULL;

-- El panel reserva (sin cobrar): mesa, cliente y telefono. Noche, foto y
-- autor los pone la base.
GRANT INSERT (id, club_id, item_id, customer_name, customer_phone) ON public.table_bookings TO authenticated;

-- Lo pagado de una reserva: cobros 'table' aprobados (el que la creo y los
-- que la terminan de pagar).
CREATE OR REPLACE FUNCTION private.table_booking_paid(p_booking_id uuid, p_club_id uuid)
RETURNS numeric
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT COALESCE(sum(c.total), 0)::numeric(12,2)
      FROM public.online_charges c
     WHERE c.club_id = p_club_id AND c.kind = 'table' AND c.status = 'approved'
       AND (c.id = p_booking_id OR c.table_booking_id = p_booking_id);
$$;
COMMENT ON FUNCTION private.table_booking_paid(uuid, uuid) IS
    'Cuanto se cobro de una mesa (venta, sena y resto aprobados).';

-- La reserva vigente de una mesa en la noche abierta (o en la proxima si no hay).
CREATE OR REPLACE FUNCTION private.table_booking_current(p_item_id uuid, p_club_id uuid)
RETURNS public.table_bookings
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT b.*
      FROM public.table_bookings b
     WHERE b.item_id = p_item_id AND b.club_id = p_club_id
       AND b.cancelled_at IS NULL AND b.expired_at IS NULL
       AND b.night_id IS NOT DISTINCT FROM (SELECT n.id FROM public.club_nights n
                                             WHERE n.club_id = p_club_id AND n.ended_at IS NULL);
$$;
COMMENT ON FUNCTION private.table_booking_current(uuid, uuid) IS
    'Reserva vigente de una mesa en la noche abierta, o para la proxima noche si no hay una abierta.';

-- Reglas de la reserva (reemplaza la del 37): se crea (reserva del panel o
-- del Cajero Movil, o venta de un cobro), se cancela con motivo, vence al
-- parar su noche y toma la noche al iniciarla. Nada mas cambia.
CREATE OR REPLACE FUNCTION private.table_booking_before_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_actor_type text;
    v_actor_id   uuid;
    v_item       public.venue_items;
    v_fixed      CONSTANT text[] := ARRAY['cancelled_at', 'cancel_reason', 'cancelled_by_type', 'cancelled_by_id',
                                          'expired_at', 'night_id'];
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'La venta de una mesa no se borra: se cancela' USING ERRCODE = 'check_violation';
    END IF;

    SELECT a.actor_type, a.actor_id INTO v_actor_type, v_actor_id FROM private.current_actor() a;

    IF TG_OP = 'UPDATE' THEN
        IF (to_jsonb(NEW) - v_fixed) IS DISTINCT FROM (to_jsonb(OLD) - v_fixed) THEN
            RAISE EXCEPTION 'La venta de una mesa solo se cancela' USING ERRCODE = 'check_violation';
        END IF;
        -- La noche: solo de "proxima noche" a la noche que se inicia.
        IF NEW.night_id IS DISTINCT FROM OLD.night_id THEN
            IF OLD.night_id IS NOT NULL OR NOT EXISTS (
                   SELECT 1 FROM public.club_nights n
                    WHERE n.id = NEW.night_id AND n.club_id = NEW.club_id AND n.ended_at IS NULL) THEN
                RAISE EXCEPTION 'La noche de una mesa no cambia' USING ERRCODE = 'check_violation';
            END IF;
            IF NEW.cancelled_at IS DISTINCT FROM OLD.cancelled_at OR NEW.expired_at IS DISTINCT FROM OLD.expired_at THEN
                RAISE EXCEPTION 'La venta de una mesa solo se cancela' USING ERRCODE = 'check_violation';
            END IF;
            RETURN NEW;
        END IF;
        -- Vence: solo con su noche parada, una vez.
        IF NEW.expired_at IS DISTINCT FROM OLD.expired_at THEN
            IF OLD.expired_at IS NOT NULL OR OLD.cancelled_at IS NOT NULL OR NEW.cancelled_at IS NOT NULL
               OR NOT EXISTS (SELECT 1 FROM public.club_nights n
                               WHERE n.id = OLD.night_id AND n.club_id = OLD.club_id AND n.ended_at IS NOT NULL) THEN
                RAISE EXCEPTION 'Una reserva vence sola al parar su noche' USING ERRCODE = 'check_violation';
            END IF;
            NEW.expired_at := now();
            RETURN NEW;
        END IF;
        IF OLD.cancelled_at IS NOT NULL THEN
            RAISE EXCEPTION 'La venta de la mesa ya esta cancelada' USING ERRCODE = 'check_violation';
        END IF;
        IF OLD.expired_at IS NOT NULL THEN
            RAISE EXCEPTION 'La reserva ya vencio' USING ERRCODE = 'check_violation';
        END IF;
        IF NEW.cancelled_at IS NULL THEN
            RAISE EXCEPTION 'La venta de una mesa solo se cancela' USING ERRCODE = 'check_violation';
        END IF;
        IF NULLIF(btrim(NEW.cancel_reason), '') IS NULL THEN
            RAISE EXCEPTION 'Para cancelar la venta de una mesa hace falta un motivo' USING ERRCODE = 'check_violation';
        END IF;
        NEW.cancel_reason := btrim(NEW.cancel_reason);
        NEW.cancelled_at  := now();
        -- Desde el panel firma quien cancela; desde la base (Cajero Movil,
        -- private.mobile_booking_cancel) viene quien es.
        IF v_actor_id IS NOT NULL THEN
            NEW.cancelled_by_type := v_actor_type;
            NEW.cancelled_by_id   := v_actor_id;
        ELSIF NEW.cancelled_by_id IS NULL OR NEW.cancelled_by_type IS DISTINCT FROM 'user' THEN
            NEW.cancelled_by_type := NULL;
            NEW.cancelled_by_id   := NULL;
        END IF;
        RETURN NEW;
    END IF;

    SELECT * INTO v_item FROM public.venue_items i
     WHERE i.id = NEW.item_id AND i.club_id = NEW.club_id AND i.kind = 'table';
    IF v_item.id IS NULL THEN
        RAISE EXCEPTION 'Solo se vende una mesa del plano' USING ERRCODE = 'check_violation';
    END IF;
    NEW.customer_name  := NULLIF(btrim(NEW.customer_name), '');
    NEW.customer_phone := NULLIF(btrim(NEW.customer_phone), '');
    NEW.created_at     := now();
    NEW.expired_at     := NULL;
    NEW.cancelled_by_type := NULL;
    NEW.cancelled_by_id   := NULL;

    IF NEW.sale_id IS NULL THEN
        -- Reserva sin cobrar: la noche (la abierta o la proxima) y la foto
        -- de la mesa las pone la base; el autor, quien llama (panel) o la
        -- base (Cajero Movil).
        IF v_item.deleted_at IS NOT NULL OR NOT EXISTS (
               SELECT 1 FROM public.venue_floors f
                WHERE f.id = v_item.floor_id AND f.club_id = v_item.club_id AND f.deleted_at IS NULL) THEN
            RAISE EXCEPTION 'La mesa no existe en el plano' USING ERRCODE = 'check_violation';
        END IF;
        IF v_item.price IS NULL THEN
            RAISE EXCEPTION 'La mesa % no tiene precio: el administrador lo carga en el plano', v_item.table_number
                USING ERRCODE = 'check_violation';
        END IF;
        IF NEW.customer_name IS NULL THEN
            RAISE EXCEPTION 'Para reservar una mesa hace falta el nombre del cliente' USING ERRCODE = 'check_violation';
        END IF;
        IF v_actor_id IS NOT NULL THEN
            NEW.created_by_type := v_actor_type;
            NEW.created_by_id   := v_actor_id;
        ELSIF NEW.created_by_type IS DISTINCT FROM 'user' OR NOT EXISTS (
                  SELECT 1 FROM public.users u
                   WHERE u.id = NEW.created_by_id AND u.club_id = NEW.club_id AND u.role = 'cashier_mobile') THEN
            RAISE EXCEPTION 'La reserva la hace un Cajero Movil o el encargado' USING ERRCODE = 'check_violation';
        END IF;
        SELECT n.id INTO NEW.night_id FROM public.club_nights n WHERE n.club_id = NEW.club_id AND n.ended_at IS NULL;
        NEW.table_number       := v_item.table_number;
        NEW.table_label        := v_item.label;
        NEW.price              := v_item.price;
        NEW.consumption_amount := COALESCE(v_item.consumption_amount, 0);
        NEW.cancel_reason      := NULL;
        NEW.cancelled_at       := NULL;
        PERFORM pg_advisory_xact_lock(hashtextextended('onticket:table_sale:' || v_item.id::text, 0));
        IF EXISTS (SELECT 1 FROM public.table_bookings b
                    WHERE b.item_id = v_item.id AND b.club_id = NEW.club_id
                      AND b.cancelled_at IS NULL AND b.expired_at IS NULL
                      AND b.night_id IS NOT DISTINCT FROM NEW.night_id) THEN
            RAISE EXCEPTION 'La mesa % ya esta reservada o vendida', v_item.table_number USING ERRCODE = 'check_violation';
        END IF;
        IF EXISTS (SELECT 1 FROM public.online_charges c
                    WHERE c.table_item_id = v_item.id AND c.club_id = NEW.club_id AND c.kind = 'table'
                      AND c.status = 'pending' AND c.expires_at >= now()) THEN
            RAISE EXCEPTION 'La mesa % se esta cobrando en otro celular', v_item.table_number
                USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
    END IF;

    -- Venta de un cobro (online_sale_create): firma el Cajero Movil. Puede
    -- nacer cancelada (un pago tardio de una mesa que ya se habia vendido a
    -- otro); entonces trae su motivo y nadie la cancelo.
    NEW.created_by_type := 'user';
    NEW.created_by_id   := NEW.sold_by_user_id;
    NEW.cancelled_at    := CASE WHEN NEW.cancel_reason IS NOT NULL THEN now() END;
    RETURN NEW;
END;
$$;

-- Historial: reservada, vendida, cancelada y vencida.
CREATE OR REPLACE FUNCTION private.table_booking_audit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_actor_type text;
    v_actor_id   uuid;
    v_action     text;
BEGIN
    IF TG_OP = 'INSERT' THEN
        v_actor_type := NEW.created_by_type;
        v_actor_id   := NEW.created_by_id;
        v_action     := CASE WHEN NEW.sale_id IS NULL THEN 'table_booking.reserved' ELSE 'table_booking.created' END;
    ELSIF NEW.cancelled_at IS NOT NULL AND OLD.cancelled_at IS NULL THEN
        v_actor_type := NEW.cancelled_by_type;
        v_actor_id   := NEW.cancelled_by_id;
        v_action     := 'table_booking.cancelled';
    ELSIF NEW.expired_at IS NOT NULL AND OLD.expired_at IS NULL THEN
        SELECT a.actor_type, a.actor_id INTO v_actor_type, v_actor_id FROM private.current_actor() a;
        v_action := 'table_booking.expired';
    ELSE
        RETURN NULL;
    END IF;
    IF v_actor_id IS NULL THEN
        RETURN NULL;
    END IF;
    INSERT INTO public.audit_log (club_id, actor_type, actor_id, action, entity_type, entity_id, details)
    VALUES (
        NEW.club_id, v_actor_type, v_actor_id, v_action, 'table_booking', NEW.id,
        jsonb_strip_nulls(jsonb_build_object(
            'table_number', NEW.table_number,
            'price', NEW.price,
            'consumption_amount', NEW.consumption_amount,
            'customer_name', CASE WHEN TG_OP = 'INSERT' AND NEW.sale_id IS NULL THEN NEW.customer_name END,
            'reason', NEW.cancel_reason)));
    RETURN NULL;
END;
$$;


-- =====================================================================
-- D) QUIEN ES: Cajero Movil (caja) y Pedidos (barra)
-- =====================================================================
-- Mismas columnas que private.online_cashier, mas is_mobile.
CREATE OR REPLACE FUNCTION private.mobile_cashier(p_auth_user_id uuid)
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
    is_rrpp            boolean,
    is_mobile          boolean
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT u.id, u.club_id, u.full_name, c.name, r.id, r.name, l.id, l.name,
           r.mp_external_pos_id, false, true
      FROM public.users u
      JOIN public.clubs c              ON c.id = u.club_id AND c.deleted_at IS NULL
      JOIN public.staff_assignments a  ON a.user_id = u.id AND a.club_id = u.club_id
      JOIN public.cash_registers r     ON r.id = a.cash_register_id AND r.club_id = u.club_id
                                      AND r.active AND r.deleted_at IS NULL
      JOIN public.inventory_locations l ON l.id = r.inventory_location_id AND l.club_id = u.club_id
     WHERE u.auth_user_id = p_auth_user_id
       AND u.role = 'cashier_mobile'
       AND u.active
       AND u.deleted_at IS NULL;
$$;
COMMENT ON FUNCTION private.mobile_cashier(uuid) IS
    'El Cajero Movil activo de ese usuario de Supabase Auth, con su caja asignada (activa). Sin fila: no puede cobrar.';

CREATE OR REPLACE FUNCTION private.orders_staff(p_auth_user_id uuid)
RETURNS TABLE (
    user_id       uuid,
    club_id       uuid,
    full_name     text,
    club_name     text,
    location_id   uuid,
    location_name text
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT u.id, u.club_id, u.full_name, c.name, l.id, l.name
      FROM public.users u
      JOIN public.clubs c               ON c.id = u.club_id AND c.deleted_at IS NULL
      JOIN public.staff_assignments a   ON a.user_id = u.id AND a.club_id = u.club_id
      JOIN public.inventory_locations l ON l.id = a.location_id AND l.club_id = u.club_id
                                       AND l.kind = 'bar' AND l.active AND l.deleted_at IS NULL
     WHERE u.auth_user_id = p_auth_user_id
       AND u.role = 'orders'
       AND u.active
       AND u.deleted_at IS NULL;
$$;
COMMENT ON FUNCTION private.orders_staff(uuid) IS
    'La persona de Pedidos activa de ese usuario de Supabase Auth, con su barra asignada (activa).';


-- =====================================================================
-- E) SALDO DEL INICIO DE CONSUMICION
--    Inicio - lo usado en cobros aprobados - lo reservado por cobros
--    pendientes que no vencieron. Una mesa cancelada no tiene saldo.
-- =====================================================================
CREATE OR REPLACE FUNCTION private.table_credit_left(p_booking_id uuid, p_club_id uuid)
RETURNS numeric
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT GREATEST(b.consumption_amount - COALESCE((
               SELECT sum(c.credit_amount)
                 FROM public.online_charges c
                WHERE c.table_booking_id = b.id AND c.club_id = b.club_id
                  AND c.kind = 'products'
                  AND (c.status = 'approved' OR (c.status = 'pending' AND c.expires_at >= now()))), 0), 0)::numeric(12,2)
      FROM public.table_bookings b
     WHERE b.id = p_booking_id AND b.club_id = p_club_id AND b.cancelled_at IS NULL AND b.expired_at IS NULL
       -- El inicio se usa con la mesa pagada entera (no con una reserva o una sena).
       AND private.table_booking_paid(b.id, b.club_id) >= b.price;
$$;
COMMENT ON FUNCTION private.table_credit_left(uuid, uuid) IS
    'Saldo del inicio de consumicion de una mesa pagada entera (NULL si no existe, esta cancelada o vencida, o no se pago entera).';

-- Mesas del club en la noche abierta (o para la proxima, sin noche
-- abierta), para el Cajero Movil. status: free, reserved (sin cobrar),
-- deposit (con sena) o sold (pagada entera).
CREATE OR REPLACE FUNCTION private.mobile_tables(p_club_id uuid)
RETURNS TABLE (
    item_id            uuid,
    floor_id           uuid,
    floor_name         text,
    sector_name        text,
    sector_color       text,
    table_number       integer,
    table_label        text,
    seats              integer,
    price              numeric,
    consumption_amount numeric,
    booking_id         uuid,
    sold_at            timestamptz,
    sold_by            text,
    customer_name      text,
    booking_consumption numeric,
    credit_left        numeric,
    charging           boolean,
    status             text,
    booking_price      numeric,
    paid               numeric,
    customer_phone     text,
    night_open         boolean
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    WITH noche AS (
        SELECT n.id FROM public.club_nights n WHERE n.club_id = p_club_id AND n.ended_at IS NULL
    ),
    m AS (
        SELECT i.*, f.name AS floor_name, s.name AS sector_name, s.color AS sector_color, b.id AS b_id,
               b.created_at AS b_created_at, b.customer_name AS b_customer, b.customer_phone AS b_phone,
               b.consumption_amount AS b_consumption, b.price AS b_price, b.club_id AS b_club,
               COALESCE(u.full_name, cu.full_name, pa.full_name, CASE WHEN b.id IS NOT NULL THEN 'Administrador' END)
                   AS b_by,
               CASE WHEN b.id IS NOT NULL THEN private.table_booking_paid(b.id, b.club_id) END AS b_paid
          FROM public.venue_items i
          JOIN public.venue_floors f ON f.id = i.floor_id AND f.club_id = i.club_id AND f.deleted_at IS NULL
          LEFT JOIN public.venue_sectors s ON s.id = i.sector_id AND s.club_id = i.club_id
          LEFT JOIN public.table_bookings b
                 ON b.item_id = i.id AND b.club_id = i.club_id AND b.cancelled_at IS NULL AND b.expired_at IS NULL
                AND b.night_id IS NOT DISTINCT FROM (SELECT id FROM noche)
          LEFT JOIN public.users u  ON u.id = b.sold_by_user_id AND u.club_id = b.club_id
          LEFT JOIN public.users cu ON cu.id = b.created_by_id AND cu.club_id = b.club_id AND b.created_by_type = 'user'
          LEFT JOIN public.platform_admins pa ON pa.id = b.created_by_id AND b.created_by_type = 'platform_admin'
         WHERE i.club_id = p_club_id AND i.kind = 'table' AND i.deleted_at IS NULL
    )
    SELECT m.id, m.floor_id, m.floor_name, m.sector_name, m.sector_color, m.table_number, m.label, m.seats,
           m.price, m.consumption_amount,
           m.b_id, m.b_created_at, m.b_by, m.b_customer, m.b_consumption,
           CASE WHEN m.b_id IS NOT NULL THEN private.table_credit_left(m.b_id, m.b_club) END,
           EXISTS (SELECT 1 FROM public.online_charges c
                    WHERE c.club_id = m.club_id AND c.table_item_id = m.id AND c.kind = 'table'
                      AND c.status = 'pending' AND c.expires_at >= now()),
           CASE WHEN m.b_id IS NULL THEN 'free'
                WHEN m.b_paid >= m.b_price THEN 'sold'
                WHEN m.b_paid > 0 THEN 'deposit'
                ELSE 'reserved' END,
           m.b_price, m.b_paid, m.b_phone,
           EXISTS (SELECT 1 FROM noche)
      FROM m
     ORDER BY m.table_number;
$$;
COMMENT ON FUNCTION private.mobile_tables(uuid) IS
    'Mesas del plano con su precio e inicio y su reserva en la noche abierta (o para la proxima): estado, lo pagado, quien y el saldo.';


-- =====================================================================
-- F) COBRO DEL CAJERO MOVIL
--    Mesa: p_table_item_id (sin productos). Si esta libre, el cobro la
--    vende (o la sena, con p_table_amount menor al precio); si esta
--    reservada o senada, el cobro paga lo que falta (o una parte). Tambien
--    sin noche abierta: es para la proxima noche.
--    Pedido: p_booking_id + p_items, y p_use_credit para usar el saldo
--    (solo con la noche abierta).
--    El efectivo es parte de lo que queda por cobrar; el resto, por QR.
-- =====================================================================
CREATE OR REPLACE FUNCTION private.mobile_charge_create(
    p_id            uuid,
    p_auth_user_id  uuid,
    p_table_item_id uuid,
    p_customer_name text,
    p_booking_id    uuid,
    p_items         jsonb,
    p_use_credit    boolean,
    p_cash_amount   numeric,
    p_table_amount  numeric DEFAULT NULL
)
RETURNS public.online_charges
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    who      record;
    ch       public.online_charges;
    v_night  uuid;
    v_item   public.venue_items;
    v_book   public.table_bookings;
    v_res    public.table_bookings;
    v_due    numeric(12,2);
    v_quote  jsonb;
    v_lines  jsonb := '[]'::jsonb;
    v_total  numeric(12,2);
    v_credit numeric(12,2) := 0;
    v_cash   numeric(12,2);
    v_mp     numeric(12,2);
    v_acc    uuid;
    v_falta  record;
BEGIN
    SELECT * INTO who FROM private.mobile_cashier(p_auth_user_id);
    IF who.user_id IS NULL THEN
        RAISE EXCEPTION 'No sos un Cajero Movil activo con caja asignada' USING ERRCODE = 'check_violation';
    END IF;

    SELECT * INTO ch FROM public.online_charges c WHERE c.id = p_id;
    IF ch.id IS NOT NULL THEN
        IF ch.club_id <> who.club_id OR ch.cashier_user_id <> who.user_id THEN
            RAISE EXCEPTION 'El cobro no es tuyo' USING ERRCODE = 'check_violation';
        END IF;
        RETURN ch;
    END IF;

    SELECT n.id INTO v_night FROM public.club_nights n WHERE n.club_id = who.club_id AND n.ended_at IS NULL;
    IF v_night IS NULL AND p_table_item_id IS NULL THEN
        RAISE EXCEPTION 'No hay una noche iniciada: los pedidos se cobran con la noche iniciada' USING ERRCODE = 'check_violation';
    END IF;
    IF p_cash_amount IS NULL OR p_cash_amount < 0 OR p_cash_amount <> ROUND(p_cash_amount, 2) THEN
        RAISE EXCEPTION 'Efectivo invalido' USING ERRCODE = 'check_violation';
    END IF;
    IF (p_table_item_id IS NULL) = (p_booking_id IS NULL) THEN
        RAISE EXCEPTION 'Elegi una mesa: para venderla o para cobrarle un pedido' USING ERRCODE = 'check_violation';
    END IF;

    IF p_table_item_id IS NOT NULL THEN
        -- Venta de la mesa: una a la vez por mesa.
        IF p_items IS NOT NULL AND jsonb_typeof(p_items) = 'array' AND jsonb_array_length(p_items) > 0 THEN
            RAISE EXCEPTION 'La venta de una mesa no lleva productos' USING ERRCODE = 'check_violation';
        END IF;
        PERFORM pg_advisory_xact_lock(hashtextextended('onticket:table_sale:' || p_table_item_id::text, 0));
        SELECT * INTO v_item FROM public.venue_items i
         WHERE i.id = p_table_item_id AND i.club_id = who.club_id AND i.kind = 'table' AND i.deleted_at IS NULL
           AND EXISTS (SELECT 1 FROM public.venue_floors f
                        WHERE f.id = i.floor_id AND f.club_id = i.club_id AND f.deleted_at IS NULL);
        IF v_item.id IS NULL THEN
            RAISE EXCEPTION 'La mesa no existe en el plano' USING ERRCODE = 'check_violation';
        END IF;
        IF v_item.price IS NULL THEN
            RAISE EXCEPTION 'La mesa % no tiene precio: el administrador lo carga en el plano', v_item.table_number
                USING ERRCODE = 'check_violation';
        END IF;
        IF EXISTS (SELECT 1 FROM public.online_charges c
                    WHERE c.table_item_id = v_item.id AND c.club_id = who.club_id AND c.kind = 'table'
                      AND c.status = 'pending' AND c.expires_at >= now()) THEN
            RAISE EXCEPTION 'La mesa % se esta cobrando en otro celular', v_item.table_number
                USING ERRCODE = 'check_violation';
        END IF;
        -- Reservada o senada: se paga lo que falta (con la foto de su precio).
        v_res := private.table_booking_current(v_item.id, who.club_id);
        IF v_res.id IS NOT NULL THEN
            v_due := v_res.price - private.table_booking_paid(v_res.id, who.club_id);
            IF v_due <= 0 THEN
                RAISE EXCEPTION 'La mesa % ya esta vendida', v_item.table_number USING ERRCODE = 'check_violation';
            END IF;
            v_item.price := v_res.price;
            v_item.consumption_amount := v_res.consumption_amount;
        ELSE
            v_due := v_item.price;
        END IF;
        IF p_customer_name IS NOT NULL AND char_length(btrim(p_customer_name)) > 80 THEN
            RAISE EXCEPTION 'El nombre del cliente puede tener hasta 80 caracteres' USING ERRCODE = 'check_violation';
        END IF;
        -- Sena o pago parcial: una parte de lo que falta.
        IF p_table_amount IS NOT NULL
           AND (p_table_amount <= 0 OR p_table_amount > v_due OR p_table_amount <> ROUND(p_table_amount, 2)) THEN
            RAISE EXCEPTION 'El monto de la mesa tiene que ser mayor a cero y hasta % (lo que falta)', v_due
                USING ERRCODE = 'check_violation';
        END IF;
        v_total := COALESCE(p_table_amount, v_due);
    ELSE
        -- Pedido de una mesa reservada o vendida esta noche.
        SELECT * INTO v_book FROM public.table_bookings b
         WHERE b.id = p_booking_id AND b.club_id = who.club_id AND b.night_id = v_night
           AND b.cancelled_at IS NULL AND b.expired_at IS NULL;
        IF v_book.id IS NULL THEN
            RAISE EXCEPTION 'La mesa no esta vendida en esta noche' USING ERRCODE = 'check_violation';
        END IF;
        v_quote := private.online_quote(who.club_id, who.cash_register_id, p_items);
        v_lines := v_quote -> 'lines';
        v_total := (v_quote ->> 'total')::numeric;
        IF v_total <= 0 THEN
            RAISE EXCEPTION 'El total tiene que ser mayor a cero' USING ERRCODE = 'check_violation';
        END IF;
        -- El saldo se usa una vez por cobro, hasta el total; candado por mesa:
        -- dos cobros a la vez no gastan el mismo saldo.
        IF p_use_credit THEN
            PERFORM pg_advisory_xact_lock(hashtextextended('onticket:table_credit:' || v_book.id::text, 0));
            v_credit := LEAST(COALESCE(private.table_credit_left(v_book.id, who.club_id), 0), v_total);
        END IF;

        -- Stock de la barra de su caja (archivo 30), con candado por barra.
        PERFORM pg_advisory_xact_lock(hashtextextended('onticket:online_stock:' || who.location_id::text, 0));
        SELECT p.name, pe.qty, s.available INTO v_falta
          FROM (SELECT COALESCE(ci.product_id, (l ->> 'product_id')::uuid) AS product_id,
                       sum((l ->> 'quantity')::integer * COALESCE(ci.quantity, 1)) AS qty
                  FROM jsonb_array_elements(v_lines) l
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
    END IF;

    v_cash := p_cash_amount;
    IF v_cash > v_total - v_credit THEN
        RAISE EXCEPTION 'El efectivo no puede superar lo que hay que cobrar' USING ERRCODE = 'check_violation';
    END IF;
    v_mp := v_total - v_credit - v_cash;

    IF v_mp > 0 THEN
        SELECT a.id INTO v_acc FROM public.mp_accounts a WHERE a.club_id = who.club_id AND a.active;
        IF v_acc IS NULL THEN
            RAISE EXCEPTION 'El club no tiene una cuenta de Mercado Pago conectada' USING ERRCODE = 'check_violation';
        END IF;
        IF who.mp_external_pos_id IS NULL THEN
            RAISE EXCEPTION 'La caja no tiene su caja de Mercado Pago configurada' USING ERRCODE = 'check_violation';
        END IF;
        -- De a un QR pendiente por caja de Mercado Pago (la de su caja), como
        -- la Caja online; el efectivo no espera.
        UPDATE public.online_charges c
           SET status = 'expired', settled_at = now()
         WHERE c.club_id = who.club_id AND c.mp_external_pos_id = who.mp_external_pos_id
           AND c.status = 'pending' AND c.expires_at < now();
        IF EXISTS (SELECT 1 FROM public.online_charges c
                    WHERE c.club_id = who.club_id AND c.mp_external_pos_id = who.mp_external_pos_id
                      AND c.status = 'pending' AND c.mp_amount > 0) THEN
            RAISE EXCEPTION 'Hay otro cobro con QR pendiente en esta caja de Mercado Pago: espera a que se pague o se cancele'
                USING ERRCODE = 'check_violation';
        END IF;
    END IF;

    INSERT INTO public.online_charges (id, club_id, cash_register_id, location_id, cashier_user_id, night_id,
                                       items, taxes, total, cash_amount, mp_amount, credit_amount,
                                       mp_account_id, mp_external_pos_id,
                                       kind, table_item_id, table_number, table_label, table_price, table_consumption,
                                       customer_name, table_booking_id)
    VALUES (p_id, who.club_id, who.cash_register_id, who.location_id, who.user_id, v_night,
            v_lines,
            -- Impuestos sobre lo cobrado con efectivo y Mercado Pago (el inicio
            -- de consumicion ya pago los suyos con la mesa).
            private.online_taxes(who.club_id, v_total, v_cash, v_mp),
            v_total, v_cash, v_mp, v_credit,
            CASE WHEN v_mp > 0 THEN v_acc END, CASE WHEN v_mp > 0 THEN who.mp_external_pos_id END,
            CASE WHEN v_item.id IS NOT NULL THEN 'table' ELSE 'products' END,
            v_item.id, v_item.table_number, v_item.label, v_item.price,
            CASE WHEN v_item.id IS NOT NULL THEN COALESCE(v_item.consumption_amount, 0) END,
            CASE WHEN v_item.id IS NOT NULL AND v_res.id IS NULL THEN NULLIF(btrim(p_customer_name), '')
                 WHEN v_res.id IS NOT NULL THEN v_res.customer_name END,
            COALESCE(v_book.id, v_res.id))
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
COMMENT ON FUNCTION private.mobile_charge_create(uuid, uuid, uuid, text, uuid, jsonb, boolean, numeric, numeric) IS
    'Cobro del Cajero Movil: venta, sena o resto de una mesa (precio del plano; tambien para la proxima noche) o pedido de una mesa de la noche, con el saldo del inicio de consumicion. Idempotente por id. Solo service_role.';

-- Cancelar un cobro pendiente del Cajero Movil (solo el suyo).
CREATE OR REPLACE FUNCTION private.mobile_charge_cancel(p_id uuid, p_auth_user_id uuid)
RETURNS public.online_charges
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    who record;
    ch  public.online_charges;
BEGIN
    SELECT * INTO who FROM private.mobile_cashier(p_auth_user_id);
    IF who.user_id IS NULL THEN
        RAISE EXCEPTION 'No sos un Cajero Movil activo con caja asignada' USING ERRCODE = 'check_violation';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('sale_redemption:' || p_id::text, 0));
    SELECT * INTO ch FROM public.online_charges c
     WHERE c.id = p_id AND c.club_id = who.club_id AND c.cashier_user_id = who.user_id FOR UPDATE;
    IF ch.id IS NULL THEN
        RAISE EXCEPTION 'El cobro no es tuyo' USING ERRCODE = 'check_violation';
    END IF;
    IF ch.status <> 'pending' THEN
        RETURN ch;
    END IF;
    UPDATE public.online_charges c SET status = 'canceled', settled_at = now() WHERE c.id = p_id RETURNING * INTO ch;
    RETURN ch;
END;
$$;


-- Guarda con cuanto pago el cliente (paga con) en un cobro con efectivo de
-- quien lo cobro (Caja online, Caja online RRPP o Cajero Movil), una sola
-- vez: un reintento con el mismo id no lo cambia. caja-online la llama en
-- la misma transaccion que crea el cobro.
CREATE OR REPLACE FUNCTION private.online_charge_set_cash_tendered(p_id uuid, p_auth_user_id uuid, p_tendered numeric)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    ch public.online_charges;
BEGIN
    SELECT c.* INTO ch FROM public.online_charges c
      JOIN public.users u ON u.id = c.cashier_user_id AND u.club_id = c.club_id
     WHERE c.id = p_id AND u.auth_user_id = p_auth_user_id
     FOR UPDATE OF c;
    IF ch.id IS NULL THEN
        RAISE EXCEPTION 'El cobro no es tuyo' USING ERRCODE = 'check_violation';
    END IF;
    IF ch.cash_tendered IS NOT NULL THEN
        RETURN;
    END IF;
    IF ch.cash_amount <= 0 THEN
        RAISE EXCEPTION 'El cobro no tiene efectivo' USING ERRCODE = 'check_violation';
    END IF;
    IF p_tendered IS NULL OR p_tendered <= ch.cash_amount THEN
        RAISE EXCEPTION 'Paga con: tiene que ser mas que el efectivo a cobrar' USING ERRCODE = 'check_violation';
    END IF;
    UPDATE public.online_charges c SET cash_tendered = p_tendered WHERE c.id = p_id;
END;
$$;
COMMENT ON FUNCTION private.online_charge_set_cash_tendered(uuid, uuid, numeric) IS
    'Guarda una vez con cuanto pago el cliente en efectivo (para ver el vuelto en Ventas). Solo quien hizo el cobro.';


-- =====================================================================
-- G) VENTA DEL COBRO (misma funcion del 36; suma la mesa, el inicio de
--    consumicion y el pedido pendiente para Pedidos)
-- =====================================================================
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

    -- Archivo 36: el numero es por club, asi que el candado tambien.
    PERFORM pg_advisory_xact_lock(hashtextextended('online_ticket:' || ch.club_id::text, 0));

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
     WHERE s.club_id = ch.club_id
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
    -- Archivo 38: la parte pagada con el inicio de consumicion de la mesa.
    IF ch.credit_amount > 0 THEN
        INSERT INTO public.sale_payments (id, club_id, sale_id, method, amount)
        VALUES (gen_random_uuid(), ch.club_id, ch.id, 'table_credit', ch.credit_amount);
    END IF;

    FOR t IN SELECT * FROM jsonb_array_elements(ch.taxes) LOOP
        INSERT INTO public.sale_taxes (id, club_id, sale_id, tax_id, tax_name, kind, percentage, fixed_amount,
                                       applies_to_methods, taxable_ratio, amount)
        VALUES (gen_random_uuid(), ch.club_id, ch.id, (t ->> 'tax_id')::uuid, t ->> 'tax_name', t ->> 'kind',
                (t ->> 'percentage')::numeric, (t ->> 'fixed_amount')::numeric, t ->> 'applies_to_methods',
                (t ->> 'taxable_ratio')::numeric, (t ->> 'amount')::numeric);
    END LOOP;

    -- Archivo 38: la venta (o sena) de una mesa libre crea su table_bookings.
    -- Si la mesa ya se vendio o reservo a otro (un QR pagado tarde), nace
    -- cancelada: la venta queda y se devuelve la plata
    -- (v_table_booking_issues). El cobro del resto de una reserva
    -- (table_booking_id) no crea otra.
    IF ch.kind = 'table' AND ch.table_booking_id IS NULL THEN
        INSERT INTO public.table_bookings (id, club_id, night_id, item_id, table_number, table_label, price,
                                           consumption_amount, customer_name, cash_register_id, sold_by_user_id,
                                           sale_id, cancel_reason)
        VALUES (ch.id, ch.club_id, ch.night_id, ch.table_item_id, ch.table_number, ch.table_label, ch.table_price,
                ch.table_consumption, ch.customer_name, ch.cash_register_id, ch.cashier_user_id, ch.id,
                CASE WHEN EXISTS (SELECT 1 FROM public.table_bookings b
                                   WHERE b.item_id = ch.table_item_id AND b.club_id = ch.club_id
                                     AND b.night_id IS NOT DISTINCT FROM ch.night_id
                                     AND b.cancelled_at IS NULL AND b.expired_at IS NULL)
                     THEN 'Pago tardio: la mesa ya estaba vendida' END);
    END IF;

    -- El pedido de un Cajero Movil queda pendiente: lo entrega Pedidos.
    IF ch.kind = 'table' OR ch.table_booking_id IS NULL THEN
        INSERT INTO public.sale_status_events (id, club_id, sale_id, event_type, scanned_by_user_id, occurred_at)
        VALUES (ch.id, ch.club_id, ch.id, 'delivered', ch.cashier_user_id, now());
    END IF;

    RETURN ch.id;
END;
$$;
COMMENT ON FUNCTION private.online_sale_create(uuid, uuid) IS
    'Crea la venta de un cobro de la Caja online o del Cajero Movil con lo que cotizo la base (beneficio RRPP, mesa, inicio de consumicion). Numero OL- por club. Idempotente.';


-- =====================================================================
-- H) PEDIDOS: marcar entregado
--    Solo pedidos de Cajeros Moviles de cajas que venden desde su barra.
--    Idempotente (el evento usa el id de la venta).
-- =====================================================================
CREATE OR REPLACE FUNCTION private.order_deliver(p_sale_id uuid, p_auth_user_id uuid)
RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    who      record;
    v_status text;
BEGIN
    SELECT * INTO who FROM private.orders_staff(p_auth_user_id);
    IF who.user_id IS NULL THEN
        RAISE EXCEPTION 'No sos Pedidos activo con una barra asignada' USING ERRCODE = 'check_violation';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('sale_redemption:' || p_sale_id::text, 0));
    SELECT s.status INTO v_status
      FROM public.sales s
      JOIN public.online_charges c ON c.id = s.id AND c.club_id = s.club_id
     WHERE s.id = p_sale_id AND s.club_id = who.club_id
       AND c.kind = 'products' AND c.table_booking_id IS NOT NULL AND c.location_id = who.location_id;
    IF v_status IS NULL THEN
        RAISE EXCEPTION 'El pedido no es de tu barra' USING ERRCODE = 'check_violation';
    END IF;
    IF v_status = 'delivered' THEN
        RETURN 'already';
    END IF;
    INSERT INTO public.sale_status_events (id, club_id, sale_id, event_type, scanned_by_user_id, occurred_at)
    VALUES (p_sale_id, who.club_id, p_sale_id, 'delivered', who.user_id, now())
    ON CONFLICT (id) DO NOTHING;
    RETURN 'delivered';
END;
$$;
COMMENT ON FUNCTION private.order_deliver(uuid, uuid) IS
    'Pedidos marca entregado un pedido de Cajero Movil de su barra. Idempotente. Solo service_role.';


-- =====================================================================
-- I) VISTAS
-- =====================================================================
-- Una venta de mesa no tiene productos: su total es el precio de la mesa.
-- (Mismas columnas que el 07: CREATE OR REPLACE conserva permisos.)
CREATE OR REPLACE VIEW public.v_sales_integrity_issues
WITH (security_invoker = true) AS
SELECT
    s.id AS sale_id,
    s.club_id,
    s.ticket_number,
    s.total,
    COALESCE(i.items_total, 0) AS items_total,
    COALESCE(p.paid_total, 0)  AS paid_total
FROM public.sales s
LEFT JOIN (
    SELECT si.sale_id, SUM(si.line_total) AS items_total
      FROM public.sale_items si
     GROUP BY si.sale_id
) i ON i.sale_id = s.id
LEFT JOIN (
    SELECT sp.sale_id, SUM(sp.amount) AS paid_total
      FROM public.sale_payments sp
     GROUP BY sp.sale_id
) p ON p.sale_id = s.id
LEFT JOIN public.online_charges oc ON oc.id = s.id AND oc.club_id = s.club_id AND oc.kind = 'table'
WHERE s.total <> COALESCE(i.items_total, 0) + COALESCE(oc.total, 0)
   OR s.total <> COALESCE(p.paid_total, 0);
COMMENT ON VIEW public.v_sales_integrity_issues IS
    'Ventas cuyo total no coincide con la suma de items (mas lo cobrado si es el cobro de una mesa: venta, sena o resto) o de pagos.';

-- Resumen por caja: "Consumo de mesa" aparte (no es plata que entra:
-- se cobro con la mesa). Mismas columnas del 30 y una mas al final.
CREATE OR REPLACE VIEW public.v_night_register_summary
WITH (security_invoker = true) AS
WITH f AS (
    SELECT cf.night_id, cf.cash_register_id,
           COALESCE(sum(cf.amount) FILTER (WHERE cf.kind = 'opening'), 0) AS opening_float,
           COALESCE(sum(cf.amount) FILTER (WHERE cf.kind <> 'opening'), 0) AS added_float
      FROM public.cash_register_floats cf
     GROUP BY cf.night_id, cf.cash_register_id
),
v AS (
    SELECT s.night_id, s.cash_register_id,
           count(*)                                          AS tickets,
           sum(s.total)                                      AS sales_total
      FROM public.sales s
     WHERE s.night_id IS NOT NULL
     GROUP BY s.night_id, s.cash_register_id
),
pay AS (
    SELECT s.night_id, s.cash_register_id,
           COALESCE(sum(sp.amount) FILTER (WHERE sp.method = 'cash'), 0)     AS cash_sales,
           COALESCE(sum(sp.amount) FILTER (WHERE sp.method = 'pix'), 0)      AS pix_sales,
           COALESCE(sum(sp.amount) FILTER (WHERE sp.method = 'transfer'), 0) AS transfer_sales,
           COALESCE(sum(sp.amount) FILTER (WHERE sp.method NOT IN ('cash', 'pix', 'transfer', 'mercadopago', 'table_credit')), 0) AS other_sales,
           COALESCE(sum(sp.amount) FILTER (WHERE sp.method = 'mercadopago'), 0) AS mercadopago_sales,
           COALESCE(sum(sp.amount) FILTER (WHERE sp.method = 'table_credit'), 0) AS table_credit_sales
      FROM public.sales s
      JOIN public.sale_payments sp ON sp.sale_id = s.id AND sp.club_id = s.club_id
     WHERE s.night_id IS NOT NULL
     GROUP BY s.night_id, s.cash_register_id
)
SELECT n.id                                              AS night_id,
       n.club_id,
       cr.id                                             AS cash_register_id,
       cr.name                                           AS cash_register_name,
       COALESCE(f.opening_float, 0)                      AS opening_float,
       COALESCE(f.added_float, 0)                        AS added_float,
       COALESCE(f.opening_float, 0) + COALESCE(f.added_float, 0) AS float_total,
       COALESCE(v.tickets, 0)                            AS tickets,
       COALESCE(v.sales_total, 0)                        AS sales_total,
       COALESCE(pay.cash_sales, 0)                       AS cash_sales,
       COALESCE(pay.pix_sales, 0)                        AS pix_sales,
       COALESCE(pay.transfer_sales, 0)                   AS transfer_sales,
       COALESCE(pay.other_sales, 0)                      AS other_sales,
       COALESCE(f.opening_float, 0) + COALESCE(f.added_float, 0) + COALESCE(pay.cash_sales, 0) AS expected_cash,
       COALESCE(pay.mercadopago_sales, 0)                AS mercadopago_sales,
       COALESCE(pay.table_credit_sales, 0)               AS table_credit_sales
  FROM public.club_nights n
  JOIN public.cash_registers cr ON cr.club_id = n.club_id
  LEFT JOIN f   ON f.night_id = n.id   AND f.cash_register_id = cr.id
  LEFT JOIN v   ON v.night_id = n.id   AND v.cash_register_id = cr.id
  LEFT JOIN pay ON pay.night_id = n.id AND pay.cash_register_id = cr.id
 WHERE (cr.deleted_at IS NULL AND cr.active) OR f.night_id IS NOT NULL OR v.night_id IS NOT NULL;
COMMENT ON VIEW public.v_night_register_summary IS
    'Por noche y caja: cambio, ventas por metodo (Consumo de mesa aparte: se cobro con la mesa) y efectivo esperado.';

-- Reservas y ventas de mesas con lo cobrado y lo que queda del inicio
-- (panel: Mesas). status: reserved (sin cobrar), deposit (con sena), sold
-- (pagada entera); night_id NULL = para la proxima noche.
CREATE VIEW public.v_table_bookings
WITH (security_invoker = true) AS
WITH b AS (
    SELECT b.*,
           COALESCE((SELECT sum(c.total) FROM public.online_charges c
                      WHERE c.club_id = b.club_id AND c.kind = 'table' AND c.status = 'approved'
                        AND (c.id = b.id OR c.table_booking_id = b.id)), 0) AS paid_amount,
           COALESCE((SELECT sum(c.credit_amount) FROM public.online_charges c
                      WHERE c.table_booking_id = b.id AND c.club_id = b.club_id AND c.kind = 'products'
                        AND c.status = 'approved'), 0) AS consumption_used
      FROM public.table_bookings b
)
SELECT b.id, b.club_id, b.night_id, b.item_id, b.table_number, b.table_label, b.price, b.consumption_amount,
       b.customer_name, b.cash_register_id, r.name AS cash_register_name, b.sold_by_user_id,
       COALESCE(u.full_name, cu.full_name, pa.full_name, 'Administrador') AS sold_by_name,
       b.sale_id, s.ticket_number, b.created_at,
       b.cancelled_at, b.cancel_reason,
       b.consumption_used,
       CASE WHEN b.cancelled_at IS NULL AND b.expired_at IS NULL AND b.paid_amount >= b.price THEN
           GREATEST(b.consumption_amount - b.consumption_used, 0)
       ELSE 0 END AS consumption_left,
       CASE WHEN b.paid_amount >= b.price THEN 'sold' WHEN b.paid_amount > 0 THEN 'deposit' ELSE 'reserved' END
           AS status,
       b.paid_amount, b.customer_phone, b.expired_at, b.created_by_type, b.created_by_id
  FROM b
  LEFT JOIN public.cash_registers r ON r.id = b.cash_register_id AND r.club_id = b.club_id
  LEFT JOIN public.users u          ON u.id = b.sold_by_user_id AND u.club_id = b.club_id
  LEFT JOIN public.users cu         ON cu.id = b.created_by_id AND cu.club_id = b.club_id AND b.created_by_type = 'user'
  LEFT JOIN public.platform_admins pa ON pa.id = b.created_by_id AND b.created_by_type = 'platform_admin'
  LEFT JOIN public.sales s          ON s.id = b.sale_id AND s.club_id = b.club_id;
COMMENT ON VIEW public.v_table_bookings IS
    'Reservas y ventas de mesas: estado (reservada, senada, vendida), lo cobrado, quien, foto del precio e inicio, cuanto del inicio se uso y cuanto queda.';

-- Control: plata cobrada de una mesa que no se uso: cancelada (o pagada
-- tarde cuando ya estaba vendida) o reserva con sena que vencio al parar
-- la noche. Hay que devolverla (o decidir que se queda).
CREATE VIEW public.v_table_booking_issues
WITH (security_invoker = true) AS
SELECT x.issue, x.club_id, x.night_id, x.booking_id, x.sale_id, s.ticket_number, x.table_number, x.amount,
       x.cancel_reason, x.cancelled_at
  FROM (
    SELECT CASE WHEN b.cancelled_at IS NOT NULL THEN 'cancelled_paid' ELSE 'expired_deposit' END::text AS issue,
           b.club_id, b.night_id, b.id AS booking_id, b.sale_id, b.table_number,
           (SELECT sum(c.total) FROM public.online_charges c
             WHERE c.club_id = b.club_id AND c.kind = 'table' AND c.status = 'approved'
               AND (c.id = b.id OR c.table_booking_id = b.id)) AS amount,
           b.cancel_reason, COALESCE(b.cancelled_at, b.expired_at) AS cancelled_at
      FROM public.table_bookings b
     WHERE b.cancelled_at IS NOT NULL OR b.expired_at IS NOT NULL
  ) x
  LEFT JOIN public.sales s ON s.id = x.sale_id AND s.club_id = x.club_id
 WHERE x.amount > 0;
COMMENT ON VIEW public.v_table_booking_issues IS
    'Plata cobrada de mesas canceladas (o pagadas tarde cuando ya estaban vendidas) o de senas de reservas vencidas: devolverla.';

-- Pedidos de los Cajeros Moviles (panel y Edge Function pedidos).
CREATE VIEW public.v_mobile_orders
WITH (security_invoker = true) AS
SELECT s.id AS sale_id, s.club_id, s.night_id, s.ticket_number, s.total, s.status, s.delivered_at,
       s.delivered_by_user_id, du.full_name AS delivered_by_name,
       c.location_id, l.name AS location_name, c.cash_register_id, c.cashier_user_id, u.full_name AS cashier_name,
       b.id AS booking_id, b.table_number, b.table_label, c.cash_amount, c.mp_amount, c.credit_amount,
       c.items, s.received_at AS created_at
  FROM public.online_charges c
  JOIN public.sales s                ON s.id = c.sale_id AND s.club_id = c.club_id
  JOIN public.table_bookings b       ON b.id = c.table_booking_id AND b.club_id = c.club_id
  JOIN public.inventory_locations l  ON l.id = c.location_id AND l.club_id = c.club_id
  JOIN public.users u                ON u.id = c.cashier_user_id AND u.club_id = c.club_id
  LEFT JOIN public.users du          ON du.id = s.delivered_by_user_id AND du.club_id = s.club_id
 WHERE c.table_booking_id IS NOT NULL AND c.kind = 'products';
COMMENT ON VIEW public.v_mobile_orders IS
    'Pedidos de los Cajeros Moviles: mesa, productos, como se pago, cuanto se desconto del inicio y si se entrego.';

REVOKE ALL ON public.v_table_bookings, public.v_table_booking_issues, public.v_mobile_orders FROM PUBLIC, anon;
GRANT SELECT ON public.v_table_bookings, public.v_table_booking_issues, public.v_mobile_orders
    TO authenticated, service_role;

-- Ventas del panel (reemplaza la del 33): suma table_credit_amount, lo
-- pagado con el inicio de consumicion de una mesa. Ya entro con la venta de
-- la mesa, asi que el panel lo resta del total de la lista y de cada caja.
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
       COALESCE(r.discount, 0)::numeric(12,2)      AS rrpp_discount,
       COALESCE(p.table_credit_amount, 0)          AS table_credit_amount,
       oc.cash_tendered,
       (oc.cash_tendered - oc.cash_amount)::numeric(12,2) AS cash_change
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
               sum(x.amount)                                      AS paid_total,
               sum(x.amount) FILTER (WHERE x.method = 'table_credit') AS table_credit_amount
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
       ) r ON true
  -- Caja online: con cuanto pago el cliente en efectivo y el vuelto.
  LEFT JOIN LATERAL (
        SELECT c.cash_tendered, c.cash_amount
          FROM public.online_charges c
         WHERE c.sale_id = s.id AND c.club_id = s.club_id AND c.cash_tendered IS NOT NULL
         LIMIT 1
       ) oc ON true;
COMMENT ON VIEW public.v_sales_list IS
    'Ventas para el panel: cajero, caja, metodos, monto por metodo, retiro, fuera de noche, RRPP, costo de los frees, descuento RRPP, lo pagado con el inicio de la mesa y el vuelto en efectivo (paga con y vuelto).';
REVOKE ALL ON public.v_sales_list FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.v_sales_list TO authenticated, service_role;



-- =====================================================================
-- K) DASHBOARD SIN EL CONSUMO DE MESA DOS VECES
--    La mesa se cobra entera al venderla; un pedido pagado con su inicio
--    (metodo table_credit) no es plata nueva. Las funciones del 35 sumaban
--    sales.total: se reemplazan para restar lo pagado con el inicio (como
--    Ventas). Por producto se ve lo consumido, tambien con el inicio.
-- =====================================================================
CREATE OR REPLACE FUNCTION public.dashboard_night_sales(
    p_club_id            uuid,
    p_night_id           uuid,
    p_cut_like_night_id  uuid DEFAULT NULL,
    p_align              text DEFAULT 'start'
)
RETURNS TABLE (
    sale_id            uuid,
    cash_register_id   uuid,
    cashier_user_id    uuid,
    total              numeric,
    tax_total          numeric,
    is_rrpp            boolean,
    status             text,
    delivered_at       timestamptz,
    created_at_device  timestamptz
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT s.id, s.cash_register_id, s.cashier_user_id, s.total - COALESCE(cr.amount, 0), COALESCE(t.amount, 0),
           s.is_rrpp, s.status, s.delivered_at, s.created_at_device
      FROM public.dashboard_night_window(p_club_id, p_night_id, p_cut_like_night_id, p_align) w
      JOIN public.sales s ON s.club_id = p_club_id AND s.night_id = w.night_id
      LEFT JOIN LATERAL (
            SELECT sum(st.amount) AS amount
              FROM public.sale_taxes st
             WHERE st.sale_id = s.id AND st.club_id = s.club_id
           ) t ON true
      -- Lo pagado con el inicio de consumicion de una mesa ya se cobro con
      -- la mesa (archivo 38): no se suma dos veces.
      LEFT JOIN LATERAL (
            SELECT sum(sp.amount) AS amount
              FROM public.sale_payments sp
             WHERE sp.sale_id = s.id AND sp.club_id = s.club_id AND sp.method = 'table_credit'
           ) cr ON true
     WHERE NOT COALESCE(s.created_at_device > w.ended_at, false)
       AND (w.cut_at IS NULL OR s.created_at_device < w.cut_at)
$$;
COMMENT ON FUNCTION public.dashboard_night_sales(uuid, uuid, uuid, text) IS
    'Dashboard: ventas de la noche (sin las fuera de noche), opcionalmente hasta la altura de otra noche, con su impuesto. total = lo cobrado sin el consumo de mesa (archivo 38).';

CREATE OR REPLACE FUNCTION public.dashboard_night_breakdown(
    p_club_id            uuid,
    p_night_id           uuid,
    p_dimension          text,
    p_cut_like_night_id  uuid DEFAULT NULL,
    p_align              text DEFAULT 'start'
)
RETURNS TABLE (
    item_key     text,
    item_label   text,
    item_kind    text,
    tickets      bigint,
    units        bigint,
    gross_total  numeric,
    tax_total    numeric,
    net_total    numeric,
    cost_total   numeric,
    net_margin   numeric
)
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
#variable_conflict use_column
BEGIN
    IF p_dimension IS NULL OR p_dimension NOT IN ('method', 'register', 'bar', 'cashier', 'product') THEN
        RAISE EXCEPTION 'Desglose invalido: % (method, register, bar, cashier o product)', p_dimension
            USING ERRCODE = 'check_violation';
    END IF;

    IF p_dimension = 'method' THEN
        RETURN QUERY
        WITH v AS (
            SELECT * FROM public.dashboard_night_sales(p_club_id, p_night_id, p_cut_like_night_id, p_align)
        ),
        pagos AS (
            SELECT sp.sale_id, sp.method, sum(sp.amount) AS amount
              FROM public.sale_payments sp
             WHERE sp.club_id = p_club_id AND sp.sale_id IN (SELECT v.sale_id FROM v)
               AND sp.method <> 'table_credit'   -- consumo de mesa: ya cobrado con la mesa (archivo 38)
             GROUP BY sp.sale_id, sp.method
        ),
        reparto AS (
            SELECT t.id AS sale_tax_id, t.amount AS tax_amount,
                   COALESCE(p.method, 'other') AS method,
                   p.amount AS paid,
                   sum(p.amount) OVER (PARTITION BY t.id) AS paid_taxed,
                   row_number() OVER (PARTITION BY t.id ORDER BY p.method) AS n,
                   count(*) OVER (PARTITION BY t.id) AS lineas
              FROM public.sale_taxes t
              LEFT JOIN pagos p
                     ON p.sale_id = t.sale_id
                    AND p.method = ANY (string_to_array(t.applies_to_methods, ','))
                    AND p.amount > 0
             WHERE t.club_id = p_club_id AND t.sale_id IN (SELECT v.sale_id FROM v)
        ),
        partes AS (
            SELECT r.*,
                   CASE WHEN r.paid IS NULL OR r.paid_taxed IS NULL OR r.paid_taxed = 0 THEN r.tax_amount
                        ELSE ROUND(r.tax_amount * r.paid / r.paid_taxed, 2) END AS parte
              FROM reparto r
        ),
        ajustado AS (
            SELECT p.method,
                   CASE WHEN p.n = p.lineas
                        THEN p.tax_amount - COALESCE(sum(p.parte) OVER (PARTITION BY p.sale_tax_id) - p.parte, 0)
                        ELSE p.parte END AS amount
              FROM partes p
        ),
        imp AS (
            SELECT a.method, sum(a.amount) AS amount FROM ajustado a GROUP BY a.method
        ),
        cobrado AS (
            SELECT p.method, count(DISTINCT p.sale_id) AS tickets, sum(p.amount) AS amount
              FROM pagos p GROUP BY p.method
        )
        SELECT COALESCE(c.method, i.method),
               COALESCE(pm.label, 'Otro'),
               NULL::text,
               COALESCE(c.tickets, 0),
               NULL::bigint,
               COALESCE(c.amount, 0),
               COALESCE(i.amount, 0),
               COALESCE(c.amount, 0) - COALESCE(i.amount, 0),
               NULL::numeric,
               NULL::numeric
          FROM cobrado c
          FULL JOIN imp i ON i.method = c.method
          LEFT JOIN public.payment_methods pm ON pm.code = COALESCE(c.method, i.method)
         ORDER BY COALESCE(c.amount, 0) DESC, COALESCE(pm.sort_order, 999);
        RETURN;
    END IF;

    IF p_dimension = 'product' THEN
        RETURN QUERY
        WITH v AS (
            SELECT * FROM public.dashboard_night_sales(p_club_id, p_night_id, p_cut_like_night_id, p_align)
        ),
        sub AS (
            SELECT x.sale_item_id, sum(x.quantity) AS quantity, sum(x.quantity * x.substitute_unit_cost) AS cost
              FROM public.sale_item_substitutions x
             WHERE x.club_id = p_club_id AND x.sale_id IN (SELECT v.sale_id FROM v)
             GROUP BY x.sale_item_id
        ),
        li AS (
            SELECT si.product_id, si.product_name, si.sale_id, si.quantity, si.line_total,
                   (si.quantity - COALESCE(sub.quantity, 0)) * si.unit_cost + COALESCE(sub.cost, 0) AS cost,
                   -- El impuesto de la venta se reparte por lo cobrado en cada linea
                   -- (con el consumo de mesa incluido: v.total ya no lo trae).
                   CASE WHEN sum(si.line_total) OVER (PARTITION BY si.sale_id) > 0
                        THEN ROUND(v.tax_total * si.line_total / sum(si.line_total) OVER (PARTITION BY si.sale_id), 2)
                        ELSE 0 END AS tax
              FROM public.sale_items si
              JOIN v ON v.sale_id = si.sale_id
              LEFT JOIN sub ON sub.sale_item_id = si.id
             WHERE si.club_id = p_club_id
        )
        SELECT li.product_id::text,
               COALESCE(max(pr.name), max(li.product_name)),
               COALESCE(max(pr.kind), 'product'),
               count(DISTINCT li.sale_id),
               sum(li.quantity)::bigint,
               sum(li.line_total),
               sum(li.tax),
               sum(li.line_total) - sum(li.tax),
               sum(li.cost),
               sum(li.line_total) - sum(li.tax) - sum(li.cost)
          FROM li
          LEFT JOIN public.products pr ON pr.id = li.product_id AND pr.club_id = p_club_id
         GROUP BY li.product_id
         ORDER BY sum(li.line_total) DESC, sum(li.quantity) DESC;
        RETURN;
    END IF;

    -- register, bar, cashier: por venta, con sus unidades y su costo real.
    RETURN QUERY
    WITH v AS (
        SELECT * FROM public.dashboard_night_sales(p_club_id, p_night_id, p_cut_like_night_id, p_align)
    ),
    sub AS (
        SELECT x.sale_item_id, sum(x.quantity) AS quantity, sum(x.quantity * x.substitute_unit_cost) AS cost
          FROM public.sale_item_substitutions x
         WHERE x.club_id = p_club_id AND x.sale_id IN (SELECT v.sale_id FROM v)
         GROUP BY x.sale_item_id
    ),
    lv AS (
        SELECT si.sale_id,
               sum(si.quantity) AS units,
               sum((si.quantity - COALESCE(sub.quantity, 0)) * si.unit_cost + COALESCE(sub.cost, 0)) AS cost
          FROM public.sale_items si
          LEFT JOIN sub ON sub.sale_item_id = si.id
         WHERE si.club_id = p_club_id AND si.sale_id IN (SELECT v.sale_id FROM v)
         GROUP BY si.sale_id
    ),
    k AS (
        SELECT CASE p_dimension
                    WHEN 'register' THEN v.cash_register_id::text
                    WHEN 'bar'      THEN cr.inventory_location_id::text
                    ELSE v.cashier_user_id::text END AS key,
               CASE p_dimension
                    WHEN 'register' THEN cr.name
                    WHEN 'bar'      THEN l.name
                    ELSE u.full_name END AS label,
               CASE WHEN p_dimension = 'cashier' THEN u.role END AS kind,
               v.sale_id, v.total, v.tax_total,
               COALESCE(lv.units, 0) AS units, COALESCE(lv.cost, 0) AS cost
          FROM v
          JOIN public.cash_registers cr     ON cr.id = v.cash_register_id AND cr.club_id = p_club_id
          JOIN public.inventory_locations l ON l.id = cr.inventory_location_id AND l.club_id = p_club_id
          JOIN public.users u               ON u.id = v.cashier_user_id AND u.club_id = p_club_id
          LEFT JOIN lv ON lv.sale_id = v.sale_id
    )
    SELECT k.key, max(k.label), max(k.kind),
           count(*),
           sum(k.units)::bigint,
           sum(k.total),
           sum(k.tax_total),
           sum(k.total) - sum(k.tax_total),
           sum(k.cost),
           sum(k.total) - sum(k.tax_total) - sum(k.cost)
      FROM k
     GROUP BY k.key
     ORDER BY sum(k.total) DESC, max(k.label);
END;
$$;
COMMENT ON FUNCTION public.dashboard_night_breakdown(uuid, uuid, text, uuid, text) IS
    'Dashboard: ventas de la noche por metodo de pago, caja, barra, cajero/a o producto (cobrado, impuestos, neto, costo y margen).';

CREATE OR REPLACE VIEW public.v_dashboard_nights
WITH (security_invoker = true) AS
SELECT n.id                                   AS night_id,
       n.club_id,
       n.started_at,
       n.ended_at,
       d.business_day,
       extract(isodow FROM d.business_day)::integer AS business_weekday,
       floor(extract(epoch FROM (COALESCE(n.ended_at, GREATEST(now(), n.started_at)) - n.started_at)) / 60)::integer
                                              AS duration_minutes,
       COALESCE(t.tickets, 0)                 AS tickets,
       COALESCE(t.gross_total, 0)             AS gross_total,
       COALESCE(t.tax_total, 0)               AS tax_total,
       COALESCE(t.gross_total, 0) - COALESCE(t.tax_total, 0) AS net_total
  FROM public.club_nights n
  JOIN public.clubs c ON c.id = n.club_id
  CROSS JOIN LATERAL (
        SELECT ((n.started_at AT TIME ZONE c.timezone) - make_interval(hours => c.business_day_start_hour))::date
               AS business_day
       ) d
  LEFT JOIN LATERAL (
        SELECT count(*) AS tickets,
               sum(s.total - COALESCE((SELECT sum(sp.amount) FROM public.sale_payments sp
                                        WHERE sp.sale_id = s.id AND sp.club_id = s.club_id
                                          AND sp.method = 'table_credit'), 0)) AS gross_total,
               sum((SELECT sum(st.amount) FROM public.sale_taxes st
                     WHERE st.sale_id = s.id AND st.club_id = s.club_id)) AS tax_total
          FROM public.sales s
         WHERE s.night_id = n.id AND s.club_id = n.club_id
           AND NOT COALESCE(s.created_at_device > n.ended_at, false)
       ) t ON true;
COMMENT ON VIEW public.v_dashboard_nights IS
    'Dashboard: noches del club con su jornada, dia de la semana, duracion y totales (bruto, impuestos, neto, tickets) sin las ventas fuera de noche.';



-- =====================================================================
-- L) RESERVAS: el Cajero Movil reserva y cancela; la noche las ordena
-- =====================================================================
-- Reservar una mesa sin cobrar (cliente obligatorio). Idempotente por id.
CREATE OR REPLACE FUNCTION private.mobile_table_reserve(
    p_id            uuid,
    p_auth_user_id  uuid,
    p_item_id       uuid,
    p_customer_name text,
    p_customer_phone text
)
RETURNS public.table_bookings
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    who record;
    b   public.table_bookings;
BEGIN
    SELECT * INTO who FROM private.mobile_cashier(p_auth_user_id);
    IF who.user_id IS NULL THEN
        RAISE EXCEPTION 'No sos un Cajero Movil activo con caja asignada' USING ERRCODE = 'check_violation';
    END IF;
    SELECT * INTO b FROM public.table_bookings x WHERE x.id = p_id;
    IF b.id IS NOT NULL THEN
        IF b.club_id <> who.club_id OR b.created_by_id IS DISTINCT FROM who.user_id THEN
            RAISE EXCEPTION 'La reserva no es tuya' USING ERRCODE = 'check_violation';
        END IF;
        RETURN b;
    END IF;
    IF p_customer_name IS NOT NULL AND char_length(btrim(p_customer_name)) > 80 THEN
        RAISE EXCEPTION 'El nombre del cliente puede tener hasta 80 caracteres' USING ERRCODE = 'check_violation';
    END IF;
    -- Noche, foto de la mesa y controles: el trigger de table_bookings.
    INSERT INTO public.table_bookings (id, club_id, item_id, table_number, price, customer_name, customer_phone,
                                       created_by_type, created_by_id)
    VALUES (p_id, who.club_id, p_item_id, 0, 1, p_customer_name, p_customer_phone, 'user', who.user_id)
    RETURNING * INTO b;
    RETURN b;
END;
$$;
COMMENT ON FUNCTION private.mobile_table_reserve(uuid, uuid, uuid, text, text) IS
    'El Cajero Movil reserva una mesa sin cobrar (en la noche abierta o para la proxima). Idempotente. Solo service_role.';

-- Cancelar una reserva sin cobrar (con motivo). Una con sena o vendida la
-- cancela el encargado desde el panel (hay plata que devolver).
CREATE OR REPLACE FUNCTION private.mobile_booking_cancel(p_booking_id uuid, p_auth_user_id uuid, p_reason text)
RETURNS public.table_bookings
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    who record;
    b   public.table_bookings;
BEGIN
    SELECT * INTO who FROM private.mobile_cashier(p_auth_user_id);
    IF who.user_id IS NULL THEN
        RAISE EXCEPTION 'No sos un Cajero Movil activo con caja asignada' USING ERRCODE = 'check_violation';
    END IF;
    SELECT * INTO b FROM public.table_bookings x
     WHERE x.id = p_booking_id AND x.club_id = who.club_id FOR UPDATE;
    IF b.id IS NULL THEN
        RAISE EXCEPTION 'La reserva no existe' USING ERRCODE = 'check_violation';
    END IF;
    IF b.cancelled_at IS NOT NULL THEN
        RETURN b;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('onticket:table_sale:' || b.item_id::text, 0));
    IF private.table_booking_paid(b.id, b.club_id) > 0
       OR EXISTS (SELECT 1 FROM public.online_charges c
                   WHERE c.club_id = b.club_id AND c.kind = 'table' AND c.table_booking_id = b.id
                     AND c.status = 'pending' AND c.expires_at >= now()) THEN
        RAISE EXCEPTION 'La mesa % ya tiene plata cobrada: la cancela el encargado desde el panel', b.table_number
            USING ERRCODE = 'check_violation';
    END IF;
    UPDATE public.table_bookings x
       SET cancelled_at = now(), cancel_reason = p_reason, cancelled_by_type = 'user', cancelled_by_id = who.user_id
     WHERE x.id = b.id
    RETURNING * INTO b;
    RETURN b;
END;
$$;
COMMENT ON FUNCTION private.mobile_booking_cancel(uuid, uuid, text) IS
    'El Cajero Movil cancela una reserva sin cobrar, con motivo. Solo service_role.';

-- Iniciar la noche: las reservas, los cobros y las ventas de mesas hechas
-- "para la proxima noche" pasan a la noche nueva (su plata suma en ella).
-- Parar la noche: las reservas que no se pagaron enteras vencen y la mesa
-- queda libre para la proxima. Escribe en tablas que el panel no puede.
CREATE OR REPLACE FUNCTION private.table_bookings_on_night()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        UPDATE public.online_charges c
           SET night_id = NEW.id
         WHERE c.club_id = NEW.club_id AND c.night_id IS NULL AND c.kind = 'table';
        UPDATE public.sales s
           SET night_id = NEW.id
          FROM public.online_charges c
         WHERE c.id = s.id AND c.club_id = s.club_id AND c.kind = 'table' AND c.night_id = NEW.id
           AND s.club_id = NEW.club_id AND s.night_id IS NULL;
        UPDATE public.table_bookings b
           SET night_id = NEW.id
         WHERE b.club_id = NEW.club_id AND b.night_id IS NULL;
    ELSIF OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL THEN
        UPDATE public.table_bookings b
           SET expired_at = now()
         WHERE b.club_id = NEW.club_id AND b.night_id = NEW.id
           AND b.cancelled_at IS NULL AND b.expired_at IS NULL
           AND private.table_booking_paid(b.id, b.club_id) < b.price;
    END IF;
    RETURN NULL;
END;
$$;
CREATE TRIGGER trg_club_nights_table_bookings
    AFTER INSERT OR UPDATE OF ended_at ON public.club_nights
    FOR EACH ROW EXECUTE FUNCTION private.table_bookings_on_night();


-- =====================================================================
-- J) PERMISOS DE LAS FUNCIONES (solo service_role)
-- =====================================================================
REVOKE EXECUTE ON FUNCTION
    private.users_online_role_fixed(),
    private.staff_assignment_check(),
    private.mobile_cashier(uuid),
    private.orders_staff(uuid),
    private.table_credit_left(uuid, uuid),
    private.mobile_tables(uuid),
    private.mobile_charge_create(uuid, uuid, uuid, text, uuid, jsonb, boolean, numeric, numeric),
    private.mobile_charge_cancel(uuid, uuid),
    private.online_charge_set_cash_tendered(uuid, uuid, numeric),
    private.online_sale_create(uuid, uuid),
    private.order_deliver(uuid, uuid),
    private.table_booking_paid(uuid, uuid),
    private.table_booking_current(uuid, uuid),
    private.mobile_table_reserve(uuid, uuid, uuid, text, text),
    private.mobile_booking_cancel(uuid, uuid, text),
    private.table_bookings_on_night()
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
    private.users_online_role_fixed(),
    private.staff_assignment_check(),
    private.mobile_cashier(uuid),
    private.orders_staff(uuid),
    private.table_credit_left(uuid, uuid),
    private.mobile_tables(uuid),
    private.mobile_charge_create(uuid, uuid, uuid, text, uuid, jsonb, boolean, numeric, numeric),
    private.mobile_charge_cancel(uuid, uuid),
    private.online_charge_set_cash_tendered(uuid, uuid, numeric),
    private.online_sale_create(uuid, uuid),
    private.order_deliver(uuid, uuid),
    private.table_booking_paid(uuid, uuid),
    private.table_booking_current(uuid, uuid),
    private.mobile_table_reserve(uuid, uuid, uuid, text, text),
    private.mobile_booking_cancel(uuid, uuid, text),
    private.table_bookings_on_night()
TO service_role;

COMMIT;
