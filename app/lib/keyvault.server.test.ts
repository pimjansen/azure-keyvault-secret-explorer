import { readFile, stat } from "node:fs/promises";
import path from "node:path";

import type { SecretProperties } from "@azure/keyvault-secrets";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The Key Vault SDK is replaced by a fake client: no network, no sign-in needed.
const client = vi.hoisted(() => ({
  getSecret: vi.fn(),
  setSecret: vi.fn(),
  updateSecretProperties: vi.fn(),
  beginDeleteSecret: vi.fn(),
  listPropertiesOfSecretVersions: vi.fn(),
  listPropertiesOfSecrets: vi.fn(),
}));
vi.mock("@azure/keyvault-secrets", () => ({
  SecretClient: class {
    constructor() {
      return client;
    }
  },
}));

import { SignInRequiredError } from "./auth.server";
import { SIGN_IN_EXPIRED, SIGN_IN_REQUIRED } from "./sign-in";
import {
  CACHE_DIR,
  type SecretChanges,
  deleteSecret,
  describeError,
  getVault,
  readSecretDetail,
  refreshVault,
  saveSecret,
  snapshotInfo,
} from "./keyvault.server";

const EXPIRES = new Date("2027-01-01T10:30:45Z"); // seconds the form cannot show

function props(overrides: Partial<SecretProperties> = {}): SecretProperties {
  return {
    name: "app-config",
    vaultUrl: "https://test-vault.vault.azure.net",
    version: "v1",
    enabled: true,
    contentType: "text/plain",
    tags: { env: "dev" },
    expiresOn: EXPIRES,
    createdOn: new Date("2026-01-01T00:00:00Z"),
    updatedOn: new Date("2026-02-01T00:00:00Z"),
    ...overrides,
  };
}

function current(value: string, overrides: Partial<SecretProperties> = {}) {
  client.getSecret.mockResolvedValue({ name: "app-config", value, properties: props(overrides) });
}

function asyncIterable<T>(items: T[]) {
  return (async function* () {
    yield* items;
  })();
}

function pages(...list: (SecretProperties[] | Error)[]) {
  return {
    byPage: () =>
      (async function* () {
        for (const page of list) {
          if (page instanceof Error) throw page;
          yield page;
        }
      })(),
  };
}

/** What the edit form posts when the user changed nothing. */
const untouched: SecretChanges = {
  version: "v1",
  value: null,
  contentType: "text/plain",
  enabled: true,
  notBefore: null,
  expiresOn: new Date("2027-01-01T10:30:00Z"), // minute precision
  tags: { env: "dev" },
};

const noWrites = () => {
  expect(client.setSecret).not.toHaveBeenCalled();
  expect(client.updateSecretProperties).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  client.setSecret.mockResolvedValue({ name: "app-config", properties: props({ version: "v2" }) });
  client.updateSecretProperties.mockImplementation(async (_n, version, options) =>
    props({ version, ...options }),
  );
});

