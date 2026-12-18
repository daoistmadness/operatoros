import { randomBytes } from "node:crypto";
import { watch, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CURRENT_SCHEMA_VERSION, resolveOperatorOSPaths } from "@operatoros/db";
import { parseTailnetOrigin } from "./operatoros-dev-runtime";
import { initializeWorktreeResources } from "./worktree-resources";
import { buildFrontendAtomic } from "../apps/web/build-bun";

const root = join(import.meta.dir, "..");
const inheritedEnvironment = { ...process.env };
const worktreeEnvironment = await initializeWorktreeResources(root);
if (worktreeEnvironment) Object.assign(process.env, worktreeEnvironment);
const args = process.argv.slice(2);
const worktreeEnvironmentAlreadyLoaded = worktreeEnvironment
  && Object.entries(worktreeEnvironment).every(([key, value]) => inheritedEnvironment[key] === value);
if (worktreeEnvironment && !worktreeEnvironmentAlreadyLoaded) {
  const child = Bun.spawn([
    process.execPath,
    "--no-env-file",
    "--env-file=.env.worktree",
    join(root, "scripts/dev-bun.ts"),
    ...args,
  ], {
    cwd: root,
    env: process.env,
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  });
  process.once("SIGINT", () => child.kill("SIGINT"));
  process.once("SIGTERM", () => child.kill("SIGTERM"));
  process.exit(await child.exited);
}
if (args.length > 0) {
  const wrapper = Bun.spawn(["bash", join(root, "start-dev.sh"), ...args], {
    cwd: root, stdin: "inherit", stdout: "inherit", stderr: "inherit",
  });
  process.once("SIGINT", () => wrapper.kill("SIGINT"));
  process.once("SIGTERM", () => wrapper.kill("SIGTERM"));
  process.exit(await wrapper.exited);
}

const host = "127.0.0.1";
const port = Number(process.env.PORT ?? "8000");
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be between 1 and 65535.");
for (const key of ["HOST", "BACKEND_HOST", "FRONTEND_HOST"]) {
  if (process.env[key] && process.env[key] !== host) throw new Error(`${key} must be ${host}.`);
}

const paths = resolveOperatorOSPaths({ repositoryRoot: root });
const prepare = Bun.spawnSync([process.execPath, "--no-env-file", "packages/db/src/dev-db-cli.ts", "ensure", "--repo", root, "--data-dir", paths.dataDir, "--expected-schema", CURRENT_SCHEMA_VERSION], { cwd: root });
if (prepare.exitCode !== 0) throw new Error(prepare.stderr.toString() || prepare.stdout.toString());

const secretPath = join(paths.dataDir, "auth-cookie-secret");
if (!process.env.AUTH_COOKIE_SECRET) {
  try { writeFileSync(secretPath, randomBytes(32).toString("hex"), { mode: 0o600, flag: "wx" }); }
  catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
  }
}
const origin = `http://${host}:${port}`;
const tailnetOrigin = process.env.OPERATOROS_DEV_TAILNET_ORIGIN;
const tailnet = tailnetOrigin ? parseTailnetOrigin(tailnetOrigin).origin : undefined;
const runtimeDir = mkdtempSync(join(tmpdir(), "operatoros-dev-"));
const publishDir = join(runtimeDir, "client");
const env = {
  ...process.env,
  NODE_ENV: "development",
  HOST: host,
  PORT: String(port),
  OPERATOROS_DATA_DIR: paths.dataDir,
  DATABASE_URL: `sqlite:///${paths.databasePath}`,
  AUTH_COOKIE_SECRET: process.env.AUTH_COOKIE_SECRET ?? readFileSync(secretPath, "utf8").trim(),
  ASTRYX_SETUP_TOKEN: process.env.ASTRYX_SETUP_TOKEN ?? randomBytes(32).toString("hex"),
  OPERATOROS_MANAGED_DEV_SETUP: "true",
  COOKIE_SECURE: tailnet ? "true" : "false",
  ALLOWED_ORIGINS: tailnet ?? `${origin},http://localhost:${port}`,
  TRUSTED_PROXY_ADDRESSES: "",
  OPERATOROS_FRONTEND_DIR: publishDir,
  OPERATOROS_DEV_RELOAD: "1",
};

