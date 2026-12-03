# kv: Azure Key Vault Explorer in Docker. Paste into ~/.zshrc or ~/.bashrc.
# Needs only Docker and `az login`; the image is public.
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
    if [ ! -f "$HOME/.azure/msal_token_cache.json" ]; then
      echo "kv: no Azure CLI login in ~/.azure. Run 'az login' first." >&2; return 1
    fi
    docker rm -f "$name" >/dev/null 2>&1
    # 127.0.0.1 only: the app acts with your Azure login. ~/.azure is your az login,
    # the volume keeps saved secret lists (metadata only) and recent vaults.
    docker run -d --name "$name" --pull missing -p "127.0.0.1:$port:3000" \
      -v "$HOME/.azure:/azure" -v kv-explorer-data:/data "$image" >/dev/null || return
    until curl -fs -o /dev/null "$url/"; do
      i=$((i + 1))
      if [ "$i" -gt 60 ]; then echo "kv: no answer on $url, see 'kv logs'." >&2; return 1; fi
      sleep 0.5
    done
  fi
  if command -v open >/dev/null 2>&1; then open "$url"; else xdg-open "$url" >/dev/null 2>&1 || echo "kv: open $url"; fi
}
