import { useEffect, useState } from 'react';
import { Dialog } from './a11y';
import './gamepage.css';
import { getGameHistory, getNow, getSteam, getSteamCover, getSteamWeb, launchSteam, nowControl, type GameHistory, type NowTrack, type State, type SteamGame, type SteamWebData } from './api';
import { Tile } from './tiles';
import { useVisible } from './devices';
import { IconClose, IconPause, IconPlay, IconSkipBack, IconSkipNext, IconStar } from './icons';

const hm = (min: number) => (min < 60 ? `${Math.round(min)} min` : `${Math.floor(min / 60)} h ${Math.round(min % 60)} min`);

/** What's playing on the PC, in one line, with previous, play/pause and next. Nothing is drawn when nothing plays. */
export function MusicStrip() {
  const visible = useVisible();
  const [t, setT] = useState<NowTrack | null>(null);
  const read = () => void getNow().then((n) => setT(n?.track ?? null)).catch(() => setT(null));
  useEffect(() => {
    if (!visible) return;
    read();
    const id = window.setInterval(read, 4000);
    return () => window.clearInterval(id);
  }, [visible]);
  if (!t) return null;
  const go = (action: 'toggle' | 'next' | 'prev') => void nowControl({ action }).then(() => window.setTimeout(read, 400));
  return (
    <section className="tile game-music" aria-label="Music">
      <div className="gm-text"><b>{t.title || t.playerName}</b>{t.artist && <span>{t.artist}</span>}</div>
      <button onClick={() => go('prev')} disabled={!t.canPrev} aria-label="Previous"><IconSkipBack size={20} /></button>
      <button onClick={() => go('toggle')} disabled={!t.canToggle} aria-label={t.status === 'playing' ? 'Pause' : 'Play'}>{t.status === 'playing' ? <IconPause size={20} /> : <IconPlay size={20} />}</button>
      <button onClick={() => go('next')} disabled={!t.canNext} aria-label="Next"><IconSkipNext size={20} /></button>
    </section>
  );
}

/** What is being played now, and for how long. */
export function GameNowTile({ state, className = '' }: { state: State; className?: string }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 30_000); return () => window.clearInterval(t); }, []);
  const g = state.game;
  return <Tile label="Current game" className={className} live={!!g}>{g ? <><div className="big-s">{g.name}</div><p className="dim note">{hm(Math.max(0, (now - g.since) / 60_000))} this session</p></> : <p className="dim note">Nothing is being played.</p>}</Tile>;
}

/** Steam friends who are online, with the owner's own key. */
export function FriendsTile({ className = '' }: { className?: string }) {
  const visible = useVisible();
  const [d, setD] = useState<SteamWebData | null | undefined>(undefined);
  useEffect(() => { if (!visible) return; const read = () => void getSteamWeb().then(setD); read(); const t = window.setInterval(read, 60_000); return () => window.clearInterval(t); }, [visible]);
  return (
    <Tile label="Friends online" className={className} live={!!d?.friends.length}>
      {d === undefined ? <p className="dim note">Asking Steam…</p> : !d ? <p className="dim note">Add a Steam Web API key in Settings on the PC.</p> : !d.friends.length ? <p className="dim note">No friends online right now.</p>
        : <ul className="gf-list">{d.friends.map((f) => <li key={f.name} data-status={f.status}><i /><b>{f.name}</b><span className={f.game ? 'gf-game' : 'gf-state'}>{f.game ?? f.status}</span></li>)}</ul>}
    </Tile>
  );
}

/** The last 14 days of play and this week's games, from the history kept on the PC. */
/** The same card as a widget for any page. */
export const HistoryTile = ({ className = '' }: { className?: string }) => <HistoryCard className={className} />;

