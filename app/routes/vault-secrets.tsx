import { ArrowLeft, Loader2, RefreshCw, Trash2, Wrench } from "lucide-react";
import { useEffect, useEffectEvent, useMemo, useState } from "react";
import {
  Form,
  Link,
  isRouteErrorResponse,
  useFetcher,
  useNavigation,
  useRevalidator,
} from "react-router";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "~/components/ui/tooltip";
import {
  type SecretListing,
  type SecretSummary,
  checkSecretTarget,
  deleteSecret,
  describeError,
  getVault,
  refreshVault,
  toResponse,
} from "~/lib/keyvault.server";
import { recordRecentVault } from "~/lib/recent-vaults.server";
import { SignInAgain } from "~/components/sign-in-again";
import { requireSignIn } from "~/lib/auth.server";
import { isSignInMessage } from "~/lib/sign-in";
import type { Route } from "./+types/vault-secrets";

export function meta({ params }: Route.MetaArgs) {
  return [{ title: `Secrets in ${params.vaultName} · Key Vault Explorer` }];
}

type Row = SecretSummary & { expired: boolean };

// Worked out on the server at request time (cached lists can be days old),
// so server and client render the same markup.
function withExpired(items: SecretSummary[], now = Date.now()): Row[] {
  return items.map((s) => ({
    ...s,
    expired: s.expiresOn !== null && Date.parse(s.expiresOn) < now,
  }));
}

/** One streamed update of a running listing; `next` is the update after it. */
type Chunk = {
  /** New secrets since the previous update (first load only, else empty). */
  items: Row[];
  /** Secrets fetched so far. */
  count: number;
  next: Promise<Chunk> | null;
  completedAt: number | null;
  error: string | null;
};

// React Router streams these promises to the browser. They never reject: an
// error travels as `error`, so the browser keeps what it already shows.
async function streamFrom(
  listing: SecretListing,
  from: number,
  withItems: boolean,
): Promise<Chunk> {
  await listing.waitBeyond(from);
  const count = listing.items.length;
  return {
    items: withItems ? withExpired(listing.items.slice(from, count)) : [],
    count,
    next: listing.done ? null : streamFrom(listing, count, withItems),
    completedAt: listing.completedAt,
    error:
      listing.done && listing.error !== null
        ? describeError(listing.error, listing.vault).message
        : null,
  };
}

// A saved list is returned at once; if a refresh is running, its progress
// streams along. Without a saved list (first visit), the loader waits only
// for the first secrets and streams the rest.
export async function loader({ params, request }: Route.LoaderArgs) {
  await requireSignIn(request);
  const { vaultName } = params;
  const { snapshot, listing } = await getVault(vaultName);

  if (snapshot) {
    void recordRecentVault(vaultName);
    return {
      vaultName,
      mode: "cached" as const,
      items: withExpired(snapshot.items),
      completedAt: snapshot.completedAt as number | null,
      live: listing ? streamFrom(listing, 0, false) : null,
      error: null as string | null,
    };
  }

  const first = listing!;
  await first.waitBeyond(0);
  if (first.error !== null && first.items.length === 0) {
    throw toResponse(first.error, vaultName);
  }
  void recordRecentVault(vaultName); // opened successfully
  const initial = first.items.slice();
  return {
    vaultName,
    mode: "first-load" as const,
    items: withExpired(initial),
    completedAt: first.completedAt,
    live: first.done ? null : streamFrom(first, initial.length, true),
    error:
      first.error !== null ? describeError(first.error, vaultName).message : null,
  };
}

// intent=refresh: start a new listing in the background; the saved list stays
// until it completes. React Router reruns the loader, which streams progress.
// intent=delete: soft-delete one secret (never purge) and drop it from the
// saved list. The result is shown as a toast.
export async function action({ params, request }: Route.ActionArgs) {
  const form = await request.formData();
  if (form.get("intent") === "delete") {
    const name = String(form.get("name") ?? "");
    checkSecretTarget(params.vaultName, name);
    const result = await deleteSecret(params.vaultName, name);
    return result.ok
      ? { intent: "delete" as const, ok: true, message: `Deleted "${name}". It can be recovered for the vault's retention period.` }
      : { intent: "delete" as const, ok: false, message: result.message };
  }
  refreshVault(params.vaultName);
  return { intent: "refresh" as const, ok: true, message: "" };
}

type LoaderData = Route.ComponentProps["loaderData"];

type LiveState = {
  items: LoaderData["items"];
  running: boolean;
  fetched: number;
  completedAt: number | null;
  error: string | null;
};

function fromLoader(loaderData: LoaderData): LiveState {
  return {
    items: loaderData.items,
    running: loaderData.live !== null,
    fetched: loaderData.mode === "first-load" ? loaderData.items.length : 0,
    completedAt: loaderData.completedAt,
    error: loaderData.error,
  };
}

