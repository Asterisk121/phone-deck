import { SteamTile } from './steam';
import { FriendsTile, GameNowTile, HistoryTile } from './gameextras';
import { Fragment, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Dialog } from './a11y';
import type { MediaAction, PowerAction, Shortcut, State } from './api';
import { noContainers, shortStatus } from './containers';
import { byCell, metaFor, moveTo, pageTitle, place, stepTo, unpin, resolveFull, SIZE_ORDER, SIZE_SPAN, spanLabel, spanOf, WIDGETS, withSpan, type Item, type Layout, type OptionValue, type PageId, type Span, type WidgetMeta } from './catalog';
import { BatteriesTile, CameraAccessTile, CameraSheet, CameraTile, ScreenSheet, ScreenTile, SoundTile } from './devices';
import { MessagesTile, PhoneBatteryTile, ProgressTile, TrendsTile } from './extras';
import { PageActive } from './active';
import { HoldButton } from './HoldButton';
import { NowPlayingTile, PanicTile, SoundDevicesTile, TalkTile } from './nowplaying';
import { PhoneCameraSwitchTile, PhoneCameraTile, PhoneMicTile, PhoneSpeakerTile } from './phoneio';
import { ChecklistTile, CountdownTile, CounterTile, ForecastTile, GaugeTile, MonthTile, MoonTile, StatChartTile, SunTile } from './pack';
import { IconArrowDown, IconArrowUp, IconCheck, IconChevronLeft, IconChevronRight, IconClose, IconDrive, IconPause, IconPlay, IconMore, IconPower, IconWarning } from './icons';
import { level, Meter, Tile, TileTitle } from './tiles';
import { Breathing, Notes, Pomodoro, Stopwatch, Timer } from './tools';
import { Alerts, Clock, CoresTile, Events, formatMem, formatRate, formatUptime, MediaTile, money, PowerTile, PrayerTile, prayerShows, ProcRow, Pushed, Stat, useFit, useViewportHeight, vitalSpecs, WeatherTile, WorldClocks } from './widgets';

/** Everything a widget needs from the app to draw itself. */
export interface Ctx {
  state: State | null;
  updatedAt: number | null;
  clock24: boolean;
  clocks: string[];
  face: 'digital' | 'analog' | 'words';
  shortcuts: Shortcut[];
  fit: boolean;
  onRun: (s: Shortcut, hold: () => Promise<boolean>) => Promise<void>;
  onMedia: (a: MediaAction) => Promise<string>;
  onPower: (a: PowerAction, hold: () => Promise<boolean>) => Promise<void>;
  powerPending: { what: string; until: number } | null;
  onEnd: (name: string) => void;
  onContainer: (name: string) => void;
  onDismissNotice: (id: string) => void;
  onClearNotices: () => void;
  onToast: (t: string, bad?: boolean) => void;
  openCamera: (cam: { id: string; name: string }) => void;
  /** the phone's own speaker switch (the same one as in its settings) */
  speaker?: { on: boolean; toggle: () => void; volume: number; setVolume: (v: number) => void };
}
type Opts = Record<string, OptionValue>;
type Render = (c: Ctx, cls: string, o: Opts) => ReactNode;

/** Lines of list a tile can show: what the owner chose, else what fits the tile (`auto`, set by the page in landscape), else everything. */
const rowsOf = (o: Opts, perItem = 1): number => {
  if (typeof o.rows === 'number' && o.rows > 0) return Math.floor(o.rows);
  if (typeof o.auto === 'number') return Math.max(1, Math.floor(o.auto / perItem));
  return 99;
};

/** Landscape tiles have a fixed height: below about 230px the details do not fit, so show the short version. */
const shortTile = (c: Ctx, o: Opts): boolean => c.fit && (typeof o.h === 'number' ? o.h < 230 : true);

const vital = (key: string): Render => (c, cls) => {
  const sp = vitalSpecs(c.state).find((s) => s.key === key);
  if (!sp) return null;
  const { key: _k, ...rest } = sp;
  const tint = key === 'cpu' ? 'm-cpu' : key === 'mem' ? 'm-mem' : key === 'disk' || key === 'bat' ? 'm-disk' : '';
  return <Stat {...rest} className={`${rest.className ?? ''} ${tint} ${cls}`} />;
};

