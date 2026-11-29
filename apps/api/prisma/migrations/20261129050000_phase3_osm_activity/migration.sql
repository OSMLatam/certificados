-- Phase 3: OSM activity badges, mapper sessions, and per-event mail sender.

ALTER TABLE "events"
  ADD COLUMN "mail_from_name" VARCHAR(255),
  ADD COLUMN "mail_from_address" VARCHAR(255),
  ADD COLUMN "reply_to" VARCHAR(255);

ALTER TABLE "badge_classes"
  ADD COLUMN "criteria_rule" JSONB;

ALTER TABLE "badge_assertions"
  ADD COLUMN "evidence_url" VARCHAR(500),
  ADD COLUMN "evidence_metadata" JSONB;

CREATE TABLE "osm_profiles" (
  "id" UUID NOT NULL,
  "osm_id" BIGINT NOT NULL,
  "osm_username" VARCHAR(255) NOT NULL,
  "osm_username_updated_at" TIMESTAMPTZ(6),
  "email" VARCHAR(255),
  "linked_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "osm_profiles_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "osm_profiles_osm_id_key" ON "osm_profiles"("osm_id");
CREATE UNIQUE INDEX "osm_profiles_email_key" ON "osm_profiles"("email") WHERE "email" IS NOT NULL;
CREATE INDEX "osm_profiles_osm_username_idx" ON "osm_profiles"("osm_username");

CREATE TABLE "mapper_sessions" (
  "id" UUID NOT NULL,
  "osm_profile_id" UUID NOT NULL,
  "token_hash" VARCHAR(64) NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "mapper_sessions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "mapper_sessions_token_hash_key" ON "mapper_sessions"("token_hash");
CREATE INDEX "mapper_sessions_osm_profile_id_idx" ON "mapper_sessions"("osm_profile_id");

ALTER TABLE "mapper_sessions"
  ADD CONSTRAINT "mapper_sessions_osm_profile_id_fkey"
  FOREIGN KEY ("osm_profile_id") REFERENCES "osm_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "osm_email_link_codes" (
  "id" UUID NOT NULL,
  "osm_profile_id" UUID NOT NULL,
  "email" VARCHAR(255) NOT NULL,
  "code_hash" VARCHAR(64) NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "consumed_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "osm_email_link_codes_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "osm_email_link_codes_osm_profile_id_created_at_idx"
  ON "osm_email_link_codes"("osm_profile_id", "created_at");

ALTER TABLE "osm_email_link_codes"
  ADD CONSTRAINT "osm_email_link_codes_osm_profile_id_fkey"
  FOREIGN KEY ("osm_profile_id") REFERENCES "osm_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "badge_assertions"
  ADD CONSTRAINT "badge_assertions_osm_profile_id_fkey"
  FOREIGN KEY ("osm_profile_id") REFERENCES "osm_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "badge_assertions_class_profile_active"
  ON "badge_assertions"("badge_class_id", "osm_profile_id")
  WHERE "osm_profile_id" IS NOT NULL AND "status" <> 'revoked';

CREATE TABLE "badge_import_batches" (
  "id" UUID NOT NULL,
  "badge_class_id" UUID NOT NULL,
  "source_filename" VARCHAR(255) NOT NULL,
  "rows_total" INTEGER NOT NULL,
  "rows_issued" INTEGER NOT NULL,
  "rows_skipped" INTEGER NOT NULL,
  "admin_user_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "badge_import_batches_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "badge_import_batches_badge_class_id_idx" ON "badge_import_batches"("badge_class_id");

ALTER TABLE "badge_import_batches"
  ADD CONSTRAINT "badge_import_batches_badge_class_id_fkey"
  FOREIGN KEY ("badge_class_id") REFERENCES "badge_classes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "badge_import_batches"
  ADD CONSTRAINT "badge_import_batches_admin_user_id_fkey"
  FOREIGN KEY ("admin_user_id") REFERENCES "admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
