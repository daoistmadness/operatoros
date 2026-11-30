import { mocked as mockedTestFunction } from "@/test/bun-test-compat";
import { beforeEach, describe, expect, it, vi } from "bun:test";
import { apiRequest } from './client';
import { getServerStatus } from './endpoints';

vi.mock('./client', () => ({ apiRequest: vi.fn() }));

describe('server status API', () => {
  beforeEach(() => vi.clearAllMocks());

  it('uses the canonical proxied system health endpoint', async () => {
    mockedTestFunction(apiRequest).mockResolvedValueOnce({
      data: { status: 'ok' },
      status: 200,
      headers: {},
    });

    const controller = new AbortController();
    await expect(getServerStatus(controller.signal)).resolves.toBe('online');
    expect(apiRequest).toHaveBeenCalledWith({ path: '/api/system/health', signal: controller.signal });
  });
});
