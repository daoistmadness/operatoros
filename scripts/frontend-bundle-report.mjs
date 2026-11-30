import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const bunBuildDirectory = join(repositoryRoot, "apps/web/build/client");
const bunMetafilePath = join(bunBuildDirectory, "../metafile.json");

export const ROUTE_CHUNK_BUDGET = {
  rawBytes: 160_000,
  gzipBytes: 40_000,
};

const LEAKAGE_MARKERS = ["bun:sqlite", "drizzle-orm", "@operatoros/db", "AUTH_COOKIE_SECRET"];

function importedKeys(manifest, rootKey) {
  const visited = new Set();

  function visit(key) {
    if (visited.has(key) || !manifest[key]) return;
    visited.add(key);
    for (const importedKey of manifest[key].imports ?? []) visit(importedKey);
  }

  visit(rootKey);
  return visited;
}

function fileSizes(file, readAsset) {
  const contents = readAsset(file);
  return {
    rawBytes: contents.byteLength,
    gzipBytes: gzipSync(contents, { level: 9 }).byteLength,
    text: contents.toString("utf8"),
  };
}

function sumSizes(files) {
  return [...files.values()].reduce((total, size) => ({
    rawBytes: total.rawBytes + size.rawBytes,
    gzipBytes: total.gzipBytes + size.gzipBytes,
  }), { rawBytes: 0, gzipBytes: 0 });
}

export function createBundleReport(manifest, readAsset) {
  const javascriptFiles = new Map();
  for (const chunk of Object.values(manifest)) {
    if (chunk.file.endsWith(".js") && !javascriptFiles.has(chunk.file)) {
      javascriptFiles.set(chunk.file, fileSizes(chunk.file, readAsset));
    }
  }

  const routeEntries = Object.entries(manifest)
    .filter(([key, chunk]) => key.startsWith("src/routes/") && chunk.isDynamicEntry && chunk.file.endsWith(".js"))
    .map(([key, chunk]) => {
      const entrySize = javascriptFiles.get(chunk.file);
      if (!entrySize) throw new Error(`Missing route entry asset: ${chunk.file}`);

      const closureFiles = new Map();
      for (const importedKey of importedKeys(manifest, key)) {
        const importedChunk = manifest[importedKey];
        if (!importedChunk.file.endsWith(".js")) continue;
        const size = javascriptFiles.get(importedChunk.file);
        if (!size) throw new Error(`Missing route import asset: ${importedChunk.file}`);
        closureFiles.set(importedChunk.file, size);
      }

      return {
        source: key,
        file: chunk.file,
        rawBytes: entrySize.rawBytes,
        gzipBytes: entrySize.gzipBytes,
        staticClosure: sumSizes(closureFiles),
      };
    })
    .sort((left, right) => right.gzipBytes - left.gzipBytes || left.source.localeCompare(right.source));

  if (routeEntries.length === 0) throw new Error("Vite client manifest contains no dynamic route entries under src/routes/.");

  return {
    totalJavaScript: sumSizes(javascriptFiles),
    javascriptFileCount: javascriptFiles.size,
    routeEntries,
  };
}

function walkMetafileStaticImports(outputs, rootPath, excludePaths = new Set()) {
  const visited = new Set();
  function visit(path) {
    if (visited.has(path) || excludePaths.has(path)) return;
    if (!outputs[path]) throw new Error(`Missing output metadata for static import ${path}.`);
    visited.add(path);
    for (const imp of outputs[path].imports ?? []) {
      if (imp.kind === "import-statement") visit(imp.path);
    }
  }
  visit(rootPath);
  return visited;
}

