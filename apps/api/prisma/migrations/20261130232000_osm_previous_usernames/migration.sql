ALTER TABLE "osm_profiles"
  ADD COLUMN "previous_usernames" TEXT[] NOT NULL DEFAULT '{}';