let backend: ReturnType<typeof startBackend> | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let active: Promise<void> | undefined;
let stopping = false;
let rebuild = false;
let regenerate = false;
let restart = false;
const watchers: ReturnType<typeof watch>[] = [];

function startBackend() {
  const child = Bun.spawn([process.execPath, "--no-env-file", "apps/api/src/server.ts"], {
    cwd: root, env, stdin: "ignore", stdout: "inherit", stderr: "inherit",
  });
  void child.exited.then((code) => {
    if (!stopping && backend === child) {
      console.error(`OperatorOS backend exited (${code}).`);
      void shutdown(1);
    }
  });
  return child;
}

async function stopBackend() {
  const child = backend;
  backend = undefined;
  if (!child || child.exitCode !== null) return;
  child.kill("SIGTERM");
  const deadline = setTimeout(() => child.kill("SIGKILL"), 8000);
  try { await child.exited; } finally { clearTimeout(deadline); }
}

async function waitForBackend() {
  for (let attempt = 0; attempt < 100 && !stopping && backend?.exitCode === null; attempt++) {
    try {
      const response = await fetch(`${origin}/ready`, { signal: AbortSignal.timeout(1000) });
      const payload: unknown = await response.json();
      if (response.ok && payload && typeof payload === "object" && "ready" in payload && payload.ready === true) {
        console.log(`OperatorOS ready at ${origin} (backend PID ${backend?.pid})`);
        return;
      }
    } catch { /* Listener is starting. */ }
    await Bun.sleep(100);
  }
  if (!stopping) throw new Error("OperatorOS backend did not become ready.");
}

async function build(regenerateRoutes: boolean) {
  const result = await buildFrontendAtomic({ publishDir, regenerateRoutes, minify: false, atomicLink: true });
  if (!result.ok) throw new Error(result.error);
  console.log(`OperatorOS frontend built in ${result.durationMs} ms`);
}

async function consumeChanges() {
  while (!stopping && (rebuild || restart)) {
    if (rebuild) {
      const routes = regenerate;
      rebuild = regenerate = false;
      try { await build(routes); }
      catch (error) { console.error("Frontend build failed. The last successful build is still served.", error); }
    }
    if (restart && !stopping) {
      restart = false;
      await stopBackend();
      if (!stopping) {
        backend = startBackend();
        await waitForBackend();
      }
    }
  }
}

function schedule() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (active || stopping) return;
    active = consumeChanges().catch((error) => {
      console.error(error);
      queueMicrotask(() => void shutdown(1));
    }).finally(() => { active = undefined; });
  }, 80);
}

async function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  clearTimeout(timer);
  for (const watcher of watchers) watcher.close();
  await active;
  await stopBackend();
  rmSync(runtimeDir, { recursive: true, force: true });
  process.exitCode = code;
}

process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());

try {
  active = build(true);
  await active;
  active = undefined;
  if (!stopping) {
    backend = startBackend();
    await waitForBackend();
  }
  if (!stopping) {
    for (const directory of ["apps/web/src", "apps/web/public", "apps/web", "packages/ui/src", "packages/contracts/src", "apps/api/src", "packages/db/src", "packages/excel/src"]) {
      watchers.push(watch(join(root, directory), { recursive: directory !== "apps/web" }, (_event, name) => {
        if (!name || name === "routeTree.gen.ts" || name.includes(".test.")) return;
        if (directory === "apps/web" && !["index.html", "tsr.config.json"].includes(name)) return;
        if (/^(apps\/web|packages\/(ui|contracts))/.test(directory)) rebuild = true;
        if ((directory === "apps/web/src" && (name === "routes" || name.startsWith("routes/"))) || name === "tsr.config.json") regenerate = true;
        if (/^(apps\/api|packages\/(db|contracts|excel))/.test(directory)) restart = true;
        schedule();
      }));
    }
  }
} catch (error) {
  active = undefined;
  console.error(error);
  await shutdown(1);
}
