// The agent validates everything again before writing, so these types are deliberately loose.
export type Cfg = Record<string, any>;
interface Change { area: string; text: string; danger: boolean }
export interface Meta { supervised: boolean; path: string; backups: { name: string; at: string }[]; existed: boolean }
export interface Check { errors: string[]; warnings: string[]; changes: Change[]; dangerous: boolean }
export interface Pending { kind: 'save' | 'restore'; name?: string; changes: Change[]; dangerous: boolean }
export interface Notice { msg: string; undo?: () => void }
export interface Ask { title: string; body: string; label: string; run: () => Promise<void> }

/** Sets (or, for undefined / empty text, removes) one value inside a copy of the config. */
export function setIn(obj: Cfg, path: string, value: unknown): Cfg {
  const next = structuredClone(obj);
  const keys = path.split('.');
  let cur: Cfg = next;
  for (const k of keys.slice(0, -1)) {
    if (!cur[k] || typeof cur[k] !== 'object') cur[k] = {};
    cur = cur[k];
  }
  const last = keys[keys.length - 1]!;
  if (value === undefined || value === '') delete cur[last];
  else cur[last] = value;
  return next;
}
export const tidy = (o: Cfg): Cfg => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)));

/** Times are stored in UTC; people read them in their own clock. */
export const local = (s: unknown, seconds = false) => {
  const d = new Date(String(s));
  return Number.isNaN(+d) ? String(s ?? '') : d.toLocaleString([], { dateStyle: 'medium', timeStyle: seconds ? 'medium' : 'short' });
};
export const localDay = (s: unknown) => {
  const d = new Date(String(s));
  return Number.isNaN(+d) ? String(s ?? '').slice(0, 10) : d.toLocaleDateString([], { dateStyle: 'medium' });
};
export const ago = (sec: number) => (sec < 45 ? 'just now' : sec < 3600 ? `${Math.round(sec / 60)} min ago` : sec < 86400 ? `${Math.round(sec / 3600)} h ago` : `${Math.round(sec / 86400)} days ago`);

/** A shortcut id from a name: "Google Chrome" -> "google-chrome", kept unique. */
export function makeId(name: string, taken: string[]): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 28) || 'shortcut';
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base.slice(0, 28)}-${n}`;
  return id;
}

export type SectionProps = { d: Cfg; set: (path: string, value: unknown) => void };

/** The addresses a phone on the home network can use, apart from virtual adapters and VPNs; all of them if nothing else is left. */
export function splitAddresses(all: { name: string; url: string }[]) {
  const apart = (x: { name: string }) => /^vEthernet|virtualbox|vmware|docker|wsl|tailscale|zerotier|vpn/i.test(x.name);
  const home = all.filter((x) => !apart(x));
  return home.length ? { home, other: all.filter(apart) } : { home: all, other: [] };
}
