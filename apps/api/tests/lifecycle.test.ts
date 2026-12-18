import { describe, it, expect } from "bun:test";
import { createHash } from "node:crypto";
import { createServer, type Socket } from "node:net";
import {
  chmodSync,
  chownSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFreshDatabase, ensureOperatorOSDirectories, openDatabase, resolveOperatorOSPaths } from "@operatoros/db";
import { startServer } from "../src/server";
import { backupScheduler } from "../src/domains/safety";
import { managedSchoolLogoReference } from "../src/domains/report-branding-logo";
import { reportFilePath, storeReportFile } from "../src/domains/upp-report-files";

function prepareProductionTestDataTree(paths: ReturnType<typeof resolveOperatorOSPaths>): void {
  const uid = process.getuid?.();
  if (uid === undefined) throw new Error("Production lifecycle test requires a Unix UID.");
  const directories = [paths.dataDir, paths.backupDir, paths.logDir];
  const files = [paths.databasePath];
  const entries = [...directories, ...files];

  try {
    for (const entry of entries) chownSync(entry, uid, 1000);
  } catch (error) {
    if (process.env.CI !== "true") throw error;
    const result = Bun.spawnSync(["sudo", "-n", "chown", `${uid}:1000`, ...entries]);
    if (result.exitCode !== 0) throw new Error("Unable to assign GID 1000 to the synthetic production data tree.");
  }

  const groups = new Set([process.getgid?.(), ...(process.getgroups?.() ?? [])]);
  if (uid === 0 || groups.has(1000)) {
    for (const directory of directories) chmodSync(directory, 0o2770);
    for (const file of files) chmodSync(file, 0o660);
  } else {
    if (process.env.CI !== "true") throw new Error("Production lifecycle test requires GID 1000 permission management.");
    const directoryModes = Bun.spawnSync(["sudo", "-n", "chmod", "2770", "--", ...directories]);
    const fileModes = Bun.spawnSync(["sudo", "-n", "chmod", "0660", "--", ...files]);
    if (directoryModes.exitCode !== 0 || fileModes.exitCode !== 0) {
      throw new Error("Unable to apply production modes to the synthetic data tree.");
    }
  }

  for (const [path, mode] of [
    ...directories.map((path) => [path, 0o2770] as const),
    ...files.map((path) => [path, 0o660] as const),
  ]) {
    const stat = lstatSync(path);
    if (stat.uid !== uid || stat.gid !== 1000 || (stat.mode & 0o7777) !== mode) {
      throw new Error(
        `Synthetic production data path contract mismatch: expected uid=${uid}, gid=1000, mode=${mode.toString(8)}; ` +
          `got uid=${stat.uid}, gid=${stat.gid}, mode=${(stat.mode & 0o7777).toString(8)} at ${path}`,
      );
    }
  }
}

function productionLifecycleCommand(): string[] {
  const uid = process.getuid?.();
  if (uid === undefined) throw new Error("Production lifecycle test requires a Unix UID.");
  const groups = new Set([process.getgid?.(), ...(process.getgroups?.() ?? [])]);
  if (uid === 0 || groups.has(1000)) return [process.execPath, "run", "start"];
  if (process.env.CI !== "true") throw new Error("Production lifecycle test requires GID 1000.");

  const preserved = "ALLOWED_ORIGINS,AUTH_COOKIE_SECRET,BACKUP_DIR,BACKUP_ENCRYPTION_KEY,BACKUP_ENCRYPTION_KEY_ID,COOKIE_SECURE,DATABASE_PATH,DATABASE_URL,ENABLE_DESTRUCTIVE_OPERATIONS,HOST,LOGIN_RATE_LIMIT_GLOBAL,LOGIN_RATE_LIMIT_PER_ACCOUNT,LOGIN_RATE_LIMIT_PER_IP,NODE_ENV,OPERATOROS_DATA_DIR,OPERATOROS_DEV_RELOAD,OPERATOROS_FRONTEND_DIR,OPERATOROS_ISOLATED_TEST,PORT";
  return [
    "sudo",
    "-n",
    `--preserve-env=${preserved}`,
    "setpriv",
    "--reuid",
    String(uid),
    "--regid",
    "1000",
    "--groups",
    "1000",
    "--",
    "env",
    `PATH=${process.env.PATH ?? "/usr/bin:/bin"}`,
    process.execPath,
    "run",
    "start",
  ];
}

