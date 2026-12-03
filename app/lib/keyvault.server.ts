import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

import { DefaultAzureCredential } from "@azure/identity";
import { SecretClient, type SecretProperties } from "@azure/keyvault-secrets";
import { data } from "react-router";

import { isValidSecretName, isValidVaultName } from "./vault-name";

// Locally this resolves to the `az login` session; deployed, to a managed
// identity or the AZURE_* environment variables of a service principal.
const credential = new DefaultAzureCredential();

const clients = new Map<string, SecretClient>();

function secretClient(vault: string): SecretClient {
  let client = clients.get(vault);
  if (!client) {
    client = new SecretClient(`https://${vault}.vault.azure.net`, credential);
    clients.set(vault, client);
  }
  return client;
}

/** Secret metadata as stored and sent to the browser. Never the secret value. */
export type SecretSummary = {
  name: string;
  enabled: boolean;
  contentType: string | null;
  managed: boolean;
  createdOn: string | null;
  updatedOn: string | null;
  expiresOn: string | null;
  tags: Record<string, string>;
};

function toSummary(p: SecretProperties): SecretSummary {
  return {
    name: p.name,
    enabled: p.enabled ?? true,
    contentType: p.contentType ?? null,
    managed: p.managed ?? false,
    createdOn: p.createdOn?.toISOString() ?? null,
    updatedOn: p.updatedOn?.toISOString() ?? null,
    expiresOn: p.expiresOn?.toISOString() ?? null,
    tags: p.tags ?? {},
  };
}

// ---------------------------------------------------------------------------
// Snapshots: the last complete listing of a vault, kept in memory and on disk
// until someone refreshes it. Listing a vault can take tens of seconds (Key
// Vault pages through soft-deleted secrets too), so it never expires by itself.
// ---------------------------------------------------------------------------

export type Snapshot = { completedAt: number; items: SecretSummary[] };

export const CACHE_DIR = path.resolve(
  process.env.KEYVAULT_CACHE_DIR ?? ".cache/keyvault",
);
const SNAPSHOT_VERSION = 1;

const snapshots = new Map<string, Snapshot | null>();

// The vault name has passed isValidVaultName (letters, digits, hyphens), so it
// is safe as a file name.
function snapshotFile(vault: string) {
  return path.join(CACHE_DIR, `${vault}.json`);
}

async function loadSnapshot(vault: string): Promise<Snapshot | null> {
  if (snapshots.has(vault)) return snapshots.get(vault)!;
  let snapshot: Snapshot | null = null;
  try {
    const file = JSON.parse(await readFile(snapshotFile(vault), "utf8"));
    if (file?.version === SNAPSHOT_VERSION && Array.isArray(file.items)) {
      snapshot = { completedAt: file.completedAt, items: file.items };
    }
  } catch {
    // No file yet, or unreadable: treat as not cached.
  }
  snapshots.set(vault, snapshot);
  return snapshot;
}

/** Secret count and fetch time of a vault's saved list, if there is one. */
export async function snapshotInfo(
  vaultName: string,
): Promise<{ count: number; completedAt: number } | null> {
  if (!isValidVaultName(vaultName)) return null;
  const snapshot = await loadSnapshot(vaultName.toLowerCase());
  return snapshot ? { count: snapshot.items.length, completedAt: snapshot.completedAt } : null;
}

async function saveSnapshot(vault: string, snapshot: Snapshot) {
  snapshots.set(vault, snapshot);
  try {
    await mkdir(CACHE_DIR, { recursive: true, mode: 0o700 });
    const file = snapshotFile(vault);
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(
      tmp,
      JSON.stringify({ version: SNAPSHOT_VERSION, vault, ...snapshot }),
      { mode: 0o600 },
    );
    await rename(tmp, file); // atomic: readers never see half a file
  } catch (error) {
    console.error(`Could not write the secret list cache for ${vault}`, error);
  }
}

// ---------------------------------------------------------------------------
// Listings: one background run per vault that fills page by page. It runs to
// completion even if the request that started it goes away, is shared by
// concurrent requests, and on success replaces the vault's snapshot.
// ---------------------------------------------------------------------------

export class SecretListing {
  readonly items: SecretSummary[] = [];
  done = false;
  error: unknown = null;
  completedAt: number | null = null;
  private wake: () => void = () => {};
  private changed = this.nextChange();

  constructor(readonly vault: string) {
    void this.run();
  }

