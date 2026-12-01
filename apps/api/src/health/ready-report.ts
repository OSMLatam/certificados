export type CheckState = "up" | "down" | "not_configured";

export type ReadyChecks = {
  database: CheckState;
  storage: CheckState;
  redis: CheckState;
  smtp: CheckState;
  osm_api: CheckState;
  osm_job: CheckState;
  turnstile: CheckState;
};

const OPTIONAL = ["smtp", "osm_api", "redis", "osm_job"] as const;

export function readyReport(checks: ReadyChecks): { status: "ok" | "error"; degraded: boolean; checks: ReadyChecks } {
  const essentialUp = checks.database === "up" && checks.storage === "up";
  return {
    status: essentialUp ? "ok" : "error",
    degraded: OPTIONAL.some((name) => checks[name] === "down"),
    checks,
  };
}

export function turnstileState(siteKey: string, secretKey: string): CheckState {
  return siteKey.trim() && secretKey.trim() ? "up" : "not_configured";
}

export function osmJobState(runs: unknown[]): CheckState {
  if (runs.length === 0) {
    return "down";
  }
  const failed = runs.some((row) => {
    const metadata = row && typeof row === "object" ? (row as { ok?: unknown; failed?: unknown }) : {};
    return metadata.ok === false || (typeof metadata.failed === "number" && metadata.failed > 0);
  });
  return failed ? "down" : "up";
}

export function withTimeout<T>(run: () => Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    run().then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error("failed"));
      },
    );
  });
}

export async function probe(configured: boolean, run: () => Promise<unknown>, timeoutMs = 2000): Promise<CheckState> {
  if (!configured) {
    return "not_configured";
  }
  try {
    await withTimeout(run, timeoutMs);
    return "up";
  } catch {
    return "down";
  }
}

export class CheckCache {
  private slot: { at: number; state: CheckState } | null = null;
  private pending: Promise<CheckState> | null = null;

  constructor(
    private readonly ttlMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  read(load: () => Promise<CheckState>): Promise<CheckState> {
    if (this.slot && this.now() - this.slot.at < this.ttlMs) {
      return Promise.resolve(this.slot.state);
    }
    if (this.pending) {
      return this.pending;
    }
    const pending = load()
      .then((state) => {
        this.slot = { at: this.now(), state };
        return state;
      })
      .finally(() => {
        if (this.pending === pending) {
          this.pending = null;
        }
      });
    this.pending = pending;
    return pending;
  }
}

/** A short reuse window so a burst of /ready and /status shares one real check. */
export class ReportCache<T> {
  private slot: { at: number; value: T } | null = null;
  private pending: Promise<{ value: T; checkedAt: number }> | null = null;

  constructor(
    private readonly ttlMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  read(load: () => Promise<T>): Promise<{ value: T; checkedAt: number }> {
    if (this.slot && this.now() - this.slot.at < this.ttlMs) {
      return Promise.resolve({ value: this.slot.value, checkedAt: this.slot.at });
    }
    if (this.pending) {
      return this.pending;
    }
    const pending = load()
      .then((value) => {
        const checkedAt = this.now();
        this.slot = { at: checkedAt, value };
        return { value, checkedAt };
      })
      .finally(() => {
        if (this.pending === pending) {
          this.pending = null;
        }
      });
    this.pending = pending;
    return pending;
  }
}
