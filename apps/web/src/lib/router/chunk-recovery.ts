const recoveryKey = 'operatoros.chunk-recovery';

function entryScript(document: Document): string | null {
  return document.querySelector('script[type="module"][src]')?.getAttribute('src') ?? null;
}

export async function recoverStaleChunk(error: unknown, signal: AbortSignal): Promise<void> {
  if (!(error instanceof TypeError) || !/^(?:Failed to fetch dynamically imported module:|Importing a module script failed\.?$|error loading dynamically imported module)/i.test(error.message)) return;
  const current = entryScript(document);
  if (!current) return;

  try {
    const response = await fetch(new URL('/', window.location.origin), { headers: { Accept: 'text/html' }, cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(2000)]) });
    if (!response.ok || !response.headers.get('content-type')?.startsWith('text/html')) return;
    const next = entryScript(new DOMParser().parseFromString(await response.text(), 'text/html'));
    if (!next || next === current || signal.aborted) return;

    const episode = `${current} -> ${next}`;
    const attempts = (sessionStorage.getItem(recoveryKey) ?? '').split('\n').filter(Boolean);
    if (attempts.includes(episode) || attempts.length >= 16) return;
    sessionStorage.setItem(recoveryKey, [...attempts, episode].join('\n'));
    window.location.reload();
  } catch {
    // Keep showing the route error boundary if the shell or storage is unavailable.
  }
}
