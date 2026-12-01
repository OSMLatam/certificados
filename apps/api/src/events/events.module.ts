import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { CertificatesModule } from "../certificates/certificates.module";
import { EraseController } from "../participants/erase.controller";
import { EraseService } from "../participants/erase.service";
import { ParticipantSearchController } from "../participants/participant-search.controller";
import { ParticipantSearchService } from "../participants/participant-search.service";
import { ParticipantSearchThrottleGuard } from "../participants/participant-search-throttle.guard";
import { ParticipantsService } from "../participants/participants.service";
import { EventAccess } from "./event-access";
import { EventsController } from "./events.controller";
import { EventsService } from "./events.service";
import { TemplateCatalogController, TemplatesController } from "../templates/templates.controller";
import { TemplatesService } from "../templates/templates.service";

@Module({
  imports: [AuthModule, CertificatesModule],
  controllers: [EventsController, TemplatesController, TemplateCatalogController, EraseController, ParticipantSearchController],
  providers: [EventAccess, EventsService, ParticipantsService, TemplatesService, EraseService, ParticipantSearchService, ParticipantSearchThrottleGuard],
})
export class EventsModule {}
