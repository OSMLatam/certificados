import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { SearchThrottleGuard } from "../certificates/search-throttle.guard";
import { ConfirmThrottleGuard } from "./confirm-throttle.guard";
import { OutboundMail } from "../mail/outbound-mail";
import { MapperAuthController, MeController, OsmBadgeAdminController, OsmPageController, OsmPublicController, PrismaLookup } from "./osm.controller";
import { MapperService } from "./mapper.service";
import { OsmActivityService } from "./osm-activity.service";
import { OsmApiClient } from "./osm-api";
import { OsmJobQueue } from "./osm-queue";

@Module({
  imports: [AuthModule],
  controllers: [OsmBadgeAdminController, OsmPublicController, MapperAuthController, MeController, OsmPageController],
  providers: [OsmActivityService, OsmApiClient, MapperService, OutboundMail, OsmJobQueue, PrismaLookup, SearchThrottleGuard, ConfirmThrottleGuard],
})
export class OsmModule {}
