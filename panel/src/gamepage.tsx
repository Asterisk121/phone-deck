import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import './gamepage.css';
import { gameKey, getShot, getSteam, getSteamArt, getSteamWeb, launchSteam, quitGame, type State, type SteamGame, type SteamWebData } from './api';
import { SoundTile } from './devices';
import { HoldButton } from './HoldButton';
import { HistoryCard, LibrarySheet, MusicStrip } from './gameextras';
import { WidgetNode, type Ctx } from './dashboard';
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

/** The game's artwork. Art that was already here is simply shown; art that arrives after the page fades in. */
function Art({ src }: { src: string | null }) {
  const [first] = useState(src);
  return src ? <div key={src} className={`gh-art${src !== first ? ' late' : ''}`} style={{ backgroundImage: `url("${src}")` }} /> : null;
}
/** The game's name as its own logo, the same way. */
function Name({ src, name }: { src: string | null; name: string }) {
  const [first] = useState(src);
  return src ? <img className={`gh-logo${src !== first ? ' late' : ''}`} src={src} alt={name} /> : <h1 className="gh-name">{name}</h1>;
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
const over = { temp: 0, fps: 0, last: 0 };
/** The owner's alerts: too hot, or too few frames, for 10 seconds; at most one every 5 minutes. */
function alertFor(state: State): string | null {
  const g = state.game!, a = g.alerts, t = Date.now();
  const temp = state.gpu?.[0]?.tempC ?? null;
  const fps = g.fps?.status === 'live' ? g.fps.fps ?? null : null;
  over.temp = a?.temp !== undefined && temp !== null && temp >= a.temp ? over.temp || t : 0;
  over.fps = a?.fps !== undefined && fps !== null && fps < a.fps ? over.fps || t : 0;
  const hot = over.temp > 0 && t - over.temp >= 10_000, slow = over.fps > 0 && t - over.fps >= 10_000;
  if ((!hot && !slow) || t - over.last < 5 * 60_000) return null;
  over.last = t;
  return hot ? `GPU is at ${Math.round(temp!)}°C` : `FPS is down to ${fps}`;
}
/**
 * Called with every update from the PC (App). Keeps one sample every 10 seconds, about the last 2 hours, and returns
 * an alert to show, if one is due.
 */
export function recordSession(state: State | null): string | null {
  const g = state?.game;
  if (!g) { over.temp = over.fps = 0; if (session) { session = null; listeners.forEach((f) => f()); } return null; }
  const alert = alertFor(state!);
  addSample(state!, g);
  return alert;
}
function addSample(state: State, g: NonNullable<State['game']>) {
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

/** The session so far, thinned to what a small chart can show: the app's own game page draws it. */
export function sessionSamples(id: number | undefined) {
  const all = session && session.id === id ? session.samples : [];
  const some = all.filter((_, i) => i % Math.ceil(all.length / 60 || 1) === 0);
  const nums = (f: (s: Sample) => number | null) => some.map(f).filter((x): x is number => x !== null);
  return { cpu: nums((s) => s.cpu), gpu: nums((s) => s.gpu), temp: nums((s) => s.temp), fps: nums((s) => s.fps) };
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
function Perf({ state, samples, playing }: { state: State; samples: Sample[]; playing: boolean }) {
  const g = state.gpu?.[0];
  const f = playing ? state.game?.fps : undefined;
  const fpsCell = f && f.status !== 'off' ? [{
    icon: <IconPulse size={18} />, label: f.status === 'live' && f.low1 ? `FPS · 1% low ${f.low1}` : 'FPS',
    value: f.status === 'live' ? String(f.fps ?? '–') : '–',
    note: f.status === 'blocked' ? 'Turned off' : f.status === 'missing' ? 'Needs setup' : f.status === 'no-permission' ? 'Not allowed yet' : f.status === 'waiting' ? 'Waiting…' : f.frameMs ? `${f.frameMs} ms a frame` : undefined,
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

const ICONS: Record<string, ReactNode> = {
  screenshot: <IconCamera size={18} />, clip: <IconStack size={18} />, record: <span className="rec-dot" />,
  overlay: <IconGamepad size={18} />, discordMute: <IconMic size={18} />, discordDeafen: <IconMute size={18} />,
};
const EXAMPLE = [['screenshot', 'Screenshot'], ['clip', 'Save last 30 s'], ['record', 'Record'], ['overlay', 'Steam overlay'], ['discordMute', 'Discord mute'], ['discordDeafen', 'Discord deafen']].map(([id, label]) => ({ id: id!, label: label! }));

/** The owner's buttons for this game: each presses one key shortcut on the PC, while the game is in front. */
function QuickKeys({ game, example, onToast }: { game: NonNullable<State['game']>; example: boolean; onToast: (t: string, bad?: boolean) => void }) {
  const [shot, setShot] = useState<string | null>(null);
  useEffect(() => { if (!shot) return; const t = window.setTimeout(() => setShot(null), 6000); return () => window.clearTimeout(t); }, [shot]);
  const press = async (b: { id: string; label: string }) => {
    const r = await gameKey(b.id);
    if (!r.ok) return onToast(`${b.label}: ${r.error}`, true);
    if (b.id !== 'screenshot') return onToast(`${b.label} sent`);
    // look for the saved picture for a few seconds, so the phone can say whether it worked
    for (let i = 0; i < 6; i++) {
      await new Promise((f) => window.setTimeout(f, 1200));
      const s = await getShot(r.at - 1000);
      if (s.found) { if (s.art) setShot(s.art); else onToast('Screenshot saved'); return; }
    }
    onToast('Pressed, but no new Steam screenshot was found', true);
  };
  if (!game.input && !example) return <section className="tile game-off"><b>Buttons are off for this game</b><p>In Settings: Layout, Game page</p></section>;
  return (
    <section className="game-keys" aria-label="Game shortcuts">
      {(game.buttons ?? EXAMPLE).map((b) => <button key={b.id} className="gk" onClick={() => void press(b)}>{ICONS[b.id] ?? <IconPulse size={18} />}<span>{b.label}</span></button>)}
      {shot && <button className="gk-shot" onClick={() => setShot(null)} aria-label="Screenshot saved. Tap to hide."><img src={shot} alt="The screenshot just taken" /></button>}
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
/** The unsaved game settings, in the Settings preview: its buttons show at once. */
export interface GamesDraft { per?: Record<string, { input?: boolean; fps?: boolean; buttons?: string[] }>; buttons?: string[]; custom?: { id: string; label: string }[] }
function withDraft(game: NonNullable<State['game']>, d: GamesDraft): NonNullable<State['game']> {
  const p = d.per?.[String(game.id)];
  const ids = p?.buttons ?? d.buttons ?? EXAMPLE.map((b) => b.id);
  const buttons = ids.flatMap((id) => { const label = EXAMPLE.find((b) => b.id === id)?.label ?? d.custom?.find((c) => c.id === id)?.label; return label ? [{ id, label }] : []; });
  const fps = game.fps && (p?.fps ? (game.fps.status === 'blocked' ? { status: 'waiting' as const } : game.fps) : { status: 'blocked' as const });
  return { ...game, input: p?.input === true, buttons, ...(fps ? { fps } : {}) };
}

export function GamePage({ state: live, onToast, breakEvery = 0, previewAs, draft, ctx }: { state: State | null; onToast: (t: string, bad?: boolean) => void; breakEvery?: number; previewAs?: 'playing' | 'idle'; draft?: GamesDraft; ctx: Ctx }) {
  // the last game played: shown when nothing is playing, and used as the example in Settings' "while playing" preview
  const [last, setLast] = useState<SteamGame | null>(null);
  const realGame = live?.game && draft ? withDraft(live.game, draft) : live?.game;
  const state = live && draft && realGame ? { ...live, game: realGame } : live;
  useEffect(() => {
    if (realGame && !previewAs) return;
    const read = () => void getSteam().then((s) => setLast(s?.games.find((g) => g.installed && g.lastPlayed > 0) ?? null)).catch(() => {});
    read();
    const t = window.setInterval(read, 60_000);
    return () => window.clearInterval(t);
  }, [!!realGame, previewAs]);
  const [exampleSince] = useState(() => Date.now() - 25 * 60_000);
  const game: State['game'] = previewAs === 'idle' ? undefined
    : previewAs === 'playing' && !realGame && last ? withDraft({ id: last.id, name: last.name, since: exampleSince, ...(last.playtime ? { playtime: last.playtime } : {}) }, draft ?? {})
    : realGame;
  const hero = useArt(game?.id, 'hero');
  const logo = useArt(game?.id, 'logo');
  const now = useNow(30_000);
  const c = state?.controls;
  // Force quit is only offered when the game is still here a while after it was asked to close
  const [askedAt, setAskedAt] = useState(0);
  const [canForce, setCanForce] = useState(false);
  useEffect(() => { setAskedAt(0); }, [game?.id]);
  useEffect(() => { setCanForce(false); if (!askedAt) return; const t = window.setTimeout(() => setCanForce(true), 8000); return () => window.clearTimeout(t); }, [askedAt]);
  const [allGames, setAllGames] = useState(false);
  // what the owner chose to show (Settings › Layout › Game page); everything is on unless turned off
  const show = (k: 'art' | 'perf' | 'highlights') => state?.display?.game?.[k] !== false;
  const sess = useSession();
  const web = useSteamWeb(game?.id);
  const samples = sess && game && sess.id === game.id ? sess.samples : [];
  const lastHero = useArt(game ? undefined : last?.id, 'hero');
  const lastLogo = useArt(game ? undefined : last?.id, 'logo');
  const tint = useTint(show('art') ? (game ? hero : lastHero) : null);
  // the right-hand side, in the owner's order: one list while playing, another when idle
  const dg = state?.display?.game;
  const side = (game ? dg?.playing : dg?.idle) ?? (game ? ['keys', 'sound', 'friends'] : ['sound', 'friends', 'library']).filter((k) => dg?.[k as 'keys'] !== false);
  const part = (k: string): ReactNode => {
    if (k === 'keys') return game && c?.gameKeys ? <QuickKeys key={k} game={game} example={!!previewAs} onToast={onToast} /> : null;
    if (k === 'sound') return c?.audio ? <SoundTile key={k} className="game-sound" apps={0} onToast={onToast} /> : null;
    if (k === 'music') return c?.nowPlaying ? <MusicStrip key={k} /> : null;
    if (k === 'friends') return web && (web.friends.length > 0 || (!!web.problem && !web.achievements)) ? <Friends key={k} data={web} /> : null;
    if (k === 'library') return <SteamTile key={k} className="game-lib" onToast={onToast} ignoreRunning={previewAs === 'idle'} />;
    if (k === 'history') return <HistoryCard key={k} />;
    if (k === 'achievements') return game && web?.achievements?.total ? (
      <section key={k} className="tile game-ach"><h3 className="gf-title">Achievements <span>{web.achievements.done} / {web.achievements.total}</span></h3>
        <progress max={web.achievements.total} value={web.achievements.done} aria-label="Achievements done" />
        <ul>{web.achievements.recent.map((a) => <li key={a.name + a.at}>{a.name}</li>)}</ul></section>
    ) : null;
    if (k === 'session') return samples.length > 2 ? (
      <section key={k} className="tile game-session"><h3 className="gf-title">This session <span>GPU temperature</span></h3><Spark values={samples.map((x) => x.temp)} /><Highlights samples={samples} /></section>
    ) : null;
    if (k.startsWith('w:')) return <div key={k} className="gp-widget"><WidgetNode id={k.slice(2)} ctx={ctx} /></div>;
    return null;
  };
  const play = async () => {
    if (!last) return;
    const ok = await launchSteam(last.id);
    onToast(ok ? `Starting ${last.name}…` : `Couldn't start ${last.name}`, !ok);
  };
  const quit = async (hold: () => Promise<boolean>) => {
    const r = await quitGame('close', hold);
    if (r === 'cancelled') return;
    onToast(r === 'done' ? `Asked ${game?.name ?? 'the game'} to close` : `Couldn't quit: ${r}`, r !== 'done');
    if (r === 'done') setAskedAt(Date.now());
  };
  const force = async (hold: () => Promise<boolean>) => {
    const r = await quitGame('force', hold);
    if (r !== 'cancelled') onToast(r === 'done' ? 'Force quit' : `Couldn't force quit: ${r}`, r !== 'done');
  };
  // a gentle reminder after the chosen time: one buzz when it's reached, then a quiet line on the card
  const playedMin = game ? (now - game.since) / 60_000 : 0;
  const breakDue = !!game && breakEvery > 0 && playedMin >= breakEvery;
  useEffect(() => { if (breakDue) confirmed(); }, [breakDue, game?.since]);
  return (
    <div className="game-page" style={tint ? ({ '--game-tint': tint } as CSSProperties) : undefined}>
      <div className="gp-main">
        {game ? (
          <section className="game-hero">
            <Art src={show('art') ? hero : null} />
            <div className="gh-shade" />
            {c?.steam && <div className="gh-quit"><HoldButton icon={<IconClose size={16} />} s={{ id: 'quit-game', label: 'Quit game', danger: 'confirm' }} onRun={(_s, hold) => quit(hold)} />{canForce && <HoldButton icon={<IconClose size={16} />} s={{ id: 'force-quit', label: 'Force quit: may lose progress', danger: 'confirm' }} onRun={(_s, hold) => force(hold)} />}</div>}
            <div className="gh-body">
              <Name src={logo} name={game.name} />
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
          <section className="game-hero last">
            <Art src={show('art') ? lastHero : null} />
            <div className="gh-shade" />
            <div className="gh-body">
              <Name src={lastLogo} name={last.name} />
              <div className="gh-facts"><span>Last played {new Date(last.lastPlayed * 1000).toLocaleDateString([], { day: 'numeric', month: 'short' })}</span>{last.playtime ? <span>{totalHours(last.playtime)}</span> : null}</div>
              <div className="gh-facts"><button className="btn primary gh-play" onClick={() => void play()}>Play</button><button className="btn gh-all" onClick={() => setAllGames(true)}>All games</button></div>
            </div>
          </section>
        ) : (
          <section className="game-hero idle">
            <div className="gh-body">
              <h1 className="gh-name"><IconGamepad size={30} /> Not playing</h1>
              <div className="gh-facts"><button className="btn gh-all" onClick={() => setAllGames(true)}>All games</button><span>Start a game here or on the PC, and this page follows it.</span></div>
            </div>
          </section>
        )}
        {state && show('perf') && <Perf state={state} samples={samples} playing={!!game} />}
      </div>
      <div className="gp-side">
        {side.map((k) => part(k))}
      </div>
      {allGames && <LibrarySheet onClose={() => setAllGames(false)} onToast={onToast} />}
    </div>
  );
}
