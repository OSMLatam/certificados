import { Controller, ForbiddenException, Get, Inject, Query, Req, UseGuards } from "@nestjs/common";
import { AdminGuard, type AdminRequest } from "../auth/admin.guard";
import { parseParticipantSearchQuery } from "./participant-search-query";
import { ParticipantSearchService } from "./participant-search.service";
import { ParticipantSearchThrottleGuard } from "./participant-search-throttle.guard";

type RequestWithIp = AdminRequest & { ip?: string };

@Controller("admin/participants")
@UseGuards(AdminGuard, ParticipantSearchThrottleGuard)
export class ParticipantSearchController {
  constructor(@Inject(ParticipantSearchService) private readonly searchService: ParticipantSearchService) {}

  @Get("search")
  search(@Req() request: RequestWithIp, @Query() query: unknown) {
    const role = request.adminUser?.role;
    if (role !== "admin" && role !== "editor") {
      throw new ForbiddenException();
    }
    return this.searchService.search({ id: request.adminUser!.id, role }, parseParticipantSearchQuery(query), request.ip ?? null);
  }
}