  private nextChange() {
    return new Promise<void>((resolve) => (this.wake = resolve));
  }

  private notify() {
    const wake = this.wake;
    this.changed = this.nextChange();
    wake();
  }

  private async run() {
    try {
      const pages = secretClient(this.vault).listPropertiesOfSecrets().byPage();
      for await (const page of pages) {
        if (page.length === 0) continue;
        this.items.push(...page.map(toSummary));
        this.notify();
      }
      this.completedAt = Date.now();
      // Sort a copy: streams still read `items` by position.
      await saveSnapshot(this.vault, {
        completedAt: this.completedAt,
        items: [...this.items].sort((a, b) => a.name.localeCompare(b.name)),
      });
    } catch (error) {
      this.error = error; // the previous snapshot, if any, stays
    } finally {
      listings.delete(this.vault);
      this.done = true;
      this.notify();
    }
  }

  /** Resolves once there are more than `count` items, or the listing ended. */
  async waitBeyond(count: number): Promise<void> {
    while (!this.done && this.items.length <= count) await this.changed;
  }
}

const listings = new Map<string, SecretListing>();

function validVault(vaultName: string): string {
  if (!isValidVaultName(vaultName)) {
    throw data(`"${vaultName}" is not a valid Key Vault name.`, { status: 400 });
  }
  return vaultName.toLowerCase();
}

/**
 * The vault's saved snapshot and its running listing, if any. With no
 * snapshot and nothing running, starts the first listing.
 */
export async function getVault(vaultName: string): Promise<{
  snapshot: Snapshot | null;
  listing: SecretListing | null;
}> {
  const vault = validVault(vaultName);
  const snapshot = await loadSnapshot(vault);
  let listing = listings.get(vault) ?? null;
  if (!snapshot && !listing) {
    listing = new SecretListing(vault);
    listings.set(vault, listing);
  }
  return { snapshot, listing };
}

/** Starts a new listing of the vault unless one is already running. */
export function refreshVault(vaultName: string): void {
  const vault = validVault(vaultName);
  if (!listings.has(vault)) listings.set(vault, new SecretListing(vault));
}

// ---------------------------------------------------------------------------
// One secret, for the edit page. Read fresh every time and never cached: this
// is the only place a secret value leaves the server.
// ---------------------------------------------------------------------------

export type SecretDetail = SecretSummary & {
  version: string | null;
  notBefore: string | null;
  /** Null when the secret is disabled: Key Vault refuses to return the value. */
  value: string | null;
};

export type SecretResult =
  | { ok: true; secret: SecretDetail }
  | { ok: false; status: number; message: string };

/** Throws a 400 response when the vault or secret name is invalid. */
export function checkSecretTarget(vaultName: string, secretName: string): void {
  validVault(vaultName);
  if (!isValidSecretName(secretName)) {
    throw data(`"${secretName}" is not a valid secret name.`, { status: 400 });
  }
}

/** The current version of a secret: its properties, and its value unless disabled. */
async function readCurrent(
  client: SecretClient,
  secretName: string,
): Promise<{ properties: SecretProperties; value: string | null }> {
  try {
    const secret = await client.getSecret(secretName);
    return { properties: secret.properties, value: secret.value ?? "" };
  } catch (error) {
    if (!isDisabledSecret(error)) throw error;
  }
  // Disabled: the value cannot be read, but the properties of the current
  // (newest) version can.
  let newest: SecretProperties | null = null;
  for await (const p of client.listPropertiesOfSecretVersions(secretName)) {
    if (!newest || (p.createdOn ?? 0) > (newest.createdOn ?? 0)) newest = p;
  }
  if (!newest) throw { statusCode: 404 };
  return { properties: newest, value: null };
}

/**
 * Reads one secret with its value. Never rejects: failures come back as
 * `{ ok: false }`, so the result can be streamed to the browser after the
 * page has already rendered. Call checkSecretTarget first.
 */
export async function readSecretDetail(
  vaultName: string,
  secretName: string,
): Promise<SecretResult> {
  try {
    const { properties, value } = await readCurrent(
      secretClient(vaultName.toLowerCase()),
      secretName,
    );
    return { ok: true, secret: detail(properties, value) };
  } catch (error) {
    return {
      ok: false,
      ...describeError(error, { vault: vaultName, secret: secretName }),
    };
  }
}

// ---------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------

