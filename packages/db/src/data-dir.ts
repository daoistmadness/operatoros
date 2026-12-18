import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, chmodSync, lstatSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const OPERATOROS_DATA_DIR_ENV = "OPERATOROS_DATA_DIR";
export const LEGACY_DATA_DIR_ENV = "OPERATOROS_DEV_DATA_DIR";
export const OPERATOROS_DATABASE_FILENAME = "operatoros.sqlite";
export const LEGACY_DATABASE_FILENAME = "operatoros-development.db";

export const OPERATOROS_SHARED_DATA_GID = 1000;
export const OPERATOROS_SHARED_DATA_DIRECTORY_MODE = 0o2770;
export const OPERATOROS_SHARED_DATA_FILE_MODE = 0o660;

export function operatorOSDataFileMode(): number {
  return process.env.NODE_ENV === "production" ? OPERATOROS_SHARED_DATA_FILE_MODE : 0o600;
}

export function operatorOSDataDirectoryMode(): number {
  return process.env.NODE_ENV === "production" ? OPERATOROS_SHARED_DATA_DIRECTORY_MODE : 0o700;
}

export function configureOperatorOSFileCreation(): void {
  if (process.env.NODE_ENV === "production") process.umask(0o007);
}

export function ensureOperatorOSDataDirectory(directory: string): void {
  const desiredMode = operatorOSDataDirectoryMode();
  mkdirSync(directory, { recursive: true, mode: desiredMode });
  const stat = lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) fail("DATA_DIR_PATH_REJECTED", directory);
  if (process.env.NODE_ENV === "production" && stat.gid !== OPERATOROS_SHARED_DATA_GID) {
    fail("DATA_DIR_GROUP_REJECTED", directory);
  }
  if (stat.uid === process.getuid?.()) {
    chmodSync(directory, desiredMode);
    return;
  }
  const effective = stat.mode & 0o7777;
  if (process.env.NODE_ENV === "production" && effective === OPERATOROS_SHARED_DATA_DIRECTORY_MODE) return;
  fail("DATA_DIR_PERMISSION_REJECTED", directory);
}

export function ensureOperatorOSDataFile(path: string): void {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink()) fail("DATA_FILE_PATH_REJECTED", path);
  if (process.env.NODE_ENV === "production" && stat.gid !== OPERATOROS_SHARED_DATA_GID) {
    fail("DATA_FILE_GROUP_REJECTED", path);
  }
  if (stat.uid === process.getuid?.()) {
    chmodSync(path, operatorOSDataFileMode());
    return;
  }
  const effective = stat.mode & 0o7777;
  if (process.env.NODE_ENV === "production" && effective === OPERATOROS_SHARED_DATA_FILE_MODE) return;
  fail("DATA_FILE_PERMISSION_REJECTED", path);
}

export interface OperatorOSPaths {
  dataDir: string;
  databasePath: string;
  backupDir: string;
  logDir: string;
  legacyDatabasePath: string;
  source: "explicit" | "legacy" | "default";
  repositoryId?: string;
}

export interface ResolveDataDirOptions {
  env?: Record<string, string | undefined>;
  repositoryRoot?: string;
  commonDirectory?: string;
  gitDirectory?: string;
  homeDirectory?: string;
}

export class DataDirectoryError extends Error {
  constructor(public readonly code: string, detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = "DataDirectoryError";
  }
}

function fail(code: string, detail?: string): never {
  throw new DataDirectoryError(code, detail);
}

function absolute(value: string, name: string): string {
  if (!isAbsolute(value)) fail("DATA_DIR_PATH_NOT_ABSOLUTE", name);
  return resolve(value);
}

function contained(path: string, root: string): boolean {
  const value = relative(root, path);
  return value === "" || (!value.startsWith("..") && !isAbsolute(value));
}

export function repositoryCommonDirectory(repositoryRoot: string): string {
  const env = { ...process.env };
  const local = spawnSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8", env });
  if (local.error || local.status !== 0) fail("DATA_DIR_REPOSITORY_ID_UNAVAILABLE", repositoryRoot);
  for (const key of local.stdout.trim().split("\n")) delete env[key];
  const result = spawnSync("git", ["-C", repositoryRoot, "rev-parse", "--git-common-dir"], { encoding: "utf8", env });
  if (result.error || result.status !== 0) fail("DATA_DIR_REPOSITORY_ID_UNAVAILABLE", repositoryRoot);
  const output = result.stdout.trim();
  if (!output) fail("DATA_DIR_REPOSITORY_ID_UNAVAILABLE", repositoryRoot);
  return resolve(repositoryRoot, output);
}

