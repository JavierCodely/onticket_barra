-- =====================================================================
-- ONTICKET - 23: IMPUESTOS UNA VEZ POR CARRITO Y TOTALES POR NOCHE
-- Requiere: 01 a 22
--
-- Cambia COMO se calcula cada impuesto (decision del duenio, 2026-11-16):
-- se calcula UNA VEZ sobre la venta completa (el carrito), no producto
-- por producto.
--   porcentaje: ROUND(total cobrado x % x ratio, 2)   redondeo unico
--   fijo      : ROUND(monto x ratio, 2)               una vez por venta,
--                                                     NO por unidad
--   ratio     = pagos con los metodos del impuesto / total del ticket
--               (pago mixto: proporcional, regla 23)
-- Siguen incluidos en el precio (regla 22) y el posnet sigue guardando la
-- foto (regla 25).
--
-- 1) sale_taxes reemplaza a sale_item_taxes: una fila por venta e
--    impuesto, libro de solo agregar. sale_item_taxes se borra: ningun
--    posnet ni pos-upload llego a escribirla (no habia datos).
-- 2) Reportes: v_sale_item_financials reparte el impuesto del carrito
--    entre sus lineas segun lo cobrado en cada una (para el margen por
--    producto); v_club_daily_stats suma los impuestos desde sale_taxes.
-- 3) Totales de cada impuesto: v_night_tax_totals (por noche) y
--    v_club_daily_tax_totals (por jornada, para sumar semanas, meses o
--    un rango). Siempre por club (regla 26).
-- =====================================================================
BEGIN;

-- =====================================================================
-- A) SALE_TAXES  (foto de cada impuesto aplicado a la venta)
-- =====================================================================
CREATE TABLE public.sale_taxes (
    id                  uuid          PRIMARY KEY,         -- lo genera el posnet
    club_id             uuid          NOT NULL REFERENCES public.clubs (id),
    sale_id             uuid          NOT NULL,
    tax_id              uuid          NOT NULL,
    tax_name            text          NOT NULL,            -- foto
    kind                text          NOT NULL,            -- foto
    percentage          numeric(7,4),                      -- foto
    fixed_amount        numeric(12,2),                     -- foto
    -- Foto de los metodos del impuesto, separados por coma: 'pix,transfer'.
    -- Texto (no arreglo) para que llegue igual a SQLite.
    applies_to_methods  text          NOT NULL,
    taxable_ratio       numeric(7,6)  NOT NULL,            -- parte del ticket alcanzada (0 < r <= 1)
    amount              numeric(12,2) NOT NULL,            -- impuesto de la venta
    received_at         timestamptz   NOT NULL DEFAULT now(),
    CONSTRAINT sale_taxes_kind_check CHECK (kind IN ('percentage', 'fixed')),
    CONSTRAINT sale_taxes_value_check CHECK (
        (kind = 'percentage' AND percentage IS NOT NULL AND fixed_amount IS NULL)
        OR
        (kind = 'fixed' AND fixed_amount IS NOT NULL AND percentage IS NULL)
    ),
    CONSTRAINT sale_taxes_methods_format CHECK (applies_to_methods ~ '^[a-z_]+(,[a-z_]+)*$'),
    CONSTRAINT sale_taxes_ratio_check    CHECK (taxable_ratio > 0 AND taxable_ratio <= 1),
    CONSTRAINT sale_taxes_amount_check   CHECK (amount >= 0),
    CONSTRAINT sale_taxes_one_per_sale   UNIQUE (sale_id, tax_id),
    CONSTRAINT sale_taxes_sale_fk
        FOREIGN KEY (sale_id, club_id) REFERENCES public.sales (id, club_id),
    CONSTRAINT sale_taxes_tax_fk
        FOREIGN KEY (tax_id, club_id) REFERENCES public.taxes (id, club_id)
);
COMMENT ON TABLE public.sale_taxes IS
    'Impuestos de cada venta (una vez por carrito), con su foto historica. Los manda el posnet. Solo agregar.';
COMMENT ON COLUMN public.sale_taxes.amount IS
    'Porcentaje: total x % x ratio. Fijo: monto x ratio, una vez por venta. Redondeado a 2 decimales.';