export type SecretChanges = {
  /** The version the user edited; saving is refused if it is no longer current. */
  version: string;
  /** New value, or null when the value was not changed. */
  value: string | null;
  contentType: string;
  enabled: boolean;
  /** Minute precision (the form has no seconds). */
  notBefore: Date | null;
  expiresOn: Date | null;
  tags: Record<string, string>;
};

export type SaveResult =
  | { ok: true; version: string; newVersion: boolean; unchanged: boolean }
  | { ok: false; status: number; message: string };

const sameMinute = (a: Date | undefined, b: Date | null) =>
  (a === undefined && b === null) ||
  (a !== undefined && b !== null && Math.floor(a.getTime() / 60_000) === Math.floor(b.getTime() / 60_000));

const sameTags = (a: Record<string, string>, b: Record<string, string>) =>
  JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

/**
 * Saves edits to a secret, the way the Azure portal does:
 * - value changed: a new version with the value and all properties;
 * - a date cleared: also a new version, with the same value (the SDK cannot
 *   remove a date from an existing version: undefined is simply not sent);
 * - otherwise: the properties of the current version are updated in place.
 * Dates the user did not change keep their exact (second-precision) value.
 * Refuses when the secret changed since it was opened (409), when it is
 * certificate-backed, or when nothing changed (no write at all).
 * Never rejects. Call checkSecretTarget first.
 */
export async function saveSecret(
  vaultName: string,
  secretName: string,
  changes: SecretChanges,
): Promise<SaveResult> {
  const vault = vaultName.toLowerCase();
  const client = secretClient(vault);
  const target = { vault: vaultName, secret: secretName };
  const fail = (status: number, message: string): SaveResult => ({ ok: false, status, message });

  try {
    const current = await readCurrent(client, secretName);
    const p = current.properties;

    if (p.managed) {
      return fail(400, "This secret belongs to a certificate. Change the certificate instead.");
    }
    if (p.version !== changes.version) {
      return fail(
        409,
        "This secret was changed by someone else after you opened it. Reload the page to see the latest version; your edits were not saved.",
      );
    }

    // Keep the exact stored date when the user left it at the same minute.
    const notBefore = sameMinute(p.notBefore, changes.notBefore) ? (p.notBefore ?? null) : changes.notBefore;
    const expiresOn = sameMinute(p.expiresOn, changes.expiresOn) ? (p.expiresOn ?? null) : changes.expiresOn;

    const valueChanged = changes.value !== null && changes.value !== current.value;
    const dateCleared =
      (p.notBefore !== undefined && notBefore === null) ||
      (p.expiresOn !== undefined && expiresOn === null);
    const propertiesChanged =
      (p.contentType ?? "") !== changes.contentType ||
      (p.enabled ?? true) !== changes.enabled ||
      notBefore !== (p.notBefore ?? null) ||
      expiresOn !== (p.expiresOn ?? null) ||
      !sameTags(p.tags ?? {}, changes.tags);

    if (!valueChanged && !propertiesChanged) {
      return { ok: true, version: p.version ?? "", newVersion: false, unchanged: true };
    }

    const options = {
      contentType: changes.contentType || undefined,
      enabled: changes.enabled,
      notBefore: notBefore ?? undefined,
      expiresOn: expiresOn ?? undefined,
      tags: changes.tags,
    };

    let saved: SecretProperties;
    if (valueChanged || dateCleared) {
      const value = valueChanged ? changes.value! : current.value;
      if (value === null) {
        return fail(
          400,
          "Removing a date creates a new version, which needs the value, and Key Vault does not return the value of a disabled secret. Enable the secret first, save, then remove the date.",
        );
      }
      saved = (await client.setSecret(secretName, value, options)).properties;
    } else {
      // An emptied content type is sent as "" so that it is cleared.
      saved = await client.updateSecretProperties(secretName, p.version!, {
        ...options,
        contentType: changes.contentType,
      });
    }

    await updateSnapshotItem(vault, toSummary(saved));
    return {
      ok: true,
      version: saved.version ?? "",
      newVersion: valueChanged || dateCleared,
      unchanged: false,
    };
  } catch (error) {
    const { status, message } = describeError(error, target, "save");
    return fail(status, message);
  }
}

export type DeleteResult = { ok: true } | { ok: false; status: number; message: string };

/**
 * Soft-deletes a secret: Key Vault keeps it recoverable for the vault's
 * retention period (90 days on the vaults seen so far). This app never purges.
 * Does not wait for the deletion to finish replicating (the delete request
 * itself is enough). A secret that is already gone counts as deleted.
 * Never rejects. Call checkSecretTarget first.
 */
