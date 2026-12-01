import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { PermalinkThrottleGuard } from "../certificates/permalink-throttle.guard";
import { BadgeAdminController, BadgeDocumentController, BadgeImageController, BadgePageController, PublicBadgeController, VerifyController } from "./badges.controller";
import { BadgeImageService } from "./badge-images.service";
import { BadgesEnabledGuard } from "./badges-enabled.guard";

@Module({
  imports: [AuthModule],
  controllers: [BadgeDocumentController, BadgePageController, PublicBadgeController, VerifyController, BadgeAdminController, BadgeImageController],
  providers: [PermalinkThrottleGuard, BadgeImageService, BadgesEnabledGuard],
})
export class BadgesModule {}
