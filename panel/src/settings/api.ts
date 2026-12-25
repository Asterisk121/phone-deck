export const TOKEN_KEY = 'phonebox.settingsToken';

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
  const token = sessionStorage.getItem(TOKEN_KEY);
  const res = await fetch(path, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: 'no-store',
    credentials: 'omit',
  });
  // A refused sign-in (the agent restarted, or the session ran out) stops the page at once: retrying would count as
  // failed attempts, and enough of those lock every client out for a minute, the phone included.
  if (res.status === 401 && token) { sessionStorage.removeItem(TOKEN_KEY); window.dispatchEvent(new Event('pb-signedout')); }
  return { status: res.status, data: (await res.json().catch(() => ({}))) as T };
}