CREATE INDEX idx_sale_taxes_club ON public.sale_taxes (club_id);
CREATE INDEX idx_sale_taxes_sale ON public.sale_taxes (sale_id, club_id);
CREATE INDEX idx_sale_taxes_tax  ON public.sale_taxes (tax_id, club_id);

-- Libro de solo agregar (regla 8): ni UPDATE ni DELETE, tampoco service_role.
CREATE TRIGGER trg_sale_taxes_append_only
    BEFORE UPDATE OR DELETE ON public.sale_taxes
    FOR EACH ROW EXECUTE FUNCTION private.forbid_update_delete();

COMMENT ON COLUMN public.taxes.fixed_amount IS 'Monto fijo por venta: se cobra una vez por carrito, no por unidad.';


-- =====================================================================
-- B) DETALLE Y CONTROL POR VENTA
-- =====================================================================

-- B1) Impuestos de cada venta, con su foto, su noche y su jornada.
--     (columnas nuevas al final: las anteriores no cambian)
CREATE OR REPLACE VIEW public.v_sale_taxes_detail
WITH (security_invoker = true) AS
SELECT
    t.club_id,
    t.sale_id,
    s.ticket_number,
    s.created_at_device AS sold_at,
    t.tax_id,
    t.tax_name,
    t.kind,
    t.percentage,
    t.fixed_amount,
    t.applies_to_methods,
    t.amount::numeric   AS amount,              -- mismo tipo que la version anterior
    s.night_id,
    ((s.created_at_device AT TIME ZONE c.timezone)
        - make_interval(hours => c.business_day_start_hour))::date AS business_day,
    t.taxable_ratio,
    ROUND(s.total * t.taxable_ratio, 2)                            AS taxed_amount
FROM public.sale_taxes t
JOIN public.sales s ON s.id = t.sale_id AND s.club_id = t.club_id
JOIN public.clubs c ON c.id = t.club_id;
COMMENT ON VIEW public.v_sale_taxes_detail IS
    'Impuestos aplicados a cada venta (una vez por carrito), con la foto del impuesto, la noche y la jornada.';

-- B2) Impuestos cuyo monto no coincide con el recalculo del servidor.
--     Tolerancia: 1 centavo. Cambia la primera columna: se recrea.
DROP VIEW public.v_sale_tax_issues;
CREATE VIEW public.v_sale_tax_issues
WITH (security_invoker = true) AS
SELECT
    t.id AS sale_tax_id,
    t.club_id,
    t.sale_id,
    s.ticket_number,
    t.tax_name,
    t.amount,
    expected.amount AS expected_amount,
    t.taxable_ratio,
    ratio.value     AS expected_ratio
FROM public.sale_taxes t
JOIN public.sales s ON s.id = t.sale_id AND s.club_id = t.club_id
CROSS JOIN LATERAL (
    -- lo pagado con los metodos alcanzados por el impuesto
    SELECT COALESCE(SUM(sp.amount), 0) AS amount
      FROM public.sale_payments sp
     WHERE sp.sale_id = t.sale_id
       AND sp.club_id = t.club_id
       AND sp.method = ANY (string_to_array(t.applies_to_methods, ','))
) paid
CROSS JOIN LATERAL (
    SELECT CASE WHEN s.total > 0 THEN LEAST(paid.amount / s.total, 1) ELSE 0 END AS value
) ratio
CROSS JOIN LATERAL (
    SELECT ROUND(CASE t.kind
               WHEN 'percentage' THEN s.total * t.percentage / 100 * t.taxable_ratio
               ELSE t.fixed_amount * t.taxable_ratio
           END, 2) AS amount
) expected
WHERE ABS(t.amount - expected.amount) > 0.01
   OR ABS(t.taxable_ratio - ratio.value) > 0.0005;
COMMENT ON VIEW public.v_sale_tax_issues IS
    'Impuestos de ventas cuyo monto o proporcion no coincide con el recalculo del servidor (una vez por carrito).';


-- =====================================================================
-- C) FINANZAS POR ITEM Y POR JORNADA
-- =====================================================================

