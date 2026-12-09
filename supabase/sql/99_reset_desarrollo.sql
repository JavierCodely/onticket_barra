-- =====================================================================
-- ONTICKET - 99: REINICIO DE DESARROLLO        *** DESTRUCTIVO ***
--
-- BORRA todas las tablas, vistas, funciones y la publicacion de Onticket
-- CON TODOS SUS DATOS. Solo para un proyecto de desarrollo.
-- NUNCA ejecutar en produccion.
--
-- * Sirve tambien para pasar de la version anterior del esquema
--   (archivos 01 a 10, funciones en "public") a esta.
-- * No toca los usuarios de Authentication ni el rol powersync_role.
-- * Despues: volver a ejecutar 01 a 28 (y 90 si queres datos demo).
--
-- Al agregar una tabla, vista o funcion al esquema, sumarla aca.
-- =====================================================================
BEGIN;

DROP PUBLICATION IF EXISTS powersync;

-- Fotos (14): se quitan las politicas de Storage (dependen de funciones de
-- aca). El bucket y las fotos quedan: se borran desde Storage en el panel
-- de Supabase si hace falta (Supabase no deja borrarlas con SQL).
DROP POLICY IF EXISTS product_images_select ON storage.objects;
DROP POLICY IF EXISTS product_images_insert ON storage.objects;
DROP POLICY IF EXISTS product_images_update ON storage.objects;
DROP POLICY IF EXISTS product_images_delete ON storage.objects;

DROP FUNCTION IF EXISTS public.club_activity(uuid, date, date, integer);
DROP FUNCTION IF EXISTS public.club_activity_by_day(uuid, date, date);
DROP FUNCTION IF EXISTS public.club_admin_names(uuid);

-- Dashboard (35)
DROP FUNCTION IF EXISTS public.dashboard_alert_counts(uuid);
DROP FUNCTION IF EXISTS public.dashboard_bar_stock(uuid, uuid);
DROP FUNCTION IF EXISTS public.dashboard_night_breakdown(uuid, uuid, text, uuid, text);
DROP FUNCTION IF EXISTS public.dashboard_night_series(uuid, uuid, integer, text);
DROP FUNCTION IF EXISTS public.dashboard_night_kpis(uuid, uuid, uuid, text);
DROP FUNCTION IF EXISTS public.dashboard_night_sales(uuid, uuid, uuid, text);
DROP FUNCTION IF EXISTS public.dashboard_night_window(uuid, uuid, uuid, text);

DROP VIEW IF EXISTS
    public.v_table_bookings,          -- 38
    public.v_table_booking_issues,
    public.v_mobile_orders,
    public.v_dashboard_nights,
    public.v_online_charge_issues,
    public.v_online_charges,
    public.v_bar_stock_transfer_issues,
    public.v_pos_upload_issues,
    public.v_bar_redemption_issues,
    public.v_bar_redemptions,
    public.v_rrpp_issues,
    public.v_rrpp_daily_totals,
    public.v_rrpp_night_totals,
    public.v_club_activity,
    public.v_sale_promotion_issues,
    public.v_promotions_status,
    public.v_register_product_prices,
    public.v_sales_outside_night,
    public.v_night_stock_summary,
    public.v_night_register_summary,
    public.v_sales_list,
    public.v_club_daily_tax_totals,
    public.v_night_tax_by_method,
    public.v_night_tax_totals,
    public.v_sale_tax_issues,
    public.v_ticket_number_conflicts,
    public.v_sales_integrity_issues,
    public.v_sale_taxes_detail,
    public.v_club_daily_stats,
    public.v_sale_item_financials_net,     -- version anterior
    public.v_sale_item_financials;

-- Plano y mesas (37)
DROP FUNCTION IF EXISTS public.venue_floor_save(uuid, integer, jsonb, jsonb, jsonb);