/** How each widget draws itself. A widget with nothing to show returns null and takes no space. */
const REGISTRY: Record<string, Render> = {
  clock: (c, cls, o) => <Clock clock24={c.clock24} updatedAt={c.state ? c.updatedAt : null} prayer={c.state?.prayer} calendar={c.state?.calendar} compact={c.fit} cls={cls} face={o.face === 'analog' || o.face === 'words' || o.face === 'digital' ? o.face : c.face} />,
  cpu: vital('cpu'),
  memory: vital('mem'),
  battery: vital('bat'),
  drive: vital('disk'),
  shortcuts: (c, cls) => c.shortcuts.length > 0 ? (
    <section className={`tile ${cls}`} data-tone="actions"><TileTitle label="Shortcuts" /><div className="shortcuts">{c.shortcuts.map((s) => <HoldButton key={s.id} s={s} onRun={c.onRun} />)}</div></section>
  ) : <Tile label="Shortcuts" className={cls}><div className="dim">None yet. Add some in Settings.</div></Tile>,
  media: (c, cls) => (c.state?.controls?.media ? <MediaTile onAction={c.onMedia} className={cls} /> : null),
  power: (c, cls) => (c.state?.controls?.power?.length ? <PowerTile actions={c.state.controls.power} onAction={c.onPower} pending={c.powerPending} className={cls} /> : null),
  weather: (c, cls, o) => (c.state?.weather ? <WeatherTile state={c.state} compact={shortTile(c, o)} className={cls} /> : null),
  prayer: (c, cls, o) => (c.state?.prayer && prayerShows(c.state.prayer) ? <PrayerTile prayer={c.state.prayer} clock24={c.clock24} compact={shortTile(c, o)} className={cls} /> : null),
  events: (c, cls, o) => (c.state?.calendar?.events ? <Events state={c.state} limit={typeof o.rows === 'number' ? o.rows : typeof o.auto === 'number' ? Math.max(1, Math.floor((o.auto * 30) / 44)) : c.fit ? 2 : 3} className={cls} /> : null),
  world: (c, cls, o) => (c.clocks.length ? <WorldClocks zones={c.clocks} clock24={c.clock24} limit={typeof o.rows === 'number' ? o.rows : typeof o.auto === 'number' ? o.auto : undefined} className={cls} /> : null),
  pushed: (c, cls, o) => (c.state && Object.keys(c.state.values ?? {}).length ? <Pushed state={c.state} limit={rowsOf(o)} className={cls} /> : null),

  cores: (c, cls) => (c.state?.metrics.cores?.length ? <CoresTile cores={c.state.metrics.cores} className={cls} /> : null),
  trends: (c, cls) => (c.state?.history && c.state.history.cpu.length >= 2 ? <TrendsTile state={c.state} className={cls} /> : null),
  gpu: (c, cls) => (c.state && !c.state.gpu?.length ? (
    <Tile label="GPU" className={cls}><div className="dim empty-note">No NVIDIA GPU found.</div></Tile>
  ) : c.state?.gpu?.length ? (
    <Tile label={`GPU · ${c.state.gpu[0]!.name}`} className={`m-gpu ${cls}`} amb="fan" lv={c.state.gpu[0]!.loadPercent / 100}>
      {c.state.gpu.map((g, i) => (
        <div key={i}>
          <div className="row wrapit"><span className="big">{g.loadPercent}%</span><span className="dim">{g.tempC !== null ? `${g.tempC}°C · ` : ''}{formatMem(g.memUsedMB)} / {formatMem(g.memTotalMB)}</span></div>
          <Meter value={g.loadPercent} level={level(g.loadPercent, 80, 95)} label="GPU load" />
        </div>
      ))}
    </Tile>
  ) : null),
  wifi: (c, cls) => (c.state?.wifi ? (
    <Tile label={`Wi-Fi${c.state.wifi.ssid ? ' · ' + c.state.wifi.ssid : ''}`} className={cls} amb="ripple" lv={c.state.wifi.percent / 100}>
      <div className="small">{c.state.wifi.percent}%</div>
      <Meter value={c.state.wifi.percent} level={c.state.wifi.percent < 30 ? 'crit' : c.state.wifi.percent < 55 ? 'warn' : ''} label="Wi-Fi signal" />
    </Tile>
  ) : null),
  uptime: (c, cls) => (c.state ? <Tile label="Uptime" className={cls} amb="beat" lv={c.state.metrics.uptimeSec / (7 * 86400)}><div className="small">{formatUptime(c.state.metrics.uptimeSec)}</div></Tile> : null),
  network: (c, cls) => (c.state?.net ? (
    <Tile label="Network" className={`m-net ${cls}`} amb="flow" lv={Math.log10(1 + (c.state.net.rxBps + c.state.net.txBps) / 1000) / 4}>
      <div className="small row" style={{ justifyContent: 'flex-start', gap: 8 }}><IconArrowDown size={18} label="download" />{formatRate(c.state.net.rxBps)}</div>
      <div className="small row" style={{ justifyContent: 'flex-start', gap: 8 }}><IconArrowUp size={18} label="upload" />{formatRate(c.state.net.txBps)}</div>
    </Tile>
  ) : null),
  'phone-battery': (_c, cls) => (typeof navigator !== 'undefined' && 'getBattery' in navigator ? <PhoneBatteryTile className={cls} /> : null),
  disks: (c, cls, o) => (c.state?.disks?.length ? (
    <Tile label="Disks" className={cls}>
      {c.state.disks.slice(0, rowsOf(o, 2)).map((d) => (
        <div key={d.name}>
          <div className="row"><span className="name"><IconDrive size={16} /> {d.name}</span><span className="dim">{d.usedPercent}%<span className="extra">{" "}used · {d.freeGB} GB free</span></span></div>
          <Meter value={d.usedPercent} level={level(d.usedPercent, 80, 90)} label={`Drive ${d.name} used`} />
        </div>
      ))}
    </Tile>
  ) : null),
  'top-cpu': (c, cls, o) => (c.state ? (
    <Tile label="Top by CPU" className={cls}>
      {c.state.topCpu?.length
        ? c.state.topCpu.slice(0, rowsOf(o)).map((p) => <ProcRow key={p.name} name={p.name} value={`${p.cpuPercent}%`} onEnd={c.state?.controls?.kill ? c.onEnd : undefined} />)
        : <div className="dim empty-note">No program is busy right now.</div>}
    </Tile>
  ) : null),
  'top-memory': (c, cls, o) => (c.state?.top?.length ? (
    <Tile label="Top by memory" className={cls}>{c.state.top.slice(0, rowsOf(o)).map((p) => <ProcRow key={p.name} name={p.name} value={formatMem(p.memMB)} onEnd={c.state?.controls?.kill ? c.onEnd : undefined} />)}</Tile>
  ) : null),
  ping: (c, cls, o) => (c.state?.ping?.length ? (
    <Tile label="Latency" className={cls} amb="ripple" lv={c.state.ping.some((p) => p.ms === null) ? 1 : Math.max(...c.state.ping.map((p) => p.ms ?? 0)) / 150}>
      {c.state.ping.slice(0, rowsOf(o)).map((p) => (
        <div className="row" key={p.name}><span className="name">{p.name}</span><span className={p.ms === null ? 'pill bad' : 'pill good'}>{p.ms === null ? <IconWarning size={15} /> : <IconCheck size={15} />}{p.ms === null ? 'no reply' : `${p.ms} ms`}</span></div>
      ))}
    </Tile>
  ) : null),
  containers: (c, cls, o) => (c.state?.containers ? (
    <Tile label="Containers" className={cls}>
      {c.state.containers.length === 0 && <span className="dim">{noContainers(c.state)}</span>}
      {c.state.containers.slice(0, rowsOf(o)).map((x) => (
        <div className="row" key={x.name}>
          <span className="name">{x.name}</span>
          <span className="dim">
            <span className={x.running ? 'pill good' : 'pill'}>{x.running ? <IconPlay size={14} /> : <IconPause size={14} />}<span title={x.status}>{shortStatus(x)}</span></span>
            {c.state?.controls?.docker && <button className="endbtn ctl" aria-label={`Start, stop or restart ${x.name}`} onClick={() => c.onContainer(x.name)}><IconMore /></button>}
          </span>
        </div>
      ))}
    </Tile>
  ) : null),

  messages: (c, cls, o) => (c.state?.notifications?.length ? <MessagesTile notices={c.state.notifications} onDismiss={c.onDismissNotice} onClear={c.onClearNotices} limit={typeof o.rows === 'number' ? o.rows : typeof o.auto === 'number' ? rowsOf(o, 2) : undefined} className={cls} /> : null),
  air: (c, cls) => (c.state?.air ? (
    <Tile label="Air quality" className={cls} amb="haze" lv={c.state.air.aqi / 200}>
      <div className="big">{c.state.air.aqi}<small className="unit"> AQI</small></div>
      <div className="dim">{c.state.air.level}</div>{c.state.air.pm25 !== null && <div className="dim">PM2.5 {c.state.air.pm25}</div>}
    </Tile>
  ) : null),
  currency: (c, cls, o) => (c.state?.currency ? (
    <Tile label={`Currency · 1 ${c.state.currency.base}`} className={cls} amb="ticker">
      {c.state.currency.rates.slice(0, rowsOf(o)).map((r) => <div className="row" key={r.symbol}><span>{r.symbol}</span><span className="dim">{money(r.rate)}</span></div>)}
    </Tile>
  ) : null),
  crypto: (c, cls, o) => (c.state?.crypto ? (
    <Tile label={`Crypto · ${c.state.crypto.vs.toUpperCase()}`} className={cls} amb="ticker" lv={Math.max(0, ...c.state.crypto.coins.map((x) => Math.abs(x.change24h ?? 0))) / 6}>
      {c.state.crypto.coins.slice(0, rowsOf(o)).map((x) => (
        <div className="row" key={x.id}>
          <span className="name">{x.id}</span>
          <span>{money(x.price)} {x.change24h !== null && <span className={x.change24h >= 0 ? 'up' : 'down'}>{x.change24h >= 0 ? <IconArrowUp size={14} label="Up" /> : <IconArrowDown size={14} label="Down" />}{Math.abs(x.change24h)}%</span>}</span>
        </div>
      ))}
    </Tile>
  ) : null),
  news: (c, cls, o) => (c.state?.news ? (
    <Tile label="Hacker News" className={cls}>
      {c.state.news.items.slice(0, rowsOf(o)).map((n, i) => <div className="row" key={i}><span className="name">{n.title}</span><span className="dim"><IconArrowUp size={14} /> {n.points}</span></div>)}
    </Tile>
  ) : null),
  progress: (_c, cls) => <ProgressTile className={cls} />,

  pomodoro: (_c, cls) => <Pomodoro className={cls} />,
  timer: (_c, cls) => <Timer className={cls} />,
  stopwatch: (_c, cls) => <Stopwatch className={cls} />,
  breathing: (_c, cls) => <Breathing className={cls} />,
  notes: (_c, cls) => <Notes className={cls} />,

  sound: (c, cls) => (c.state?.controls?.audio ? <SoundTile className={cls} apps={5} onToast={c.onToast} phone={c.speaker?.on ? { volume: c.speaker.volume, set: c.speaker.setVolume } : undefined} /> : null),
  'game-now': (c, cls) => (c.state?.controls?.steam ? <GameNowTile className={cls} state={c.state} /> : null),
  'play-history': (c, cls) => (c.state?.controls?.steam ? <HistoryTile className={cls} /> : null),
  'steam-friends': (c, cls) => (c.state?.controls?.steam ? <FriendsTile className={cls} /> : null),
  steam: (c, cls) => (c.state?.controls?.steam ? <SteamTile className={cls} onToast={c.onToast} /> : null),
  screen: (c, cls) => (c.state?.controls?.screen ? <ScreenTile className={cls} onOpen={() => c.openCamera({ id: '@screen', name: 'PC screen' })} /> : null),
  'camera-access': (c, cls) => (c.state?.controls?.cameraAccess ? <CameraAccessTile className={cls} onToast={c.onToast} /> : null),
  'device-batteries': (c, cls) => (c.state?.deviceBatteries?.length ? <BatteriesTile items={c.state.deviceBatteries} className={cls} cap={c.fit ? 3 : 8} /> : null),

  gauge: (c, cls, o) => (c.state ? <GaugeTile state={c.state} metric={String(o.metric ?? 'cpu')} className={cls} /> : null),
  stat: (c, cls, o) => (c.state ? <StatChartTile state={c.state} metric={String(o.metric ?? 'cpu')} className={cls} /> : null),
  forecast: (c, cls, o) => (c.state?.weather?.days?.length ? <ForecastTile state={c.state} width={typeof o.w === 'number' ? o.w : undefined} className={cls} /> : null),
  sun: (c, cls) => (c.state && (c.state.weather?.days?.length || c.state.prayer) ? <SunTile state={c.state} clock24={c.clock24} className={cls} /> : null),
  moon: (_c, cls) => <MoonTile className={cls} />,
  month: (c, cls, o) => <MonthTile state={c.state} start={o.start} width={typeof o.w === 'number' ? o.w : undefined} height={typeof o.h === 'number' ? o.h : undefined} className={cls} />,
  countdown: (_c, cls, o) => <CountdownTile date={o.date} name={o.name} className={cls} />,
  checklist: (_c, cls) => <ChecklistTile className={cls} />,
  counter: (_c, cls, o) => <CounterTile name={o.name} step={o.step} className={cls} />,
  stack: (c, cls, o) => <SmartStack c={c} cls={cls} o={o} />,
  'now-playing': (c, cls, o) => (c.state?.controls?.nowPlaying ? <NowPlayingTile width={typeof o.w === 'number' ? o.w : undefined} height={typeof o.h === 'number' ? o.h : undefined} className={cls} onToast={c.onToast} /> : null),
  'audio-devices': (c, cls, o) => (c.state?.controls?.audioDevices ? <SoundDevicesTile height={typeof o.h === 'number' ? o.h : undefined} className={cls} onToast={c.onToast} /> : null),
  'panic-mute': (c, cls) => (c.state?.controls?.audio ? <PanicTile className={cls} onToast={c.onToast} /> : null),
  'push-to-talk': (c, cls) => (c.state?.controls?.audio ? <TalkTile className={cls} onToast={c.onToast} /> : null),
  'phone-speaker': (c, cls) => (c.state?.controls?.sound && c.speaker ? <PhoneSpeakerTile className={cls} on={c.speaker.on} toggle={c.speaker.toggle} /> : null),
  'phone-mic': (c, cls) => (c.state?.controls?.mic ? <PhoneMicTile className={cls} shown /> : null),
  'phone-camera': (c, cls) => (c.state?.controls?.phoneCamera ? <PhoneCameraTile className={cls} shown /> : null),
  'phone-camera-switch': (c, cls) => (c.state?.controls?.phoneCamera ? <PhoneCameraSwitchTile className={cls} shown /> : null),
};

