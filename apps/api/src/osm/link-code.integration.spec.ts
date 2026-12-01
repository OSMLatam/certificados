import "reflect-metadata";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { HttpException } from "@nestjs/common";
import { config as loadDotenv } from "dotenv";
import type { ExecutionContext } from "@nestjs/common";
import { loadEnv } from "../config/env";
import { PrismaService } from "../prisma/prisma.service";
import { OsmOAuthClient } from "../auth/osm-oauth.client";
import { ConfirmThrottleGuard } from "./confirm-throttle.guard";
import { hashToken, MapperService } from "./mapper.service";

loadDotenv({ path: path.resolve(__dirname, "../../../../.env") });
const env = loadEnv();

describe("email link confirmation", () => {
  const prisma = new PrismaService();
  const mappers = new MapperService(env, prisma, new OsmOAuthClient(env));

  it("invalidates a code after five wrong attempts and throttles confirm by ip and profile", async () => {
    const stamp = Date.now();
    const osmId = BigInt(stamp);
    const email = `link-${stamp}@example.org`;
    const token = randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, "");
    let profileId = "";
    try {
      const profile = await prisma.osmProfile.create({
        data: { osmId, osmUsername: `link-${stamp}` },
      });
      profileId = profile.id;
      await prisma.mapperSession.create({
        data: {
          id: randomUUID(),
          osmProfileId: profile.id,
          tokenHash: hashToken(token),
          expiresAt: new Date(Date.now() + 60_000),
        },
      });
      const cookie = `${env.MAPPER_SESSION_COOKIE_NAME}=${token}`;
      const offline = new MapperService({ ...env, SMTP_HOST: "" }, prisma, new OsmOAuthClient(env));
      await assert.rejects(
        () => offline.requestCode(cookie, email, { async send() {} }, "127.0.0.1"),
        (error: unknown) =>
          error instanceof HttpException &&
          error.getStatus() === 503 &&
          JSON.stringify(error).includes("correo de salida no está configurado"),
      );
      assert.equal(await prisma.osmEmailLinkCode.count({ where: { osmProfileId: profile.id } }), 0);
      const sending = new MapperService(
        { ...env, SMTP_HOST: "mail.example", MAIL_FROM_DEFAULT: "Certificados <cert@osm.lat>", MAIL_ALLOWED_DOMAINS: "osm.lat" },
        prisma,
        new OsmOAuthClient(env),
      );
      await assert.rejects(
        () =>
          sending.requestCode(
            cookie,
            email,
            {
              async send() {
                throw new Error("550 Account can not send emails from state@osmlatam.org");
              },
            },
            "127.0.0.1",
          ),
        (error: unknown) =>
          error instanceof HttpException &&
          error.getStatus() === 422 &&
          messageOf(error).includes("No se pudo enviar el código") &&
          !messageOf(error).includes("osmlatam.org"),
      );
      assert.equal(await prisma.osmEmailLinkCode.count({ where: { osmProfileId: profile.id } }), 0);
      await prisma.osmEmailLinkCode.create({
        data: {
          osmProfileId: profile.id,
          email,
          codeHash: hashToken("123456"),
          expiresAt: new Date(Date.now() + 20 * 60 * 1000),
        },
      });

      await Promise.all(
        Array.from({ length: 8 }, () =>
          assert.rejects(
            () => mappers.confirmCode(cookie, email, "000000"),
            (error: unknown) => messageOf(error).includes("no es válido"),
          ),
        ),
      );
      const raced = await prisma.osmEmailLinkCode.findFirstOrThrow({ where: { osmProfileId: profile.id, email } });
      assert.equal(raced.failedAttempts, 5);
      assert.ok(raced.consumedAt);
      for (let attempt = 0; attempt < 5; attempt += 1) {
        await assert.rejects(
          () => mappers.confirmCode(cookie, email, "000000"),
          (error: unknown) => messageOf(error).includes("no es válido"),
        );
      }
      const burned = await prisma.osmEmailLinkCode.findFirstOrThrow({ where: { osmProfileId: profile.id, email } });
      assert.equal(burned.failedAttempts, 5);
      assert.ok(burned.consumedAt);
      await assert.rejects(
        () => mappers.confirmCode(cookie, email, "123456"),
        (error: unknown) => messageOf(error).includes("no es válido"),
      );
      assert.equal((await prisma.osmProfile.findUniqueOrThrow({ where: { id: profile.id } })).linkedAt, null);

      await prisma.osmEmailLinkCode.create({
        data: {
          osmProfileId: profile.id,
          email,
          codeHash: hashToken("654321"),
          expiresAt: new Date(Date.now() + 20 * 60 * 1000),
        },
      });
      await mappers.confirmCode(cookie, email, "654321");
      assert.ok((await prisma.osmProfile.findUniqueOrThrow({ where: { id: profile.id } })).linkedAt);

      const guard = new ConfirmThrottleGuard(env, prisma);
      for (let call = 0; call < 10; call += 1) {
        assert.equal(await guard.canActivate(context("203.0.113.10", cookie)), true);
      }
      await assert.rejects(
        () => guard.canActivate(context("203.0.113.10", cookie)),
        (error: unknown) => error instanceof HttpException && error.getStatus() === 429,
      );
      assert.equal(await guard.canActivate(context("203.0.113.11", undefined)), true);
      await assert.rejects(
        () => guard.canActivate(context("198.51.100.8", cookie)),
        (error: unknown) => error instanceof HttpException && error.getStatus() === 429,
      );
    } finally {
      if (profileId) {
        await prisma.osmEmailLinkCode.deleteMany({ where: { osmProfileId: profileId } });
        await prisma.mapperSession.deleteMany({ where: { osmProfileId: profileId } });
        await prisma.osmProfile.delete({ where: { id: profileId } }).catch(() => undefined);
      }
      await prisma.$disconnect();
    }
  });
});

function messageOf(error: unknown): string {
  return JSON.stringify(error);
}

function context(ip: string, cookie: string | undefined): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ ip, headers: { cookie } }),
      getResponse: () => ({ setHeader() {} }),
    }),
  } as ExecutionContext;
}
