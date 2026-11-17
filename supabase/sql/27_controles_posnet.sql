-- =====================================================================
-- ONTICKET - 27: CONTROLES DE LO QUE SUBE EL POSNET Y LA BARRA
-- Requiere: 01 a 26.
--
-- Revision de seguridad del 2026-11-16 (M1 a M3). Un posnet o una PWA
-- adulterados podian mentir en datos que salian del cuerpo del pedido.
-- Nada de esto rechaza una venta (regla 15): se guarda lo que dice el
-- servidor al lado de lo que dijo el aparato, y lo que no coincide queda
-- en la vista de control v_pos_upload_issues.
--
-- A) M1. Caja del token: pos-upload sella en sales y cash_shifts la caja
--    del JWT de quien subio (token_cash_register_id). La caja que dice
--    la venta puede ser otra si al cajero lo cambiaron de caja mientras
--    tenia ventas sin subir: por eso se marca y no se corrige.
-- B) M2. Costo del catalogo: al recibir una linea, la base guarda el
--    costo del producto en ese momento (catalog_unit_cost). Un unit_cost
--    distinto se marca: es el que sostiene los controles de Caja RRPP
--    (descuento bajo costo, costo de los free y tope por noche).
-- C) M3. Sustitucion: nombre, precio y costo del producto ENTREGADO los
--    copia la base del catalogo (precio de la barra que lo entrega si
--    tiene uno), como ya hacia con lo vendido. Regla 20.
-- D) Vista de control v_pos_upload_issues.
-- =====================================================================
BEGIN;

-- ---------------------------------------------------------------------
-- A) Caja del token
-- ---------------------------------------------------------------------
ALTER TABLE public.sales       ADD COLUMN IF NOT EXISTS token_cash_register_id uuid;
ALTER TABLE public.cash_shifts ADD COLUMN IF NOT EXISTS token_cash_register_id uuid;
ALTER TABLE public.sales
    ADD CONSTRAINT sales_token_register_fk
        FOREIGN KEY (token_cash_register_id, club_id) REFERENCES public.cash_registers (id, club_id);
ALTER TABLE public.cash_shifts
    ADD CONSTRAINT cash_shifts_token_register_fk
        FOREIGN KEY (token_cash_register_id, club_id) REFERENCES public.cash_registers (id, club_id);
CREATE INDEX IF NOT EXISTS idx_sales_token_register       ON public.sales (token_cash_register_id, club_id);
CREATE INDEX IF NOT EXISTS idx_cash_shifts_token_register ON public.cash_shifts (token_cash_register_id, club_id);
COMMENT ON COLUMN public.sales.token_cash_register_id IS
    'Caja del token de quien subio la venta (la pone pos-upload, no el aparato). NULL si no vino por pos-upload.';
COMMENT ON COLUMN public.cash_shifts.token_cash_register_id IS
    'Caja del token de quien abrio el turno (la pone pos-upload, no el aparato). NULL si no vino por pos-upload.';

-- ---------------------------------------------------------------------
-- B) Costo del catalogo al recibir
-- ---------------------------------------------------------------------
ALTER TABLE public.sale_items ADD COLUMN IF NOT EXISTS catalog_unit_cost numeric(12,2);
COMMENT ON COLUMN public.sale_items.catalog_unit_cost IS
    'Costo del producto en el catalogo cuando la linea llego al servidor (lo pone la base). Control de unit_cost.';

CREATE OR REPLACE FUNCTION private.sale_item_stamp_catalog_cost()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    -- Siempre lo pone la base: lo que mande quien inserta se ignora.
    NEW.catalog_unit_cost := (SELECT p.cost FROM public.products p
                               WHERE p.id = NEW.product_id AND p.club_id = NEW.club_id);
    RETURN NEW;
END;
$$;
COMMENT ON FUNCTION private.sale_item_stamp_catalog_cost() IS
    'Guarda en la linea el costo del catalogo al recibirla (control de unit_cost).';
CREATE TRIGGER trg_sale_items_catalog_cost
    BEFORE INSERT ON public.sale_items
    FOR EACH ROW EXECUTE FUNCTION private.sale_item_stamp_catalog_cost();

