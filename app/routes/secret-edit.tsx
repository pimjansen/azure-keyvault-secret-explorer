import { ArrowLeft, Eye, EyeOff, Loader2, Plus, X } from "lucide-react";
import { Suspense, useEffect, useState } from "react";
import {
  Await,
  Form,
  Link,
  data,
  isRouteErrorResponse,
  useActionData,
  useBlocker,
  useNavigation,
} from "react-router";
import { toast } from "sonner";

import { SecretValueEditor } from "~/components/secret-value-editor";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Skeleton } from "~/components/ui/skeleton";
import {
  type SecretDetail,
  checkSecretTarget,
  readSecretDetail,
  saveSecret,
} from "~/lib/keyvault.server";
import type { Route } from "./+types/secret-edit";

export function meta({ params }: Route.MetaArgs) {
  return [{ title: `${params.secretName} · ${params.vaultName} · Key Vault Explorer` }];
}

// This page carries a secret value: browsers and proxies must not keep it.
export function headers(_: Route.HeadersArgs) {
  return { "Cache-Control": "no-store" };
}

// Returns at once so the page opens immediately; the secret (read fresh on
// every visit, never from the list cache) streams in when Key Vault answers.
// Invalid names still fail right away with a 400.
export function loader({ params }: Route.LoaderArgs) {
  checkSecretTarget(params.vaultName, params.secretName);
  return {
    vaultName: params.vaultName,
    secretName: params.secretName,
    secret: readSecretDetail(params.vaultName, params.secretName),
  };
}

type Field = "value" | "contentType" | "notBefore" | "expiresOn" | "tags";
type ActionResult =
  | { ok: true; message: string }
  | { ok: false; message: string; fieldErrors?: Partial<Record<Field, string>> };

const MAX_VALUE_BYTES = 25 * 1024; // Key Vault's limit for a secret value
const MAX_TAGS = 15;

/** `YYYY-MM-DDTHH:mm` from a datetime-local input, read as UTC. */
function parseInputDate(raw: string): Date | null | "invalid" {
  if (raw === "") return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw)) return "invalid";
  const date = new Date(`${raw}:00Z`);
  return Number.isNaN(date.getTime()) ? "invalid" : date;
}

// Save. The form only sends `value` when it was changed. Validation errors
// come back per field (400); Key Vault's answer comes back as a message.
export async function action({ params, request }: Route.ActionArgs) {
  checkSecretTarget(params.vaultName, params.secretName);
  const form = await request.formData();
  const text = (name: string) => String(form.get(name) ?? "");
  const errors: Partial<Record<Field, string>> = {};

  const version = text("version");
  const value = form.has("value") ? text("value") : null;
  if (value !== null && value.length === 0) {
    errors.value = "A secret value cannot be empty.";
  } else if (value !== null && Buffer.byteLength(value, "utf8") > MAX_VALUE_BYTES) {
    errors.value = "The value is larger than Key Vault allows (25 KB).";
  }

  const contentType = text("contentType").trim();
  if (contentType.length > 255) errors.contentType = "Use at most 255 characters.";

  const notBefore = parseInputDate(text("notBefore"));
  const expiresOn = parseInputDate(text("expiresOn"));
  if (notBefore === "invalid") errors.notBefore = "Enter a valid date and time.";
  if (expiresOn === "invalid") errors.expiresOn = "Enter a valid date and time.";
  if (notBefore instanceof Date && expiresOn instanceof Date && expiresOn <= notBefore) {
    errors.expiresOn = "The expiration date must be after the activation date.";
  }

  const keys = form.getAll("tagKey").map(String);
  const values = form.getAll("tagValue").map(String);
  const tags: Record<string, string> = {};
  for (const [i, rawKey] of keys.entries()) {
    const key = rawKey.trim();
    const tagValue = values[i] ?? "";
    if (key === "" && tagValue === "") continue; // empty row
    if (key === "") errors.tags = "Every tag needs a name.";
    else if (key in tags) errors.tags = `The tag "${key}" appears twice.`;
    else if (key.length > 512 || tagValue.length > 256) {
      errors.tags = "Tag names can have at most 512 characters, values at most 256.";
    } else tags[key] = tagValue;
  }
  if (Object.keys(tags).length > MAX_TAGS) errors.tags = `Use at most ${MAX_TAGS} tags.`;

  if (Object.keys(errors).length > 0 || notBefore === "invalid" || expiresOn === "invalid") {
    return data<ActionResult>(
      { ok: false, message: "Check the highlighted fields.", fieldErrors: errors },
      { status: 400 },
    );
  }

  const result = await saveSecret(params.vaultName, params.secretName, {
    version,
    value,
    contentType,
    enabled: form.get("enabled") === "on",
    notBefore,
    expiresOn,
    tags,
  });
  if (!result.ok) {
    return data<ActionResult>({ ok: false, message: result.message }, { status: result.status });
  }
  return data<ActionResult>({
    ok: true,
    message: result.unchanged
      ? "Nothing changed, so nothing was saved."
      : result.newVersion
        ? `Saved as a new version (${result.version.slice(0, 8)}…).`
        : "Saved. The current version was updated; no new version was created.",
  });
}