export function createBunBundleReport(metafile, readAsset) {
  const outputs = metafile.outputs ?? {};
  const prohibitedSource = /(?:^|\/)(?:apps\/api|packages\/db|packages\/excel|drizzle-orm)(?:\/|$)/;
  const javascriptFiles = new Map();
  const cssFiles = new Map();
  const otherAssets = new Map();
  const leakageFindings = [];

  for (const source of Object.keys(metafile.inputs ?? {})) {
    if (prohibitedSource.test(source)) leakageFindings.push({ file: source, marker: "server module" });
  }

  for (const outPath of Object.keys(outputs)) {
    const normalized = outPath.replace(/^\.\//, "");
    if (normalized.endsWith(".js")) {
      const sz = fileSizes(normalized, readAsset);
      javascriptFiles.set(outPath, { rawBytes: sz.rawBytes, gzipBytes: sz.gzipBytes });
      for (const marker of LEAKAGE_MARKERS) {
        if (sz.text.includes(marker)) leakageFindings.push({ file: normalized, marker });
      }
    } else if (normalized.endsWith(".css")) {
      const sz = fileSizes(normalized, readAsset);
      cssFiles.set(outPath, { rawBytes: sz.rawBytes, gzipBytes: sz.gzipBytes });
    } else if (!normalized.endsWith(".js.map") && !normalized.endsWith(".css.map")) {
      const sz = fileSizes(normalized, readAsset);
      otherAssets.set(outPath, { rawBytes: sz.rawBytes, gzipBytes: sz.gzipBytes });
    }
  }

  const mainEntry = Object.entries(outputs).find(([path, out]) => path.endsWith(".js") && out.entryPoint === "index.html");
  if (!mainEntry) throw new Error("Bun metafile contains no JS entry for index.html.");

  const initialClosurePaths = walkMetafileStaticImports(outputs, mainEntry[0]);
  const initialClosureMap = new Map([...initialClosurePaths].filter((p) => p.endsWith(".js")).map((p) => [p, javascriptFiles.get(p)]));
  const entrySelfSize = javascriptFiles.get(mainEntry[0]);

  const isLazyRouteSource = (entryPoint) =>
    typeof entryPoint === "string" &&
    (entryPoint.startsWith("src/pages/") || entryPoint.startsWith("src/features/") || entryPoint.startsWith("src/routes/"));

  const routeEntries = Object.entries(outputs)
    .filter(([path, out]) => path.endsWith(".js") && isLazyRouteSource(out.entryPoint))
    .map(([path, out]) => {
      const selfSize = javascriptFiles.get(path);
      if (!selfSize) throw new Error(`Missing route entry asset: ${path}`);
      const incrementalPaths = walkMetafileStaticImports(outputs, path, initialClosurePaths);
      const incrementalMap = new Map([...incrementalPaths].filter((p) => p.endsWith(".js")).map((p) => [p, javascriptFiles.get(p)]));
      return {
        source: out.entryPoint,
        file: path.replace(/^\.\//, ""),
        rawBytes: selfSize.rawBytes,
        gzipBytes: selfSize.gzipBytes,
        incrementalClosure: sumSizes(incrementalMap),
        incrementalChunkCount: incrementalMap.size,
      };
    })
    .sort((left, right) => right.gzipBytes - left.gzipBytes || left.source.localeCompare(right.source));

  if (routeEntries.length === 0) throw new Error("Bun metafile contains no lazy route entries.");

  const sharedChunks = Object.entries(outputs)
    .filter(([path, out]) => path.endsWith(".js") && !out.entryPoint)
    .map(([path]) => ({ file: path.replace(/^\.\//, ""), ...javascriptFiles.get(path) }));

  return {
    bundler: "bun",
    entry: {
      source: mainEntry[1].entryPoint,
      file: mainEntry[0].replace(/^\.\//, ""),
      ...entrySelfSize,
      initialClosure: sumSizes(initialClosureMap),
      initialFileCount: initialClosureMap.size,
    },
    totalJavaScript: sumSizes(javascriptFiles),
    javascriptFileCount: javascriptFiles.size,
    totalCss: sumSizes(cssFiles),
    cssFileCount: cssFiles.size,
    totalOtherAssets: sumSizes(otherAssets),
    sharedVendorChunkCount: sharedChunks.length,
    sharedVendorTotal: sharedChunks.reduce((acc, c) => ({ rawBytes: acc.rawBytes + c.rawBytes, gzipBytes: acc.gzipBytes + c.gzipBytes }), { rawBytes: 0, gzipBytes: 0 }),
    routeEntries,
    leakageFindings,
  };
}

export function findRouteBudgetViolations(routeEntries, budget = ROUTE_CHUNK_BUDGET) {
  return routeEntries.filter((entry) => entry.rawBytes > budget.rawBytes || entry.gzipBytes > budget.gzipBytes);
}

function readManifest() {
  let metafile;
  try {
    metafile = JSON.parse(readFileSync(bunMetafilePath, "utf8"));
  } catch (error) {
    throw new Error(`Could not read ${bunMetafilePath}. Run the Bun production build first.`, { cause: error });
  }
  return createBunBundleReport(metafile, (file) => readFileSync(join(bunBuildDirectory, file)));
}

function run() {
  const report = readManifest();
  if (process.argv.includes("--check")) {
    console.log(`JavaScript: ${report.javascriptFileCount} files, ${report.totalJavaScript.rawBytes} raw bytes, ${report.totalJavaScript.gzipBytes} gzip bytes`);
    if (report.bundler === "bun") {
      console.log(`Entry closure: ${report.entry.initialFileCount} file(s), ${report.entry.initialClosure.rawBytes} raw bytes, ${report.entry.initialClosure.gzipBytes} gzip bytes`);
      console.log(`CSS: ${report.cssFileCount} file(s), ${report.totalCss.rawBytes} raw bytes, ${report.totalCss.gzipBytes} gzip bytes`);
      console.log(`Shared chunks: ${report.sharedVendorChunkCount} files, ${report.sharedVendorTotal.rawBytes} raw bytes, ${report.sharedVendorTotal.gzipBytes} gzip bytes`);
      if (report.entry.initialClosure.gzipBytes > 180_000) throw new Error("Initial JavaScript closure exceeds 180,000 gzip bytes.");
      if (report.leakageFindings.length) {
        console.error(JSON.stringify(report.leakageFindings, null, 2));
        throw new Error(`Client bundle leakage detected: ${report.leakageFindings.map((f) => `${f.file}:${f.marker}`).join(", ")}`);
      }
    }
    console.log(`Route entries: ${report.routeEntries.length}; budget: ${ROUTE_CHUNK_BUDGET.rawBytes} raw / ${ROUTE_CHUNK_BUDGET.gzipBytes} gzip bytes each`);
    console.table(report.routeEntries.slice(0, 5).map(({ source, rawBytes, gzipBytes }) => ({ source, rawBytes, gzipBytes })));
    const violations = findRouteBudgetViolations(report.routeEntries);
    if (violations.length) {
      console.error(JSON.stringify(violations, null, 2));
      throw new Error(`Route chunk budget exceeded: ${violations.map(({ source }) => source).join(", ")}`);
    }
    console.log("Route chunk budgets passed.");
    return;
  }

  console.log(JSON.stringify({ budget: ROUTE_CHUNK_BUDGET, ...report }, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) run();
