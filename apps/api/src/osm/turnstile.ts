import type { AppEnv } from "../config/env";
import { validationFailed } from "../common/http";

type TurnstileEnv = Pick<AppEnv, "TURNSTILE_SITE_KEY" | "TURNSTILE_SECRET_KEY">;

export function turnstileEnabled(env: TurnstileEnv): boolean {
  return env.TURNSTILE_SITE_KEY.trim() !== "" && env.TURNSTILE_SECRET_KEY.trim() !== "";
}

export async function assertTurnstile(
  env: TurnstileEnv,
  token: unknown,
  ip: string | null,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  if (!turnstileEnabled(env)) {
    return;
  }
  if (typeof token !== "string" || token.trim() === "") {
    throw validationFailed([{ field: "turnstile", message: "Confirma que no eres un robot." }]);
  }
  const body = new URLSearchParams({ secret: env.TURNSTILE_SECRET_KEY, response: token });
  if (ip) {
    body.set("remoteip", ip);
  }
  const response = await fetchImpl("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    body,
  });
  const json = (await response.json().catch(() => null)) as { success?: boolean } | null;
  if (!json?.success) {
    throw validationFailed([{ field: "turnstile", message: "No se pudo comprobar que no eres un robot." }]);
  }
}

export function turnstileWidget(siteKey: string): { markup: string; script: string } {
  if (!siteKey.trim()) {
    return { markup: "", script: "" };
  }
  return {
    markup: `<div class="cf-turnstile" data-sitekey="${escapeAttr(siteKey)}"></div>`,
    script: `<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>`,
  };
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}
