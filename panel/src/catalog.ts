/**
 * Every widget the phone can show, with no React in it, so both the phone panel and the Settings page's layout
 * editor can use it. The panel decides what a widget draws; this file says what it is called, where it starts
 * and which options it has.
 */
/** Pages belong to the owner: up to eight, in any order, with or without a name. A phone nobody has arranged starts with these five. */
export type PageId = string;
export const DEFAULT_PAGES: PageId[] = ['home', 'system', 'info', 'tools', 'devices'];
export const MAX_PAGES = 8;

/** s = one column, n = narrow (one column, two rows), w = wide (two columns), l = wide and two rows, f = the whole width (every column; in landscape the whole row), x = the whole width and two rows (in landscape the whole screen) */
export type Size = 't' | 's' | 'n' | 'w' | 'l' | 'f' | 'x';
export const SIZE_NAMES: Record<Size, string> = { t: 'Tiny', s: 'Small', n: 'Narrow', w: 'Wide', l: 'Large', f: 'Full width', x: 'Full screen' };

export type OptionValue = string | number | boolean;
export interface OptionDef {
  key: string;
  label: string;
  kind: 'choice' | 'number' | 'text' | 'date';
  choices?: [string, string][];
  min?: number;
  max?: number;
  help?: string;
}

export interface WidgetMeta {
  id: string;
  title: string;
  blurb: string;
  page: PageId;
  size: Size;
  options?: OptionDef[];
  /** where to turn on the data this widget needs (the Settings section), or null when it always works */
  needs?: { tab: string; text: string; test: (cfg: Cfg) => boolean };
  /** starts hidden, so a new widget never crowds a page someone already arranged; add it from Add widget */
  optional?: boolean;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Cfg = Record<string, any>;

const rows = (max = 12): OptionDef => ({ key: 'rows', label: 'Rows to show', kind: 'number', min: 1, max, help: 'Leave empty to fill the tile.' });

/** What a Smart Stack can hold: widgets that only show something, so taking turns never loses a running timer or typed text. */
export const STACKABLE: [string, string][] = [['cpu', 'CPU'], ['memory', 'Memory'], ['drive', 'Fullest drive'], ['gpu', 'GPU'], ['network', 'Network'], ['uptime', 'Uptime'], ['gauge', 'Big gauge'], ['stat', 'Stat with chart'], ['weather', 'Weather'], ['forecast', 'Forecast'], ['sun', 'Sun'], ['moon', 'Moon'], ['air', 'Air quality'], ['prayer', 'Prayer times'], ['events', 'Next up'], ['month', 'Month'], ['countdown', 'Countdown'], ['progress', 'Time progress']];

export const WIDGETS: WidgetMeta[] = [
  // Home
  { id: 'clock', title: 'Clock', blurb: 'Time, date and the Day Dial', page: 'home', size: 'l', options: [{ key: 'face', label: 'Face', kind: 'choice', choices: [['', 'Same as every clock'], ['digital', 'Digital'], ['analog', 'Analog'], ['words', 'Words']] }] },
  { id: 'cpu', title: 'CPU', blurb: 'Processor load', page: 'home', size: 's' },
  { id: 'memory', title: 'Memory', blurb: 'Memory in use', page: 'home', size: 's' },
  { id: 'battery', title: 'PC battery', blurb: 'Laptop charge', page: 'home', size: 's', needs: { tab: 'stats', text: 'Turn on Battery under Widgets (laptops only)', test: (c) => c.stats?.battery !== false } },
  { id: 'drive', title: 'Fullest drive', blurb: 'The drive closest to full', page: 'home', size: 's', needs: { tab: 'stats', text: 'Turn on Disk usage under Widgets', test: (c) => c.stats?.disks !== false } },
  { id: 'shortcuts', title: 'Shortcuts', blurb: 'Your buttons', page: 'home', size: 'w' },
  { id: 'media', title: 'Media & volume', blurb: 'Play, skip, volume keys', page: 'home', size: 'w', needs: { tab: 'controls', text: 'Turn on Media buttons under PC actions', test: (c) => !!c.controls?.media } },
  { id: 'weather', title: 'Weather', blurb: 'Now and today’s range', page: 'home', size: 's', needs: { tab: 'feeds', text: 'Add a location under Online widgets', test: (c) => !!c.feeds?.weather } },
  { id: 'prayer', title: 'Prayer times', blurb: 'Next prayer and countdown', page: 'home', size: 's', needs: { tab: 'feeds', text: 'Turn on Prayer times under Online widgets', test: (c) => !!c.feeds?.prayer } },
  { id: 'events', title: 'Next up', blurb: 'Calendar events', page: 'home', size: 'w', options: [rows(6)], needs: { tab: 'feeds', text: 'Add a calendar link under Online widgets', test: (c) => !!c.feeds?.calendar } },
  { id: 'world', title: 'World clocks', blurb: 'Cities chosen on the phone', page: 'home', size: 'w', options: [rows(6)] },
  { id: 'pushed', title: 'Pushed values', blurb: 'What your webhooks send', page: 'home', size: 'w', options: [rows()] },
  // System
  { id: 'cores', title: 'CPU cores', blurb: 'Average and busiest core', page: 'system', size: 'w' },
  { id: 'trends', title: 'Trends', blurb: 'CPU, memory and network over time', page: 'system', size: 'w' },
  { id: 'gpu', title: 'GPU', blurb: 'Load, temperature, memory', page: 'system', size: 'w', needs: { tab: 'stats', text: 'Turn on GPU under Widgets (NVIDIA only)', test: (c) => c.stats?.gpu !== false } },
  { id: 'wifi', title: 'Wi-Fi', blurb: 'This PC’s signal', page: 'system', size: 's', needs: { tab: 'stats', text: 'Turn on Wi-Fi signal under Widgets', test: (c) => c.stats?.wifi !== false } },
  { id: 'uptime', title: 'Uptime', blurb: 'Time since boot', page: 'system', size: 's' },
  { id: 'network', title: 'Network', blurb: 'Download and upload speed', page: 'system', size: 's', needs: { tab: 'stats', text: 'Turn on Network speed under Widgets', test: (c) => c.stats?.network !== false } },
  { id: 'phone-battery', title: 'Phone battery', blurb: 'This phone’s own charge', page: 'system', size: 's' },
  { id: 'disks', title: 'Disks', blurb: 'Space on every drive', page: 'system', size: 'w', options: [rows()], needs: { tab: 'stats', text: 'Turn on Disk usage under Widgets', test: (c) => c.stats?.disks !== false } },
  { id: 'top-cpu', title: 'Top by CPU', blurb: 'Busiest programs', page: 'system', size: 'w', options: [rows()], needs: { tab: 'stats', text: 'Turn on Top programs under Widgets', test: (c) => c.stats?.processes !== false } },
  { id: 'top-memory', title: 'Top by memory', blurb: 'Programs using most memory', page: 'system', size: 'w', options: [rows()], needs: { tab: 'stats', text: 'Turn on Top programs under Widgets', test: (c) => c.stats?.processes !== false } },
  { id: 'ping', title: 'Latency', blurb: 'Ping times for hosts you list', page: 'system', size: 'w', options: [rows(6)], needs: { tab: 'stats', text: 'Add hosts under Latency in Widgets', test: (c) => !!c.stats?.ping?.length } },
  { id: 'containers', title: 'Containers', blurb: 'Docker, with start/stop if enabled', page: 'system', size: 'w', options: [rows()], needs: { tab: 'stats', text: 'Turn on Containers under Widgets', test: (c) => !!c.stats?.docker?.enabled } },
  // Info
  { id: 'messages', title: 'Messages', blurb: 'What your webhooks pushed', page: 'info', size: 'w', options: [rows(8)] },
  { id: 'air', title: 'Air quality', blurb: 'AQI and PM2.5', page: 'info', size: 'w', needs: { tab: 'feeds', text: 'Turn on Air quality with Weather under Online widgets', test: (c) => !!c.feeds?.weather?.airQuality } },
  { id: 'currency', title: 'Currency', blurb: 'Exchange rates', page: 'info', size: 'w', options: [rows(8)], needs: { tab: 'feeds', text: 'Turn on Currency under Online widgets', test: (c) => !!c.feeds?.currency } },
  { id: 'crypto', title: 'Crypto', blurb: 'Coin prices', page: 'info', size: 'w', options: [rows(10)], needs: { tab: 'feeds', text: 'Turn on Crypto under Online widgets', test: (c) => !!c.feeds?.crypto } },
  { id: 'news', title: 'Hacker News', blurb: 'Front-page headlines', page: 'info', size: 'w', options: [rows(8)], needs: { tab: 'feeds', text: 'Turn on Headlines under Online widgets', test: (c) => !!c.feeds?.news } },
  { id: 'progress', title: 'Time progress', blurb: 'Day, week, month and year', page: 'info', size: 'w' },
  // Tools
  { id: 'pomodoro', title: 'Pomodoro', blurb: 'Focus timer', page: 'tools', size: 'w' },
  { id: 'timer', title: 'Timer', blurb: 'Countdown', page: 'tools', size: 'w' },
  { id: 'stopwatch', title: 'Stopwatch', blurb: 'Count up with laps', page: 'tools', size: 'w' },
  { id: 'breathing', title: 'Breathing', blurb: 'Guided breathing', page: 'tools', size: 'w' },
  { id: 'notes', title: 'Notes', blurb: 'A scratchpad kept on the phone', page: 'tools', size: 'w' },
  // Devices
  { id: 'sound', title: 'Sound', blurb: 'Volume, mic mute, level meter', page: 'devices', size: 'w', needs: { tab: 'controls', text: 'Turn on Sound under PC actions', test: (c) => !!c.controls?.audio } },
  { id: 'power', title: 'Power', blurb: 'Shut down, restart, sleep or lock the PC', page: 'devices', size: 'w', needs: { tab: 'controls', text: 'Turn on Power buttons under PC actions', test: (c) => !!c.controls?.power?.enabled } },
  { id: 'steam', title: 'Steam games', blurb: 'Your recent games; tap one to start it', page: 'devices', size: 'w', needs: { tab: 'controls', text: 'Turn on Steam games in Settings on the PC', test: (c) => !!c.controls?.steam } },
  { id: 'game-now', title: 'Current game', blurb: 'What is being played, and for how long', page: 'devices', size: 's', optional: true, needs: { tab: 'controls', text: 'Turn on Steam games in Settings on the PC', test: (c) => !!c.controls?.steam } },
  { id: 'play-history', title: 'Play history', blurb: 'Your last 14 days of games', page: 'devices', size: 's', optional: true, needs: { tab: 'controls', text: 'Turn on Steam games in Settings on the PC', test: (c) => !!c.controls?.steam } },
  { id: 'steam-friends', title: 'Friends online', blurb: 'Steam friends and what they play', page: 'devices', size: 's', optional: true, needs: { tab: 'controls', text: 'Add a Steam Web API key in the Steam games widget', test: (c) => !!c.controls?.steam && !!c.feeds?.steam } },
  { id: 'camera-access', title: 'Camera on/off', blurb: 'The Windows camera privacy switch', page: 'devices', size: 's', needs: { tab: 'controls', text: 'Turn on Camera on/off under PC actions', test: (c) => !!c.controls?.cameraAccess } },
  { id: 'device-batteries', title: 'Device batteries', blurb: 'Bluetooth headphones, mouse, keyboard', page: 'devices', size: 's', needs: { tab: 'stats', text: 'Turn on Device batteries under Widgets', test: (c) => !!c.stats?.deviceBatteries } },
  // Added later: these start hidden
  { id: 'gauge', title: 'Big gauge', blurb: 'One number on a large dial', page: 'system', size: 's', optional: true, options: [{ key: 'metric', label: 'Shows', kind: 'choice', choices: [['cpu', 'CPU'], ['memory', 'Memory'], ['gpu', 'GPU load'], ['gpuTemp', 'GPU temperature'], ['disk', 'Fullest drive'], ['battery', 'PC battery']] }] },
  { id: 'stat', title: 'Stat with chart', blurb: 'A value with its history along the bottom', page: 'system', size: 's', optional: true, options: [{ key: 'metric', label: 'Shows', kind: 'choice', choices: [['cpu', 'CPU'], ['memory', 'Memory'], ['down', 'Download'], ['up', 'Upload']] }] },
  { id: 'forecast', title: 'Forecast', blurb: 'The coming week', page: 'info', size: 'w', optional: true, needs: { tab: 'feeds', text: 'Add a location under Online widgets', test: (c) => !!c.feeds?.weather } },
  { id: 'sun', title: 'Sun', blurb: 'Sunrise, sunset and UV', page: 'info', size: 's', optional: true, needs: { tab: 'feeds', text: 'Add a weather location or prayer times under Online widgets', test: (c) => !!(c.feeds?.weather || c.feeds?.prayer) } },
  { id: 'moon', title: 'Moon', blurb: 'Tonight’s phase', page: 'info', size: 's', optional: true },
  { id: 'month', title: 'Month', blurb: 'Calendar with your events marked', page: 'info', size: 'l', optional: true, options: [{ key: 'start', label: 'Week starts on', kind: 'choice', choices: [['', 'Monday'], ['sun', 'Sunday'], ['sat', 'Saturday']] }] },
  { id: 'countdown', title: 'Countdown', blurb: 'Days until a date', page: 'info', size: 's', optional: true, options: [{ key: 'date', label: 'Date', kind: 'date' }, { key: 'name', label: 'Name', kind: 'text', max: 24, help: 'For example: Holiday' }] },
  { id: 'checklist', title: 'Checklist', blurb: 'A to-do list kept on the phone', page: 'tools', size: 'n', optional: true },
  { id: 'counter', title: 'Counter', blurb: 'Tap to count, kept on the phone', page: 'tools', size: 's', optional: true, options: [{ key: 'name', label: 'Name', kind: 'text', max: 24 }, { key: 'step', label: 'Step', kind: 'number', min: 1, max: 1000, help: 'How much each tap adds. Leave empty for 1.' }] },
  { id: 'now-playing', title: 'Now playing', blurb: 'Cover, track, seek and player', page: 'devices', size: 'w', optional: true, needs: { tab: 'controls', text: 'Turn on Now playing under PC actions', test: (c) => !!c.controls?.nowPlaying } },
  { id: 'audio-devices', title: 'Audio devices', blurb: 'Switch speakers, headphones and mic', page: 'devices', size: 's', optional: true, needs: { tab: 'controls', text: 'Turn on Switch sound devices under PC actions', test: (c) => !!c.controls?.audioDevices } },
  { id: 'panic-mute', title: 'Panic mute', blurb: 'One tap mutes speakers and mic', page: 'devices', size: 't', optional: true, needs: { tab: 'controls', text: 'Turn on Sound under PC actions', test: (c) => !!c.controls?.audio } },
  { id: 'push-to-talk', title: 'Push to talk', blurb: 'Hold to open the mic', page: 'devices', size: 't', optional: true, needs: { tab: 'controls', text: 'Turn on Sound under PC actions', test: (c) => !!c.controls?.audio } },
  { id: 'phone-speaker', title: 'Phone speaker', blurb: 'One tap: play the PC’s sound on this phone', page: 'devices', size: 't', optional: true, needs: { tab: 'phone', text: 'Turn on Speaker under Phone', test: (c) => !!c.controls?.sound } },
  { id: 'phone-camera', title: 'Phone camera', blurb: 'One tap: use this phone as the PC’s camera', page: 'devices', size: 't', optional: true, needs: { tab: 'phone', text: 'Turn on Webcam under Phone', test: (c) => !!c.controls?.phoneCamera } },
  { id: 'phone-camera-switch', title: 'Switch camera', blurb: 'One tap: front or back camera of this phone', page: 'devices', size: 't', optional: true, needs: { tab: 'phone', text: 'Turn on Webcam under Phone', test: (c) => !!c.controls?.phoneCamera } },
  { id: 'phone-mic', title: 'Phone microphone', blurb: 'One tap: use this phone as the PC’s microphone', page: 'devices', size: 't', optional: true, needs: { tab: 'phone', text: 'Turn on Microphone under Phone', test: (c) => !!c.controls?.mic } },
  { id: 'stack', title: 'Smart Stack', blurb: 'Several widgets taking turns in one slot', page: 'home', size: 's', optional: true, options: [
    ...[1, 2, 3, 4, 5, 6].map((n): OptionDef => ({ key: `slot${n}`, label: `Widget ${n}`, kind: 'choice', choices: [['', n === 1 ? 'Automatic' : 'None'], ...STACKABLE] })),
    { key: 'secs', label: 'Seconds each', kind: 'number', min: 5, max: 120, help: 'Leave empty for 10.' },
  ] },
];

const BY_ID = new Map(WIDGETS.map((w) => [w.id, w]));

/** A configured camera becomes a widget named cam-<id>. */
export function cameraMeta(id: string, name: string): WidgetMeta {
  return { id: `cam-${id}`, title: name || id, blurb: 'Live camera', page: 'devices', size: 'w', needs: { tab: 'cameras', text: 'Set up this camera on the Cameras tab', test: (c) => !!c.cameras?.items?.some((x: { id: string }) => x.id === id) } };
}
export function metaFor(id: string, cameras: { id: string; name: string }[] = []): WidgetMeta | undefined {
  if (id.startsWith('cam-')) {
    const cam = cameras.find((c) => `cam-${c.id}` === id);
    return cam ? cameraMeta(cam.id, cam.name) : undefined;
  }
  return BY_ID.get(id);
}

export interface Item { w: string; size?: Size; cols?: number; rows?: number; /** the cell the owner put it in; without one it takes the first free space */ x?: number; y?: number; hidden?: boolean; opts?: Record<string, OptionValue> }
/** v: 2 is the finer grid (8 columns by 4 rows on a landscape screen); an older layout counted cells twice as big. */
export type Layout = { v?: 2; pages: Record<PageId, Item[]>; order?: PageId[]; names?: Record<PageId, string> };

/** Today's arrangement: every widget on the page it normally lives on, in catalog order. */
function defaultPages(cameras: { id: string; name: string }[]): Record<PageId, Item[]> {
  const out: Record<PageId, Item[]> = Object.fromEntries(DEFAULT_PAGES.map((p) => [p, []]));
  for (const w of WIDGETS) out[w.page]!.push(w.optional ? { w: w.id, hidden: true } : { w: w.id });
  for (const c of cameras) out.devices!.push({ w: `cam-${c.id}` });
  return out;
}

export interface Resolved { order: PageId[]; pages: Record<PageId, Item[]>; names: Record<PageId, string> }

/**
 * The saved layout with anything new filled in: a widget the layout has never heard of (a camera you just added, a
 * widget a newer version brought) goes at the end of its normal page, or the first page if that page is gone, so
 * nothing silently disappears. With no saved layout it is the five starting pages.
 */
export function resolveFull(layout: Layout | undefined, cameras: { id: string; name: string }[] = []): Resolved {
  const saved = layout?.pages && Object.keys(layout.pages).length ? layout : undefined;
  const pages: Record<PageId, Item[]> = {};
  const placed = new Set<string>();
  // a layout saved on the older, coarser grid counted its cells twice as big
  const old = layout?.v !== 2;
  for (const [page, list] of Object.entries(saved?.pages ?? {})) {
    pages[page] = [];
    for (const it of list ?? []) {
      if (placed.has(it.w) || !metaFor(it.w, cameras)) continue;
      placed.add(it.w);
      pages[page]!.push(old && (it.cols || it.rows) ? { ...it, ...(it.cols ? { cols: Math.min(MAX_COLS, it.cols * 2) } : {}), ...(it.rows ? { rows: Math.min(MAX_ROWS, it.rows * 2) } : {}) } : it);
    }
  }
  let order = (saved?.order ?? []).filter((k) => k in pages);
  for (const k of Object.keys(pages)) if (!order.includes(k)) order.push(k);
  if (!order.length) {
    // nothing saved: the five starting pages
    for (const k of DEFAULT_PAGES) { pages[k] = []; }
    order = [...DEFAULT_PAGES];
  }
  const def = defaultPages(cameras);
  for (const k of DEFAULT_PAGES) for (const it of def[k] ?? []) {
    if (placed.has(it.w)) continue;
    placed.add(it.w);
    (pages[k] ?? pages[order[0]!]!).push(it);
  }
  return { order, pages, names: { ...(saved?.names ?? {}) } };
}

/** A page's title: its own name, or "Page 3" by position. */
export const pageTitle = (r: Pick<Resolved, 'order' | 'names'>, id: PageId): string => r.names[id] || `Page ${Math.max(1, r.order.indexOf(id) + 1)}`;

/** A free page id that is not used yet. */
export function newPageId(order: PageId[]): PageId {
  for (let i = 1; i < 100; i++) if (!order.includes(`p${i}`)) return `p${i}`;
  return `p${Date.now() % 1000}`;
}

export const sizeOf = (it: Item, m: WidgetMeta): Size => it.size ?? m.size;

export interface Span { cols: number; rows: number }
export interface Spot extends Span { x: number; y: number }
/** The named sizes are just shortcuts for a number of columns and rows. */
export const SIZE_SPAN: Record<Size, Span> = { t: { cols: 1, rows: 1 }, s: { cols: 2, rows: 2 }, n: { cols: 2, rows: 4 }, w: { cols: 4, rows: 2 }, l: { cols: 4, rows: 4 }, f: { cols: 8, rows: 2 }, x: { cols: 8, rows: 4 } };
export const SIZE_ORDER: Size[] = ['t', 's', 'n', 'w', 'l', 'f', 'x'];
/** A landscape screen is 8 cells wide and 4 tall; held upright it is 4 cells wide. */
export const GRID_COLS = 8;
export const GRID_ROWS = 4;
export const MAX_COLS = 8;
export const MAX_ROWS = 6;
/** Columns and rows a widget takes: a size dragged to by hand wins over a named size. */
export function spanOf(it: Item, m: WidgetMeta): Span {
  const base = SIZE_SPAN[sizeOf(it, m)];
  return { cols: it.cols ?? base.cols, rows: it.rows ?? base.rows };
}
/** "Wide" when it matches a named size, else "3 × 2". */
export function spanLabel(s: Span): string {
  const n = SIZE_ORDER.find((z) => SIZE_SPAN[z].cols === s.cols && SIZE_SPAN[z].rows === s.rows);
  return n ? SIZE_NAMES[n] : `${s.cols} × ${s.rows}`;
}
/** The item with a new span; a span equal to the widget's usual one is stored as nothing at all. */
export function withSpan(it: Item, m: WidgetMeta, s: Span): Item {
  const { size: _s, cols: _c, rows: _r, ...rest } = it;
  void _s; void _c; void _r;
  const usual = SIZE_SPAN[m.size];
  return usual.cols === s.cols && usual.rows === s.rows ? rest : { ...rest, cols: s.cols, rows: s.rows };
}

// ---- placement: a widget with a cell stays in it; the rest fill the free cells from the top left (as the phone does)
export const MAX_Y = 23;
type Cams = { id: string; name: string }[];
function board() {
  const taken = new Set<number>();
  const fits = (x: number, y: number, s: Span) => {
    if (x < 0 || y < 0 || x + s.cols > GRID_COLS) return false;
    for (let r = 0; r < s.rows; r++) for (let c = 0; c < s.cols; c++) if (taken.has((y + r) * GRID_COLS + x + c)) return false;
    return true;
  };
  const claim = (x: number, y: number, s: Span): Spot => {
    for (let r = 0; r < s.rows; r++) for (let c = 0; c < s.cols; c++) taken.add((y + r) * GRID_COLS + x + c);
    return { x, y, cols: s.cols, rows: s.rows };
  };
  const free = (s: Span): Spot => { let i = 0; while (!fits(i % GRID_COLS, Math.floor(i / GRID_COLS), s)) i++; return claim(i % GRID_COLS, Math.floor(i / GRID_COLS), s); };
  return { fits, claim, free };
}
/** Where every shown widget of a page sits. */
export function place(items: Item[], cameras: Cams = []): Map<string, Spot> {
  const b = board(), out = new Map<string, Spot>();
  const shown = items.flatMap((it) => { const m = it.hidden ? undefined : metaFor(it.w, cameras); return m ? [{ it, s: spanOf(it, m) }] : []; });
  for (const { it, s } of shown) if (it.x !== undefined && it.y !== undefined && b.fits(it.x, it.y, s)) out.set(it.w, b.claim(it.x, it.y, s));
  for (const { it, s } of shown) if (!out.has(it.w)) out.set(it.w, b.free(s));
  return out;
}
/**
 * Puts one widget in a cell (and optionally resizes it). Every other widget on the page is pinned where it is. It may
 * only land on free cells, or swap: whatever it covers must fit into the space it leaves. Otherwise nothing changes
 * and the same list comes back, so no widget is ever pushed off the screen.
 */
export function moveTo(items: Item[], id: string, x: number, y: number, cameras: Cams = [], span?: Span): Item[] {
  const spots = place(items, cameras), was = spots.get(id), meta = metaFor(id, cameras);
  if (!was || !meta) return items;
  const size = span ?? was, b = board(), next = new Map<string, Spot>();
  next.set(id, b.claim(Math.min(GRID_COLS - size.cols, Math.max(0, x)), Math.min(MAX_Y, Math.max(0, y)), size));
  const covered: [string, Spot][] = [];
  for (const [w, s] of spots) {
    if (w === id) continue;
    if (b.fits(s.x, s.y, s)) next.set(w, b.claim(s.x, s.y, s)); else covered.push([w, s]);
  }
  for (const [w, s] of covered) {
    let to: Spot | undefined;
    for (let dy = 0; !to && dy + s.rows <= was.rows; dy++) for (let dx = 0; !to && dx + s.cols <= was.cols; dx++) if (b.fits(was.x + dx, was.y + dy, s)) to = b.claim(was.x + dx, was.y + dy, s);
    if (!to) return items;
    next.set(w, to);
  }
  return items.map((it) => {
    const at = next.get(it.w);
    if (!at) return unpin(it);
    const sized = it.w === id && span ? withSpan(it, meta, span) : it;
    return { ...sized, x: at.x, y: at.y };
  });
}
/** One press of an arrow: the next cell that works that way, stepping over a neighbour to swap with it. */
export function stepTo(items: Item[], id: string, dx: number, dy: number, cameras: Cams = []): Item[] {
  const at = place(items, cameras).get(id);
  if (!at) return items;
  for (let k = 1; k <= MAX_Y; k++) {
    const x = at.x + dx * k, y = at.y + dy * k;
    if (x < 0 || y < 0 || x + at.cols > GRID_COLS || y > MAX_Y) break;
    const next = moveTo(items, id, x, y, cameras);
    if (next !== items) return next;
  }
  return items;
}
/** A widget leaving its page (or being hidden) forgets its cell. */
export function unpin(it: Item): Item { const { x: _x, y: _y, ...rest } = it; void _x; void _y; return rest; }
/** Widgets in the order they read on screen, for upright phones and keyboard use. */
export function byCell(items: Item[], cameras: Cams = []): Item[] {
  if (!items.some((i) => i.x !== undefined)) return items;
  const at = place(items, cameras), key = (i: Item) => { const s = at.get(i.w); return s ? s.y * GRID_COLS + s.x : Infinity; };
  return [...items].sort((a, b) => key(a) - key(b));
}
/** True when the cells chosen by hand put something where the first-free rule would not (a gap, or a swap). */
export function isArranged(items: Item[], cameras: Cams = []): boolean {
  if (!items.some((i) => i.x !== undefined)) return false;
  const a = place(items, cameras), b = place(items.map(unpin), cameras);
  return [...a].some(([w, s]) => b.get(w)!.x !== s.x || b.get(w)!.y !== s.y);
}
