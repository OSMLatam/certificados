import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { domainAllowed, instanceMailbox, parseMailbox, rejectedDomainMessage, smtpReady } from "./mail-address";

const env = {
  SMTP_HOST: "smtp.example.org",
  SMTP_FROM: "",
  MAIL_FROM_DEFAULT: "State of the Map Latam <state@osmlatam.org>",
  MAIL_ALLOWED_DOMAINS: "osmlatam.org,osm.lat",
};

describe("outbound mail addresses", () => {
  it("accepts the instance sender and an event address on an allowed domain", () => {
    assert.deepEqual(parseMailbox(env.MAIL_FROM_DEFAULT), {
      name: "State of the Map Latam",
      address: "state@osmlatam.org",
    });
    assert.equal(domainAllowed(env, "sotmcol@osm.lat"), true);
    assert.equal(smtpReady(env), true);
  });

  it("rejects a sender whose domain has no SPF allowlist entry", () => {
    assert.equal(domainAllowed(env, "hola@gmail.com"), false);
    assert.match(rejectedDomainMessage(env), /osmlatam.org, osm.lat/);
    assert.equal(instanceMailbox({ ...env, MAIL_FROM_DEFAULT: "Alguien <hola@gmail.com>" }), null);
    assert.equal(smtpReady({ ...env, MAIL_FROM_DEFAULT: "Alguien <hola@gmail.com>" }), false);
  });

  it("stays unconfigured when the SMTP host is empty", () => {
    assert.equal(smtpReady({ ...env, SMTP_HOST: "" }), false);
  });
});