async function waitForReady(url: string, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  let lastFailure: string | undefined;
  while (Date.now() < deadline) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) break;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(remainingMs) });
      if (res.ok) return res;
      lastFailure = `HTTP ${res.status}`;
    } catch (error) {
      lastFailure = Date.now() >= deadline || (error instanceof Error && error.name === "TimeoutError")
        ? "request deadline exceeded"
        : error instanceof Error ? `request failed (${error.name})` : "request failed";
    }
    const delayMs = Math.min(25, Math.max(0, deadline - Date.now()));
    if (delayMs > 0) await Bun.sleep(delayMs);
  }
  throw new Error(`candidate not ready within ${timeoutMs}ms${lastFailure ? `: ${lastFailure}` : ""}`);
}

describe("server lifecycle", () => {
  it("keeps readiness polling within its deadline when a health request stalls", async () => {
    const sockets = new Set<Socket>();
    const stalledServer = createServer((socket) => {
      sockets.add(socket);
      socket.once("close", () => sockets.delete(socket));
    });
    await new Promise<void>((resolve, reject) => {
      stalledServer.once("error", reject);
      stalledServer.listen(0, "127.0.0.1", resolve);
    });
    const address = stalledServer.address();
    if (!address || typeof address === "string") throw new Error("stalled readiness fixture did not bind a TCP port");

    try {
      const outcome = await Promise.race([
        waitForReady(`http://127.0.0.1:${address.port}/health`, 100).then(
          () => "ready",
          (error: unknown) => error instanceof Error ? error.message : "request failed",
        ),
        Bun.sleep(1000).then(() => "still pending"),
      ]);
      expect(outcome).toContain("candidate not ready within 100ms");
      expect(outcome).toContain("request deadline exceeded");
    } finally {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve, reject) => {
        stalledServer.close((error) => error ? reject(error) : resolve());
      });
    }
  }, 3000);

  it("start -> health -> stop -> restart on same port, no leaks", async () => {
    const s1 = await startServer({ port: 0, databasePath: undefined });
    const url1 = `http://${s1.hostname}:${s1.port}/health`;
    const res = await waitForReady(url1);
    expect(((await res.json()) as { status: string }).status).toBe("ok");
    await s1.stop();

    const s2 = await startServer({ port: s1.port, databasePath: undefined });
    const res2 = await waitForReady(`http://${s2.hostname}:${s2.port}/health`);
    expect(res2.status).toBe(200);
    await s2.stop();
  }, 15000);

  it("runs Elysia stop hooks before closing the database", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "operatoros-server-lifecycle-"));
    const paths = resolveOperatorOSPaths({ env: { OPERATOROS_DATA_DIR: dataDir } });
    ensureOperatorOSDirectories(paths);
    createFreshDatabase(paths.databasePath);
    let server: Awaited<ReturnType<typeof startServer>> | undefined;
    try {
      server = await startServer({
        hostname: "127.0.0.1",
        port: 0,
        environment: "test",
        databasePath: paths.databasePath,
        dataPaths: paths,
        backupDir: paths.backupDir,
        auth: { authCookieSecret: "synthetic-lifecycle-cookie-secret" },
      });
      expect(backupScheduler.running).toBe(true);
      await server.stop();
      expect(backupScheduler.running).toBe(false);
      server = undefined;
    } finally {
      await server?.stop();
      rmSync(dataDir, { recursive: true, force: true });
    }
  }, 15000);

  it("preserves every referenced managed-file family and unrelated paths during repeat startup reconciliation", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "operatoros-server-logo-recovery-"));
    const paths = resolveOperatorOSPaths({ env: { OPERATOROS_DATA_DIR: dataDir } });
    ensureOperatorOSDirectories(paths);
    createFreshDatabase(paths.databasePath);
    const database = openDatabase(paths.databasePath);
    const activeFiles = [
      storeReportFile(dataDir, readFileSync(join(import.meta.dir, "fixtures/school-logo.synthetic.png"))),
      storeReportFile(dataDir, Buffer.from("synthetic UPP report version")),
      storeReportFile(dataDir, Buffer.from("synthetic UPP submission evidence")),
      storeReportFile(dataDir, Buffer.from("synthetic student IOM attachment")),
      storeReportFile(dataDir, Buffer.from("synthetic staff PTK attachment")),
    ];
    const orphanBytes = Buffer.from("synthetic-unreferenced-managed-file");
    const orphan = storeReportFile(dataDir, orphanBytes);
    const orphanPath = reportFilePath(dataDir, orphan.sha256);
    const interruptedUpload = join(dataDir, "upp-reports", "sha256", orphan.sha256.slice(0, 2), ".upload-interrupted-test");
    const storageRoot = join(dataDir, "upp-reports", "sha256");
    const unexpectedRootFile = join(storageRoot, "operator-note.txt");
    const unexpectedShard = join(storageRoot, "aa");
    const unexpectedShardFile = join(unexpectedShard, "bb".repeat(32));
    const unexpectedShardNote = join(unexpectedShard, "operator-note.txt");
    const symlinkTarget = join(dataDir, "symlink-target.txt");
    const logoShard = activeFiles[0]!.sha256.slice(0, 2);
    const symlinkPath = join(storageRoot, logoShard, `${logoShard}${"f".repeat(62)}`);
    let server: Awaited<ReturnType<typeof startServer>> | undefined;
    try {
      const userId = Number(database.client.run(
        "INSERT INTO users (username,password_hash,role) VALUES ('synthetic-recovery','synthetic-hash','admin')",
      ).lastInsertRowid);
      const schoolUnitId = Number(database.client.run(
        "INSERT INTO school_units (name) VALUES ('Synthetic recovery unit')",
      ).lastInsertRowid);
      const reportId = Number(database.client.run(
        "INSERT INTO upp_monthly_reports (school_unit_id,reporting_year,reporting_month) VALUES (?,?,?)",
        [schoolUnitId, 2026, 12],
      ).lastInsertRowid);
      database.client.run(`INSERT INTO upp_report_versions
        (report_id,version_number,original_filename,file_sha256,file_size_bytes,uploaded_by_user_id,uploaded_at)
        VALUES (?,1,'synthetic.xlsx',?,?,?,CURRENT_TIMESTAMP)`,
      [reportId, activeFiles[1]!.sha256, activeFiles[1]!.sizeBytes, userId]);
      database.client.run(`INSERT INTO upp_report_submission_evidence
        (report_id,original_filename,file_sha256,file_size_bytes,uploaded_by_user_id,uploaded_at)
        VALUES (?,'synthetic-evidence.pdf',?,?,?,CURRENT_TIMESTAMP)`,
      [reportId, activeFiles[2]!.sha256, activeFiles[2]!.sizeBytes, userId]);
      database.client.run(`INSERT INTO student_masters (id,full_name,normalized_name)
        VALUES ('synthetic-recovery-student','Synthetic Recovery Student','synthetic recovery student')`);
      database.client.run(`INSERT INTO student_iom_documents
        (id,student_master_id,iom_type,description,file_sha256,file_size_bytes,original_filename,uploaded_by)
        VALUES ('synthetic-recovery-iom','synthetic-recovery-student','TRANSFER_IN','Synthetic attachment',?,?, 'synthetic.pdf','synthetic-admin')`,
      [activeFiles[3]!.sha256, activeFiles[3]!.sizeBytes]);
      database.client.run(`INSERT INTO staff_members (id,full_name,normalized_name)
        VALUES ('synthetic-recovery-staff','Synthetic Recovery Staff','synthetic recovery staff')`);
      database.client.run(`INSERT INTO staff_ptk_administration (staff_member_id,revision,context_id,preparation)
        VALUES ('synthetic-recovery-staff',1,'synthetic-context','{}')`);
      database.client.run(`INSERT INTO staff_ptk_documents
        (id,staff_member_id,slot,context_id,label,media_type,file_sha256,file_size_bytes,uploaded_at,version)
        VALUES ('synthetic-recovery-ptk','synthetic-recovery-staff','KTP','synthetic-context','Synthetic attachment','application/pdf',?,?,CURRENT_TIMESTAMP,1)`,
      [activeFiles[4]!.sha256, activeFiles[4]!.sizeBytes]);
      database.client.run(`INSERT INTO report_branding_configs
        (school_name, report_header_title, report_subtitle, primary_color, secondary_color, accent_color, footer_text, prepared_by, is_default)
        VALUES ('Synthetic School', 'Synthetic Report', 'Synthetic', '#000000', '#111111', '#222222', 'Synthetic', 'Test', 1)`);
      const reference = managedSchoolLogoReference({ mimeType: "image/png", ...activeFiles[0]! });
      database.client.run("UPDATE report_branding_configs SET logo_path = ? WHERE is_default = 1", [reference]);

      mkdirSync(unexpectedShard, { recursive: true });
      writeFileSync(unexpectedRootFile, "preserve root-level operator file");
      writeFileSync(unexpectedShardFile, "preserve unexpected hash in wrong shard");
      writeFileSync(unexpectedShardNote, "preserve unexpected shard content");
      writeFileSync(symlinkTarget, "preserve symlink target");
      symlinkSync(symlinkTarget, symlinkPath);
      writeFileSync(interruptedUpload, orphanBytes);
      database.close();

      server = await startServer({
        hostname: "127.0.0.1",
        port: 0,
        environment: "test",
        databasePath: paths.databasePath,
        dataPaths: paths,
        backupDir: paths.backupDir,
        auth: { authCookieSecret: "synthetic-logo-recovery-cookie-secret" },
      });

      for (const active of activeFiles) {
        const activePath = reportFilePath(dataDir, active.sha256);
        expect(existsSync(activePath)).toBe(true);
        expect(createHash("sha256").update(readFileSync(activePath)).digest("hex")).toBe(active.sha256);
      }
      expect(existsSync(orphanPath)).toBe(false);
      expect(readdirSync(join(dataDir, "upp-reports", "sha256", orphan.sha256.slice(0, 2))).some((name) => name.startsWith(".upload-"))).toBe(false);
      expect(readFileSync(unexpectedRootFile, "utf8")).toBe("preserve root-level operator file");
      expect(readFileSync(unexpectedShardFile, "utf8")).toBe("preserve unexpected hash in wrong shard");
      expect(readFileSync(unexpectedShardNote, "utf8")).toBe("preserve unexpected shard content");
      expect(lstatSync(symlinkPath).isSymbolicLink()).toBe(true);
      expect(readFileSync(symlinkTarget, "utf8")).toBe("preserve symlink target");

      await server.stop();
      server = undefined;
      server = await startServer({
        hostname: "127.0.0.1",
        port: 0,
        environment: "test",
        databasePath: paths.databasePath,
        dataPaths: paths,
        backupDir: paths.backupDir,
        auth: { authCookieSecret: "synthetic-logo-recovery-cookie-secret" },
      });
      for (const active of activeFiles) expect(existsSync(reportFilePath(dataDir, active.sha256))).toBe(true);
      expect(existsSync(unexpectedRootFile)).toBe(true);
      expect(existsSync(unexpectedShardFile)).toBe(true);
      expect(lstatSync(symlinkPath).isSymbolicLink()).toBe(true);
    } finally {
      await server?.stop();
      rmSync(dataDir, { recursive: true, force: true });
    }
  }, 15000);

  it("fails startup without deleting files when managed-file reference collection is invalid", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "operatoros-server-logo-recovery-invalid-reference-"));
    const paths = resolveOperatorOSPaths({ env: { OPERATOROS_DATA_DIR: dataDir } });
    ensureOperatorOSDirectories(paths);
    createFreshDatabase(paths.databasePath);
    const database = openDatabase(paths.databasePath);
    const orphan = storeReportFile(dataDir, Buffer.from("synthetic orphan retained on failed cleanup"));
    const orphanPath = reportFilePath(dataDir, orphan.sha256);
    const interruptedUpload = join(dataDir, "upp-reports", "sha256", orphan.sha256.slice(0, 2), ".upload-interrupted-test");
    database.client.run(`INSERT INTO report_branding_configs
      (school_name,report_header_title,report_subtitle,primary_color,secondary_color,accent_color,footer_text,prepared_by,is_default,logo_path)
      VALUES ('Synthetic School','Synthetic Report','Synthetic','#000000','#111111','#222222','Synthetic','Test',1,'operatoros-logo-v1:invalid')`);
    writeFileSync(interruptedUpload, "preserve until reference collection succeeds");
    database.close();
    try {
      await expect(startServer({
        hostname: "127.0.0.1",
        port: 0,
        environment: "test",
        databasePath: paths.databasePath,
        dataPaths: paths,
        backupDir: paths.backupDir,
        auth: { authCookieSecret: "synthetic-logo-recovery-cookie-secret" },
      })).rejects.toThrow("UPP_REPORT_ATTACHMENT_METADATA_INVALID");
      expect(existsSync(orphanPath)).toBe(true);
      expect(existsSync(interruptedUpload)).toBe(true);
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  }, 15000);

  it("does not reconcile managed files from a database handle that is not the canonical database", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "operatoros-server-logo-recovery-wrong-database-"));
    const paths = resolveOperatorOSPaths({ env: { OPERATOROS_DATA_DIR: dataDir } });
    ensureOperatorOSDirectories(paths);
    createFreshDatabase(paths.databasePath);
    const canonicalDatabase = openDatabase(paths.databasePath);
    const alternateDatabasePath = join(dataDir, "alternate.sqlite");
    createFreshDatabase(alternateDatabasePath);
    const alternateDatabase = openDatabase(alternateDatabasePath);
    const referencedBytes = Buffer.from("synthetic content referenced only by canonical database");
    const referenced = storeReportFile(dataDir, referencedBytes);
    const referencedPath = reportFilePath(dataDir, referenced.sha256);
    canonicalDatabase.client.run(`INSERT INTO report_branding_configs
      (school_name,report_header_title,report_subtitle,primary_color,secondary_color,accent_color,footer_text,prepared_by,is_default,logo_path)
      VALUES ('Synthetic School','Synthetic Report','Synthetic','#000000','#111111','#222222','Synthetic','Test',1,?)`,
    [managedSchoolLogoReference({ mimeType: "image/png", ...referenced })]);
    canonicalDatabase.close();
    let server: Awaited<ReturnType<typeof startServer>> | undefined;
    try {
      server = await startServer({
        hostname: "127.0.0.1",
        port: 0,
        environment: "test",
        databasePath: paths.databasePath,
        databaseHandle: alternateDatabase,
        dataPaths: paths,
        backupDir: paths.backupDir,
        auth: { authCookieSecret: "synthetic-logo-recovery-cookie-secret" },
      });
      expect(existsSync(referencedPath)).toBe(true);
    } finally {
      await server?.stop();
      canonicalDatabase.close();
      alternateDatabase.close();
      rmSync(dataDir, { recursive: true, force: true });
    }
  }, 15000);

  it("exits after SIGTERM once the API and exclusive data lock stop cleanly", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "operatoros-server-sigterm-"));
    const paths = resolveOperatorOSPaths({ env: { OPERATOROS_DATA_DIR: dataDir } });
    ensureOperatorOSDirectories(paths);
    createFreshDatabase(paths.databasePath);
    prepareProductionTestDataTree(paths);
    const lockPath = join(dataDir, ".operatoros-backup-cli.lock");
    const child = Bun.spawn(productionLifecycleCommand(), {
      cwd: join(import.meta.dir, "../../.."),
      env: {
        ...process.env,
        OPERATOROS_DATA_DIR: dataDir,
        DATABASE_URL: "",
        DATABASE_PATH: "",
        AUTH_COOKIE_SECRET: "synthetic-server-shutdown-cookie-secret",
        HOST: "0.0.0.0",
        PORT: "0",
        NODE_ENV: "production",
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const readStartup = async () => {
      const reader = child.stdout.getReader();
      let output = "";
      while (!output.includes("operatoros-api listening")) {
        const result = await reader.read();
        if (result.done) throw new Error(`API exited before startup: ${await new Response(child.stderr).text()}`);
        output += new TextDecoder().decode(result.value);
      }
      return output;
    };
    try {
      const startup = await Promise.race([
        readStartup(),
        Bun.sleep(5000).then(() => false),
      ]);
      if (startup === false) throw new Error("API did not start within timeout");
      expect(startup).toContain("operatoros-api listening on 127.0.0.1:");
      expect(Bun.spawnSync(["flock", "--nonblock", "--exclusive", "--conflict-exit-code", "75", lockPath, "true"]).exitCode).toBe(75);

      child.kill("SIGTERM");
      const exitCode = await Promise.race([
        child.exited,
        Bun.sleep(5000).then(() => null),
      ]);
      expect(exitCode).toBe(0);
      expect(Bun.spawnSync(["flock", "--nonblock", "--exclusive", "--conflict-exit-code", "75", lockPath, "true"]).exitCode).toBe(0);
    } finally {
      if (child.exitCode === null) {
        child.kill("SIGKILL");
        await child.exited;
      }
      rmSync(dataDir, { recursive: true, force: true });
    }
  }, 15000);
});

describe("candidate adapter (foundation)", () => {
  it("implements start/request/stop repeatedly without leaks", async () => {
    const { ElysiaCandidateAdapter } = await import("../src/adapter");
    for (let i = 0; i < 2; i++) {
      const adapter = new ElysiaCandidateAdapter();
      await adapter.start("seed_none");
      const res = await adapter.replay_step({ type: "request", method: "GET", path: "/health" });
      expect(res.status).toBe(200);
      await adapter.stop();
      await expect(adapter.replay_step({ type: "request", method: "GET", path: "/health" })).rejects.toThrow("adapter not started");
    }
  }, 20000);
});