DROP TABLE IF EXISTS
    public.table_bookings,
    public.venue_items,
    public.venue_sectors,
    public.venue_floors,
    public.online_charges,
    public.mp_accounts,
    public.bar_stock_transfers,
    public.bar_redemptions,
    public.qr_keys,
    public.club_settings,
    public.promotion_locations,
    public.sale_item_components,
    public.combo_items,
    public.product_location_prices,
    public.staff_assignments,
    public.cash_register_floats,
    public.night_stock_snapshots,
    public.sync_errors,
    public.audit_log,
    public.stock_alerts,
    public.inventory_balances,
    public.inventory_movements,
    public.sale_taxes,
    public.sale_item_taxes,
    public.sale_item_substitutions,
    public.sale_status_events,
    public.sale_payments,
    public.sale_items,
    public.promotions,
    public.sales,
    public.club_nights,
    public.tax_payment_methods,
    public.taxes,
    public.cash_shifts,
    public.cash_registers,
    public.inventory_locations,
    public.products,
    public.product_categories,
    public.users,
    public.clubs,
    public.platform_admins,
    public.payment_methods
CASCADE;

-- Funciones publicas
DROP FUNCTION IF EXISTS public.club_staff_status(uuid);
DROP FUNCTION IF EXISTS public.product_tax_preview(uuid, numeric, numeric);
DROP FUNCTION IF EXISTS public.can_manage_club(uuid);

-- Llaves privadas del QR guardadas en Vault (26)
DO $$
BEGIN
    IF to_regclass('vault.secrets') IS NOT NULL THEN
        DELETE FROM vault.secrets WHERE name LIKE 'onticket_qr_key:%';
        DELETE FROM vault.secrets WHERE name LIKE 'onticket_mp_token:%' OR name LIKE 'onticket_mp_webhook:%';
    END IF;
END;
$$;

