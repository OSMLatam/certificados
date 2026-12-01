import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { describeMailFailure, MAIL_REJECTED_MESSAGE } from "./mail-failure";

describe("mail failure", () => {
  it("keeps a short reason and hides the host, the address, and the secret", () => {
    const failure = describeMailFailure(
      new Error("550 Account can not send emails from state@osmlatam.org via mail.example 203.0.113.10 s3cret-value"),
      ["s3cret-value"],
    );
    assert.equal(failure.publicMessage, MAIL_REJECTED_MESSAGE);
    assert.equal(failure.detail.includes("state@osmlatam.org"), false);
    assert.equal(failure.detail.includes("mail.example"), false);
    assert.equal(failure.detail.includes("203.0.113.10"), false);
    assert.equal(failure.detail.includes("s3cret-value"), false);
    assert.match(failure.detail, /550/);
  });
});
