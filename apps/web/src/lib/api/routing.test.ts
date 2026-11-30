// Verifies that the API client builds canonical /api/... URLs correctly
// without generating /api/api/ double-prefixes or applying Portless domain logic.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApiUrl } from './client';

describe('API client URL construction', () => {
  afterEach(() => {
    vi.resetModules();
  });

  it('builds a canonical /api/... URL for same-origin requests', () => {
    const url = buildApiUrl('/api/uploads/sample-template', { page: 1 });

    expect(url).toContain('/api/uploads/sample-template');
    expect(url).not.toContain('/api/api/');
    expect(url).toContain('page=1');
  });

  it('does not apply Portless domain transformation', () => {
    // Verify the client never rewrites paths to school-attendance.localhost
    const url = buildApiUrl('/api/analytics/summary');

    expect(url).not.toContain('school-attendance.localhost');
    expect(url).not.toContain('api.school-attendance.localhost');
    expect(url).not.toContain('/api/api/');
  });
});
