import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

export interface AuditEntry { ts: string; actor: string; action: string; detail: string; prev: string; hash: string }

const GENESIS = '0'.repeat(64);

function digest(prev: string, ts: string, actor: string, action: string, detail: string): string {
  return createHash('sha256').update([prev, ts, actor, action, detail].join('\u0000')).digest('hex');
}

/** Append-only JSONL log. Each entry hashes the previous one, so edits or deletions are detectable. */
export class AuditLog {
  private last = GENESIS;
  private readonly path: string;
  constructor(path: string) {
    this.path = path;
    if (existsSync(path)) {
      const lines = readFileSync(path, 'utf8').split('\n').filter(Boolean);
      if (lines.length) this.last = (JSON.parse(lines[lines.length - 1]!) as AuditEntry).hash;
    }
  }
  record(actor: string, action: string, detail = ''): void {
    const ts = new Date().toISOString();
    const hash = digest(this.last, ts, actor, action, detail);
    const entry: AuditEntry = { ts, actor, action, detail, prev: this.last, hash };
    appendFileSync(this.path, JSON.stringify(entry) + '\n', { mode: 0o600 });
    this.last = hash;
  }
  static verify(path: string): { ok: boolean; entries: number; badLine?: number } {
    if (!existsSync(path)) return { ok: true, entries: 0 };
    const lines = readFileSync(path, 'utf8').split('\n').filter(Boolean);
    let prev = GENESIS;
    for (let i = 0; i < lines.length; i++) {
      let e: AuditEntry;
      try {
        e = JSON.parse(lines[i]!) as AuditEntry;
      } catch {
        return { ok: false, entries: lines.length, badLine: i + 1 };
      }
      if (e.prev !== prev || e.hash !== digest(prev, e.ts, e.actor, e.action, e.detail)) {
        return { ok: false, entries: lines.length, badLine: i + 1 };
      }
      prev = e.hash;
    }
    return { ok: true, entries: lines.length };
  }
  static tail(path: string, n: number): AuditEntry[] {
    if (!existsSync(path)) return [];
    return readFileSync(path, 'utf8').split('\n').filter(Boolean).slice(-n).map((l) => JSON.parse(l) as AuditEntry);
  }
}
