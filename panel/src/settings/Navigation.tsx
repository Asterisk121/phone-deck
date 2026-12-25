import { Fragment, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

// ----------------------------------------------------------------------------------------------- the sections, and which one a setting lives in
export const TABS: { id: string; label: string; group?: string }[] = [
  { id: 'home', label: 'Home' },
  { id: 'phone', label: 'Phone' },
  { id: 'layout', label: 'Layout' },
  { id: 'widgets', label: 'Widgets' },
  { id: 'look', label: 'Look' },
  { id: 'automation', label: 'Automation' },
  { id: 'system', label: 'More' },
];
/** Each section with more than one card shows one at a time; these are the choices, and which cards each shows. */
const SUBS: Record<string, { id: string; label: string; cards: string[]; split?: boolean }[]> = {
  phone: [
    { id: 'usb', label: 'USB cable', cards: ['usb'] },
    { id: 'wifi', label: 'Wi-Fi', cards: ['wifi'] },
    { id: 'phones', label: 'Your phones', cards: ['phones'] },
    { id: 'options', label: 'Connection options', cards: ['usb-adv', 'wifi-adv'] },
    { id: 'screen', label: 'Second screen', cards: ['screen'], split: true },
    { id: 'sound', label: 'Speaker', cards: ['sound'] },
    { id: 'mic', label: 'Microphone', cards: ['mic'] },
    { id: 'camera', label: 'Webcam', cards: ['phonecam', 'camera'] },
  ],
  look: [
    { id: 'style', label: 'Style', cards: ['style'] },
    { id: 'wallpaper', label: 'Wallpaper', cards: ['wallpaper'] },
    { id: 'pills', label: 'Pill row', cards: ['pills'] },
  ],
  automation: [
    { id: 'rules', label: 'Rules', cards: ['rules'] },
    { id: 'webhooks', label: 'Webhook keys', cards: ['webhooks'] },
    { id: 'cameras', label: 'Cameras', cards: ['cameras'] },
  ],
  system: [
    { id: 'activity', label: 'What happened', cards: ['activity'] },
    { id: 'backups', label: 'Earlier versions', cards: ['backups'] },
    { id: 'about', label: 'About', cards: ['about'] },
    { id: 'feedback', label: 'Feedback', cards: ['feedback'] },
  ],
};
/** Where a card lives now: its section and which choice shows it. */
export const placeOf = (card: string): { tab: string; sub: string } | null => {
  for (const [tab, subs] of Object.entries(SUBS)) { const sub = subs.find((x) => x.cards.includes(card)); if (sub) return { tab, sub: sub.id }; }
  return null;
};
/** Old section names (still used by the layout editor's "set it up" links) mapped to the new ones. */
export const OLD_TAB: Record<string, string> = { stats: 'widgets', feeds: 'widgets', controls: 'widgets', shortcuts: 'widgets', buttons: 'widgets', settings: 'phone', cameras: 'automation', rules: 'automation', network: 'phone', phones: 'phone', connect: 'phone', advanced: 'phone', backups: 'system', history: 'system', activity: 'system', feedback: 'system', use: 'phone' };
/** The widget whose settings hold this setting (for jumping to a problem), or '' when it is on the Settings page. */
export function widgetFor(path: string): string {
  const rules: [RegExp, string][] = [
    [/^shortcuts\b/, 'shortcuts'], [/^display\b/, 'clock'], [/^feeds\.weather\b/, 'weather'], [/^feeds\.prayer\b/, 'prayer'], [/^feeds\.currency\b/, 'currency'],
    [/^feeds\.crypto\b/, 'crypto'], [/^feeds\.news\b/, 'news'], [/^feeds\.calendar\b/, 'events'], [/^stats\.ping\b/, 'ping'], [/^(stats|controls)\.docker\b/, 'containers'],
    [/^stats\.(disks|diskPaths)\b/, 'disks'], [/^(stats\.processes|controls\.kill)\b/, 'top-cpu'], [/^stats\.gpu\b/, 'gpu'], [/^stats\.battery\b/, 'battery'], [/^stats\.(wifi|wifiName)\b/, 'wifi'],
    [/^stats\.network\b/, 'network'], [/^stats\.deviceBatteries\b/, 'device-batteries'], [/^controls\.power\b/, 'power'], [/^controls\.media\b/, 'media'], [/^controls\.audio\b/, 'sound'],
    [/^controls\.nowPlaying\b/, 'now-playing'], [/^controls\.audioDevices\b/, 'audio-devices'], [/^controls\.cameraAccess\b/, 'camera-access'], [/^controls\.screen\b/, 'screen'], [/^controls\.steam\b/, 'steam'], [/^controls\.gameKeys\b/, 'steam'], [/^controls\.fps\b/, 'steam'], [/^feeds\.steam\b/, 'steam'], [/^games\b/, 'steam'],
  ];
  return rules.find(([re]) => re.test(path))?.[1] ?? '';
}
export function tabFor(path: string): string {
  if (/^layout\b/.test(path)) return 'layout';
  if (/^controls\.(screen(Input|Main)?|sound|mic)$/.test(path)) return 'phone';
  if (/^display\.(wallpaper|pills)\b/.test(path)) return 'look';
  if (/^(rules|cameras)\b/.test(path)) return 'automation';
  return widgetFor(path) ? 'widgets' : 'phone';
}

// ----------------------------------------------------------------------------------------------- validation errors, shown where they happen
interface Problem { path: string; msg: string }
export const parseProblems = (errors: string[]): Problem[] => errors.map((e) => {
  const i = e.indexOf(': ');
  return i > 0 ? { path: e.slice(0, i), msg: e.slice(i + 2) } : { path: '', msg: e };
});

const FIELD_NAMES: Record<string, string> = {
  id: 'Id', label: 'Name on the phone', file: 'Program', args: 'Arguments', danger: 'Hold to run', webhookSafe: 'Webhook access', host: 'Address', name: 'Name',
  run: 'Shortcut to run', when: 'Trigger', cooldownMs: 'Wait time', port: 'Port', bind: 'Network address', diskPaths: 'Drives', allow: 'Allowed names',
  latitude: 'Latitude', longitude: 'Longitude', units: 'Units', method: 'Method', base: 'Your currency', symbols: 'Currencies to show', ids: 'Coins',
  vs: 'Price in', count: 'How many', url: 'Calendar link', days: 'Days ahead', maxEvents: 'Events', serial: 'Phone serial', browser: 'Browser', path: 'Path', items: 'Cameras',
};
/** "shortcuts[4].id" becomes "Shortcut 5 · Id", the way the page itself numbers things. */
export function where(path: string): string {
  const m = /^(shortcuts|rules|stats\.ping|cameras\.items)\[(\d+)\](?:\.(\w+))?/.exec(path);
  if (m) {
    const noun = m[1] === 'shortcuts' ? 'Shortcut' : m[1] === 'rules' ? 'Rule' : m[1] === 'cameras.items' ? 'Camera' : 'Ping address';
    const parts = [`${noun} ${Number(m[2]) + 1}`];
    if (m[3]) parts.push((m[1] === 'cameras.items' && m[3] === 'url' ? 'Stream address' : FIELD_NAMES[m[3]]) ?? m[3]);
    return parts.join(' · ');
  }
  const segs = path.split('.');
  const last = segs[segs.length - 1] ?? path;
  const area = segs.length > 1 ? ({ weather: 'Weather', prayer: 'Prayer times', kill: 'Closing programs', currency: 'Currency', crypto: 'Crypto', calendar: 'Calendar', news: 'Headlines', wifi: 'Wi-Fi', adb: 'USB' } as Record<string, string>)[segs[segs.length - 2]!] ?? segs[segs.length - 2]!.replace(/^\w/, (c) => c.toUpperCase()) : '';
  return FIELD_NAMES[last] ? `${area ? `${area} · ` : ''}${FIELD_NAMES[last]}` : path || 'Settings';
}

// ----------------------------------------------------------------------------------------------- sections with a few cards, one at a time
export function Subs({ tab, active, onPick, children }: { tab: string; active: string; onPick: (id: string) => void; children: ReactNode }) {
  const items = SUBS[tab]!;
  const on = items.find((i) => i.id === active) ?? items[0]!;
  const box = useRef<HTMLDivElement>(null);
  // the cards stay built; only the chosen one is shown, so nothing is lost when you switch
  useLayoutEffect(() => { box.current?.querySelectorAll<HTMLElement>(':scope > section[data-card]').forEach((el) => { el.hidden = !on.cards.includes(el.dataset.card ?? ''); }); });
  return (
    <>
      <div className="subnav" role="tablist" aria-label="Choose what to see">
        {items.map((i) => (
          <Fragment key={i.id}>
            {i.split && <span className="subnav-sep" aria-hidden="true" />}
            <button role="tab" aria-selected={i.id === on.id} onClick={() => onPick(i.id)}>{i.label}</button>
          </Fragment>
        ))}
      </div>
      <div ref={box} style={{ display: 'contents' }}>{children}</div>
    </>
  );
}

// ----------------------------------------------------------------------------------------------- search
interface Hit { tab: string; card: string; label: string; words: string }
/** Every setting a person might look for: where it lives (section and card), what it is called, and the words they may type. */
const INDEX: Hit[] = [
  { tab: 'home', card: 'status', label: 'Is my phone connected?', words: 'status connected online working' },
  { tab: 'layout', card: 'Phone layout', label: 'Arrange widgets on the phone', words: 'layout homescreen home screen drag move reorder order tiles place preview' },
  { tab: 'layout', card: 'Phone layout', label: 'Add, rename, reorder or delete pages', words: 'page tab screen swipe' },
  { tab: 'widgets', card: 'shortcuts', label: 'Shortcuts: buttons that open an app', words: 'button app program launch open exe start menu hold' },
  { tab: 'widgets', card: 'clock', label: 'Clock face and 24-hour time', words: 'analog digital words time 24 hour' },
  { tab: 'widgets', card: 'world', label: 'World clock cities', words: 'time zone city london tokyo' },
  { tab: 'widgets', card: 'weather', label: 'Weather and your town', words: 'temperature forecast location city town place units celsius fahrenheit air quality sun' },
  { tab: 'widgets', card: 'prayer', label: 'Prayer times', words: 'salah salat adhan azan fajr dhuhr asr maghrib isha mosque muslim method' },
  { tab: 'widgets', card: 'currency', label: 'Exchange rates', words: 'money currency dollar dirham aed usd eur' },
  { tab: 'widgets', card: 'events', label: 'Calendar events', words: 'google calendar ical link agenda next up' },
  { tab: 'widgets', card: 'crypto', label: 'Crypto prices', words: 'bitcoin ethereum coins' },
  { tab: 'widgets', card: 'news', label: 'Tech headlines', words: 'news hacker front page' },
  { tab: 'widgets', card: 'power', label: 'Let phones wake this PC', words: 'wake on lan wol turn on start pc from phone mac' },
  { tab: 'widgets', card: 'media', label: 'Media keys', words: 'play pause next previous mute volume music' },
  { tab: 'widgets', card: 'sound', label: 'Volume and microphone', words: 'audio speaker mic microphone mute slider loudness panic push to talk' },
  { tab: 'widgets', card: 'now-playing', label: 'Now playing', words: 'music song spotify album art cover seek player' },
  { tab: 'widgets', card: 'audio-devices', label: 'Switch speakers and microphones', words: 'audio output input headphones default device' },
  { tab: 'widgets', card: 'power', label: 'Power buttons', words: 'power off turn off shutdown reboot restart sleep lock' },
  { tab: 'widgets', card: 'steam', label: 'Steam games', words: 'steam games library launch play recent' },
  { tab: 'widgets', card: 'steam', label: 'Steam Web API key', words: 'steam api key achievements friends online web' },
  { tab: 'widgets', card: 'steam', label: 'Show FPS on the game page', words: 'fps frames per second frame time presentmon 1% low performance' },
  { tab: 'widgets', card: 'steam', label: 'Game shortcut buttons', words: 'screenshot clip record overlay discord mute deafen keys shortcut game bar' },
  { tab: 'widgets', card: 'camera-access', label: 'Camera on and off', words: 'webcam camera block allow privacy' },
  { tab: 'widgets', card: 'top-cpu', label: 'Busiest programs and closing them', words: 'kill close quit force stop process end top' },
  { tab: 'widgets', card: 'disks', label: 'Drive space', words: 'disk storage free drives' },
  { tab: 'widgets', card: 'gpu', label: 'Graphics card', words: 'gpu nvidia video' },
  { tab: 'widgets', card: 'ping', label: 'Ping (latency)', words: 'latency router internet host' },
  { tab: 'widgets', card: 'containers', label: 'Docker containers', words: 'docker container' },
  { tab: 'widgets', card: 'device-batteries', label: 'Bluetooth batteries', words: 'headphones mouse keyboard bluetooth battery batteries' },
  { tab: 'widgets', card: 'battery', label: 'PC battery', words: 'battery laptop charge power level' },
  { tab: 'widgets', card: 'phone-battery', label: 'Phone battery', words: 'battery charge' },
  { tab: 'settings', card: 'sound', label: 'Phone as a speaker', words: 'sound audio speaker hear listen music headphones' },
  { tab: 'settings', card: 'mic', label: 'Phone as a microphone', words: 'mic microphone talk voice call record vb-cable audio' },
  { tab: 'settings', card: 'phonecam', label: 'Phone Deck Camera', words: 'camera webcam video call phone deck camera virtual obs teams zoom' },
  { tab: 'settings', card: 'camera', label: 'Phone as a webcam', words: 'camera webcam video call link to windows' },
  { tab: 'settings', card: 'screen', label: 'Phone as a second monitor', words: 'screen monitor second display extend duplicate mirror main screen mouse touch only' },
  { tab: 'settings', card: 'pills', label: 'Pill row above the phone’s pages', words: 'pill capsule strip top row weather prayer' },
  { tab: 'settings', card: 'usb', label: 'Connect with a USB cable', words: 'cable usb debugging adb platform-tools install plug android connect phone' },
  { tab: 'settings', card: 'wifi', label: 'Connect over Wi-Fi', words: 'wifi wireless certificate network lan' },
  { tab: 'settings', card: 'phones', label: 'Your phones (remove a lost phone)', words: 'devices remove revoke lost phone keys pair' },
  { tab: 'settings', card: 'style', label: 'Style', words: 'theme look colours graphite glazed ink dot matrix midnight glass frosted drift' },
  { tab: 'settings', card: 'rules', label: 'Automation rules', words: 'webhook trigger automation' },
  { tab: 'settings', card: 'webhooks', label: 'Webhook keys', words: 'webhook token outside service push' },
  { tab: 'settings', card: 'cameras', label: 'Security cameras', words: 'camera video stream rtsp cctv ffmpeg' },
  { tab: 'settings', card: 'usb-adv', label: 'USB connection options', words: 'adb serial browser path open on connect' },
  { tab: 'settings', card: 'wifi-adv', label: 'Wi-Fi port', words: 'port bind 8766 network address' },
  { tab: 'settings', card: 'activity', label: 'What happened (activity)', words: 'audit history log who changed' },
  { tab: 'settings', card: 'backups', label: 'Earlier versions (restore)', words: 'backup undo restore previous' },
  { tab: 'settings', card: 'about', label: 'Version and updates', words: 'about version update upgrade new release check' },
];

function find(q: string): Hit[] {
  const norm = (x: string) => x.toLowerCase().replace(/-/g, ''); // "wi-fi" and "wifi" are the same word
  const toks = norm(q).split(/\s+/).filter(Boolean);
  if (!toks.length) return [];
  return INDEX
    .map((h) => {
      const label = norm(h.label);
      const hay = `${label} ${norm(h.card)} ${h.words}`;
      if (!toks.every((t) => hay.includes(t))) return null;
      return { h, score: toks.reduce((n, t) => n + (label.includes(t) ? 2 : 0), 0) };
    })
    .filter((x): x is { h: Hit; score: number } => x !== null)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map((x) => x.h);
}

export function SearchBox({ onPick }: { onPick: (h: Hit) => void }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [i, setI] = useState(0);
  const box = useRef<HTMLInputElement>(null);
  const uid = useId();
  const hits = find(q);
  useEffect(() => { setI(0); }, [q]);
  // "/" or Ctrl+K jumps to the search from anywhere that is not a field
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
      if (((e.key === '/' && !typing) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) && !document.querySelector('[role="dialog"]')) { e.preventDefault(); box.current?.focus(); box.current?.select(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const pick = (h: Hit) => { setOpen(false); setQ(''); box.current?.blur(); onPick(h); };
  return (
    <div className="search" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false); }}>
      <input
        ref={box}
        type="search"
        role="combobox"
        aria-label="Search settings"
        aria-expanded={open && q.trim().length > 0}
        aria-controls={`${uid}l`}
        aria-activedescendant={open && hits[i] ? `${uid}o${i}` : undefined}
        placeholder="Search settings"
        autoComplete="off"
        value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setI((n) => Math.min(hits.length - 1, n + 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setI((n) => Math.max(0, n - 1)); }
          else if (e.key === 'Enter' && hits[i]) { e.preventDefault(); pick(hits[i]!); }
          else if (e.key === 'Escape') { if (q) setQ(''); else box.current?.blur(); setOpen(false); }
        }}
      />
      <kbd className="kbd" aria-hidden="true">/</kbd>
      {open && q.trim() && (
        <ul id={`${uid}l`} role="listbox" className="results">
          {hits.map((h, n) => (
            <li key={h.label} id={`${uid}o${n}`} role="option" aria-selected={n === i} tabIndex={-1} className={n === i ? 'on' : ''} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(h)}>
              <b>{h.label}</b><small>{TABS.find((t) => t.id === (placeOf(h.card)?.tab ?? h.tab))?.label}</small>
            </li>
          ))}
          {!hits.length && <li className="none" role="option" aria-selected="false" aria-disabled="true">Nothing matches “{q}”. Try a plainer word, like “wifi” or “weather”.</li>}
        </ul>
      )}
    </div>
  );
}
