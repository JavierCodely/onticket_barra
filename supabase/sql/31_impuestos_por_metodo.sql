-- =====================================================================
-- ONTICKET - 31: IMPUESTOS POR METODO DE PAGO (resumen de la noche)
-- Requiere: 01 a 30.
--
-- Pedido del duenio del proyecto (2026-11-17): en Ventas, al final de la
-- noche, ver cuanto se fue en impuestos en cada metodo (efectivo, PIX,
-- transferencia, Mercado Pago), con el nombre de cada impuesto, y los
-- totales netos (cobrado menos impuestos).
--
-- Cada venta guarda la foto de sus impuestos (sale_taxes, archivo 23) con
-- los metodos que los disparan (applies_to_methods). Aca se reparte el
-- impuesto de cada venta entre los pagos de esos metodos, en proporcion a
-- lo pagado con cada uno (misma idea que la regla 23): una tasa fija de 50
-- en una venta mitad efectivo y mitad PIX son 25 y 25. El ultimo metodo se
-- lleva el redondeo, asi la suma por metodo es exactamente el impuesto.
-- Si una venta del posnet trae un impuesto sin pagos en sus metodos (mal
-- calculado: lo marca v_sale_tax_issues), va al metodo 'other' para que el
-- total no se pierda.
-- =====================================================================
BEGIN;

CREATE OR REPLACE VIEW public.v_night_tax_by_method
WITH (security_invoker = true) AS
WITH pagos AS (
    SELECT sp.club_id, sp.sale_id, sp.method, sum(sp.amount) AS amount
      FROM public.sale_payments sp
     GROUP BY sp.club_id, sp.sale_id, sp.method
),
reparto AS (
    SELECT t.id AS sale_tax_id, t.club_id, t.sale_id, t.tax_id, t.amount AS tax_amount,
           COALESCE(p.method, 'other') AS method,
           p.amount AS paid,
           sum(p.amount) OVER (PARTITION BY t.id) AS paid_taxed,
           row_number() OVER (PARTITION BY t.id ORDER BY p.method) AS n,
           count(*) OVER (PARTITION BY t.id) AS lineas
      FROM public.sale_taxes t
      LEFT JOIN pagos p
             ON p.sale_id = t.sale_id AND p.club_id = t.club_id
            AND p.method = ANY (string_to_array(t.applies_to_methods, ','))
            AND p.amount > 0
),
partes AS (
    SELECT r.*,
           CASE WHEN r.paid IS NULL OR r.paid_taxed IS NULL OR r.paid_taxed = 0 THEN r.tax_amount
                ELSE ROUND(r.tax_amount * r.paid / r.paid_taxed, 2) END AS parte
      FROM reparto r
),
ajustado AS (
    -- El ultimo metodo de cada impuesto se lleva el redondeo.
    SELECT p.*,
           CASE WHEN p.n = p.lineas
                THEN p.tax_amount - COALESCE(sum(p.parte) OVER (PARTITION BY p.sale_tax_id) - p.parte, 0)
                ELSE p.parte END AS amount
      FROM partes p
)
SELECT s.club_id,
       s.night_id,
       s.cash_register_id,
       a.tax_id,
       tx.name           AS tax_name,
       a.method,
       count(DISTINCT a.sale_id) AS sales_count,
       sum(a.amount)     AS amount
  FROM ajustado a
  JOIN public.sales s ON s.id = a.sale_id AND s.club_id = a.club_id
  JOIN public.taxes tx ON tx.id = a.tax_id AND tx.club_id = a.club_id
 WHERE s.night_id IS NOT NULL
 GROUP BY s.club_id, s.night_id, s.cash_register_id, a.tax_id, tx.name, a.method;
COMMENT ON VIEW public.v_night_tax_by_method IS
    'Por noche, caja, impuesto y metodo de pago: cuanto impuesto cae en cada metodo (el de un pago mixto se reparte segun lo pagado con cada uno).';

REVOKE ALL ON public.v_night_tax_by_method FROM PUBLIC, anon, authenticated;
-- El panel solo lee (RLS de sales y sale_taxes por security_invoker).
GRANT SELECT ON public.v_night_tax_by_method TO authenticated, service_role;

COMMIT;
