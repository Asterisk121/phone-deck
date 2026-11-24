import os from 'node:os';

export interface Metrics {
  cpuPercent: number;
  memUsedPercent: number;
  uptimeSec: number;
  /** load per logical core, 0-100 */
  cores?: number[];
}

let prev = os.cpus();

export function snapshot(): Metrics {
  const cur = os.cpus();
  let idle = 0;
  let total = 0;
  const cores: number[] = [];
  const sum = (t: { user: number; nice: number; sys: number; irq: number; idle: number }) =>
    t.user + t.nice + t.sys + t.irq + t.idle;
  cur.forEach((c, i) => {
    const p = prev[i]!;
    const di = c.times.idle - p.times.idle;
    const dt = sum(c.times) - sum(p.times);
    idle += di;
    total += dt;
    cores.push(dt > 0 ? Math.round((1 - di / dt) * 100) : 0);
  });
  prev = cur;
  return {
    cpuPercent: total > 0 ? Math.round((1 - idle / total) * 100) : 0,
    memUsedPercent: Math.round((1 - os.freemem() / os.totalmem()) * 100),
    uptimeSec: Math.round(os.uptime()),
    cores,
  };
}
