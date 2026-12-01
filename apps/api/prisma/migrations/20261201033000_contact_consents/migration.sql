ALTER TABLE "osm_email_link_codes" ADD COLUMN "contact_opt_in" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "contact_consents" (
  "id" UUID NOT NULL,
  "email" VARCHAR(255) NOT NULL,
  "accepted" BOOLEAN NOT NULL,
  "decided_at" TIMESTAMPTZ(6) NOT NULL,
  "text_version" VARCHAR(40) NOT NULL,
  "instance" VARCHAR(20) NOT NULL,
  "source" VARCHAR(20) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "contact_consents_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "contact_consents_email_key" ON "contact_consents"("email");
CREATE INDEX "contact_consents_instance_accepted_idx" ON "contact_consents"("instance", "accepted");
