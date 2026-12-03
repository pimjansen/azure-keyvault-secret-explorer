import { readFile, rename, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";

import { CACHE_DIR, snapshotInfo } from "./keyvault.server";
import { isValidVaultName } from "./vault-name";

// Recently opened vaults, newest first, kept next to the secret-list cache so
// they survive restarts (and a Docker volume) the same way. Vault names cannot
// start with "_", so this file never collides with a vault's cache file.
const FILE = path.join(CACHE_DIR, "_recent.json");
const MAX_RECENT = 10;

type Entry = { name: string; openedAt: number };

export type RecentVault = Entry & {
  /** From the vault's saved list, when there is one. */
  secretCount: number | null;
  fetchedAt: number | null;
};

async function read(): Promise<Entry[]> {
  try {
    const data = JSON.parse(await readFile(FILE, "utf8"));
    return Array.isArray(data?.vaults)
      ? data.vaults.filter(
          (e: Entry) => typeof e?.name === "string" && isValidVaultName(e.name),
        )
      : [];
  } catch {
    return []; // no file yet, or unreadable
  }
}

// Writes are serialised so two quick updates cannot overwrite each other.
let queue: Promise<unknown> = Promise.resolve();
function update(change: (entries: Entry[]) => Entry[]): Promise<void> {
  const next = queue.then(async () => {
    const entries = change(await read()).slice(0, MAX_RECENT);
    await mkdir(CACHE_DIR, { recursive: true, mode: 0o700 });
    const tmp = `${FILE}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify({ version: 1, vaults: entries }), { mode: 0o600 });
    await rename(tmp, FILE);
  });
  queue = next.catch((error) =>
    console.error("Could not update the recent vaults", error),
  );
  return queue as Promise<void>;
}

/** Moves (or adds) a vault to the top of the recent list. */
export function recordRecentVault(vaultName: string): Promise<void> {
  const name = vaultName.toLowerCase();
  return update((entries) => [
    { name, openedAt: Date.now() },
    ...entries.filter((e) => e.name !== name),
  ]);
}

export function removeRecentVault(vaultName: string): Promise<void> {
  const name = vaultName.toLowerCase();
  return update((entries) => entries.filter((e) => e.name !== name));
}

export async function listRecentVaults(): Promise<RecentVault[]> {
  const entries = await read();
  return Promise.all(
    entries.map(async (e) => {
      const info = await snapshotInfo(e.name);
      return {
        ...e,
        secretCount: info?.count ?? null,
        fetchedAt: info?.completedAt ?? null,
      };
    }),
  );
}
