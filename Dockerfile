# syntax=docker/dockerfile:1
#
# Azure Key Vault Explorer: React Router app + Azure CLI.
#
# The app signs in to Azure through the Azure CLI (AzureCliCredential). Mount
# your ~/.azure at /azure so the container reuses your `az login` and keeps the
# token fresh. Mount a volume at /data for the cached secret lists and the
# recent vaults. Publish the port on 127.0.0.1 only: the app has no login of
# its own and acts with your Azure identity.
#
#   docker run -d -p 127.0.0.1:4280:3000 \
#     -v "$HOME/.azure:/azure" -v kv-explorer-data:/data <image>
#
# Multi-platform: the JavaScript build is architecture-independent (no native
# addons in production dependencies), so it runs once on the build machine's
# own platform; only the final stage is per target platform.

ARG NODE_VERSION=26
ARG AZURE_CLI_VERSION=2.93.0
ARG PNPM_VERSION=12.23.0

# --- build (on the build machine's platform) ---------------------------------
FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-trixie-slim AS build
ARG PNPM_VERSION
RUN npm install -g pnpm@${PNPM_VERSION}
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm run build \
 && rm -rf node_modules \
 && pnpm install --frozen-lockfile --prod

# --- node binary for the target platform -------------------------------------
FROM node:${NODE_VERSION}-trixie-slim AS node

# --- runtime -----------------------------------------------------------------
FROM mcr.microsoft.com/azure-cli:${AZURE_CLI_VERSION}
# Node needs libatomic, which the Azure CLI image (Azure Linux) lacks.
RUN tdnf install -y libatomic && tdnf clean all
COPY --from=node /usr/local/bin/node /usr/local/bin/node
RUN node --version && az version --query '"azure-cli"' -o tsv

WORKDIR /app
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/build ./build

ENV NODE_ENV=production \
    PORT=3000 \
    # Azure CLI config and token cache: mount your ~/.azure here.
    AZURE_CONFIG_DIR=/azure \
    # Use only the Azure CLI credential (skips managed identity probing).
    AZURE_TOKEN_CREDENTIALS=AzureCliCredential \
    # Cached secret lists and recent vaults: mount a volume at /data.
    KEYVAULT_CACHE_DIR=/data/keyvault

VOLUME ["/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s \
  CMD node -e "fetch('http://localhost:'+process.env.PORT+'/').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"

CMD ["node", "node_modules/@react-router/serve/bin.cjs", "build/server/index.js"]
