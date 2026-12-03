-- Retira las áreas legacy educacion_ca / educacion_ep.
--
-- Contexto: los alias ya están inactivos en business_area_aliases, y ninguna
-- tabla de datos (contacts, conversations, contact_segments, segment_definitions,
-- campaigns, flows, education_lead_cycles, contact_origins) tiene filas con esas
-- áreas. Solo quedan filas muertas: 12 en user_areas y 10 en app_settings.
--
-- Las filas de user_areas ya se descartan al leerlas, porque el área no está en
-- el catálogo activo, así que borrarlas no cambia el acceso de nadie.
-- Las de app_settings son ajustes de CA y EP de antes de la fusión: nadie los
-- lee ni los puede editar.
--
-- Ensayo: cambia el COMMIT final por ROLLBACK y verás el antes y el después
-- sin tocar nada.
--
-- Uso:
--   docker compose exec -T postgres sh -c \
--     'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -P pager=off' \
--     < api/scripts/limpieza-areas-legacy.sql

BEGIN;

\echo '== antes: filas a borrar en user_areas'
SELECT u.email, ua.area
FROM user_areas ua JOIN users u ON u.id = ua.user_id
WHERE ua.area IN ('educacion_ca', 'educacion_ep')
ORDER BY 1, 2;

\echo '== antes: ajustes a borrar en app_settings'
SELECT area, key FROM app_settings
WHERE area IN ('educacion_ca', 'educacion_ep')
ORDER BY 1, 2;

\echo '== antes: alias a borrar'
SELECT alias, program_key, active FROM business_area_aliases
WHERE alias IN ('educacion_ca', 'educacion_ep');

DELETE FROM user_areas WHERE area IN ('educacion_ca', 'educacion_ep');
DELETE FROM app_settings WHERE area IN ('educacion_ca', 'educacion_ep');
DELETE FROM business_area_aliases WHERE alias IN ('educacion_ca', 'educacion_ep');

\echo '== después: las tres deben quedar en cero'
SELECT
  (SELECT COUNT(*) FROM user_areas WHERE area IN ('educacion_ca', 'educacion_ep')) AS user_areas,
  (SELECT COUNT(*) FROM app_settings WHERE area IN ('educacion_ca', 'educacion_ep')) AS app_settings,
  (SELECT COUNT(*) FROM business_area_aliases WHERE alias IN ('educacion_ca', 'educacion_ep')) AS aliases;

COMMIT;