/**
 * A widget the owner put on a page stays on the page when it has nothing to show: it draws a tile that says why, instead of vanishing.
 * (Until the first state arrives from the PC nothing is drawn, so the page does not flash these messages on load.)
 */
const EMPTY: Record<string, [label: string, message: string]> = {
  cpu: ['CPU', 'No CPU data from this PC.'],
  memory: ['Memory', 'No memory data from this PC.'],
  battery: ['Battery', 'This PC has no battery.'],
  drive: ['Drive', 'No drive data from this PC.'],
  media: ['Media & volume', 'Media controls are off. Turn them on in Settings.'],
  power: ['Power', 'Power controls are off. Turn them on in Settings.'],
  weather: ['Weather', 'No weather yet. Set it up in Settings.'],
  prayer: ['Prayer times', 'No prayer times for today yet.'],
  events: ['Next up', 'No calendar yet. Set it up in Settings.'],
  world: ['World clock', 'No cities chosen. Add some in Settings.'],
  pushed: ['Pushed values', 'Nothing has been pushed to the PC yet.'],
  cores: ['CPU cores', 'No per-core data from this PC.'],
  trends: ['Trends', 'Collecting data. This fills in after a few seconds.'],
  wifi: ['Wi-Fi', 'No Wi-Fi data from this PC.'],
  network: ['Network', 'No network data from this PC.'],
  'phone-battery': ['This phone', 'This browser does not share the battery level.'],
  disks: ['Disks', 'No drive data from this PC.'],
  'top-memory': ['Top by memory', 'No program data from this PC.'],
  ping: ['Latency', 'No hosts to check. Add some in Settings.'],
  containers: ['Containers', 'Docker is not available on this PC.'],
  messages: ['Messages', 'No messages.'],
  air: ['Air quality', 'No air quality yet. Set it up in Settings.'],
  currency: ['Currency', 'No rates yet. Set it up in Settings.'],
  crypto: ['Crypto', 'No prices yet. Set it up in Settings.'],
  news: ['Hacker News', 'No stories yet. Set it up in Settings.'],
  sound: ['Sound', 'Sound controls are off. Turn them on in Settings.'],
  'game-now': ['Current game', 'Steam games are turned off in Settings on the PC.'],
  'play-history': ['Play history', 'Steam games are turned off in Settings on the PC.'],
  'steam-friends': ['Friends online', 'Add a Steam Web API key in Settings on the PC.'],
  steam: ['Steam games', 'Steam games are turned off in Settings on the PC.'],
  'camera-access': ['Camera access', 'Camera access controls are not available on this PC.'],
  screen: ['PC screen', 'Screen sharing is off. Turn it on in Settings on the PC.'],
  'device-batteries': ['Device batteries', 'No Bluetooth device batteries found.'],
  'now-playing': ['Now playing', 'Turn on Now playing in Settings, PC actions.'],
  'audio-devices': ['Audio devices', 'Turn on Switch sound devices in Settings, PC actions.'],
  'panic-mute': ['Panic mute', 'Turn on Sound in Settings, PC actions.'],
  'push-to-talk': ['Push to talk', 'Turn on Sound in Settings, PC actions.'],
  'phone-speaker': ['Phone speaker', 'Turn on Speaker in Settings, Phone.'],
  'phone-mic': ['Phone microphone', 'Turn on Microphone in Settings, Phone.'],
  'phone-camera': ['Phone camera', 'Turn on Webcam in Settings, Phone.'],
  'phone-camera-switch': ['Switch camera', 'Turn on Webcam in Settings, Phone.'],
  forecast: ['Forecast', 'No forecast yet. Add a weather location in Settings.'],
  sun: ['Sun', 'Add a weather location or prayer times in Settings.'],
};
for (const [key, [label, message]] of Object.entries(EMPTY)) {
  const draw = REGISTRY[key];
  if (!draw) continue;
  REGISTRY[key] = (c, cls, o) => draw(c, cls, o) ?? (c.state ? <Tile label={label} className={cls}><div className="dim empty-note">{/Turn /.test(message) ? <><span className="long">{message}</span><span className="off" aria-hidden="true">Off</span></> : message}</div></Tile> : null);
}

