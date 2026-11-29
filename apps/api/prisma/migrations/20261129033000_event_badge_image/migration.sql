-- One image for every event_role class of an event. A class image still wins.
ALTER TABLE "events" ADD COLUMN "badge_image_storage_key" VARCHAR(500);
