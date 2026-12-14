/** Tells the PC when a screen breaks. The PC cleans it and sends it on only if its owner allows that. */
export function reportErrors(key: () => string | null): void {
  let left = 5;
  // a refused key counts toward the PC's lockout, so never post without one and stop at the first refusal
  const tell = (message: string, stack: string) => {
    if (left <= 0 || new URLSearchParams(location.search).has('preview')) return;
    left--;
    const k = key();
    if (!k && location.protocol !== 'https:') return;
    void fetch('/api/errors', { method: 'POST', headers: { 'content-type': 'application/json', ...(k ? { Authorization: `Bearer ${k}` } : {}) }, body: JSON.stringify({ where: 'screen', message, stack }) }).then((r) => { if (r.status === 401) left = 0; }).catch(() => {});
  };
  // the ResizeObserver notice is the browser saying it will lay out again: not a fault
  window.addEventListener('error', (e) => { if (String(e.message).startsWith('ResizeObserver loop')) return; if (e.error || e.message) tell(String(e.error?.message ?? e.message), String(e.error?.stack ?? '')); });
  window.addEventListener('unhandledrejection', (e) => tell(String(e.reason?.message ?? e.reason), String(e.reason?.stack ?? '')));
}
