export const AUDIT_ACTIONS = [
  "user_role_change",
  "user_activation_change",
  "event_status_change",
  "event_soft_delete",
  "participant_csv_import",
  "participant_update",
  "participant_search",
  "pregenerated_import",
  "certificate_retry_issue",
  "template_export",
  "template_import",
  "certificate_revoke",
  "badge_image_set",
  "badge_image_clear",
  "badge_awardees_import",
  "osm_job_run",
  "certificate_send_link",
  "data_reset",
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];
