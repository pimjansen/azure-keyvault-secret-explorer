import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import type { AccessToken, GetTokenOptions, TokenCredential } from "@azure/core-auth";
import {
  type AccountInfo,
  CryptoProvider,
  type ICachePlugin,
  InteractionRequiredAuthError,
  PublicClientApplication,
  type TokenCacheContext,
} from "@azure/msal-node";
import { redirect } from "react-router";

import { CACHE_DIR } from "./cache-dir.server";
import { SIGN_IN_EXPIRED, SIGN_IN_REQUIRED } from "./sign-in";

// Sign-in inside the app, the same browser flow as `az login` (authorization
// code with PKCE, redirect back to http://localhost:<port>). Replaces the Azure
// CLI in the image: tokens are only ever requested for Key Vault.
//
// The client is the Azure CLI's public client by default, as in Microsoft's own
// SDKs (@azure/identity). It shows up as "Microsoft Azure CLI" in sign-in logs.
// KV_CLIENT_ID / KV_TENANT_ID select an own app registration or tenant.

const CLIENT_ID = process.env.KV_CLIENT_ID || "04b07795-8ddb-461a-bbee-02f9e1bf7b46";
const TENANT = process.env.KV_TENANT_ID || "organizations";
const AUTHORITY_HOST = "https://login.microsoftonline.com";
export const KEY_VAULT_SCOPES = ["https://vault.azure.net/.default"];

/** Token cache with the refresh token: same sensitivity as ~/.azure for az. */
export const AUTH_FILE = path.join(CACHE_DIR, "_auth.json");

