import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { createServer } from "node:net";
import { isAbsolute, join, relative, resolve } from "node:path";

const CONFIG_FILE = ".env.worktree";
const PORT_START = 30_000;
const PORT_PAIR_COUNT = 10_000;
const REQUIRED_PATHS = [
  "OPERATOROS_DATA_DIR",
  "TMPDIR",
  "XDG_CACHE_HOME",
  "BUN_INSTALL_CACHE_DIR",
  "BUN_RUNTIME_TRANSPILER_CACHE_PATH",
  "OPERATOROS_ARTIFACTS_DIR",
] as const;

export type WorktreeEnvironment = Record<string, string>;

interface Identity {
  root: string;
  gitDir: string;
  commonDir: string;
  repoId: string;
  worktreeId: string;
}

function fail(code: string, detail?: string): never {
  throw new Error(detail ? `${code}: ${detail}` : code);
}

function contains(root: string, path: string): boolean {
  const rel = relative(resolve(root), resolve(path));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function git(root: string, args: string[]): string {
  const env = { ...process.env };
  const local = spawnSync("git", ["rev-parse", "--local-env-vars"], { cwd: root, encoding: "utf8", env });
  if (local.error || local.status !== 0) fail("WORKTREE_GIT_ENV_UNAVAILABLE", root);
  for (const key of local.stdout.trim().split("\n")) delete env[key];
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", env });
  if (result.error || result.status !== 0) fail("WORKTREE_GIT_IDENTITY_UNAVAILABLE", root);
  return result.stdout.trim();
}

function identity(cwd = process.cwd()): Identity {
  const root = realpathSync(git(cwd, ["rev-parse", "--show-toplevel"]));
  const gitDir = realpathSync(git(root, ["rev-parse", "--absolute-git-dir"]));
  const commonValue = git(root, ["rev-parse", "--git-common-dir"]);
  const commonDir = realpathSync(resolve(root, commonValue));
  return {
    root,
    gitDir,
    commonDir,
    repoId: createHash("sha256").update(commonDir).digest("hex").slice(0, 16),
    worktreeId: createHash("sha256").update(gitDir).digest("hex").slice(0, 16),
  };
}

function readEnvironment(path: string): WorktreeEnvironment {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink()) fail("WORKTREE_RESOURCES_CONFIG_PATH_REJECTED", path);
  if (process.getuid && stat.uid !== process.getuid()) fail("WORKTREE_RESOURCES_CONFIG_OWNER_REJECTED", path);
  if ((stat.mode & 0o077) !== 0) fail("WORKTREE_RESOURCES_CONFIG_PERMISSIONS_REJECTED", path);
  const result: WorktreeEnvironment = {};
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    if (!line || line.startsWith("#")) continue;
    const separator = line.indexOf("=");
    if (separator <= 0) fail("WORKTREE_RESOURCES_CONFIG_INVALID", path);
    const key = line.slice(0, separator);
    const encoded = line.slice(separator + 1);
    let value: unknown;
    try { value = JSON.parse(encoded.replace(/\\\$/g, "$")); } catch { fail("WORKTREE_RESOURCES_CONFIG_INVALID", path); }
    if (!/^[A-Z][A-Z0-9_]*$/.test(key) || typeof value !== "string") fail("WORKTREE_RESOURCES_CONFIG_INVALID", path);
    result[key] = value;
  }
  return result;
}

function environmentFile(identity: Identity): string {
  return join(identity.root, CONFIG_FILE);
}

function primaryWorktree(value: Identity): boolean {
  return value.gitDir === value.commonDir;
}

