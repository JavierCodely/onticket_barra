-- =====================================================================
-- powersync_publicacion.sql
-- Deja la publicacion "powersync" con exactamente las 28 tablas de
-- Onticket. La configuracion guiada de PowerSync publica TODAS las tablas
-- de public, y algunas no deben viajar (auditoria, administradores,
-- movimientos de stock). Ejecutar despues de conectar PowerSync
-- (supabase/NUEVO_PROYECTO.md, paso 10.4). Se puede repetir.
-- Si se agrega una tabla al 09_powersync.sql, sumarla tambien aca.
-- =====================================================================
DO $$
DECLARE
    v_esperadas text[] := ARRAY[
        'bar_redemptions', 'bar_stock_transfers', 'cash_registers', 'cash_shifts', 'club_nights', 'club_settings', 'clubs',
        'combo_items', 'inventory_balances', 'inventory_locations', 'payment_methods', 'product_categories',
        'product_location_prices', 'products', 'promotion_locations', 'promotions', 'qr_keys',
        'sale_item_substitutions', 'sale_items', 'sale_payments', 'sale_status_events', 'sale_taxes',
        'sales', 'staff_assignments', 'sync_errors', 'tax_payment_methods', 'taxes', 'users'];
    t text;
BEGIN
    -- Saca lo que sobra
    FOR t IN SELECT tablename FROM pg_publication_tables
             WHERE pubname = 'powersync' AND schemaname = 'public' AND tablename <> ALL (v_esperadas)
    LOOP
        EXECUTE format('ALTER PUBLICATION powersync DROP TABLE public.%I', t);
    END LOOP;
    -- Agrega lo que falte
    FOREACH t IN ARRAY v_esperadas LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_publication_tables
                       WHERE pubname = 'powersync' AND schemaname = 'public' AND tablename = t) THEN
            EXECUTE format('ALTER PUBLICATION powersync ADD TABLE public.%I', t);
        END IF;
    END LOOP;
END $$;

-- Tiene que dar 28, y la segunda consulta ninguna fila
SELECT count(*) AS tablas_powersync FROM pg_publication_tables WHERE pubname = 'powersync';
SELECT tablename AS no_deberia_estar FROM pg_publication_tables WHERE pubname = 'powersync'
 AND tablename IN ('platform_admins', 'audit_log', 'inventory_movements', 'stock_alerts');
