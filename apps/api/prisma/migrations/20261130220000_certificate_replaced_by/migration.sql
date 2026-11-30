-- The public page of a revoked certificate can point at the one that replaced it.
ALTER TABLE "certificates" ADD COLUMN "replaced_by_certificate_id" UUID;

ALTER TABLE "certificates"
  ADD CONSTRAINT "certificates_replaced_by_certificate_id_fkey"
  FOREIGN KEY ("replaced_by_certificate_id") REFERENCES "certificates"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
