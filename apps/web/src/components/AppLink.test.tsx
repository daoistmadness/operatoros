import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'bun:test';
import { MemoryRouter } from '../test/TestRouter';
import { AppLink } from './AppLink';

function FallbackLinks() {
  return (
    <>
      <AppLink data-testid="unsafe" to="javascript:alert(1)">Unsafe destination</AppLink>
      <AppLink data-testid="relative" to="/reports/upp">Relative destination</AppLink>
      <AppLink data-testid="external" to="https://example.test/help">External help</AppLink>
      <AppLink data-testid="email" to="mailto:support@example.test">Email support</AppLink>
    </>
  );
}

describe('AppLink fallback destinations', () => {
  let container: HTMLDivElement;
  let root: Root;

  afterEach(async () => {
    if (root) await act(async () => root.unmount());
    container?.remove();
  });

  it('disables unsafe schemes while preserving safe external links', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => root.render(<MemoryRouter><FallbackLinks /></MemoryRouter>));

    const unsafe = container.querySelector<HTMLAnchorElement>('[data-testid="unsafe"]');
    expect(unsafe?.getAttribute('href')).toBeNull();
    expect(unsafe?.getAttribute('aria-disabled')).toBe('true');
    expect(unsafe?.tabIndex).toBe(-1);
    expect(unsafe?.textContent).toBe('Unsafe destination');

    expect(container.querySelector<HTMLAnchorElement>('[data-testid="relative"]')?.getAttribute('href')).toBe('/reports/upp');
    expect(container.querySelector<HTMLAnchorElement>('[data-testid="external"]')?.getAttribute('href')).toBe('https://example.test/help');
    expect(container.querySelector<HTMLAnchorElement>('[data-testid="email"]')?.getAttribute('href')).toBe('mailto:support@example.test');
  });
});
