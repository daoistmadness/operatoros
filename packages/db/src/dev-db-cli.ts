import { createHash, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createFreshDatabase } from "./bootstrap";
import { assertDatabasePath, openDatabase, REQUIRED_TABLES, validateDatabase } from "./connection";
import { assertDatabaseMigrationSafe, repositoryCommonDirectory, resolveOperatorOSPaths, type OperatorOSPaths } from "./data-dir";
import { compareSchemaVersions, CURRENT_SCHEMA_VERSION, SCHEMA_MIGRATIONS } from "./manifest";
import { migrateExistingDatabase } from "./migrate-existing";
import { openSqliteConnection, type SqliteClient } from "./sqlite-client";

function fail(code: string): never { throw new Error(code); }
function kind(path: string): "missing" | "file" | "invalid" {
  try { const stat = lstatSync(path); return stat.isFile() && !stat.isSymbolicLink() ? "file" : "invalid"; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return "missing"; throw error; }
}
function noSymlinks(path: string): void {
  for (let current = path; current !== dirname(current); current = dirname(current)) {
    try { if (lstatSync(current).isSymbolicLink()) fail("DEVELOPMENT_DATA_SYMLINK_REJECTED"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
}
function layout(paths: OperatorOSPaths): string {
  const canonical = kind(paths.databasePath), legacy = kind(paths.legacyDatabasePath);
  if (canonical !== "missing" && legacy !== "missing") return "CONFLICT";
  if (canonical === "invalid" || legacy === "invalid") return "INVALID";
  return legacy === "file" ? "LEGACY" : canonical === "file" ? "CANONICAL" : "MISSING";
}

export function inspectDevelopmentDatabase(path: string) {
  assertDatabasePath(path);
  const entry = kind(path);
  const empty = {
    exists: entry !== "missing", regular_file: entry === "file", schema_head: null as string | null,
    ledger: entry === "missing" ? "absent" : "invalid", integrity: entry === "missing" ? "absent" : "unreadable",
    foreign_key_violations: 0, schema_recognized: false, schema_checksum_valid: false,
    administrator_configured: false, users_count: 0, file_size: entry === "file" ? statSync(path).size : 0,
  };
  if (entry !== "file") return empty;
  let client: SqliteClient | undefined;
  try {
    client = openSqliteConnection(path, { readonly: true, fileMustExist: true }).client;
    const rows = client.query("SELECT version FROM operatoros_schema_migrations ORDER BY applied_at, version").all() as { version: string }[];
    const known = rows.every(({ version }) => SCHEMA_MIGRATIONS.includes(version as typeof SCHEMA_MIGRATIONS[number]));
    const head = known ? SCHEMA_MIGRATIONS.filter((version) => rows.some((row) => row.version === version)).at(-1) ?? null : rows.at(-1)?.version ?? null;
    const tables = new Set((client.query("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map(({ name }) => name));
    const users = tables.has("users") ? (client.query("SELECT COUNT(*) AS count FROM users").get() as { count: number }).count : 0;
    const admins = tables.has("users") ? (client.query("SELECT COUNT(*) AS count FROM users WHERE role='admin' AND is_active=1").get() as { count: number }).count : 0;
    let valid = false;
    try { validateDatabase(client); valid = true; } catch { /* The canonical validator owns checksum/schema acceptance. */ }
    return {
      ...empty, schema_head: head, ledger: rows.length && known ? "valid" : "invalid",
      integrity: (client.query("PRAGMA integrity_check").get() as { integrity_check: string }).integrity_check,
      quick_check: (client.query("PRAGMA quick_check").get() as { quick_check: string }).quick_check,
      foreign_key_violations: client.query("PRAGMA foreign_key_check").all().length,
      schema_recognized: known && !!head && REQUIRED_TABLES.every((table) => tables.has(table)),
      schema_checksum_valid: valid, administrator_configured: admins > 0, users_count: users,
    };
  } catch { return empty; }
  finally { client?.close(); }
}
function compatibility(value: string, state: Partial<ReturnType<typeof inspectDevelopmentDatabase>>): string {
  if (value === "MISSING") return "MISSING";
  if (!["LEGACY", "CANONICAL"].includes(value) || state.integrity !== "ok" || state.ledger !== "valid") return "INVALID_SCHEMA_STATE";
  const comparison = state.schema_head ? compareSchemaVersions(state.schema_head, CURRENT_SCHEMA_VERSION) : undefined;
  if (comparison === -1) return "NEEDS_FORWARD_MIGRATION";
  if (comparison === 1) return "DATABASE_AHEAD_OF_SOURCE";
  return comparison === 0 && state.schema_checksum_valid ? value === "LEGACY" ? "NEEDS_FORWARD_MIGRATION" : "COMPATIBLE" : "INVALID_SCHEMA_STATE";
}
function json(path: string): Record<string, unknown> | undefined {
  try { const value = JSON.parse(readFileSync(path, "utf8")); return value && typeof value === "object" && !Array.isArray(value) ? value : undefined; }
  catch { return undefined; }
}
function metadataFor(paths: OperatorOSPaths, repo: string): Record<string, unknown> {
  let common: string;
  try { common = repositoryCommonDirectory(repo); } catch { fail("DEVELOPMENT_DATABASE_REPOSITORY_ID_UNAVAILABLE"); }
  const hash = createHash("sha256").update(common).digest("hex");
  const path = join(paths.dataDir, "database.json");
  const entry = kind(path);
  if (entry === "invalid") fail("DEVELOPMENT_DATABASE_METADATA_INVALID");
  const metadata = entry === "file" ? json(path) : undefined;
  if (entry === "file" && (
    metadata?.application !== "OperatorOS" || metadata.database_relative_filename !== "operatoros.sqlite" || metadata.git_common_directory_hash !== hash
  )) fail("DEVELOPMENT_DATABASE_METADATA_INVALID");
  return metadata ?? {
    format_version: 1, application: "OperatorOS", repository_instance_id: hash.slice(0, 16),
    git_common_directory_hash: hash, created_at: new Date().toISOString(), database_relative_filename: "operatoros.sqlite",
    schema_expectation: CURRENT_SCHEMA_VERSION, persistence_classification: "PERSISTENT_LOCAL_DEVELOPMENT_DATABASE",
  };
}
function prepare(paths: OperatorOSPaths, repo: string): void {
  mkdirSync(paths.dataDir, { recursive: true, mode: 0o700 }); chmodSync(paths.dataDir, 0o700);
  const path = join(paths.dataDir, "database.json");
  if (kind(path) === "missing") {
    writeFileSync(path, `${JSON.stringify(metadataFor(paths, repo), null, 2)}\n`, { flag: "wx", mode: 0o600 });
  } else {
    metadataFor(paths, repo);
  }
}
function updateMetadataSchema(paths: OperatorOSPaths, repo: string): void {
  const path = join(paths.dataDir, "database.json");
  const metadata = { ...metadataFor(paths, repo), schema_expectation: CURRENT_SCHEMA_VERSION };
  const temporary = join(paths.dataDir, `.database-${randomBytes(12).toString("hex")}.tmp`);
  try {
    writeFileSync(temporary, `${JSON.stringify(metadata, null, 2)}\n`, { flag: "wx", mode: 0o600 });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}
function refuseLegacy(paths: OperatorOSPaths): void {
  assertDatabaseMigrationSafe(paths);
  if (layout(paths) === "INVALID") fail("PERSISTENT_DEVELOPMENT_DATABASE_INCOMPATIBLE");
  const head = inspectDevelopmentDatabase(paths.databasePath).schema_head;
  if (head && compareSchemaVersions(head, CURRENT_SCHEMA_VERSION) === -1) fail("DATA_DIR_LEGACY_DATABASE_REQUIRES_MANUAL_MIGRATION");
}
function sessionSource(runtime: string, session: string): string {
  if (!/^[a-zA-Z0-9_-]+$/.test(session)) fail("SESSION_PATH_ESCAPE_REJECTED");
  const directory = join(runtime, "sessions", session); noSymlinks(directory);
  if (!existsSync(directory)) fail("PERSISTENT_DEVELOPMENT_DATABASE_OPERATION_FAILED");
  const ownershipPath = join(directory, "ownership.json");
  const owner = kind(ownershipPath) === "file" ? json(ownershipPath) : undefined;
  if (owner?.application !== "OperatorOS" || owner.session_id !== session) fail("SESSION_OWNERSHIP_UNVERIFIED");
  const path = join(directory, "state/operatoros.sqlite"); noSymlinks(path);
  if (kind(path) !== "file") fail("SESSION_DATABASE_UNAVAILABLE");
  return path;
}
function requireUnused(path: string): void {
  if (kind(path) === "missing") return;
  for (const suffix of ["-wal", "-shm", "-journal"]) if (kind(`${path}${suffix}`) !== "missing") fail("DEVELOPMENT_DATABASE_BUSY");
  const result = spawnSync("lsof", ["-t", "--", path], { encoding: "utf8" });
  if ((result.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") fail("DEVELOPMENT_DATABASE_LSOF_REQUIRED");
  if (result.error || result.status === null) fail("DEVELOPMENT_DATABASE_OPEN_HANDLE_CHECK_FAILED");
  if (result.status === 0 && result.stdout.trim()) fail("DEVELOPMENT_DATABASE_BUSY");
  if (result.status !== 0 && result.status !== 1) fail("DEVELOPMENT_DATABASE_OPEN_HANDLE_CHECK_FAILED");
}

function assertDevelopmentDatabaseRoot(paths: OperatorOSPaths): void {
  const selected = resolve(paths.dataDir);
  const protectedRoots = ["/var/lib/operatoros/data", "/mnt/podman-data"];
  const within = (root: string, path: string) => {
    const value = relative(root, path);
    return value === "" || (value !== ".." && !value.startsWith(`..${sep}`) && !isAbsolute(value));
  };
  for (const root of protectedRoots) {
    const protectedPath = resolve(root);
    if (within(protectedPath, selected) || within(selected, protectedPath)) {
      fail("DEVELOPMENT_DATABASE_PROTECTED_ROOT");
    }
  }
}

function migrateDevelopmentDatabase(paths: OperatorOSPaths, repo: string, confirm: string, backupVerified: string): string {
  if (confirm !== "MIGRATE") fail("DEVELOPMENT_DATABASE_MIGRATION_CONFIRMATION_REQUIRED");
  assertDevelopmentDatabaseRoot(paths);
  assertDatabaseMigrationSafe(paths);
  if (layout(paths) !== "CANONICAL" || kind(paths.databasePath) !== "file") fail("DEVELOPMENT_DATABASE_CANONICAL_DATABASE_REQUIRED");
  if (kind(join(paths.dataDir, "database.json")) !== "file") fail("DEVELOPMENT_DATABASE_METADATA_REQUIRED");
  const metadata = metadataFor(paths, repo);
  if (metadata.format_version !== 1 || metadata.persistence_classification !== "PERSISTENT_LOCAL_DEVELOPMENT_DATABASE") {
    fail("DEVELOPMENT_DATABASE_METADATA_INVALID");
  }
  requireUnused(paths.databasePath);

  const before = inspectDevelopmentDatabase(paths.databasePath);
  const beforeCompatibility = compatibility("CANONICAL", before);
  if (beforeCompatibility !== "COMPATIBLE" && beforeCompatibility !== "NEEDS_FORWARD_MIGRATION") {
    fail(`DEVELOPMENT_DATABASE_NOT_MIGRATABLE:${beforeCompatibility}`);
  }

  let result: "MIGRATED" | "NOOP";
  if (beforeCompatibility === "NEEDS_FORWARD_MIGRATION") {
    if (backupVerified !== "YES") fail("DEVELOPMENT_DATABASE_BACKUP_VERIFICATION_REQUIRED");
    result = migrateExistingDatabase(paths.databasePath);
  } else {
    result = "NOOP";
  }

  const after = inspectDevelopmentDatabase(paths.databasePath);
  if (compatibility("CANONICAL", after) !== "COMPATIBLE" || after.integrity !== "ok" || after.foreign_key_violations !== 0) {
    fail("DEVELOPMENT_DATABASE_POST_MIGRATION_VALIDATION_FAILED");
  }
  updateMetadataSchema(paths, repo);
  return JSON.stringify({ result, previous_schema_head: before.schema_head, schema_head: after.schema_head, compatibility: "COMPATIBLE" });
}

export function devDatabaseCommand(args: string[], env: NodeJS.ProcessEnv = process.env): string {
  const [command, ...options] = args;
  if (!command || !["ensure", "status", "path", "reset", "candidates", "adopt", "migrate"].includes(command)) fail("DEVELOPMENT_DATABASE_ARGUMENT_INVALID");
  const { values } = parseArgs({ args: options, options: {
    repo: { type: "string" }, "data-dir": { type: "string" }, "expected-schema": { type: "string" },
    runtime: { type: "string" }, session: { type: "string" }, confirm: { type: "string", default: "" },
    "backup-verified": { type: "string", default: "" },
    "require-compatible": { type: "boolean", default: false },
  } });
  if (!values.repo) fail("DEVELOPMENT_DATABASE_ARGUMENT_INVALID");
  if (values["require-compatible"] && command !== "status") fail("DEVELOPMENT_DATABASE_ARGUMENT_INVALID");
  if (command !== "path" && values["expected-schema"] !== CURRENT_SCHEMA_VERSION) fail("SCHEMA_VERSION_EXPECTATION_MISMATCH");
  const repo = resolve(values.repo);
  const paths = resolveOperatorOSPaths({ repositoryRoot: repo, env: { ...env, ...(values["data-dir"] === undefined ? {} : { OPERATOROS_DATA_DIR: values["data-dir"] }) } });
  noSymlinks(paths.dataDir);
  if (command === "path") return paths.databasePath;
  if (command === "status") {
    const value = layout(paths);
    const state = ["CANONICAL", "LEGACY"].includes(value) ? inspectDevelopmentDatabase(value === "LEGACY" ? paths.legacyDatabasePath : paths.databasePath) : { exists: false, schema_head: null };
    const metadata = kind(join(paths.dataDir, "database.json")) === "file" ? json(join(paths.dataDir, "database.json")) : undefined;
    const databaseCompatibility = compatibility(value, state);
    if (values["require-compatible"] && !["MISSING", "COMPATIBLE"].includes(databaseCompatibility)) {
      fail(`DEVELOPMENT_DATABASE_NOT_READY:${databaseCompatibility}`);
    }
    return JSON.stringify({ ...state, path: paths.databasePath, legacy_path: paths.legacyDatabasePath, layout: value,
      migration_required: value === "LEGACY", expected_schema_head: CURRENT_SCHEMA_VERSION, compatibility: databaseCompatibility,
      manifest_consistency: kind(join(paths.dataDir, "database.json")) === "missing" ? "MISSING" : metadata ? metadata.schema_expectation === CURRENT_SCHEMA_VERSION ? "CURRENT" : "STALE" : "INVALID",
      protected: false, persistence_classification: "PERSISTENT_LOCAL_DEVELOPMENT_DATABASE",
    });
  }
  if (command === "migrate") return migrateDevelopmentDatabase(paths, repo, values.confirm, values["backup-verified"]);
  // All mutating commands refuse legacy layouts and older schema heads. No startup migration.
  refuseLegacy(paths);
  prepare(paths, repo);
  if (command === "candidates") {
    if (!values.runtime) fail("DEVELOPMENT_DATABASE_ARGUMENT_INVALID");
    const runtime = resolve(values.runtime), sessions = join(runtime, "sessions"); noSymlinks(sessions);
    const candidates: Record<string, unknown>[] = [];
    if (existsSync(sessions)) for (const session of readdirSync(sessions).sort()) {
      try {
        const state = inspectDevelopmentDatabase(sessionSource(runtime, session));
        candidates.push({ session_id: session, database_size: state.file_size, schema_head: state.schema_head,
          administrator_present: state.administrator_configured, compatibility: state.schema_checksum_valid ? "compatible" : "incompatible" });
      } catch { /* An unowned/unavailable session is not an adoption candidate. */ }
    }
    return JSON.stringify(candidates);
  }
  if (command === "adopt") {
    if (layout(paths) !== "MISSING") fail("PERSISTENT_DESTINATION_ALREADY_EXISTS");
    if (!values.runtime || !values.session) fail("DEVELOPMENT_DATABASE_ARGUMENT_INVALID");
    const sourcePath = sessionSource(resolve(values.runtime), values.session);
    const state = inspectDevelopmentDatabase(sourcePath);
    if (state.schema_head && compareSchemaVersions(state.schema_head, CURRENT_SCHEMA_VERSION) === -1) fail("DATA_DIR_LEGACY_DATABASE_REQUIRES_MANUAL_MIGRATION");
    if (!state.schema_checksum_valid) fail("SESSION_DATABASE_INCOMPATIBLE");
    requireUnused(sourcePath);
    const source = openDatabase(sourcePath, { readonly: true });
    const temporary = join(paths.dataDir, `.operatoros-${randomBytes(12).toString("hex")}.adopting`);
    try {
      writeFileSync(temporary, source.client.serialize(), { flag: "wx", mode: 0o600 });
      const verified = openDatabase(temporary, { readonly: true }); verified.close();
      // Publish without overwriting a concurrently created destination.
      try { linkSync(temporary, paths.databasePath); } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") fail("PERSISTENT_DESTINATION_ALREADY_EXISTS"); throw error;
      }
    } finally { source.close(); rmSync(temporary, { force: true }); }
    return paths.databasePath;
  }
  if (command === "reset") {
    if (values.confirm !== "RESET") fail("DEVELOPMENT_DATABASE_RESET_CONFIRMATION_REQUIRED");
    requireUnused(paths.databasePath);
    if (kind(paths.databasePath) === "file") {
      const client = openSqliteConnection(paths.databasePath, { fileMustExist: true }).client;
      try { client.exec("PRAGMA busy_timeout=0"); client.exec("BEGIN EXCLUSIVE"); client.exec("ROLLBACK"); }
      catch (error) {
        // Confirmed reset may replace an unreadable managed DB only after the
        // sidecar/open-handle checks above. A live lock must still fail closed.
        if (!["SQLITE_NOTADB", "SQLITE_CORRUPT"].includes((error as { code?: string }).code ?? "")) fail("DEVELOPMENT_DATABASE_BUSY");
      }
      finally { client.close(); }
      rmSync(paths.databasePath);
    }
  }
  if (kind(paths.databasePath) === "missing") createFreshDatabase(paths.databasePath);
  else {
    try { const handle = openDatabase(paths.databasePath, { readonly: true }); handle.close(); }
    catch { fail("PERSISTENT_DEVELOPMENT_DATABASE_INCOMPATIBLE"); }
  }
  return paths.databasePath;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try { console.log(devDatabaseCommand(process.argv.slice(2))); }
  catch (error) {
    // Preserve the Python CLI's machine-consumed diagnostic channel and exit status.
    console.log(error instanceof Error ? error.message : "PERSISTENT_DEVELOPMENT_DATABASE_OPERATION_FAILED");
    process.exitCode = 2;
  }
}
