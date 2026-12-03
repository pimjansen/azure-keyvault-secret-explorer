import { describe, expect, it } from "vitest";

import { isValidSecretName, isValidVaultName } from "./vault-name";

describe("isValidVaultName", () => {
  it.each(["abc", "my-vault-01", "A1b", "a".repeat(24), "Kv-Test-Dev"])("accepts %s", (name) => {
    expect(isValidVaultName(name)).toBe(true);
  });

  it.each([
    ["too short", "ab"],
    ["too long", "a".repeat(25)],
    ["starts with a digit", "1vault"],
    ["starts with a hyphen", "-vault"],
    ["ends with a hyphen", "vault-"],
    ["two hyphens in a row", "my--vault"],
    ["a dot (other host)", "evil.example"],
    ["a slash", "vault/x"],
    ["an underscore (the recent-vaults file)", "_recent"],
    ["empty", ""],
  ])("refuses a name with %s", (_, name) => {
    expect(isValidVaultName(name)).toBe(false);
  });
});

describe("isValidSecretName", () => {
  it.each(["a", "my-secret", "ABC-123", "x".repeat(127)])("accepts %s", (name) => {
    expect(isValidSecretName(name)).toBe(true);
  });

  it.each(["", "x".repeat(128), "with_underscore", "with space", "dot.ted", "../etc"])(
    "refuses %j",
    (name) => {
      expect(isValidSecretName(name)).toBe(false);
    },
  );
});
