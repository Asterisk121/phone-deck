/**
 * A small iCalendar (.ics) reader for the calendar widget. It keeps ONLY the title and the times:
 * locations, descriptions, attendees, links and conference URLs are never read into memory.
 *
 * Supported: all-day, UTC, floating and TZID times (IANA names); DAILY / WEEKLY(+BYDAY) / MONTHLY /
 * YEARLY recurrence with INTERVAL, COUNT, UNTIL and EXDATE. Not supported: edited single instances
 * of a series (RECURRENCE-ID), BYSETPOS and other rare rules, and non-IANA time zone names (those
 * fall back to this machine's local time).
 */

export interface CalendarEvent { title: string; start: string; end: string | null; allDay: boolean }

interface RawProp { params: Record<string, string>; value: string }
interface RawEvent { props: Map<string, RawProp[]> }

const DAY = 86_400_000;
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

function unfold(text: string): string[] {
  return text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
}

function parseLine(line: string): { name: string; params: Record<string, string>; value: string } | null {
  const colon = line.indexOf(':');
  if (colon <= 0) return null;
  const [name, ...rest] = line.slice(0, colon).split(';');
  const params: Record<string, string> = {};
  for (const r of rest) {
    const eq = r.indexOf('=');
    if (eq > 0) params[r.slice(0, eq).toUpperCase()] = r.slice(eq + 1).replace(/^"|"$/g, '');
  }
  return { name: name!.toUpperCase(), params, value: line.slice(colon + 1) };
}

/** Only the properties we use are kept; everything else is dropped on the floor. */
const KEEP = new Set(['SUMMARY', 'DTSTART', 'DTEND', 'DURATION', 'RRULE', 'EXDATE', 'STATUS', 'RECURRENCE-ID']);

function events(text: string): RawEvent[] {
  const out: RawEvent[] = [];
  let cur: RawEvent | null = null;
  for (const line of unfold(text)) {
    if (line === 'BEGIN:VEVENT') { cur = { props: new Map() }; continue; }
    if (line === 'END:VEVENT') { if (cur) out.push(cur); cur = null; continue; }
    if (!cur) continue;
    const p = parseLine(line);
    if (!p || !KEEP.has(p.name)) continue;
    const list = cur.props.get(p.name) ?? [];
    list.push({ params: p.params, value: p.value });
    cur.props.set(p.name, list);
  }
  return out;
}

const unescapeText = (s: string) =>
  s.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80);

// ---- time zones ---------------------------------------------------------------------------------
function tzOffsetMs(utcMs: number, tz: string): number {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  });
  const p: Record<string, number> = {};
  for (const x of f.formatToParts(new Date(utcMs))) if (x.type !== 'literal') p[x.type] = Number(x.value);
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!) - Math.floor(utcMs / 1000) * 1000;
}

/** Wall-clock time in an IANA zone -> UTC milliseconds (DST-aware). Unknown zone -> machine local time. */
export function zonedToUtc(y: number, mo: number, d: number, h: number, mi: number, s: number, tz: string | null): number {
  if (tz) {
    try {
      const guess = Date.UTC(y, mo, d, h, mi, s);
      const first = guess - tzOffsetMs(guess, tz);
      return guess - tzOffsetMs(first, tz);
    } catch { /* unknown zone name: fall through to local time */ }
  }
  return new Date(y, mo, d, h, mi, s).getTime();
}

interface When { allDay: boolean; utcMs: number; tz: string | null; y: number; mo: number; d: number; h: number; mi: number; s: number }

function parseWhen(p: RawProp): When | null {
  const v = p.value.trim();
  let m = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (m) {
    const y = +m[1]!, mo = +m[2]! - 1, d = +m[3]!;
    return { allDay: true, utcMs: new Date(y, mo, d).getTime(), tz: null, y, mo, d, h: 0, mi: 0, s: 0 };
  }
  m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(v);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = [+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!];
  if (m[7] === 'Z') return { allDay: false, utcMs: Date.UTC(y, mo, d, h, mi, s), tz: 'UTC', y, mo, d, h, mi, s };
  const tz = p.params['TZID'] ?? null;
  return { allDay: false, utcMs: zonedToUtc(y, mo, d, h, mi, s, tz), tz, y, mo, d, h, mi, s };
}

function parseDurationMs(v: string): number | null {
  const m = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
  if (!m) return null;
  return ((+(m[1] ?? 0) * 7 + +(m[2] ?? 0)) * 86400 + +(m[3] ?? 0) * 3600 + +(m[4] ?? 0) * 60 + +(m[5] ?? 0)) * 1000;
}

// ---- recurrence -------------------------------------------------------------------------------------
interface Rule { freq: string; interval: number; count: number | null; until: number | null; byday: number[]; bymonthday: number | null }