describe("saveSecret", () => {
  it("writes nothing when nothing changed", async () => {
    current("old");
    expect(await saveSecret("test-vault", "app-config", untouched)).toEqual({
      ok: true,
      version: "v1",
      newVersion: false,
      unchanged: true,
    });
    noWrites();
  });

  it("refuses with 409 when someone saved a newer version in the meantime", async () => {
    current("old", { version: "v9" });
    expect(await saveSecret("test-vault", "app-config", untouched)).toMatchObject({
      ok: false,
      status: 409,
    });
    noWrites();
  });

  it("refuses certificate-backed secrets", async () => {
    current("old", { managed: true });
    expect(await saveSecret("test-vault", "app-config", { ...untouched, value: "new" })).toMatchObject({
      ok: false,
      status: 400,
    });
    noWrites();
  });

  it("creates a new version with all properties when the value changed", async () => {
    current("old");
    const result = await saveSecret("test-vault", "app-config", { ...untouched, value: "new" });
    expect(result).toEqual({ ok: true, version: "v2", newVersion: true, unchanged: false });
    expect(client.setSecret).toHaveBeenCalledWith("app-config", "new", {
      contentType: "text/plain",
      enabled: true,
      notBefore: undefined,
      expiresOn: EXPIRES, // same minute: the exact stored date is kept
      tags: { env: "dev" },
    });
    expect(client.updateSecretProperties).not.toHaveBeenCalled();
  });

  it("updates the current version in place when only properties changed", async () => {
    current("old");
    const result = await saveSecret("test-vault", "app-config", {
      ...untouched,
      contentType: "application/json",
      tags: { env: "dev", team: "a" },
    });
    expect(result).toMatchObject({ ok: true, version: "v1", newVersion: false, unchanged: false });
    expect(client.updateSecretProperties).toHaveBeenCalledWith(
      "app-config",
      "v1",
      expect.objectContaining({
        contentType: "application/json",
        expiresOn: EXPIRES,
        tags: { env: "dev", team: "a" },
      }),
    );
    expect(client.setSecret).not.toHaveBeenCalled();
  });

  it('clears the content type by sending ""', async () => {
    current("old");
    await saveSecret("test-vault", "app-config", { ...untouched, contentType: "" });
    expect(client.updateSecretProperties).toHaveBeenCalledWith(
      "app-config",
      "v1",
      expect.objectContaining({ contentType: "" }),
    );
  });

  it("sends a date that moved to another minute", async () => {
    current("old");
    const later = new Date("2027-06-01T08:00:00Z");
    await saveSecret("test-vault", "app-config", { ...untouched, expiresOn: later });
    expect(client.updateSecretProperties).toHaveBeenCalledWith(
      "app-config",
      "v1",
      expect.objectContaining({ expiresOn: later }),
    );
  });

  it("creates a new version with the same value when a date is cleared", async () => {
    current("old");
    const result = await saveSecret("test-vault", "app-config", { ...untouched, expiresOn: null });
    expect(result).toMatchObject({ ok: true, newVersion: true });
    expect(client.setSecret).toHaveBeenCalledWith(
      "app-config",
      "old",
      expect.objectContaining({ expiresOn: undefined }),
    );
  });

  describe("disabled secrets (Key Vault does not return their value)", () => {
    beforeEach(() => {
      client.getSecret.mockRejectedValue({
        statusCode: 403,
        message: "Operation get is not allowed on a disabled secret.",
      });
      client.listPropertiesOfSecretVersions.mockImplementation(() =>
        asyncIterable([
          props({ version: "v0", enabled: false, createdOn: new Date("2025-01-01T00:00:00Z") }),
          props({ version: "v1", enabled: false }),
        ]),
      );
    });

    it("updates the newest version's properties, e.g. to enable it", async () => {
      const result = await saveSecret("test-vault", "app-config", { ...untouched, enabled: true });
      expect(result).toMatchObject({ ok: true, newVersion: false });
      expect(client.updateSecretProperties).toHaveBeenCalledWith(
        "app-config",
        "v1",
        expect.objectContaining({ enabled: true }),
      );
    });

    it("refuses to clear a date, which would need the value", async () => {
      const result = await saveSecret("test-vault", "app-config", {
        ...untouched,
        enabled: false,
        expiresOn: null,
      });
      expect(result).toMatchObject({ ok: false, status: 400, message: expect.stringMatching(/Enable the secret first/) });
      noWrites();
    });

    it("reads the details without a value", async () => {
      const result = await readSecretDetail("test-vault", "app-config");
      expect(result).toMatchObject({ ok: true, secret: { version: "v1", enabled: false, value: null } });
    });
  });

  it("turns an Azure permission error into a 403 with a hint", async () => {
    current("old");
    client.updateSecretProperties.mockRejectedValue({ statusCode: 403, message: "Forbidden" });
    const result = await saveSecret("test-vault", "app-config", { ...untouched, enabled: false });
    expect(result).toMatchObject({ ok: false, status: 403, message: expect.stringMatching(/not allowed to change/) });
  });
});

describe("readSecretDetail", () => {
  it("never rejects: a missing secret comes back as a 404 result", async () => {
    client.getSecret.mockRejectedValue({ statusCode: 404 });
    expect(await readSecretDetail("test-vault", "gone")).toMatchObject({
      ok: false,
      status: 404,
      message: expect.stringMatching(/"gone" was not found/),
    });
  });
});

