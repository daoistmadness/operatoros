import { expect, test } from "bun:test";
import { createBunBundleReport, createBundleReport, findRouteBudgetViolations } from "./frontend-bundle-report.mjs";

const manifest = {
  "src/routes/_authenticated/analytics.tsx?tsr-split=component": {
    file: "assets/ManagementAnalytics.js",
    isDynamicEntry: true,
    imports: ["src/shared.js"],
  },
  "src/routes/_authenticated/upload-center.tsx?tsr-split=component": {
    file: "assets/UploadCenter.js",
    isDynamicEntry: true,
    imports: ["src/shared.js"],
  },
  "src/components/charts/AttendanceStatusChart.tsx": {
    file: "assets/AttendanceStatusChart.js",
    isDynamicEntry: true,
    imports: [],
  },
  "src/shared.js": {
    file: "assets/shared.js",
    isEntry: false,
    imports: [],
  },
};

const assets = new Map([
  ["assets/ManagementAnalytics.js", Buffer.from("management")],
  ["assets/UploadCenter.js", Buffer.from("upload")],
  ["assets/AttendanceStatusChart.js", Buffer.from("chart")],
  ["assets/shared.js", Buffer.from("shared")],
]);

test("reports page entry bytes and a deduplicated static import closure", () => {
  const report = createBundleReport(manifest, (file) => assets.get(file));
  const management = report.routeEntries.find(({ source }) => source === "src/routes/_authenticated/analytics.tsx?tsr-split=component");

  expect(report.routeEntries).toHaveLength(2);
  expect(management?.rawBytes).toBe(Buffer.byteLength("management"));
  expect(management?.staticClosure.rawBytes).toBe(Buffer.byteLength("managementshared"));
  expect(report.javascriptFileCount).toBe(4);
});

test("checks raw and gzip page entry limits", () => {
  const oversized = [
    { source: "src/routes/LargeRawRoute.tsx?tsr-split=component", rawBytes: 160_001, gzipBytes: 20_000 },
    { source: "src/routes/LargeGzipRoute.tsx?tsr-split=component", rawBytes: 40_000, gzipBytes: 40_001 },
  ];
  expect(findRouteBudgetViolations(oversized, { rawBytes: 160_000, gzipBytes: 40_000 })).toEqual(oversized);
});


test("counts Bun boot dependencies and only newly loaded chunks for a route", () => {
  const metadata = {
    inputs: { "../../packages/db/src/index.ts": {} },
    outputs: {
      "./entry.js": { entryPoint: "index.html", imports: [
        { kind: "import-statement", path: "./boot.js" },
        { kind: "dynamic-import", path: "./page.js" },
      ] },
      "./boot.js": { imports: [] },
      "./page.js": { entryPoint: "src/pages/Page.tsx", imports: [
        { kind: "import-statement", path: "./shared.js" },
        { kind: "import-statement", path: "./boot.js" },
      ] },
      "./shared.js": { imports: [{ kind: "import-statement", path: "./boot.js" }] },
    },
  };
  const readAsset = (file) => Buffer.from(file);
  const report = createBunBundleReport(metadata, readAsset);
  expect(report.entry.initialClosure.rawBytes).toBe(Buffer.byteLength("entry.jsboot.js"));
  expect(report.routeEntries[0].incrementalClosure.rawBytes).toBe(Buffer.byteLength("page.jsshared.js"));
  expect(report.leakageFindings).toEqual([{ file: "../../packages/db/src/index.ts", marker: "server module" }]);
  delete metadata.outputs["./boot.js"];
  expect(() => createBunBundleReport(metadata, readAsset)).toThrow("Missing output metadata for static import ./boot.js.");
});
