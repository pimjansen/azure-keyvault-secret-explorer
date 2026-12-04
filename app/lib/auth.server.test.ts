import { readFile, rm, stat, writeFile, mkdir } from "node:fs/promises";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { SIGN_IN_EXPIRED, SIGN_IN_REQUIRED } from "./sign-in";

// MSAL is replaced by a fake: no network, no Microsoft account needed. The fake
// records what the app asks for and keeps the cache plugin the app passes in.
const fake = vi.hoisted(() => {
  class InteractionRequiredAuthError extends Error {}
  type Account = { homeAccountId: string; username: string; name?: string; tenantId: string };
  const state = {
    accounts: [] as Account[],
    plugin: null as null | {
      beforeCacheAccess(ctx: unknown): Promise<void>;
      afterCacheAccess(ctx: unknown): Promise<void>;
    },
    authority: "",
    authCodeUrlRequests: [] as Record<string, unknown>[],
    codeRequests: [] as Record<string, unknown>[],
    silent: vi.fn(),
  };
  class PublicClientApplication {
    constructor(config: { auth: { authority: string }; cache: { cachePlugin: typeof state.plugin } }) {
      state.plugin = config.cache.cachePlugin;
      state.authority = config.auth.authority;
    }
    async getAuthCodeUrl(request: Record<string, unknown>) {
      state.authCodeUrlRequests.push(request);
      return `https://login.example/authorize?state=${String(request.state)}`;
    }
    async acquireTokenByCode(request: Record<string, unknown>) {
      state.codeRequests.push(request);
      const account = { homeAccountId: "new-user", username: "new@contoso.example", name: "New User", tenantId: "t-1" };
      state.accounts.push(account);
      return { account };
    }
    acquireTokenSilent(request: Record<string, unknown>) {
      return state.silent(request);
    }
    getTokenCache() {
      return {
        getAllAccounts: async () => [...state.accounts],
        removeAccount: async (a: Account) => {
          state.accounts = state.accounts.filter((x) => x.homeAccountId !== a.homeAccountId);
        },
      };
    }
  }
  class CryptoProvider {
    async generatePkceCodes() {
      return { verifier: "the-verifier", challenge: "the-challenge" };
    }
  }
  return { state, PublicClientApplication, CryptoProvider, InteractionRequiredAuthError };
});
vi.mock("@azure/msal-node", () => ({
  PublicClientApplication: fake.PublicClientApplication,
  CryptoProvider: fake.CryptoProvider,
  InteractionRequiredAuthError: fake.InteractionRequiredAuthError,
}));

type Auth = typeof import("./auth.server");
let auth: Auth;

beforeEach(async () => {
  // Fresh module state (pending sign-ins, loaded cache) and a signed-out fake.
  vi.resetModules();
  fake.state.accounts = [];
  fake.state.authCodeUrlRequests = [];
  fake.state.codeRequests = [];
  fake.state.silent = vi.fn();
  vi.spyOn(console, "error").mockImplementation(() => {});
  auth = await import("./auth.server");
  await rm(auth.AUTH_FILE, { force: true });
});

const request = (url: string) => new Request(url);
const stateOf = (signInUrl: string) => new URL(signInUrl).searchParams.get("state")!;

describe("safeReturnTo", () => {
  it.each([
    ["/vaults/a/secrets?x=1", "/vaults/a/secrets?x=1"],
    [null, "/"],
    ["", "/"],
    ["https://evil.example/", "/"],
    ["//evil.example/", "/"],
    ["/\\evil.example", "/"],
    ["vaults/a", "/"],
  ])("%j -> %j", (raw, expected) => {
    expect(auth.safeReturnTo(raw)).toBe(expected);
  });
});

describe("redirectUriFor", () => {
  it("returns to localhost on the port the browser used, without a path", () => {
    expect(auth.redirectUriFor(request("http://localhost:4280/auth/login"))).toBe("http://localhost:4280");
    expect(auth.redirectUriFor(request("http://127.0.0.1:5173/x"))).toBe("http://localhost:5173");
    expect(auth.redirectUriFor(request("http://localhost/x"))).toBe("http://localhost:80");
  });
});

