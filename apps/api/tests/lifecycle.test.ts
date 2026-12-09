import { describe, it, expect } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFreshDatabase, ensureOperatorOSDirectories, openDatabase, resolveOperatorOSPaths } from "@operatoros/db";
import { startServer } from "../src/server";
import { backupScheduler } from "../src/domains/safety";
import { managedSchoolLogoReference } from "../src/domains/report-branding-logo";
import { reportFilePath, storeReportFile } from "../src/domains/upp-report-files";

async function waitForReady(url: string, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return res;
    } catch {}
    await Bun.sleep(25);
  }
  throw new Error("candidate not ready within timeout");
}

describe("server lifecycle", () => {
  it("start -> health -> stop -> restart on same port, no leaks", async () => {
    const s1 = await startServer({ port: 0, databasePath: undefined });
    const url1 = `http://${s1.hostname}:${s1.port}/health`;
    const res = await waitForReady(url1);
    expect(((await res.json()) as { status: string }).status).toBe("ok");
    await s1.stop();
    await Bun.sleep(50);

    const s2 = await startServer({ port: s1.port, databasePath: undefined });
    const res2 = await waitForReady(`http://${s2.hostname}:${s2.port}/health`);
    expect(res2.status).toBe(200);
    await s2.stop();
    await Bun.sleep(50);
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

  it("reconciles interrupted managed-file publication on startup without deleting referenced content", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "operatoros-server-logo-recovery-"));
    const paths = resolveOperatorOSPaths({ env: { OPERATOROS_DATA_DIR: dataDir } });
    ensureOperatorOSDirectories(paths);
    createFreshDatabase(paths.databasePath);
    const database = openDatabase(paths.databasePath);
    const activeBytes = readFileSync(join(import.meta.dir, "fixtures/school-logo.synthetic.png"));
    const orphanBytes = Buffer.from("synthetic-unreferenced-logo-bytes");
    const active = storeReportFile(dataDir, activeBytes);
    const orphan = storeReportFile(dataDir, orphanBytes);
    const activePath = reportFilePath(dataDir, active.sha256);
    const orphanPath = reportFilePath(dataDir, orphan.sha256);
    const interruptedUpload = join(dataDir, "upp-reports", "sha256", orphan.sha256.slice(0, 2), ".upload-interrupted-test");
    let server: Awaited<ReturnType<typeof startServer>> | undefined;
    try {
      database.client.run(`INSERT INTO report_branding_configs
        (school_name, report_header_title, report_subtitle, primary_color, secondary_color, accent_color, footer_text, prepared_by, is_default)
        VALUES ('Synthetic School', 'Synthetic Report', 'Synthetic', '#000000', '#111111', '#222222', 'Synthetic', 'Test', 1)`);
      const reference = managedSchoolLogoReference({ mimeType: "image/png", ...active });
      database.client.run("UPDATE report_branding_configs SET logo_path = ? WHERE is_default = 1", [reference]);
      expect(createHash("sha256").update(readFileSync(activePath)).digest("hex")).toBe(active.sha256);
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

      expect(existsSync(activePath)).toBe(true);
      expect(readFileSync(activePath)).toEqual(activeBytes);
      expect(existsSync(orphanPath)).toBe(false);
      expect(readdirSync(join(dataDir, "upp-reports", "sha256", orphan.sha256.slice(0, 2))).some((name) => name.startsWith(".upload-"))).toBe(false);
    } finally {
      await server?.stop();
      rmSync(dataDir, { recursive: true, force: true });
    }
  }, 15000);

  it("exits after SIGTERM once the API and exclusive data lock stop cleanly", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "operatoros-server-sigterm-"));
    const paths = resolveOperatorOSPaths({ env: { OPERATOROS_DATA_DIR: dataDir } });
    ensureOperatorOSDirectories(paths);
    createFreshDatabase(paths.databasePath);
    const lockPath = join(dataDir, ".operatoros-backup-cli.lock");
    const child = Bun.spawn([process.execPath, "run", "start"], {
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
