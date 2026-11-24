import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/**
 * Sign-in for the settings page without pasting the admin key.
 *  1. A local command (holding the admin key) asks for a ONE-TIME CODE, valid for 60 seconds.
 *  2. It opens the browser at  /settings.html#code=...  (a URL fragment is never sent to the server,
 *     never logged and never put in a Referer header).
 *  3. The page swaps the code for a short-lived session token and removes the code from the address bar.
 * Codes and tokens are random, stored only as hashes, kept in memory, and die with the agent.
 */
export class SettingsSessions {
  private readonly codes = new Map<string, number>(); // sha(code) -> expiry
  private readonly sessions = new Map<string, { created: number; last: number }>(); // sha(token) -> times
  private readonly now: () => number;
  private readonly codeMs: number;
  private readonly idleMs: number;
  private readonly maxMs: number;
  private readonly handoffFile: string | null;

  constructor(o: { now?: () => number; codeMs?: number; idleMs?: number; maxMs?: number; handoffFile?: string } = {}) {
    this.now = o.now ?? Date.now;
    this.codeMs = o.codeMs ?? 60_000;
    this.idleMs = o.idleMs ?? 30 * 60_000;
    this.maxMs = o.maxMs ?? 8 * 3_600_000;
    this.handoffFile = o.handoffFile ?? null;
    this.loadHandoff();
  }

  /**
   * Just before a deliberate restart, remember the live sessions for 60 seconds so the Settings page
   * is not signed out by the restart it asked for. Only hashes are written, never a token, so the file
   * cannot be used to sign in; the new process reads it once and deletes it.
   */
  saveHandoff(): void {
    if (!this.handoffFile) return;
    this.sweep();
    const t = this.now();
    const list = [...this.sessions].map(([h, s]) => ({ h, created: s.created }));
    writeFileSync(this.handoffFile, JSON.stringify({ expires: t + 60_000, sessions: list }), { mode: 0o600 });
  }

  private loadHandoff(): void {
    if (!this.handoffFile || !existsSync(this.handoffFile)) return;
    try {
      const j = JSON.parse(readFileSync(this.handoffFile, 'utf8')) as { expires: number; sessions: { h: string; created: number }[] };
      const t = this.now();
      if (typeof j.expires === 'number' && t <= j.expires && Array.isArray(j.sessions)) {
        for (const s of j.sessions.slice(0, 20)) {
          if (typeof s.h === 'string' && /^[0-9a-f]{64}$/.test(s.h) && typeof s.created === 'number') this.sessions.set(s.h, { created: s.created, last: t });
        }
      }
    } catch { /* unreadable: start with no sessions */ }
    rmSync(this.handoffFile, { force: true }); // one use
  }

  issueCode(): { code: string; expiresInMs: number } {
    this.sweep();
    const code = randomBytes(16).toString('base64url');
    this.codes.set(sha(code), this.now() + this.codeMs);
    return { code, expiresInMs: this.codeMs };
  }

  /** Single use: the code is gone whether or not it worked. */
  exchange(code: unknown): string | null {
    if (typeof code !== 'string' || code.length > 100) return null;
    const key = sha(code);
    const exp = this.codes.get(key);
    this.codes.delete(key);
    if (exp === undefined || this.now() > exp) return null;
    const token = randomBytes(32).toString('base64url');
    const t = this.now();
    this.sessions.set(sha(token), { created: t, last: t });
    return token;
  }

  /** True for a live session; each use extends it (up to the overall limit). */
  authenticate(token: string): boolean {
    const key = sha(token);
    const s = this.sessions.get(key);
    if (!s) return false;
    const t = this.now();
    if (t - s.last > this.idleMs || t - s.created > this.maxMs) { this.sessions.delete(key); return false; }
    s.last = t;
    return true;
  }

  revokeAll(): void { this.sessions.clear(); this.codes.clear(); }

  private sweep() {
    const t = this.now();
    for (const [k, exp] of this.codes) if (t > exp) this.codes.delete(k);
    for (const [k, s] of this.sessions) if (t - s.last > this.idleMs || t - s.created > this.maxMs) this.sessions.delete(k);
  }
}