/** Thrown when there is no signed-in account or its sign-in has expired. */
export class SignInRequiredError extends Error {
  override name = "SignInRequiredError";
  constructor(message = SIGN_IN_REQUIRED) {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// Token cache on disk: read before every cache access, written atomically
// (0600) after changes.
// ---------------------------------------------------------------------------

let writes: Promise<unknown> = Promise.resolve();

const cachePlugin: ICachePlugin = {
  // Must hand MSAL the file every time, not only the first time: before each
  // silent token request MSAL clears its memory and restores it from what this
  // last gave it. Reading only once (at start-up, before anyone had signed in)
  // made every token request wipe a later sign-in: "sign-in expired", then
  // signed out.
  async beforeCacheAccess(context: TokenCacheContext) {
    await writes; // see our own latest save
    let saved = "{}"; // no file yet: signed out
    try {
      saved = await readFile(AUTH_FILE, "utf8");
    } catch {
      // keep "{}"
    }
    context.tokenCache.deserialize(saved);
  },
  async afterCacheAccess(context: TokenCacheContext) {
    if (!context.cacheHasChanged) return;
    const data = context.tokenCache.serialize();
    writes = writes.then(async () => {
      await mkdir(CACHE_DIR, { recursive: true, mode: 0o700 });
      const tmp = `${AUTH_FILE}.${process.pid}.tmp`;
      await writeFile(tmp, data, { mode: 0o600 });
      await rename(tmp, AUTH_FILE);
    });
    writes = writes.catch((error) => console.error("Could not save the sign-in", error.message));
    await writes;
  },
};

let client: PublicClientApplication | null = null;
function msal(): PublicClientApplication {
  client ??= new PublicClientApplication({
    auth: { clientId: CLIENT_ID, authority: `${AUTHORITY_HOST}/${TENANT}` },
    cache: { cachePlugin },
  });
  return client;
}

/**
 * The signed-in account in its home tenant. After tokens for vaults in other
 * tenants (guest access), MSAL lists the same account once per tenant; the
 * home entry is the one whose homeAccountId ("<object id>.<tenant id>") ends
 * in its own tenant.
 */
async function account(): Promise<AccountInfo | null> {
  const accounts = await msal().getTokenCache().getAllAccounts();
  return accounts.find((a) => a.homeAccountId.endsWith(`.${a.tenantId}`)) ?? accounts[0] ?? null;
}

// ---------------------------------------------------------------------------
// Sign-in flow
// ---------------------------------------------------------------------------

type Pending = { verifier: string; redirectUri: string; returnTo: string; expires: number };
const pending = new Map<string, Pending>();
const PENDING_TTL = 10 * 60_000;

/** Only local paths, so the sign-in cannot be used to redirect elsewhere. */
export function safeReturnTo(raw: string | null): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return "/";
  return raw;
}

/**
 * Microsoft only accepts http://localhost:<any port> (no path) as the return
 * address for this public client, so the start page handles the return.
 */
export function redirectUriFor(request: Request): string {
  const url = new URL(request.url);
  const port = url.port || (url.protocol === "https:" ? "443" : "80");
  return `http://localhost:${port}`;
}

/** True when this request is Microsoft sending the user back after sign-in. */
export function isSignInReturn(url: URL): boolean {
  return url.searchParams.has("state") && (url.searchParams.has("code") || url.searchParams.has("error"));
}

/** Starts a sign-in: returns Microsoft's sign-in URL to redirect to. */
export async function startSignIn(request: Request, returnTo: string | null): Promise<string> {
  const now = Date.now();
  for (const [key, p] of pending) if (p.expires < now) pending.delete(key);

  const { verifier, challenge } = await new CryptoProvider().generatePkceCodes();
  const state = randomBytes(24).toString("base64url");
  const redirectUri = redirectUriFor(request);
  pending.set(state, { verifier, redirectUri, returnTo: safeReturnTo(returnTo), expires: now + PENDING_TTL });

  return msal().getAuthCodeUrl({
    scopes: KEY_VAULT_SCOPES,
    redirectUri,
    codeChallenge: challenge,
    codeChallengeMethod: "S256",
    state,
    prompt: "select_account",
  });
}

/** Completes a sign-in from Microsoft's redirect. Never rejects. */
export async function finishSignIn(
  url: URL,
): Promise<{ ok: true; returnTo: string } | { ok: false; message: string }> {
  const state = url.searchParams.get("state") ?? "";
  const started = pending.get(state);
  pending.delete(state);
  if (!started || started.expires < Date.now()) {
    return { ok: false, message: "This sign-in link has expired or was already used. Sign in again." };
  }
  const error = url.searchParams.get("error");
  if (error) {
    const description = url.searchParams.get("error_description") ?? error;
    return { ok: false, message: `Microsoft refused the sign-in: ${description.split("\n")[0]}` };
  }
  try {
    const result = await msal().acquireTokenByCode({
      code: url.searchParams.get("code") ?? "",
      scopes: KEY_VAULT_SCOPES,
      redirectUri: started.redirectUri,
      codeVerifier: started.verifier,
    });
    // One account at a time: forget any earlier one.
    const cache = msal().getTokenCache();
    for (const other of await cache.getAllAccounts()) {
      if (other.homeAccountId !== result.account?.homeAccountId) await cache.removeAccount(other);
    }
    return { ok: true, returnTo: started.returnTo };
  } catch (error) {
    console.error("Sign-in failed", (error as Error).message);
    return { ok: false, message: `The sign-in could not be completed: ${(error as Error).message.split("\n")[0]}` };
  }
}

export type SignedInUser = { username: string; name: string | null; tenantId: string };

export async function currentUser(): Promise<SignedInUser | null> {
  const a = await account();
  return a ? { username: a.username, name: a.name ?? null, tenantId: a.tenantId } : null;
}

/**
 * The signed-in user, or a redirect to sign-in that comes back to this page.
 * For loaders of pages that talk to Key Vault.
 */
export async function requireSignIn(request: Request): Promise<SignedInUser> {
  const user = await currentUser();
  if (user) return user;
  const url = new URL(request.url);
  throw redirect(`/auth/login?returnTo=${encodeURIComponent(url.pathname + url.search)}`);
}

/** Forgets the signed-in account and its tokens on this machine. */
export async function signOut(): Promise<void> {
  const cache = msal().getTokenCache();
  for (const a of await cache.getAllAccounts()) await cache.removeAccount(a);
  await writes;
  await rm(AUTH_FILE, { force: true });
}

// ---------------------------------------------------------------------------
// Credential for the Key Vault SDK
// ---------------------------------------------------------------------------

/**
 * Key Vault tokens for the signed-in account, refreshed silently. Key Vault's
 * challenge names the vault's tenant (guest access to vaults in other tenants).
 * The account passed to MSAL must carry that tenant too: MSAL looks up cached
 * tokens by the account's tenant, so with only the authority changed it hands
 * back the home tenant's token, which Key Vault refuses ("AKV10032: Invalid
 * issuer").
 */
export const credential: TokenCredential = {
  async getToken(scopes: string | string[], options?: GetTokenOptions): Promise<AccessToken> {
    const a = await account();
    if (!a) throw new SignInRequiredError();
    try {
      const tenant = options?.tenantId;
      const result = await msal().acquireTokenSilent({
        account: tenant ? { ...a, tenantId: tenant } : a,
        scopes: Array.isArray(scopes) ? scopes : [scopes],
        authority: tenant ? `${AUTHORITY_HOST}/${tenant}` : undefined,
      });
      if (!result?.accessToken) throw new SignInRequiredError(SIGN_IN_EXPIRED);
      return { token: result.accessToken, expiresOnTimestamp: result.expiresOn?.getTime() ?? Date.now() + 60_000 };
    } catch (error) {
      if (error instanceof SignInRequiredError) throw error;
      if (error instanceof InteractionRequiredAuthError) {
        // MSAL's error code only (no tokens, no user details), so the cause can
        // be found in the logs.
        console.error("Key Vault token needs a new sign-in:", error.errorCode, error.subError || "");
        throw new SignInRequiredError(SIGN_IN_EXPIRED);
      }
      throw error;
    }
  },
};
