import type { Shortcuts } from './shortcuts.ts';

export interface Rule { when: { key: string; equals: string }; run: string; cooldownMs?: number }

/**
 * Rules react to pushed values. They may only run shortcuts marked webhookSafe, and each
 * rule has a cooldown, so a leaked webhook key cannot chain into dangerous actions.
 */
export class RuleEngine {
  private lastRun = new Map<number, number>();

  private readonly rules: Rule[];
  private readonly shortcuts: Shortcuts;
  private readonly audit: (action: string, detail: string) => void;

  constructor(rules: Rule[], shortcuts: Shortcuts, audit: (action: string, detail: string) => void) {
    this.rules = rules;
    this.shortcuts = shortcuts;
    this.audit = audit;
  }

  async onValue(key: string, value: string, now = Date.now()): Promise<string[]> {
    const fired: string[] = [];
    for (let i = 0; i < this.rules.length; i++) {
      const r = this.rules[i]!;
      if (r.when.key !== key || r.when.equals !== value) continue;
      const def = this.shortcuts.get(r.run);
      if (!def || !def.webhookSafe) { this.audit('rule.blocked', `${r.run} is not webhookSafe`); continue; }
      if (now - (this.lastRun.get(i) ?? 0) < (r.cooldownMs ?? 10_000)) continue;
      this.lastRun.set(i, now);
      await this.shortcuts.execute(r.run);
      this.audit('rule.fired', `${key}=${value} -> ${r.run}`);
      fired.push(r.run);
    }
    return fired;
  }
}
