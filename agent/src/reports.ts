import { readFileSync, writeFileSync } from 'node:fs';
import { homedir, hostname, release, userInfo } from 'node:os';
import { join } from 'node:path';

/**
 * Bug reports and feedback. Errors are noted as they happen, cleaned of anything personal, and sent to the owner's
 * relay (relay/worker.js) only when this PC's owner has said yes. A report is built from a few known fields: logs and
 * settings are never attached.
 */
export type Kind = 'crash' | 'error' | 'bug' | 'idea';
export type Where = 'pc' | 'phone' | 'screen';
export interface Report { kind: Kind; where: Where; app: string; os: string; message: string; stack: string }
interface Saved { auto?: boolean; queue: Report[]; sent: (Report & { at: number })[]; day?: string; today?: number }
export type Send = (url: string, init: { method: 'POST'; redirect: 'error'; signal: AbortSignal; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean }>;

const QUEUE_MAX = 20, SENT_MAX = 20, PER_DAY = 10;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** the names this PC and its owner go by, which no report should carry */
export const personal = (): string[] => [homedir(), homedir().replaceAll('\\', '/'), userInfo().username, hostname()].filter((s) => s.length > 2);

/** A key, code or serial number, as against a long name like IllegalStateException or ERR_HTTP_HEADERS_SENT. */
function secretLike(run: string): boolean {
  if (/\d/.test(run)) return /[A-Za-z]/.test(run);
  if (run.length < 20 || /^[A-Z]+(?:_[A-Z]+)+$/.test(run)) return false;
  // words strung together have long humps (Illegal·State·Exception); a random code changes case every letter or two
  const humps = run.match(/[A-Z]?[a-z]+|[A-Z]+(?![a-z])/g) ?? [];
  return /[_-]/.test(run) || run.length / Math.max(1, humps.length) < 3.5;
}

/** Takes out what could identify someone or unlock something. Errs on the side of removing too much. */
export function scrub(text: string, names: string[] = personal()): string {
  // links and addresses go first: a name inside one must not break the pattern that removes the rest
  let s = text.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<email>');
  for (const n of [...names].sort((a, b) => b.length - a.length)) s = s.replace(new RegExp(escape(n), 'gi'), '<name>');
  return s
    .replace(/\b(?:https?|webcal|wss?):\/\/[^\s'"<>)]+/gi, '<link>')
    // quoted text is usually a path, a command or something typed; plain property names are kept for debugging
    .replace(/(['"`])((?:(?!\1)[^\n])*)\1/g, (m, q: string, inner: string) => (/^[A-Za-z_][A-Za-z0-9_.]{0,30}$/.test(inner) ? m : `${q}<text>${q}`))
    // folders may hold spaces (they are followed by another slash); a last name with spaces is taken up to its extension
    .replace(/(?:[A-Za-z]:|\\\\)(?:[\\/][^\\/\n:*?"<>|'`,)]*(?=[\\/]))*[\\/](?:(?:[^\s\\/:*?"<>|'`,)]+ )*?[^\s\\/:*?"<>|'`,)]+\.[A-Za-z0-9]{1,5}\b|[^\s\\/:*?"<>|'`,)]*)/g, '<path>')
    .replace(/(?<![\w<])\/(?:home|Users|data|storage|sdcard)\/[^\s'")]*/g, '<path>')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '<ip>')
    .replace(/\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b/gi, '<mac>')
    .replace(/\b(?:[0-9a-f]{1,4}:){3,7}[0-9a-f]{1,4}\b|\b(?:[0-9a-f]{1,4}:)*:(?::[0-9a-f]{1,4})+\b/gi, '<ip>')
    .replace(/Bearer\s+\S+/gi, 'Bearer <secret>')
    // keys, pairing codes and serial numbers: long runs, or shorter ones mixing digits and letters
    .replace(/\b[A-Za-z0-9_-]{8,}\b/g, (run) => (secretLike(run) ? '<secret>' : run))
}

/** Only the "at â€¦" lines, with each file reduced to its name: function and line are what help, folders are not. */
export function cleanStack(stack: string, names: string[] = personal()): string {
  return stack.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('at ')).slice(0, 12).map((l) => {
    const m = /^at (?:(.*?) \()?(.*?):(\d+)(?::\d+)?\)?$/.exec(l);
    if (!m) return scrub(l, names);
    const file = m[2]!.split(/[\\/]/).pop()!.replace(/\?.*$/, '');
    const fn = (m[1] ?? '').replace(/[^\w.$<> [\]]/g, '').slice(0, 80);
    return `at ${fn}${fn ? ' ' : ''}(${scrub(file, names).replace('<secret>', 'bundle')}:${m[3]})`;
  }).join('\n');
}

export interface ReportOptions { dir: string; url: string; app: string; names?: string[]; send?: Send; now?: () => number }

export class Reports {
  private file: string;
  private busy = false;
  private opts: ReportOptions;
  constructor(opts: ReportOptions) {
    this.opts = opts;
    this.file = join(opts.dir, 'reports.json');
  }

  private load(): Saved {
    try {
      const s = JSON.parse(readFileSync(this.file, 'utf8')) as Saved;
      return { ...s, queue: Array.isArray(s.queue) ? s.queue : [], sent: Array.isArray(s.sent) ? s.sent : [] };
    } catch { return { queue: [], sent: [] }; }
  }
  private save(s: Saved): void { writeFileSync(this.file, JSON.stringify(s), { mode: 0o600 }); }

  /** what the Settings page shows; auto is null until the owner has answered */
  view(): { configured: boolean; auto: boolean | null; waiting: number; sent: Saved['sent'] } {
    const s = this.load();
    return { configured: !!this.opts.url, auto: s.auto ?? null, waiting: s.queue.length, sent: [...s.sent].reverse() };
  }

  setAuto(auto: boolean): void {
    const s = this.load();
    this.save({ ...s, auto, queue: auto ? s.queue : [] });
    if (auto) void this.flush();
  }

  make(kind: Kind, where: Where, message: string, stack = ''): Report {
    const names = this.opts.names ?? personal();
    return { kind, where, app: this.opts.app, os: where === 'pc' ? `Windows ${release()}` : '', message: scrub(message, names).slice(0, 2000) || 'no message', stack: cleanStack(stack, names).slice(0, 4000) };
  }

  /** Notes an error for later. Synchronous, so it also works while the program is crashing; never throws. */
  add(kind: 'crash' | 'error', where: Where, message: string, stack = ''): void {
    try {
      const s = this.load();
      if (s.auto === false) return;
      const r = this.make(kind, where, message, stack);
      const same = (x: Report) => x.app === r.app && x.where === r.where && x.message === r.message && x.stack === r.stack;
      if (s.queue.length >= QUEUE_MAX || s.queue.some(same) || s.sent.some(same)) return;
      this.save({ ...s, queue: [...s.queue, r] });
    } catch { /* noting an error must never cause another */ }
  }

  private async post(r: Report): Promise<boolean> {
    const send = this.opts.send ?? (fetch as unknown as Send);
    try {
      return (await send(this.opts.url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000), headers: { 'content-type': 'application/json', 'user-agent': 'PhoneDeck' }, body: JSON.stringify(r) })).ok;
    } catch { return false; }
  }

  private record(r: Report): void {
    const s = this.load(), now = this.opts.now?.() ?? Date.now();
    const same = (x: Report) => x.message === r.message && x.stack === r.stack && x.where === r.where;
    const day = new Date(now).toISOString().slice(0, 10);
    this.save({ ...s, queue: s.queue.filter((x) => !same(x)), sent: [...s.sent, { ...r, at: now }].slice(-SENT_MAX), day, today: s.day === day ? (s.today ?? 0) + 1 : 1 });
  }

  /** Sends what is waiting, if the owner said yes. Whatever fails stays for next time. */
  async flush(): Promise<void> {
    if (this.busy || !this.opts.url) return;
    this.busy = true;
    try {
      for (;;) {
        const s = this.load(), day = new Date(this.opts.now?.() ?? Date.now()).toISOString().slice(0, 10);
        const next = s.queue[0];
        if (s.auto !== true || !next || (s.day === day && (s.today ?? 0) >= PER_DAY) || !(await this.post(next))) return;
        this.record(next);
      }
    } catch { /* the next run tries again */ } finally { this.busy = false; }
  }

  /** A report the owner wrote and chose to send: it goes now, whatever the automatic setting says. */
  async feedback(r: Report): Promise<boolean> {
    if (!this.opts.url || !(await this.post(r))) return false;
    this.record(r);
    return true;
  }
}
