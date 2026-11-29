import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BadRequestException } from "@nestjs/common";
import { assertTurnstile, turnstileEnabled } from "./turnstile";

function detailsOf(error: unknown): string {
  assert.ok(error instanceof BadRequestException);
  return JSON.stringify(error.getResponse());
}

describe("turnstile", () => {
  it("skips the widget check when the keys are empty", async () => {
    const env = { TURNSTILE_SITE_KEY: "", TURNSTILE_SECRET_KEY: "" };
    assert.equal(turnstileEnabled(env), false);
    await assertTurnstile(env, undefined, null, async () => {
      throw new Error("no network");
    });
  });

  it("asks for the token when the keys are set and rejects a failed check", async () => {
    const env = { TURNSTILE_SITE_KEY: "site", TURNSTILE_SECRET_KEY: "secret" };
    await assert.rejects(() => assertTurnstile(env, "", null), (error: unknown) => /robot/.test(detailsOf(error)));
    await assert.rejects(
      () =>
        assertTurnstile(env, "token", "127.0.0.1", async () => new Response(JSON.stringify({ success: false }), { status: 200 })),
      (error: unknown) => /robot/.test(detailsOf(error)),
    );
  });
});
