import { Global, Module } from "@nestjs/common";
import { ContactConsentService } from "./contact-consent.service";

@Global()
@Module({
  providers: [ContactConsentService],
  exports: [ContactConsentService],
})
export class ContactConsentModule {}
