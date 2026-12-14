import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { safeGet, type FetchFn } from './online.ts';

/**
 * "Is there a newer Phone Deck?" Asked only when the owner presses the button in Settings. It reads the
 * latest release on GitHub and says so; nothing is downloaded or installed by itself.
 */

export interface UpdateInfo {
  current: string;
  /** false until the release page is set in agent/package.json ("releases") */
  configured: boolean;
  latest?: string;
  newer?: boolean;
  /** the release page to open, always on github.com */
  url?: string;
}

const HOSTS = new Set(['api.github.com']);
const REPO_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;

/** Where reports go: only the owner's own Cloudflare relay (relay/setup.ps1 writes it), or nowhere. */
export function readReportUrl(agentDir: string): string {
  try {
    const url: unknown = JSON.parse(readFileSync(join(agentDir, 'package.json'), 'utf8')).reports;
    return typeof url === 'string' && /^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev\/report$/.test(url) ? url : '';
  } catch { return ''; }
}

export function readVersion(agentDir: string): { version: string; repo: string } {
  try {
    const pkg = JSON.parse(readFileSync(join(agentDir, 'package.json'), 'utf8'));
    const repo = typeof pkg.releases === 'string' && REPO_RE.test(pkg.releases) ? pkg.releases : '';
    return { version: String(pkg.version ?? '0.0.0'), repo };
  } catch { return { version: '0.0.0', repo: '' }; }
}

/** -1, 0 or 1. Understands 1.2.3 and 1.2.3-beta.4 (a pre-release comes before its release). */
export function compareVersions(a: string, b: string): number {
  const split = (v: string) => { const [core = '', pre = ''] = v.replace(/^v/i, '').split('+')[0]!.split(/-(.*)/s); return { core: core.split('.').map((n) => Number(n) || 0), pre }; };
  const x = split(a), y = split(b);
  for (let i = 0; i < 3; i++) { const d = (x.core[i] ?? 0) - (y.core[i] ?? 0); if (d) return Math.sign(d); }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  const xp = x.pre.split('.'), yp = y.pre.split('.');
  for (let i = 0; i < Math.max(xp.length, yp.length); i++) {
    const p = xp[i], q = yp[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    const pn = /^\d+$/.test(p), qn = /^\d+$/.test(q);
    if (pn && qn) { const d = Number(p) - Number(q); if (d) return Math.sign(d); }
    else if (p !== q) return pn ? -1 : qn ? 1 : p < q ? -1 : 1;
  }
  return 0;
}

export async function checkForUpdate(current: string, repo: string, fetchFn: FetchFn = fetch as FetchFn): Promise<UpdateInfo> {
  if (!repo || !REPO_RE.test(repo)) return { current, configured: false };
  // /releases/latest skips drafts and pre-releases; beta builds look at the newest release of any kind
  const pre = /-/.test(current);
  const body = await safeGet(fetchFn, `https://api.github.com/repos/${repo}/releases${pre ? '?per_page=100' : '/latest'}`, HOSTS, 4 * 1024 * 1024);
  let rel: unknown = JSON.parse(body);
  // GitHub's order is not by version (it lists beta.10 after beta.7), so the newest is picked here
  if (Array.isArray(rel)) rel = (rel as { tag_name?: unknown; draft?: unknown }[]).filter((x) => !x?.draft && typeof x?.tag_name === 'string').sort((a, b) => compareVersions(String(b.tag_name), String(a.tag_name)))[0];
  const r = rel as { tag_name?: unknown; html_url?: unknown } | undefined;
  const tag = typeof r?.tag_name === 'string' ? r.tag_name.slice(0, 40) : '';
  if (!tag) return { current, configured: true };
  const latest = tag.replace(/^v/i, '');
  const page = typeof r?.html_url === 'string' && r.html_url.startsWith(`https://github.com/${repo}/`) ? r.html_url : `https://github.com/${repo}/releases`;
  return { current, configured: true, latest, newer: compareVersions(latest, current) > 0, url: page };
}
