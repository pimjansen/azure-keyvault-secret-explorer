# Azure Key Vault Explorer: agent instructions

Read this file before you start work. It holds the project's scope, the stack, its rules and a log of what has been done. Keep it current: see "Keeping this file up to date" at the end.

## Scope

A web application for browsing and managing Azure Key Vault content (secrets, keys and certificates).

**Built so far:**
- Listing all secrets in one vault: names and metadata only, **never values**. Enter a vault name on `/`, which redirects to `/vaults/:vaultName/secrets`. On the first visit to a vault, the first secrets show after about 1-2 s and the rest stream in. The complete list is then saved on the server (memory + disk) and shown instantly on later visits, also after a restart. It changes only when someone presses Refresh: the saved list stays visible with a "Refreshing… N fetched" count until the new list is complete.

- Editing and **saving** a secret: the wrench icon on each row opens `/vaults/:vaultName/secrets/:secretName`. It has the value (hidden until "Show value"), content type, enabled, activation and expiration dates (UTC), and tags. Certificate-backed secrets are read-only, and disabled secrets show no value (Key Vault refuses to return it).
- **Deleting** a secret: the trash icon on each row asks for confirmation in a dialog, then soft-deletes. Never purges.
- **Recent vaults** on the start page, under the input: the last 10 opened vaults (newest first), each with its saved secret count and fetch time, and an X to remove it from the list (only from the list: the saved secret list stays).
- **Sign-in inside the app**: "Sign in with Microsoft" on the start page (authorization code + PKCE, the same browser flow as `az login`), tokens for Key Vault only, kept in the cache folder so a restart or `kv update` keeps you signed in; sign out on the start page. Pages that talk to Key Vault send signed-out visitors to sign-in and back.
- **Docker image + `kv` command**: a plain Node image (no Azure CLI, ~310 MB on disk, ~70 MB download). The `kv` shell function (`scripts/kv.sh`, installed with `scripts/install.sh` via `curl … | sh`, or pasted from the README) starts it on `127.0.0.1:4280` and opens the browser; users need only Docker and the public image: no Azure CLI, no clone. `Taskfile.yml` holds the dev, Docker and publish tasks.

**Not built yet:** creating secrets, version history, recovering deleted secrets, keys, certificates, listing vaults. Record new scope under "Decisions" as it is agreed.

## Stack

