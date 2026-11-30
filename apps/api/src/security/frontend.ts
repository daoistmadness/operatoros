import { readFileSync, realpathSync, statSync } from "node:fs";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";

interface FrontendHooks {
  onRequest(handler: (context: { request: Request; set: { headers: Record<string, unknown> } }) => Response | undefined): unknown;
  onStart(handler: () => void): unknown;
  onStop(handler: () => void): unknown;
}

interface FrontendServingConfig {
  frontendDir: string;
  dataDir?: string;
  devReload: boolean;
  devHosts: ReadonlySet<string>;
}

const reloadPath = "/__dev/reload";
const enc = new TextEncoder();

function within(root: string, path: string): boolean {
  const suffix = relative(root, path);
  return suffix === "" || (!isAbsolute(suffix) && suffix !== ".." && !suffix.startsWith(`..${sep}`));
}

function canonical(path: string): string {
  try { return realpathSync(path); } catch { return resolve(path); }
}

function publicFile(root: string, name: string): string | undefined {
  try {
    const path = join(root, name);
    if (realpathSync(path) === path && statSync(path).isFile()) return path;
  } catch {
    // An absent or replaced asset is a 404.
  }
}

// Wildcards never opt in to HTML. Explicit JSON wins ties and higher quality.
export function explicitlyAcceptsHtml(accept: string | null): boolean {
  if (!accept || !/^(?:[^"]|"(?:[^"\\]|\\.)*")*$/.test(accept)) return false;
  let html = 0;
  let json = 0;
  for (const range of accept.match(/(?:[^",]|"(?:[^"\\]|\\.)*")+/g) ?? []) {
    const [media, ...parameters] = (range.match(/(?:[^";]|"(?:[^"\\]|\\.)*")+/g) ?? []).map((part) => part.trim().toLowerCase());
    if (media !== "text/html" && media !== "application/json") continue;
    const weights = parameters.filter((part) => /^q\s*=/.test(part));
    const quality = weights[0]?.replace(/^q\s*=\s*/, "");
    const weight = weights.length === 0 ? 1
      : weights.length === 1 && quality && /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.test(quality) ? Number(quality) : 0;
    if (media === "text/html") html = Math.max(html, weight);
    else json = Math.max(json, weight);
  }
  return html > json;
}

export function installFrontendServing(app: FrontendHooks, options: FrontendServingConfig): void {
  const frontendDir = resolve(options.frontendDir);
  const dataDir = options.dataDir && canonical(options.dataDir);
  let cachedManifestKey: string | undefined;
  let assets = new Map<string, boolean>();

  function buildRoot(): string {
    const root = realpathSync(frontendDir);
    if (dataDir && (within(dataDir, root) || within(root, dataDir))) {
      throw new Error("Frontend output and application data must be separate.");
    }
    return root;
  }

  function currentRoot(): string | undefined {
    try { return buildRoot(); } catch { return undefined; }
  }

  const clients = new Set<ReadableStreamDefaultController<Uint8Array>>();
  if (options.devReload) {
    let timer: ReturnType<typeof setInterval> | undefined;
    app.onStart(() => {
      let previous = currentRoot();
      let heartbeat = Date.now();
      timer = setInterval(() => {
        const next = currentRoot();
        const changed = next !== undefined && next !== previous;
        if (!changed && Date.now() - heartbeat < 4_000) return;
        if (next !== undefined) previous = next;
        heartbeat = Date.now();
        const payload = enc.encode(changed ? "data: reload\n\n" : ": heartbeat\n\n");
        for (const client of clients) {
          try { client.enqueue(payload); } catch { clients.delete(client); }
        }
      }, 150);
      timer.unref();
    });
    app.onStop(() => {
      clearInterval(timer);
      for (const client of clients) {
        try { client.close(); } catch { /* disconnected */ }
      }
      clients.clear();
    });
  }

  app.onRequest(({ request, set }) => {
    const url = new URL(request.url);
    if (options.devReload && !options.devHosts.has(request.headers.get("host")?.toLowerCase() ?? url.host)) {
      return new Response("Host is not allowed.", { status: 403, headers: { "cache-control": "no-store" } });
    }
    const { method } = request;
    if (method !== "GET" && method !== "HEAD") return;
    const { pathname } = url;
    let path: string;
    try { path = decodeURIComponent(pathname); } catch { return; }
    if (/^\/(?:api|health|ready|openapi)(?:\/|$)/.test(path)) return;
    if (path.startsWith("/__dev/")) {
      if (!options.devReload || path !== reloadPath || method !== "GET") return;
      let client: ReadableStreamDefaultController<Uint8Array>;
      return new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          client = controller;
          clients.add(client);
          client.enqueue(enc.encode(": connected\n\n"));
        },
        cancel() { clients.delete(client); },
      }), { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
    }

    const name = path.slice(1);
    const asset = path === "/assets" || path.startsWith("/assets/") || (extname(path) !== "" && path !== "/index.html" && path !== "/_shell.html");
    if (!asset) {
      const vary = set.headers.vary;
      const values = (Array.isArray(vary) ? vary.join(",") : String(vary ?? "")).split(",").map((value) => value.trim()).filter(Boolean);
      if (!values.some((value) => value === "*" || value.toLowerCase() === "accept")) values.push("Accept");
      set.headers.vary = values.join(", ");
      if (!explicitlyAcceptsHtml(request.headers.get("accept"))) return;
    }

    const headers = new Headers({ "cache-control": "no-store", "x-content-type-options": "nosniff" });
    if (!asset) headers.set("cache-control", "private, no-store");
    const missing = () => {
      headers.set("content-type", "text/plain; charset=utf-8");
      headers.set("content-length", "15");
      return new Response(method === "HEAD" ? null : "Asset not found", { status: 404, headers });
    };
    let root: string;
    try {
      root = buildRoot();
      const manifest = publicFile(root, ".frontend-assets.json");
      const manifestStat = manifest ? statSync(manifest) : undefined;
      const manifestKey = manifestStat ? `${root}:${manifestStat.ino}:${manifestStat.mtimeMs}:${manifestStat.size}` : root;
      if (manifestKey !== cachedManifestKey) {
        assets = manifest ? new Map(Object.entries(JSON.parse(readFileSync(manifest, "utf8")))) : new Map();
        cachedManifestKey = manifestKey;
      }
    } catch { return missing(); }

    if (asset && (!assets.has(name) || !name.split("/").every((segment) => /^[a-z0-9][a-z0-9_.-]*$/i.test(segment)))) return missing();
    const pathToServe = publicFile(root, asset ? name : "index.html");
    if (!pathToServe) return missing();
    const file = Bun.file(pathToServe);
    headers.set("content-type", file.type);
    headers.set("content-length", String(file.size));
    if (asset) headers.set("cache-control", assets.get(name) === true ? "public, max-age=31536000, immutable" : "no-cache");
    return new Response(method === "HEAD" ? null : file, { headers });
  });
}
