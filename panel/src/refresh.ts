/**
 * Reloads the panel once the PC serves a newer build: the phone keeps this page open for days, so without this an
 * update on the PC only shows after the app is restarted. Compares the main script's name (it carries a content hash).
 * Waits while a card or sheet is open or widgets are being arranged.
 */
export function reloadWhenUpdated(): void {
  const mine = document.querySelector('script[type="module"][src]')?.getAttribute('src')?.split('/').pop();
  if (!mine || !/-[\w-]{8}\.js$/.test(mine) || new URLSearchParams(location.search).has('preview')) return; // dev server or preview
  window.setInterval(() => {
    if (document.hidden || document.querySelector('.overlay, .lay.editing')) return;
    void fetch(location.pathname, { cache: 'no-store' })
      .then((r) => (r.ok ? r.text() : ''))
      .then((html) => {
        const now = /<script[^>]*type="module"[^>]*src="([^"]+)"/.exec(html)?.[1]?.split('/').pop();
        if (now && now !== mine) location.reload();
      })
      .catch(() => {}); // the PC is away; try again next time
  }, 30_000);
}
