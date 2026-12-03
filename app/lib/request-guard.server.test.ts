import { afterEach, describe, expect, it, vi } from "vitest";

import { rejectReason } from "./request-guard.server";

function request(method: string, headers: Record<string, string>) {
  // `Request` cannot set Host itself, so pass headers through a plain object.
  return { method, headers: new Headers(headers) } as unknown as Request;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("rejectReason: Host check (DNS rebinding)", () => {
  it.each(["localhost:4280", "127.0.0.1:3000", "[::1]:4280", "LOCALHOST"])("serves %s", (host) => {
    expect(rejectReason(request("GET", { host }))).toBeNull();
  });

  it("refuses other hosts", () => {
    expect(rejectReason(request("GET", { host: "attacker.example:4280" }))).toMatch(/not allowed/);
  });

  it("refuses requests without Host", () => {
    expect(rejectReason(request("GET", {}))).toMatch(/Missing Host/);
  });

  it("serves hosts from ALLOWED_HOSTS", () => {
    vi.stubEnv("ALLOWED_HOSTS", "kv.internal, other.local");
    expect(rejectReason(request("GET", { host: "kv.internal:8080" }))).toBeNull();
    expect(rejectReason(request("GET", { host: "other.local" }))).toBeNull();
  });
});

describe("rejectReason: Origin check (CSRF)", () => {
  const host = "localhost:4280";

  it("allows same-origin form posts", () => {
    expect(
      rejectReason(
        request("POST", { host, origin: "http://localhost:4280", "sec-fetch-site": "same-origin" }),
      ),
    ).toBeNull();
  });

  it("allows posts without Origin or Sec-Fetch-Site (curl, old browsers)", () => {
    expect(rejectReason(request("POST", { host }))).toBeNull();
  });

  it("refuses cross-site posts", () => {
    expect(rejectReason(request("POST", { host, "sec-fetch-site": "cross-site" }))).toMatch(
      /Cross-site/,
    );
    expect(rejectReason(request("POST", { host, "sec-fetch-site": "same-site" }))).toMatch(
      /Cross-site/,
    );
  });

  it("refuses posts from another origin, port or a null origin", () => {
    expect(rejectReason(request("POST", { host, origin: "https://attacker.example" }))).toMatch(
      /other origins/,
    );
    expect(rejectReason(request("POST", { host, origin: "http://localhost:9999" }))).toMatch(
      /other origins/,
    );
    expect(rejectReason(request("POST", { host, origin: "null" }))).toMatch(/other origins/);
  });

  it("does not apply to GET (links from other sites still open the app)", () => {
    expect(
      rejectReason(request("GET", { host, origin: "https://elsewhere.example", "sec-fetch-site": "cross-site" })),
    ).toBeNull();
  });
});
