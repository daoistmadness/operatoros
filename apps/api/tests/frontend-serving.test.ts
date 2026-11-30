import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveOperatorOSPaths } from "@operatoros/db";
import { createApp } from "../src/app";

const localOrigin = "http://localhost:8000";
const auth = { authCookieSecret: "synthetic-frontend-test-cookie-secret", allowedOrigins: [localOrigin] };
const shell = "<!doctype html><main>OperatorOS</main>";
let root: string;
let frontendDir: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "operatoros-frontend-serving-"));
  frontendDir = join(root, "client");
  mkdirSync(join(frontendDir, "assets"), { recursive: true });
  writeFileSync(join(frontendDir, "index.html"), shell);
  writeFileSync(join(frontendDir, ".frontend-assets.json"), JSON.stringify({
    "assets/app-deadbeef.js": true, "assets/escape.js": false, "icon.svg": false,
  }));
  writeFileSync(join(frontendDir, "assets/app-deadbeef.js"), "export {};");
  writeFileSync(join(frontendDir, "icon.svg"), "<svg/>");
  writeFileSync(join(frontendDir, "secret.js"), "private");
  writeFileSync(join(root, "private.js"), "private");
  symlinkSync(join(root, "private.js"), join(frontendDir, "assets/escape.js"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function app(environment: "test" | "production" = "test") {
  return createApp({ environment, frontendDir, frontendDevReload: true, auth })
    .get("/students", () => ({ legacy: true }));
}
function request(path: string, accept?: string, method = "GET", origin?: string) {
  const headers = new Headers();
  if (accept !== undefined) headers.set("accept", accept);
  if (origin !== undefined) headers.set("origin", origin);
  return new Request(`http://localhost:8000${path}`, { headers, method });
}

test.each([undefined, "*/*", "application/json", "text/html;q=0", "text/html;q=0.5,application/json;q=0.5", "text/html;q=0.5,application/json", "text/html;q=1=0", 'application/json;profile="x,text/html"', 'application/json;profile="x,text/html'])("legacy GET falls through with Accept %s", async (accept) => {
  const response = await app().handle(request("/students", accept));
  expect(response.status).toBe(200);
  expect(response.headers.get("vary")).toBe("Accept");
  expect(await response.json()).toEqual({ legacy: true });
});

test("explicit browser navigation negotiates the shell and extends Vary", async () => {
  const server = app();
  for (const path of ["/", "/students", "/students/42", "/analytics/attendance", "/unknown-browser-location"]) {
    const response = await server.handle(request(path, 'application/json;q=0.4,text/html;profile="unused;q=0";q=0.7,*/*', "GET", localOrigin));
    expect(response.headers.get("vary")).toBe("Origin, Accept");
    expect(response.headers.get("access-control-allow-origin")).toBe(localOrigin);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.text()).toBe(shell);
  }
  expect(await (await server.handle(request("/"))).json()).toHaveProperty("status", "ok");
});

test("preserves reserved routes, API errors, unsafe methods and Origin rejection", async () => {
  const server = app("production");
  expect(await (await server.handle(request("/health", "text/html"))).json()).toEqual({ status: "ok" });
  expect(await (await server.handle(request("/ready", "text/html"))).json()).toHaveProperty("ready");
  for (const path of ["/api", "/api/missing", "/__dev/reload"]) {
    const response = await server.handle(request(path, "text/html"));
    expect(response.status).toBe(404);
    expect(await response.json()).toHaveProperty("error.code", "NOT_FOUND");
  }
  const rejected = await server.handle(request("/students", "text/html", "POST"));
  expect(rejected.status).toBe(404);
  expect(await (await server.handle(request("/students", "text/html", "GET", "https://example.test"))).json()).toHaveProperty("detail");
});

test("serves only published assets with their cache and HEAD headers", async () => {
  const server = app();
  for (const [path, cache] of [
    ["/students", "private, no-store"], ["/assets/app-deadbeef.js", "public, max-age=31536000, immutable"], ["/icon.svg", "no-cache"],
  ] as const) {
    const get = await server.handle(request(path, "text/html"));
    const head = await server.handle(request(path, "text/html", "HEAD"));
    expect(get.status).toBe(200);
    expect(head.status).toBe(get.status);
    expect(head.headers.get("content-type")).toBe(get.headers.get("content-type"));
    expect(head.headers.get("content-length")).toBe(get.headers.get("content-length"));
    expect(head.headers.get("cache-control")).toBe(cache);
    expect(await head.text()).toBe("");
  }
  for (const path of ["/assets/missing.js", "/assets/escape.js", "/secret.js", "/.frontend-assets.json", "/assets/%2e%2e%2fsecret.js"]) {
    expect((await server.handle(request(path, "text/html"))).status).toBe(404);
    const head = await server.handle(request(path, "text/html", "HEAD"));
    expect(head.status).toBe(404);
    expect(await head.text()).toBe("");
  }
});


test("never serves artifacts rooted under application data", async () => {
  const dataPaths = resolveOperatorOSPaths({ env: { OPERATOROS_DATA_DIR: root } });
  const server = createApp({ environment: "test", frontendDir, dataPaths });
  expect((await server.handle(request("/students", "text/html"))).status).toBe(404);
  expect((await server.handle(request("/assets/app-deadbeef.js", "text/javascript"))).status).toBe(404);
});

test("managed development rejects foreign Host headers", async () => {
  const server = createApp({ environment: "development", frontendDir, frontendDevReload: true, auth, port: 8000 });
  const foreign = new Request("http://localhost:8000/", { headers: { host: "other.example:8000", accept: "text/html" } });
  expect((await server.handle(foreign)).status).toBe(403);
  expect(await (await server.handle(request("/", "text/html"))).text()).toBe(shell);
});

test("refreshes manifest after an in-place directory rebuild and survives absent dev roots", async () => {
  const server = app();
  expect((await server.handle(request("/assets/app-deadbeef.js", "text/javascript"))).status).toBe(200);

  const stage = join(root, "client-next");
  mkdirSync(join(stage, "assets"), { recursive: true });
  writeFileSync(join(stage, "index.html"), shell);
  writeFileSync(join(stage, ".frontend-assets.json"), JSON.stringify({ "assets/app-cafebabe.js": true }));
  writeFileSync(join(stage, "assets/app-cafebabe.js"), "export const v = 2;");
  rmSync(frontendDir, { recursive: true, force: true });
  const { renameSync } = await import("node:fs");
  renameSync(stage, frontendDir);

  const rebuilt = await server.handle(request("/assets/app-cafebabe.js", "text/javascript"));
  expect(rebuilt.status).toBe(200);
  expect(rebuilt.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  expect((await server.handle(request("/assets/app-deadbeef.js", "text/javascript"))).status).toBe(404);

  rmSync(frontendDir, { recursive: true, force: true });
  const devApp = createApp({ environment: "development", frontendDir, frontendDevReload: true, auth, port: 0 });
  devApp.listen(0);
  await Bun.sleep(200);
  await devApp.stop();
});