/** The loader's secrets, kept up to date with the streamed listing. */
function useLiveSecrets(loaderData: LoaderData): LiveState {
  const revalidator = useRevalidator();
  // Streamed updates, tagged with the loader result they belong to. A new
  // loader result starts from its own data again (no state reset needed).
  const [live, setLive] = useState<{ source: LoaderData; state: LiveState } | null>(null);
  const state = live?.source === loaderData ? live.state : fromLoader(loaderData);

  // Not a dependency of the effect below: the revalidator changes while it
  // revalidates, and re-running the effect would restart the stream.
  const onRefreshed = useEffectEvent((count: number) => {
    revalidator.revalidate();
    toast.success(`List refreshed: ${count} secrets.`);
  });

  useEffect(() => {
    let cancelled = false;
    const update = (change: (s: LiveState) => LiveState) =>
      setLive((prev) => ({
        source: loaderData,
        state: change(prev?.source === loaderData ? prev.state : fromLoader(loaderData)),
      }));
    (async () => {
      let next = loaderData.live;
      while (next) {
        const chunk = await next;
        if (cancelled) return;
        if (loaderData.mode === "cached" && chunk.next === null && !chunk.error) {
          // Refresh complete: the loader now returns the new saved list.
          onRefreshed(chunk.count);
          return;
        }
        update((s) => ({
          items: chunk.items.length ? [...s.items, ...chunk.items] : s.items,
          running: chunk.next !== null,
          fetched: chunk.count,
          completedAt:
            loaderData.mode === "first-load" ? chunk.completedAt : s.completedAt,
          error: chunk.error,
        }));
        next = chunk.next;
      }
    })().catch(() => {
      if (!cancelled) {
        update((s) => ({
          ...s,
          running: false,
          error: "The connection to the server was lost.",
        }));
      }
    });
    return () => {
      cancelled = true;
    };
    // Runs again (and starts over) for each new loader result.
  }, [loaderData]);

  return state;
}

// Fixed format in UTC: locale or time-zone formatting would differ between
// the server render and the browser and break hydration.
function formatDate(iso: string | null) {
  return iso ? `${iso.slice(0, 10)} ${iso.slice(11, 16)}` : "—";
}

