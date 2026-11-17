-- =====================================================================
-- ONTICKET - 09 de 09: REPLICACION PARA POWERSYNC
-- Requiere: 01 a 08
--
-- PowerSync lee los cambios de Postgres por replicacion logica y los
-- reparte a los posnets segun los Sync Streams (carpeta powersync/).
--
-- La publicacion DEBE llamarse "powersync". Se listan solo las tablas
-- que el posnet necesita: PowerSync procesa TODO lo publicado, se use o
-- no, asi que publicar de mas cuesta memoria y demora.
--
-- NO se publican (el posnet no las necesita):
--   platform_admins, inventory_movements (el posnet usa el saldo de
--   inventory_balances), stock_alerts, audit_log.
--
-- OJO con users: se publica porque el posnet valida el PIN sin conexion
-- (necesita pin_hash). Los Sync Streams deben enviar SOLO las columnas
-- necesarias y nunca failed_attempts ni locked_until.
--
-- Como llegan los tipos al SQLite del posnet:
--   numeric -> texto (no perder decimales: usar BigDecimal, nunca Double)
--   boolean -> entero 0/1       uuid, timestamptz -> texto
--
-- AL AGREGAR UNA TABLA que el posnet deba recibir:
--   ALTER PUBLICATION powersync ADD TABLE public.<tabla>;
--   GRANT SELECT ON public.<tabla> TO powersync_role;
-- =====================================================================
BEGIN;

CREATE PUBLICATION powersync FOR TABLE
    public.payment_methods,
    public.clubs,
    public.users,
    public.products,
    public.inventory_locations,
    public.cash_registers,
    public.cash_shifts,
    public.taxes,
    public.tax_payment_methods,
    public.inventory_balances,
    public.sales,
    public.sale_items,
    public.sale_payments,
    public.sale_status_events,
    public.sale_item_substitutions,
    public.sync_errors;

-- Tablas de archivos posteriores (por si este se ejecuta despues):
--   club_nights (12): el posnet sabe si hay una noche abierta.
--   product_categories (13): agrupa los productos.
--   staff_assignments (15), product_location_prices (16), combo_items (17),
--   promotions y promotion_locations (18).
--   club_settings (20): el posnet lee el tope RRPP por noche (24).
--   bar_redemptions y qr_keys (25): la PWA de barra ve los retiros de las
--   otras barras y las llaves publicas del QR.
--   bar_stock_transfers (28): recargas y devoluciones hechas en la barra.
--   Impuestos de cada venta: sale_item_taxes (03) hasta el 23, que la
--   reemplaza por sale_taxes (una vez por carrito).
DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['club_nights', 'product_categories', 'staff_assignments',
                             'product_location_prices', 'combo_items', 'promotions',
                             'promotion_locations', 'sale_item_taxes', 'sale_taxes',
                             'club_settings', 'bar_redemptions', 'qr_keys',
                             'bar_stock_transfers']
    LOOP
        IF to_regclass('public.' || t) IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM pg_publication_tables pt
                            WHERE pt.pubname = 'powersync' AND pt.schemaname = 'public'
                              AND pt.tablename = t) THEN
            EXECUTE format('ALTER PUBLICATION powersync ADD TABLE public.%I', t);
        END IF;
    END LOOP;
END;
$$;

COMMIT;

-- ---------------------------------------------------------------------
-- ROL DE REPLICACION  (ejecutar aparte, UNA vez por proyecto)
-- 1) Reemplazar CAMBIAR_ESTA_CLAVE por una clave larga y aleatoria.
--    Guardarla en un gestor de claves; NUNCA en el repositorio.
-- 2) Quitar los "-- " de las lineas de abajo y ejecutar.
-- 3) En PowerSync, conectar la base con este usuario.
-- (El panel de PowerSync tambien ofrece una configuracion guiada para
--  Supabase; si se usa, respetar igualmente la lista de tablas.)
-- DROP ROLE powersync_role;
-- ---------------------------------------------------------------------
-- CREATE ROLE powersync_role WITH REPLICATION BYPASSRLS LOGIN PASSWORD 'CAMBIAR_ESTA_CLAVE';
-- GRANT USAGE ON SCHEMA public TO powersync_role;
-- GRANT SELECT ON
--     public.payment_methods, public.clubs, public.users, public.products,
--     public.inventory_locations, public.cash_registers, public.cash_shifts,
--     public.taxes, public.tax_payment_methods, public.inventory_balances,
--     public.sales, public.sale_items, public.sale_payments,
--     public.sale_status_events, public.sale_item_substitutions,
--     public.sale_taxes, public.sync_errors, public.club_nights,
--     public.product_categories, public.staff_assignments,
--     public.product_location_prices, public.combo_items,
--     public.promotions, public.promotion_locations, public.club_settings,
--     public.bar_redemptions, public.qr_keys
-- TO powersync_role;