const tileBucketW = (v: number) => ['xxs', 'xs', 's', 'm', 'l', 'xl'][[100, 150, 230, 360, 560].filter((n) => v >= n).length]!;
const tileBucketH = (v: number) => ['xxs', 'xs', 's', 'm', 'l', 'xl'][[90, 110, 170, 260, 400].filter((n) => v >= n).length]!;
const STACK_DEFAULT = ['cpu', 'memory', 'network', 'weather', 'moon', 'month'];

/** Several widgets take turns in one slot. Tap the dots for the next one; it only turns while its page is on screen. */
function SmartStack({ c, cls, o }: { c: Ctx; cls: string; o: Opts }) {
  const on = useContext(PageActive);
  const chosen = [1, 2, 3, 4, 5, 6].map((n) => o[`slot${n}`]).filter((v): v is string => typeof v === 'string' && !!v && v !== 'stack' && !!REGISTRY[v]);
  const slots = [...new Set(chosen.length ? chosen : STACK_DEFAULT)].filter((id) => !!REGISTRY[id]);
  const [at, setAt] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const secs = typeof o.secs === 'number' ? Math.max(5, o.secs) : 10;
  const count = slots.length;
  useEffect(() => {
    if (!on || count < 2) return;
    const id = window.setInterval(() => setAt((n) => n + 1), secs * 1000);
    return () => window.clearInterval(id);
  }, [on, count, secs]);
  const id = count ? slots[at % count]! : '';
  // the widget that just came in needs the size hints the page gives every tile
  useLayoutEffect(() => {
    const t = box.current?.querySelector<HTMLElement>(':scope > .tile');
    if (t) { t.dataset.sw = tileBucketW(t.clientWidth); t.dataset.sh = tileBucketH(t.clientHeight); }
  }, [id]);
  if (!count) return <Tile label="Smart Stack" className={cls}><div className="dim empty-note">Choose widgets in Settings, Layout.</div></Tile>;
  const inner: Opts = { ...(typeof o.w === 'number' ? { w: o.w } : {}), ...(typeof o.h === 'number' ? { h: o.h } : {}), ...(typeof o.auto === 'number' ? { auto: o.auto } : {}) };
  return (
    <div ref={box} className={`stackw ${cls}`} role="group" aria-label="Smart Stack">
      <Fragment key={id}>{REGISTRY[id]!(c, `${cls.replace(/\bctr\b/g, '')}${CENTERED.has(id) ? ' ctr' : ''}`, inner)}</Fragment>
      {count > 1 && <button className="stack-dots" aria-label="Show the next widget" onClick={() => setAt((n) => n + 1)}>{slots.map((s, i) => <i key={s} data-on={i === at % count ? '' : undefined} />)}</button>}
    </div>
  );
}

