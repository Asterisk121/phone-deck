// Phone Deck report relay (Cloudflare Worker). Takes a bug report from any copy of Phone Deck and files it as an issue
// in the owner's PRIVATE reports repository. The GitHub token lives here as a secret and never ships in the app.
// Anyone can call this, so it accepts only known fields, limits how much arrives, and makes text harmless.

const KINDS = { crash: 'Crash', error: 'Error', bug: 'Bug report', idea: 'Idea' };
const WHERE = ['pc', 'phone', 'screen'];
const DAILY_CAP = 40;

/** no @mentions, no #123 links, and nothing that can close the code block it is shown in */
export const harmless = (s) => String(s).replace(/[\u0000-\u0008\u000b-\u001f]/g, '').replace(/@/g, '@​').replace(/#(?=\d)/g, '#​').replace(/`{3,}|~{3,}/g, "'''");

/** the report, with only the known fields, each cut to size; null when it is not one */
export function parse(body) {
  if (!body || typeof body !== 'object') return null;
  const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
  const r = { kind: body.kind, where: body.where, app: text(body.app, 30), os: text(body.os, 60), message: text(body.message, 2000).trim(), stack: text(body.stack, 4000) };
  return Object.hasOwn(KINDS, r.kind) && WHERE.includes(r.where) && /^[0-9A-Za-z.+-]+$/.test(r.app) && r.message ? r : null;
}

export async function fingerprint(r) {
  const key = [r.kind, r.where, r.app, r.message, ...r.stack.split('\n').slice(0, 3)].join('|');
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return [...new Uint8Array(hash).slice(0, 6)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function issue(r, print) {
  const first = r.message.split('\n')[0];
  return {
    // the fingerprint goes in the title: GitHub silently drops labels from a token without push access
    title: `${harmless(`${KINDS[r.kind]} (${r.where}): ${first}`).slice(0, 90)} [${print}]`,
    body: [`Version ${harmless(r.app)} · ${harmless(r.os) || 'unknown system'} · from the ${r.where}`, '```text', harmless(r.message), '```', ...(r.stack ? ['```text', harmless(r.stack), '```'] : [])].join('\n'),
    labels: [r.kind],
  };
}

export async function handle(request, env, fetchFn = fetch) {
  const answer = (status, text) => new Response(text, { status });
  if (request.method !== 'POST' || new URL(request.url).pathname !== '/report') return answer(404, 'not found');
  // the address is only used to limit the rate; it is never stored or put in a report
  if (env.LIMIT && !(await env.LIMIT.limit({ key: request.headers.get('cf-connecting-ip') ?? 'unknown' })).success) return answer(429, 'slow down');
  if (Number(request.headers.get('content-length') ?? 0) > 12_000) return answer(413, 'too large');
  let report = null;
  try { const raw = await request.text(); if (raw.length <= 12_000) report = parse(JSON.parse(raw)); } catch { /* not JSON */ }
  if (!report) return answer(400, 'not a report');

  const api = (path, init = {}) => fetchFn(`https://api.github.com/repos/${env.REPO}${path}`, { ...init, headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json', 'user-agent': 'phone-deck-relay' } });
  const list = async (query) => { const r = await api(`/issues?state=all&per_page=100&${query}`); if (!r.ok) throw new Error(`GitHub answered ${r.status}`); return r.json(); };
  try {
    const print = await fingerprint(report);
    const recent = await list('sort=created&direction=desc');
    if (recent.some((i) => String(i.title).endsWith(`[${print}]`))) return answer(200, 'already known');
    const day = new Date().toISOString().slice(0, 10);
    if (recent.filter((i) => String(i.created_at).startsWith(day)).length >= DAILY_CAP) return answer(429, 'enough for today');
    const made = await api('/issues', { method: 'POST', body: JSON.stringify(issue(report, print)) });
    return made.ok ? answer(201, 'filed') : answer(502, `GitHub refused it (${made.status})`);
  } catch (e) {
    // only the status, which says what to fix (401 bad token, 404 wrong repository) and gives nothing away
    return answer(502, `GitHub did not answer (${/\d{3}$/.exec(e.message)?.[0] ?? 'no status'})`);
  }
}

export default { fetch: (request, env) => handle(request, env) };