-- ---------------------------------------------------------------------
-- C) Sustitucion: lo entregado sale del catalogo
-- ---------------------------------------------------------------------
-- Reemplaza la del archivo 17 (igual, mas el bloque "Lo entregado").
CREATE OR REPLACE FUNCTION private.substitution_before_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_item       public.sale_items%ROWTYPE;
    v_kind       text;
    v_component  public.sale_item_components%ROWTYPE;
    v_limit      integer;
    v_replaced   integer;
    v_sub        record;
BEGIN
    -- FOR UPDATE: dos sustituciones simultaneas del mismo item se ordenan.
    SELECT si.* INTO v_item
      FROM public.sale_items si
     WHERE si.id = NEW.sale_item_id
       AND si.club_id = NEW.club_id
       FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'El item de venta % todavia no existe', NEW.sale_item_id
            USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF v_item.sale_id <> NEW.sale_id THEN
        RAISE EXCEPTION 'El item % no pertenece a la venta %', NEW.sale_item_id, NEW.sale_id
            USING ERRCODE = 'check_violation';
    END IF;
    -- Se entrega un producto con stock, nunca un combo.
    IF EXISTS (SELECT 1 FROM public.products p
                WHERE p.id = NEW.substitute_product_id AND p.club_id = NEW.club_id AND p.kind = 'combo') THEN
        RAISE EXCEPTION 'Se entrega un producto, no un combo' USING ERRCODE = 'check_violation';
    END IF;

    -- Lo entregado: del catalogo, con el precio de la barra que lo entrega
    -- si tiene uno (archivo 16). El aparato no decide estos valores.
    SELECT p.name, p.cost, COALESCE(lp.price, p.price) AS price INTO v_sub
      FROM public.products p
      LEFT JOIN public.product_location_prices lp
             ON lp.product_id = p.id AND lp.club_id = p.club_id AND lp.location_id = NEW.location_id
     WHERE p.id = NEW.substitute_product_id AND p.club_id = NEW.club_id;
    IF FOUND THEN
        NEW.substitute_product_name := v_sub.name;
        NEW.substitute_unit_cost    := v_sub.cost;
        NEW.substitute_unit_price   := v_sub.price;
    END IF;
    -- (Si el producto no existe en el club, la clave foranea lo rechaza.)

    SELECT p.kind INTO v_kind FROM public.products p
     WHERE p.id = v_item.product_id AND p.club_id = v_item.club_id;

    IF v_kind = 'combo' THEN
        IF NEW.component_product_id IS NULL THEN
            RAISE EXCEPTION 'En un combo hay que indicar que producto se sustituye'
                USING ERRCODE = 'check_violation';
        END IF;
        SELECT c.* INTO v_component
          FROM public.sale_item_components c
         WHERE c.sale_item_id = NEW.sale_item_id AND c.product_id = NEW.component_product_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'El producto % no es parte de ese combo', NEW.component_product_id
                USING ERRCODE = 'check_violation';
        END IF;
        v_limit := v_item.quantity * v_component.quantity;
        SELECT COALESCE(SUM(s.quantity), 0) INTO v_replaced
          FROM public.sale_item_substitutions s
         WHERE s.sale_item_id = NEW.sale_item_id
           AND s.component_product_id = NEW.component_product_id;

        NEW.original_product_id   := v_component.product_id;
        NEW.original_product_name := v_component.product_name;
        NEW.original_unit_price   := v_component.unit_price;
        NEW.original_unit_cost    := v_component.unit_cost;
    ELSE
        IF NEW.component_product_id IS NOT NULL THEN
            RAISE EXCEPTION 'Solo en un combo se indica que producto del combo se sustituye'
                USING ERRCODE = 'check_violation';
        END IF;
        v_limit := v_item.quantity;
        SELECT COALESCE(SUM(s.quantity), 0) INTO v_replaced
          FROM public.sale_item_substitutions s
         WHERE s.sale_item_id = NEW.sale_item_id;

        NEW.original_product_id   := v_item.product_id;
        NEW.original_product_name := v_item.product_name;
        NEW.original_unit_price   := v_item.unit_price;
        NEW.original_unit_cost    := v_item.unit_cost;
    END IF;

    IF v_replaced + NEW.quantity > v_limit THEN
        RAISE EXCEPTION 'Se sustituyen % unidades pero solo se vendieron % (ya sustituidas: %)',
            NEW.quantity, v_limit, v_replaced
            USING ERRCODE = 'check_violation';
    END IF;

    NEW.price_difference := (NEW.substitute_unit_price - NEW.original_unit_price) * NEW.quantity;
    NEW.cost_difference  := (NEW.substitute_unit_cost  - NEW.original_unit_cost)  * NEW.quantity;
    RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------
