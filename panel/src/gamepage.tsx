import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import './gamepage.css';
import { gameKey, getSteam, getSteamArt, getSteamWeb, launchSteam, quitGame, type GameKeyName, type State, type SteamGame, type SteamWebData } from './api';
import { SoundTile } from './devices';
import { HoldButton } from './HoldButton';
import { SteamTile } from './steam';
import { confirmed } from './haptics';
import { IconCamera, IconClose, IconCpu, IconGamepad, IconGpu, IconMemory, IconMic, IconMute, IconPulse, IconStack, IconThermo } from './icons';

/** The game page's own id among the pages. It appears whenever Steam games are turned on in Settings. */
export const GAME_PAGE = 'game';

/** Art from Steam's cache, kept for the life of the page (it only changes when a game updates). */
const art = new Map<string, string | null>();
export function useArt(id: number | undefined, kind: 'hero' | 'logo' | 'icon'): string | null {
  const key = id ? `${id}:${kind}` : '';
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!id || art.has(key)) return;
    art.set(key, null);
    void getSteamArt(id, kind).then((a) => { art.set(key, a); redraw((n) => n + 1); });
  }, [key]);
  return key ? art.get(key) ?? null : null;
}

/** The page dot for the game page: the running game's own icon, or a game controller when nothing is playing. */
export function GameDot({ state }: { state: State | null }) {
  const icon = useArt(state?.game?.id, 'icon');
  return icon ? <img className="game-dot" src={icon} alt="" /> : <span className="game-dot idle"><IconGamepad size={14} /></span>;
}

// ---- the session: samples kept on this phone while a game runs, whatever page is showing ----
interface Sample { t: number; cpu: number; gpu: number | null; temp: number | null; fps: number | null }
let session: { id: number; since: number; samples: Sample[] } | null = null;
const listeners = new Set<() => void>();
/** Called with every update from the PC (App). Keeps one sample every 10 seconds, about the last 2 hours. */
export function recordSession(state: State | null) {
  const g = state?.game;
  if (!g) { if (session) { session = null; listeners.forEach((f) => f()); } return; }
  if (!session || session.id !== g.id || session.since !== g.since) session = { id: g.id, since: g.since, samples: [] };
  const last = session.samples.at(-1);
  if (last && Date.now() - last.t < 10_000) return;
  const gpu = state!.gpu?.[0];
  const f = g.fps?.status === 'live' ? g.fps.fps ?? null : null;
  session.samples.push({ t: Date.now(), cpu: state!.metrics.cpuPercent, gpu: gpu ? gpu.loadPercent : null, temp: gpu?.tempC ?? null, fps: f });
  if (session.samples.length > 720) session.samples.splice(0, session.samples.length - 720);
  listeners.forEach((f) => f());
}
function useSession() {
  const [, redraw] = useState(0);
  useEffect(() => { const f = () => redraw((n) => n + 1); listeners.add(f); return () => { listeners.delete(f); }; }, []);
  return session;
}

/** A small line of the session so far, drawn in the cell's own colour. */
function Spark({ values, max = 100 }: { values: (number | null)[]; max?: number }) {
  const v = values.filter((x): x is number => x !== null);
  if (v.length < 2) return null;
  const pts = v.map((x, i) => `${((i / (v.length - 1)) * 100).toFixed(1)},${(30 - Math.min(1, x / max) * 28).toFixed(1)}`).join(' ');
  return <svg className="gp-spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true"><polyline points={pts} /></svg>;
}

function useNow(ms: number) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), ms); return () => window.clearInterval(t); }, [ms]);
  return now;
}

const hm = (min: number) => (min < 60 ? `${Math.max(0, Math.round(min))} min` : `${Math.floor(min / 60)} h ${Math.round(min % 60)} min`);
const playedFor = (ms: number) => (ms < 60_000 ? 'Just started' : `Playing for ${hm(ms / 60_000)}`);
const totalHours = (min: number) => `${min >= 600 ? Math.round(min / 60).toLocaleString() : (min / 60).toFixed(1)} h played`;

/**
 * The game's own colour, taken from its artwork (the average of a tiny copy, made a little brighter), so each
 * game's page carries its own tint. The art is a data: address from this PC, so the canvas can read it.
 */
