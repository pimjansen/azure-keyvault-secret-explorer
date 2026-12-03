// This app acts with the user's Azure identity and shows secret values, while
// having no login of its own. It is meant to be opened only from the same
// machine. This guard keeps other websites from using it:
//
// - Host check (every request): a page on another site can point its own
//   domain at 127.0.0.1 (DNS rebinding) and then read this app as if it were
//   same-origin. The browser still sends that domain as the Host header, so
//   only known hosts are served.
// - Origin check (POST etc.): a page on another site can submit a form to
//   http://localhost:PORT (CSRF) to save or delete secrets. Browsers send
//   Origin / Sec-Fetch-Site with such requests, so cross-site ones are refused.

const DEFAULT_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

/** Hosts from ALLOWED_HOSTS (comma-separated) plus the local defaults. */
function allowedHosts(): Set<string> {
  const extra = (process.env.ALLOWED_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  return new Set([...DEFAULT_HOSTS, ...extra]);
}

/** "localhost:3000" -> "localhost", "[::1]:3000" -> "[::1]". */
function hostname(hostHeader: string): string {
  const h = hostHeader.trim().toLowerCase();
  if (h.startsWith("[")) return h.slice(0, h.indexOf("]") + 1);
  return h.split(":")[0];
}

/** Returns a reason when the request must be refused, otherwise null. */
export function rejectReason(request: Request): string | null {
  const host = request.headers.get("host");
  if (!host) return "Missing Host header.";
  if (!allowedHosts().has(hostname(host))) {
    return `Host "${hostname(host)}" is not allowed. Open the app via localhost, or add the host to ALLOWED_HOSTS.`;
  }

  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    const site = request.headers.get("sec-fetch-site");
    if (site && site !== "same-origin" && site !== "none") {
      return "Cross-site requests are not allowed.";
    }
    const origin = request.headers.get("origin");
    if (origin && origin !== "null") {
      let originHost: string | null = null;
      try {
        originHost = new URL(origin).host.toLowerCase();
      } catch {
        // unparseable origin: refused below
      }
      if (originHost !== host.trim().toLowerCase()) {
        return "Requests from other origins are not allowed.";
      }
    } else if (origin === "null") {
      return "Requests from other origins are not allowed.";
    }
  }
  return null;
}