-- D) Vista de control
-- ---------------------------------------------------------------------
-- Lo que subio el posnet y no coincide con lo que sabe el servidor:
--   register_not_in_token   la venta dice una caja distinta de la del
--                           token de quien la subio
--   shift_of_other_register la venta usa un turno de otra caja
--   shift_not_in_token      el turno dice una caja distinta de la del
--                           token de quien lo abrio
--   cost_mismatch           unit_cost distinto del costo del catalogo al
--                           recibir (tambien en lineas de Caja RRPP)
-- Puede haber motivos legitimos (cambio de caja o de costo con ventas
-- sin subir): el encargado lo revisa. No se rechaza nada (regla 15).
CREATE OR REPLACE VIEW public.v_pos_upload_issues
WITH (security_invoker = true) AS
SELECT 'register_not_in_token'::text AS issue, s.club_id, s.id AS sale_id, s.ticket_number, s.cash_shift_id,
       NULL::uuid AS sale_item_id, s.cashier_user_id, s.cash_register_id,
       s.token_cash_register_id AS expected_cash_register_id,
       NULL::numeric AS amount, NULL::numeric AS expected_amount, s.created_at_device AS occurred_at
  FROM public.sales s
 WHERE s.token_cash_register_id IS NOT NULL AND s.cash_register_id <> s.token_cash_register_id
UNION ALL
SELECT 'shift_of_other_register', s.club_id, s.id, s.ticket_number, s.cash_shift_id,
       NULL::uuid, s.cashier_user_id, s.cash_register_id, sh.cash_register_id,
       NULL::numeric, NULL::numeric, s.created_at_device
  FROM public.sales s
  JOIN public.cash_shifts sh ON sh.id = s.cash_shift_id AND sh.club_id = s.club_id
 WHERE sh.cash_register_id <> s.cash_register_id
UNION ALL
SELECT 'shift_not_in_token', sh.club_id, NULL::uuid, NULL::text, sh.id,
       NULL::uuid, sh.opened_by_user_id, sh.cash_register_id, sh.token_cash_register_id,
       NULL::numeric, NULL::numeric, sh.opened_at
  FROM public.cash_shifts sh
 WHERE sh.token_cash_register_id IS NOT NULL AND sh.cash_register_id <> sh.token_cash_register_id
UNION ALL
SELECT 'cost_mismatch', si.club_id, si.sale_id, s.ticket_number, s.cash_shift_id,
       si.id, s.cashier_user_id, s.cash_register_id, NULL::uuid,
       si.unit_cost::numeric, si.catalog_unit_cost::numeric, s.created_at_device
  FROM public.sale_items si
  JOIN public.sales s ON s.id = si.sale_id AND s.club_id = si.club_id
 WHERE si.catalog_unit_cost IS NOT NULL AND si.unit_cost <> si.catalog_unit_cost;
COMMENT ON VIEW public.v_pos_upload_issues IS
    'Control de lo que subio el posnet: caja distinta de la del token, turno de otra caja, costo distinto del catalogo.';

-- ---------------------------------------------------------------------
-- Seguridad
-- ---------------------------------------------------------------------
-- Las columnas nuevas no se escriben desde el panel: sales, cash_shifts
-- y sale_items no tienen permisos de escritura para authenticated.
REVOKE ALL ON public.v_pos_upload_issues FROM PUBLIC, anon;
GRANT SELECT ON public.v_pos_upload_issues TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION private.sale_item_stamp_catalog_cost() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.sale_item_stamp_catalog_cost() TO service_role;

COMMIT;
