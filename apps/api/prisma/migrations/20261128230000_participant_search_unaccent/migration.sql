-- Expression index, not a stored full_name_search column.
-- The name already written on import is enough: an immutable wrapper lets
-- PostgreSQL index unaccent(lower(full_name)) and the query uses that same expression.
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE OR REPLACE FUNCTION immutable_unaccent(value text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
STRICT
AS $$
  SELECT public.unaccent('public.unaccent'::regdictionary, value)
$$;

CREATE INDEX participants_full_name_search
  ON participants
  USING gin (immutable_unaccent(lower(full_name)) gin_trgm_ops);
