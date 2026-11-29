import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BadRequestException } from "@nestjs/common";
import { createPermalinkSlug } from "@certificados/shared";
import { maskEmail } from "./mask-email";
import { documentKey, escapeLike, folioFromQuery, parseParticipantSearchQuery, permalinkFromQuery } from "./participant-search-query";

describe("participant search query", () => {
  it("reads a pasted certificate address and a dotted document", () => {
    const slug = createPermalinkSlug();
    assert.equal(permalinkFromQuery(`https://certificados.osm.lat/c/${slug}`), slug);
    assert.equal(permalinkFromQuery(`https://certificados.osm.lat/b/${slug}?x=1`), slug);
    assert.equal(permalinkFromQuery(`/c/${slug}`), slug);
    assert.equal(documentKey("1.000.000.010"), "1000000010");
    assert.equal(documentKey(".."), null);
    assert.equal(escapeLike("100%_!"), "100!%!_!!");
    assert.equal(folioFromQuery("4242", "ac3"), 4242);
    assert.equal(folioFromQuery("4242", "osm_lat"), null);
    assert.equal(folioFromQuery("1.000", "ac3"), null);
  });

  it("rejects a query shorter than two characters and a page above 50", () => {
    assert.throws(() => parseParticipantSearchQuery({ q: "a" }), BadRequestException);
    assert.throws(() => parseParticipantSearchQuery({ q: "ana", pageSize: 51 }), BadRequestException);
    assert.deepEqual(parseParticipantSearchQuery({ q: "  ana  ", eventId: "", status: "" }), {
      q: "ana",
      includeWithdrawn: false,
      page: 1,
      pageSize: 20,
    });
    assert.equal(parseParticipantSearchQuery({ q: "ana", includeWithdrawn: "true" }).includeWithdrawn, true);
  });

  it("masks an email as the first two letters and the domain", () => {
    assert.equal(maskEmail("andres@gmail.com"), "an***@gmail.com");
    assert.equal(maskEmail("A@gmail.com"), "A***@gmail.com");
  });
});
