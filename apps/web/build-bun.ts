import type { BunPlugin } from "bun";
import { compile, Features, optimize } from "@tailwindcss/node";
import { Scanner } from "@tailwindcss/oxide";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, lstatSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const webDir = import.meta.dir;
const publicDir = join(webDir, "public");

const tailwindPlugin: BunPlugin = {
  name: "operatoros-tailwind-4.2.2",
  setup(build) {
    build.onLoad({ filter: /\.css$/ }, async (args) => {
      const source = readFileSync(args.path, "utf8");
      if (!source.includes('@import "tailwindcss"') && !source.includes("@import 'tailwindcss'")) {
        return { contents: source, loader: "css" };
      }
      const compiler = await compile(source, { from: args.path, base: dirname(args.path), onDependency: () => {} });
      const sources = (
        compiler.root === "none"
          ? []
          : compiler.root === null
            ? [{ base: join(webDir, "src"), pattern: "**/*", negated: false }]
            : [{ ...compiler.root, negated: false }]
      ).concat(compiler.sources);
      const candidates = compiler.features & Features.Utilities ? [...new Scanner({ sources }).scan()] : [];
      const built = compiler.build(candidates);
      const optimized = optimize(built, { minify: true });
      return { contents: optimized.code, loader: "css" };
    });
  },
};

export async function buildFrontendAtomic(options: {
  publishDir?: string;
  regenerateRoutes?: boolean;
  minify?: boolean;
  atomicLink?: boolean;
} = {}): Promise<{ ok: true; durationMs: number } | { ok: false; durationMs: number; error: string }> {
  const publishDir = resolve(options.publishDir ?? join(webDir, "build/client"));
  const started = performance.now();

  if (options.regenerateRoutes) {
    const gen = spawnSync(process.execPath, ["--no-env-file", join(webDir, "node_modules/.bin/tsr"), "generate"], { cwd: webDir, encoding: "utf8" });
    if (gen.status !== 0) {
      return { ok: false, durationMs: Math.round(performance.now() - started), error: gen.stderr || gen.stdout || "tsr generate failed" };
    }
  }

  mkdirSync(dirname(publishDir), { recursive: true });
  const stageDir = mkdtempSync(join(dirname(publishDir), ".frontend-build-"));
  const stagedLink = stageDir + ".link";
  let published = false;
  try {
    const isProd = options.minify ?? (process.env.NODE_ENV === "production");
    const result = await Bun.build({
      entrypoints: [join(webDir, "index.html")],
      outdir: stageDir,
      publicPath: "/",
      naming: {
        entry: "[name].[ext]",
        chunk: "assets/[name]-[hash].[ext]",
        asset: "assets/[name]-[hash].[ext]",
      },
      plugins: [tailwindPlugin],
      splitting: true,
      minify: isProd,
      sourcemap: isProd ? "none" : "external",
      metafile: true,
      env: "disable",
      throw: false,
      define: {
        "process.env.NODE_ENV": JSON.stringify(isProd ? "production" : "development"),
      },
    });
    if (!result.success) {
      const msg = result.logs.map((l) => l.message).join("\n") || "Bun.build failed";
      return { ok: false, durationMs: Math.round(performance.now() - started), error: msg };
    }

    const assets: Record<string, boolean> = {};
    for (const output of result.outputs) {
      const file = relative(stageDir, output.path);
      if (file.startsWith("assets/") && !file.endsWith(".map")) assets[file] = true;
    }

    for (const name of ["desktop-failure.css", "desktop-failure.js"]) {
      const path = join(publicDir, name);
      const entry = lstatSync(path, { throwIfNoEntry: false });
      if (!entry) continue;
      if (!entry.isFile()) throw new Error(`Expected a regular public asset: ${name}`);
      copyFileSync(path, join(stageDir, name));
      assets[name] = false;
    }
    writeFileSync(join(stageDir, ".frontend-assets.json"), JSON.stringify(assets));
    copyFileSync(join(stageDir, "index.html"), join(stageDir, "_shell.html"));

    if (!result.metafile) throw new Error("Bun did not emit frontend build metadata.");
    if (options.atomicLink) {
      const previous = readPreviousBuild(publishDir);
      symlinkSync(stageDir, stagedLink);
      renameSync(stagedLink, publishDir);
      published = true;
      if (previous) rmSync(previous, { recursive: true, force: true });
    } else {
      ensurePublicPermissions(stageDir);
      writeFileSync(join(dirname(publishDir), "metafile.json"), JSON.stringify(result.metafile, null, 2));
      rmSync(publishDir, { recursive: true, force: true });
      renameSync(stageDir, publishDir);
      published = true;
    }

    return { ok: true, durationMs: Math.round(performance.now() - started) };
  } catch (err) {
    return { ok: false, durationMs: Math.round(performance.now() - started), error: err instanceof Error ? err.message : String(err) };
  } finally {
    if (!published) rmSync(stageDir, { recursive: true, force: true });
    rmSync(stagedLink, { force: true });
  }
}

function ensurePublicPermissions(dir: string): void {
  chmodSync(dir, 0o755);
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) ensurePublicPermissions(path);
    else if (entry.isFile()) chmodSync(path, 0o644);
  }
}

function readPreviousBuild(publishDir: string): string | undefined {
  try {
    const target = readlinkSync(publishDir);
    if (dirname(target) === dirname(publishDir) && /^\.frontend-build-[a-zA-Z0-9]+$/.test(target.split("/").at(-1) ?? "")) return target;
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }
}

if (import.meta.main) {
  const res = await buildFrontendAtomic({ minify: true, regenerateRoutes: true });
  console.log(JSON.stringify(res, null, 2));
  if (!res.ok) process.exit(1);
}