function useTint(src: string | null): string | null {
  const [tint, setTint] = useState<string | null>(null);
  useEffect(() => {
    setTint(null);
    if (!src) return;
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = 24; c.height = 12;
        const x = c.getContext('2d', { willReadFrequently: true })!;
        x.drawImage(img, 0, 0, 24, 12);
        const d = x.getImageData(0, 0, 24, 12).data;
        let r = 0, g = 0, b = 0, n = 0;
        for (let i = 0; i < d.length; i += 4) {
          const mx = Math.max(d[i]!, d[i + 1]!, d[i + 2]!), mn = Math.min(d[i]!, d[i + 1]!, d[i + 2]!);
          if (mx - mn < 24 || mx < 40) continue; // skip greys and near-black, keep the colour
          const w = ((mx - mn) / mx) ** 2; // the most colourful pixels count most, so the tint isn't a muddy average
          r += d[i]! * w; g += d[i + 1]! * w; b += d[i + 2]! * w; n += w;
        }
        if (!n) return;
        const k = 210 / Math.max(r / n, g / n, b / n, 1); // brighten so it reads on a dark tile
        setTint(`rgb(${Math.min(255, Math.round((r / n) * k))}, ${Math.min(255, Math.round((g / n) * k))}, ${Math.min(255, Math.round((b / n) * k))})`);
      } catch { /* leave the style's own accent */ }
    };
    img.src = src;
  }, [src]);
  return tint;
}

/** CPU, GPU and memory at a glance, like a performance overlay but on the phone, so nothing covers the game. */
function Perf({ state, samples }: { state: State; samples: Sample[] }) {
  const g = state.gpu?.[0];
  const f = state.game?.fps;
  const fpsCell = f && f.status !== 'off' ? [{
    icon: <IconPulse size={18} />, label: f.status === 'live' && f.low1 ? `FPS · 1% low ${f.low1}` : 'FPS',
    value: f.status === 'live' ? String(f.fps ?? '–') : '–',
    note: f.status === 'missing' ? 'Needs setup' : f.status === 'no-permission' ? 'Not allowed yet' : f.status === 'waiting' ? 'Waiting…' : f.frameMs ? `${f.frameMs} ms a frame` : undefined,
    warn: f.status === 'live' && (f.fps ?? 99) < 30, spark: samples.map((s) => s.fps), max: Math.max(60, ...samples.map((s) => s.fps ?? 0)),
  }] : [];
  const cells: { icon: ReactNode; label: string; value: string; unit?: string; warn?: boolean; spark?: (number | null)[]; max?: number; note?: string }[] = [
    ...fpsCell,
    { icon: <IconCpu size={18} />, label: 'CPU', value: `${Math.round(state.metrics.cpuPercent)}%`, warn: state.metrics.cpuPercent > 90, spark: samples.map((s) => s.cpu) },
    ...(g ? [{ icon: <IconGpu size={18} />, label: 'GPU', value: `${Math.round(g.loadPercent)}%`, warn: g.loadPercent > 97, spark: samples.map((s) => s.gpu) }] : []),
    ...(g && g.tempC !== null ? [{ icon: <IconThermo size={18} />, label: 'Temp', value: `${Math.round(g.tempC)}°C`, warn: g.tempC >= 85, spark: samples.map((s) => s.temp), max: 100 }] : []),
  ];
  // four numbers at most: FPS when it's on, otherwise RAM takes the fourth place
  if (!fpsCell.length) cells.push({ icon: <IconMemory size={18} />, label: 'RAM', value: `${Math.round(state.metrics.memUsedPercent)}%`, warn: state.metrics.memUsedPercent > 90 });
  return (
    <section className="game-perf" aria-label="Performance">
      {cells.map((c) => (
        <div key={c.label} className={`gp-cell${c.warn ? ' warn' : ''}`}>
          <span className="gp-label">{c.icon}{c.label}</span>
          <b className="gp-value">{c.value}{c.unit && <small>{c.unit}</small>}</b>
          {c.note && <span className="gp-note">{c.note}</span>}
          {c.spark && <Spark values={c.spark} max={c.max} />}
        </div>
      ))}
    </section>
  );
}

/** Peak and average for this session, so a hot spot or a slow stretch shows at a glance. */
function Highlights({ samples }: { samples: Sample[] }) {
  if (samples.length < 3) return null;
  const nums = (f: (s: Sample) => number | null) => samples.map(f).filter((x): x is number => x !== null);
  const avg = (a: number[]) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null);
  const temps = nums((s) => s.temp), gpus = nums((s) => s.gpu), cpus = nums((s) => s.cpu);
  const items = [
    temps.length ? `Peak temp ${Math.round(Math.max(...temps))}°C` : null,
    gpus.length ? `Average GPU ${avg(gpus)}%` : null,
    cpus.length ? `Average CPU ${avg(cpus)}%` : null,
    nums((s) => s.fps).length ? `Average ${avg(nums((s) => s.fps))} FPS` : null,
  ].filter(Boolean);
  return <div className="gh-high">This session: {items.join(' · ')}</div>;
}