export default function VaultSecrets({ loaderData }: Route.ComponentProps) {
  const { vaultName, mode } = loaderData;
  const { items, running, fetched, completedAt, error } =
    useLiveSecrets(loaderData);
  const [filter, setFilter] = useState("");
  const navigation = useNavigation();
  const submitting =
    navigation.state !== "idle" && navigation.formMethod === "POST";
  const refreshing = (mode === "cached" && running) || submitting;
  const firstLoad = mode === "first-load" && running;

  // Delete: confirmed in a dialog, sent with a fetcher (no navigation).
  const deleter = useFetcher<typeof action>();
  const [toDelete, setToDelete] = useState<string | null>(null);
  const deleting = deleter.state !== "idle";
  useEffect(() => {
    const result = deleter.data;
    if (!result || result.intent !== "delete") return;
    if (result.ok) toast.success(result.message);
    else toast.error(result.message);
  }, [deleter.data]);

  const sorted = useMemo(
    () => [...items].sort((a, b) => a.name.localeCompare(b.name)),
    [items],
  );
  const shown = filter
    ? sorted.filter((s) => s.name.toLowerCase().includes(filter.toLowerCase()))
    : sorted;

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <Button asChild variant="link" className="h-auto px-0">
        <Link to="/">
          <ArrowLeft /> Other vault
        </Link>
      </Button>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
        <h1 className="font-heading text-2xl font-semibold">
          Secrets in <span className="font-mono">{vaultName}</span>
        </h1>
        <Input
          type="search"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter by name"
          aria-label="Filter secrets by name"
          className="w-64"
        />
      </div>

      <div
        className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground"
        aria-live="polite"
      >
        {firstLoad ? (
          <span className="inline-flex items-center gap-2">
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
            Loading… {items.length} secrets so far
          </span>
        ) : (
          <span>
            {filter
              ? `${shown.length} of ${items.length} secrets`
              : `${items.length} secrets`}
          </span>
        )}
        {completedAt !== null && (
          <span>
            · fetched {formatDate(new Date(completedAt).toISOString())} UTC
          </span>
        )}
        {refreshing ? (
          <span className="inline-flex items-center gap-2">
            · <Loader2 className="size-3.5 animate-spin" aria-hidden />
            Refreshing… {fetched} fetched so far
          </span>
        ) : (
          !firstLoad && (
            <Form method="post">
              <input type="hidden" name="intent" value="refresh" />
              <Button type="submit" variant="ghost" size="xs">
                <RefreshCw /> Refresh
              </Button>
            </Form>
          )
        )}
        <span>· times in UTC · values are not loaded</span>
      </div>

      {error && (
        <p
          role="alert"
          className="mt-3 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {mode === "cached"
            ? `Refresh failed: ${error} Still showing the list fetched earlier.`
            : `Loading stopped: ${error} Showing the ${items.length} that arrived; use Refresh to try again.`}
          {isSignInMessage(error) && <SignInAgain className="mt-2 flex w-fit" />}
        </p>
      )}

      {items.length === 0 && !firstLoad ? (
        <p className="mt-8 text-muted-foreground">This vault has no secrets.</p>
      ) : (
        <div className="mt-6 overflow-hidden rounded-xl border bg-card shadow-sm">
          <Table>
            <TableHeader className="bg-muted">
              <TableRow>
                {/* Name takes the free space; tags are on the edit page only, so the
                    action buttons always fit next to the dates. */}
                <TableHead className="w-full">Name</TableHead>
                {/* Fixed minimum so both date columns are equally wide and a
                    lone "—" does not leave Expires squeezed against its neighbours. */}
                <TableHead className="min-w-40">Updated</TableHead>
                <TableHead className="min-w-40">Expires</TableHead>
                {/* Pinned to the right edge so the actions stay visible when
                    a long name makes the table scroll sideways. */}
                <TableHead className="sticky right-0 bg-muted">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((s) => (
                <TableRow key={s.name}>
                  {/* Status and content type are badges here (only when there is
                      something to say) instead of mostly-empty columns. */}
                  <TableCell>
                    <span className={`font-mono ${s.enabled ? "" : "text-muted-foreground line-through"}`}>
                      {s.name}
                    </span>
                    {!s.enabled && (
                      <Badge variant="outline" className="ml-2">
                        disabled
                      </Badge>
                    )}
                    {s.managed && (
                      <Badge variant="secondary" className="ml-2">
                        certificate
                      </Badge>
                    )}
                    {s.contentType && (
                      <Badge variant="secondary" className="ml-2 font-mono">
                        {s.contentType}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>{formatDate(s.updatedOn)}</TableCell>
                  <TableCell
                    className={s.expired ? "font-medium text-destructive" : ""}
                  >
                    {formatDate(s.expiresOn)}
                    {s.expired && " (expired)"}
                  </TableCell>
                  <TableCell className="sticky right-0 w-0 bg-card py-1 text-right">
                    <div className="flex justify-end gap-0.5">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button asChild variant="ghost" size="icon-sm">
                            <Link
                              to={`/vaults/${vaultName}/secrets/${s.name}`}
                              aria-label={`Edit ${s.name}`}
                            >
                              <Wrench />
                            </Link>
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>Edit</TooltipContent>
                      </Tooltip>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            className="text-muted-foreground hover:text-destructive"
                            aria-label={`Delete ${s.name}`}
                            onClick={() => setToDelete(s.name)}
                          >
                            <Trash2 />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>Delete</TooltipContent>
                      </Tooltip>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <AlertDialog
        open={toDelete !== null}
        onOpenChange={(open) => {
          if (!open && !deleting) setToDelete(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia className="bg-destructive/10 text-destructive">
              <Trash2 />
            </AlertDialogMedia>
            <AlertDialogTitle>Delete this secret?</AlertDialogTitle>
            <AlertDialogDescription>
              <span className="font-mono text-foreground">{toDelete}</span>{" "}
              will be deleted from{" "}
              <span className="font-mono text-foreground">{vaultName}</span>.
              Key Vault keeps it as a soft-deleted secret, recoverable for the
              vault's retention period (usually 90 days). Anything that reads
              this secret stops working.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={deleting}
              onClick={async () => {
                if (!toDelete) return;
                // Resolves once the action answered; the result shows as a toast.
                await deleter.submit({ intent: "delete", name: toDelete }, { method: "post" });
                setToDelete(null);
              }}
            >
              {deleting ? (
                <>
                  <Loader2 className="animate-spin" /> Deleting…
                </>
              ) : (
                "Delete"
              )}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
}

export function ErrorBoundary({ error, params }: Route.ErrorBoundaryProps) {
  const message = isRouteErrorResponse(error)
    ? String(error.data)
    : "Something went wrong while listing secrets.";

  return (
    <main className="mx-auto max-w-xl px-6 pt-24">
      <h1 className="font-heading text-xl font-semibold">
        Could not list secrets in{" "}
        <span className="font-mono">{params.vaultName}</span>
      </h1>
      <p className="mt-3 text-muted-foreground">{message}</p>
      {isRouteErrorResponse(error) && error.status === 401 && <SignInAgain className="mt-4" />}
      <Button asChild variant="link" className="mt-6 flex h-auto w-fit px-0">
        <Link to="/">
          <ArrowLeft /> Try another vault
        </Link>
      </Button>
    </main>
  );
}
