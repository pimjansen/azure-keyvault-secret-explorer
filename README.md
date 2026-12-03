# Azure Key Vault Explorer

A local web app to browse, edit and delete secrets in Azure Key Vault, using your own `az login`.

- List all secrets in a vault. Large vaults stream in, and lists are cached until you press Refresh.
- Edit a secret's value in a code editor (JSON and `KEY=value` highlighting, search, line numbers), plus its content type, enabled state, dates and tags.
- Delete secrets (soft delete only, so they stay recoverable for the vault's retention period).
- Recently opened vaults on the start page.

It acts with **your** Azure identity and has no login of its own, so it is meant to run on your own machine and be opened via `localhost` only.

## Run it with Docker (`kv`)

Requirements: Docker, the Azure CLI, and `az login`. The image is public (`ghcr.io/pimjansen/azure-keyvault-secret-explorer`, linux/amd64 and linux/arm64), so no registry login is needed.

```sh
# once: put the kv command in your shell
echo 'alias kv="KV_IMAGE=ghcr.io/pimjansen/azure-keyvault-secret-explorer:latest /path/to/azure-keyvault-explorer/scripts/kv"' >> ~/.zshrc
# or, from this repository:  task kv:alias

kv          # start (if needed) and open http://localhost:4280
kv stop     # stop it (cached lists and recent vaults are kept)
kv update   # pull the latest image and restart
kv logs     # follow the logs
kv status
```

What `kv` runs:

```sh
docker run -d --name kv-explorer \
  -p 127.0.0.1:4280:3000 \
  -v "$HOME/.azure:/azure" \
  -v kv-explorer-data:/data \
  ghcr.io/pimjansen/azure-keyvault-secret-explorer:latest
```

- `~/.azure` is mounted so the Azure CLI inside the container reuses your login and refreshes its tokens. The image contains the Azure CLI for this, which is why it is large (about 1.3 GB).
- The volume `/data` holds the cached secret lists (names and metadata, never values) and the recent vaults.
- The port is published on `127.0.0.1` only. Do not publish it on other interfaces.

## Security

- The app only serves requests addressed to `localhost`, `127.0.0.1` or `[::1]`. This blocks DNS-rebinding attacks from other websites. Add other host names with `ALLOWED_HOSTS=name1,name2` if you really need them.
- Changes (save, delete, refresh) are only accepted from the app's own pages (Origin and `Sec-Fetch-Site` checks), so other sites cannot submit forms to it.
- Secret values are only sent to the browser on a secret's edit page, with `Cache-Control: no-store`, and are never cached or logged by the app.
- The app never purges deleted secrets.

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

Locally (without Docker) the app uses your `az login` directly.

## CI and releases

- **CI** (`.github/workflows/ci.yml`) runs on every pull request and every push to `main`: ESLint, typecheck, the Vitest unit tests and the build, and it builds the Docker image and checks that it starts.
- **Releases** (`.github/workflows/release.yml`) publish the image to the GitHub Container Registry when a version tag is pushed: `:1.2.3`, `:1.2`, `:1` and `:latest`, for linux/amd64 and linux/arm64.

To release:

```sh
# 1. set "version" in package.json, commit and push
# 2. tag that commit and push the tag:
task release        # = git tag -a v<version> && git push origin v<version>
```

The workflow fails if the tag does not match the version in `package.json`. The first time, check that the package is public: GitHub may create it as private. The workflow warns when it is not, and you change it once under *Package settings → Change visibility*.

Manual fallback, building on your own machine: `task docker:login`, then `task docker:publish`.

See `AGENTS.md` for the architecture, decisions and the change log.
