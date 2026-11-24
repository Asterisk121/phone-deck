import { randomBytes } from 'node:crypto';

export interface ShortcutDef {
  id: string;
  label: string;
  /** Executable and FIXED arguments. Clients only ever send the id; they cannot influence argv. */
  file: string;
  args?: string[];
  /** 'confirm' shortcuts need a second, hold-to-confirm request within a few seconds. */
  danger: 'safe' | 'confirm';
  /** Only shortcuts that opt in can ever be triggered by a webhook-driven rule. */
  webhookSafe?: boolean;
}

export type Runner = (file: string, args: string[]) => Promise<void>;
export type ExecResult = 'ran' | 'needs-confirm' | 'unknown' | 'bad-confirm';

export class Shortcuts {
  private defs = new Map<string, ShortcutDef>();
  private challenges = new Map<string, { id: string; exp: number }>();

  private readonly run: Runner;
  private readonly confirmMs: number;

  constructor(defs: ShortcutDef[], run: Runner, confirmMs = 5000) {
    this.run = run;
    this.confirmMs = confirmMs;
    for (const d of defs) {
      if (!/^[a-z0-9-]{1,32}$/.test(d.id)) throw new Error(`bad shortcut id: ${d.id}`);
      if (d.danger === 'confirm' && d.webhookSafe) throw new Error(`${d.id}: confirm shortcuts cannot be webhookSafe`);
      this.defs.set(d.id, d);
    }
  }
  list() { return [...this.defs.values()].map(({ id, label, danger }) => ({ id, label, danger })); }
  get(id: string) { return this.defs.get(id); }

  /** Step 1 for dangerous shortcuts: returns a short-lived, single-use challenge. */
  challenge(id: string, now = Date.now()): string | null {
    const d = this.defs.get(id);
    if (!d || d.danger !== 'confirm') return null;
    const token = randomBytes(16).toString('base64url');
    this.challenges.set(token, { id, exp: now + this.confirmMs });
    return token;
  }

  async execute(id: string, confirm?: string, now = Date.now()): Promise<ExecResult> {
    const d = this.defs.get(id);
    if (!d) return 'unknown';
    if (d.danger === 'confirm') {
      if (!confirm) return 'needs-confirm';
      const c = this.challenges.get(confirm);
      this.challenges.delete(confirm); // single use
      if (!c || c.id !== id || now > c.exp) return 'bad-confirm';
    }
    await this.run(d.file, d.args ?? []); // execFile semantics: no shell
    return 'ran';
  }
}