describe("listing, snapshots and delete", () => {
  const LEAK = "SECRET-VALUE-MUST-NOT-BE-SAVED";
  // Some pages are empty: Key Vault also pages through soft-deleted secrets.
  const listed = () =>
    pages(
      [],
      [props({ name: "bravo" })],
      [],
      // `value` is not part of SecretProperties; added to prove it is never stored.
      [{ ...props({ name: "alpha" }), value: LEAK } as SecretProperties, props({ name: "charlie" })],
    );

  it("lists in the background, then saves a sorted snapshot without values", async () => {
    client.listPropertiesOfSecrets.mockReturnValue(listed());
    const first = await getVault("list-vault");
    expect(first.snapshot).toBeNull();
    await first.listing!.waitBeyond(Infinity);
    expect(first.listing!.error).toBeNull();

    const file = path.join(CACHE_DIR, "list-vault.json");
    const text = await readFile(file, "utf8");
    expect(JSON.parse(text).items.map((s: { name: string }) => s.name)).toEqual([
      "alpha",
      "bravo",
      "charlie",
    ]);
    expect(text).not.toContain(LEAK);
    expect((await stat(file)).mode & 0o777).toBe(0o600);

    // Later visits use the snapshot and do not list again.
    const again = await getVault("List-Vault");
    expect(again.snapshot?.items).toHaveLength(3);
    expect(again.listing).toBeNull();
    expect(client.listPropertiesOfSecrets).toHaveBeenCalledTimes(1);
  });

  it("keeps the old snapshot when a refresh fails", async () => {
    client.listPropertiesOfSecrets.mockReturnValue(pages([props({ name: "delta" })], new Error("network")));
    refreshVault("list-vault");
    const { listing } = await getVault("list-vault");
    await listing!.waitBeyond(Infinity);
    expect(listing!.error).toBeInstanceOf(Error);
    expect(await snapshotInfo("list-vault")).toMatchObject({ count: 3 });
  });

  it("soft-deletes and removes the secret from the snapshot", async () => {
    client.beginDeleteSecret.mockResolvedValue({});
    expect(await deleteSecret("list-vault", "bravo")).toEqual({ ok: true });
    expect(client.beginDeleteSecret).toHaveBeenCalledWith("bravo");
    const { snapshot } = await getVault("list-vault");
    expect(snapshot!.items.map((s) => s.name)).toEqual(["alpha", "charlie"]);
  });

  it("counts an already deleted secret as deleted", async () => {
    client.beginDeleteSecret.mockRejectedValue({ statusCode: 404 });
    expect(await deleteSecret("list-vault", "already-gone")).toEqual({ ok: true });
  });

  it("reports a missing delete permission", async () => {
    client.beginDeleteSecret.mockRejectedValue({ statusCode: 403 });
    expect(await deleteSecret("list-vault", "alpha")).toMatchObject({
      ok: false,
      status: 403,
      message: expect.stringMatching(/not allowed to delete/),
    });
    expect(await snapshotInfo("list-vault")).toMatchObject({ count: 2 });
  });
});

describe("describeError", () => {
  const one = { vault: "v-1", secret: "s-1" };

  it("maps a missing or expired sign-in to 401", () => {
    expect(describeError(new SignInRequiredError(), "v-1")).toEqual({ status: 401, message: SIGN_IN_REQUIRED });
    expect(describeError(new SignInRequiredError(SIGN_IN_EXPIRED), one)).toEqual({
      status: 401,
      message: SIGN_IN_EXPIRED,
    });
  });

  it("gives a permission hint per operation", () => {
    expect(describeError({ statusCode: 403 }, "v-1").message).toMatch(/not allowed to list/);
    expect(describeError({ statusCode: 403 }, one).message).toMatch(/not allowed to read/);
    expect(describeError({ statusCode: 403 }, one, "save").message).toMatch(/Set permission/);
    expect(describeError({ statusCode: 403 }, one, "delete").message).toMatch(/Delete permission/);
  });

  it("maps an unknown vault host and 404s", () => {
    expect(describeError({ code: "ENOTFOUND" }, one)).toEqual({
      status: 404,
      message: 'Key Vault "v-1" was not found.',
    });
    expect(describeError({ statusCode: 404 }, one).message).toMatch(/Secret "s-1" was not found/);
    expect(describeError({ statusCode: 404 }, "v-1").message).toMatch(/Key Vault "v-1"/);
  });

  it("maps anything else to 502", () => {
    expect(describeError(new Error("boom"), one, "save")).toEqual({
      status: 502,
      message: 'Saving "s-1" in "v-1" failed.',
    });
  });
});