const KEYS: { action: GameKeyName; label: string; icon: ReactNode }[] = [
  { action: 'screenshot', label: 'Screenshot', icon: <IconCamera size={18} /> },
  { action: 'clip', label: 'Save last 30 s', icon: <IconStack size={18} /> },
  { action: 'record', label: 'Record', icon: <span className="rec-dot" /> },
  { action: 'overlay', label: 'Steam overlay', icon: <IconGamepad size={18} /> },
  { action: 'discordMute', label: 'Discord mute', icon: <IconMic size={18} /> },
  { action: 'discordDeafen', label: 'Discord deafen', icon: <IconMute size={18} /> },
];

/** Buttons that press a fixed key shortcut on the PC, in the game: one tap each, like a Steam Deck's quick menu. */
function QuickKeys({ onToast }: { onToast: (t: string, bad?: boolean) => void }) {
  const press = async (k: (typeof KEYS)[number]) => {
    const r = await gameKey(k.action);
    onToast(r === 'ok' ? `${k.label} sent` : `${k.label}: ${r}`, r !== 'ok');
  };
  return (
    <section className="game-keys" aria-label="Game shortcuts">
      {KEYS.map((k) => <button key={k.action} className="gk" onClick={() => void press(k)}>{k.icon}<span>{k.label}</span></button>)}
    </section>
  );
}

/** Achievements and friends online, from Steam with the owner's own key: checked every minute while the page shows. */
function useSteamWeb(gameId: number | undefined): SteamWebData | null {
  const [data, setData] = useState<SteamWebData | null>(null);
  useEffect(() => {
    let live = true;
    const read = () => void getSteamWeb().then((d) => { if (live) setData(d); });
    read();
    const t = window.setInterval(read, 60_000);
    return () => { live = false; window.clearInterval(t); };
  }, [gameId]);
  return data;
}

function Friends({ data }: { data: SteamWebData }) {
  return (
    <section className="tile game-friends">
      <h3 className="gf-title">Friends online <span>{data.friends.length}</span></h3>
      {data.problem && !data.friends.length ? <p className="dim note">Steam didn't answer ({data.problem}). Check the key in Settings, and that your profile's friends list is public.</p>
        : !data.friends.length ? <p className="dim note">No friends online right now.</p>
        : (
          <ul className="gf-list">
            {data.friends.map((f) => (
              <li key={f.name} data-status={f.status}><i /><b>{f.name}</b>{f.game ? <span className="gf-game">{f.game}</span> : <span className="gf-state">{f.status}</span>}</li>
            ))}
          </ul>
        )}
    </section>
  );
}

/**
 * The game page. While a Steam game runs (started from the phone or straight from the PC) it shows that game:
 * its artwork in the game's own colour, how long this session has lasted and the total played, its size, and
 * around it what you'd reach for mid-game: performance with this session's highs, shortcut buttons, the volume
 * and microphone, which speakers or headset is in use, and a way to quit. When nothing is playing it shows the
 * last game played, ready to start again, and the library.
 */
