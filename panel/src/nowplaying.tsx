import { useCallback, useContext, useEffect, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Dialog } from './a11y';
import { PageActive } from './active';
import { getAudio, getCover, getNow, getSoundDevices, nowControl, setAudio, setPtt, setSoundDevice, type NowPlaying, type SoundDevice, type SoundDevices } from './api';
import { IconCheck, IconMic, IconMicOff, IconMute, IconPause, IconPlay, IconSkipBack, IconSkipNext, IconVolUp } from './icons';
import { Tile } from './tiles';

/** True while this page is on screen, so nothing polls the PC from a hidden page or a locked phone. */
function useShown(): boolean {
  const active = useContext(PageActive);
  const [v, setV] = useState(() => document.visibilityState === 'visible');
  useEffect(() => {
    const on = () => setV(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  return v && active;
}

const clock = (s: number) => {
  const t = Math.max(0, Math.floor(s));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), x = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
};

type Mode = 'mini' | 'strip' | 'compact' | 'column' | 'hero';
/** The layout that suits the tile's real size. Without a measured size (held upright) the roomy one. */
function modeFor(w?: number, h?: number): Mode {
  if (!w || !h) return 'hero';
  if (w < 150 && h < 150) return 'mini';
  if (h < 110) return 'strip';
  if (w < 150) return 'column';
  if (w < 300) return h < 260 ? 'compact' : 'column';
  return 'hero';
}

// ------------------------------------------------------------------------------------------- now playing
export function NowPlayingTile({ width, height, className = '', onToast }: { width?: number; height?: number; className?: string; onToast: (t: string, bad?: boolean) => void }) {
  const shown = useShown();
  const [n, setN] = useState<NowPlaying | null>(null);
  const [failed, setFailed] = useState(false);
  const [cover, setCover] = useState<{ key: string; src: string } | null>(null);
  const [picking, setPicking] = useState(false);
  const [drag, setDrag] = useState<number | null>(null);
  const [, tick] = useState(0);
  const got = useRef(0); // when the last reading arrived, on this phone's clock
  const hold = useRef<{ pos: number; until: number } | null>(null); // a seek the PC has not reported back yet

  const refresh = useCallback(async () => {
    const r = await getNow().catch(() => null);
    if (r) { got.current = performance.now(); setN(r); setFailed(false); } else setFailed(true);
  }, []);
  useEffect(() => {
    if (!shown) return;
    void refresh();
    const id = window.setInterval(() => void refresh(), 2000);
    return () => window.clearInterval(id);
  }, [shown, refresh]);

  const t = n?.track ?? null;
  const key = t?.coverKey ?? null;
  useEffect(() => {
    if (!key) { setCover(null); return; }
    if (!shown) return;
    let live = true;
    void getCover(key).then((src) => { if (live) setCover(src ? { key, src } : null); });
    return () => { live = false; };
  }, [key, shown]);

  const playing = t?.status === 'playing';
  const timed = !!t && t.duration > 0;
  useEffect(() => {
    if (!shown || !playing || !timed) return;
    const id = window.setInterval(() => tick((x) => x + 1), 1000);
    return () => window.clearInterval(id);
  }, [shown, playing, timed]);

  const send = async (b: Parameters<typeof nowControl>[0]) => {
    if (!(await nowControl(b))) onToast('The player did not respond', true);
    window.setTimeout(() => void refresh(), 350);
  };

  const mode = modeFor(width, height);
  if (!n) return <Tile label="Now playing" live={false} className={className}><div className="dim empty-note">{failed ? 'The PC did not answer. Retrying.' : 'Checking what is playing…'}</div></Tile>;
  if (!t) return <Tile label="Now playing" live={false} className={className}><div className="dim empty-note">Nothing is playing on the PC.</div></Tile>;

  // where the track is now: the PC's last reading plus the time since, unless a seek is still on its way
  const since = playing ? (t.serverNow - t.at) / 1000 + (performance.now() - got.current) / 1000 : 0;
  let pos = Math.min(t.duration || Infinity, t.position + Math.max(0, since));
  const h = hold.current;
  if (h) {
    const expected = h.pos + (playing ? (h.until - performance.now() < 0 ? 0 : 8 - (h.until - performance.now()) / 1000) : 0);
    if (performance.now() > h.until || Math.abs(pos - expected) < 3) hold.current = null;
    else pos = Math.min(t.duration, expected);
  }
  const shownPos = drag ?? pos;
  const pct = timed ? (shownPos / t.duration) * 100 : 0;
  const commit = () => {
    if (drag === null) return;
    hold.current = { pos: drag, until: performance.now() + 8000 };
    void send({ action: 'seek', position: Math.round(drag * 10) / 10 });
    setDrag(null);
  };
  const many = n.players.length > 1;
  const title = t.title || t.playerName;
  const showSkip = (width ?? 999) >= 150;
  // a square cover sized from the tile, so a tall tile cannot push the words and keys out
  const art = width && height ? (mode === 'hero' ? Math.min(height - 28, width * 0.42) : mode === 'column' ? Math.max(40, Math.min(height - 186, width - 28)) : mode === 'strip' ? Math.max(36, Math.min(height - 16, 64)) : 0) : 0;
  return (
    <Tile live={false} className={`np ${className}`}>
      <div className="np-in" data-np={mode} data-state={t.status} data-short={height && height < 200 ? '' : undefined} style={art ? ({ '--np-art': `${Math.round(art)}px` } as CSSProperties) : undefined}>
        <div className="np-art" aria-hidden="true" style={cover ? ({ '--art': `url("${cover.src}")` } as CSSProperties) : undefined} data-has={cover ? '' : undefined}>
          {cover ? <img src={cover.src} alt="" draggable={false} /> : <IconPlay size={28} />}
        </div>
        <div className="np-text">
          {many
            ? <button className="np-src" aria-haspopup="dialog" aria-label={`Playing from ${t.playerName}. Choose a player.`} onClick={() => setPicking(true)}><span>{t.playerName}</span><i aria-hidden="true" /></button>
            : <span className="np-src">{t.playerName}</span>}
          <b className="np-t" title={title}>{title}</b>
          {t.artist && <span className="np-a" title={t.artist}>{t.artist}</span>}
        </div>
        {timed && (
          <div className="np-seek">
            <span>{clock(shownPos)}</span>
            <input
              type="range" className="slider" min={0} max={Math.ceil(t.duration)} step={1} value={Math.round(shownPos)} disabled={!t.canSeek}
              aria-label="Position in the track" aria-valuetext={`${clock(shownPos)} of ${clock(t.duration)}`}
              style={{ ['--v' as string]: `${pct.toFixed(1)}%` }}
              onChange={(e) => setDrag(Number(e.target.value))} onPointerUp={commit} onKeyUp={commit} onBlur={() => setDrag(null)}
            />
            <span>{clock(t.duration)}</span>
          </div>
        )}
        <div className="np-keys">
          {showSkip && <button aria-label="Previous track" disabled={!t.canPrev} onClick={() => void send({ action: 'prev' })}><IconSkipBack size={22} /></button>}
          <button className="np-play" aria-label={playing ? 'Pause' : 'Play'} disabled={!t.canToggle} onClick={() => { setN({ ...n, track: { ...t, status: playing ? 'paused' : 'playing' } }); void send({ action: 'toggle' }); }}>{playing ? <IconPause size={24} /> : <IconPlay size={24} />}</button>
          {showSkip && <button aria-label="Next track" disabled={!t.canNext} onClick={() => void send({ action: 'next' })}><IconSkipNext size={22} /></button>}
        </div>
      </div>
      {picking && createPortal(
        <Dialog title="Choose a player" onClose={() => setPicking(false)} className="sheet">
          <div className="dev-list" role="radiogroup" aria-label="Player">
            <button role="radio" aria-checked={!n.selected} className="dev" onClick={() => { void send({ player: null }); setPicking(false); }}><span className="dev-n">Automatic<small>Whatever Windows says is playing</small></span>{!n.selected && <IconCheck size={18} />}</button>
            {n.players.map((p) => (
              <button key={p.id} role="radio" aria-checked={n.selected === p.id} className="dev" onClick={() => { void send({ player: p.id }); setPicking(false); }}>
                <span className="dev-n">{p.name}<small>{p.status === 'playing' ? 'Playing' : p.status === 'paused' ? 'Paused' : 'Stopped'}</small></span>{n.selected === p.id && <IconCheck size={18} />}
              </button>
            ))}
          </div>
          <div className="foot"><button className="btn" onClick={() => setPicking(false)}>Close</button></div>
        </Dialog>, document.body,
      )}
    </Tile>
  );
}

// ------------------------------------------------------------------------------------------- sound devices
/** "Headphones (JBL TUNE 305C USB-C)" reads better as a name and a smaller detail. */
function splitName(name: string): [string, string] {
  const i = name.indexOf(' (');
  return i > 0 && name.endsWith(')') ? [name.slice(0, i), name.slice(i + 2, -1)] : [name, ''];
}

function DeviceRows({ list, label, onPick }: { list: SoundDevice[]; label: string; onPick: (d: SoundDevice) => void }) {
  return (
    <div className="dev-list" role="radiogroup" aria-label={label}>
      {list.map((d) => {
        const [a, b] = splitName(d.name);
        return <button key={d.id} role="radio" aria-checked={d.isDefault} className="dev" onClick={() => { if (!d.isDefault) onPick(d); }}><span className="dev-n"><span>{a}</span>{b && <small>{b}</small>}</span>{d.isDefault && <IconCheck size={18} />}</button>;
      })}
    </div>
  );
}

export function SoundDevicesTile({ height, className = '', onToast }: { height?: number; className?: string; onToast: (t: string, bad?: boolean) => void }) {
  const shown = useShown();
  const [d, setD] = useState<SoundDevices | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const refresh = useCallback(async () => {
    const r = await getSoundDevices().catch(() => null);
    if (r) { setD(r); setFailed(false); } else setFailed(true);
  }, []);
  useEffect(() => {
    if (!shown) return;
    void refresh();
    const id = window.setInterval(() => void refresh(), 6000);
    return () => window.clearInterval(id);
  }, [shown, refresh]);
  const pick = async (x: SoundDevice) => {
    const mark = (l: SoundDevice[]) => (l.some((y) => y.id === x.id) ? l.map((y) => ({ ...y, isDefault: y.id === x.id })) : l);
    setD((p) => (p ? { outputs: mark(p.outputs), inputs: mark(p.inputs) } : p));
    if (!(await setSoundDevice(x.id))) onToast('The PC could not switch to that device', true);
    void refresh();
  };
  if (!d) return <Tile label="Audio devices" live={false} className={className}><div className="dim empty-note">{failed ? 'The PC did not answer. Retrying.' : 'Reading the devices…'}</div></Tile>;
  const cur = d.outputs.find((x) => x.isDefault);
  const small = !!height && height < 110;
  const sheet = open && createPortal(
    <Dialog title="Audio devices" onClose={() => setOpen(false)} className="sheet">
      <h3 className="dev-h">Output</h3>
      <DeviceRows list={d.outputs} label="Output" onPick={(x) => void pick(x)} />
      {d.inputs.length > 0 && <><h3 className="dev-h">Microphone</h3><DeviceRows list={d.inputs} label="Microphone" onPick={(x) => void pick(x)} /></>}
      <div className="foot"><button className="btn" onClick={() => setOpen(false)}>Done</button></div>
    </Dialog>, document.body,
  );
  if (small) {
    return (
      <Tile label="Audio devices" live={false} className={`devs ${className}`}>
        <button className="dev dev-cur" aria-haspopup="dialog" aria-label={`Output: ${cur?.name ?? 'none'}. Choose a device.`} onClick={() => setOpen(true)}><span className="dev-n">{cur ? splitName(cur.name)[0] : 'No output'}</span></button>
        {sheet}
      </Tile>
    );
  }
  return (
    <Tile label="Audio devices" live={false} className={`devs ${className}`}>
      <div className="dev-scroll">
        <DeviceRows list={d.outputs} label="Output" onPick={(x) => void pick(x)} />
        {d.inputs.length > 1 && <><h3 className="dev-h">Microphone</h3><DeviceRows list={d.inputs} label="Microphone" onPick={(x) => void pick(x)} /></>}
      </div>
    </Tile>
  );
}

// ------------------------------------------------------------------------------------------- panic mute and push-to-talk
/** The microphone and mute state, read every few seconds while the tile is on screen. */
function useFlags() {
  const shown = useShown();
  const [f, setF] = useState<{ muted: boolean; micMuted: boolean; panicked: boolean } | null>(null);
  const refresh = useCallback(async () => {
    const a = await getAudio().catch(() => null);
    if (a) setF({ muted: a.muted, micMuted: a.micMuted, panicked: !!a.panicked });
  }, []);
  useEffect(() => {
    if (!shown) return;
    void refresh();
    const id = window.setInterval(() => void refresh(), 3000);
    return () => window.clearInterval(id);
  }, [shown, refresh]);
  return { f, setF, refresh };
}

export function PanicTile({ className = '', onToast }: { className?: string; onToast: (t: string, bad?: boolean) => void }) {
  const { f, setF, refresh } = useFlags();
  const on = !!f?.panicked;
  const press = async () => {
    setF((p) => (p ? { ...p, panicked: !on, ...(on ? {} : { muted: true, micMuted: true }) } : p));
    if (!(await setAudio({ panic: !on }))) onToast('The PC would not change the sound', true);
    void refresh();
  };
  return (
    <Tile label="Panic mute" live={false} className={`panic ${className}`}>
      <button className="big-key" data-on={on ? '' : undefined} aria-pressed={on} aria-label={on ? 'Everything is muted. Tap to restore the sound.' : 'Mute the speakers and the microphone'} onClick={() => void press()}>
        {on ? <IconVolUp size={26} /> : <IconMute size={26} />}<span className="w">{on ? 'Restore' : 'Mute all'}</span><span className="s" aria-hidden="true">{on ? 'Restore' : 'Mute'}</span>
      </button>
    </Tile>
  );
}

/** How long a finger rests before it counts as a hold and not as the start of a swipe, and how far it may move in that time. */
const HOLD_MS = 180, HOLD_SLOP = 12;

/** Hold to talk. The phone renews the hold while the finger is down; if it stops, the PC closes the microphone by itself. */
export function TalkTile({ className = '', onToast }: { className?: string; onToast: (t: string, bad?: boolean) => void }) {
  const { f, refresh } = useFlags();
  const [talking, setTalking] = useState(false);
  const [holding, setHolding] = useState(false); // from the press on, so App.tsx knows this finger is no longer turning the page
  const pressed = useRef<{ x: number; y: number; timer: number } | null>(null); // down, but not yet a hold
  const held = useRef(false);
  const timer = useRef<number | undefined>(undefined);

  const forget = () => { window.clearTimeout(pressed.current?.timer); pressed.current = null; };

  const stop = useCallback(() => {
    forget();
    setHolding(false);
    if (!held.current) return;
    held.current = false;
    window.clearInterval(timer.current);
    setTalking(false);
    void setPtt(false).finally(() => void refresh());
  }, [refresh]);

  const start = async () => {
    forget();
    if (held.current) return;
    held.current = true;
    setHolding(true);
    const r = await setPtt(true);
    if (!held.current) { void setPtt(false); return; } // already let go
    if (r !== 'open') {
      held.current = false;
      onToast(r === 'live' ? 'The microphone is already live' : 'The PC would not open the microphone', r !== 'live');
      return;
    }
    setTalking(true);
    navigator.vibrate?.(15);
    timer.current = window.setInterval(() => { void setPtt(true).then((x) => { if (x !== 'open') stop(); }); }, 800);
  };

  useEffect(() => {
    const hide = () => { if (document.visibilityState !== 'visible') stop(); };
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('blur', stop);
    return () => { document.removeEventListener('visibilitychange', hide); window.removeEventListener('blur', stop); stop(); };
  }, [stop]);

  const live = f ? !f.micMuted : false;
  const word = talking ? 'Talking' : live ? 'Mic is live' : 'Hold to talk';
  return (
    <Tile label="Push to talk" live={false} className={`talk ${className}`}>
      <button
        className="big-key ptt-key" data-hold={holding ? '' : undefined} data-on={talking ? '' : undefined} data-live={live && !talking ? '' : undefined} aria-pressed={talking}
        aria-label={live && !talking ? 'The microphone is already live' : 'Press and hold to talk'}
        onPointerDown={(e: RPointerEvent<HTMLButtonElement>) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          forget();
          pressed.current = { x: e.clientX, y: e.clientY, timer: window.setTimeout(() => void start(), HOLD_MS) };
        }}
        onPointerMove={(e) => { const p = pressed.current; if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > HOLD_SLOP) forget(); }}
        onPointerUp={() => { if (pressed.current) onToast(live ? 'The microphone is already live' : 'Keep holding to talk'); stop(); }} onPointerCancel={stop} onLostPointerCapture={stop}
        onKeyDown={(e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); void start(); } }}
        onKeyUp={(e) => { if (e.key === ' ' || e.key === 'Enter') stop(); }}
        onBlur={stop} onContextMenu={(e) => e.preventDefault()}
      >
        {talking || live ? <IconMic size={26} /> : <IconMicOff size={26} />}<span className="w">{word}</span><span className="s" aria-hidden="true">{talking ? 'Talking' : live ? 'Live' : 'Talk'}</span>
      </button>
    </Tile>
  );
}
