import { useEffect, useState } from 'react';

/** Preferences kept on this phone only (localStorage). Nothing here is sent anywhere. */
export interface Settings {
  clock24: boolean;
  /** how the clock tile shows the time */
  clockFace: 'digital' | 'analog' | 'words';
  nightOn: boolean;
  nightStart: string; // "HH:MM"
  nightEnd: string;
  /** brightness while dimmed: 0.02 (almost black) .. 0.5 */
  nightLevel: number;
  page: string;
  /** IANA time zones for the world clock tile, e.g. "Europe/London" (max 6) */
  worldClocks: string[];
  /** move the whole panel a pixel or two every 2 minutes, so nothing sits on the same pixels for hours */
  burnShift: boolean;
  /** minutes without a touch before going back to the first page; 0 = never */
  idleHome: number;
  /** a short vibration on each touch, where the phone allows it */
  haptics: boolean;
  /** in the Phone Deck app: dim the screen when the room is dark (the phone's light sensor) */
  darkDim: boolean;
  /** game mode: the page to show while a Steam game is running ('' = stay where you are) */
  gamePage: string;
  /** minutes of play before a gentle break reminder on the game page (0 = never) */
  breakEvery: number;
  /** in the Phone Deck app: the app draws the Home page itself (smoother), when it can */
  nativeHome: boolean;
  /** extra pages in the app showing each native widget at every size, for checking them */
  sizePages: boolean;
}

// "Asia/Kolkata", or "Asia/Kolkata@Chennai" for a city that has no zone of its own
const ZONE_RE = /^[A-Za-z_]+(\/[A-Za-z0-9_+\-]+){0,2}(@[A-Za-z][A-Za-z .'\-]{0,23})?$/;
export const zoneId = (z: string) => z.split('@')[0]!;
export const zoneCity = (z: string) => z.split('@')[1] ?? (z.split('/').pop() ?? z).replace(/_/g, ' ');
export const CITY_ZONES = [
  'Asia/Kolkata@Chennai',
  'Asia/Kolkata@Mumbai',
  'Asia/Kolkata@Delhi',
  'Asia/Kolkata@Bengaluru',
  'Asia/Kolkata@Hyderabad',
  'Asia/Kolkata@Kochi',
  'Asia/Kolkata@Pune',
  'Asia/Dubai@Abu Dhabi',
  'Asia/Dubai@Sharjah',
  'Asia/Riyadh@Jeddah',
  'Asia/Riyadh@Mecca',
  'Asia/Riyadh@Medina',
  'Asia/Qatar@Doha',
  'Asia/Karachi@Lahore',
  'Asia/Karachi@Islamabad',
  'Asia/Shanghai@Beijing',
  'Asia/Shanghai@Shenzhen',
  'America/Los_Angeles@San Francisco',
  'America/Los_Angeles@Seattle',
  'America/New_York@Washington',
  'America/New_York@Boston',
  'America/New_York@Miami',
  'America/Toronto@Ottawa',
  'America/Toronto@Montreal',
  'Europe/Berlin@Munich',
  'Europe/Berlin@Frankfurt',
  'Europe/Zurich@Geneva',
];
/** A time zone this browser can actually format. */
export function validZone(z: unknown): z is string {
  if (typeof z !== 'string' || !ZONE_RE.test(z)) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: zoneId(z) }); return true; } catch { return false; }
}

const KEY = 'phonebox.settings';
/** Dimmest allowed clock: below about 0.35 the digits drop under 3:1 contrast against black and become unreadable. */
export const NIGHT_MIN = 0.3;
export const NIGHT_MAX = 0.6;
const DEFAULTS: Settings = { clock24: true, clockFace: 'digital', nightOn: false, nightStart: '00:30', nightEnd: '07:30', nightLevel: 0.35, page: 'home', worldClocks: [], burnShift: false, idleHome: 0, haptics: true, darkDim: false, gamePage: 'game', breakEvery: 0, nativeHome: true, sizePages: false };
export const IDLE_CHOICES = [0, 1, 2, 5, 10, 30];
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

function load(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>;
    return {
      clock24: typeof raw.clock24 === 'boolean' ? raw.clock24 : DEFAULTS.clock24,
      clockFace: raw.clockFace === 'analog' || raw.clockFace === 'words' ? raw.clockFace : 'digital',
      nightOn: typeof raw.nightOn === 'boolean' ? raw.nightOn : DEFAULTS.nightOn,
      nightStart: typeof raw.nightStart === 'string' && HHMM.test(raw.nightStart) ? raw.nightStart : DEFAULTS.nightStart,
      nightEnd: typeof raw.nightEnd === 'string' && HHMM.test(raw.nightEnd) ? raw.nightEnd : DEFAULTS.nightEnd,
      // an older, dimmer saved value is raised to the floor rather than thrown away
      nightLevel: typeof raw.nightLevel === 'number' && Number.isFinite(raw.nightLevel) ? Math.min(NIGHT_MAX, Math.max(NIGHT_MIN, raw.nightLevel)) : DEFAULTS.nightLevel,
      page: typeof raw.page === 'string' ? raw.page.slice(0, 12) : DEFAULTS.page,
      worldClocks: Array.isArray(raw.worldClocks) ? raw.worldClocks.filter(validZone).slice(0, 6) : DEFAULTS.worldClocks,
      burnShift: raw.burnShift === true,
      idleHome: IDLE_CHOICES.includes(raw.idleHome as number) ? (raw.idleHome as number) : 0,
      haptics: raw.haptics !== false,
      nativeHome: raw.nativeHome !== false,
      sizePages: raw.sizePages === true,
      darkDim: raw.darkDim === true,
      gamePage: typeof raw.gamePage === 'string' ? raw.gamePage.slice(0, 12) : DEFAULTS.gamePage,
      breakEvery: [0, 60, 90, 120, 180].includes(raw.breakEvery as number) ? (raw.breakEvery as number) : 0,
    };
  } catch {
    return DEFAULTS;
  }
}

export function useSettings(): [Settings, (patch: Partial<Settings>) => void] {
  const [s, setS] = useState<Settings>(load);
  useEffect(() => { localStorage.setItem(KEY, JSON.stringify(s)); }, [s]);
  return [s, (patch) => setS((cur) => ({ ...cur, ...patch }))];
}

/** Is `now` inside the [start, end) window? Handles windows that cross midnight (e.g. 22:00-06:00). */
export function inNightWindow(now: Date, start: string, end: string): boolean {
  const m = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const cur = now.getHours() * 60 + now.getMinutes();
  const a = m(start), b = m(end);
  if (a === b) return false;
  return a < b ? cur >= a && cur < b : cur >= a || cur < b;
}