function taskResourceRoot(value: Identity): string {
  const configuredHome = process.env.XDG_DATA_HOME || join(homedir(), ".local", "share");
  if (!isAbsolute(configuredHome)) fail("WORKTREE_XDG_DATA_HOME_NOT_ABSOLUTE");
  const dataHome = resolve(configuredHome);
  if (!existsSync(dataHome)) mkdirSync(dataHome, { recursive: true, mode: 0o700 });
  const canonicalHome = realpathSync(dataHome);
  const resourceHome = join(canonicalHome, "operatoros", "development", "worktrees");
  const root = join(resourceHome, value.repoId, value.worktreeId);
  if (contains(value.root, root) || contains("/var/lib/operatoros/data", root) || contains("/mnt/podman-data", root)) {
    fail("WORKTREE_RESOURCE_PATH_REJECTED", root);
  }
  return root;
}

function ensurePrivateDirectory(path: string): void {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.isSymbolicLink()) fail("WORKTREE_RESOURCE_PATH_REJECTED", path);
  if (process.getuid && stat.uid !== process.getuid()) fail("WORKTREE_RESOURCE_OWNER_REJECTED", path);
  if ((stat.mode & 0o077) !== 0) fail("WORKTREE_RESOURCE_PERMISSIONS_REJECTED", path);
  if (realpathSync(path) !== resolve(path)) fail("WORKTREE_RESOURCE_PATH_REJECTED", path);
}

function encodedEnvironment(values: WorktreeEnvironment): string {
  return `${Object.entries(values).map(([key, value]) => `${key}=${JSON.stringify(value).replaceAll("$", "\\$")}`).join("\n")}\n`;
}

function available(port: number): Promise<boolean> {
  return new Promise((resolveResult) => {
    const server = createServer();
    server.once("error", () => resolveResult(false));
    server.listen(port, "127.0.0.1", () => server.close(() => resolveResult(true)));
  });
}

function configuredPorts(value: Identity): Set<number> {
  const ports = new Set<number>();
  const worktrees = git(value.root, ["worktree", "list", "--porcelain"])
    .split(/\r?\n/)
    .filter((line) => line.startsWith("worktree "))
    .map((line) => line.slice("worktree ".length));
  for (const worktree of worktrees) {
    const file = join(worktree, CONFIG_FILE);
    if (!existsSync(file)) continue;
    try {
      const port = Number(readEnvironment(file).PORT);
      if (Number.isInteger(port) && port >= 1 && port <= 65_534) {
        ports.add(port);
        ports.add(port + 1);
      }
    } catch {
      fail("WORKTREE_RESOURCES_CONFIG_INVALID", file);
    }
  }
  return ports;
}

async function allocatePorts<T>(value: Identity, resourceHome: string, commit: (port: number) => T): Promise<T> {
  ensurePrivateDirectory(resourceHome);
  const lockPath = join(resourceHome, ".port-allocation.lock");
  let lock: number;
  try { lock = openSync(lockPath, "wx", 0o600); }
  catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") fail("WORKTREE_PORT_ALLOCATION_BUSY", lockPath);
    throw error;
  }
  try {
    const used = configuredPorts(value);
    const start = Number.parseInt(value.worktreeId.slice(0, 8), 16) % PORT_PAIR_COUNT;
    for (let offset = 0; offset < PORT_PAIR_COUNT; offset++) {
      const candidate = PORT_START + ((start + offset) % PORT_PAIR_COUNT) * 2;
      if (used.has(candidate) || used.has(candidate + 1)) continue;
      if (await available(candidate) && await available(candidate + 1)) return commit(candidate);
    }
    fail("WORKTREE_NO_AVAILABLE_PORT_PAIR");
  } finally {
    closeSync(lock);
    unlinkSync(lockPath);
  }
}

