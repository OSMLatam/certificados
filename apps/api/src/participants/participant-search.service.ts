import { Inject, Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type { AppEnv } from "../config/env";
import { ENV } from "../config/env.token";
import { formatDateOnly } from "../common/http";
import { maskDocument } from "../certificates/mask-document";
import { PrismaService } from "../prisma/prisma.service";
import { maskEmail } from "./mask-email";
import {
  documentKey,
  escapeLike,
  folioFromQuery,
  nameWords,
  permalinkFromQuery,
  type ParticipantSearchQuery,
} from "./participant-search-query";

type Actor = { id: string; role: "admin" | "editor" };

type SearchCertificate = {
  roleCode: string;
  roleLabel: string;
  activityTitle: string | null;
  status: string;
  slug: string;
  badgeSlug: string | null;
  folio: number | null;
};

export type ParticipantSearchItem = {
  id: string;
  fullName: string;
  event: { id: string; name: string; startDate: string; withdrawn: boolean; createdById: string };
  venue: { id: string; name: string } | null;
  email: string | null;
  document: { countryCode: string; docTypeCode: string; docNumber: string } | null;
  certificates: SearchCertificate[];
};

@Injectable()
export class ParticipantSearchService {
  constructor(
    @Inject(ENV) private readonly env: AppEnv,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  async search(actor: Actor, query: ParticipantSearchQuery, ipAddress: string | null) {
    const where = this.where(query);
    const totalRows = await this.prisma.$queryRaw<Array<{ total: number }>>(Prisma.sql`
      SELECT count(*)::int AS total
      FROM participants p
      WHERE ${where}
    `);
    const total = Number(totalRows[0]?.total ?? 0);
    const idRows = await this.prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT p.id
      FROM participants p
      WHERE ${where}
      ORDER BY p.full_name ASC, p.id ASC
      LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}
    `);
    const ids = idRows.map((row) => row.id);
    const people = ids.length
      ? await this.prisma.participant.findMany({
          where: { id: { in: ids } },
          include: {
            event: true,
            venue: true,
            certificates: { include: { badgeAssertion: { select: { slug: true } } } },
          },
        })
      : [];
    const order = new Map(ids.map((id, index) => [id, index]));
    people.sort((left, right) => (order.get(left.id) ?? 0) - (order.get(right.id) ?? 0));
    const labels = await this.roleLabels(people.flatMap((person) => person.certificates.map((certificate) => certificate.roleCode)));
    const items = people.map((person) => this.toItem(person, actor.role, labels, query));
    await this.prisma.auditLog.create({
      data: {
        adminUserId: actor.id,
        action: "participant_search",
        entityType: "admin_user",
        entityId: actor.id,
        ipAddress,
        metadata: {
          q: query.q,
          eventId: query.eventId ?? null,
          roleCode: query.roleCode ?? null,
          status: query.status ?? null,
          includeWithdrawn: query.includeWithdrawn === true,
          resultCount: total,
        },
      },
    });
    return { items, meta: { page: query.page, pageSize: query.pageSize, total } };
  }

  private where(query: ParticipantSearchQuery): Prisma.Sql {
    const filters = [Prisma.sql`p.erased_at IS NULL`, this.match(query)];
    if (!query.includeWithdrawn) {
      filters.push(Prisma.sql`EXISTS (SELECT 1 FROM events e WHERE e.id = p.event_id AND e.deleted_at IS NULL)`);
    }
    if (query.eventId) {
      filters.push(Prisma.sql`p.event_id = ${query.eventId}::uuid`);
    }
    if (query.roleCode || query.status) {
      const certificate = [Prisma.sql`c.participant_id = p.id`];
      if (query.roleCode) {
        certificate.push(Prisma.sql`c.role_code = ${query.roleCode}`);
      }
      if (query.status) {
        certificate.push(Prisma.sql`c.status::text = ${query.status}`);
      }
      filters.push(Prisma.sql`EXISTS (SELECT 1 FROM certificates c WHERE ${Prisma.join(certificate, " AND ")})`);
    }
    return Prisma.join(filters, " AND ");
  }

  private match(query: ParticipantSearchQuery): Prisma.Sql {
    const clauses = [
      Prisma.join(
        nameWords(query.q).map(
          (word) =>
            Prisma.sql`immutable_unaccent(lower(p.full_name)) LIKE '%' || immutable_unaccent(lower(${escapeLike(word)})) || '%' ESCAPE '!'`,
        ),
        " AND ",
      ),
      Prisma.sql`(p.email IS NOT NULL AND lower(p.email) LIKE ${`%${escapeLike(query.q.toLowerCase())}%`} ESCAPE '!')`,
    ];
    const document = documentKey(query.q);
    if (document) {
      clauses.push(
        Prisma.sql`(p.doc_number IS NOT NULL AND (p.doc_number = ${document} OR p.doc_number LIKE ${`${escapeLike(document)}%`} ESCAPE '!'))`,
      );
    }
    const slug = permalinkFromQuery(query.q);
    if (slug) {
      clauses.push(Prisma.sql`EXISTS (
        SELECT 1 FROM certificates c
        LEFT JOIN badge_assertions b ON b.certificate_id = c.id
        WHERE c.participant_id = p.id AND (c.slug = ${slug} OR b.slug = ${slug})
      )`);
    }
    const folio = folioFromQuery(query.q, this.env.INSTANCE);
    if (folio !== null) {
      clauses.push(Prisma.sql`EXISTS (
        SELECT 1 FROM certificates c
        WHERE c.participant_id = p.id AND c.folio = ${folio}
      )`);
    }
    return Prisma.sql`(${Prisma.join(clauses, " OR ")})`;
  }

  private async roleLabels(codes: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(codes)];
    if (unique.length === 0) {
      return new Map();
    }
    const roles = await this.prisma.role.findMany({ where: { code: { in: unique } } });
    return new Map(roles.map((role) => [role.code, role.label]));
  }

  private toItem(
    person: {
      id: string;
      fullName: string;
      email: string | null;
      countryCode: string | null;
      docTypeCode: string | null;
      docNumber: string | null;
      event: { id: string; name: string; startDate: Date; deletedAt: Date | null; createdById: string };
      venue: { id: string; name: string } | null;
      certificates: Array<{
        roleCode: string;
        activityTitle: string | null;
        status: string;
        slug: string;
        folio: number | null;
        badgeAssertion: { slug: string } | null;
      }>;
    },
    role: "admin" | "editor",
    labels: Map<string, string>,
    query: ParticipantSearchQuery,
  ): ParticipantSearchItem {
    const reveal = role === "admin";
    const certificates = person.certificates
      .filter((certificate) => !query.roleCode || certificate.roleCode === query.roleCode)
      .filter((certificate) => !query.status || certificate.status === query.status)
      .map((certificate) => ({
        roleCode: certificate.roleCode,
        roleLabel: labels.get(certificate.roleCode) ?? certificate.roleCode,
        activityTitle: certificate.activityTitle,
        status: certificate.status,
        slug: certificate.slug,
        badgeSlug: certificate.badgeAssertion?.slug ?? null,
        folio: this.env.INSTANCE === "ac3" ? certificate.folio : null,
      }));
    return {
      id: person.id,
      fullName: person.fullName,
      event: {
        id: person.event.id,
        name: person.event.name,
        startDate: formatDateOnly(person.event.startDate),
        withdrawn: person.event.deletedAt !== null,
        createdById: person.event.createdById,
      },
      venue: person.venue ? { id: person.venue.id, name: person.venue.name } : null,
      email: person.email ? (reveal ? person.email : maskEmail(person.email)) : null,
      document: this.document(person, reveal),
      certificates,
    };
  }

  private document(
    person: { countryCode: string | null; docTypeCode: string | null; docNumber: string | null },
    reveal: boolean,
  ): ParticipantSearchItem["document"] {
    const countryCode = person.countryCode?.trim() ?? "";
    const docTypeCode = person.docTypeCode?.trim() ?? "";
    const docNumber = person.docNumber?.trim() ?? "";
    if (!countryCode || !docTypeCode || !docNumber) {
      return null;
    }
    if (reveal) {
      return { countryCode, docTypeCode, docNumber };
    }
    const masked = maskDocument(docTypeCode, docNumber);
    const hidden = masked?.slice(docTypeCode.length).trim() ?? "";
    return hidden ? { countryCode, docTypeCode, docNumber: hidden } : null;
  }
}
