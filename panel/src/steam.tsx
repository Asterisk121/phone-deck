import { useEffect, useRef, useState } from 'react';
import './steam.css';
import { getSteam, getSteamCover, launchSteam, type SteamState } from './api';
import { Tile } from './tiles';
import { useVisible } from './devices';

/** covers stay cached for the life of the page: they only change when a game updates its art */
const covers = new Map<number, string | null>();

/**
 * Recent Steam games: the covers of the games played most recently, a "Playing" mark on the one running now, and
 * a progress bar on any that are downloading. Tapping a cover starts that game on the PC through Steam.
 */
export function SteamTile({ className = '', onToast, ignoreRunning = false }: { className?: string; onToast: (t: string, bad?: boolean) => void; ignoreRunning?: boolean }) {
  const visible = useVisible();
  const [s, setS] = useState<SteamState | null | undefined>(undefined);
  const [, redraw] = useState(0);
  const starting = useRef(0);
  useEffect(() => {
    if (!visible) return;
    const read = () => void getSteam().then(setS).catch(() => setS(null));
    read();
    const id = window.setInterval(read, 10_000);
    return () => window.clearInterval(id);
  }, [visible]);
  const games = s?.games.filter((g) => g.installed || g.download !== undefined).slice(0, 8) ?? [];
  useEffect(() => {
    for (const g of games) {
      if (covers.has(g.id)) continue;
      covers.set(g.id, null);
      void getSteamCover(g.id).then((c) => { covers.set(g.id, c); redraw((n) => n + 1); });
    }
  }, [games.map((g) => g.id).join(',')]);
  const start = async (id: number, name: string) => {
    if (Date.now() - starting.current < 4000) return; // one start at a time
    starting.current = Date.now();
    const ok = await launchSteam(id);
    onToast(ok ? `Starting ${name}…` : `Couldn't start ${name}`, !ok);
  };
  const runningId = ignoreRunning ? null : s?.running ?? null;
  const running = s?.games.find((g) => g.id === runningId);
  return (
    <Tile label={running ? `Playing ${running.name}` : 'Steam'} className={className} live={!!running}>
      {s === undefined ? <p className="dim note">Reading your Steam library…</p>
        : !s || !s.found ? <p className="dim note">Steam isn't installed on this PC, or hasn't been opened yet.</p>
        : !games.length ? <p className="dim note">No games installed yet.</p>
        : (
          <div className="steam-row">
            {games.map((g) => {
              const cover = covers.get(g.id);
              return (
                <button key={g.id} className={`steam-game${g.id === runningId ? ' on' : ''}`} onClick={() => void start(g.id, g.name)} disabled={!g.installed} aria-label={`Start ${g.name}`}>
                  {cover ? <img src={cover} alt="" draggable={false} /> : <span className="steam-name">{g.name}</span>}
                  {g.id === runningId && <span className="steam-badge">Playing</span>}
                  {g.download !== undefined && <span className="steam-dl" style={{ width: `${Math.round(g.download * 100)}%` }} />}
                </button>
              );
            })}
          </div>
        )}
    </Tile>
  );
}
