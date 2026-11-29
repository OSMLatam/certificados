import { Body, Controller, Get, Header, HttpCode, Inject, Post, Req, UseGuards } from "@nestjs/common";
import type { AppEnv } from "../config/env";
import { ENV } from "../config/env.token";
import { validationFailed } from "../common/http";
import { assertTurnstile } from "../osm/turnstile";
import { SearchService } from "./search.service";
import { parseSearchQuery } from "./search-query";
import { searchPage } from "./search-page";
import { SearchThrottleGuard } from "./search-throttle.guard";
import { chromeFromEnv } from "./public-chrome-env";

@Controller("public")
@UseGuards(SearchThrottleGuard)
export class SearchController {
  constructor(
    @Inject(ENV) private readonly env: AppEnv,
    @Inject(SearchService) private readonly search: SearchService,
  ) {}

  @Post("search")
  @HttpCode(200)
  async find(@Req() request: { ip?: string }, @Body() body: unknown) {
    const token = body && typeof body === "object" ? (body as { turnstileToken?: unknown }).turnstileToken : undefined;
    await assertTurnstile(this.env, token, request.ip ?? null);
    const parsed = parseSearchQuery(withoutTurnstile(body));
    if (!parsed.ok) {
      throw validationFailed(parsed.details);
    }
    return this.search.search(parsed.query);
  }
}

function withoutTurnstile(body: unknown): unknown {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return body;
  }
  const { turnstileToken: _ignored, ...rest } = body as { turnstileToken?: unknown };
  void _ignored;
  return rest;
}

@Controller()
export class SearchPageController {
  constructor(
    @Inject(ENV) private readonly env: AppEnv,
    @Inject(SearchService) private readonly search: SearchService,
  ) {}

  @Get()
  @Header("Content-Type", "text/html; charset=utf-8")
  @Header("X-Robots-Tag", "noai, noimageai")
  async home(): Promise<string> {
    const countries = await this.search.identityCatalog();
    return searchPage(chromeFromEnv(this.env), this.env.TURNSTILE_SITE_KEY, countries);
  }
}
