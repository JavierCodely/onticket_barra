-- =====================================================================
-- 92_borrar_clubs_de_administrador.sql        *** DESTRUCTIVO ***
--
-- Borra TODOS los datos de los clubs que creo un administrador de
-- plataforma (o de uno solo, por su slug): ventas, pagos, retiros, stock,
-- noches, cajas, barras, productos, combos, promociones, impuestos,
-- personal, cuentas de Mercado Pago, llaves del QR, auditoria del club y
-- el club mismo. Sirve para dejar limpio un administrador y volver a crear
-- sus clubs.
--
-- USO EN EL SQL EDITOR DE SUPABASE:
--   1. Cambiar el email en la linea  <<< CAMBIAR EMAIL  (el gmail con el
--      que el administrador entra al panel).
--   2. Run. Es un ENSAYO: la tabla de resultado muestra que clubs y cuantas
--      filas se borrarian, y no borra nada.
--   3. Si esta bien, cambiar 'NO' por 'BORRAR' en la linea
--      <<< CAMBIAR A BORRAR  y Run otra vez. Borra de verdad: no tiene
--      vuelta atras.
--   Para un solo club, poner su slug en la linea  <<< SOLO UN CLUB.
--
-- Terminal (sin editar el archivo): supabase/borrar_clubs.ps1, o con psql
-- en la misma sesion antes del archivo:
--   -c "select set_config('onticket.admin_email', 'x@y.com', false)"
--   -c "select set_config('onticket.club_slug', 'mi-club', false)"   (opcional)
--   -c "select set_config('onticket.confirmar', 'BORRAR', false)"    (si no, ensayo)
--
-- NO borra:
--   * El administrador (su fila en platform_admins y su usuario de
--     Authentication): puede volver a entrar y crear clubs.
--   * Los clubs de otros administradores.
--   * Las fotos de productos en Storage (Supabase no deja borrar archivos
--     con SQL). El resultado dice cuantas quedan: se borran en Storage >
--     product-images > carpeta <id del club>.
--
-- Tambien borra de Authentication a los usuarios con email del club
-- (encargados y Caja online), para volver a crearlos con el mismo email,
-- y de Vault las llaves del QR y los secretos de Mercado Pago.
--
-- Todo o nada: es una sola sentencia; si algo falla, no se borra nada.
-- Las tablas de solo agregar (ventas, auditoria, stock...) no se pueden
-- borrar: apaga sus triggers SOLO mientras borra y los vuelve a prender
-- como estaban. Bloquea las tablas unos segundos: correrlo sin una noche
-- abierta.
--
-- Pruebas: supabase/tests/270_borrar_clubs_de_administrador.test.sql.
-- No es parte del esquema: run.sh, base_funciones.sh y cargar_base.sh
-- saltean los 9x.
-- =====================================================================

-- Sin avisos de Postgres: el resultado es la tabla del final.
SET client_min_messages = warning;
DROP TABLE IF EXISTS pg_temp.onticket_borrado;
CREATE TEMP TABLE onticket_borrado (orden serial, detalle text, filas bigint);

DO $$
DECLARE
    c_email     CONSTANT text := lower(btrim(coalesce(nullif(current_setting('onticket.admin_email', true), ''),
                    'CAMBIAR@gmail.com')));        -- <<< CAMBIAR EMAIL
    c_slug      CONSTANT text := nullif(lower(btrim(coalesce(nullif(current_setting('onticket.club_slug', true), ''),
                    ''))), '');                     -- <<< SOLO UN CLUB: su slug entre las comillas (vacio = todos)
    c_confirmar CONSTANT boolean := coalesce(nullif(current_setting('onticket.confirmar', true), ''),
                    'NO') = 'BORRAR';               -- <<< CAMBIAR A BORRAR para borrar de verdad
    v_admin     uuid;
    v_clubs     uuid[];
    v_nombres   text;
    v_tablas    text[];
    v_pend      text[];
    v_quedan    text[];
    v_trig      record;
    v_triggers  text[][] := '{}';
    v_t         text;
    v_n         bigint;
    v_total     bigint := 0;
    v_secretos  text[];
    v_auth      uuid[];
    v_fotos     bigint := 0;
    v_pasada    int := 0;