-- C1) El impuesto del carrito se reparte entre sus lineas segun lo
--     cobrado en cada una (redondeado al centavo): sirve para el margen
--     por producto. Los TOTALES salen de sale_taxes, no de este reparto.
CREATE OR REPLACE VIEW public.v_sale_item_financials
WITH (security_invoker = true) AS
SELECT
    si.id                       AS sale_item_id,
    si.club_id,
    si.sale_id,
    s.ticket_number,
    s.created_at_device         AS sold_at,
    ((s.created_at_device AT TIME ZONE c.timezone)
        - make_interval(hours => c.business_day_start_hour))::date AS business_day,
    si.product_id               AS sold_product_id,
    si.product_name             AS sold_product_name,
    si.quantity,
    si.unit_price,
    si.unit_cost,
    COALESCE(sub.quantity, 0)   AS quantity_substituted,
    si.line_total               AS revenue,
    calc.cost_effective,
    calc.list_value_delivered,
    calc.list_value_delivered - si.quantity * si.unit_price      AS substitution_discount,
    si.line_total - calc.cost_effective                          AS gross_margin,
    calc.tax_total,
    si.line_total - calc.cost_effective - calc.tax_total         AS net_margin,
    si.promotion_id,
    si.promotion_name,
    si.discount_amount                                           AS promotion_discount
FROM public.sale_items si
JOIN public.sales s ON s.id = si.sale_id AND s.club_id = si.club_id
JOIN public.clubs c ON c.id = si.club_id
LEFT JOIN (
    SELECT x.sale_item_id,
           SUM(x.quantity)                            AS quantity,
           SUM(x.quantity * x.substitute_unit_cost)   AS cost,
           SUM(x.quantity * x.substitute_unit_price)  AS list_value
      FROM public.sale_item_substitutions x
     GROUP BY x.sale_item_id
) sub ON sub.sale_item_id = si.id
LEFT JOIN (
    SELECT t.sale_id, SUM(t.amount) AS amount
      FROM public.sale_taxes t
     GROUP BY t.sale_id
) tax ON tax.sale_id = si.sale_id
CROSS JOIN LATERAL (
    SELECT (si.quantity - COALESCE(sub.quantity, 0)) * si.unit_cost  + COALESCE(sub.cost, 0)       AS cost_effective,
           (si.quantity - COALESCE(sub.quantity, 0)) * si.unit_price + COALESCE(sub.list_value, 0) AS list_value_delivered,
           CASE WHEN s.total > 0
                THEN ROUND(COALESCE(tax.amount, 0) * si.line_total / s.total, 2)
                ELSE 0
           END                                                                                     AS tax_total
) calc;
COMMENT ON VIEW public.v_sale_item_financials IS
    'Finanzas por item vendido: ingreso (con promocion), costo real, descuentos, impuestos (parte del carrito segun lo cobrado en la linea) y margenes.';

-- C2) Por jornada: los impuestos se suman de sale_taxes (exactos, sin
--     el redondeo del reparto) y el margen neto = bruto - impuestos.
CREATE OR REPLACE VIEW public.v_club_daily_stats
WITH (security_invoker = true) AS
WITH items AS (
    SELECT f.club_id,
           f.business_day,
           COUNT(DISTINCT f.sale_id)     AS tickets,
           SUM(f.quantity)               AS units,
           SUM(f.revenue)                AS revenue,
           SUM(f.cost_effective)         AS cost,
           SUM(f.substitution_discount)  AS substitution_discount,
           SUM(f.gross_margin)           AS gross_margin,
           SUM(f.promotion_discount)     AS promotion_discount
      FROM public.v_sale_item_financials f
     GROUP BY f.club_id, f.business_day
),
taxes AS (
    SELECT d.club_id, d.business_day, SUM(d.amount) AS amount
      FROM public.v_sale_taxes_detail d
     GROUP BY d.club_id, d.business_day
)
SELECT
    i.club_id,
    i.business_day,
    i.tickets,
    i.units,
    i.revenue,
    i.cost,
    i.substitution_discount,
    i.gross_margin,
    COALESCE(t.amount, 0)                    AS taxes,
    i.gross_margin - COALESCE(t.amount, 0)   AS net_margin,
    i.promotion_discount
FROM items i
LEFT JOIN taxes t ON t.club_id = i.club_id AND t.business_day = i.business_day;
COMMENT ON VIEW public.v_club_daily_stats IS 'Totales por club y jornada. Siempre filtrar por club_id.';