function repositoryGitDirectory(repositoryRoot: string): string {
  const env = { ...process.env };
  const local = spawnSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8", env });
  if (local.error || local.status !== 0) fail("DATA_DIR_REPOSITORY_ID_UNAVAILABLE", repositoryRoot);
  for (const key of local.stdout.trim().split("\n")) delete env[key];
  const result = spawnSync("git", ["-C", repositoryRoot, "rev-parse", "--absolute-git-dir"], { encoding: "utf8", env });
  if (result.error || result.status !== 0) fail("DATA_DIR_REPOSITORY_ID_UNAVAILABLE", repositoryRoot);
  const output = result.stdout.trim();
  if (!output) fail("DATA_DIR_REPOSITORY_ID_UNAVAILABLE", repositoryRoot);
  return resolve(output);
}

function repositoryRoot(options: ResolveDataDirOptions): string {
  return resolve(options.repositoryRoot ?? join(dirname(fileURLToPath(import.meta.url)), "../../.."));
}

function defaultDataRoot(env: Record<string, string | undefined>, home: string): string {
  if (env.XDG_DATA_HOME) return absolute(env.XDG_DATA_HOME, "XDG_DATA_HOME");
  if (process.platform === "darwin") return join(home, "Library", "Application Support");
  if (process.platform === "win32") return absolute(env.LOCALAPPDATA ?? join(home, "AppData", "Local"), "LOCALAPPDATA");
  return join(home, ".local", "share");
}

export function resolveOperatorOSPaths(options: ResolveDataDirOptions = {}): OperatorOSPaths {
  const env = options.env ?? process.env;
  const explicit = env[OPERATOROS_DATA_DIR_ENV]?.trim();
  const legacy = env[LEGACY_DATA_DIR_ENV]?.trim();
  const selected = explicit || legacy;
  const source = explicit ? "explicit" : legacy ? "legacy" : "default";
  const repo = repositoryRoot(options);
  const repositoryIdentity = selected
    ? undefined
    : options.gitDirectory
      ? resolve(options.gitDirectory)
      : options.commonDirectory
        ? resolve(options.commonDirectory)
        : repositoryGitDirectory(repo);
  const repositoryId = repositoryIdentity ? createHash("sha256").update(repositoryIdentity).digest("hex").slice(0, 16) : undefined;
  const dataDir = selected
    ? absolute(selected, explicit ? OPERATOROS_DATA_DIR_ENV : LEGACY_DATA_DIR_ENV)
    : resolve(defaultDataRoot(env, options.homeDirectory ? absolute(options.homeDirectory, "homeDirectory") : homedir()), "operatoros", "development", repositoryId!);

  const normalizedRepo = resolve(repo);
  const runtimeSessions = resolve(normalizedRepo, ".runtime", "operatoros-dev", "sessions");
  const protectedBackend = resolve(normalizedRepo, "backend");
  if (contained(dataDir, normalizedRepo) || contained(dataDir, runtimeSessions) || contained(dataDir, protectedBackend) || basename(dataDir) === "attendance.db") {
    fail("DATA_DIR_PATH_REJECTED", dataDir);
  }

  return {
    dataDir,
    databasePath: join(dataDir, OPERATOROS_DATABASE_FILENAME),
    backupDir: join(dataDir, "backups"),
    logDir: join(dataDir, "logs"),
    legacyDatabasePath: join(dataDir, LEGACY_DATABASE_FILENAME),
    source,
    ...(repositoryId ? { repositoryId } : {}),
  };
}

export function resolveDataDir(options: ResolveDataDirOptions = {}): string {
  return resolveOperatorOSPaths(options).dataDir;
}

export function ensureOperatorOSDirectories(paths: OperatorOSPaths): void {
  for (const directory of [paths.dataDir, paths.backupDir, paths.logDir]) {
    ensureOperatorOSDataDirectory(directory);
  }
  if (existsSync(paths.databasePath)) ensureOperatorOSDataFile(paths.databasePath);
}

export function assertDatabaseMigrationSafe(paths: OperatorOSPaths, exists: (path: string) => boolean = existsSync): void {
  const oldExists = exists(paths.legacyDatabasePath);
  const newExists = exists(paths.databasePath);
  if (oldExists && !newExists) fail("DATA_DIR_LEGACY_DATABASE_REQUIRES_MANUAL_MIGRATION", `${paths.legacyDatabasePath} -> ${paths.databasePath}`);
  if (oldExists && newExists) fail("DATA_DIR_MULTIPLE_DATABASES", `${paths.legacyDatabasePath} and ${paths.databasePath}`);
}