/** Widgets with a little content that sit better centred in their tile than stuck to the top. */
const CENTERED = new Set(['cpu', 'memory', 'battery', 'drive', 'uptime', 'wifi', 'network', 'gpu', 'phone-battery', 'weather', 'air', 'camera-access', 'prayer', 'stopwatch', 'breathing', 'countdown']);

/** Grid classes for a tile: placement by columns and rows, plus the older names other styles still key on. */
const classFor = (s: Span) => `c${s.cols} r${s.rows}${s.cols >= 4 ? ' full' : ''}${s.rows >= 4 ? ' tall2' : ''}${s.cols >= 8 ? ' all' : ''}`;
type Pages = Record<PageId, Item[]>;

/**
 * A page drawn from the saved layout: tiles in the saved order, each as small, wide or large. In landscape the
 * grid fills the screen (rows share the height) and scrolls only if there are more rows than fit comfortably.
 * While `editing`, every tile gets move, resize and hide buttons, and a sheet adds widgets back.
 */
/** One widget by its name, anywhere (the game page's own column). */
export function WidgetNode({ id, ctx }: { id: string; ctx: Ctx }) {
  const node = Object.hasOwn(REGISTRY, id) ? REGISTRY[id]!(ctx, '', {}) : null;
  if (node) return <>{node}</>;
  const e = EMPTY[id];
  return e ? <section className="tile"><h3>{e[0]}</h3><p className="dim note">{e[1]}</p></section> : null;
}