-- =====================================================================
-- D) TOTALES DE CADA IMPUESTO  (cuanto se pago de cada uno)
-- Se agrupa por impuesto (tax_id) y se muestra su nombre ACTUAL: si se
-- renombro, el total sigue juntando todo lo pagado. tax_active dice si
-- hoy esta activo. taxed_amount = lo cobrado con sus metodos.
-- =====================================================================

-- D1) Por noche (las ventas sin noche no suman a ninguna: ver
--     v_sales_outside_night; si suman en la jornada).
CREATE VIEW public.v_night_tax_totals
WITH (security_invoker = true) AS
SELECT
    n.club_id,
    n.id                    AS night_id,
    n.started_at,
    n.ended_at,
    d.tax_id,
    tx.name                 AS tax_name,
    tx.kind                 AS tax_kind,
    tx.active               AS tax_active,
    COUNT(*)                AS sales_count,
    SUM(d.taxed_amount)     AS taxed_amount,
    SUM(d.amount)           AS amount
FROM public.v_sale_taxes_detail d
JOIN public.club_nights n ON n.id = d.night_id AND n.club_id = d.club_id
JOIN public.taxes tx      ON tx.id = d.tax_id  AND tx.club_id = d.club_id
GROUP BY n.club_id, n.id, n.started_at, n.ended_at, d.tax_id, tx.name, tx.kind, tx.active;
COMMENT ON VIEW public.v_night_tax_totals IS
    'Cuanto se pago de cada impuesto en cada noche del club (una vez por carrito).';

-- D2) Por jornada (regla 27): para una semana, un mes o un rango, sumar
--     estas filas filtrando business_day.
CREATE VIEW public.v_club_daily_tax_totals
WITH (security_invoker = true) AS
SELECT
    d.club_id,
    d.business_day,
    d.tax_id,
    tx.name                 AS tax_name,
    tx.kind                 AS tax_kind,
    tx.active               AS tax_active,
    COUNT(*)                AS sales_count,
    SUM(d.taxed_amount)     AS taxed_amount,
    SUM(d.amount)           AS amount
FROM public.v_sale_taxes_detail d
JOIN public.taxes tx ON tx.id = d.tax_id AND tx.club_id = d.club_id
GROUP BY d.club_id, d.business_day, d.tax_id, tx.name, tx.kind, tx.active;
COMMENT ON VIEW public.v_club_daily_tax_totals IS
    'Cuanto se pago de cada impuesto en cada jornada del club. Para un periodo, sumar las jornadas.';


-- =====================================================================
-- E) SE BORRA LA TABLA POR ITEM  (ya nada la usa)
-- =====================================================================
DROP TABLE public.sale_item_taxes;

COMMENT ON FUNCTION public.product_tax_preview(uuid, numeric, numeric) IS
    'Vista previa de impuestos y margen por metodo de pago ACTIVO, como si el ticket fuera solo este producto (el fijo es por venta).';


-- =====================================================================
-- F) SEGURIDAD: RLS y permisos explicitos (incluido service_role)
-- =====================================================================
ALTER TABLE public.sale_taxes ENABLE ROW LEVEL SECURITY;
CREATE POLICY sale_taxes_select ON public.sale_taxes
    FOR SELECT TO authenticated
    USING (club_id IN (SELECT private.visible_club_ids()));

REVOKE ALL ON public.sale_taxes, public.v_sale_tax_issues,
              public.v_night_tax_totals, public.v_club_daily_tax_totals
    FROM PUBLIC, anon, authenticated;
-- El panel solo lee; los escribe pos-upload (service_role).
GRANT SELECT ON public.sale_taxes, public.v_sale_tax_issues,
                public.v_night_tax_totals, public.v_club_daily_tax_totals
    TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sale_taxes TO service_role;
GRANT SELECT ON public.v_sale_tax_issues, public.v_night_tax_totals, public.v_club_daily_tax_totals
    TO service_role;


-- =====================================================================
-- G) POWERSYNC: el posnet sube sale_taxes (si la publicacion ya existe;
--    si no, la crea el 09 con esta tabla).
-- =====================================================================
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'powersync')
       AND NOT EXISTS (SELECT 1 FROM pg_publication_tables
                        WHERE pubname = 'powersync' AND schemaname = 'public' AND tablename = 'sale_taxes') THEN
        ALTER PUBLICATION powersync ADD TABLE public.sale_taxes;
    END IF;
END;
$$;

COMMIT;
