-- Texto del buscador de captaciones y ciclos: minúsculas y sin tildes. Postgres lo calcula en cada cambio, también para
-- las filas existentes.
CREATE FUNCTION contact_search_text(value text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$ SELECT lower(regexp_replace(normalize(COALESCE(value, ''), NFD), '[\u0300-\u036f]', '', 'g')) $$;

-- Teléfono solo con dígitos.
ALTER TABLE contacts ADD COLUMN search_text TEXT GENERATED ALWAYS AS (
  contact_search_text(COALESCE(name, '') || ' ' || COALESCE(last_name, '') || ' ' || COALESCE(dni, '') || ' '
    || COALESCE(email, '') || ' ' || COALESCE(whatsapp_user_id, ''))
  || ' ' || regexp_replace(COALESCE(phone, ''), '\D', '', 'g')
) STORED;
-- Solo los atributos por los que se busca.
ALTER TABLE contact_attributes ADD COLUMN search_text TEXT GENERATED ALWAYS AS (
  CASE WHEN attr_key IN ('curso', 'sede', 'dni') THEN contact_search_text(attr_value) END
) STORED;
