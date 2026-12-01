import { Controller, Get, Header, Inject, Logger, ServiceUnavailableException } from "@nestjs/common";
import Redis from "ioredis";
import nodemailer from "nodemailer";
import type { AppEnv } from "../config/env";
import { ENV } from "../config/env.token";
import { chromeFromEnv } from "../certificates/public-chrome-env";
import { smtpReady } from "../mail/mail-address";
import { PrismaService } from "../prisma/prisma.service";
import { StorageService } from "../storage/storage.service";
import { CheckCache, ReportCache, osmJobState, probe, readyReport, turnstileState, type CheckState, type ReadyChecks } from "./ready-report";
import { statusPage } from "./status-page";

const CHECK_MS = 2000;
const CACHE_MS = 5 * 60 * 1000;
const SOFT_THROTTLE_MS = 15 * 1000;
const JOB_WINDOW_MS = 26 * 60 * 60 * 1000;

@Controller()
export class HealthController {
  private readonly logger = new Logger(HealthController.name);
  private readonly smtpCache = new CheckCache(CACHE_MS);
  private readonly osmCache = new CheckCache(CACHE_MS);
  private readonly reports = new ReportCache<ReadyChecks>(SOFT_THROTTLE_MS);
  private redisClient: Redis | null = null;

  constructor(
    @Inject(ENV) private readonly env: AppEnv,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(StorageService) private readonly storage: StorageService,
  ) {}

  @Get("health")
  live() {
    return {
      status: "ok",
      instance: this.env.INSTANCE,
      software: this.software(),
    };
  }

  @Get("ready")
  async ready() {
    const body = await this.report();
    if (body.status !== "ok") {
      throw new ServiceUnavailableException(body);
    }
    return body;
  }

  @Get("status")
  @Header("Content-Type", "text/html; charset=utf-8")
  @Header("X-Robots-Tag", "noai, noimageai")
  async page(): Promise<string> {
    const snapshot = await this.reports.read(() => this.checks());
    return statusPage(chromeFromEnv(this.env), snapshot.value, new Date(snapshot.checkedAt));
  }

  private async report() {
    const snapshot = await this.reports.read(() => this.checks());
    return { ...readyReport(snapshot.value), instance: this.env.INSTANCE, software: this.software() };
  }

  private async checks(): Promise<ReadyChecks> {
    const [database, storage, redis, smtp, osmApi, osmJob] = await Promise.all([
      probe(true, () => this.prisma.$queryRaw`SELECT 1`, CHECK_MS),
      probe(true, () => this.storage.ping(), CHECK_MS),
      probe(this.env.REDIS_URL.trim().length > 0, () => this.pingRedis(), CHECK_MS),
      this.smtpCache.read(() => this.smtp()),
      this.osmCache.read(() => this.osmApi()),
      probe(this.env.INSTANCE === "osm_lat" && this.env.REDIS_URL.trim().length > 0, () => this.nightlyJob(), CHECK_MS),
    ]);
    return {
      database,
      storage,
      redis,
      smtp,
      osm_api: osmApi,
      osm_job: osmJob,
      turnstile: turnstileState(this.env.TURNSTILE_SITE_KEY, this.env.TURNSTILE_SECRET_KEY),
    };
  }

  private software() {
    return {
      name: this.env.SOFTWARE_NAME,
      version: "0.1.0",
      repository: this.env.SOFTWARE_REPO_URL,
    };
  }

  private async smtp(): Promise<CheckState> {
    if (!smtpReady(this.env)) {
      return "not_configured";
    }
    return probe(true, async () => {
      const transport = nodemailer.createTransport({
        host: this.env.SMTP_HOST,
        port: this.env.SMTP_PORT,
        secure: this.env.SMTP_PORT === 465,
        auth: this.env.SMTP_USER ? { user: this.env.SMTP_USER, pass: this.env.SMTP_PASS } : undefined,
        connectionTimeout: CHECK_MS,
        greetingTimeout: CHECK_MS,
        socketTimeout: CHECK_MS,
      });
      try {
        await transport.verify();
      } catch {
        this.logger.warn("smtp check failed");
        throw new Error("smtp");
      }
    }, CHECK_MS);
  }

  private async osmApi(): Promise<CheckState> {
    if (!this.env.OSM_API_BASE_URL.trim()) {
      return "not_configured";
    }
    return probe(true, async () => {
      const origin = new URL(this.env.OSM_API_BASE_URL).origin;
      const response = await fetch(`${origin}/api/capabilities`, {
        headers: { accept: "application/xml", "user-agent": this.env.OSM_API_USER_AGENT },
        signal: AbortSignal.timeout(CHECK_MS),
      });
      if (!response.ok) {
        throw new Error("osm");
      }
    }, CHECK_MS);
  }

  private async pingRedis(): Promise<void> {
    const redis = this.redis();
    try {
      if (redis.status === "wait" || redis.status === "end") {
        await redis.connect();
      }
      const reply = await redis.ping();
      if (reply !== "PONG") {
        throw new Error("redis");
      }
    } catch (error) {
      redis.disconnect();
      this.redisClient = null;
      throw error;
    }
  }

  private redis(): Redis {
    if (!this.redisClient) {
      const client = new Redis(this.env.REDIS_URL, {
        connectTimeout: CHECK_MS,
        maxRetriesPerRequest: 1,
        lazyConnect: true,
        enableOfflineQueue: false,
      });
      client.on("error", () => undefined);
      this.redisClient = client;
    }
    return this.redisClient;
  }

  private async nightlyJob(): Promise<void> {
    const since = new Date(Date.now() - JOB_WINDOW_MS);
    const rows = await this.prisma.auditLog.findMany({
      where: { action: "osm_job_run", createdAt: { gte: since } },
      select: { metadata: true },
    });
    const nightly = rows
      .map((row) => row.metadata)
      .filter((metadata) => metadata && typeof metadata === "object" && (metadata as { source?: unknown }).source === "job");
    if (osmJobState(nightly) !== "up") {
      throw new Error("job");
    }
  }
}