describe("sign-in flow", () => {
  it("asks Microsoft only for Key Vault, with PKCE and an unguessable state", async () => {
    const url = await auth.startSignIn(request("http://localhost:4280/auth/login"), "/vaults/a/secrets");
    expect(fake.state.authority).toBe("https://login.microsoftonline.com/organizations");
    expect(fake.state.authCodeUrlRequests[0]).toMatchObject({
      scopes: ["https://vault.azure.net/.default"],
      redirectUri: "http://localhost:4280",
      codeChallenge: "the-challenge",
      codeChallengeMethod: "S256",
      prompt: "select_account",
    });
    expect(stateOf(url)).toMatch(/^[\w-]{32}$/);
  });

  it("finishes with the code and verifier, returns to the page, keeps one account", async () => {
    fake.state.accounts = [{ homeAccountId: "old-user", username: "old@contoso.example", tenantId: "t-1" }];
    const url = await auth.startSignIn(request("http://localhost:4280/auth/login"), "/vaults/a/secrets");
    const back = new URL(`http://localhost:4280/?code=the-code&state=${stateOf(url)}`);
    expect(auth.isSignInReturn(back)).toBe(true);

    expect(await auth.finishSignIn(back)).toEqual({ ok: true, returnTo: "/vaults/a/secrets" });
    expect(fake.state.codeRequests[0]).toMatchObject({
      code: "the-code",
      codeVerifier: "the-verifier",
      redirectUri: "http://localhost:4280",
      scopes: ["https://vault.azure.net/.default"],
    });
    expect(await auth.currentUser()).toEqual({ username: "new@contoso.example", name: "New User", tenantId: "t-1" });
    expect(fake.state.accounts).toHaveLength(1);
  });

  it("refuses an unknown or reused state", async () => {
    const url = await auth.startSignIn(request("http://localhost:4280/auth/login"), null);
    const back = new URL(`http://localhost:4280/?code=c&state=${stateOf(url)}`);
    expect((await auth.finishSignIn(back)).ok).toBe(true);
    expect(await auth.finishSignIn(back)).toMatchObject({ ok: false, message: expect.stringMatching(/expired or was already used/) });
    expect(await auth.finishSignIn(new URL("http://localhost:4280/?code=c&state=made-up"))).toMatchObject({ ok: false });
    expect(fake.state.codeRequests).toHaveLength(1);
  });

  it("shows Microsoft's refusal", async () => {
    const url = await auth.startSignIn(request("http://localhost:4280/auth/login"), null);
    const back = new URL(
      `http://localhost:4280/?error=access_denied&error_description=${encodeURIComponent("AADSTS65004: User declined.\nTrace ID: x")}&state=${stateOf(url)}`,
    );
    expect(await auth.finishSignIn(back)).toEqual({
      ok: false,
      message: "Microsoft refused the sign-in: AADSTS65004: User declined.",
    });
    expect(fake.state.codeRequests).toHaveLength(0);
  });

  it("sends signed-out visitors to sign-in, and back to the page afterwards", async () => {
    const thrown = await auth.requireSignIn(request("http://localhost:4280/vaults/a/secrets?x=1")).catch((e) => e);
    expect(thrown).toBeInstanceOf(Response);
    expect(thrown.headers.get("Location")).toBe("/auth/login?returnTo=%2Fvaults%2Fa%2Fsecrets%3Fx%3D1");
  });

  it("sign-out forgets the account and deletes the token file", async () => {
    fake.state.accounts = [{ homeAccountId: "me", username: "me@contoso.example", tenantId: "t-1" }];
    await mkdir((await import("./cache-dir.server")).CACHE_DIR, { recursive: true });
    await writeFile(auth.AUTH_FILE, "{}");
    await auth.signOut();
    expect(await auth.currentUser()).toBeNull();
    await expect(stat(auth.AUTH_FILE)).rejects.toThrow();
  });
});

