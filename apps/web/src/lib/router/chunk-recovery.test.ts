import { stubGlobal as stubGlobalCompat, unstubAllGlobals as unstubAllGlobalsCompat } from "@/test/bun-test-compat";
import { afterEach, beforeEach, expect, it, vi } from "bun:test";
import { recoverStaleChunk } from './chunk-recovery';

const missingChunk = new TypeError('Failed to fetch dynamically imported module: /assets/old.js');
const shell = (source: string) => `<script type="module" src="${source}"></script>`;
const response = (source: string) => new Response(shell(source), { headers: { 'content-type': 'text/html' } });
const signal = new AbortController().signal;

beforeEach(() => {
  const script = document.createElement('script');
  script.setAttribute('src', '/assets/old-entry.js');
  vi.spyOn(document, 'querySelector').mockReturnValue(script);
  window.sessionStorage.clear();
});
afterEach(() => {
  unstubAllGlobalsCompat();
  vi.restoreAllMocks();
});

it('reloads once for an observed change to the built shell', async () => {
  const readShell = vi.fn(async () => response('/assets/new-entry.js'));
  stubGlobalCompat('fetch', readShell);
  const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {});
  await recoverStaleChunk(missingChunk, signal);
  await recoverStaleChunk(missingChunk, signal);
  expect(reload).toHaveBeenCalledTimes(1);
  expect(readShell).toHaveBeenCalledTimes(2);
});

it('leaves the boundary visible for the same release and unrelated errors', async () => {
  const readShell = vi.fn(async () => response('/assets/old-entry.js'));
  stubGlobalCompat('fetch', readShell);
  const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {});
  await recoverStaleChunk(new TypeError('Failed to fetch'), signal);
  await recoverStaleChunk(new Error('Not authenticated'), signal);
  expect(readShell).not.toHaveBeenCalled();
  await recoverStaleChunk(missingChunk, signal);
  expect(readShell).toHaveBeenCalledTimes(1);
  expect(reload).not.toHaveBeenCalled();
});
