import { afterEach, vi } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { resetFakeClockDrift } from "@/test/bun-test-compat";

GlobalRegistrator.register({ url: "http://localhost:3000" });

const testGlobals = globalThis as typeof globalThis & {
  jest: typeof vi;
  IS_REACT_ACT_ENVIRONMENT: boolean;
};

testGlobals.jest = vi;
testGlobals.IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  resetFakeClockDrift();
  document.body.replaceChildren();
});
