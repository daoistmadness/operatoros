import { BlockList, isIP } from "node:net";

const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const COOKIE_NAMES = ["astyx_session", "operatoros_setup_authorization"];

export function normalizeOrigin(value: string): string {
  let parsed: URL;
  try { parsed = new URL(value); } catch { throw new Error(`Invalid allowed origin: ${value}`); }
  if (!(["http:", "https:"].includes(parsed.protocol)) || parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) throw new Error(`Invalid allowed origin: ${value}`);
  return parsed.origin;
}

export function parseAllowedOrigins(value: string | undefined, fallback: string[]): string[] {
  const raw = value === undefined ? fallback : value.split(",").map((item) => item.trim()).filter(Boolean);
  return [...new Set(raw.map(normalizeOrigin))];
}

export function isAllowedOrigin(origin: string | null, allowedOrigins: string[]): boolean {
  if (!origin || origin === "null") return false;
  try { return allowedOrigins.includes(normalizeOrigin(origin)); } catch { return false; }
}

function hasCookie(request: Request): boolean {
  const cookie = request.headers.get("cookie") ?? "";
  return COOKIE_NAMES.some((name) => new RegExp(`(?:^|;)\\s*${name}=`).test(cookie));
}

function denied(message: string, status = 403): Response {
  return new Response(JSON.stringify({ detail: message }), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

export function installHttpSecurity(app: any, options: { allowedOrigins: string[] }): void {
  app.onRequest(({ request, set }: any) => {
    const pathname = new URL(request.url).pathname;
    if (pathname === "/api" || pathname.startsWith("/api/")) {
      set.headers["cache-control"] = "private, no-store";
    }
    const origin = request.headers.get("origin");
    const allowed = origin !== null && isAllowedOrigin(origin, options.allowedOrigins);
    if (origin !== null && !allowed) return denied("Request origin is not allowed.");
    if (allowed) {
      set.headers["access-control-allow-origin"] = normalizeOrigin(origin);
      set.headers["access-control-allow-credentials"] = "true";
      set.headers.vary = "Origin";
      if (request.method === "OPTIONS") {
        set.headers["access-control-allow-methods"] = "GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS";
        set.headers["access-control-allow-headers"] = "content-type, x-requested-with";
        set.status = 204;
        return new Response(null, { status: 204, headers: { "access-control-allow-origin": normalizeOrigin(origin), "access-control-allow-credentials": "true", "access-control-allow-methods": "GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS", "access-control-allow-headers": "content-type, x-requested-with", vary: "Origin" } });
      }
    }
    if (!UNSAFE_METHODS.has(request.method)) return;
    if (!hasCookie(request)) return;
    if (origin === null) return denied("A valid Origin is required for this request.");
    if (!allowed) return denied("Request origin is not allowed.");
  });
}

function proxyAddressBlockList(addresses: string[]): BlockList {
  const blockList = new BlockList();
  for (const entry of addresses) {
    const [rawAddress, rawPrefix, extra] = entry.split("/");
    if (rawAddress === undefined) throw new Error("TRUSTED_PROXY_ADDRESSES must contain IPv4/IPv6 addresses or CIDR ranges only.");
    const address = rawAddress;
    const family = isIP(address);
    if (!family || extra !== undefined) throw new Error("TRUSTED_PROXY_ADDRESSES must contain IPv4/IPv6 addresses or CIDR ranges only.");
    if (rawPrefix !== undefined && !/^(0|[1-9]\d{0,2})$/.test(rawPrefix)) {
      throw new Error("TRUSTED_PROXY_ADDRESSES contains an invalid CIDR prefix.");
    }
    const prefix = rawPrefix === undefined ? (family === 4 ? 32 : 128) : Number(rawPrefix);
    const maxPrefix = family === 4 ? 32 : 128;
    if (!Number.isInteger(prefix) || prefix < 1 || prefix > maxPrefix) {
      throw new Error("TRUSTED_PROXY_ADDRESSES contains an invalid CIDR prefix.");
    }
    const type = family === 4 ? "ipv4" : "ipv6";
    if (rawPrefix === undefined) blockList.addAddress(address, type);
    else blockList.addSubnet(address, prefix, type);
  }
  return blockList;
}

export function isTrustedProxyAddress(address: string, trustedProxyAddresses: string[]): boolean {
  const family = isIP(address);
  if (!family || trustedProxyAddresses.length === 0) return false;
  return proxyAddressBlockList(trustedProxyAddresses).check(address, family === 4 ? "ipv4" : "ipv6");
}

export function parseTrustedProxyAddresses(value: string | undefined): string[] {
  if (!value?.trim()) return [];
  const addresses = value.split(",").map((item) => item.trim()).filter(Boolean);
  const unique = [...new Set(addresses)];
  proxyAddressBlockList(unique);
  return unique;
}
