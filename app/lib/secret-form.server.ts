import type { SecretChanges } from "./keyvault.server";

// Reading and checking the edit form (secret-edit route). Pure, so it can be
// tested without Key Vault. The form only sends `value` when it was changed.

export type Field = "value" | "contentType" | "notBefore" | "expiresOn" | "tags";
export type FieldErrors = Partial<Record<Field, string>>;

export const MAX_VALUE_BYTES = 25 * 1024; // Key Vault's limit for a secret value
export const MAX_TAGS = 15;

/** `YYYY-MM-DDTHH:mm` from a datetime-local input, read as UTC. */
export function parseInputDate(raw: string): Date | null | "invalid" {
  if (raw === "") return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw)) return "invalid";
  const date = new Date(`${raw}:00Z`);
  return Number.isNaN(date.getTime()) ? "invalid" : date;
}

export function parseSecretForm(
  form: FormData,
): { ok: true; changes: SecretChanges } | { ok: false; fieldErrors: FieldErrors } {
  const text = (name: string) => String(form.get(name) ?? "");
  const errors: FieldErrors = {};

  const version = text("version");
  const value = form.has("value") ? text("value") : null;
  if (value !== null && value.length === 0) {
    errors.value = "A secret value cannot be empty.";
  } else if (value !== null && new TextEncoder().encode(value).length > MAX_VALUE_BYTES) {
    errors.value = "The value is larger than Key Vault allows (25 KB).";
  }

  const contentType = text("contentType").trim();
  if (contentType.length > 255) errors.contentType = "Use at most 255 characters.";

  const notBefore = parseInputDate(text("notBefore"));
  const expiresOn = parseInputDate(text("expiresOn"));
  if (notBefore === "invalid") errors.notBefore = "Enter a valid date and time.";
  if (expiresOn === "invalid") errors.expiresOn = "Enter a valid date and time.";
  if (notBefore instanceof Date && expiresOn instanceof Date && expiresOn <= notBefore) {
    errors.expiresOn = "The expiration date must be after the activation date.";
  }

  const keys = form.getAll("tagKey").map(String);
  const values = form.getAll("tagValue").map(String);
  const tags: Record<string, string> = {};
  for (const [i, rawKey] of keys.entries()) {
    const key = rawKey.trim();
    const tagValue = values[i] ?? "";
    if (key === "" && tagValue === "") continue; // empty row
    if (key === "") errors.tags = "Every tag needs a name.";
    else if (key in tags) errors.tags = `The tag "${key}" appears twice.`;
    else if (key.length > 512 || tagValue.length > 256) {
      errors.tags = "Tag names can have at most 512 characters, values at most 256.";
    } else tags[key] = tagValue;
  }
  if (Object.keys(tags).length > MAX_TAGS) errors.tags = `Use at most ${MAX_TAGS} tags.`;

  if (Object.keys(errors).length > 0 || notBefore === "invalid" || expiresOn === "invalid") {
    return { ok: false, fieldErrors: errors };
  }
  return {
    ok: true,
    changes: {
      version,
      value,
      contentType,
      enabled: form.get("enabled") === "on",
      notBefore,
      expiresOn,
      tags,
    },
  };
}