function parseRule(v: string): Rule | null {
  const kv: Record<string, string> = {};
  for (const part of v.split(';')) { const [k, val] = part.split('='); if (k && val) kv[k.toUpperCase()] = val; }
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(kv.FREQ ?? '')) return null;
  const until = kv.UNTIL ? parseWhen({ params: {}, value: kv.UNTIL.length === 8 ? kv.UNTIL : kv.UNTIL }) : null;
  return {
    freq: kv.FREQ!,
    interval: Math.max(1, Number(kv.INTERVAL ?? 1) || 1),
    count: kv.COUNT ? Number(kv.COUNT) : null,
    until: until ? (until.allDay ? until.utcMs + DAY : until.utcMs) : null,
    byday: (kv.BYDAY ?? '').split(',').map((d) => WEEKDAYS.indexOf(d.slice(-2))).filter((i) => i >= 0),
    bymonthday: kv.BYMONTHDAY && /^\d+$/.test(kv.BYMONTHDAY) ? Number(kv.BYMONTHDAY) : null,
  };
}

/** Start times (UTC ms) of the occurrences that begin before `windowEnd`. */
function occurrences(start: When, rule: Rule | null, exdates: Set<number>, windowEnd: number): number[] {
  const make = (y: number, mo: number, d: number) =>
    start.allDay ? new Date(y, mo, d).getTime() : zonedToUtc(y, mo, d, start.h, start.mi, start.s, start.tz === 'UTC' ? 'UTC' : start.tz);
  if (!rule) return [start.utcMs];
  const out: number[] = [];
  let counted = 0;
  const base = Date.UTC(start.y, start.mo, start.d);
  const baseWeekStart = base - new Date(base).getUTCDay() * DAY;
  // walk calendar days from the first occurrence; cap the work so a bad rule cannot spin
  for (let i = 0; i < 4000; i++) {
    const day = new Date(base + i * DAY);
    const y = day.getUTCFullYear(), mo = day.getUTCMonth(), d = day.getUTCDate(), wd = day.getUTCDay();
    let hit = false;
    if (rule.freq === 'DAILY') hit = i % rule.interval === 0;
    else if (rule.freq === 'WEEKLY') {
      const weeks = Math.floor((base + i * DAY - baseWeekStart) / (7 * DAY));
      const days = rule.byday.length ? rule.byday : [new Date(base).getUTCDay()];
      hit = weeks % rule.interval === 0 && days.includes(wd);
    } else if (rule.freq === 'MONTHLY') {
      const months = (y - start.y) * 12 + (mo - start.mo);
      hit = months >= 0 && months % rule.interval === 0 && d === (rule.bymonthday ?? start.d);
    } else {
      hit = mo === start.mo && d === start.d && (y - start.y) % rule.interval === 0;
    }
    if (!hit) continue;
    const t = make(y, mo, d);
    if (t < start.utcMs) continue;
    if (rule.until !== null && t > rule.until) break;
    if (t >= windowEnd) break;
    counted++;
    if (rule.count !== null && counted > rule.count) break;
    if (!exdates.has(t)) out.push(t);
  }
  return out;
}

/** Upcoming events in [now, now + days), soonest first. */
export function upcomingEvents(text: string, now: number, days = 7, max = 5): CalendarEvent[] {
  const windowEnd = now + days * DAY;
  const found: (CalendarEvent & { ms: number })[] = [];
  for (const ev of events(text)) {
    const status = ev.props.get('STATUS')?.[0]?.value.trim().toUpperCase();
    if (status === 'CANCELLED' || ev.props.has('RECURRENCE-ID')) continue;
    const s = ev.props.get('DTSTART')?.[0];
    const start = s && parseWhen(s);
    if (!start) continue;
    const title = unescapeText(ev.props.get('SUMMARY')?.[0]?.value ?? '') || '(no title)';
    let length: number | null = null;
    const e = ev.props.get('DTEND')?.[0];
    const end = e && parseWhen(e);
    if (end) length = end.utcMs - start.utcMs;
    else if (ev.props.get('DURATION')?.[0]) length = parseDurationMs(ev.props.get('DURATION')![0]!.value);
    if (length === null) length = start.allDay ? DAY : 0;
    const rrule = ev.props.get('RRULE')?.[0];
    const rule = rrule ? parseRule(rrule.value) : null;
    const exdates = new Set<number>();
    for (const x of ev.props.get('EXDATE') ?? []) {
      for (const v of x.value.split(',')) {
        const w = parseWhen({ params: x.params, value: v });
        if (w) exdates.add(w.utcMs);
      }
    }
    for (const t of occurrences(start, rule, exdates, windowEnd)) {
      if (t + length <= now && !(length === 0 && t >= now)) continue; // already over
      if (t >= windowEnd) continue;
      found.push({ title, start: new Date(t).toISOString(), end: length ? new Date(t + length).toISOString() : null, allDay: start.allDay, ms: t });
    }
  }
  found.sort((a, b) => a.ms - b.ms);
  return found.slice(0, max).map(({ ms: _ms, ...e }) => e);
}
