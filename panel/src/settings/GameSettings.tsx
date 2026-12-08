import { useEffect, useState, type ReactNode } from 'react';
import { WIDGETS, type Cfg } from '../catalog';
import { IconArrowDown, IconArrowUp, IconClose } from '../icons';
import { api } from './SettingsApp';

/** Everything the owner sets for games (config.games). The whole object is written at once, without empty parts. */
interface Games {
  per?: Record<string, { input?: boolean; fps?: boolean; buttons?: string[] }>;
  buttons?: string[];
  custom?: { id: string; label: string; keys: string }[];
  alerts?: { temp?: number; fps?: number };
  history?: boolean;
  others?: { id: number; name: string; path: string }[];
}
type Set_ = (path: string, value: unknown) => void;
const BUILTIN: Record<string, string> = { screenshot: 'Screenshot', clip: 'Save last 30 s', record: 'Record', overlay: 'Steam overlay', discordMute: 'Discord mute', discordDeafen: 'Discord deafen' };
const OTHER_BASE = 9_000_000_000;

function tidy(g: Games): Games | undefined {
  const per = Object.fromEntries(Object.entries(g.per ?? {}).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined && x !== false))]).filter(([, v]) => Object.keys(v as object).length));
  const alerts = Object.fromEntries(Object.entries(g.alerts ?? {}).filter(([, x]) => x !== undefined));
  const out: Games = {
    ...(Object.keys(per).length ? { per: per as Games['per'] } : {}), ...(g.buttons ? { buttons: g.buttons } : {}), ...(g.custom?.length ? { custom: g.custom } : {}),
    ...(Object.keys(alerts).length ? { alerts } : {}), ...(g.history === false ? { history: false } : {}), ...(g.others?.length ? { others: g.others } : {}),
  };
  return Object.keys(out).length ? out : undefined;
}

