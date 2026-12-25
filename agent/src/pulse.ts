/** How long after the last phone looked the PC keeps measuring. */
export const REST_AFTER_MS = 60_000;

interface Job { busy: boolean; missed: boolean; run: () => void }

/**
 * Runs the regular readings of this PC, and rests while nobody looks: most of them start a small Windows program, which
 * is wasted (and drains a laptop) when no phone is connected. `asked()` is called each time a phone or page asks for the
 * figures; the first one after a rest takes every missed reading straight away. A reading that is still running is never
 * started a second time.
 */
export class Pulse {
  private readonly now: () => number;
  private readonly restAfterMs: number;
  private readonly jobs = new Set<Job>();
  private last: number;

  constructor(o: { now?: () => number; restAfterMs?: number } = {}) {
    this.now = o.now ?? Date.now;
    this.restAfterMs = o.restAfterMs ?? REST_AFTER_MS;
    this.last = this.now();
  }

  resting(): boolean { return this.now() - this.last > this.restAfterMs; }

  asked(): void {
    const rested = this.resting();
    this.last = this.now();
    if (rested) for (const j of this.jobs) if (j.missed) j.run();
  }

  /** Runs `fn` now and every `ms`. `always`: also while resting, for readings that cost nothing. Returns how to stop it. */
  every(ms: number, fn: () => Promise<void>, always = false): () => void {
    const job: Job = {
      busy: false,
      missed: false,
      run: () => {
        if (job.busy) return;
        job.busy = true;
        job.missed = false;
        void fn().catch(() => {}).finally(() => { job.busy = false; });
      },
    };
    this.jobs.add(job);
    job.run();
    const t = setInterval(() => { if (!always && this.resting()) job.missed = true; else job.run(); }, ms);
    t.unref(); // never keeps the process alive on its own
    return () => { clearInterval(t); this.jobs.delete(job); };
  }
}
