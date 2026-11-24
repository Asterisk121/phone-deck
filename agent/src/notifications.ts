import { randomBytes } from 'node:crypto';

/**
 * Short messages pushed in by an outside service (with a webhook key) and shown on the panel.
 * Everything is plain text, capped, and kept in memory only: a restart clears them. The phone may dismiss
 * a message but can never create one; only the admin key or a webhook key can.
 */
export type NoticeLevel = 'info' | 'warn' | 'crit';
export interface Notice { id: string; at: number; title: string; body: string; level: NoticeLevel }

const CTRL = /[\u0000-\u001f\u007f]/g;
const clip = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(CTRL, ' ').trim().slice(0, max) : '');

export type AddResult = { ok: true; notice: Notice } | { ok: false; reason: 'bad-request' | 'rate-limited' };

export class Notifications {
  private items: Notice[] = [];
  private times: number[] = [];

  private readonly now: () => number;
  private readonly max: number;
  private readonly maxAgeMs: number;

  constructor(now: () => number = Date.now, max = 20, maxAgeMs = 24 * 3_600_000) {
    this.now = now;
    this.max = max;
    this.maxAgeMs = maxAgeMs;
  }

  add(input: { title?: unknown; body?: unknown; level?: unknown }): AddResult {
    const title = clip(input.title, 60);
    const body = clip(input.body, 200);
    const level = input.level === undefined ? 'info' : input.level;
    if (!title || (level !== 'info' && level !== 'warn' && level !== 'crit')) return { ok: false, reason: 'bad-request' };
    const t = this.now();
    while (this.times.length && t - this.times[0]! > 60_000) this.times.shift();
    if (this.times.length >= 30) return { ok: false, reason: 'rate-limited' };
    this.times.push(t);
    const notice: Notice = { id: randomBytes(5).toString('hex'), at: t, title, body, level };
    this.items.unshift(notice);
    this.items.length = Math.min(this.items.length, this.max);
    return { ok: true, notice };
  }

  /** Newest first; anything older than a day is gone. */
  list(): Notice[] {
    const t = this.now();
    this.items = this.items.filter((n) => t - n.at <= this.maxAgeMs);
    return this.items.map((n) => ({ ...n }));
  }

  dismiss(id: unknown): boolean {
    if (typeof id !== 'string') return false;
    const before = this.items.length;
    this.items = this.items.filter((n) => n.id !== id);
    return this.items.length < before;
  }

  clear(): number {
    const n = this.items.length;
    this.items = [];
    return n;
  }
}
