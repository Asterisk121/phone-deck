import { useEffect, useState, type ReactNode } from 'react';
import './gamepage.css';
import { getSteam, getSteamArt, launchSteam, type State, type SteamGame } from './api';
import { SoundTile } from './devices';
import { SoundDevicesTile } from './nowplaying';
import { SteamTile } from './steam';
import { IconCpu, IconGamepad, IconGpu, IconMemory, IconThermo } from './icons';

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

function useNow(ms: number) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), ms); return () => window.clearInterval(t); }, [ms]);
  return now;
}

const playedFor = (ms: number) => {
  const m = Math.max(0, Math.floor(ms / 60_000));
  return m < 1 ? 'Just started' : m < 60 ? `Playing for ${m} min` : `Playing for ${Math.floor(m / 60)} h ${m % 60} min`;
};
const gb = (bytes: number) => `${bytes >= 1e11 ? Math.round(bytes / 1e9) : (bytes / 1e9).toFixed(1)} GB on disk`;

/** CPU, GPU and memory at a glance, like a performance overlay but on the phone, so nothing covers the game. */
function Perf({ state }: { state: State }) {
  const g = state.gpu?.[0];
  const cells: { icon: ReactNode; label: string; value: string; unit?: string; warn?: boolean }[] = [
    { icon: <IconCpu size={18} />, label: 'CPU', value: `${Math.round(state.metrics.cpuPercent)}%`, warn: state.metrics.cpuPercent > 90 },
    ...(g ? [{ icon: <IconGpu size={18} />, label: 'GPU', value: `${Math.round(g.loadPercent)}%`, warn: g.loadPercent > 97 }] : []),
    ...(g && g.tempC !== null ? [{ icon: <IconThermo size={18} />, label: 'Temp', value: `${Math.round(g.tempC)}°C`, warn: g.tempC >= 85 }] : []),
    ...(g && g.memTotalMB ? [{ icon: <IconGpu size={18} />, label: 'VRAM', value: (g.memUsedMB / 1024).toFixed(1), unit: 'GB' }] : []),
    { icon: <IconMemory size={18} />, label: 'RAM', value: `${Math.round(state.metrics.memUsedPercent)}%`, warn: state.metrics.memUsedPercent > 90 },
  ];
  return (
    <section className="game-perf" aria-label="Performance">
      {cells.map((c) => (
        <div key={c.label} className={`gp-cell${c.warn ? ' warn' : ''}`}>
          <span className="gp-label">{c.icon}{c.label}</span>
          <b className="gp-value">{c.value}{c.unit && <small>{c.unit}</small>}</b>
        </div>
      ))}
    </section>
  );
}

/**
 * The game page. While a Steam game runs (started from the phone or straight from the PC) it shows that game:
 * its artwork, how long this session has lasted, its size, and around it what you'd reach for mid-game:
 * performance, the volume and microphone, and which speakers or headset is in use. When nothing is playing it
 * shows the library, to start one.
 */
export function GamePage({ state, onToast }: { state: State | null; onToast: (t: string, bad?: boolean) => void }) {
  const game = state?.game;
  const hero = useArt(game?.id, 'hero');
  const logo = useArt(game?.id, 'logo');
  const now = useNow(30_000);
  const c = state?.controls;
  // when nothing is playing, the big card shows the last game played, ready to start again
  const [last, setLast] = useState<SteamGame | null>(null);
  useEffect(() => {
    if (game) return;
    const read = () => void getSteam().then((s) => setLast(s?.games.find((g) => g.installed && g.lastPlayed > 0) ?? null)).catch(() => {});
    read();
    const t = window.setInterval(read, 60_000);
    return () => window.clearInterval(t);
  }, [!!game]);
  const lastHero = useArt(game ? undefined : last?.id, 'hero');
  const lastLogo = useArt(game ? undefined : last?.id, 'logo');
  const play = async () => {
    if (!last) return;
    const ok = await launchSteam(last.id);
    onToast(ok ? `Starting ${last.name}…` : `Couldn't start ${last.name}`, !ok);
  };
  return (
    <div className="game-page">
      <div className="gp-main">
        {game ? (
          <section className="game-hero" style={hero ? { backgroundImage: `url("${hero}")` } : undefined}>
            <div className="gh-shade" />
            <div className="gh-body">
              {logo ? <img className="gh-logo" src={logo} alt={game.name} /> : <h1 className="gh-name">{game.name}</h1>}
              <div className="gh-facts">
                <span className="gh-live"><i />{playedFor(now - game.since)}</span>
                {game.size ? <span>{gb(game.size)}</span> : null}
              </div>
            </div>
          </section>
        ) : last ? (
          <section className="game-hero last" style={lastHero ? { backgroundImage: `url("${lastHero}")` } : undefined}>
            <div className="gh-shade" />
            <div className="gh-body">
              <span className="gh-kicker">Last played · {new Date(last.lastPlayed * 1000).toLocaleDateString([], { day: 'numeric', month: 'short' })}</span>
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
        {state && <Perf state={state} />}
      </div>
      <div className="gp-side">
        {c?.audio && <SoundTile className="game-sound" apps={1} onToast={onToast} />}
        {c?.audioDevices && <SoundDevicesTile className="game-devs" onToast={onToast} />}
        <SteamTile className="game-lib" onToast={onToast} />
      </div>
    </div>
  );
}