| Part | Choice |
| --- | --- |
| Framework | React Router 8.5, **framework mode** (`@react-router/dev`, `react-router.config.ts`) |
| Rendering | SSR on (`ssr: true` in `react-router.config.ts`) |
| UI | React 19, Tailwind CSS 4 (Vite plugin, `app/app.css`), **shadcn/ui** (style `radix-nova`, Radix base, neutral, `components.json`), lucide-react icons, Sonner toasts, Geist font (bundled) |
| Azure | `@azure/msal-node` (`PublicClientApplication`, in-app sign-in, `app/lib/auth.server.ts`), `@azure/keyvault-secrets` (`SecretClient`) with the app's own `TokenCredential`, server-side only. No `@azure/identity` |
| Build | Vite 8 |
| Language | TypeScript 5.9, `strict` |
| Runtime | **Node 26 only** (`engines.node: ">=26 <27"`, `.nvmrc`) |
| Package manager | **pnpm 12.23.0 only** (`packageManager` in `package.json`) |
| Container | `Dockerfile`: build stage `node:26-trixie-slim` (on `$BUILDPLATFORM`, pnpm via `npm i -g`, Node 26 has no Corepack); runtime `node:26-alpine` with the production `node_modules` and `build/`. ~310 MB on disk (257 MB is the Node base, 141 MB of it the `node` binary; the app ~44 MB), ~70 MB compressed. Published multi-arch (amd64 + arm64) as the public image `ghcr.io/pimjansen/azure-keyvault-secret-explorer` |
| Lint | ESLint 10 (flat config, `eslint.config.js`): `@eslint/js` recommended, `typescript-eslint` recommended, `eslint-plugin-react-hooks` 7 recommended (React Compiler rules; `exhaustive-deps` as error). `app/components/ui/` (generated) is not linted. No jsx-a11y: it does not support ESLint 10 yet |
| Tests | Vitest 5 (`vitest.config.ts`, separate from `vite.config.ts`), node environment, tests next to the code as `app/**/*.test.ts` |
| Tasks | [Task](https://taskfile.dev) 3 (`Taskfile.yml`) |
| CI | GitHub Actions: `ci.yml` (pull requests and `main`), `release.yml` (tags `v*.*.*` to GHCR). Actions pinned to commit SHAs with the version in a comment |

## Rules

- **The repository is public.** Never write internal names into it: vault names, subscription, tenant or identity names, other company applications, registry names, or anything read from a real vault. Describe test runs neutrally (for example "the small test vault"). The `.cache/` folder holds real vault metadata and stays out of git and Docker.
- **Use pnpm, never npm or yarn.** Do not create `package-lock.json` or `yarn.lock`. The only lockfile is `pnpm-lock.yaml`.
- **Stay on Node 26.** `engineStrict: true` in `pnpm-workspace.yaml` makes installs fail on any other version. Keep `engines`, `.nvmrc`, the Docker base image and `@types/node` (`^26`) in step.
- pnpm 12 reads its settings from `pnpm-workspace.yaml`, not `.npmrc`. Put new pnpm settings there.
- **Use framework mode patterns only.** Before you change routing, loaders, actions, forms or rendering, read `.agents/skills/react-router/SKILL.md` and `references/framework-mode.md`. They came with the template.
- Declare routes in `app/routes.ts` (config-based, not file-based). Put route modules in `app/routes/`.
- Route modules take their types from the generated `./+types/<route>`, for example `import type { Route } from "./+types/home"`. `pnpm typecheck` runs `react-router typegen` first.
- Import from `app/` with the `~/` alias, for example `~/welcome/welcome`.
- Code that must stay on the server, such as Azure credentials or SDK clients, goes in `*.server.ts` files or a `.server/` folder, so it never reaches the client bundle. All Azure calls go through `app/lib/keyvault.server.ts`, called from loaders and actions.
- **Secret values reach the browser only on the edit page** (`readSecretDetail`). Listing uses `listPropertiesOfSecrets()`, which returns no values. The edit page's loader returns at once: it checks the names (`checkSecretTarget`, 400 right away), then streams `readSecretDetail(...)`, which never rejects and resolves to `{ ok: true, secret } | { ok: false, status, message }`. The page renders a skeleton inside `<Suspense>`/`<Await>`. Because errors arrive after the page, a missing secret shows its message with HTTP 200. The edit page reads fresh on every visit, never caches or logs the value, sends `Cache-Control: no-store` (route `headers` export, which also covers `.data` requests), and keeps the value hidden until the user clicks "Show value". Keep all of that when changing it, and never put values in snapshots.
- Check vault names with `isValidVaultName` and secret names with `isValidSecretName` (`app/lib/vault-name.ts`) before calling Azure. This also keeps requests on `*.vault.azure.net`.
- Azure errors go through `describeError(error, target)`, where the target is a vault name (listing) or `{ vault, secret }` (one secret). They become `data(message, { status })` responses (401 sign-in, 403 permission, 404 vault or secret not found, 400 bad name, 502 other) and render in the route's `ErrorBoundary`.
- Page width: all pages use `max-w-5xl` (the user's wish: no full width). The home page uses `max-w-xl`.
- List table (shadcn `Table`): one line per row (`whitespace-nowrap`, the shadcn default). Columns: Name (`w-full`, with badges for *disabled*, *certificate* and the content type, only when relevant), Updated and Expires (both `min-w-40`, so they are equally wide and a lone "—" is not cramped), and actions (pinned with `sticky right-0 bg-background`). **No tags in the list** (the user's choice: the action buttons must always be visible). Tags are shown and edited on the edit page. Status and Content type are badges, not columns. Checked at 1280 and 900 px with both vaults: no horizontal scroll, icons inside the page.
- Everything clickable shows a pointer cursor. Tailwind 4 dropped the pointer default for buttons, so a global base rule in `app/app.css` restores it. shadcn's disabled buttons use `pointer-events: none`, so they show no cursor change. New interactive elements that are not a button, link, `summary`, `select`, checkbox, radio or a checkbox/radio label need `cursor-pointer` themselves.
- Secret values are often whole config files: in a typical vault, 20-92 lines, about a third JSON, lines up to 271 characters. Edit them with `SecretValueEditor` (`app/components/secret-value-editor.tsx`), a **CodeMirror 6** editor (no React wrapper library). The editor setup lives in `app/components/code-editor.client.ts`, which is browser-only and dynamically imported when the editor mounts, so CodeMirror (~120 KB gzip) only loads after "Show value". It grows to fit, keeps line numbers fixed while long lines scroll sideways, has a "Wrap long lines" toggle, highlights JSON or key=value (`detectLanguage`, highlighting only), marks trailing whitespace red, and has search (Ctrl/Cmd+F), folding and undo. It follows `prefers-color-scheme` (One Dark in dark mode). A hidden input mirrors the value for the future save. Long lines must scroll **inside** the editor (`.cm-scroller` `overflow-x: auto`), never widen the page. Every ancestor needs `min-w-0`, and that includes the form's `<fieldset>`, which browsers size to its widest content by default. React never renders children into CodeMirror's host `div`. Never reformat a value automatically: whitespace is part of the secret.
- To check a component that shows secret values visually, render it with made-up data on a temporary route and remove that route afterwards. Never screenshot real values.
- **Use shadcn/ui for all UI building blocks** (the user's choice): `Button` (also as `asChild` around a `Link`), `Input`, `Label`, `Checkbox`, `Badge`, `Table`, `Skeleton`, `Tooltip`, `AlertDialog` for every confirmation (never `window.confirm`), and `toast` from `sonner` for results (save, delete, refresh). Add components with `pnpm dlx shadcn@latest add <name>`; they land in `app/components/ui/`. Colours use the theme tokens (`text-muted-foreground`, `bg-muted`, `border-input`, `text-destructive`…), not raw `gray-*`/`blue-*`.
- **Dark mode follows the operating system** (`prefers-color-scheme`). shadcn's init adds `@custom-variant dark (&:is(.dark *))` and a `.dark {}` block. Both were changed: the variant line is removed, and the dark tokens sit in `@media (prefers-color-scheme: dark) { :root { … } }`. Re-check this after any `shadcn init`/theme update. `sonner.tsx` uses `theme="system"` (no `next-themes`).
- **Colour palette, 60/30/10** (the user's choice), as tokens in `app/app.css`: cream `#EEE5D4` (60%: backgrounds), dark green `#1D4A35` (30%: text, buttons, borders), red `#F2462E` (10%: extreme highlights only: the page's one main call to action, keyboard focus (`--ring`), toggled tools, errors (`--destructive`)). Dark mode swaps cream and green; red stays. Every other token is a tint of these three (mix or transparency), never a new hue. Red is `--highlight`/`--highlight-foreground` (`bg-highlight`, `text-highlight`): use it sparingly. The main call to action is `<Button variant="cta">` (added to `ui/button.tsx`): today "Sign in with Microsoft" on the start page when signed out, otherwise "List secrets", and "Save" on the edit page: one per page. Toggled tools use it when on: the "Wrap long lines" checkbox and "Hide value"; form checkboxes such as Enabled stay green. The CodeMirror editor takes its gutter, active line, selection, cursor and trailing-space colours from the tokens; syntax colours stay CodeMirror's. Red on cream is 2.95:1 and red on green 2.73:1: fine for fills, rings and icons, too weak for long red text, so keep red text short (one line of error, a date).
- **Depth, not flat** (the user's point): every page has the green **app bar** (`AppBar` in `root.tsx`: name linking to `/`, the signed-in account and Sign out; the root `loader` returns `currentUser()`). Content sits on **cards**: `rounded-xl border bg-card shadow-sm` (cream lighter than the page). Used for the start page's form, sign-in box and recent vaults, the secrets table (header row `bg-muted`) and the edit form. Shadows are tinted with the palette (`--shadow-color`: green in light, black in dark), set via `--shadow-xs/sm/md` in `app/app.css`. Sticky table cells take the background of what they sit on (`bg-card` rows, `bg-muted` header). Main buttons carry a small shadow (`default`, `cta`).
- **App icon** (`public/`, linked in `root.tsx` `links`, plus `manifest.webmanifest` and `<meta name="theme-color">`): the palette's green rounded square with a cream key and a red dot in its ring. Two drawings: `favicon.svg` is the bold one-tooth key for tabs (readable at 16 px), `icon.svg` the two-tooth key for large sizes. `favicon.ico` (16/32/48, PNG inside), `apple-touch-icon.png` (180, full square: iOS rounds it), `icon-192.png`, `icon-512.png` and `icon-maskable-512.png` (full bleed, key inside the 80 % safe zone) are rendered from those and from `design/icons/` (sources of the full-square variants). They were rendered with headless Chrome (playwright-core, outside the repo; the build has no icon step). Re-render all of them when the drawing or the palette changes, and check the 16 px version magnified.
- Icons come from `lucide-react`. Icon-only buttons get an `aria-label` and a `Tooltip`.
- Fonts: Geist via `@fontsource-variable/geist` (bundled). No Google Fonts requests.
- Send dates to the browser as ISO strings and format them in UTC with a fixed format. Work out anything that depends on "now" (such as `expired`) in the loader, so server and client render the same markup.
- **Key Vault listing is slow because of soft-deleted secrets.** The list API pages through deleted secrets as well and returns pages that are empty or nearly empty. There is no filter, the page size is at most 25, and pages must be fetched one after another (each `nextLink` comes from the previous response). A test vault with 181 live + 907 deleted secrets gave 44 pages, ~15-20 s. The management API (`management.azure.com …/vaults/{v}/secrets`) is no faster (3 items on its first page). Do not try to make the listing itself faster. Design around it: stream, cache, show progress.
- Secret listings are `SecretListing` objects in `keyvault.server.ts`. One background run per vault runs to completion even if the request goes away and is shared by concurrent requests. On success it replaces the vault's **snapshot**. On failure the old snapshot stays.
- Snapshots (`{ completedAt, items }`) never expire. They live in memory and in `.cache/keyvault/<vault>.json` (override with `KEYVAULT_CACHE_DIR`), written atomically (tmp + rename) with mode 0600, folder 0700. They hold metadata only, never values, and `.cache/` is in `.gitignore` and `.dockerignore`. Bump `SNAPSHOT_VERSION` when the shape of `SecretSummary` changes. Old files are then ignored and fetched again.
- The loader has two modes. `cached`: returns the snapshot at once, and if a refresh is running, a progress stream (counts only). When that finishes without error, the browser calls `revalidator.revalidate()` to load the new snapshot. `first-load`: no snapshot yet, so it awaits the first non-empty page and streams the rest as a chain of promises (`{ items, count, next }`). Streamed promises never reject: errors travel as an `error` field.
- The `action` (Refresh) only starts a background listing (`refreshVault`) and returns at once.
- `expired` is not stored. The loader works it out at request time, because a snapshot can be days old.
- `app/entry.server.tsx` (from `react-router reveal entry.server`) raises `streamTimeout` from 5 s to 120 s for those streams. A vault that takes longer than that shows the partial list plus an error.
- Bots, including `curl` with its default user agent, get the fully loaded page (`onAllReady` in `entry.server.tsx`). To test streaming with `curl`, send a browser `User-Agent`.
- **Request guard** (`app/lib/request-guard.server.ts`, run by the root `middleware` in `root.tsx`). The app acts with one signed-in Azure account for whoever can reach it (no per-browser session), so it must only answer the user's own browser. Every request's `Host` must be `localhost`, `127.0.0.1` or `[::1]` (plus `ALLOWED_HOSTS`, comma-separated), against DNS rebinding. Non-GET/HEAD requests are refused when `Sec-Fetch-Site` is not `same-origin`/`none` or the `Origin` host differs from `Host` (CSRF). Refusals are 403. React Router's own cross-origin action check can answer 400 first; either way the action does not run. Keep both checks when adding routes or actions.
- Recent vaults live in `.cache/keyvault/_recent.json` (`app/lib/recent-vaults.server.ts`), same folder and file mode as the snapshots, at most 10, names validated on read. A vault is recorded by the list loader only after it loaded without error (`void recordRecentVault(...)`), so typos never show up. Writes are serialised through a promise queue and atomic. The file name starts with `_`, which can never be a vault name, so it cannot clash with a snapshot.
- **Sign-in** (`app/lib/auth.server.ts`): MSAL `PublicClientApplication`, authorization code with PKCE, authority `organizations` (or `KV_TENANT_ID`), client ID of the Azure CLI's public client (`04b07795-…`, as Microsoft's SDKs use it; `KV_CLIENT_ID` overrides). **Only ever request `https://vault.azure.net/.default`**: never add Graph, ARM or other scopes without the user's decision. Microsoft only accepts `http://localhost:<port>` without a path as return address for that client, so `redirectUriFor` always builds that (port from the request's Host) and the home loader finishes the sign-in (`isSignInReturn`, `finishSignIn`). Pending sign-ins (state → PKCE verifier, return path) live in server memory for 10 minutes and are single-use; `returnTo` passes `safeReturnTo` (local paths only). One account at a time. The token cache (with the refresh token) is `_auth.json` in the cache folder, written atomically with mode 0600; sign-out removes the accounts and the file. The cache plugin must **read the file before every cache access** (`"{}"` when there is none): MSAL clears its memory and restores it from the plugin before each silent token request, so a plugin that reads only once wipes any sign-in made after start-up. Token failures that need a new sign-in are logged with MSAL's error code only. The `credential` uses the tenant from Key Vault's challenge (vaults in other tenants, guest access) as authority **and** as the account's `tenantId`: MSAL looks up cached tokens by the account's tenant, so with only the authority it returns the home tenant's token and Key Vault answers 401 "AKV10032: Invalid issuer". MSAL then lists the account once per tenant; `account()` picks the home entry (`homeAccountId` ends in `.<tenantId>`). No account or `InteractionRequiredAuthError` → `SignInRequiredError` (401 via `describeError`), shown with a "Sign in again" button (`SignInAgain`, messages in `app/lib/sign-in.ts`). Loaders of pages that talk to Key Vault call `requireSignIn(request)` first. Links to `/auth/login` use `reloadDocument` (it redirects to Microsoft). The real Microsoft round trip cannot be tested automatically: `auth.server.test.ts` fakes MSAL.
- **Docker**: the image is Node and the app only. Sign-in, snapshots and recent vaults go to the `/data` volume (`KEYVAULT_CACHE_DIR=/data/keyvault`). Always publish the port on `127.0.0.1` only. The production dependencies have no native addons, which is why the build stage can run on the build platform and its `node_modules` be copied into another architecture. Re-check that when adding dependencies. Build-only packages (shadcn, CodeMirror, fonts, `tw-animate-css`, `lucide-react`) are devDependencies, so they stay out of the image: client code is bundled, and `lucide-react` is bundled into the server build too (`ssr.noExternal` in `vite.config.ts`). A package the server build imports at runtime must be a dependency (check the imports at the top of `build/server/index.js`).
- **`kv` is a shell function, not a script** (the user's wish: only the image, nothing else). `scripts/kv.sh` holds it; the README shows the same text for pasting into `~/.zshrc`/`~/.bashrc`, and `scripts/kv.test.ts` fails when they differ, when the default image differs from `IMAGE` in `Taskfile.yml`, or when the port is not bound to 127.0.0.1. Change `scripts/kv.sh` and copy it into the README. **Installer** (`scripts/install.sh`, POSIX `sh`: it runs under dash on Linux): downloads `kv.sh` from `main` to `~/.config/kv/kv.sh`, refuses a download without `kv() {`, adds one guarded load line (with a marker comment) to `~/.zshrc`, `~/.bashrc` or, for bash on macOS, `~/.bash_profile`, is idempotent (run again = update), warns about an existing `alias kv=` (it would hide the function), and `--uninstall` removes exactly its lines and the file. It never touches Docker images or volumes. `scripts/install.test.ts` runs it with `sh` against a temporary HOME. It must work in bash and zsh (no arrays, no `[[ ]]`-only features). Settings: `KV_IMAGE` (default `ghcr.io/pimjansen/azure-keyvault-secret-explorer:latest`), `KV_PORT` (4280). Container `kv-explorer`, volume `kv-explorer-data`. `task docker:run`/`docker:stop` source it with the local image; `task kv:shell` prints it.
- **Versions are git tags** (`vX.Y.Z`, semantic versioning); `package.json` has no `version` (the user's choice: `task release` asks for the bump). `scripts/release` (via `task release`, or `task release -- patch|minor|major|X.Y.Z`) only runs on a clean `main` equal to `origin/main`, shows the commits since the latest stable tag, offers the next patch/minor/major, refuses invalid, existing or older versions and an already released commit, asks for confirmation, then pushes only the tag (no commit, so it works with a protected `main`). `release.yml` refuses a tag that is not a version or not on `main` (checkout with full history), runs the same checks as CI, then builds each platform **natively** (no QEMU: `ubuntu-24.04` for amd64, `ubuntu-24.04-arm` for arm64, free for public repositories), starts each image on its own platform, pushes them by digest (with provenance and SBOM), and a last job combines both into one multi-platform image tagged `:<version>`, `:<major>.<minor>`, `:<major>` and `:latest` (not for pre-release tags). It warns if the package is not publicly pullable. `task docker:publish` is the manual fallback from this machine (needs `task docker:login`, which logs in to ghcr.io with `gh auth token`).
- **CI must stay green on pull requests** (`ci.yml`): `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, and a native Docker build on amd64 and on arm64 that starts the container and loads `/` (needs no Azure login). The Docker build caches use one scope per architecture (`scope=amd64|arm64`), shared by CI and release, so a release after green CI builds from cache. Run `task check` (the same four steps) before calling a change done.
- **Lint**: fix findings instead of disabling rules. The React Hooks rules mean: no `ref.current` reads or writes during render (update refs in an effect), no `setState` directly in an effect body (derive the state, or set it in an event handler or async callback), and callbacks an effect must not re-run for go through `useEffectEvent` (see `useLiveSecrets` in `vault-secrets.tsx`).
- **Tests** run without Azure: `@azure/msal-node` (in `auth.server.test.ts`), `./auth.server` and `@azure/keyvault-secrets` are mocked with `vi.mock` (see `keyvault.server.test.ts`), and `KEYVAULT_CACHE_DIR` points to a fresh temporary folder (set in `vitest.config.ts`), so tests never touch `.cache/`. Use made-up names and values only. Keep logic testable by putting it in pure modules in `app/lib/` (as with `secret-form.server.ts` and `detect-language.ts`) instead of inside route modules or the CodeMirror module. New behaviour in `app/lib/` gets a test.
- The repository uses **SHA-256** object format (like the GitHub repository). `actions/checkout` must be v7 or later, which detects it; older versions fail. Some other git tools do not support SHA-256 yet.
- To test locally, sign in in the app (any port on `localhost`). The Azure CLI is not needed; `az keyvault list` is still a handy way to see which vaults your account can see.
- Before you call a change done, run `task check` (lint, typecheck, tests, build).

## Commands

```sh
pnpm install      # install (fails if not on Node 26)
pnpm dev          # dev server
pnpm typecheck    # react-router typegen + tsc
pnpm lint         # ESLint
pnpm test         # Vitest, once (pnpm test:watch to watch)
pnpm build        # production build to build/
pnpm start        # serve build/ with react-router-serve (PORT=... to change port)

task              # list all tasks (wrappers around the above, plus:)
task check        # lint + typecheck + test + build, like CI
task cache:clear  # delete saved secret lists and recent vaults (asks first)
task docker:build # image for this machine: azure-keyvault-explorer:local
task docker:run   # build, then start it the way kv does
task docker:stop
task release      # asks patch/minor/major, tags main as vX.Y.Z and pushes the tag: GitHub Actions publishes the image
task release -- minor   # same, without the question (patch | minor | major | 1.2.3 | 1.2.3-rc.1)
task docker:login # ghcr.io via the GitHub CLI, only for the manual fallback
task docker:publish  # manual fallback: multi-arch build here + push of this commit's release tag and :latest (asks first)
task kv:shell     # print the kv function for ~/.zshrc / ~/.bashrc
```

## Layout

```
app/
  root.tsx          # HTML shell, app bar (signed-in account, sign out), root loader (currentUser), error boundary, request-guard middleware
  entry.server.tsx  # SSR entry (revealed), streamTimeout 120 s
  routes.ts         # route config
  routes/
    home.tsx            # /  vault name form (GET ?vault=), redirects to the secrets page; recent vaults, action: remove-recent; sign-in/out box; finishes Microsoft's sign-in return (?code&state)
    auth-login.tsx      # /auth/login?returnTo=  redirects to Microsoft's sign-in
    auth-logout.tsx     # /auth/logout  action: sign out
    vault-secrets.tsx   # /vaults/:vaultName/secrets  cached/first-load modes, streamed table, filter, action: refresh | delete, delete dialog
    secret-edit.tsx     # /vaults/:vaultName/secrets/:secretName  streamed edit form, save action + validation, leave dialog, no-store
  components/
    ui/                 # shadcn/ui components (generated; adapt sparingly)
    secret-value-editor.tsx  # value editor component (CodeMirror host, wrap toggle, stats)
    code-editor.client.ts    # CodeMirror setup, browser-only, lazy-loaded
    sign-in-again.tsx        # "Sign in again" button for 401 errors
  lib/
    auth.server.ts      # in-app sign-in (MSAL): start/finish, requireSignIn, signOut, token cache (_auth.json), Key Vault credential
    sign-in.ts          # sign-in messages shared by server and client
    cache-dir.server.ts # CACHE_DIR (KEYVAULT_CACHE_DIR)
    keyvault.server.ts  # SecretClient per vault, SecretListing, snapshots, checkSecretTarget, readSecretDetail, saveSecret, deleteSecret, Azure error mapping
    recent-vaults.server.ts  # recent vaults list (_recent.json): record, remove, list with snapshot info
    secret-form.server.ts    # parse + validate the edit form (parseSecretForm, parseInputDate, limits)
    detect-language.ts       # detectLanguage() for the editor's highlighting (pure)
    *.test.ts                # Vitest unit tests next to the code they test
    request-guard.server.ts  # Host allowlist + Origin/Sec-Fetch-Site checks
    utils.ts            # cn() (shadcn)
    vault-name.ts       # isValidVaultName(), isValidSecretName() (shared server/client)
  app.css           # Tailwind entry
public/             # favicon.svg/.ico, icon.svg, app icon PNGs, manifest.webmanifest (copied to build/client)
design/icons/       # SVG sources of the full-square app icon variants (not served)
.cache/keyvault/    # saved secret lists per vault + _recent.json + _auth.json (sign-in) (gitignored)
.agents/skills/react-router/   # React Router reference docs for agents
scripts/kv.sh       # the kv shell function (start/open, stop, update, logs, status), copied into the README
scripts/kv.test.ts  # keeps the README copy, the image name and the 127.0.0.1 binding in step
scripts/install.sh  # curl | sh installer for kv (one file + one line in the shell startup file; --uninstall)
scripts/install.test.ts  # runs the installer against a temporary HOME
scripts/release     # semver release: pick the bump, tag main, push the tag (task release)
Taskfile.yml        # dev, lint, test, Docker, release and publish tasks
eslint.config.js    # ESLint flat config
vitest.config.ts    # Vitest config (temp cache dir, no React Router plugin)
.github/workflows/
  ci.yml            # pull requests + main: lint, typecheck, test, build, native Docker build + start on amd64 and arm64
  release.yml       # tags v*.*.*: checks, native build + start per platform, push by digest, combine into one multi-arch image on GHCR
react-router.config.ts
vite.config.ts
pnpm-workspace.yaml # pnpm settings (engineStrict)
Dockerfile          # Node (alpine) runtime image, see Stack and Rules
.dockerignore
README.md           # user-facing: running with kv, security, development, publishing
```

## Decisions

- **2026-12-04:** Colour palette cream `#EEE5D4` / dark green `#1D4A35` / red `#F2462E` in a 60/30/10 split, red only for extreme highlights (the user's choice). Dark mode keeps following the OS, with cream and green swapped (my default; the user did not specify dark mode).
- **2026-12-04:** Users sign in inside the app with their own Microsoft account (the user's choice, over keeping the Azure CLI in the image or mounting its token cache). Replaces the Azure CLI in the image and `DefaultAzureCredential`. The image only needs Docker on the user's machine and drops from ~1.35 GB to ~310 MB. Tokens are requested for Key Vault only. The Azure CLI's public client ID is the default, so no app registration is needed; `KV_CLIENT_ID`/`KV_TENANT_ID` allow an own registration or tenant.
- **2026-12-03:** The code is a **public** GitHub repository (`pimjansen/azure-keyvault-secret-explorer`, SHA-256). The image is published **publicly on GHCR** (`ghcr.io/pimjansen/azure-keyvault-secret-explorer`, amd64 + arm64) by GitHub Actions on version tags, with the built-in `GITHUB_TOKEN` (the user's choice; replaces the Docker Hub plan). The `kv` alias runs it and opens the browser.
- **2026-12-03:** Every pull request must pass CI (`ci.yml`): lint, typecheck, tests, build and a Docker build that starts (the user's wish).
- **2026-12-03:** Inside the container, Azure access goes through the Azure CLI installed in the image, using the host's mounted `~/.azure` (the user's choice, over passing tokens or a service principal). The price is a ~1.3 GB image. *Replaced on 2026-12-04 by in-app sign-in.*
- **2026-12-03:** The app only serves `localhost` and refuses cross-site writes (request guard), because it acts with the user's own Azure identity.
- **2026-12-03:** Recent vaults on the start page, removable by hand (the user's wish). Stored server-side next to the snapshots, not in the browser, so they survive in the Docker volume.
- **2026-12-03:** React Router in framework mode, from the official `create-react-router` template.
- **2026-12-03:** SSR stays on (template default).
- **2026-12-03:** pnpm (12.23.0) instead of npm. Node restricted to 26, enforced with `engineStrict`.
- **2026-12-03:** Azure access runs on the server with `DefaultAzureCredential`: `az login` locally, managed identity or service principal env vars when deployed. The app has no sign-in of its own yet, so every user acts with the server's identity. This was a default, not an explicit choice by the user, and can be revisited (see Open questions). *Replaced on 2026-12-04 by in-app sign-in.*
- **2026-12-03:** The user names the vault (form, then URL `/vaults/:vaultName/secrets`). Listing vaults through Azure Resource Manager is not built.
- **2026-12-03:** Saving works the way the Azure portal does. A changed value creates a new version (`setSecret`) with all properties. Changed properties update the current version in place (`updateSecretProperties`). A cleared date also creates a new version with the same value, because the SDK cannot remove a date (undefined is not sent). Dates the user left at the same minute keep their exact stored value. Saving is refused with 409 if the version changed since the page was opened (the form posts `version`). The form only posts `value` when it changed. "Nothing changed" makes no write.
- **2026-12-03:** Delete soft-deletes only (`beginDeleteSecret`, without waiting for the poller). 404 counts as already deleted. The secret is removed from the snapshot. Never purge.
- **2026-12-03:** shadcn/ui for all UI (buttons, dialogs, confirmations, toasts, inputs, table), on the user's request.
- **2026-12-03:** Editing happens on its own page per secret, opened from a wrench icon in the list. Saving is a later step (the user's choice). The form already posts the fields `value`, `contentType`, `enabled`, `notBefore`, `expiresOn`, `tagKey[]` and `tagValue[]` for the future `action`.
- **2026-12-03:** Secret lists are kept until someone refreshes them by hand (the user's choice: re-listing takes ~20 s, so it should not happen on its own). They are saved to disk so they survive a restart. This replaced the 5-minute cache.
- **2026-12-03:** Slow vaults are handled by streaming plus a server-side cache with a Refresh button. Making the listing itself faster is not possible from the app (see Rules).
- **2026-12-03:** The secret list shows metadata only (name, enabled, content type, certificate-backed, updated, expires/expired, tags). Values are not fetched.

## Log

Newest at the top. One entry per piece of work: what changed and why.

- **2026-12-04:** Own favicon and app icon in the palette (the user's wish: the React Router icon did not fit).
  - **Design:** green rounded square, cream key, red dot in the key's ring (the 10 % highlight). A bolder one-tooth variant for tabs, because the detailed key blurred at 16 px (compared magnified at 16 and 32 px).
  - **Files:** `favicon.svg`, `favicon.ico` (16/32/48), `apple-touch-icon.png`, `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `icon.svg`, `manifest.webmanifest`; `links` and `theme-color` in `root.tsx`. Replaces the template's `favicon.ico`.
  - **Checked:** every size by screenshot (the maskable one under a circle mask); the production server serves each file with the right type, and the page links them.

- **2026-12-04:** Fixed "sign-in expired" right after signing in, followed by being signed out (reported by the user on `kv` 0.3.0).
  - **Cause:** the token cache plugin read `_auth.json` only once per process. Before every silent token request MSAL clears its memory and restores it from what the plugin last gave it. In a fresh `kv` volume the app started before anyone had signed in, so every Key Vault token request reset the cache to empty: `no_tokens_found` ("sign-in expired"), then no account. The file itself stayed intact, so a restart "fixed" it, which is why the dev server worked.
  - **Fix:** the plugin reads the file (after any pending save) before every access, `"{}"` when there is none. Token failures that need a new sign-in are now logged with MSAL's error code.
  - **Reproduced** with real MSAL inside the container, with a throwaway copy of the sign-in: old plugin → `InteractionRequiredAuthError no_tokens_found` and 0 accounts afterwards; new plugin → token for the vault's tenant and the account kept.
  - **Tests:** the plugin test asserted the old read-once behaviour; replaced by a regression test (a sign-in saved after start-up is handed to MSAL on every access), which fails on the old code.

- **2026-12-04:** Fixed reading secrets from vaults in another tenant after in-app sign-in (reported by the user: 401 "AKV10032: Invalid issuer").
  - **Cause:** for a vault in another tenant, `acquireTokenSilent` was given the vault's tenant as authority but the home-tenant account, and MSAL returned the cached home-tenant token. Verified against the real login: authority only → home tenant's token; account with the vault's `tenantId` → the vault tenant's token, cached per tenant.
  - **Fix:** the credential passes the account with the vault's tenant. Because MSAL then lists the account once per tenant, `account()` now picks the home entry, so the user shown and sign-out are unchanged.
  - **Tests:** 2 new (home tenant when none is named; home entry when the guest entry is listed first). Each fails when its fix is removed.
  - **Checked:** with the real sign-in (in memory, the file was not written), the Key Vault SDK listed the versions of a secret in a vault in another tenant (metadata only, no value).
- **2026-12-04:** Gave the pages depth (the user found the new colours flat).
  - **App bar:** a green bar on every page with the app name and, when signed in, the account and Sign out (moved there from the start page). The root loader provides the user.
  - **Cards with tinted shadows:** the start page's form, sign-in box and recent vaults (one card, divided rows, icon tiles), the secrets table (tinted header row) and the edit form. The start page's heading became "Open a Key Vault" with a subtitle, since the name is in the bar.
  - **Fix:** "Hide value" was not red, because the ghost button's `aria-expanded` style won; it now uses `aria-expanded:text-highlight`.
  - **Checked** by screenshot in light and dark: the real pages, with made-up data in a temporary cache folder and a temporary fake user and secret (env-gated hooks, reverted).
- **2026-12-04:** Colour scheme cream / dark green / red, 60/30/10 (the user's palette).
  - **Tokens:** `app/app.css` replaces shadcn's neutral greys with the palette; dark mode swaps cream and green. New `--highlight` token and `cta` button variant for the red.
  - **Red is used for:** "Sign in with Microsoft" (signed out) or "List secrets" (signed in), and "Save" (main call to action), focus rings, the "Wrap long lines" checkbox and "Hide value" when on, errors, expired dates, and the trailing-space marker in the editor.
  - **Editor:** active line, selection and cursor use tints of the text colour instead of CodeMirror's blue/grey; One Dark keeps its syntax colours but uses the cream text.
  - **Checked** by screenshot in light and dark with made-up data on a temporary route (removed): start page, list table with badges and an expired date, error banner, edit form with editor, toggles, focus ring, and all button variants.
  - **Contrast:** green on cream 8.1:1; muted text 4.9:1 (light) and 4.8:1 (dark); red on cream only 2.95:1, see Rules.
- **2026-12-04:** In-app sign-in replaces the Azure CLI (the user's point: the image was huge).
  - **Why:** 735 MB of the 1.35 GB image was the Azure CLI, only there to reuse the host's `az login`.
  - **Sign-in:** `@azure/msal-node` with PKCE and the Azure CLI's public client, Key Vault scope only, token cache in `_auth.json` (0600). New routes `/auth/login` and `/auth/logout`; the start page shows who is signed in. Pages that need Key Vault redirect to sign-in and back; expired sign-ins show "Sign in again". `@azure/identity` is gone.
  - **Image:** runtime `node:26-alpine`; build-only packages moved to devDependencies and `lucide-react` bundled into the server build, so production `node_modules` went from 193 MB to 43 MB. Measured locally (arm64): 1.35 GB → 309 MB on disk, 71 MB compressed. 257 MB of that is the Node base image.
  - **`kv` and the installer:** no `~/.azure` mount and no `az login` check any more; the installer no longer looks for `az`. The release workflow's image description says so, and its version label is now `1.2.3` instead of `v1.2.3`.
  - **Tests:** 18 new tests for the sign-in (fake MSAL): only the Key Vault scope, PKCE, single-use state, Microsoft's error, return path checks, one account, sign-out deletes the file, silent tokens in the vault's tenant, expired sign-in, cache file 0600. 120 tests in total.
  - **Checked in the container:** the start page shows "Sign in with Microsoft"; a vault page redirects to `/auth/login?returnTo=…`; that redirects to Microsoft with only the Key Vault scope and `redirect_uri=http://localhost:<host port>`; a foreign Host gets 403, a forged return is refused; the health check passes.
  - **Not yet checked:** a real sign-in (needs a person). Microsoft defers the return-address check until after the sign-in, so it cannot be tested in advance.

- **2026-12-03:** Added `scripts/install.sh`, so other users get `kv` with one command (the user's wish): `curl -fsSL …/main/scripts/install.sh | sh`.
  - **What it does:** installs the function to `~/.config/kv/kv.sh` and adds one guarded load line to the shell startup file. Running it again updates `kv`; `--uninstall` removes it.
  - **README:** leads with the one-liner; the function stays in a collapsible "install by hand" section.
  - **Tests:** 9 new installer tests run it with `sh` against a temporary HOME. They cover:
    - a second run, which does not add the line again
    - bash vs. zsh startup files, and that `kv` becomes a function in a new shell
    - the alias warning, a bad download (nothing changes), other shells (instructions only)
    - uninstall, which keeps the user's own lines
    - that the README and installer URLs point to the same repository
  - **Also checked:** a manual run under `/bin/dash`.
  - **Note:** PR #4 had been merged into the branch of #3, not `main`, because it was merged 10 s after #3. PR #5 brings it to `main`.
- **2026-12-03:** `kv` is now a shell function you paste from the README.
  - **Why:** the user's point. The documented alias ran `scripts/kv` from a clone of the repository, but users should need only the image.
  - **Changes:** `scripts/kv` became `scripts/kv.sh`, the same commands in function form. `task kv:alias` became `task kv:shell`. A new test keeps the README copy identical to the file; it fails when one line in the README differs.
  - **Tested** with the public image in plain bash and zsh, `open` stubbed:
    - The first start, including the pull, took 14 s; a second `kv` reuses the running container.
    - The start page answers 200, and a foreign Host gets 403.
    - Unknown commands show the usage; `stop` and `status` work.
    - With the mounted `az login`, the container listed the small test vault's 20 secrets in 0.8 s.
    - The test volume was removed afterwards.
- **2026-12-03:** Docker images are now built natively per platform, in CI and in the release (the user's suggestion), instead of arm64 under QEMU on an amd64 runner.
  - **Measured on the `v0.1.0` release (QEMU):** the image build took 7 min 39 s. 5 min 42 s of that was `tdnf install libatomic` emulated on arm64.
  - **Measured natively, in CI on this branch (uncached):** amd64 1 min 32 s and arm64 1 min 55 s, in parallel. Both images started and served `/` after 2 s, on `x86_64` and `aarch64`. The arm64 image had never been started before.
  - **Release workflow:** now checks first, then builds, starts and pushes by digest per platform, then combines both digests into one image. Not run yet: it only runs on a tag.
  - **`v0.1.0`:** published and publicly pullable (anonymous pull: HTTP 200).
  - **Docker build-check warning:** `SecretsUsedInArgOrEnv`, for `AZURE_TOKEN_CREDENTIALS`. A false positive: the variable only selects the Azure CLI credential and holds no secret. Left in place rather than switching the check off.
- **2026-12-03:** `task release` now asks for the version (the user's wish: semantic versioning).
  - **Version source:** the git tag replaces `version` in `package.json` (removed; the app never read it).
  - **`scripts/release`:** offers the next patch, minor or major from the latest stable tag, or takes one as an argument, and pushes only the tag. A version commit would need its own PR once `main` is protected.
  - **`release.yml`:** now checks that the tag is a version and is on `main`, instead of comparing it with `package.json`.
  - **`task docker:publish`:** publishes the release tag of the current commit.
  - **Tested:** in a throwaway SHA-256 repo with a local remote:
    - The menu worked, including after a release candidate.
    - The argument form worked.
    - It refused: a branch, an uncommitted change, an unpushed commit, an already released commit, an older or invalid version, and "n".
- **2026-12-03:** Added ESLint and Vitest, so CI lints and tests (the user's wish).
  - **ESLint fixes:** ESLint found 9 problems, now fixed:
    - `secret-value-editor.tsx` wrote refs during render; they are now set in effects.
    - `useLiveSecrets` reset its state in an effect. It now derives the state from the loader result, and its stream updates are tagged with the result they belong to. The "refresh done" handler is a `useEffectEvent`, so the changing revalidator cannot restart the stream.
    - The delete dialog closed via `setState` in an effect; it now closes after `await fetcher.submit(...)` in the click handler.
    - Template leftovers in `entry.server.tsx` and `home.tsx`.
  - **Moved code:** the edit form's parsing and validation moved to `app/lib/secret-form.server.ts`, with the same rules (byte size via `TextEncoder` instead of `Buffer`). `detectLanguage` moved to `app/lib/detect-language.ts`.
  - **Tests:** 88 tests in 6 files:
    - names, request guard, language detection and form validation
    - `saveSecret`: no-op, 409, certificate, new version vs. in-place update, clearing a date or content type, disabled secrets
    - listing and snapshots: empty pages, sorted, no values in the file, mode 0600, a failed refresh keeps the old list
    - delete and `describeError`
    - recent vaults: order, max 10, concurrent writes, invalid names, counts
  - **The tests can fail:** breaking the double-hyphen rule, or storing all properties in the snapshot, made exactly the matching test fail.
  - **Browser check:** checked in Chrome (no writes, no values shown):
    - First load of the large test vault streams (first rows after ~2 s, then in steps to 176).
    - Refresh keeps the list, shows a toast, and causes no extra loading loop.
    - The delete dialog's Cancel sends nothing.
    - The editor loads and wraps; typing enables Save; leaving asks first.
  - **Testing note:** headless Chrome counts as a bot (`HeadlessChrome`) and gets the complete page at once. Set a normal user agent to test streaming.
- **2026-12-03:** Added GitHub Actions. `ci.yml` (pull requests and `main`) runs lint and test when present, typecheck and build, then builds the Docker image (amd64) and checks that it serves `/`. `release.yml` (tags `v*.*.*`) checks the tag against `package.json`, runs the same checks, then pushes a multi-arch image to `ghcr.io/pimjansen/azure-keyvault-secret-explorer`. Switched `Taskfile.yml`, `scripts/kv` and the README from Docker Hub to GHCR, added `task release`, made `task docker:login` use the GitHub CLI token, quoted the task names in `deps` (older YAML parsers rejected `[docker:build]`), and added `.github` to `.dockerignore`. Checked that `actions/checkout` v7.0.1 supports SHA-256 repositories (it asks the API for the format before `git init`). Ran the CI steps locally: typecheck and build pass, and the image served `/` after 2 s. The workflows themselves have not run on GitHub yet.
- **2026-12-03:** Prepared for a public GitHub repository. Removed internal names from this file: vault names, the other application and its identity, and its access-policy details. Converted the local git repository from SHA-1 to SHA-256 to match the GitHub repository (`git fast-export` into `git init --object-format=sha256`), and rebuilt the single commit so the removed details are not in its history.
- **2026-12-03:** Added recent vaults, the request guard, Docker, `kv` and the Taskfile, and set `version` to 1.0.0.
  - **Recent vaults:** tested by opening vaults (they move to the top), with a typo (not recorded), and with remove (the row disappears at once; the file is updated).
  - **Request guard:** with `curl`, a foreign `Host` gives 403, a POST with `Sec-Fetch-Site: cross-site` gives 403, and a foreign `Origin` gives 400 (React Router's own check); in none of these cases did the action run. Normal use in the browser is unchanged.
  - **Dockerfile:** rewritten on the Azure CLI image. Node there needed `libatomic`. Fixed `.dockerignore`, which did not exclude `.cache`: a missing newline had produced the line `README.md.cache`.
  - **Container:** tested with the mounted `~/.azure` against the small test vault, with the list loading via the Azure CLI credential.
  - **`scripts/kv`:** tested start, reuse of a running container, status and stop, with `open` stubbed.
  - **Docs:** rewrote `README.md` (it was still the template).
- **2026-12-03:** Fixed the editor widening the page on long lines (fieldset min-content width). Added `min-w-0` on the form, the fieldset and the editor wrappers, and `max-width: 100%` and `overflow-x: auto` in the CodeMirror theme. Measured on a test page in the real structure with a 1,000-character line: editor 974 px wide with 8,620 px of content scrolling inside, page width unchanged (1,100 px).
- **2026-12-03:** Replaced the textarea with CodeMirror 6 (lazy-loaded) and made the edit page open at once. The loader streams the secret, with a skeleton until it arrives. Measured on the small test vault: first byte 8 ms (was ~1.8 s), secret streamed by ~0.8 s cold, `.data` ~0.15 s warm. The invalid name 400 and `no-store` are unchanged. Checked by screenshot with dummy data in light and dark mode. One dark screenshot showed squashed line numbers, but three re-runs with a longer settle time were all aligned, so it was screenshot timing in headless Chrome.
- **2026-12-03:** Value editor made readable. The old textarea was capped at 20 rows and wrapped long lines, so a 92-line config scrolled inside a small box. Added `SecretValueEditor` and widened the edit page from `max-w-3xl` to `max-w-5xl`. Checked by screenshot with dummy data (40 lines plus a 263-character line).
- **2026-12-03:** Gave the Updated and Expires columns `min-w-40`, because Expires (mostly "—") sat cramped against its neighbours.
- **2026-12-03:** Removed the Tags column from the list so the edit and delete buttons are always visible. Tags remain on the edit page.
- **2026-12-03:** Added save (`saveSecret`, edit route `action` with per-field validation: empty value, 25 KB value limit, content type ≤ 255, valid dates, expiry after activation, tags ≤ 15, named, unique, name ≤ 512 and value ≤ 256 characters). Added delete (`deleteSecret`, list route `action` with `intent=delete`, a `useFetcher` and an `AlertDialog`). Added shadcn/ui (`init -t react-router -b radix -p nova`, plus alert-dialog, sonner, input, label, checkbox, badge, skeleton, table, tooltip), rebuilt home, list and edit with it, and added the toaster and tooltip provider in `root.tsx`. Fixed init's side effects: `.dark` class to the system media query, `next-themes` removed, duplicate pointer rule removed, Inter from Google Fonts replaced by bundled Geist. Removed `app/components/icons.tsx` (lucide). The list page width went back to `max-w-5xl`, with badges replacing the Status and Content type columns and pinned actions. The unsaved-changes prompt is now an `AlertDialog` (beforeunload stays native). Tested with Playwright (playwright-core in the scratchpad, driving the system Chrome) against the small test vault without writes: 20 edit and 20 delete buttons, the delete dialog opens and Cancel sends no delete request, the edit page shows 71 ms after clicking, a server-side validation error shows inline plus a toast, the leave dialog's Stay keeps the page, and validation, 409 and nothing-changed were checked with `curl`. The secret's version was unchanged afterwards.
- **2026-12-03:** Pointer cursor on all interactive elements (global rule in `app/app.css`), after Show/Hide value had none.
- **2026-12-03:** List layout: headers, names and other short cells stay on one line, the page is wider (`max-w-6xl` to `max-w-screen-2xl`), and only tags wrap. Checked by screenshot at 1440 and 1100 px.
- **2026-12-03:** Added the edit page (form only, no save) and the wrench icon per row. Tested on the small test vault: 20 edit links. The edit page returns 200 with `Cache-Control: no-store` on both the document and `.data`, has no value in the visible HTML until "Show value", and the Save button is disabled. A missing secret gives 404 and an invalid name 400. The cache file still holds no values.
- **2026-12-03:** Lists are now saved on disk with no expiry, and are replaced only by Refresh, which keeps the old list visible with progress. Tested on the large test vault: first visit first rows ~1.1 s; after a server restart 12 ms from disk; Refresh action 6 ms, page shows "Refreshing…" over the 181 saved rows, and after ~20 s the browser reloads the new list. The file is 0600 and holds no values.
- **2026-12-03:** Traced the soft-deleted secrets in the large test vault to another application that deletes secrets when it tears down environments but cannot purge them. That is fixed outside this project; this app never purges.
- **2026-12-03:** Made the secret list feel fast. Measured 44 pages for 181 secrets and traced them to 907 soft-deleted secrets (90-day retention, no purge protection, deleted in batches of ~30, all unique names, so probably automation). Added `SecretListing` (background run, shared, 5-min cache), streamed batches, a Refresh action, a loading count, "fetched at", the pending state on the home form, and `entry.server.tsx` with `streamTimeout` 120 s. Measured on the large test vault: first rows ~2 s cold (was ~16 s), cached 7 ms, after Refresh 0.35 s. Checked in headless Chrome that all 181 rows arrive.
- **2026-12-03:** Added secret listing. New `@azure/identity` and `@azure/keyvault-secrets`, `app/lib/keyvault.server.ts`, `app/lib/vault-name.ts`, the `home` form, and the `vaults/:vaultName/secrets` route. Removed the template's `app/welcome/`. Tested against two real vaults: a small one (20 secrets, ~0.3 s) and a large one (181 secrets, ~15 s), plus the 404 and 400 cases. The ~15 s is Key Vault itself (`az keyvault secret list` takes as long; pages hold 25 items).
- **2026-12-03:** Added this `AGENTS.md`, plus `CLAUDE.md`, which imports it so Claude Code loads it automatically.
- **2026-12-03:** Switched from npm to pnpm. Removed `package-lock.json` and added `pnpm-lock.yaml`, the `packageManager` field, `engines.node`, `.nvmrc`, and `pnpm-workspace.yaml` with `engineStrict`. Moved `@types/node` to `^26`. Rewrote the Dockerfile for `node:26-alpine` with pnpm. Changed the README commands to pnpm.
- **2026-12-03:** Scaffolded with `create-react-router` (framework mode, Tailwind, Dockerfile). No git repository yet.

## Open questions

- The server's access log (react-router-serve) prints the full sign-in return URL, including the one-time authorization `code`. It cannot be used without the PKCE verifier held in server memory and expires within minutes, but it should not be logged. Options: `response_mode=form_post` (needs a request-guard exception for Microsoft's POST) or our own server entry with a redacting logger.
- No license file yet: without one, others may not reuse the public code. Which license?
- Saving and deleting have only been tested on paths that do not write (validation, the stale-version conflict, nothing changed, the delete dialog's Cancel). A real save and a real delete against a vault have not been run yet. Which secret may be used for that is the user's call.

- The in-app sign-in has not yet completed a real Microsoft round trip (it needs a person at the sign-in page). Everything up to Microsoft's sign-in page was checked. If Microsoft refuses the return address for the Azure CLI client, the fallback is an own app registration (`KV_CLIENT_ID`).
- Hosting it for others would need a sign-in per browser session (today one signed-in account per running app, which is right for `kv` on your own machine).
- Which features come next: reading a secret value, listing vaults (Azure Resource Manager), keys, certificates, version history?
- The cache is per server instance and is not shared between instances. Fine for one instance; with several, use a shared store.
- Where does it run: for now locally in Docker via `kv` (decided). Hosting it for others (App Service or Container Apps) would first need per-session sign-in (see above) and a different request guard.
- Should SSR stay on, or should this be a client-only SPA?

## Keeping this file up to date

After every piece of work in this project, update this file in the same change:

1. Add a line at the top of **Log** with the date, what changed and why.
2. Add any choice that constrains later work to **Decisions**.
3. Update **Scope**, **Stack**, **Rules**, **Layout** and **Commands** when they change.
4. Move answered **Open questions** into **Decisions**.
