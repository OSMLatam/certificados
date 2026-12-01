-- Pending badges copied the name once. Catch up rows edited before that
-- update existed (including Quetama / State of the Map Colombia 2026).
UPDATE badge_assertions AS badge
SET recipient_name = participant.full_name
FROM certificates AS certificate
JOIN participants AS participant ON participant.id = certificate.participant_id
WHERE badge.certificate_id = certificate.id
  AND badge.status = 'pending'
  AND badge.recipient_name IS DISTINCT FROM participant.full_name;
