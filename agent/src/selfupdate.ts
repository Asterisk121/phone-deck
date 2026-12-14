import { createHash, verify } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compareVersions } from './updates.ts';
import { RELEASE_KEY } from './release-key.ts';

/**
 * Fetches a newer installer from the GitHub release page and runs it quietly. Nothing is run unless the release's
 * checksum list carries a signature from the owner's release key and the installer matches that list, so a stolen
 * GitHub login alone cannot push code to anyone.
 */
export type Fetch = (url: string, init: { redirect: 'manual'; signal: AbortSignal; headers: Record<string, string> }) => Promise<Response>;
export interface UpdateDeps {
  current: string;
  repo: string;
  dir: string;
  fetchFn?: Fetch;
  key?: string;
  run?: (installer: string) => void;
  /** the daily check: a version that was already started once is left alone */
  once?: boolean;
}
export type UpdateResult = { status: 'current' } | { status: 'installing'; version: string };

// GitHub serves release files from these after a redirect
const HOSTS = new Set(['api.github.com', 'github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com']);

async function get(fetchFn: Fetch, url: string, maxBytes: number): Promise<Buffer> {
  let next = url;
  for (let hop = 0; hop < 4; hop++) {
    const u = new URL(next);
    if (u.protocol !== 'https:' || !HOSTS.has(u.hostname)) throw new Error(`blocked: ${u.hostname} is not a release host`);
    const res = await fetchFn(u.href, { redirect: 'manual', signal: AbortSignal.timeout(10 * 60_000), headers: { 'user-agent': 'PhoneDeck' } });
    if (res.status >= 300 && res.status < 400) { next = new URL(res.headers.get('location') ?? '', u).href; continue; }
    if (!res.ok || !res.body) throw new Error(`the release page answered ${res.status}`);
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
      if ((size += part.length) > maxBytes) throw new Error('the download is larger than expected');
      parts.push(part);
    }
    return Buffer.concat(parts);
  }
  throw new Error('too many redirects');
}

interface Release { tag_name?: unknown; draft?: unknown; prerelease?: unknown; assets?: { name?: unknown; browser_download_url?: unknown }[] }

export async function selfUpdate({ current, repo, dir, fetchFn = fetch as unknown as Fetch, key = RELEASE_KEY, run = runInstaller, once = false }: UpdateDeps): Promise<UpdateResult> {
  const list = JSON.parse((await get(fetchFn, `https://api.github.com/repos/${repo}/releases?per_page=100`, 4 * 1024 * 1024)).toString('utf8')) as Release[];
  const beta = current.includes('-');
  const found = list
    .filter((r) => !r.draft && (beta || !r.prerelease) && /^v\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(String(r.tag_name)))
    .map((r) => ({ version: String(r.tag_name).slice(1), assets: r.assets ?? [] }))
    .sort((a, b) => compareVersions(b.version, a.version))[0];
  if (!found || compareVersions(found.version, current) <= 0) return { status: 'current' };
  const marker = join(dir, 'update-tried.txt');
  if (once && existsSync(marker) && readFileSync(marker, 'utf8') === found.version) return { status: 'current' };

  const name = `PhoneDeck-Setup-${found.version}.exe`;
  const asset = (n: string, max: number) => {
    const url = found.assets.find((a) => a.name === n)?.browser_download_url;
    if (typeof url !== 'string' || !url.startsWith(`https://github.com/${repo}/releases/download/`)) throw new Error(`release ${found.version} has no ${n}`);
    return get(fetchFn, url, max);
  };
  const sums = await asset('SHA256SUMS.txt', 64 * 1024);
  const signature = await asset('SHA256SUMS.txt.sig', 4 * 1024);
  if (!verify('sha256', sums, key, signature)) throw new Error('the release is not signed with the release key, so it was not installed');
  // the version is part of the signed file name, so an older signed installer cannot be passed off as this one
  const want = sums.toString('utf8').split(/\r?\n/).map((l) => /^([0-9a-f]{64}) [ *](.+)$/.exec(l.trim())).find((m) => m?.[2] === name)?.[1];
  if (!want) throw new Error(`the signed list does not name ${name}`);
  const file = await asset(name, 200 * 1024 * 1024);
  if (createHash('sha256').update(file).digest('hex') !== want) throw new Error('the installer does not match its checksum');

  const folder = join(dir, 'updates');
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  const installer = join(folder, name);
  writeFileSync(installer, file);
  // only now, with everything checked, does this version count as tried
  writeFileSync(marker, found.version);
  run(installer);
  return { status: 'installing', version: found.version };
}

/** The installer stops the tray and this agent itself, keeps the settings, and starts the new copy. */
function runInstaller(installer: string): void {
  spawn(installer, ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART'], { detached: true, stdio: 'ignore' }).unref();
}

/** Only an installed copy updates itself: one run from the source folder is left alone. */
export const isInstalled = (appDir: string): boolean => existsSync(join(appDir, 'PhoneDeckTray.exe')) && existsSync(join(appDir, 'unins000.exe'));
