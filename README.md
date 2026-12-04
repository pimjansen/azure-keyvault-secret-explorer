# Azure Key Vault Explorer

A local web app to browse, edit and delete secrets in Azure Key Vault, signed in with your own Microsoft account.

- List all secrets in a vault. Large vaults stream in, and lists are cached until you press Refresh.
- Edit a secret's value in a code editor (JSON and `KEY=value` highlighting, search, line numbers), plus its content type, enabled state, dates and tags.
- Delete secrets (soft delete only, so they stay recoverable for the vault's retention period).
- Recently opened vaults on the start page.

You sign in inside the app ("Sign in with Microsoft", the same browser sign-in as `az login`), and it acts with **your** Azure identity. It is meant to run on your own machine and be opened via `localhost` only.

## Run it with Docker (`kv`)

Requirements: Docker. Nothing else: no Azure CLI and no clone of this repository. The image is public (`ghcr.io/pimjansen/azure-keyvault-secret-explorer`, linux/amd64 and linux/arm64), so no registry login is needed either.

Install the `kv` command (zsh or bash, macOS or Linux):

```sh
curl -fsSL https://raw.githubusercontent.com/pimjansen/azure-keyvault-secret-explorer/main/scripts/install.sh | sh
```

It downloads one file, the `kv` shell function, to `~/.config/kv/kv.sh`. It also adds one line that loads it to `~/.zshrc`, `~/.bashrc` or `~/.bash_profile` (bash on macOS). Nothing else changes. Open a new terminal afterwards.

- **Update `kv`:** run the same command again.
- **Remove it:** `curl -fsSL …/install.sh | sh -s -- --uninstall`.
- **Read it first:** download it with `curl -fsSL …/install.sh -o install.sh`, read it, then `sh install.sh`.

<details>
<summary>Or install by hand: paste this function into your <code>~/.zshrc</code> or <code>~/.bashrc</code></summary>

```sh
# kv: Azure Key Vault Explorer in Docker. Paste into ~/.zshrc or ~/.bashrc.
# Needs only Docker; you sign in to Azure in the app. The image is public.
#   kv          start (if needed) and open http://localhost:4280
#   kv stop     stop it (saved lists and recent vaults are kept)
#   kv update   pull the latest image and restart
#   kv logs     follow the logs
#   kv status   show whether it runs
kv() {
  local image="${KV_IMAGE:-ghcr.io/pimjansen/azure-keyvault-secret-explorer:latest}"
  local port="${KV_PORT:-4280}" name="kv-explorer" i=0
  local url="http://localhost:$port"
  case "${1:-}" in
    "") ;;
    stop) docker rm -f "$name" >/dev/null 2>&1 && echo "kv: stopped." || echo "kv: not running."; return ;;
    logs) docker logs -f "$name"; return ;;
    status) docker ps --filter "name=^$name\$" --format "kv: running ({{.Image}}, {{.Ports}})" | grep . || echo "kv: not running."; return ;;
    update) docker pull "$image" || return; docker rm -f "$name" >/dev/null 2>&1 ;;
    *) echo "usage: kv [stop|update|logs|status]" >&2; return 2 ;;
  esac
  if [ "$(docker inspect -f '{{.State.Running}}' "$name" 2>/dev/null)" != "true" ]; then
    docker rm -f "$name" >/dev/null 2>&1
    # 127.0.0.1 only: the app acts with your Azure sign-in. The volume keeps that
    # sign-in, saved secret lists (metadata only) and recent vaults.
    docker run -d --name "$name" --pull missing -p "127.0.0.1:$port:3000" \
      -v kv-explorer-data:/data "$image" >/dev/null || return
    until curl -fs -o /dev/null "$url/"; do
      i=$((i + 1))
      if [ "$i" -gt 60 ]; then echo "kv: no answer on $url, see 'kv logs'." >&2; return 1; fi
      sleep 0.5
    done
  fi
  if command -v open >/dev/null 2>&1; then open "$url"; else xdg-open "$url" >/dev/null 2>&1 || echo "kv: open $url"; fi
}
```

</details>

Then:

```sh
kv          # start (if needed) and open http://localhost:4280
kv stop     # stop it (cached lists and recent vaults are kept)
kv update   # pull the latest image and restart
kv logs     # follow the logs
kv status
```

`KV_PORT=4300 kv` uses another port. `KV_IMAGE=...:0.1.0 kv` runs a specific version.

What `kv` runs:

```sh
docker run -d --name kv-explorer \
  -p 127.0.0.1:4280:3000 \
  -v kv-explorer-data:/data \
  ghcr.io/pimjansen/azure-keyvault-secret-explorer:latest
```

- On the first visit, click **Sign in with Microsoft**. You come back to the app after signing in, and stay signed in (also after `kv update`) until you sign out on the start page.
- The volume `/data` holds your sign-in (Microsoft's token cache, file mode 0600), the cached secret lists (names and metadata, never values) and the recent vaults. `docker volume rm kv-explorer-data` removes all of it.
- The image is just Node and the app (no Azure CLI), so it is small.
- The port is published on `127.0.0.1` only. Do not publish it on other interfaces.

## Security

- The app only serves requests addressed to `localhost`, `127.0.0.1` or `[::1]`. This blocks DNS-rebinding attacks from other websites. Add other host names with `ALLOWED_HOSTS=name1,name2` if you really need them.
- Changes (save, delete, refresh) are only accepted from the app's own pages (Origin and `Sec-Fetch-Site` checks), so other sites cannot submit forms to it.
- Secret values are only sent to the browser on a secret's edit page, with `Cache-Control: no-store`, and are never cached or logged by the app.
- The app never purges deleted secrets.
- Sign-in asks Microsoft only for Key Vault access (`https://vault.azure.net/.default`); the app cannot use your sign-in for anything else. It uses the Azure CLI's public client ID, as Microsoft's own SDKs do, so your sign-in logs show it as *Microsoft Azure CLI*. Set `KV_CLIENT_ID` (a public client app registration with redirect URI `http://localhost`) and optionally `KV_TENANT_ID` to use your own.
- After signing in, Microsoft sends you back to `http://localhost:<port>` (Microsoft accepts no other return address for this client). Signing in through another host name from `ALLOWED_HOSTS` therefore ends on `localhost`.

## Development

Node 26 and pnpm are required (enforced). [Task](https://taskfile.dev) wraps the common commands:

```sh
task install     # pnpm install
task dev         # dev server
task lint        # ESLint
task test        # unit tests (Vitest; Azure is mocked, no login needed)
task check       # lint + typecheck + tests + production build, like CI
task docker:run  # build the image for this machine and start it like kv does
task             # list all tasks
```

Locally (without Docker) you sign in in the app the same way; the sign-in is kept in `.cache/keyvault/_auth.json`.

## CI and releases

- **CI** (`.github/workflows/ci.yml`) runs on every pull request and every push to `main`: ESLint, typecheck, the Vitest unit tests and the build, and it builds the Docker image natively on amd64 and on arm64 and checks that each starts.
- **Releases** (`.github/workflows/release.yml`) publish the image to the GitHub Container Registry when a version tag is pushed: `:1.2.3`, `:1.2`, `:1` and `:latest`, for linux/amd64 and linux/arm64. Each platform is built and started natively on its own runner (no emulation) before anything is pushed.

Versions follow [semantic versioning](https://semver.org), and **the git tag is the version** (`package.json` has none). To release what is on `main`:

```sh
git switch main && git pull
task release              # shows the changes since the last release, then asks:
                          #   1) patch  1.0.1   bug fixes only
                          #   2) minor  1.1.0   new features, nothing breaks
                          #   3) major  2.0.0   breaking changes
                          #   (or type a version, e.g. 1.1.0-rc.1)
task release -- minor     # the same without the question (patch, minor, major or 1.2.3)
```

It tags the current `main` commit and pushes only the tag; there is no version commit, so it also works when `main` only accepts pull requests. The workflow refuses tags that are not on `main` or not a version. Pre-releases (`1.1.0-rc.1`) do not move `:latest`.

The first time, check that the package is public: GitHub may create it as private. The workflow warns when it is not, and you change it once under *Package settings → Change visibility*.

Manual fallback, building on your own machine (for a commit that `task release` tagged): `task docker:login`, then `task docker:publish`.

See `AGENTS.md` for the architecture, decisions and the change log.
