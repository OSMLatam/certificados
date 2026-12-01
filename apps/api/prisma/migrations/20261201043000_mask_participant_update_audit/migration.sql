-- Old participant_update rows stored the full name, email, and document.
-- Rewrite them with the same rules as auditChangeMetadata.

CREATE OR REPLACE FUNCTION mask_participant_update_value(field text, value jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN value IS NULL OR jsonb_typeof(value) = 'null' THEN 'null'::jsonb
    WHEN jsonb_typeof(value) <> 'string' THEN 'null'::jsonb
    WHEN field = 'email' AND position('@' in value #>> '{}') > 1
      THEN to_jsonb(substr(value #>> '{}', 1, 1) || '**@' || substr(value #>> '{}', position('@' in value #>> '{}') + 1))
    WHEN field = 'email' THEN '"***"'::jsonb
    WHEN field IN ('docNumber', 'document') THEN to_jsonb('***' || right(value #>> '{}', 4))
    ELSE 'null'::jsonb
  END
$$;

CREATE OR REPLACE FUNCTION mask_participant_update_change(change jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN change->>'field' IN ('email', 'docNumber', 'document') THEN jsonb_build_object(
      'field', change->>'field',
      'before', mask_participant_update_value(change->>'field', change->'before'),
      'after', mask_participant_update_value(change->>'field', change->'after')
    )
    WHEN change->>'field' IN ('fullName', 'countryCode', 'docTypeCode', 'activityTitle')
      THEN jsonb_build_object('field', change->>'field')
    ELSE NULL
  END
$$;

UPDATE audit_log
SET metadata = (metadata - 'before' - 'after' - 'fullName' - 'full_name' - 'email' - 'docNumber' - 'doc_number')
  || jsonb_build_object(
    'changes',
    COALESCE(
      (
        SELECT jsonb_agg(masked ORDER BY ordinality)
        FROM (
          SELECT mask_participant_update_change(change) AS masked, ordinality
          FROM jsonb_array_elements(metadata->'changes') WITH ORDINALITY AS item(change, ordinality)
        ) AS prepared
        WHERE masked IS NOT NULL
      ),
      '[]'::jsonb
    )
  )
WHERE action = 'participant_update'
  AND jsonb_typeof(metadata) = 'object'
  AND jsonb_typeof(metadata->'changes') = 'array';

DROP FUNCTION mask_participant_update_change(jsonb);
DROP FUNCTION mask_participant_update_value(text, jsonb);
