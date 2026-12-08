import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type Role = 'admin' | 'device' | 'webhook';
export interface Credential { id: string; name: string; role: Exclude<Role, 'admin'>; hash: string; createdAt: string }
export interface Principal { role: Role; id: string }

const sha = (s: string) => createHash('sha256').update(s).digest();

/** Constant-time comparison of two secrets (compared as fixed-length digests). */
export function secretsEqual(a: string, b: string): boolean {
  return timingSafeEqual(sha(a), sha(b));
}

/**
 * Bearer header ONLY. Query-string and cookie credentials are deliberately unsupported:
 * URLs leak into logs, history and referrers.
 */
export function bearer(header: string | undefined): string | null {
  if (!header) return null;
  const m = /^Bearer ([A-Za-z0-9_-]{20,200})$/.exec(header);
  return m ? m[1]! : null;
}

export class Credentials {
  private adminSecret: string;
  private creds: Credential[] = [];
  private readonly file: string;

  constructor(dir: string) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const keyFile = join(dir, 'admin.key');
    if (!existsSync(keyFile)) {
      writeFileSync(keyFile, randomBytes(32).toString('base64url'), { mode: 0o600 });
    }
    try { chmodSync(keyFile, 0o600); } catch { /* best effort on Windows: keep the data dir under a user-only ACL */ }
    this.adminSecret = readFileSync(keyFile, 'utf8').trim();
    this.file = join(dir, 'credentials.json');
    if (existsSync(this.file)) this.creds = JSON.parse(readFileSync(this.file, 'utf8')) as Credential[];
  }

  /** Secrets are stored only as SHA-256 hashes; the plaintext is shown once, at creation. */
  create(role: Credential['role'], name: string): { credential: Credential; secret: string } {
    const secret = randomBytes(32).toString('base64url');
    const credential: Credential = {
      id: randomBytes(6).toString('hex'), name: name.slice(0, 64), role,
      hash: sha(secret).toString('hex'), createdAt: new Date().toISOString(),
    };
    this.creds.push(credential);
    this.persist();
    return { credential, secret };
  }

  revoke(id: string): boolean {
    const before = this.creds.length;
    this.creds = this.creds.filter((c) => c.id !== id);
    this.persist();
    return this.creds.length !== before;
  }

  list(): Omit<Credential, 'hash'>[] {
    return this.creds.map(({ hash: _hash, ...rest }) => rest);
  }

  authenticate(token: string): Principal | null {
    if (secretsEqual(token, this.adminSecret)) return { role: 'admin', id: 'admin' };
    const digest = sha(token);
    let found: Credential | undefined;
    for (const c of this.creds) {
      // no early exit: timing does not reveal which entry matched
      if (timingSafeEqual(digest, Buffer.from(c.hash, 'hex'))) found = c;
    }
    return found ? { role: found.role, id: found.id } : null;
  }

  private persist(): void {
    writeFileSync(this.file, JSON.stringify(this.creds, null, 2), { mode: 0o600 });
  }
}

/** Global failure limiter. All clients arrive over loopback, so it keys on time only. */
export class FailureLimiter {
  private fails: number[] = [];
  private lockedUntil = 0;
  /** Digests of the wrong keys already counted, newest last. */
  private readonly tried = new Set<string>();
  private readonly max: number;
  private readonly windowMs: number;
  private readonly lockMs: number;
  constructor(max = 8, windowMs = 60_000, lockMs = 60_000) {
    this.max = max;
    this.windowMs = windowMs;
    this.lockMs = lockMs;
  }
  locked(now = Date.now()): boolean { return now < this.lockedUntil; }
  /**
   * `guess` is the key that was wrong. The same one again tells whoever sent it nothing new, so it counts once:
   * a stale browser tab repeating its old key must not lock the paired phones out.
   */
  fail(now = Date.now(), guess?: string): void {
    if (guess !== undefined) {
      const digest = sha(guess).toString('hex');
      if (this.tried.has(digest)) return;
      this.tried.add(digest);
      if (this.tried.size > 64) this.tried.delete(this.tried.values().next().value!);
    }
    this.fails = this.fails.filter((t) => now - t < this.windowMs);
    this.fails.push(now);
    if (this.fails.length >= this.max) { this.lockedUntil = now + this.lockMs; this.fails = []; }
  }
}