export function GamePage({ state, onToast, breakEvery = 0, previewAs }: { state: State | null; onToast: (t: string, bad?: boolean) => void; breakEvery?: number; previewAs?: 'playing' | 'idle' }) {
  // the last game played: shown when nothing is playing, and used as the example in Settings' "while playing" preview
  const [last, setLast] = useState<SteamGame | null>(null);
  const realGame = state?.game;
  useEffect(() => {
    if (realGame && !previewAs) return;
    const read = () => void getSteam().then((s) => setLast(s?.games.find((g) => g.installed && g.lastPlayed > 0) ?? null)).catch(() => {});
    read();
    const t = window.setInterval(read, 60_000);
    return () => window.clearInterval(t);
  }, [!!realGame, previewAs]);
  const [exampleSince] = useState(() => Date.now() - 25 * 60_000);
  const game = previewAs === 'idle' ? undefined
    : previewAs === 'playing' && !realGame && last ? { id: last.id, name: last.name, since: exampleSince, ...(last.playtime ? { playtime: last.playtime } : {}) }
    : realGame;
  const hero = useArt(game?.id, 'hero');
  const logo = useArt(game?.id, 'logo');
  const now = useNow(30_000);
  const c = state?.controls;
  // what the owner chose to show (Settings › Layout › Game page); everything is on unless turned off
  const show = (k: 'art' | 'perf' | 'highlights' | 'keys' | 'sound' | 'friends' | 'library') => state?.display?.game?.[k] !== false;
  const sess = useSession();
  const web = useSteamWeb(game?.id);
  const samples = sess && game && sess.id === game.id ? sess.samples : [];
  const lastHero = useArt(game ? undefined : last?.id, 'hero');
  const lastLogo = useArt(game ? undefined : last?.id, 'logo');
  const tint = useTint(show('art') ? (game ? hero : lastHero) : null);
  const play = async () => {
    if (!last) return;
    const ok = await launchSteam(last.id);
    onToast(ok ? `Starting ${last.name}…` : `Couldn't start ${last.name}`, !ok);
  };
  const quit = async (hold: () => Promise<boolean>) => {
    const r = await quitGame(hold);
    if (r !== 'cancelled') onToast(r === 'done' ? `Quitting ${game?.name ?? 'the game'}…` : `Couldn't quit: ${r}`, r !== 'done');
  };
  // a gentle reminder after the chosen time: one buzz when it's reached, then a quiet line on the card
  const playedMin = game ? (now - game.since) / 60_000 : 0;
  const breakDue = !!game && breakEvery > 0 && playedMin >= breakEvery;
  useEffect(() => { if (breakDue) confirmed(); }, [breakDue, game?.since]);
  return (
    <div className="game-page" style={tint ? ({ '--game-tint': tint } as CSSProperties) : undefined}>
      <div className="gp-main">
        {game ? (
          <section className="game-hero" style={hero && show('art') ? { backgroundImage: `url("${hero}")` } : undefined}>
            <div className="gh-shade" />
            {c?.steam && <div className="gh-quit"><HoldButton icon={<IconClose size={16} />} s={{ id: 'quit-game', label: 'Quit game', danger: 'confirm' }} onRun={(_s, hold) => quit(hold)} /></div>}
            <div className="gh-body">
              {logo ? <img className="gh-logo" src={logo} alt={game.name} /> : <h1 className="gh-name">{game.name}</h1>}
              <div className="gh-facts">
                <span className="gh-live"><i />{playedFor(now - game.since)}</span>
                {game.playtime ? <span>{totalHours(game.playtime)}</span> : null}
                {web?.achievements?.total ? <span>Achievements {web.achievements.done} / {web.achievements.total}</span> : null}
              </div>
              {breakDue && <div className="gh-break">You've been playing for {hm(playedMin)}. A short break helps your eyes and hands.</div>}
              {show('highlights') && <Highlights samples={samples} />}
            </div>
          </section>
        ) : last ? (
          <section className="game-hero last" style={lastHero && show('art') ? { backgroundImage: `url("${lastHero}")` } : undefined}>
            <div className="gh-shade" />
            <div className="gh-body">
              <span className="gh-kicker">Last played · {new Date(last.lastPlayed * 1000).toLocaleDateString([], { day: 'numeric', month: 'short' })}{last.playtime ? ` · ${totalHours(last.playtime)}` : ''}</span>
              {lastLogo ? <img className="gh-logo" src={lastLogo} alt={last.name} /> : <h1 className="gh-name">{last.name}</h1>}
              <div className="gh-facts"><button className="btn primary gh-play" onClick={() => void play()}>Play</button><span>or start any game on the PC: this page follows it</span></div>
            </div>
          </section>
        ) : (
          <section className="game-hero idle">
            <div className="gh-body">
              <h1 className="gh-name"><IconGamepad size={30} /> Not playing</h1>
              <div className="gh-facts"><span>Start a game here or on the PC, and this page follows it.</span></div>
            </div>
          </section>
        )}
        {state && show('perf') && <Perf state={state} samples={samples} />}
      </div>
      <div className="gp-side">
        {game && c?.gameKeys && show('keys') && <QuickKeys onToast={onToast} />}
        {c?.audio && show('sound') && <SoundTile className="game-sound" apps={0} onToast={onToast} />}
        {web && show('friends') && (web.friends.length > 0 || (!!web.problem && !web.achievements)) && <Friends data={web} />}
        {!game && show('library') && <SteamTile className="game-lib" onToast={onToast} ignoreRunning={previewAs === 'idle'} />}
      </div>
    </div>
  );
}
