import { describe, it, expect } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFreshDatabase, ensureOperatorOSDirectories, resolveOperatorOSPaths } from "@operatoros/db";
import { startServer } from "../src/server";
import { backupScheduler } from "../src/domains/safety";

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
