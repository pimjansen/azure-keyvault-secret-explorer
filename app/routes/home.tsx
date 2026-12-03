import { Clock, KeyRound, Loader2, X } from "lucide-react";
import { Form, Link, data, redirect, useFetcher, useNavigation } from "react-router";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Tooltip, TooltipContent, TooltipTrigger } from "~/components/ui/tooltip";
import {
  type RecentVault,
  listRecentVaults,
  removeRecentVault,
} from "~/lib/recent-vaults.server";
import { isValidVaultName } from "~/lib/vault-name";
import type { Route } from "./+types/home";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Azure Key Vault Explorer" }];
}

// The form submits with GET (?vault=name), so it also works without JavaScript.
export async function loader({ request }: Route.LoaderArgs) {
  const vault = new URL(request.url).searchParams.get("vault")?.trim();
  const recent = await listRecentVaults();
  if (!vault) return { error: null, vault: "", recent };
  if (!isValidVaultName(vault)) {
    return data(
      {
        error:
          "Use 3-24 letters, digits or hyphens, starting with a letter and ending with a letter or digit.",
        vault,
        recent,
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

export default function Home({ loaderData }: Route.ComponentProps) {
  const opening = useNavigation().state !== "idle";
  return (
    <main className="mx-auto max-w-xl px-6 pt-24">
      <h1 className="font-heading text-2xl font-semibold">Azure Key Vault Explorer</h1>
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
          <Button type="submit" disabled={opening}>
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