-- Funciones internas
DROP FUNCTION IF EXISTS private.table_booking_audit();
DROP FUNCTION IF EXISTS private.table_booking_before_write();
DROP FUNCTION IF EXISTS private.venue_item_before_write();
DROP FUNCTION IF EXISTS private.venue_sector_after_write();
DROP FUNCTION IF EXISTS private.venue_sector_before_write();
DROP FUNCTION IF EXISTS private.venue_floor_after_write();
DROP FUNCTION IF EXISTS private.venue_floor_before_write();
DROP FUNCTION IF EXISTS private.venue_point_in_polygon(numeric, numeric, jsonb);
DROP FUNCTION IF EXISTS private.venue_polygon_ok(jsonb);
DROP FUNCTION IF EXISTS private.online_charge_cancel(uuid, uuid);
DROP FUNCTION IF EXISTS private.online_charge_settle(uuid, uuid, text, text, text, text, numeric);
DROP FUNCTION IF EXISTS private.online_charge_attach_order(uuid, uuid, text, text);
DROP FUNCTION IF EXISTS private.online_bar_stock(uuid, uuid);
DROP FUNCTION IF EXISTS private.mp_account_require_admin(uuid, text, uuid);
DROP FUNCTION IF EXISTS private.online_charge_create(uuid, uuid, jsonb, numeric, text, numeric, text, numeric);
DROP FUNCTION IF EXISTS private.online_charge_create(uuid, uuid, jsonb, numeric, text, numeric, text);
DROP FUNCTION IF EXISTS private.online_rrpp_quote(uuid, uuid, jsonb, text, numeric);
DROP FUNCTION IF EXISTS private.online_charge_create(uuid, uuid, jsonb, numeric);
DROP FUNCTION IF EXISTS private.online_sale_create(uuid, uuid);
DROP FUNCTION IF EXISTS private.online_charge_guard();
DROP FUNCTION IF EXISTS private.online_taxes(uuid, numeric, numeric, numeric, numeric);
DROP FUNCTION IF EXISTS private.online_taxes(uuid, numeric, numeric, numeric);
DROP FUNCTION IF EXISTS private.online_quote(uuid, uuid, jsonb, timestamptz);
DROP FUNCTION IF EXISTS private.online_cashier(uuid);
DROP FUNCTION IF EXISTS private.mobile_cashier(uuid);                       -- 38
DROP FUNCTION IF EXISTS private.table_booking_paid(uuid, uuid);
DROP FUNCTION IF EXISTS private.table_booking_current(uuid, uuid);
DROP FUNCTION IF EXISTS private.mobile_table_reserve(uuid, uuid, uuid, text, text);
DROP FUNCTION IF EXISTS private.mobile_booking_cancel(uuid, uuid, text);
DROP FUNCTION IF EXISTS private.table_bookings_on_night();
DROP FUNCTION IF EXISTS private.orders_staff(uuid);
DROP FUNCTION IF EXISTS private.table_credit_left(uuid, uuid);
DROP FUNCTION IF EXISTS private.mobile_tables(uuid);
DROP FUNCTION IF EXISTS private.mobile_charge_create(uuid, uuid, uuid, text, uuid, jsonb, boolean, numeric, numeric);
DROP FUNCTION IF EXISTS private.mobile_charge_cancel(uuid, uuid);
DROP FUNCTION IF EXISTS private.online_charge_set_cash_tendered(uuid, uuid, numeric);
DROP FUNCTION IF EXISTS private.order_deliver(uuid, uuid);
DROP FUNCTION IF EXISTS private.mp_credentials_for(uuid);
DROP FUNCTION IF EXISTS private.mp_account_disconnect(uuid, text, uuid);
DROP FUNCTION IF EXISTS private.mp_account_install(uuid, text, text, boolean, text, text, text, uuid);
DROP FUNCTION IF EXISTS private.mp_account_guard();
DROP FUNCTION IF EXISTS private.users_online_role_fixed();
DROP FUNCTION IF EXISTS private.bar_redemption_stamp_night();
DROP FUNCTION IF EXISTS private.bar_stock_transfer_apply();
DROP FUNCTION IF EXISTS private.bar_stock_transfer_check();
DROP FUNCTION IF EXISTS private.sale_item_stamp_catalog_cost();
DROP FUNCTION IF EXISTS private.pos_login_attempt(uuid, boolean);
DROP FUNCTION IF EXISTS private.pos_login_reserve(uuid);
DROP FUNCTION IF EXISTS private.qr_keys_retire_on_register_off();
DROP FUNCTION IF EXISTS private.qr_private_keys_for(uuid, uuid);
DROP FUNCTION IF EXISTS private.qr_key_install(uuid, text, uuid, text, text, boolean, text, uuid);
DROP FUNCTION IF EXISTS private.qr_key_guard();
DROP FUNCTION IF EXISTS private.sale_apply_waiting_redemptions();
DROP FUNCTION IF EXISTS private.bar_redemption_apply();
DROP FUNCTION IF EXISTS private.bar_redemption_check();
DROP FUNCTION IF EXISTS private.sale_stamp_rrpp();
DROP FUNCTION IF EXISTS private.club_settings_audit();
DROP FUNCTION IF EXISTS private.club_default_settings();
DROP FUNCTION IF EXISTS private.platform_admin_audit();
DROP FUNCTION IF EXISTS private.platform_admin_names();
DROP FUNCTION IF EXISTS private.promotion_location_audit();
DROP FUNCTION IF EXISTS private.promotion_location_check();
DROP FUNCTION IF EXISTS private.promotion_in_schedule(date, date, smallint, time, time, timestamp, integer);
DROP FUNCTION IF EXISTS private.promotion_check();
DROP FUNCTION IF EXISTS private.movement_not_on_combo();
DROP FUNCTION IF EXISTS private.combo_item_audit();
DROP FUNCTION IF EXISTS private.product_cost_to_combos();
DROP FUNCTION IF EXISTS private.combo_items_after_change();
DROP FUNCTION IF EXISTS private.combo_price_guard();
DROP FUNCTION IF EXISTS private.combo_item_check();
DROP FUNCTION IF EXISTS private.product_kind_fixed();
DROP FUNCTION IF EXISTS private.product_location_price_audit();
DROP FUNCTION IF EXISTS private.product_location_price_check();
DROP FUNCTION IF EXISTS private.users_role_change_assignment();
DROP FUNCTION IF EXISTS private.staff_assignment_audit();
DROP FUNCTION IF EXISTS private.staff_assignment_user_fixed();
DROP FUNCTION IF EXISTS private.staff_assignment_check();
DROP FUNCTION IF EXISTS private.club_default_categories();
DROP FUNCTION IF EXISTS private.cash_float_before_insert();
DROP FUNCTION IF EXISTS private.night_after_change();
DROP FUNCTION IF EXISTS private.night_before_update();
DROP FUNCTION IF EXISTS private.night_before_insert();
DROP FUNCTION IF EXISTS private.check_tax_method_active();
DROP FUNCTION IF EXISTS private.audit_tax_method_change();
DROP FUNCTION IF EXISTS private.audit_catalog_change();
DROP FUNCTION IF EXISTS private.guard_sale_changes();
DROP FUNCTION IF EXISTS private.sale_event_after_insert();
DROP FUNCTION IF EXISTS private.sale_event_before_insert();
DROP FUNCTION IF EXISTS private.substitution_creates_movements();
DROP FUNCTION IF EXISTS private.substitution_before_insert();
DROP FUNCTION IF EXISTS private.sale_item_creates_movement();
DROP FUNCTION IF EXISTS private.apply_inventory_movement();
DROP FUNCTION IF EXISTS private.stamp_manual_movement();
DROP FUNCTION IF EXISTS private.current_actor();
DROP FUNCTION IF EXISTS private.visible_club_ids();
DROP FUNCTION IF EXISTS private.current_admin_id();
DROP FUNCTION IF EXISTS private.enforce_unique_email_across_actors();
DROP FUNCTION IF EXISTS private.validate_club_timezone();
DROP FUNCTION IF EXISTS private.forbid_club_change();
DROP FUNCTION IF EXISTS private.forbid_update_delete();
DROP FUNCTION IF EXISTS private.set_updated_at();

