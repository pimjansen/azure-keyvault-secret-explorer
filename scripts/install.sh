#!/bin/sh
# Installs the `kv` command for Azure Key Vault Explorer, which runs the app in
# Docker and opens it in your browser. No clone of the repository is needed.
#
#   curl -fsSL https://raw.githubusercontent.com/pimjansen/azure-keyvault-secret-explorer/main/scripts/install.sh | sh
#   curl -fsSL .../install.sh | sh -s -- --uninstall
#
# It downloads one file (the kv shell function) to ~/.config/kv/kv.sh and adds
# one line to your shell's startup file (~/.zshrc, ~/.bashrc or ~/.bash_profile)
# that loads it. Nothing else. Run it again to update kv.
#
# Settings (environment variables): KV_SOURCE_URL (where kv.sh comes from),
# KV_SHELL (zsh or bash, instead of detecting it from $SHELL).
set -eu

SOURCE_URL="${KV_SOURCE_URL:-https://raw.githubusercontent.com/pimjansen/azure-keyvault-secret-explorer/main/scripts/kv.sh}"
DIR="${XDG_CONFIG_HOME:-$HOME/.config}/kv"
FILE="$DIR/kv.sh"
MARK="# kv: Azure Key Vault Explorer in Docker (https://github.com/pimjansen/azure-keyvault-secret-explorer)"
LINE="[ -f \"$FILE\" ] && . \"$FILE\""

say() { printf '%s\n' "$*"; }
warn() { printf 'kv install: %s\n' "$*" >&2; }

# The startup file of the user's shell. macOS terminals start bash as a login
# shell, which reads ~/.bash_profile rather than ~/.bashrc.
shell="${KV_SHELL:-$(basename "${SHELL:-sh}")}"
case "$shell" in
  zsh) RC="${ZDOTDIR:-$HOME}/.zshrc" ;;
  bash) if [ "$(uname -s)" = "Darwin" ]; then RC="$HOME/.bash_profile"; else RC="$HOME/.bashrc"; fi ;;
  *) RC="" ;;
esac

# Rewrites a file in place (keeps symlinks and permissions of the original).
remove_lines() {
  tmp="$(mktemp)"
  grep -v -F -x -e "$MARK" -e "$LINE" "$1" >"$tmp" || true
  cat "$tmp" >"$1"
  rm -f "$tmp"
}

if [ "${1:-}" = "--uninstall" ]; then
  if [ -n "$RC" ] && [ -f "$RC" ]; then remove_lines "$RC"; fi
  rm -f "$FILE"
  rmdir "$DIR" 2>/dev/null || true
  say "kv is removed. Open a new terminal to drop it from this session."
  say "The Docker image and the saved lists stay until you remove them:"
  say "  docker rm -f kv-explorer; docker volume rm kv-explorer-data"
  say "  docker rmi ghcr.io/pimjansen/azure-keyvault-secret-explorer:latest"
  exit 0
fi

command -v curl >/dev/null 2>&1 || { warn "curl is needed."; exit 1; }

# Download first and check it, so a failed download never replaces a working kv.
tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT
if ! curl -fsSL "$SOURCE_URL" -o "$tmp"; then
  warn "could not download $SOURCE_URL"
  exit 1
fi
if ! grep -q '^kv() {' "$tmp"; then
  warn "$SOURCE_URL does not contain the kv function; nothing was changed."
  exit 1
fi
mkdir -p "$DIR"
cat "$tmp" >"$FILE"
chmod 644 "$FILE"
say "Installed the kv function in $FILE"

if [ -z "$RC" ]; then
  say ""
  say "Your shell ($shell) is not zsh or bash. kv is a zsh/bash function: load it"
  say "from a zsh or bash startup file with:"
  say "  $LINE"
  exit 0
fi

touch "$RC"
if grep -q -F -x "$LINE" "$RC"; then
  say "$RC already loads it."
else
  printf '\n%s\n%s\n' "$MARK" "$LINE" >>"$RC"
  say "Added one line to $RC that loads it."
fi

if grep -n -E '^[[:space:]]*alias kv=' "$RC" >/dev/null 2>&1; then
  warn "$RC has an alias named kv (line $(grep -n -E '^[[:space:]]*alias kv=' "$RC" | head -1 | cut -d: -f1)). It hides the kv function: remove that line."
fi

say ""
command -v docker >/dev/null 2>&1 || warn "Docker is not installed (or not on PATH). kv needs it."
command -v az >/dev/null 2>&1 || warn "The Azure CLI (az) is not installed. kv uses your az login."
if [ ! -f "$HOME/.azure/msal_token_cache.json" ]; then
  say "Sign in to Azure once with: az login"
fi
say "Open a new terminal, then run: kv"
say "(The first start downloads the image, about 1.3 GB. Later: kv update.)"