// Fixed format in UTC, like the list page.
function formatDate(iso: string | null) {
  return iso ? `${iso.slice(0, 10)} ${iso.slice(11, 16)}` : "—";
}

/** ISO timestamp to the `YYYY-MM-DDTHH:mm` a datetime-local input takes (UTC). */
function toInputDate(iso: string | null) {
  return iso ? iso.slice(0, 16) : "";
}

type Tag = { id: number; key: string; value: string };

export default function SecretEdit({ loaderData, actionData }: Route.ComponentProps) {
  const { vaultName, secretName } = loaderData;
  const listUrl = `/vaults/${vaultName}/secrets`;

  // Save result as a toast; field errors also show next to their fields.
  useEffect(() => {
    if (!actionData) return;
    if (!actionData.ok) toast.error(actionData.message, { duration: 10_000 });
    else if (actionData.message.startsWith("Nothing")) toast.info(actionData.message);
    else toast.success(actionData.message);
  }, [actionData]);

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <Button asChild variant="link" className="h-auto px-0">
        <Link to={listUrl}>
          <ArrowLeft /> Secrets in {vaultName}
        </Link>
      </Button>
      <h1 className="mt-2 font-heading text-2xl font-semibold">
        Edit <span className="font-mono">{secretName}</span>
      </h1>
      <Suspense fallback={<FormSkeleton />}>
        <Await resolve={loaderData.secret}>
          {(result) =>
            result.ok ? (
              // key: a fresh form (and state) after every save
              <SecretForm
                key={`${result.secret.version}/${result.secret.updatedOn}`}
                secret={result.secret}
                listUrl={listUrl}
              />
            ) : (
              <div className="mt-6 rounded-lg bg-destructive/10 px-4 py-3 text-destructive">
                <p>{result.message}</p>
                <Button asChild variant="link" className="mt-1 h-auto px-0">
                  <Link to={listUrl}>
                    <ArrowLeft /> Back to the list
                  </Link>
                </Button>
              </div>
            )
          }
        </Await>
      </Suspense>
    </main>
  );
}

function FormSkeleton() {
  return (
    <div className="mt-1" aria-busy="true" aria-label="Loading secret">
      <Skeleton className="h-5 w-96 max-w-full" />
      <Skeleton className="mt-8 h-4 w-16" />
      <Skeleton className="mt-2 h-9" />
      <div className="mt-6 grid gap-6 sm:grid-cols-2">
        {[0, 1, 2, 3].map((i) => (
          <div key={i}>
            <Skeleton className="h-4 w-28" />
            <Skeleton className="mt-2 h-9" />
          </div>
        ))}
      </div>
      <Skeleton className="mt-6 h-4 w-12" />
      <Skeleton className="mt-2 h-8 w-80 max-w-full" />
    </div>
  );
}

