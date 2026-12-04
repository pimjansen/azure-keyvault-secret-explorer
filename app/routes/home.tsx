import { Clock, KeyRound, Loader2, LogIn, LogOut, X } from "lucide-react";
import { Form, Link, data, redirect, useFetcher, useNavigation } from "react-router";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Tooltip, TooltipContent, TooltipTrigger } from "~/components/ui/tooltip";
import { currentUser, finishSignIn, isSignInReturn } from "~/lib/auth.server";
import {
  type RecentVault,
  listRecentVaults,
  removeRecentVault,
} from "~/lib/recent-vaults.server";
import { isValidVaultName } from "~/lib/vault-name";
import type { Route } from "./+types/home";

export function meta() {
  return [{ title: "Azure Key Vault Explorer" }];
}

// The form submits with GET (?vault=name), so it also works without JavaScript.
// Microsoft also sends the user back here after sign-in (?code=…&state=…).
export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  let signInError: string | null = null;
  if (isSignInReturn(url)) {
    const result = await finishSignIn(url);
    if (result.ok) throw redirect(result.returnTo);
    signInError = result.message;
  }

  const [user, recent] = await Promise.all([currentUser(), listRecentVaults()]);
  const vault = url.searchParams.get("vault")?.trim();
  if (!vault || signInError) return { error: null, vault: "", recent, user, signInError };
  if (!isValidVaultName(vault)) {
    return data(
      {
        error:
          "Use 3-24 letters, digits or hyphens, starting with a letter and ending with a letter or digit.",
        vault,
        recent,
        user,
        signInError,
      },
      { status: 400 },
    );
  }
  throw redirect(`/vaults/${encodeURIComponent(vault)}/secrets`);
}

// Remove a vault from the recent list (its saved secret list stays).
export async function action({ request }: Route.ActionArgs) {
  const form = await request.formData();
  const name = String(form.get("name") ?? "");
  if (form.get("intent") === "remove-recent" && isValidVaultName(name)) {
    await removeRecentVault(name);
  }
  return null;
}

// Fixed format in UTC, like the other pages.
function formatDate(ms: number) {
  const iso = new Date(ms).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
}

function RecentVaultRow({ vault }: { vault: RecentVault }) {
  const remover = useFetcher();
  // Hidden as soon as the remove is sent; the reloaded list confirms it.
  if (remover.state !== "idle") return null;
  return (
    <li className="flex items-center gap-1 rounded-lg hover:bg-muted">
      <Link
        to={`/vaults/${vault.name}/secrets`}
        className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2"
      >
        <KeyRound className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="truncate font-mono text-sm">{vault.name}</span>
        <span className="ml-auto shrink-0 text-xs text-muted-foreground">
          {vault.secretCount !== null && vault.fetchedAt !== null
            ? `${vault.secretCount} secrets · fetched ${formatDate(vault.fetchedAt)} UTC`
            : "not fetched yet"}
        </span>
      </Link>
      <remover.Form method="post" className="pr-1">
        <input type="hidden" name="intent" value="remove-recent" />
        <input type="hidden" name="name" value={vault.name} />
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="submit"
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground"
              aria-label={`Remove ${vault.name} from recent vaults`}
            >
              <X />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Remove from recent</TooltipContent>
        </Tooltip>
      </remover.Form>
    </li>
  );
}

function Account({ user }: { user: Route.ComponentProps["loaderData"]["user"] }) {
  if (!user) {
    return (
      <div className="mt-6 rounded-lg border p-4">
        <p className="text-sm text-muted-foreground">
          Sign in with the Microsoft account you use for Azure. The app only asks for
          access to Key Vault, and keeps the sign-in on this computer.
        </p>
        {/* Signed out, this is the page's main call to action (red). */}
        <Button asChild variant="cta" className="mt-3">
          {/* A full page load: the sign-in continues on Microsoft's site. */}
          <Link to="/auth/login" reloadDocument>
            <LogIn /> Sign in with Microsoft
          </Link>
        </Button>
      </div>
    );
  }
  return (
    <div className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
      <span className="truncate">
        Signed in as <span className="text-foreground">{user.name ?? user.username}</span>
        {user.name && <> ({user.username})</>}
      </span>
      <Form method="post" action="/auth/logout" className="ml-auto shrink-0">
        <Button type="submit" variant="ghost" size="xs">
          <LogOut /> Sign out
        </Button>
      </Form>
    </div>
  );
}

export default function Home({ loaderData }: Route.ComponentProps) {
  const opening = useNavigation().state !== "idle";
  return (
    <main className="mx-auto max-w-xl px-6 pt-24">
      <h1 className="font-heading text-2xl font-semibold">Azure Key Vault Explorer</h1>
      {loaderData.signInError && (
        <p role="alert" className="mt-4 rounded-lg bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {loaderData.signInError}
        </p>
      )}
      <Account user={loaderData.user} />
      <Form method="get" className="mt-6 flex flex-col gap-2">
        <Label htmlFor="vault">Key Vault name</Label>
        <div className="flex gap-2">
          <Input
            id="vault"
            name="vault"
            defaultValue={loaderData.vault}
            placeholder="my-keyvault"
            required
            autoFocus
            aria-invalid={loaderData.error ? true : undefined}
            aria-describedby={loaderData.error ? "vault-error" : undefined}
            className="flex-1"
          />
          <Button type="submit" variant={loaderData.user ? "cta" : "default"} disabled={opening}>
            {opening ? (
              <>
                <Loader2 className="animate-spin" /> Opening…
              </>
            ) : (
              "List secrets"
            )}
          </Button>
        </div>
        {loaderData.error && (
          <p id="vault-error" className="text-sm text-destructive">
            {loaderData.error}
          </p>
        )}
      </Form>

      {loaderData.recent.length > 0 && (
        <section className="mt-10" aria-labelledby="recent-heading">
          <h2
            id="recent-heading"
            className="mb-2 flex items-center gap-2 text-sm font-medium text-muted-foreground"
          >
            <Clock className="size-4" aria-hidden /> Recent vaults
          </h2>
          <ul className="flex flex-col gap-0.5">
            {loaderData.recent.map((vault) => (
              <RecentVaultRow key={vault.name} vault={vault} />
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
