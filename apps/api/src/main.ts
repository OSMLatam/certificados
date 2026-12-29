import "reflect-metadata";
import path from "node:path";
import { config as loadDotenv } from "dotenv";
import { RequestMethod } from "@nestjs/common";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "./app.module";
import { loadEnv } from "./config/env";
import { securityHeaders } from "./security-headers";

loadDotenv({ path: path.resolve(__dirname, "../../../.env") });

async function bootstrap(): Promise<void> {
  const env = loadEnv();
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.use(securityHeaders(env.MENU_SCRIPT_URL));
  if (env.TRUST_PROXY > 0) {
    app.set("trust proxy", env.TRUST_PROXY);
  }
  app.setGlobalPrefix("api/v1", {
    exclude: [
      { path: "health", method: RequestMethod.GET },
      { path: "ready", method: RequestMethod.GET },
      { path: "status", method: RequestMethod.GET },
      { path: "robots.txt", method: RequestMethod.GET },
      { path: "c/:slug", method: RequestMethod.GET },
      { path: "b/:slug", method: RequestMethod.GET },
      { path: "badges/default.svg", method: RequestMethod.GET },
      { path: "badges/share.png", method: RequestMethod.GET },
      { path: "badges/images/:name", method: RequestMethod.GET },
      { path: "badges/issuer.json", method: RequestMethod.GET },
      { path: "badges/revocations.json", method: RequestMethod.GET },
      { path: "badges/classes/:id", method: RequestMethod.GET },
      { path: "badges/assertions/:uuid", method: RequestMethod.GET },
      { path: "/", method: RequestMethod.GET },
      { path: "privacy", method: RequestMethod.GET },
      { path: "about", method: RequestMethod.GET },
      { path: "help", method: RequestMethod.GET },
      { path: "me", method: RequestMethod.GET },
      { path: "osm", method: RequestMethod.GET },
      { path: "osm/users/:id", method: RequestMethod.GET },
    ],
  });
  if (!env.TURNSTILE_SITE_KEY || !env.TURNSTILE_SECRET_KEY) {
    Logger.warn("Turnstile no está configurado. Los formularios públicos funcionan sin él.", "Bootstrap");
  }
  await app.listen(env.PORT);
}

void bootstrap();
