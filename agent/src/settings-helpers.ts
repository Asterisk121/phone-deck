import { existsSync, readdirSync, statSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { adbCandidates, realExec, resolveAdb } from './adb.ts';
import { safeGet, type FetchFn } from './online.ts';
import { detectHosts, type WifiPki } from './wifi.ts';

/**
 * Helpers behind the Settings page, so nobody has to type a program path, coordinates or a terminal command.
 * Every one of them is reachable only from the signed-in Settings page on this PC (loopback, admin).
 */

// ---- programs installed on this PC: the Start menu and the desktop ---------------------------------------

export interface AppEntry { name: string; path: string }

/** Names that are almost never what someone wants a button for. */
const NOISE = /\b(uninstall|uninst|readme|read me|help|manual|license|licence|release notes|website|documentation|support|changelog|what's new|repair)\b/i;

/**
 * Everything in the Start menu's "All apps" (Store apps included), plus shortcuts on the desktop.
 * Start-menu apps are opened the way the Start menu opens them: explorer.exe shell:AppsFolder\<app id>.
 */
export async function listAllApps(env: NodeJS.ProcessEnv = process.env, startApps: () => Promise<{ Name: string; AppID: string }[]> = getStartApps): Promise<AppEntry[]> {
  const out = new Map<string, AppEntry>();
  try {
    for (const a of await startApps()) {
      const name = String(a?.Name ?? '').trim().slice(0, 60);
      const id = String(a?.AppID ?? '').trim();
      if (!name || !id || id.length > 260 || /[\u0000-\u001f"]/.test(id) || NOISE.test(name)) continue;
      if (/^https?:/i.test(id)) continue; // web links pinned to Start
      // a classic program whose id is its own path is run directly; everything else the way Start runs it
      const direct = /^[A-Za-z]:\\.+\.exe$/i.test(id) && existsSync(id);
      if (!out.has(name.toLowerCase())) out.set(name.toLowerCase(), { name, path: direct ? id : `shell:AppsFolder\\${id}` });
    }
  } catch { /* Start menu not readable: the folders below still give something */ }
  const fallback = out.size ? listApps({ USERPROFILE: env.USERPROFILE, PUBLIC: env.PUBLIC }) : listApps(env);
  for (const a of fallback) if (!out.has(a.name.toLowerCase())) out.set(a.name.toLowerCase(), a);
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

async function getStartApps(): Promise<{ Name: string; AppID: string }[]> {
  const { realExec: exec } = await import('./exec.ts');
  const ps = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const out = await exec(ps, ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-StartApps | Select-Object Name, AppID | ConvertTo-Json -Compress']);
  const j = JSON.parse(out || '[]');
  return Array.isArray(j) ? j : [j];
}

/** Start menu folders and the desktop, read straight from disk (.lnk and .url only). */
export function listApps(env: NodeJS.ProcessEnv = process.env, exists = existsSync): AppEntry[] {
  const roots = [
    env.ProgramData && join(env.ProgramData, 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    env.APPDATA && join(env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    env.USERPROFILE && join(env.USERPROFILE, 'Desktop'),
    env.PUBLIC && join(env.PUBLIC, 'Desktop'),
  ].filter((r): r is string => !!r && exists(r));
  const seen = new Map<string, AppEntry>();
  const walk = (dir: string, depth: number) => {
    let names: string[];
    try { names = readdirSync(dir); } catch { return; }
    for (const n of names) {
      const full = join(dir, n);
      let st;
      try { st = statSync(full); } catch { continue; }
      if (st.isDirectory()) { if (depth < 3) walk(full, depth + 1); continue; }
      const ext = extname(n).toLowerCase();
      if (ext !== '.lnk' && ext !== '.url') continue;
      const name = basename(n, extname(n)).trim();
      if (!name || NOISE.test(name)) continue;
      const key = name.toLowerCase();
      if (!seen.has(key)) seen.set(key, { name, path: full });
      if (seen.size >= 600) return;
    }
  };
  for (const r of roots) walk(r, 0);
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// ---- places, for weather and prayer times --------------------------------------------------------------------

export interface Place { name: string; region: string; country: string; latitude: number; longitude: number }

export async function searchPlaces(fetchFn: FetchFn, q: string): Promise<Place[]> {
  const name = q.trim().slice(0, 60);
  if (name.length < 2) return [];
  const url = `https://geocoding-api.open-meteo.com/v1/search?${new URLSearchParams({ name, count: '6', language: 'en', format: 'json' })}`;
  const json = JSON.parse(await safeGet(fetchFn, url, new Set(['geocoding-api.open-meteo.com']), 64 * 1024)) as { results?: Record<string, unknown>[] };
  return (json.results ?? []).flatMap((r) => {
    const lat = Number(r.latitude), lon = Number(r.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || typeof r.name !== 'string') return [];
    const str = (v: unknown) => (typeof v === 'string' ? v.slice(0, 60) : '');
    return [{ name: r.name.slice(0, 60), region: str(r.admin1), country: str(r.country), latitude: Math.round(lat * 100) / 100, longitude: Math.round(lon * 100) / 100 }];
  });
}

// ---- Wi-Fi: set up and enrol phones by button ---------------------------------------------------------------

export function wifiSetup(pki: WifiPki): { created: boolean; fingerprint: string } {
  const created = pki.initCa();
  pki.ensureServerCert(detectHosts());
  return { created, fingerprint: pki.caFingerprint() };
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'phone';

export interface Enrolment {
  device: { id: string; name: string; notAfter: string };
  password: string;
  files: { name: string; base64: string; type: string }[];
  /** set when the files were also copied to the phone's Download folder over USB */
  pushed?: string;
  pushError?: string;
}

export async function wifiEnrol(pki: WifiPki, name: string, push: boolean, runAdb: typeof realExec = realExec): Promise<Enrolment> {
  const clean = name.trim().replace(/[\u0000-\u001f]/g, '').slice(0, 40) || 'phone';
  const { device, p12, password, caPem } = pki.issueClient(clean);
  const p12Name = `phonebox-${slug(clean)}-${device.id.slice(0, 4)}.p12`;
  const out: Enrolment = {
    device: { id: device.id, name: device.name, notAfter: device.notAfter },
    password,
    files: [
      { name: 'phonebox-ca.crt', base64: Buffer.from(caPem).toString('base64'), type: 'application/x-x509-ca-cert' },
      { name: p12Name, base64: p12.toString('base64'), type: 'application/x-pkcs12' },
    ],
  };
  if (!push) return out;
  try {
    const adb = await resolveAdb(adbCandidates(process.env));
    if (!adb) throw new Error('adb was not found on this PC');
    const listing = await runAdb(adb, ['devices']);
    const found = listing.split(/\r?\n/).map((l) => l.trim().split(/\s+/)).filter((p) => p[1] === 'device').map((p) => p[0]!);
    if (found.length !== 1 || !/^[A-Za-z0-9._:-]{1,64}$/.test(found[0]!)) throw new Error(found.length ? 'more than one phone is plugged in' : 'no phone is plugged in over USB');
    const serial = found[0]!;
    const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const dir = mkdtempSync(join(tmpdir(), 'pb-enrol-'));
    try {
      for (const f of out.files) {
        const local = join(dir, f.name);
        writeFileSync(local, Buffer.from(f.base64, 'base64'), { mode: 0o600 });
        await runAdb(adb, ['-s', serial, 'push', local, `/sdcard/Download/${f.name}`]);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
    out.pushed = serial;
  } catch (e) {
    out.pushError = (e as Error).message;
  }
  return out;
}
