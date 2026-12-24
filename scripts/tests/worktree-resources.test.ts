import { afterEach, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  initializeWorktreeResources,
  worktreeResourceDoctor,
} from "../worktree-resources";

const originalEnvironment = new Map<string, string | undefined>();
const changedEnvironment = new Set<string>();
const fixtures: string[] = [];

function setEnvironment(key: string, value: string | undefined): void {
  if (!changedEnvironment.has(key)) {
    originalEnvironment.set(key, process.env[key]);
    changedEnvironment.add(key);
  }
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

afterEach(() => {
  for (const key of changedEnvironment) {
    const value = originalEnvironment.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  changedEnvironment.clear();
  originalEnvironment.clear();
  for (const fixture of fixtures.splice(0))
    rmSync(fixture, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]): void {
  const environment = { ...process.env };
  for (const key of Object.keys(environment))
    if (key.startsWith("GIT_")) delete environment[key];
  const result = Bun.spawnSync(["git", "-C", cwd, ...args], {
    env: environment,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
}

function linkedFixture(root: string, branch: string): string {
  const repository = join(root, "repository");
  const worktree = join(root, branch);
  if (!existsSync(repository)) {
    mkdirSync(repository);
    git(repository, "init", "--initial-branch=main");
    git(repository, "config", "core.hooksPath", "/dev/null");
    git(repository, "config", "user.name", "Synthetic Test");
    git(repository, "config", "user.email", "synthetic@example.invalid");
    writeFileSync(join(repository, "README.md"), "synthetic fixture\n");
    git(repository, "add", "README.md");
    git(repository, "commit", "-m", "fixture");
  }
  git(repository, "worktree", "add", "-b", branch, worktree, "main");
  return worktree;
}

test("worktree resources pin the secondary filesystem and keep Bun cache shared", async () => {
  const root = mkdtempSync(join(tmpdir(), "operatoros-resource-test-"));
  fixtures.push(root);
  const mountTarget = join(root, "mount");
  const namespace = join(mountTarget, "dev-storage");
  mkdirSync(namespace, { recursive: true, mode: 0o700 });
  chmodSync(namespace, 0o700);
  const bin = join(root, "bin");
  mkdirSync(bin);
  const findmnt = join(bin, "findmnt");
  writeFileSync(
    findmnt,
    '#!/bin/sh\nif [ "$TEST_FINDMNT_MODE" = missing ]; then exit 1; fi\nprintf \'%s %s %s\\n\' "$TEST_MOUNT_TARGET" "$TEST_FINDMNT_TYPE" "$TEST_FINDMNT_UUID"\n',
  );
  chmodSync(findmnt, 0o700);
  setEnvironment("PATH", bin + ":" + (process.env.PATH ?? ""));
  setEnvironment("TEST_MOUNT_TARGET", mountTarget);
  setEnvironment("TEST_FINDMNT_UUID", "synthetic-uuid");
  setEnvironment("TEST_FINDMNT_MODE", "healthy");
  setEnvironment("TEST_FINDMNT_TYPE", "ext4");
  setEnvironment("OPERATOROS_DEVELOPMENT_STORAGE_ROOT", namespace);
  setEnvironment("OPERATOROS_DEVELOPMENT_STORAGE_UUID", "synthetic-uuid");

  const worktree = linkedFixture(root, "pilot");
  const configured = await initializeWorktreeResources(worktree);
  for (const [key, value] of Object.entries(configured ?? {}))
    setEnvironment(key, value);
  expect(configured?.BUN_INSTALL_CACHE_DIR).toBe(
    join(namespace, "bun", "cache"),
  );
  expect(configured?.OPERATOROS_WORKTREE_RESOURCE_DIR).toContain(
    join(namespace, "operatoros", "worktrees"),
  );
  expect(configured?.OPERATOROS_DATA_DIR).toContain(
    configured?.OPERATOROS_WORKTREE_RESOURCE_ID?.slice(0, 16) ?? "",
  );
  expect(configured?.OPERATOROS_DATA_DIR).toContain(
    configured?.OPERATOROS_WORKTREE_RESOURCE_ID?.slice(17) ?? "",
  );
  expect(
    lstatSync(configured!.OPERATOROS_WORKTREE_RESOURCE_DIR!).mode & 0o077,
  ).toBe(0);
  expect(lstatSync(configured!.BUN_INSTALL_CACHE_DIR!).mode & 0o077).toBe(0);
  worktreeResourceDoctor(worktree);
  const preflight = Bun.spawnSync(
    ["bash", join(import.meta.dir, "..", "verify-dev-storage.sh")],
    { env: process.env, stdout: "pipe", stderr: "pipe" },
  );
  expect(preflight.exitCode).toBe(0);

  setEnvironment("TEST_FINDMNT_MODE", "missing");
  expect(() => worktreeResourceDoctor(worktree)).toThrow(
    "WORKTREE_STORAGE_MOUNT_UNAVAILABLE",
  );
  expect(
    Bun.spawnSync(
      ["bash", join(import.meta.dir, "..", "verify-dev-storage.sh")],
      { env: process.env },
    ).exitCode,
  ).not.toBe(0);
  setEnvironment("TEST_FINDMNT_MODE", "healthy");
  setEnvironment("TEST_FINDMNT_UUID", "wrong-uuid");
  expect(() => worktreeResourceDoctor(worktree)).toThrow(
    "WORKTREE_STORAGE_IDENTITY_MISMATCH",
  );

  setEnvironment("TEST_FINDMNT_UUID", "synthetic-uuid");
  const repoId = configured!.OPERATOROS_WORKTREE_RESOURCE_ID!.split("-")[0]!;
  const resourceRepoRoot = join(namespace, "operatoros", "worktrees", repoId);
  const escapedDirectory = join(root, "escaped-resource-root");
  mkdirSync(escapedDirectory, { mode: 0o700 });
  rmSync(resourceRepoRoot, { recursive: true, force: true });
  symlinkSync(escapedDirectory, resourceRepoRoot, "dir");
  expect(() => worktreeResourceDoctor(worktree)).toThrow(
    "WORKTREE_RESOURCE_PATH_REJECTED",
  );

  const link = join(root, "namespace-link");
  symlinkSync(namespace, link, "dir");
  setEnvironment("OPERATOROS_DEVELOPMENT_STORAGE_ROOT", link);
  const escapeWorktree = linkedFixture(root, "escape");
  await expect(initializeWorktreeResources(escapeWorktree)).rejects.toThrow(
    "WORKTREE_STORAGE_SYMLINK_REJECTED",
  );
  expect(existsSync(join(escapeWorktree, ".env.worktree"))).toBe(false);

  setEnvironment("OPERATOROS_DEVELOPMENT_STORAGE_ROOT", namespace);
  setEnvironment("OPERATOROS_DEVELOPMENT_STORAGE_UUID", undefined);
  const missingConfigWorktree = linkedFixture(root, "missing-config");
  await expect(
    initializeWorktreeResources(missingConfigWorktree),
  ).rejects.toThrow("WORKTREE_STORAGE_UUID_REQUIRED");
  expect(existsSync(join(missingConfigWorktree, ".env.worktree"))).toBe(false);

  setEnvironment("OPERATOROS_DEVELOPMENT_STORAGE_ROOT", undefined);
  setEnvironment("OPERATOROS_DEVELOPMENT_STORAGE_UUID", undefined);
  const rootOnlyDataHome = mkdtempSync(
    join("/tmp", "operatoros-root-resource-test-"),
  );
  fixtures.push(rootOnlyDataHome);
  setEnvironment("XDG_DATA_HOME", join(rootOnlyDataHome, "xdg-data"));
  const rootOnlyWorktree = linkedFixture(root, "root-only");
  const rootOnly = await initializeWorktreeResources(rootOnlyWorktree);
  expect(rootOnly?.BUN_INSTALL_CACHE_DIR).toBe(
    join(rootOnly!.OPERATOROS_WORKTREE_RESOURCE_DIR!, "bun-cache"),
  );
  expect(
    readFileSync(join(rootOnlyWorktree, ".env.worktree"), "utf8"),
  ).toContain("BUN_INSTALL_CACHE_DIR=");
});