function SecretForm({ secret, listUrl }: { secret: SecretDetail; listUrl: string }) {
  // Certificate-backed secrets are managed through their certificate.
  const readOnly = secret.managed;

  const initial = {
    value: secret.value ?? "",
    contentType: secret.contentType ?? "",
    enabled: secret.enabled,
    notBefore: toInputDate(secret.notBefore),
    expiresOn: toInputDate(secret.expiresOn),
    tags: Object.entries(secret.tags).map(([key, value], id) => ({ id, key, value })),
  };
  const [form, setForm] = useState(initial);
  const [showValue, setShowValue] = useState(false);
  const [nextTagId, setNextTagId] = useState(initial.tags.length);

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((f) => ({ ...f, [key]: value }));
  const setTag = (id: number, change: Partial<Tag>) =>
    set("tags", form.tags.map((t) => (t.id === id ? { ...t, ...change } : t)));
  const strip = (f: typeof form) => ({ ...f, tags: f.tags.map(({ key, value }) => ({ key, value })) });
  const dirty = JSON.stringify(strip(form)) !== JSON.stringify(strip(initial));
  const valueChanged = form.value !== initial.value;
  // Key Vault can only remove a date by writing a new version.
  const clearsDate =
    (initial.notBefore !== "" && form.notBefore === "") ||
    (initial.expiresOn !== "" && form.expiresOn === "");

  const navigation = useNavigation();
  const saving = navigation.state !== "idle" && navigation.formMethod === "POST";
  const actionData = useActionData<typeof action>();
  const fieldErrors = actionData && !actionData.ok ? (actionData.fieldErrors ?? {}) : {};
  const errorText = (field: Field) =>
    fieldErrors[field] ? (
      <p id={`${field}-error`} className="text-sm text-destructive">
        {fieldErrors[field]}
      </p>
    ) : null;
  const invalid = (field: Field) =>
    fieldErrors[field]
      ? { "aria-invalid": true as const, "aria-describedby": `${field}-error` }
      : {};

  // Unsaved changes: a dialog before leaving the page, the browser's own
  // prompt before closing the tab or reloading.
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && !saving && currentLocation.pathname !== nextLocation.pathname,
  );
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  return (
    <>
      <p className="mt-1 text-sm text-muted-foreground">
        Version <span className="font-mono">{secret.version ?? "—"}</span> ·
        created {formatDate(secret.createdOn)} · updated{" "}
        {formatDate(secret.updatedOn)} · times in UTC
      </p>

      {readOnly && (
        <p className="mt-4 rounded-lg bg-muted px-3 py-2 text-sm">
          This secret belongs to a certificate. Change the certificate instead;
          the secret is shown read-only.
        </p>
      )}

      <Form method="post" className="mt-6 flex min-w-0 flex-col gap-6">
        <input type="hidden" name="version" value={secret.version ?? ""} />
        {/* Only a changed value is sent: no value means "keep it". */}
        {valueChanged && <input type="hidden" name="value" value={form.value} />}
        {/* min-w-0: a fieldset is as wide as its widest content by default, which
            would let long value lines stretch the page instead of scrolling. */}
        <fieldset disabled={readOnly} className="flex min-w-0 flex-col gap-6">
          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex items-center justify-between">
              <Label id="value-label" asChild>
                <span>Value</span>
              </Label>
              {secret.value !== null && (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => setShowValue((v) => !v)}
                  aria-controls="value"
                  aria-expanded={showValue}
                >
                  {showValue ? <EyeOff /> : <Eye />}
                  {showValue ? "Hide value" : "Show value"}
                </Button>
              )}
            </div>
            {secret.value === null ? (
              <p className="rounded-lg border border-dashed px-3 py-2 text-sm text-muted-foreground">
                This secret is disabled, so Key Vault does not return its value.
              </p>
            ) : showValue ? (
              <div id="value" className="min-w-0">
                <SecretValueEditor
                  labelledBy="value-label"
                  value={form.value}
                  onChange={(value) => set("value", value)}
                />
              </div>
            ) : (
              <button
                type="button"
                id="value"
                onClick={() => setShowValue(true)}
                aria-labelledby="value-label"
                className="h-9 rounded-lg border border-input px-3 text-left font-mono text-sm tracking-widest text-muted-foreground hover:bg-muted dark:bg-input/30"
              >
                ••••••••••••
              </button>
            )}
            {valueChanged && !showValue && (
              <p className="text-sm text-muted-foreground">The value has unsaved changes.</p>
            )}
            {errorText("value")}
          </div>

          <div className="grid gap-6 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="contentType">Content type</Label>
              <Input
                id="contentType"
                name="contentType"
                value={form.contentType}
                onChange={(e) => set("contentType", e.target.value)}
                placeholder="e.g. application/json"
                {...invalid("contentType")}
              />
              {errorText("contentType")}
            </div>
            <div className="flex items-end gap-2 pb-2">
              <Checkbox
                id="enabled"
                name="enabled"
                checked={form.enabled}
                onCheckedChange={(checked) => set("enabled", checked === true)}
              />
              <Label htmlFor="enabled">Enabled</Label>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="notBefore">Activation date (UTC)</Label>
              <Input
                id="notBefore"
                name="notBefore"
                type="datetime-local"
                value={form.notBefore}
                onChange={(e) => set("notBefore", e.target.value)}
                {...invalid("notBefore")}
              />
              {errorText("notBefore")}
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="expiresOn">Expiration date (UTC)</Label>
              <Input
                id="expiresOn"
                name="expiresOn"
                type="datetime-local"
                value={form.expiresOn}
                onChange={(e) => set("expiresOn", e.target.value)}
                {...invalid("expiresOn")}
              />
              {errorText("expiresOn")}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <Label asChild>
              <span>Tags</span>
            </Label>
            {form.tags.length === 0 && (
              <p className="text-sm text-muted-foreground">No tags.</p>
            )}
            {form.tags.map((tag, i) => (
              <div key={tag.id} className="flex gap-2">
                <Input
                  name="tagKey"
                  value={tag.key}
                  onChange={(e) => setTag(tag.id, { key: e.target.value })}
                  placeholder="Name"
                  aria-label={`Tag ${i + 1} name`}
                  className="font-mono"
                  {...invalid("tags")}
                />
                <Input
                  name="tagValue"
                  value={tag.value}
                  onChange={(e) => setTag(tag.id, { value: e.target.value })}
                  placeholder="Value"
                  aria-label={`Tag ${i + 1} value`}
                  className="font-mono"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground hover:text-destructive"
                  onClick={() => set("tags", form.tags.filter((t) => t.id !== tag.id))}
                  aria-label={`Remove tag ${tag.key || i + 1}`}
                >
                  <X />
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="self-start"
              onClick={() => {
                set("tags", [...form.tags, { id: nextTagId, key: "", value: "" }]);
                setNextTagId((n) => n + 1);
              }}
            >
              <Plus /> Add tag
            </Button>
            {errorText("tags")}
          </div>
        </fieldset>

        <div className="flex items-center gap-3 border-t pt-6">
          <Button type="submit" disabled={readOnly || !dirty || saving}>
            {saving ? (
              <>
                <Loader2 className="animate-spin" /> Saving…
              </>
            ) : (
              "Save"
            )}
          </Button>
          <Button asChild variant="ghost">
            <Link to={listUrl}>Cancel</Link>
          </Button>
          <span className="text-sm text-muted-foreground">
            {dirty
              ? valueChanged || clearsDate
                ? "Unsaved changes · saving creates a new version"
                : "Unsaved changes · saving updates the current version"
              : "No changes"}
          </span>
        </div>
      </Form>

      <AlertDialog open={blocker.state === "blocked"}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Leave without saving?</AlertDialogTitle>
            <AlertDialogDescription>
              Your changes to this secret have not been saved and will be lost.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => blocker.reset?.()}>Stay</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => blocker.proceed?.()}>
              Leave
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

export function ErrorBoundary({ error, params }: Route.ErrorBoundaryProps) {
  const message = isRouteErrorResponse(error)
    ? String(error.data)
    : "Something went wrong while reading the secret.";

  return (
    <main className="mx-auto max-w-xl px-6 pt-24">
      <h1 className="font-heading text-xl font-semibold">
        Could not open <span className="font-mono">{params.secretName}</span>
      </h1>
      <p className="mt-3 text-muted-foreground">{message}</p>
      <Button asChild variant="link" className="mt-6 h-auto px-0">
        <Link to={`/vaults/${params.vaultName}/secrets`}>
          <ArrowLeft /> Back to the secrets in {params.vaultName}
        </Link>
      </Button>
    </main>
  );
}