export async function deleteSecret(vaultName: string, secretName: string): Promise<DeleteResult> {
  const vault = vaultName.toLowerCase();
  try {
    await secretClient(vault).beginDeleteSecret(secretName);
  } catch (error) {
    if ((error as { statusCode?: number })?.statusCode !== 404) {
      return { ok: false, ...describeError(error, { vault: vaultName, secret: secretName }, "delete") };
    }
  }
  await removeSnapshotItem(vault, secretName);
  return { ok: true };
}

async function removeSnapshotItem(vault: string, secretName: string) {
  const snapshot = await loadSnapshot(vault);
  if (!snapshot) return;
  await saveSnapshot(vault, {
    completedAt: snapshot.completedAt,
    items: snapshot.items.filter((s) => s.name !== secretName),
  });
}

/** Puts a saved secret's new properties into the vault's saved list, if there is one. */
async function updateSnapshotItem(vault: string, item: SecretSummary) {
  const snapshot = await loadSnapshot(vault);
  if (!snapshot) return;
  const items = snapshot.items.filter((s) => s.name !== item.name);
  items.push(item);
  items.sort((a, b) => a.name.localeCompare(b.name));
  // Keep the snapshot's completedAt: the rest of the list is as old as before.
  await saveSnapshot(vault, { completedAt: snapshot.completedAt, items });
}

function detail(p: SecretProperties, value: string | null): SecretDetail {
  return {
    ...toSummary(p),
    version: p.version ?? null,
    notBefore: p.notBefore?.toISOString() ?? null,
    value,
  };
}

// Key Vault answers 403 "Operation get is not allowed on a disabled secret".
function isDisabledSecret(error: unknown): boolean {
  const e = error as { statusCode?: number; message?: string };
  return e?.statusCode === 403 && /disabled/i.test(e.message ?? "");
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** What a request was about: a vault's secret list, or one secret. */
type Target = string | { vault: string; secret: string };

/** Status and user-facing message for an Azure SDK error. */
export function describeError(
  error: unknown,
  target: Target,
  operation: "read" | "save" | "delete" = "read",
): { status: number; message: string } {
  const e = error as { name?: string; code?: string; statusCode?: number };
  const vaultName = typeof target === "string" ? target : target.vault;
  const secret = typeof target === "string" ? null : target.secret;

  if (
    e?.name === "CredentialUnavailableError" ||
    e?.name === "AggregateAuthenticationError" ||
    e?.name === "AuthenticationRequiredError"
  ) {
    return {
      status: 401,
      message:
        "Could not sign in to Azure. Run `az login` locally, or configure a managed identity or service principal.",
    };
  }
  if (e?.statusCode === 403) {
    return {
      status: 403,
      message: secret
        ? operation === "save"
          ? `You are not allowed to change "${secret}" in "${vaultName}". With RBAC you need a role such as "Key Vault Secrets Officer"; with access policies, the Set permission on secrets.`
          : operation === "delete"
            ? `You are not allowed to delete "${secret}" in "${vaultName}". With RBAC you need a role such as "Key Vault Secrets Officer"; with access policies, the Delete permission on secrets.`
            : `You are not allowed to read "${secret}" in "${vaultName}". With RBAC you need a role such as "Key Vault Secrets User"; with access policies, the Get permission on secrets.`
        : `You are not allowed to list secrets in "${vaultName}". With RBAC you need a role such as "Key Vault Reader"; with access policies, the List permission on secrets.`,
    };
  }
  if (e?.code === "ENOTFOUND") {
    return { status: 404, message: `Key Vault "${vaultName}" was not found.` };
  }
  if (e?.statusCode === 404) {
    return {
      status: 404,
      message: secret
        ? `Secret "${secret}" was not found in "${vaultName}". It may have been deleted since the list was fetched.`
        : `Key Vault "${vaultName}" was not found.`,
    };
  }

  // Logs the SDK error only: it never contains a secret value.
  const what = secret
    ? `${{ read: "Reading", save: "Saving", delete: "Deleting" }[operation]} "${secret}" in "${vaultName}"`
    : `Listing secrets in "${vaultName}"`;
  console.error(`${what} failed`, error);
  return { status: 502, message: `${what} failed.` };
}

/** Converts an Azure SDK error into a React Router response. */
export function toResponse(error: unknown, target: Target) {
  const { status, message } = describeError(error, target);
  return data(message, { status });
}