export function Dashboard({ page, layout, ctx, editing = false, active = true, onChange, onDone, onLongPress }: { page: PageId; layout: Layout | undefined; ctx: Ctx; editing?: boolean; active?: boolean; onChange?: (next: Layout) => void; onDone?: () => void; onLongPress?: () => void }) {
  const [cam, setCam] = useState<{ id: string; name: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const press = useRef<{ x: number; y: number; t: number } | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  // how big each tile really is, so a widget can choose its layout and how many lines it shows
  const [sizes, setSizes] = useState<Record<string, { w: number; h: number }>>({});
  const fit = useFit();
  const vh = useViewportHeight();
  const cameras = ctx.state?.cameras ?? [];
  const res = resolveFull(layout, cameras);
  const pages: Pages = res.pages;
  const items = pages[page] ?? [];
  const c: Ctx = { ...ctx, fit, openCamera: setCam };

  // in landscape every grid row is half the screen, so a list shows as many lines as its tile has room for
  const autoFor = (id: string, span: Span): number | undefined => {
    if (!fit) return undefined;
    const rowH = (vh - 62) / 4;
    const h = sizes[id]?.h ?? rowH * span.rows + 10 * (span.rows - 1);
    return Math.max(1, Math.floor((h - 46) / 32));
  };
  const render = (it: Item, cls: string): ReactNode => {
    if (it.w.startsWith('cam-')) {
      const camInfo = cameras.find((x) => `cam-${x.id}` === it.w);
      return camInfo ? <CameraTile cam={camInfo} className={cls} onOpen={() => setCam(camInfo)} /> : null;
    }
    const m = metaFor(it.w, cameras);
    const auto = m ? autoFor(it.w, spanOf(it, m)) : undefined;
    // in landscape the tile's real size is known: widgets use it to choose between a short and a full layout
    const dim = fit ? sizes[it.w] : undefined;
    const o: Opts = { ...(it.opts ?? {}), ...(auto !== undefined ? { auto } : {}), ...(dim ? { w: dim.w, h: dim.h } : {}) };
    return REGISTRY[it.w]?.(c, cls, o) ?? null;
  };
  // which widgets have anything to show right now (only those take part in moving, so a press always moves something you can see)
  const shown = (it: Item) => !it.hidden && !!metaFor(it.w, cameras) && !!render(it, '');

  const commit = (next: Pages) => onChange?.({ v: 2, pages: next, order: res.order, ...(Object.keys(res.names).length ? { names: res.names } : {}) });
  const clone = (): Pages => Object.fromEntries(res.order.map((p) => [p, (pages[p] ?? []).map((x) => ({ ...x, opts: x.opts ? { ...x.opts } : undefined }))])) as Pages;
  const patch = (id: string, fn: (it: Item) => Item) => {
    const next = clone();
    const i = next[page].findIndex((x) => x.w === id);
    if (i < 0) return;
    const it = fn(next[page][i]!);
    next[page][i] = { w: it.w, ...(it.size ? { size: it.size } : {}), ...(it.cols ? { cols: it.cols } : {}), ...(it.rows ? { rows: it.rows } : {}), ...(it.x !== undefined && it.y !== undefined && !it.hidden ? { x: it.x, y: it.y } : {}), ...(it.hidden ? { hidden: true } : {}), ...(it.opts ? { opts: it.opts } : {}) };
    commit(next);
  };
  const nudge = (id: string, dir: -1 | 1) => {
    const next = clone();
    const list = next[page];
    // widgets with chosen cells move a cell at a time; otherwise they change places in the order
    if (list.some((x) => x.x !== undefined)) {
      const moved = stepTo(list, id, dir, 0, cameras);
      if (moved !== list) { next[page] = moved; commit(next); }
      return;
    }
    const i = list.findIndex((x) => x.w === id);
    let j = i + dir;
    while (j >= 0 && j < list.length && !shown(list[j]!)) j += dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    const [it] = list.splice(i, 1);
    list.splice(j, 0, it!);
    commit(next);
  };
  /** The next named size; a widget with a chosen cell keeps it, and what it grows over moves out of the way. */
  const resize = (id: string, m: WidgetMeta, span: Span) => {
    const at = SIZE_ORDER.findIndex((z) => SIZE_SPAN[z].cols === span.cols && SIZE_SPAN[z].rows === span.rows);
    const sizeAt = (k: number) => SIZE_SPAN[SIZE_ORDER[(at + k) % SIZE_ORDER.length]!];
    const next = clone(), it = next[page].find((x) => x.w === id);
    if (!it) return;
    if (it.x === undefined || it.y === undefined) return patch(id, (x) => withSpan(x, m, sizeAt(1)));
    // with a chosen cell, the next size that fits without pushing anything away
    for (let k = 1; k < SIZE_ORDER.length; k++) {
      const moved = moveTo(next[page], id, it.x, it.y, cameras, sizeAt(k));
      if (moved !== next[page]) { next[page] = moved; return commit(next); }
    }
  };
  const bring = (id: string) => {
    const next = clone();
    for (const p of res.order) {
      const i = next[p].findIndex((x) => x.w === id);
      if (i >= 0) { const [it] = next[p].splice(i, 1); delete it!.hidden; next[page].push(unpin(it!)); }
    }
    commit(next);
  };

  const nodes: ReactNode[] = [];
  const ids: string[] = [];
  // chosen cells apply on the landscape grid; an upright screen reads them in the same order
  const cells: string[] = [];
  for (const it of byCell(items, cameras)) {
    if (it.hidden) continue;
    const m = metaFor(it.w, cameras);
    if (!m) continue;
    const span = spanOf(it, m);
    const spot = it.x === undefined ? undefined : place(items, cameras).get(it.w);
    if (spot) cells.push(`.fit-rows.lay > :is(.tile, .ecell).at-${it.w} { grid-area: ${spot.y + 1} / ${spot.x + 1} / span ${spot.rows} / span ${spot.cols}; }`);
    const cls = classFor(span) + (CENTERED.has(it.w) ? ' ctr' : '') + (spot ? ` at-${it.w}` : '');
    const node = render(it, editing ? '' : cls);
    if (!node) continue;
    ids.push(it.w);
    nodes.push(editing ? (
      <div key={it.w} className={`ecell ${cls}`}>
        {node}
        <div className="econ" role="group" aria-label={m.title}>
          <b>{m.title}</b>
          <button aria-label={`Move ${m.title} earlier`} onClick={() => nudge(it.w, -1)}><IconChevronLeft size={18} /></button>
          <button aria-label={`Move ${m.title} later`} onClick={() => nudge(it.w, 1)}><IconChevronRight size={18} /></button>
          <button aria-label={`Resize ${m.title}, now ${spanLabel(span)}`} onClick={() => resize(it.w, m, span)}>{span.cols}×{span.rows}</button>
          <button aria-label={`Hide ${m.title}`} onClick={() => patch(it.w, (x) => ({ ...x, hidden: true }))}><IconClose size={18} /></button>
        </div>
      </div>
    ) : <Fragment key={it.w}>{node}</Fragment>);
  }

  const idKey = ids.join('|');
  useEffect(() => {
    const grid = gridRef.current;
    if (!grid || !active) return; // a page that is not shown keeps its last measurements
    const findTiles = () => [...grid.children].map((k) => (k.classList.contains('tile') ? k : k.querySelector('.tile')) as HTMLElement | null);
    const bucket = (v: number, cuts: number[]) => ['xxs', 'xs', 's', 'm', 'l', 'xl'][cuts.filter((c) => v >= c).length]!;
    // Reads and writes are kept in separate passes: reading a size after writing a data-* attribute the CSS depends on
    // forces a fresh layout, and doing that per tile cost ~50 ms of layout on every page change on the phone.
    const apply = () => {
      const next: Record<string, { w: number; h: number }> = {};
      const ids = idKey.split('|');
      const tiles = findTiles(); // looked up again each time: a tile can appear after the first frame
      // pass 1, read: every tile's size (one layout)
      const sized = tiles.map((t, i) => (t && ids[i] ? { t, id: ids[i]!, w: Math.round(t.clientWidth / 8) * 8, h: Math.round(t.clientHeight / 8) * 8 } : null));
      // pass 2, write: the size buckets the layout rules key on (only when they change)
      for (const s of sized) {
        if (!s) continue;
        const sw = bucket(s.w, [100, 150, 230, 360, 560]);
        const sh = bucket(s.h, [90, 110, 170, 260, 400]);
        if (s.t.dataset.sw !== sw) s.t.dataset.sw = sw;
        if (s.t.dataset.sh !== sh) s.t.dataset.sh = sh;
        next[s.id] = { w: s.w, h: s.h };
      }
      // pass 3, read: how much of each tile is empty, now that the buckets apply (one layout); ambient animation is only drawn where there is room
      const rooms = sized.map((s) => {
        if (!s) return null;
        let used = 0;
        for (const k of Array.from(s.t.children) as HTMLElement[]) {
          const cs = getComputedStyle(k);
          if (cs.display === 'none' || cs.position === 'absolute') continue;
          used += k.getBoundingClientRect().height + 6;
        }
        const room = s.t.clientHeight - 24 - used;
        return room > 90 ? 'lots' : room > 44 ? 'some' : 'none';
      });
      // pass 4, write
      sized.forEach((s, i) => { const r = rooms[i]; if (s && r && s.t.dataset.room !== r) s.t.dataset.room = r; });
      setSizes((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    apply();
    const ro = new ResizeObserver(apply);
    findTiles().forEach((t) => t && ro.observe(t));
    const again = window.setInterval(apply, 5000); // content changes (a list gaining a line) do not resize the tile
    return () => { ro.disconnect(); window.clearInterval(again); };
  }, [idKey, editing, fit, active]);

  if (!ctx.state && page !== 'tools' && page !== 'home') return <div className="empty"><h2>Waiting for the PC…</h2>Widgets appear as soon as the agent answers.</div>;

  // a long press on a tile or empty space (not on a control) starts arranging
  const down = (e: React.PointerEvent) => {
    if (editing || !onLongPress) return;
    if ((e.target as HTMLElement).closest('button, input, select, textarea, a, .cam')) return;
    press.current = { x: e.clientX, y: e.clientY, t: window.setTimeout(() => { press.current = null; onLongPress(); }, 700) };
  };
  const cancel = () => { if (press.current) { window.clearTimeout(press.current.t); press.current = null; } };
  const moved = (e: React.PointerEvent) => { if (press.current && Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 10) cancel(); };

  const library = [...WIDGETS.map((m) => ({ id: m.id, title: m.title })), ...cameras.map((x) => ({ id: `cam-${x.id}`, title: x.name }))].filter((m) => !(pages[page] ?? []).some((x) => x.w === m.id && !x.hidden));

  return (
    <div onPointerDown={down} onPointerUp={cancel} onPointerLeave={cancel} onPointerCancel={cancel} onPointerMove={moved}>
      {editing && (
        <div className="editbar" role="region" aria-label="Arranging widgets">
          <span>Arranging {pageTitle(res, page)}</span>
          <button className="btn" onClick={() => setAdding(true)}>Add widget</button>
          <button className="btn" onClick={() => onChange?.({ v: 2, pages: {} })}>Reset</button>
          <button className="btn primary" onClick={onDone}>Done</button>
        </div>
      )}
      {page === 'home' && !editing && <Alerts state={ctx.state} onDismissNotice={ctx.onDismissNotice} />}
      {nodes.length
        ? <><div ref={gridRef} className={`${fit ? 'fit-rows lay' : 'bento lay'}${editing ? ' editing' : ''}`}>{nodes}</div>{cells.length > 0 && <style>{cells.join('\n')}</style>}</>
        : <div className="empty"><h2>Nothing here yet</h2>{editing ? 'Tap Add widget to put something on this page.' : 'Arrange widgets on your PC (Settings, Layout).'}</div>}
      {cam && (cam.id === '@screen' ? <ScreenSheet onClose={() => setCam(null)} /> : <CameraSheet cam={cam} onClose={() => setCam(null)} />)}
      {adding && (
        <Dialog title="Add a widget" onClose={() => setAdding(false)} className="sheet">
          <p className="help">Widgets that are hidden or on another page. One with no data yet stays empty until you set it up on your PC.</p>
          <ul className="addlist">
            {library.map((m) => <li key={m.id}><span>{m.title}</span><button className="btn" onClick={() => { bring(m.id); setAdding(false); }}>Add</button></li>)}
            {!library.length && <li>Everything is already on this page.</li>}
          </ul>
          <div className="foot"><button className="btn" onClick={() => setAdding(false)}>Close</button></div>
        </Dialog>
      )}
    </div>
  );
}
