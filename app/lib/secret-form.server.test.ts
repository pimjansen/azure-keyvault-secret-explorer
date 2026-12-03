import { describe, expect, it } from "vitest";

import { MAX_TAGS, MAX_VALUE_BYTES, parseInputDate, parseSecretForm } from "./secret-form.server";

function form(fields: Record<string, string | string[]>) {
  const f = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    for (const v of Array.isArray(value) ? value : [value]) f.append(name, v);
  }
  return f;
}

const base = { version: "abc123", contentType: "", notBefore: "", expiresOn: "" };

describe("parseInputDate", () => {
  it("reads datetime-local values as UTC", () => {
    expect(parseInputDate("2027-03-04T05:06")).toEqual(new Date("2027-03-04T05:06:00Z"));
  });

  it("treats empty as no date", () => {
    expect(parseInputDate("")).toBeNull();
  });

  it.each(["2027-03-04", "2027-13-01T00:00", "tomorrow", "2027-03-04T05:06:07"])(
    "refuses %j",
    (raw) => {
      expect(parseInputDate(raw)).toBe("invalid");
    },
  );
});

describe("parseSecretForm", () => {
  it("returns the changes for a valid form", () => {
    const result = parseSecretForm(
      form({
        ...base,
        value: "new value\n",
        contentType: "  application/json ",
        enabled: "on",
        expiresOn: "2027-01-01T00:00",
        tagKey: ["env", "  team ", ""],
        tagValue: ["dev", "platform", ""],
      }),
    );
    expect(result).toEqual({
      ok: true,
      changes: {
        version: "abc123",
        value: "new value\n",
        contentType: "application/json",
        enabled: true,
        notBefore: null,
        expiresOn: new Date("2027-01-01T00:00:00Z"),
        tags: { env: "dev", team: "platform" },
      },
    });
  });

  it("keeps the value null when the form did not send it (value unchanged)", () => {
    const result = parseSecretForm(form(base));
    expect(result.ok && result.changes.value).toBeNull();
    expect(result.ok && result.changes.enabled).toBe(false);
  });

  it("never trims or reformats the value", () => {
    const value = '  {"a":1}  \n\n';
    const result = parseSecretForm(form({ ...base, value }));
    expect(result.ok && result.changes.value).toBe(value);
  });

  it("refuses an empty value", () => {
    expect(parseSecretForm(form({ ...base, value: "" }))).toEqual({
      ok: false,
      fieldErrors: { value: "A secret value cannot be empty." },
    });
  });

  it("counts the value size in bytes, not characters", () => {
    const fits = "a".repeat(MAX_VALUE_BYTES);
    expect(parseSecretForm(form({ ...base, value: fits })).ok).toBe(true);
    // "é" is 2 bytes in UTF-8.
    const tooBig = "é".repeat(MAX_VALUE_BYTES / 2 + 1);
    expect(parseSecretForm(form({ ...base, value: tooBig }))).toMatchObject({
      ok: false,
      fieldErrors: { value: expect.stringMatching(/25 KB/) },
    });
  });

  it("limits the content type to 255 characters", () => {
    expect(parseSecretForm(form({ ...base, contentType: "x".repeat(256) }))).toMatchObject({
      ok: false,
      fieldErrors: { contentType: expect.any(String) },
    });
  });

  it("refuses invalid dates and an expiry before activation", () => {
    expect(parseSecretForm(form({ ...base, notBefore: "nope", expiresOn: "nope" }))).toMatchObject({
      ok: false,
      fieldErrors: { notBefore: expect.any(String), expiresOn: expect.any(String) },
    });
    expect(
      parseSecretForm(form({ ...base, notBefore: "2027-01-02T00:00", expiresOn: "2027-01-01T00:00" })),
    ).toMatchObject({ ok: false, fieldErrors: { expiresOn: expect.stringMatching(/after/) } });
    expect(
      parseSecretForm(form({ ...base, notBefore: "2027-01-01T00:00", expiresOn: "2027-01-01T00:00" })).ok,
    ).toBe(false);
  });

  it.each([
    ["a value without a name", { tagKey: [""], tagValue: ["x"] }, /needs a name/],
    ["a name used twice", { tagKey: ["a", " a"], tagValue: ["1", "2"] }, /twice/],
    ["a name that is too long", { tagKey: ["k".repeat(513)], tagValue: ["v"] }, /at most 512/],
    ["a value that is too long", { tagKey: ["k"], tagValue: ["v".repeat(257)] }, /at most 256/],
  ])("refuses tags with %s", (_, tags, message) => {
    expect(parseSecretForm(form({ ...base, ...tags }))).toMatchObject({
      ok: false,
      fieldErrors: { tags: expect.stringMatching(message) },
    });
  });

  it(`allows at most ${MAX_TAGS} tags`, () => {
    const keys = (n: number) => Array.from({ length: n }, (_, i) => `t${i}`);
    expect(parseSecretForm(form({ ...base, tagKey: keys(MAX_TAGS), tagValue: keys(MAX_TAGS) })).ok).toBe(true);
    expect(
      parseSecretForm(form({ ...base, tagKey: keys(MAX_TAGS + 1), tagValue: keys(MAX_TAGS + 1) })),
    ).toMatchObject({ ok: false, fieldErrors: { tags: expect.stringMatching(/at most 15/) } });
  });
});
