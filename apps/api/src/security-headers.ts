import helmet from "helmet";

export function menuScriptOrigin(menuScriptUrl: string): string | null {
  const trimmed = menuScriptUrl.trim();
  if (!/^https?:\/\//.test(trimmed)) {
    return null;
  }
  try {
    return new URL(trimmed).origin;
  } catch {
    return null;
  }
}

export function securityHeaderOptions(menuScriptUrl = "") {
  const origin = menuScriptOrigin(menuScriptUrl);
  const directives: Record<string, Iterable<string>> = {
    "frame-ancestors": ["'none'"],
  };
  if (origin) {
    directives["script-src"] = ["'self'", origin];
    directives["connect-src"] = ["'self'", origin];
    directives["img-src"] = ["'self'", "data:", origin];
  }
  return {
    contentSecurityPolicy: {
      reportOnly: true,
      useDefaults: true,
      directives,
    },
    frameguard: { action: "deny" as const },
    noSniff: true,
    referrerPolicy: { policy: "strict-origin-when-cross-origin" as const },
    hsts: { maxAge: 15_552_000, includeSubDomains: true },
    crossOriginEmbedderPolicy: false,
  };
}

export function securityHeaders(menuScriptUrl = "") {
  return helmet(securityHeaderOptions(menuScriptUrl));
}
