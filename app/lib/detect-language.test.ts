import { describe, expect, it } from "vitest";

import { detectLanguage } from "./detect-language";

describe("detectLanguage", () => {
  it("recognises JSON objects and arrays", () => {
    expect(detectLanguage('{\n  "a": 1,\n  "b": [true, null]\n}\n')).toBe("JSON");
    expect(detectLanguage("  [1, 2, 3]  ")).toBe("JSON");
  });

  it("does not call broken JSON JSON", () => {
    expect(detectLanguage('{ "a": 1, }')).not.toBe("JSON");
  });

  it("recognises key=value and key: value files", () => {
    expect(detectLanguage("DB_HOST=localhost\nDB_PORT=5432\n")).toBe("Key = value");
    expect(detectLanguage("# comment\napp.name: demo\n")).toBe("Key = value");
  });

  it("falls back to plain text", () => {
    expect(detectLanguage("just-a-password-123")).toBe("Plain text");
    expect(detectLanguage("")).toBe("Plain text");
  });
});