function expectedEnvironment(value: Identity, root: string, port: number): WorktreeEnvironment {
  return {
    OPERATOROS_WORKTREE_ROOT: value.root,
    OPERATOROS_WORKTREE_RESOURCE_HOME: resolve(root, "..", ".."),
    OPERATOROS_WORKTREE_RESOURCE_DIR: root,
    OPERATOROS_WORKTREE_RESOURCE_ID: `${value.repoId}-${value.worktreeId}`,
    OPERATOROS_DATA_DIR: join(root, "data"),
    TMPDIR: join(root, "tmp"),
    XDG_CACHE_HOME: join(root, "xdg-cache"),
    BUN_INSTALL_CACHE_DIR: join(root, "bun-cache"),
    BUN_RUNTIME_TRANSPILER_CACHE_PATH: join(root, "transpiler-cache"),
    OPERATOROS_ARTIFACTS_DIR: join(root, "artifacts"),
    PORT: String(port),
    BACKEND_PORT: String(port),
    FRONTEND_PORT: String(port + 1),
    OPERATOROS_API_PORT: String(port),
    OPERATOROS_HTTP_PORT: String(port + 1),
    COMPOSE_PROJECT_NAME: `operatoros-${value.worktreeId}`,
  };
}

function verifyEnvironment(value: Identity, env: WorktreeEnvironment, path: string): void {
  if (env.OPERATOROS_WORKTREE_ROOT !== value.root
    || env.OPERATOROS_WORKTREE_RESOURCE_ID !== `${value.repoId}-${value.worktreeId}`
    || !env.OPERATOROS_WORKTREE_RESOURCE_HOME
    || resolve(env.OPERATOROS_WORKTREE_RESOURCE_DIR ?? "!") !== resolve(join(env.OPERATOROS_WORKTREE_RESOURCE_HOME, value.repoId, value.worktreeId))) {
    fail("WORKTREE_RESOURCES_CONFIG_IDENTITY_MISMATCH", path);
  }
  const port = Number(env.PORT);
  if (!Number.isInteger(port) || port < PORT_START || port + 1 > PORT_START + PORT_PAIR_COUNT * 2 - 1
    || env.BACKEND_PORT !== String(port) || env.FRONTEND_PORT !== String(port + 1)
    || env.OPERATOROS_API_PORT !== String(port) || env.OPERATOROS_HTTP_PORT !== String(port + 1)
    || env.COMPOSE_PROJECT_NAME !== `operatoros-${value.worktreeId}`) {
    fail("WORKTREE_RESOURCES_CONFIG_INVALID", path);
  }
  for (const key of REQUIRED_PATHS) {
    const candidate = env[key];
    const expected = key === "OPERATOROS_DATA_DIR" ? join(env.OPERATOROS_WORKTREE_RESOURCE_DIR!, "data")
      : key === "TMPDIR" ? join(env.OPERATOROS_WORKTREE_RESOURCE_DIR!, "tmp")
        : key === "XDG_CACHE_HOME" ? join(env.OPERATOROS_WORKTREE_RESOURCE_DIR!, "xdg-cache")
          : key === "BUN_INSTALL_CACHE_DIR" ? join(env.OPERATOROS_WORKTREE_RESOURCE_DIR!, "bun-cache")
            : key === "BUN_RUNTIME_TRANSPILER_CACHE_PATH" ? join(env.OPERATOROS_WORKTREE_RESOURCE_DIR!, "transpiler-cache")
              : join(env.OPERATOROS_WORKTREE_RESOURCE_DIR!, "artifacts");
    if (!candidate || resolve(candidate) !== resolve(expected)) fail("WORKTREE_RESOURCES_CONFIG_INVALID", `${path} (${key})`);
  }
}

function ensureResourceDirectories(root: string): void {
  for (const name of ["data", "tmp", "xdg-cache", "bun-cache", "transpiler-cache", "artifacts"]) {
    ensurePrivateDirectory(join(root, name));
  }
}

