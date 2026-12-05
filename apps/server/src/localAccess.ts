// "Local console" mode: when the API listens only on this machine (loopback), the owner console opens
// without signing in. Loopback alone is not enough: any website open in the same browser can send
// requests to 127.0.0.1. So a request is let in only when ALL of these hold:
//   1. it carries the custom header x-payladder-local: 1. A cross-site page cannot add a custom header
//      without a CORS preflight, and the preflight only allows WEB_ORIGIN;
//   2. its Origin, if any, is exactly WEB_ORIGIN (browsers send Origin on cross-origin requests);
//   3. its Host header names a loopback host, so a DNS-rebinding page (evil.example -> 127.0.0.1) is refused;
//   4. the TCP peer is a loopback address.
import type { FastifyRequest } from "fastify";

export const LOCAL_HEADER = "x-payladder-local";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/** SERVER_HOST values that keep the API on this machine. */
export function isLoopbackHost(host: string): boolean {
  return LOOPBACK_HOSTS.has(host.trim().toLowerCase());
}

function isLoopbackIp(ip: string | undefined): boolean {
  if (!ip) return false;
  return ip === "::1" || ip.startsWith("127.") || ip.startsWith("::ffff:127.");
}

/** Hostname of a Host header ("localhost:8787" -> "localhost", "[::1]:8787" -> "[::1]"). */
function hostName(host: string | undefined): string | null {
  if (!host) return null;
  const h = host.trim().toLowerCase();
  if (h.startsWith("[")) return h.slice(0, h.indexOf("]") + 1);
  return h.split(":")[0] ?? null;
}

/**
 * The origins the console may be served from. "localhost" and "127.0.0.1" on the same port are the same
 * local console (`next dev -H 127.0.0.1` prints the 127.0.0.1 form), so a loopback WEB_ORIGIN allows both.
 * Any other WEB_ORIGIN is used exactly as configured.
 */
export function webOrigins(webOrigin: string): string[] {
  const u = new URL(webOrigin);
  if (u.hostname !== "localhost" && u.hostname !== "127.0.0.1") return [u.origin];
  const port = u.port ? `:${u.port}` : "";
  return [`${u.protocol}//localhost${port}`, `${u.protocol}//127.0.0.1${port}`];
}

export function localRequestAllowed(req: Pick<FastifyRequest, "headers" | "ip">, webOrigin: string): boolean {
  if (req.headers[LOCAL_HEADER] !== "1") return false;
  const origin = req.headers.origin;
  if (origin !== undefined && !webOrigins(webOrigin).includes(origin)) return false;
  const name = hostName(req.headers.host);
  if (!name || !LOOPBACK_HOSTS.has(name)) return false;
  return isLoopbackIp(req.ip);
}
