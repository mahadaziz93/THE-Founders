const REDACTED_KEYS = [
  "password",
  "token",
  "secret",
  "authorization",
  "cookie",
  "service_role",
  "apikey",
  "api_key",
  "access_token",
  "refresh_token",
  "credit_card",
  "ssn",
];

function shouldRedactKey(key: string): boolean {
  const lower = key.toLowerCase();
  return REDACTED_KEYS.some((sensitive) => lower.includes(sensitive));
}

function maskEmail(value: string): string {
  const [local, domain] = value.split("@");
  if (!local || !domain) return "[REDACTED_EMAIL]";
  const visible = local.slice(0, 2);
  return `${visible}***@${domain}`;
}

export function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 5) return "[TRUNCATED]";
  if (value === null || value === undefined) return value;

  if (typeof value === "string") {
    if (value.includes("@") && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      return maskEmail(value);
    }
    if (/^eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+$/.test(value)) {
      return "[REDACTED_JWT]";
    }
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, depth + 1));
  }

  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (shouldRedactKey(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = redactValue(val, depth + 1);
      }
    }
    return out;
  }

  return value;
}

type LogLevel = "info" | "warn" | "error";

function emit(
  level: LogLevel,
  event: string,
  meta?: Record<string, unknown>
): void {
  const payload = {
    ts: new Date().toISOString(),
    level,
    event,
    ...(meta ? { meta: redactValue(meta) } : {}),
  };

  const line = JSON.stringify(payload);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.info(line);
  }
}

export const logger = {
  info: (event: string, meta?: Record<string, unknown>) =>
    emit("info", event, meta),
  warn: (event: string, meta?: Record<string, unknown>) =>
    emit("warn", event, meta),
  error: (event: string, meta?: Record<string, unknown>) =>
    emit("error", event, meta),
};
