import { Inject, Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";

@Injectable()
export class SummaryService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async counts() {
    const [events, participants, pending, issued, failed, badgesPending, badgesIssued, badgesRevoked, permalinks, osmJobs] = await Promise.all([
      this.prisma.event.count({ where: { deletedAt: null } }),
      this.prisma.participant.count({ where: { erasedAt: null, event: { deletedAt: null } } }),
      this.prisma.certificate.count({ where: { status: "pending" } }),
      this.prisma.certificate.count({ where: { status: "issued" } }),
      this.prisma.certificate.count({ where: { status: "failed" } }),
      this.prisma.badgeAssertion.count({ where: { status: "pending" } }),
      this.prisma.badgeAssertion.count({ where: { status: "issued" } }),
      this.prisma.badgeAssertion.count({ where: { status: "revoked" } }),
      this.prisma.permalinkAccessLog.count(),
      this.prisma.auditLog.findMany({
        where: { action: "osm_job_run" },
        orderBy: { createdAt: "desc" },
        take: 5,
        select: { createdAt: true, metadata: true, entityId: true },
      }),
    ]);
    return {
      events,
      participants,
      certificates: { pending, issued, failed },
      badges: { pending: badgesPending, issued: badgesIssued, revoked: badgesRevoked },
      permalinks,
      osmJobs: osmJobs.map((row) => ({ at: row.createdAt.toISOString(), classId: row.entityId, metadata: row.metadata })),
    };
  }
}
