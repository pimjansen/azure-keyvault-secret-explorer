import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@azure/identity", () => ({ DefaultAzureCredential: class {} }));

import { CACHE_DIR } from "./keyvault.server";
import { listRecentVaults, recordRecentVault, removeRecentVault } from "./recent-vaults.server";

const FILE = path.join(CACHE_DIR, "_recent.json");
const names = async () => (await listRecentVaults()).map((v) => v.name);

beforeEach(async () => {
  await rm(FILE, { force: true });
});

describe("recent vaults", () => {
  it("lists the newest first and moves a reopened vault to the top", async () => {
    await recordRecentVault("vault-a");
    await recordRecentVault("vault-b");
    await recordRecentVault("Vault-A");
    expect(await names()).toEqual(["vault-a", "vault-b"]);
  });

  it("keeps at most 10", async () => {
    for (let i = 0; i < 12; i++) await recordRecentVault(`vault-${i}`);
    const list = await names();
    expect(list).toHaveLength(10);
    expect(list[0]).toBe("vault-11");
    expect(list).not.toContain("vault-0");
  });

  it("loses nothing when several are recorded at once", async () => {
    await Promise.all(["one-1", "two-2", "three-3", "four-4"].map((n) => recordRecentVault(n)));
    expect((await names()).sort()).toEqual(["four-4", "one-1", "three-3", "two-2"]);
  });

  it("removes a vault from the list", async () => {
    await recordRecentVault("vault-a");
    await recordRecentVault("vault-b");
    await removeRecentVault("VAULT-A");
    expect(await names()).toEqual(["vault-b"]);
  });

  it("writes the file readable by the owner only", async () => {
    await recordRecentVault("vault-a");
    expect((await stat(FILE)).mode & 0o777).toBe(0o600);
  });

  it("ignores invalid names in the file", async () => {
    await mkdir(CACHE_DIR, { recursive: true });
    await writeFile(
      FILE,
      JSON.stringify({
        version: 1,
        vaults: [{ name: "good-one", openedAt: 1 }, { name: "../etc", openedAt: 2 }, { name: 42 }],
      }),
    );
    expect(await names()).toEqual(["good-one"]);
  });

  it("adds the secret count and fetch time of a saved list", async () => {
    await mkdir(CACHE_DIR, { recursive: true });
    await writeFile(
      path.join(CACHE_DIR, "cached-vault.json"),
      JSON.stringify({ version: 1, vault: "cached-vault", completedAt: 1234, items: [{ name: "a" }, { name: "b" }] }),
    );
    await recordRecentVault("cached-vault");
    await recordRecentVault("never-listed");
    expect(await listRecentVaults()).toMatchObject([
      { name: "never-listed", secretCount: null, fetchedAt: null },
      { name: "cached-vault", secretCount: 2, fetchedAt: 1234 },
    ]);
    expect(JSON.parse(await readFile(FILE, "utf8")).vaults).toHaveLength(2);
  });
});