/** An ordered list: drag a row, or use its arrows. */
function OrderList({ items, label, onChange }: { items: string[]; label: (id: string) => string; onChange: (next: string[]) => void }) {
  const [drag, setDrag] = useState<number | null>(null);
  const move = (from: number, to: number) => { if (to < 0 || to >= items.length || from === to) return; const n = [...items]; const [x] = n.splice(from, 1); n.splice(to, 0, x!); onChange(n); };
  return (
    <ol className="order-list">
      {items.map((id, i) => (
        <li key={id} draggable data-drag={drag === i || undefined} onDragStart={() => setDrag(i)} onDragEnd={() => setDrag(null)} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (drag !== null) move(drag, i); setDrag(null); }}>
          <span>{label(id)}</span>
          <button className="btn quiet icon" disabled={i === 0} onClick={() => move(i, i - 1)} aria-label={`Move ${label(id)} up`}><IconArrowUp size={18} /></button>
          <button className="btn quiet icon" disabled={i === items.length - 1} onClick={() => move(i, i + 1)} aria-label={`Move ${label(id)} down`}><IconArrowDown size={18} /></button>
          <button className="btn quiet icon" onClick={() => onChange(items.filter((x) => x !== id))} aria-label={`Remove ${label(id)}`}><IconClose size={18} /></button>
        </li>
      ))}
    </ol>
  );
}
function Fold({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return <details className="more gs-fold"><summary>{title}{note && <small>{note}</small>}</summary><div className="more-body">{children}</div></details>;
}

/** The game page's own parts, in the two views. Any other widget can be added too. */
const PARTS: Record<'playing' | 'idle', string[]> = { playing: ['keys', 'sound', 'music', 'friends', 'achievements', 'session', 'library'], idle: ['library', 'history', 'sound', 'music', 'friends'] };
const FIRST: Record<'playing' | 'idle', string[]> = { playing: ['keys', 'sound', 'friends'], idle: ['sound', 'friends', 'library'] };
const PART_NAME: Record<string, string> = { keys: 'Quick buttons', sound: 'Volume and mixer', music: 'Music', friends: 'Friends online', achievements: 'Latest achievements', session: 'Session graph', library: 'Game library', history: 'Play history' };
/** widgets that are already game page parts */
const DOUBLE = new Set(['sound', 'steam', 'play-history', 'steam-friends', 'game-now']);

export function GameParts({ d, set, idle }: { d: Cfg; set: Set_; idle: boolean }) {
  const g = (d.display?.game ?? {}) as Record<string, boolean | undefined> & { playing?: string[]; idle?: string[] };
  const view = idle ? 'idle' : 'playing';
  const side = g[view] ?? FIRST[view].filter((k) => g[k] !== false);
  const save = (v: string[]) => set(`display.game.${view}`, v);
  const name = (k: string) => PART_NAME[k] ?? WIDGETS.find((w) => `w:${w.id}` === k)?.title ?? k;
  const more = WIDGETS.filter((w) => !DOUBLE.has(w.id) && !side.includes(`w:${w.id}`)).sort((a, b) => a.title.localeCompare(b.title));
  return (
    <div className="gs-parts">
      <div className="gs-checks">
        {([['art', 'Game artwork'], ['perf', 'Performance numbers'], ['highlights', 'Session highlights']] as const).map(([k, l]) => (
          <label key={k} className="chip-check"><input type="checkbox" checked={g[k] !== false} onChange={(e) => set(`display.game.${k}`, e.target.checked ? undefined : false)} />{l}</label>
        ))}
      </div>
      <h3 className="gh">Widgets on the right, {idle ? 'when nothing is playing' : 'while playing'}</h3>
      <OrderList items={side} label={name} onChange={save} />
      {side.length < 6 && (
        <select value="" onChange={(e) => e.target.value && save([...side, e.target.value])} aria-label="Add a widget">
          <option value="">Add a widget…</option>
          <optgroup label="Game widgets">{PARTS[view].filter((k) => !side.includes(k)).map((k) => <option key={k} value={k}>{PART_NAME[k]}</option>)}</optgroup>
          <optgroup label="All widgets">{more.map((w) => <option key={w.id} value={`w:${w.id}`}>{w.title}</option>)}</optgroup>
        </select>
      )}
      {side.length > 3 && <p className="help">Three fit comfortably. More make each one smaller.</p>}
    </div>
  );
}

export function GameSettings({ d, set }: { d: Cfg; set: Set_ }) {
  const g = (d.games ?? {}) as Games;
  const save = (p: Partial<Games>) => set('games', tidy({ ...g, ...p }));
  const [known, setKnown] = useState<{ id: number; name: string; antiCheat: boolean }[]>([]);
  const [who, setWho] = useState('');
  const [nb, setNb] = useState({ label: '', keys: '' });
  const [found, setFound] = useState<{ name: string; path: string; on: boolean }[] | null>(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [cleared, setCleared] = useState('');
  useEffect(() => { void api<{ games: { id: number; name: string; antiCheat: boolean }[] }>('GET', '/api/settings/games').then((r) => { if (r.status === 200) setKnown(r.data.games); }).catch(() => {}); }, []);
  const custom = g.custom ?? [], others = g.others ?? [];
  // games added just now show at once; ones removed just now are gone at once
  const games = [...known.filter((k) => k.id <= OTHER_BASE || others.some((o) => o.id === k.id)), ...others.filter((o) => !known.some((k) => k.id === o.id)).map((o) => ({ id: o.id, name: o.name, antiCheat: false }))];
  const per = (id: number | string, p: { input?: boolean; fps?: boolean; buttons?: string[] }) => save({ per: { ...g.per, [id]: { ...g.per?.[id], ...p } } });
  const all = Object.keys(BUILTIN);
  const label = (id: string) => BUILTIN[id] ?? custom.find((c) => c.id === id)?.label ?? id;
  const mine = who ? g.per?.[who]?.buttons : g.buttons;
  const list = mine ?? g.buttons ?? all;
  const setList = (v: string[]) => (who ? per(who, { buttons: v }) : save({ buttons: v }));
  const rest = [...all, ...custom.map((c) => c.id)].filter((id) => !list.includes(id));
  const addGames = (items: { name: string; path: string }[]) => {
    let next = Math.max(OTHER_BASE, ...others.map((o) => o.id));
    const add = items.filter((i) => !others.some((o) => o.path.toLowerCase() === i.path.toLowerCase())).map((i) => ({ id: ++next, name: i.name.slice(0, 60), path: i.path }));
    if (add.length) save({ others: [...others, ...add].slice(0, 30) });
    setMsg(add.length ? `${add.length === 1 ? add[0]!.name : `${add.length} games`} added. Review and save to put ${add.length === 1 ? 'it' : 'them'} on the phone.` : 'Already in the list.');
  };
  const pick = async (kind: 'program' | 'folder') => {
    setBusy(kind); setMsg(''); setFound(null);
    const r = await api<{ path?: string | null; games?: { name: string; path: string }[]; error?: string }>('POST', '/api/settings/games/pick', { kind }).catch(() => ({ status: 0, data: {} as { path?: string | null; games?: { name: string; path: string }[]; error?: string } }));
    setBusy('');
    if (r.status !== 200) return setMsg(r.data.error ?? 'That did not work.');
    if (!r.data.path) return;
    if (kind === 'program') { const f = r.data.path.split('\\').pop()!.replace(/\.exe$/i, ''); return addGames([{ name: f, path: r.data.path }]); }
    const fresh = (r.data.games ?? []).filter((x) => !others.some((o) => o.path.toLowerCase() === x.path.toLowerCase()));
    if (fresh.length) setFound(fresh.map((x) => ({ ...x, on: true }))); else setMsg('No new games were found in that folder.');
  };
  const removeCustom = (id: string) => save({
    custom: custom.filter((c) => c.id !== id), ...(g.buttons ? { buttons: g.buttons.filter((x) => x !== id) } : {}),
    per: Object.fromEntries(Object.entries(g.per ?? {}).map(([k, v]) => [k, v.buttons ? { ...v, buttons: v.buttons.filter((x) => x !== id) } : v])),
  });
  const ready = Object.values(g.per ?? {}).filter((p) => p.input || p.fps).length;
  return (
    <div className="game-settings">
      <Fold title="Games" note={`${games.length} games${others.length ? `, ${others.length} added by you` : ''}`}>
        <div className="row-btns">
          <button className="btn" disabled={!!busy} onClick={() => void pick('folder')}>{busy === 'folder' ? 'Choose in the Windows window…' : 'Scan a folder for games'}</button>
          <button className="btn" disabled={!!busy} onClick={() => void pick('program')}>{busy === 'program' ? 'Choose in the Windows window…' : 'Add one game'}</button>
        </div>
        {msg && <p className="help" role="status">{msg}</p>}
        {found && (
          <div className="gs-found">
            <p className="help">Found {found.length}. Untick what isn’t a game; you can change the names.</p>
            {found.map((f, i) => (
              <div className="inline" key={f.path}>
                <input type="checkbox" checked={f.on} aria-label={`Add ${f.name}`} onChange={(e) => setFound(found.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)))} />
                <input type="text" maxLength={60} value={f.name} aria-label="Name" onChange={(e) => setFound(found.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                <small className="mono">{f.path}</small>
              </div>
            ))}
            <div className="row-btns"><button className="btn primary" disabled={!found.some((f) => f.on && f.name.trim())} onClick={() => { addGames(found.filter((f) => f.on && f.name.trim())); setFound(null); }}>Add ticked games</button><button className="btn quiet" onClick={() => setFound(null)}>Cancel</button></div>
          </div>
        )}
        {others.length > 0 && <>
          <h3 className="gh">Added by you</h3>
          {others.map((o) => (
            <div className="inline" key={o.id}>
              <input type="text" maxLength={60} value={o.name} aria-label="Game name" onChange={(e) => save({ others: others.map((x) => (x.id === o.id ? { ...x, name: e.target.value } : x)) })} />
              <small className="mono">{o.path}</small>
              <button className="btn quiet" onClick={() => save({ others: others.filter((x) => x.id !== o.id), per: Object.fromEntries(Object.entries(g.per ?? {}).filter(([k]) => k !== String(o.id))) })}>Remove</button>
            </div>
          ))}
        </>}
        <p className="help">Steam games show by themselves. Some other launchers won’t let a game start this way.</p>
      </Fold>

      <Fold title="Quick buttons and FPS" note={ready ? `on in ${ready} ${ready === 1 ? 'game' : 'games'}` : 'off in every game'}>
        <p className="help">Choose the games that may use them. Leave games with anti-cheat off: we can’t promise how it reacts, and a ban can’t be undone.</p>
        <ul className="game-list">
          {games.map((x) => {
            const p = g.per?.[x.id] ?? {};
            return (
              <li key={x.id} className="gl-row">
                <span className="gl-name"><b>{x.name}</b>{x.antiCheat && <small data-warn>Anti-cheat</small>}</span>
                <label className="chip-check"><input type="checkbox" checked={!!p.input} onChange={(e) => per(x.id, { input: e.target.checked || undefined })} />Buttons</label>
                <label className="chip-check"><input type="checkbox" checked={!!p.fps} onChange={(e) => per(x.id, { fps: e.target.checked || undefined })} />FPS</label>
              </li>
            );
          })}
        </ul>
        {!d.controls?.gameKeys && <p className="help">The buttons also need <b>Game shortcut buttons</b>, in the Steam games widget.</p>}
        <h3 className="gh">Which buttons</h3>
        <div className="inline">
          <select value={who} onChange={(e) => setWho(e.target.value)} aria-label="Buttons for">
            <option value="">In every game</option>
            {games.map((x) => <option key={x.id} value={String(x.id)}>Only in {x.name}{g.per?.[x.id]?.buttons ? ' (its own)' : ''}</option>)}
          </select>
          {who && mine && <button className="btn quiet" onClick={() => per(who, { buttons: undefined })}>Use the same as every game</button>}
        </div>
        <OrderList items={list} label={label} onChange={setList} />
        {rest.length > 0 && list.length < 9 && <select value="" onChange={(e) => e.target.value && setList([...list, e.target.value])} aria-label="Add a button"><option value="">Add a button…</option>{rest.map((id) => <option key={id} value={id}>{label(id)}</option>)}</select>}
        <h3 className="gh">Make a button</h3>
        {custom.map((c) => <div className="inline" key={c.id}><b>{c.label}</b> <span className="mono">{c.keys}</span><button className="btn quiet" onClick={() => removeCustom(c.id)}>Remove</button></div>)}
        {custom.length < 12 && (
          <div className="inline">
            <input type="text" maxLength={20} value={nb.label} onChange={(e) => setNb({ ...nb, label: e.target.value })} placeholder="Name, like Map" aria-label="Button name" />
            <input type="text" maxLength={40} value={nb.keys} onChange={(e) => setNb({ ...nb, keys: e.target.value })} placeholder="Keys, like Ctrl+Shift+F9" aria-label="Keys" />
            <button className="btn" disabled={!nb.label.trim() || !nb.keys.trim()} onClick={() => { const id = `c-${Date.now().toString(36)}`; const next = [...custom, { id, label: nb.label.trim(), keys: nb.keys.trim() }]; const room = list.length < 9; save({ custom: next, ...(room && !who ? { buttons: [...list, id] } : {}), ...(room && who ? { per: { ...g.per, [who]: { ...g.per?.[who], buttons: [...list, id] } } } : {}) }); setNb({ label: '', keys: '' }); }}>Add</button>
          </div>
        )}
      </Fold>

      <Fold title="Alerts and play history">
        <div className="inline">
          <label>Buzz when the GPU is over <input type="number" min={50} max={110} value={g.alerts?.temp ?? ''} onChange={(e) => save({ alerts: { ...g.alerts, temp: e.target.value === '' ? undefined : Number(e.target.value) } })} /> °C</label>
          <label>or FPS is under <input type="number" min={10} max={240} value={g.alerts?.fps ?? ''} onChange={(e) => save({ alerts: { ...g.alerts, fps: e.target.value === '' ? undefined : Number(e.target.value) } })} /></label>
        </div>
        <label className="chip-check"><input type="checkbox" checked={g.history !== false} onChange={(e) => save({ history: e.target.checked ? undefined : false })} />Keep a play history on this PC</label>
        <div className="row-btns"><button className="btn quiet" onClick={() => void api('DELETE', '/api/settings/games/history').then((r) => setCleared(r.status === 200 ? 'History cleared.' : 'That did not work.'))}>Clear history</button>{cleared && <span role="status">{cleared}</span>}</div>
      </Fold>
    </div>
  );
}
