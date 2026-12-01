ALTER TABLE "osm_email_link_codes"
  ADD COLUMN "failed_attempts" INTEGER NOT NULL DEFAULT 0;
