-- =====================================================================
-- 91_primer_administrador.sql (opcional, una vez por proyecto)
-- Convierte en administrador de plataforma a un usuario que ya existe en
-- Authentication > Users. Sin esto, el panel no muestra nada.
--
-- Uso:
--   * SQL Editor: cambiar el email y el nombre de las dos lineas <<< CAMBIAR
--     y ejecutar todo.
--   * Terminal (supabase/NUEVO_PROYECTO.md, paso 5): sin editar el archivo,
--     en la misma sesion de psql, antes del archivo:
--     -c "select set_config('onticket.admin_email', 'x@y.com', false)"
--     -c "select set_config('onticket.admin_name', 'Nombre', false)"
-- Se puede volver a ejecutar: si ya es administrador, no cambia nada.
-- =====================================================================
BEGIN;

DO $$
DECLARE
    c_email  CONSTANT text := coalesce(nullif(current_setting('onticket.admin_email', true), ''),
                                       'tu-email@ejemplo.com');   -- <<< CAMBIAR
    c_nombre CONSTANT text := coalesce(nullif(current_setting('onticket.admin_name', true), ''),
                                       'Tu Nombre');              -- <<< CAMBIAR
    v_auth   uuid;
    v_admin  uuid;
BEGIN
    IF c_email = 'tu-email@ejemplo.com' THEN
        RAISE EXCEPTION 'Falta el email del administrador'
            USING HINT = 'Cambia las lineas <<< CAMBIAR o pasa onticket.admin_email (NUEVO_PROYECTO.md, paso 5).';
    END IF;

    SELECT u.id INTO v_auth FROM auth.users u WHERE lower(u.email) = lower(btrim(c_email));
    IF v_auth IS NULL THEN
        RAISE EXCEPTION 'No existe un usuario en Authentication con el email %', c_email
            USING HINT = 'Crealo en Authentication > Users > Add user y volve a ejecutar.';
    END IF;

    SELECT a.id INTO v_admin FROM public.platform_admins a WHERE a.auth_user_id = v_auth;
    IF v_admin IS NOT NULL THEN
        RAISE NOTICE 'Ya es administrador: no se cambio nada.';
        RETURN;
    END IF;

    INSERT INTO public.platform_admins (email, full_name, auth_user_id)
    VALUES (lower(btrim(c_email)), btrim(c_nombre), v_auth)
    RETURNING id INTO v_admin;
    RAISE NOTICE 'Administrador creado: %', v_admin;
END $$;

COMMIT;
