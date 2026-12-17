import { statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { expect, test } from "bun:test";
import { testTempPath } from "./fixtures/test-temp-path";

test("testTempPath uses a private temporary directory", () => {
  const path = testTempPath("operatoros-private-temp-root.sqlite");
  const root = dirname(path);

  expect(resolve(root)).toBe(resolve(tmpdir()));
  expect(statSync(root).mode & 0o777).toBe(0o700);
});