export function HistoryCard({ className = '' }: { className?: string }) {
  const visible = useVisible();
  const [h, setH] = useState<GameHistory | null>(null);
  useEffect(() => {
    if (!visible) return;
    const read = () => void getGameHistory().then(setH).catch(() => {});
    read();
    const id = window.setInterval(read, 60_000);
    return () => window.clearInterval(id);
  }, [visible]);
  if (!h) return null;
  const max = Math.max(60, ...h.days.map((d) => d.minutes));
  const week = h.days.slice(-7).reduce((a, d) => a + d.minutes, 0);
  return (
    <section className={`tile game-history ${className}`}>
      <h3 className="gf-title">Play history <span>{hm(week)} this week</span></h3>
      <div className="gh-bars" role="img" aria-label={`Play time over the last 14 days; ${hm(week)} in the last 7`}>
        {h.days.map((d, i) => <i key={d.day} title={`${d.day}: ${hm(d.minutes)}`} data-week={i >= 7 || undefined} style={{ height: `${Math.max(4, (d.minutes / max) * 100)}%` }} />)}
      </div>
      {h.week.length > 0 ? <p className="gh-week">{h.week.slice(0, 3).map((w) => `${w.name} ${hm(w.minutes)}`).join(' · ')}</p> : <p className="dim note">Sessions show here from now on.</p>}
    </section>
  );
}

const FAV = 'phonebox.gameFavs';
export const loadFavs = (): number[] => { try { const v = JSON.parse(localStorage.getItem(FAV) ?? '[]'); return Array.isArray(v) ? v.filter((x) => Number.isFinite(x)) : []; } catch { return []; } };

export const toggleFav = (id: number): number[] => {
  const f = loadFavs();
  const n = f.includes(id) ? f.filter((x) => x !== id) : [...f, id];
  localStorage.setItem(FAV, JSON.stringify(n));
  return n;
};

/** Every installed game: search, favourites first, download progress. Tap one to start it. */
export function LibrarySheet({ onClose, onToast }: { onClose: () => void; onToast: (t: string, bad?: boolean) => void }) {
  const [games, setGames] = useState<SteamGame[] | null>(null);
  const [q, setQ] = useState('');
  const [favs, setFavs] = useState(loadFavs);
  const [covers, setCovers] = useState<Record<number, string>>({});
  useEffect(() => {
    const read = () => void getSteam(true).then((s) => setGames(s?.games ?? [])).catch(() => setGames([]));
    read();
    const id = window.setInterval(read, 10_000);
    return () => window.clearInterval(id);
  }, []);
  useEffect(() => {
    let live = true;
    void (async () => { for (const g of games ?? []) { if (!live) return; if (!covers[g.id]) { const c = await getSteamCover(g.id); if (live && c) setCovers((m) => ({ ...m, [g.id]: c })); } } })();
    return () => { live = false; };
  }, [games?.length]);
  const fav = (id: number) => setFavs(toggleFav(id));
  const start = async (g: SteamGame) => { const ok = await launchSteam(g.id); onToast(ok ? `Starting ${g.name}…` : `Couldn't start ${g.name}`, !ok); if (ok) onClose(); };
  const list = (games ?? []).filter((g) => g.name.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => Number(favs.includes(b.id)) - Number(favs.includes(a.id)) || b.lastPlayed - a.lastPlayed || a.name.localeCompare(b.name));
  return (
    <Dialog title="All games" onClose={onClose} className="sheet libsheet">
      <input type="search" className="lib-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search games" />
      <div className="lib-grid">
        {list.map((g) => (
          <div key={g.id} className="lib-game">
            <button className="lib-start" disabled={!g.installed} onClick={() => void start(g)} aria-label={`Start ${g.name}`}>
              {covers[g.id] ? <img src={covers[g.id]} alt="" /> : <span>{g.name}</span>}
              {g.download !== undefined && <em>{Math.round(g.download * 100)}%</em>}
            </button>
            <button className="lib-fav" aria-pressed={favs.includes(g.id)} onClick={() => fav(g.id)} aria-label={`${favs.includes(g.id) ? 'Remove' : 'Add'} ${g.name} ${favs.includes(g.id) ? 'from' : 'to'} favourites`}><IconStar size={22} filled={favs.includes(g.id)} /></button>
          </div>
        ))}
        {games && !list.length && <p className="dim note">{q ? 'No game matches.' : 'No games installed.'}</p>}
      </div>
      <div className="foot"><button className="btn" onClick={onClose}><IconClose /> Close</button></div>
    </Dialog>
  );
}