describe("credential for Key Vault", () => {
  const me = { homeAccountId: "me.t-1", username: "me@contoso.example", tenantId: "t-1" };

  it("picks the home tenant when MSAL lists the account once per tenant", async () => {
    // After a token for a vault in another tenant, MSAL lists that tenant first here.
    fake.state.accounts = [{ ...me, tenantId: "t-2" }, me];
    expect(await auth.currentUser()).toMatchObject({ tenantId: "t-1" });
    fake.state.silent.mockResolvedValue({ accessToken: "t", expiresOn: new Date("2030-01-01T00:00:00Z") });
    await auth.credential.getToken("https://vault.azure.net/.default");
    expect(fake.state.silent).toHaveBeenCalledWith(expect.objectContaining({ account: me }));
  });

  it("needs a signed-in account", async () => {
    await expect(auth.credential.getToken("https://vault.azure.net/.default")).rejects.toMatchObject({
      name: "SignInRequiredError",
      message: SIGN_IN_REQUIRED,
    });
  });

  it("gets tokens silently, in the vault's tenant when Key Vault names one", async () => {
    fake.state.accounts = [me];
    const expiresOn = new Date("2030-01-01T00:00:00Z");
    fake.state.silent.mockResolvedValue({ accessToken: "the-token", expiresOn });
    const token = await auth.credential.getToken(["https://vault.azure.net/.default"], { tenantId: "t-2" });
    expect(token).toEqual({ token: "the-token", expiresOnTimestamp: expiresOn.getTime() });
    // The account must name the vault's tenant too, or MSAL returns the home
    // tenant's cached token and Key Vault refuses it (AKV10032).
    expect(fake.state.silent).toHaveBeenCalledWith({
      account: { ...me, tenantId: "t-2" },
      scopes: ["https://vault.azure.net/.default"],
      authority: "https://login.microsoftonline.com/t-2",
    });
  });

  it("uses the home tenant when Key Vault names none", async () => {
    fake.state.accounts = [me];
    fake.state.silent.mockResolvedValue({ accessToken: "t", expiresOn: new Date("2030-01-01T00:00:00Z") });
    await auth.credential.getToken("https://vault.azure.net/.default");
    expect(fake.state.silent).toHaveBeenCalledWith({
      account: me,
      scopes: ["https://vault.azure.net/.default"],
      authority: undefined,
    });
  });

  it("asks to sign in again when Microsoft wants interaction", async () => {
    fake.state.accounts = [me];
    fake.state.silent.mockRejectedValue(new fake.InteractionRequiredAuthError("interaction_required"));
    await expect(auth.credential.getToken("https://vault.azure.net/.default")).rejects.toMatchObject({
      name: "SignInRequiredError",
      message: SIGN_IN_EXPIRED,
    });
  });
});

describe("token cache file", () => {
  const context = (changed: boolean, serialized = '{"cache":1}') => {
    const tokenCache = { deserialize: vi.fn(), serialize: vi.fn(() => serialized) };
    return { tokenCache, cacheHasChanged: changed };
  };

  it("hands MSAL the saved sign-in before every access, also one saved after start-up", async () => {
    // Regression: the plugin read the file only once. MSAL restores its memory
    // from the plugin before every silent token request, so a sign-in made
    // after start-up was wiped ("sign-in expired", then signed out).
    await auth.currentUser(); // creates the MSAL client, which receives the plugin
    const plugin = fake.state.plugin!;

    const before = context(false);
    await plugin.beforeCacheAccess(before); // nobody signed in yet
    expect(before.tokenCache.deserialize).toHaveBeenCalledWith("{}");

    await mkdir((await import("./cache-dir.server")).CACHE_DIR, { recursive: true });
    await writeFile(auth.AUTH_FILE, '{"saved":true}'); // signed in after start-up
    for (let i = 0; i < 2; i++) {
      const later = context(false);
      await plugin.beforeCacheAccess(later);
      expect(later.tokenCache.deserialize).toHaveBeenCalledWith('{"saved":true}');
    }
  });

  it("saves changes readable by the owner only, and reads its own latest save", async () => {
    await mkdir((await import("./cache-dir.server")).CACHE_DIR, { recursive: true });
    await writeFile(auth.AUTH_FILE, '{"saved":true}');
    await auth.currentUser();
    const plugin = fake.state.plugin!;

    await plugin.afterCacheAccess(context(false, "unchanged"));
    expect(await readFile(auth.AUTH_FILE, "utf8")).toBe('{"saved":true}');
    await plugin.afterCacheAccess(context(true, '{"new":true}'));
    expect(await readFile(auth.AUTH_FILE, "utf8")).toBe('{"new":true}');
    expect((await stat(auth.AUTH_FILE)).mode & 0o777).toBe(0o600);
    const next = context(false);
    await plugin.beforeCacheAccess(next);
    expect(next.tokenCache.deserialize).toHaveBeenCalledWith('{"new":true}');
  });
});
