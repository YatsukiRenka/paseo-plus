export const REDACTED = "[REDACTED]";

const SENSITIVE_FIELD = /^(api[-_]?key|api[-_]?token|secret|blob|token|password|authorization|x-api-key|x-goog-api-key)$/i;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function redactText(text: string, secrets: readonly string[]): string {
  let result = text;
  const known = [...new Set(secrets.filter((secret) => secret.length > 0))].sort(
    (a, b) => b.length - a.length,
  );
  for (const secret of known) {
    result = result.replace(new RegExp(escapeRegExp(secret), "g"), REDACTED);
  }
  result = result.replace(/sk-[A-Za-z0-9_-]{16,}/g, REDACTED);
  result = result.replace(/AIza[0-9A-Za-z_-]{30,}/g, REDACTED);
  result = result.replace(/Bearer\s+\S+/gi, REDACTED);
  return result;
}

function stripValue(value: unknown, secrets: readonly string[]): unknown {
  if (typeof value === "string") return redactText(value, secrets);
  if (Array.isArray(value)) return value.map((item) => stripValue(item, secrets));
  if (value !== null && typeof value === "object") {
    const source = value as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(source)) {
      result[key] = SENSITIVE_FIELD.test(key) ? REDACTED : stripValue(item, secrets);
    }
    return result;
  }
  return value;
}

export function stripSecrets<T>(value: T, secrets: readonly string[] = []): T {
  return stripValue(value, secrets) as T;
}