-- Funciones de la version anterior (vivian en "public")
DROP FUNCTION IF EXISTS public.audit_tax_methods_change();
DROP FUNCTION IF EXISTS public.audit_catalog_change();
DROP FUNCTION IF EXISTS public.app_current_actor();
DROP FUNCTION IF EXISTS public.app_visible_club_ids();
DROP FUNCTION IF EXISTS public.app_current_admin_id();
DROP FUNCTION IF EXISTS public.admin_owns_club(uuid, uuid);
DROP FUNCTION IF EXISTS public.enforce_unique_email_across_actors();
DROP FUNCTION IF EXISTS public.apply_inventory_movement();
DROP FUNCTION IF EXISTS public.sale_item_creates_movement();
DROP FUNCTION IF EXISTS public.substitution_before_insert();
DROP FUNCTION IF EXISTS public.substitution_creates_movements();
DROP FUNCTION IF EXISTS public.sale_event_before_insert();
DROP FUNCTION IF EXISTS public.sale_event_after_insert();
DROP FUNCTION IF EXISTS public.forbid_update_delete();
DROP FUNCTION IF EXISTS public.set_updated_at();

-- El esquema "private" se borra solo si quedo vacio (por si lo usas
-- tambien para otras cosas).
DO $$
BEGIN
    DROP SCHEMA IF EXISTS private;
EXCEPTION
    WHEN dependent_objects_still_exist THEN
        RAISE NOTICE 'El esquema "private" tiene otros objetos: no se borra.';
END;
$$;

COMMIT;