BEGIN
    IF c_email LIKE 'cambiar@%' OR c_email = '' THEN
        RAISE EXCEPTION 'Falta el email del administrador'
            USING HINT = 'Cambia la linea <<< CAMBIAR EMAIL por el gmail del administrador.';
    END IF;

    SELECT a.id INTO v_admin
      FROM public.platform_admins a
      LEFT JOIN auth.users u ON u.id = a.auth_user_id
     WHERE lower(a.email) = c_email OR lower(u.email) = c_email
     LIMIT 1;
    IF v_admin IS NULL THEN
        RAISE EXCEPTION 'No hay un administrador de plataforma con el email %', c_email
            USING HINT = 'Revisa el email: tiene que ser el del administrador que creo los clubs.';
    END IF;

    SELECT array_agg(c.id ORDER BY c.name), string_agg(c.name || ' (' || c.slug || ')', ', ' ORDER BY c.name)
      INTO v_clubs, v_nombres
      FROM public.clubs c
     WHERE c.created_by_admin_id = v_admin
       AND (c_slug IS NULL OR lower(c.slug) = c_slug);
    IF v_clubs IS NULL THEN
        INSERT INTO onticket_borrado (detalle) VALUES
            (format('El administrador %s no tiene clubs%s: no hay nada que borrar.', c_email,
                    CASE WHEN c_slug IS NULL THEN '' ELSE ' con el slug ' || c_slug END));
        RETURN;
    END IF;

    INSERT INTO onticket_borrado (detalle) VALUES
        (CASE WHEN c_confirmar THEN '== BORRADO =='
              ELSE '== ENSAYO: no se borro nada. Para borrar: en el SQL Editor cambia NO por BORRAR (<<< CAMBIAR A BORRAR); en la terminal, -Confirmar ==' END),
        ('Administrador: ' || c_email || ' (se conserva)'),
        ('Clubs: ' || v_nombres);

    -- Lo que vive fuera de las tablas del club: se junta antes de borrar.
    v_secretos := ARRAY(
        SELECT 'onticket_qr_key:' || k.id::text FROM public.qr_keys k WHERE k.club_id = ANY (v_clubs)
        UNION ALL
        SELECT p || a.id::text FROM public.mp_accounts a,
               unnest(ARRAY['onticket_mp_token:', 'onticket_mp_webhook:']) p
         WHERE a.club_id = ANY (v_clubs));
    -- Usuarios de Authentication del personal (nunca un administrador).
    v_auth := ARRAY(
        SELECT DISTINCT u.auth_user_id FROM public.users u
         WHERE u.club_id = ANY (v_clubs) AND u.auth_user_id IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM public.platform_admins a WHERE a.auth_user_id = u.auth_user_id));
    IF to_regclass('storage.objects') IS NOT NULL THEN
        SELECT count(*) INTO v_fotos FROM storage.objects o
         WHERE o.bucket_id = 'product-images'
           AND split_part(o.name, '/', 1) = ANY (SELECT x::text FROM unnest(v_clubs) x);
    END IF;

    -- Tablas con club_id (todas las del club, tambien las que se sumen).
    v_tablas := ARRAY(
        SELECT format('%I.%I', n.nspname, c.relname)
          FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
          JOIN pg_attribute at ON at.attrelid = c.oid AND at.attname = 'club_id' AND NOT at.attisdropped
         WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname <> 'clubs'
         ORDER BY c.relname);

    -- ---- ENSAYO: solo cuenta ------------------------------------------
    IF NOT c_confirmar THEN
        FOREACH v_t IN ARRAY v_tablas || ARRAY['public.clubs'] LOOP
            EXECUTE format('SELECT count(*) FROM %s WHERE %s = ANY ($1)', v_t,
                           CASE WHEN v_t = 'public.clubs' THEN 'id' ELSE 'club_id' END)
               USING v_clubs INTO v_n;
            IF v_n > 0 THEN
                v_total := v_total + v_n;
                INSERT INTO onticket_borrado (detalle, filas) VALUES ('  ' || v_t, v_n);
            END IF;
        END LOOP;
        IF to_regclass('vault.secrets') IS NOT NULL THEN
            SELECT count(*) INTO v_n FROM vault.secrets s WHERE s.name = ANY (v_secretos);
            INSERT INTO onticket_borrado (detalle, filas) VALUES ('  vault.secrets', v_n);
        END IF;
        INSERT INTO onticket_borrado (detalle, filas) VALUES
            ('  auth.users (personal con email)', cardinality(v_auth)),
            ('Filas que se borrarian', v_total);
    ELSE
    -- ---- BORRAR ---------------------------------------------------------
        -- Apaga los triggers propios (no las claves foraneas) de esas
        -- tablas y de clubs, recordando como estaba cada uno.
        FOR v_trig IN
            SELECT format('%I.%I', n.nspname, c.relname) AS tabla, t.tgname, t.tgenabled
              FROM pg_trigger t
              JOIN pg_class c ON c.oid = t.tgrelid
              JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE NOT t.tgisinternal AND t.tgenabled <> 'D'
               AND format('%I.%I', n.nspname, c.relname) = ANY (v_tablas || ARRAY['public.clubs'])
        LOOP
            EXECUTE format('ALTER TABLE %s DISABLE TRIGGER %I', v_trig.tabla, v_trig.tgname);
            v_triggers := v_triggers || ARRAY[[v_trig.tabla, v_trig.tgname, v_trig.tgenabled::text]];
        END LOOP;

        -- Borra en el orden que permitan las claves foraneas: cada pasada
        -- borra lo que ya no tiene hijos; si una pasada no avanza, hay un ciclo.
        v_pend := v_tablas;
        WHILE cardinality(v_pend) > 0 LOOP
            v_pasada := v_pasada + 1;
            v_quedan := '{}';
            FOREACH v_t IN ARRAY v_pend LOOP
                BEGIN
                    EXECUTE format('DELETE FROM %s WHERE club_id = ANY ($1)', v_t) USING v_clubs;
                    GET DIAGNOSTICS v_n = ROW_COUNT;
                    IF v_n > 0 THEN
                        v_total := v_total + v_n;
                        INSERT INTO onticket_borrado (detalle, filas) VALUES ('  ' || v_t, v_n);
                    END IF;
                EXCEPTION WHEN foreign_key_violation THEN
                    v_quedan := v_quedan || v_t;
                END;
            END LOOP;
            IF cardinality(v_quedan) = cardinality(v_pend) OR v_pasada > 100 THEN
                RAISE EXCEPTION 'No se pudieron borrar (claves foraneas en ciclo): %', v_quedan;
            END IF;
            v_pend := v_quedan;
        END LOOP;

        DELETE FROM public.clubs c WHERE c.id = ANY (v_clubs);
        GET DIAGNOSTICS v_n = ROW_COUNT;
        v_total := v_total + v_n;
        INSERT INTO onticket_borrado (detalle, filas) VALUES ('  public.clubs', v_n);

        -- Vuelve a prender cada trigger como estaba.
        FOR i IN 1 .. coalesce(array_length(v_triggers, 1), 0) LOOP
            EXECUTE format('ALTER TABLE %s %s TRIGGER %I', v_triggers[i][1],
                CASE v_triggers[i][3] WHEN 'A' THEN 'ENABLE ALWAYS' WHEN 'R' THEN 'ENABLE REPLICA' ELSE 'ENABLE' END,
                v_triggers[i][2]);
        END LOOP;

        IF to_regclass('vault.secrets') IS NOT NULL AND cardinality(v_secretos) > 0 THEN
            DELETE FROM vault.secrets s WHERE s.name = ANY (v_secretos);
            GET DIAGNOSTICS v_n = ROW_COUNT;
            INSERT INTO onticket_borrado (detalle, filas) VALUES ('  vault.secrets', v_n);
        END IF;

        IF cardinality(v_auth) > 0 THEN
            BEGIN
                DELETE FROM auth.users u WHERE u.id = ANY (v_auth);
                GET DIAGNOSTICS v_n = ROW_COUNT;
                INSERT INTO onticket_borrado (detalle, filas) VALUES ('  auth.users (personal con email)', v_n);
            EXCEPTION WHEN insufficient_privilege THEN
                INSERT INTO onticket_borrado (detalle, filas) VALUES
                    ('  auth.users: sin permiso, borralos a mano en Authentication > Users', cardinality(v_auth));
            END;
        END IF;

        INSERT INTO onticket_borrado (detalle, filas) VALUES ('Filas borradas', v_total);
    END IF;

    IF v_fotos > 0 THEN
        INSERT INTO onticket_borrado (detalle, filas) VALUES
            ('Fotos que quedan en Storage (borralas en Storage > product-images > carpeta del club)', v_fotos);
    END IF;
END $$;

SELECT detalle, filas FROM onticket_borrado ORDER BY orden;