function verifyResourceDirectories(root: string): void {
  for (const name of ["data", "tmp", "xdg-cache", "bun-cache", "transpiler-cache", "artifacts"]) {
    const path = join(root, name);
    const stat = lstatSync(path);
    if (!stat.isDirectory() || stat.isSymbolicLink() || (stat.mode & 0o077) !== 0) fail("WORKTREE_RESOURCE_DIRECTORY_INVALID", path);
    if (process.getuid && stat.uid !== process.getuid()) fail("WORKTREE_RESOURCE_OWNER_REJECTED", path);
    if (realpathSync(path) !== resolve(path)) fail("WORKTREE_RESOURCE_PATH_REJECTED", path);
  }
}

function writeEnvironment(path: string, values: WorktreeEnvironment): void {
  const temporary = `${path}.tmp-${process.pid}`;
  writeFileSync(temporary, encodedEnvironment(values), { flag: "wx", mode: 0o600 });
  try {
    linkSync(temporary, path);
  } finally {
    unlinkSync(temporary);
  }
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || (stat.mode & 0o077) !== 0) fail("WORKTREE_RESOURCES_CONFIG_PERMISSIONS_REJECTED", path);
}

export async function initializeWorktreeResources(cwd = process.cwd()): Promise<WorktreeEnvironment | undefined> {
  const current = identity(cwd);
  if (primaryWorktree(current)) return undefined;
  const path = environmentFile(current);
  if (existsSync(path)) {
    const existing = readEnvironment(path);
    verifyEnvironment(current, existing, path);
    ensureResourceDirectories(existing.OPERATOROS_WORKTREE_RESOURCE_DIR!);
    return existing;
  }
  const root = taskResourceRoot(current);
  const resourceHome = join(root, "..", "..");
  return allocatePorts(current, resourceHome, (port) => {
    ensurePrivateDirectory(root);
    const values = expectedEnvironment(current, root, port);
    ensureResourceDirectories(root);
    writeEnvironment(path, values);
    return values;
  });
}

export async function worktreeResourceDoctor(cwd = process.cwd()): Promise<void> {
  const current = identity(cwd);
  if (primaryWorktree(current)) {
    const defaultRoot = process.env.OPERATOROS_DATA_DIR
      ? resolve(process.env.OPERATOROS_DATA_DIR)
      : resolve(process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "operatoros", "development", current.repoId);
    console.log(`PASS: primary worktree retains its existing default data root (${defaultRoot})`);
    return;
  }
  const path = environmentFile(current);
  if (!existsSync(path)) fail("WORKTREE_RESOURCES_NOT_INITIALIZED", `run 'mise run worktree:init' in ${current.root}`);
  const env = readEnvironment(path);
  verifyEnvironment(current, env, path);
  verifyResourceDirectories(env.OPERATOROS_WORKTREE_RESOURCE_DIR!);
  for (const key of REQUIRED_PATHS) {
    if (process.env[key] && resolve(process.env[key]!) !== resolve(env[key])) fail("WORKTREE_RESOURCE_ENV_MISMATCH", key);
  }
  console.log(`PASS: worktree resource identity ${env.OPERATOROS_WORKTREE_RESOURCE_ID}`);
  console.log(`PASS: synthetic SQLite root ${env.OPERATOROS_DATA_DIR}`);
  console.log(`PASS: isolated temp, cache, and artifact roots under ${env.OPERATOROS_WORKTREE_RESOURCE_DIR}`);
  console.log(`PASS: reserved loopback ports ${env.PORT}/${env.OPERATOROS_HTTP_PORT}; Compose project ${env.COMPOSE_PROJECT_NAME}`);
}

async function main(): Promise<void> {
  const action = process.argv[2] ?? "doctor";
  if (action === "init") {
    const env = await initializeWorktreeResources();
    if (!env) {
      console.log("INFO: primary worktree keeps its established default data root");
      return;
    }
    console.log(`PASS: isolated development resources initialized (${env.OPERATOROS_WORKTREE_RESOURCE_ID})`);
    return;
  }
  if (action === "doctor") return worktreeResourceDoctor();
  fail("WORKTREE_RESOURCES_USAGE", "use 'init' or 'doctor'");
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
