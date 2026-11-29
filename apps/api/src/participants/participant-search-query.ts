import { isPermalinkSlug } from "@certificados/shared";
import { z } from "zod";
import { validationFailed } from "../common/http";

const certificateStatus = z.enum(["pending", "issued", "failed", "revoked"]);

const querySchema = z.object({
  q: z.string().trim().min(2, "Escribe al menos 2 letras.").max(100, "Escribe como máximo 100 letras."),
  eventId: z.string().uuid("El evento no es válido.").optional(),
  roleCode: z.string().trim().min(1).max(50).optional(),
  status: certificateStatus.optional(),
  includeWithdrawn: z
    .enum(["true", "false"])
    .optional()
    .transform((value) => value === "true"),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(50).default(20),
});

export type ParticipantSearchQuery = {
  q: string;
  eventId?: string;
  roleCode?: string;
  status?: z.infer<typeof certificateStatus>;
  includeWithdrawn?: boolean;
  page: number;
  pageSize: number;
};

export function parseParticipantSearchQuery(input: unknown): ParticipantSearchQuery {
  const parsed = querySchema.safeParse(blankToUndefined(input));
  if (!parsed.success) {
    throw validationFailed(
      parsed.error.issues.map((issue) => ({
        field: issue.path.join(".") || "query",
        message: issue.message,
      })),
    );
  }
  return parsed.data;
}

/** Strip the separators used on import, then compare without case. Empty means "do not search the document". */
export function documentKey(value: string): string | null {
  const stripped = value.trim().replace(/[\s.,-]/g, "").toUpperCase();
  return stripped.length > 0 ? stripped : null;
}

/** A pasted /c/ or /b/ address, or the slug by itself. */
export function permalinkFromQuery(value: string): string | null {
  const trimmed = value.trim();
  if (isPermalinkSlug(trimmed)) {
    return trimmed;
  }
  const path = pathnameOf(trimmed);
  const match = /^\/(?:c|b)\/([^/]+)\/?$/.exec(path);
  if (!match?.[1]) {
    return null;
  }
  const slug = safeDecode(match[1]);
  return isPermalinkSlug(slug) ? slug : null;
}

/** AC3 only. The whole query has to be an integer that fits in the folio column. */
export function folioFromQuery(value: string, instance: "osm_lat" | "ac3"): number | null {
  if (instance !== "ac3" || !/^\d+$/.test(value.trim())) {
    return null;
  }
  const folio = Number(value.trim());
  if (!Number.isSafeInteger(folio) || folio > 2_147_483_647) {
    return null;
  }
  return folio;
}

/** LIKE metacharacters, including the chosen escape character. */
export function escapeLike(value: string): string {
  return value.replace(/[!%_]/g, (character) => `!${character}`);
}

export function nameWords(value: string): string[] {
  return value.trim().split(/\s+/).filter((word) => word.length > 0);
}

function pathnameOf(value: string): string {
  try {
    return new URL(value).pathname;
  } catch {
    return value.startsWith("/") ? value.split(/[?#]/, 1)[0] ?? value : "";
  }
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function blankToUndefined(input: unknown): unknown {
  if (!input || typeof input !== "object") {
    return input;
  }
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value !== "" && value !== undefined) {
      next[key] = value;
    }
  }
  return next;
}
