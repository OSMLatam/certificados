import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import type { AppEnv } from "../config/env";
import { ENV } from "../config/env.token";
import { OsmApiClient } from "./osm-api";
import { OsmActivityService } from "./osm-activity.service";

type QueueHandle = {
  close(): Promise<void>;
};

@Injectable()
export class OsmJobQueue implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OsmJobQueue.name);
  private handles: QueueHandle[] = [];

  constructor(
    @Inject(ENV) private readonly env: AppEnv,
    @Inject(OsmActivityService) private readonly activity: OsmActivityService,
    @Inject(OsmApiClient) private readonly osm: OsmApiClient,
  ) {}

  async onModuleInit(): Promise<void> {
    if (this.env.INSTANCE !== "osm_lat" || !this.env.REDIS_URL) {
      this.logger.log("Redis is not configured. OSM jobs run only when an editor starts them.");
      return;
    }
    const { Queue, Worker } = await import("bullmq");
    const connection = { url: this.env.REDIS_URL, maxRetriesPerRequest: null };
    const queue = new Queue("osm-activity", { connection });
    await queue.add(
      "nightly",
      {},
      { repeat: { pattern: this.env.OSM_JOB_CRON }, jobId: "osm-activity-nightly" },
    );
    const worker = new Worker(
      "osm-activity",
      async () => {
        await this.activity.syncLinked(this.osm);
      },
      { connection },
    );
    worker.on("failed", (job, error) => {
      this.logger.warn(`OSM job ${job?.id ?? ""} failed: ${error.message}`);
    });
    this.handles = [queue, worker];
    this.logger.log(`OSM activity job scheduled (${this.env.OSM_JOB_CRON}).`);
  }

  async onModuleDestroy(): Promise<void> {
    for (const handle of this.handles) {
      await handle.close().catch(() => undefined);
    }
  }
}
