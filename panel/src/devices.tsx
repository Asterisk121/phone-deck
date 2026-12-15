import { Fragment, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { PageActive } from './active';
import { Dialog } from './a11y';
import { getAudio, getCameraAccess, getLevel, sendScreenInput, setAudio, setCameraAccess, watchCamera, type AudioState, type PowerAction, type ScreenEvent, type State } from './api';
import { HoldButton } from './HoldButton';
import { IconBluetooth, IconCamera, IconCameraOff, IconChevronLeft, IconClose, IconMic, IconMicOff, IconMute, IconSliders, IconVolUp } from './icons';
import { level, Meter, Tile } from './tiles';
import { evenRows, FitRows, PowerTile, useFit } from './widgets';

/** Whether the Devices page has anything to show. */
export const hasDevices = (s: State | null) => !!s && !!(s.controls?.audio || s.controls?.cameraAccess || s.controls?.power?.length || s.deviceBatteries?.length || s.cameras?.length);

/** True while the page is on screen, so polling and video stop when the phone is locked or another app is in front. */
export function useVisible(): boolean {
  const active = useContext(PageActive);
  const [v, setV] = useState(() => document.visibilityState === 'visible');
  useEffect(() => {
    const on = () => setV(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  return v && active;
}

// ------------------------------------------------------------------------------------------- sound
/** A slider that follows the PC while you are not touching it and sends while you drag, at most every 120 ms. */
function Slider({ label, value, onChange, disabled = false }: { label: string; value: number; onChange: (v: number) => void; disabled?: boolean }) {
  const [local, setLocal] = useState<number | null>(null);
  const last = useRef(0);
  const shown = local ?? value;
  const send = (v: number, force = false) => {
    const now = performance.now();
    if (force || now - last.current > 120) { last.current = now; onChange(v); }
  };
  return (
    <input
      type="range" className="slider" min={0} max={100} step={1}
      aria-label={label} aria-valuetext={`${Math.round(shown * 100)} percent`}
      value={Math.round(shown * 100)} disabled={disabled}
      onChange={(e) => { const v = Number(e.target.value) / 100; setLocal(v); send(v); }}
      onPointerUp={() => { if (local !== null) { send(local, true); setLocal(null); } }}
      onKeyUp={() => { if (local !== null) { send(local, true); setLocal(null); } }}
      onBlur={() => setLocal(null)}
      style={{ ['--v' as string]: `${Math.round(shown * 100)}%` }}
    />
  );
}

const BARS = 16;

/**
 * How loud the PC is right now, drawn as 16 bars (the left channel on the left half, the right on the right).
 * Only a loudness number comes from the PC; nothing is recorded and no sound is sent. The bars take their height from
 * that number with a little life added so they read as a level display.
 */
function Visualizer({ visible, muted }: { visible: boolean; muted: boolean }) {
  const [lv, setLv] = useState<[number, number]>([0, 0]);
  const [tick, setTick] = useState(0);
  const peaks = useRef<number[]>(new Array(BARS).fill(0));
  useEffect(() => {
    if (!visible) return;
    let busy = false;
    const id = window.setInterval(async () => {
      if (busy) return;
      busy = true;
      const l = await getLevel().catch(() => null);
      busy = false;
      setLv(l ?? [0, 0]);
      setTick((n) => n + 1);
    }, 220);
    return () => window.clearInterval(id);
  }, [visible]);
  const bars = Array.from({ length: BARS }, (_, i) => {
    const side = i < BARS / 2 ? lv[0] : lv[1];
    const k = (i % (BARS / 2)) / (BARS / 2 - 1); // 0..1 across a channel
    const shape = 0.45 + 0.55 * Math.sin(Math.PI * (0.15 + 0.7 * k)); // a gentle hill, loudest in the middle
    const wobble = 0.72 + 0.28 * Math.abs(Math.sin(tick * 1.7 + i * 2.3));
    const h = muted ? 0.06 : Math.max(0.07, Math.min(1, side * 1.15 * shape * wobble));
    peaks.current[i] = Math.max(h, (peaks.current[i] ?? 0) - 0.06);
    return { h, p: peaks.current[i]! };
  });
  return (
    <div className="mx-viz" data-muted={muted} role="meter" aria-label="Output level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.max(lv[0], lv[1]) * 100)}>
      {bars.map((b, i) => (
        <span className="b" key={i} style={{ ['--pk' as string]: b.p }}><i style={{ ['--h' as string]: b.h }} /></span>
      ))}
    </div>
  );
}

/** The volume as a ring around the mute button: tap to mute, the ring shows how loud it is. */
function RingButton({ value, muted, onToggle }: { value: number; muted: boolean; onToggle: () => void }) {
  const R = 21;
  const C = 2 * Math.PI * R;
  return (
    <button className="mx-ring" aria-pressed={muted} aria-label={muted ? 'Unmute the PC' : 'Mute the PC'} onClick={onToggle}>
      <svg viewBox="0 0 48 48" aria-hidden="true"><circle className="trk" cx="24" cy="24" r={R} /><circle className="arc" cx="24" cy="24" r={R} strokeDasharray={`${(muted ? 0 : value) * C} ${C}`} /></svg>
      <span className="ic">{muted ? <IconMute size={22} /> : <IconVolUp size={22} />}</span>
    </button>
  );
}

const hue = (name: string) => [...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 7);

export function SoundTile({ micAllowed = true, className = '', apps = 3, onToast, phone }: { micAllowed?: boolean; className?: string; apps?: number; onToast: (t: string, bad?: boolean) => void; /** the phone's own volume, given only while the speaker setting is on */ phone?: { volume: number; set: (v: number) => void } }) {
  const visible = useVisible();
  const [a, setA] = useState<AudioState | null>(null);
  const [failed, setFailed] = useState(false);
  const [mixer, setMixer] = useState(false);
  const [onPhone, setOnPhone] = useState(false); // which volume the big slider moves, while the phone's speaker is on
  const refresh = useCallback(async () => {
    const s = await getAudio().catch(() => null);
    if (s) { setA(s); setFailed(false); } else setFailed(true);
  }, []);
  useEffect(() => {
    if (!visible) return;
    void refresh();
    const id = window.setInterval(() => void refresh(), 4000);
    return () => window.clearInterval(id);
  }, [visible, refresh]);
  const change = async (c: Parameters<typeof setAudio>[0]) => {
    const ok = await setAudio(c);
    if (!ok) onToast('The PC would not change the sound', true);
    void refresh();
  };
  if (!a) return <Tile label="Sound" className={className} live={false}><div className="dim">{failed ? 'The PC did not answer. Windows sound may be busy; retrying.' : 'Reading the sound…'}</div></Tile>;
  const here = !!phone && onPhone; // the phone's own volume
  const pct = Math.round((here ? phone.volume : a.volume) * 100);
  const toggleMute = () => { setA({ ...a, muted: !a.muted }); void change({ muted: !a.muted }); };
  const toggleMic = () => { setA({ ...a, micMuted: !a.micMuted }); void change({ micMuted: !a.micMuted }); };
  return (
    <Tile label="Sound" className={`${className} mixer`} live={false}>
      <div className="mx" data-muted={a.muted}>
        <div className="mx-top">
          <RingButton value={a.volume} muted={a.muted} onToggle={toggleMute} />
          <div className="mx-read" aria-live="off"><b>{a.muted && !here ? 'Muted' : pct}</b>{(!a.muted || here) && <small>%</small>}</div>
          {micAllowed && (
            <button className="mx-mic" data-off={a.micMuted} aria-pressed={a.micMuted} aria-label={a.micMuted ? 'Microphone muted, tap to unmute' : 'Microphone live, tap to mute'} onClick={toggleMic}>
              {a.micMuted ? <IconMicOff size={22} /> : <IconMic size={22} />}<span>{a.micMuted ? 'Muted' : 'Live'}</span>
            </button>
          )}
        </div>
        <Visualizer visible={visible} muted={a.muted} />
        <div className="mx-vol">
          {phone && <button className="mx-open mx-target" aria-pressed={onPhone} aria-label={onPhone ? "Moving this phone's volume. Tap to move the PC's." : "Moving the PC's volume. Tap to move this phone's."} onClick={() => setOnPhone(!onPhone)}><b>{onPhone ? 'Phone' : 'PC'}</b></button>}
          {here
            ? <Slider label="This phone's volume" value={phone.volume} onChange={phone.set} />
            : <Slider label="Master volume" value={a.volume} onChange={(v) => { setA((p) => (p ? { ...p, volume: v } : p)); void change({ volume: v }); }} />}
          <button className="mx-open" onClick={() => setMixer(true)} aria-haspopup="dialog"><IconSliders size={18} /><span>Mixer</span></button>
        </div>
        <div className="mx-apps">
          {a.sessions.slice(0, apps).map((s) => (
            <div className="mx-app" key={s.pid}>
              <span className="av" style={{ ['--hue' as string]: hue(s.name) }} aria-hidden="true">{s.name.slice(0, 1).toUpperCase()}</span>
              <span className="nm">{s.name}</span>
              <Slider label={`${s.name} volume`} value={s.volume} onChange={(v) => void change({ session: { pid: s.pid, volume: v } })} />
            </div>
          ))}
        </div>
      </div>
      {mixer && <MixerSheet onClose={() => { setMixer(false); void refresh(); }} onToast={onToast} />}
    </Tile>
  );
}

// ------------------------------------------------------------------------------------------- camera privacy switch
/** Every app that is playing sound, each with its own volume, and the main volume on top. */
export function MixerList({ a, change }: { a: AudioState; change: (c: Parameters<typeof setAudio>[0]) => void }) {
  return (
    <div className="mixer-list">
      <div className="mixer-row main"><button className="mixer-mute" aria-pressed={a.muted} onClick={() => change({ muted: !a.muted })} aria-label={a.muted ? 'Unmute the PC' : 'Mute the PC'}>{a.muted ? <IconMute size={20} /> : <IconVolUp size={20} />}</button><span className="nm">PC volume</span><Slider label="PC volume" value={a.volume} onChange={(v) => change({ volume: v })} /><b>{Math.round(a.volume * 100)}</b></div>
      {a.sessions.map((s) => (
        <div className="mixer-row" key={s.pid}><span className="av" style={{ ['--hue' as string]: hue(s.name) }} aria-hidden="true">{s.name.slice(0, 1).toUpperCase()}</span><span className="nm">{s.name}</span><Slider label={`${s.name} volume`} value={s.volume} onChange={(v) => change({ session: { pid: s.pid, volume: v } })} /><b>{Math.round(s.volume * 100)}</b></div>
      ))}
      {!a.sessions.length && <p className="dim note">No app is playing sound right now.</p>}
    </div>
  );
}
function useMixer(onToast: (t: string, bad?: boolean) => void) {
  const visible = useVisible();
  const [a, setA] = useState<AudioState | null>(null);
  const read = useCallback(() => void getAudio().then((s) => { if (s) setA(s); }).catch(() => {}), []);
  useEffect(() => { if (!visible) return; read(); const id = window.setInterval(read, 3000); return () => window.clearInterval(id); }, [visible, read]);
  const change = (c: Parameters<typeof setAudio>[0]) => {
    setA((p) => (!p ? p : 'session' in c ? { ...p, sessions: p.sessions.map((s) => (s.pid === c.session.pid ? { ...s, volume: c.session.volume } : s)) } : { ...p, ...c }));
    void setAudio(c).then((ok) => { if (!ok) onToast('The PC would not change the sound', true); });
  };
  return { a, change };
}
export function MixerSheet({ onClose, onToast }: { onClose: () => void; onToast: (t: string, bad?: boolean) => void }) {
  const { a, change } = useMixer(onToast);
  return (
    <Dialog title="Volume mixer" onClose={onClose} className="sheet mixersheet">
      {a ? <MixerList a={a} change={change} /> : <p className="dim note">Reading the sound…</p>}
      <div className="foot"><button className="btn" onClick={onClose}><IconClose /> Close</button></div>
    </Dialog>
  );
}

export function CameraAccessTile({ className = '', onToast }: { className?: string; onToast: (t: string, bad?: boolean) => void }) {
  const visible = useVisible();
  const [acc, setAcc] = useState<'allowed' | 'blocked' | null | undefined>(undefined);
  useEffect(() => {
    if (!visible) return;
    const read = () => void getCameraAccess().then(setAcc).catch(() => setAcc(null));
    read();
    const id = window.setInterval(read, 8000);
    return () => window.clearInterval(id);
  }, [visible]);
  const set = async (allowed: boolean, hold: () => Promise<boolean>) => {
    const r = await setCameraAccess(allowed, hold);
    if (r === 'cancelled') return;
    onToast(r === 'done' ? (allowed ? 'Apps may use the camera again' : 'Apps are blocked from the camera') : `Camera: ${r}`, r !== 'done');
    setAcc(await getCameraAccess().catch(() => null));
  };
  return (
    <Tile label="Camera access" className={className} live={false} lamp={acc === 'allowed' ? '' : acc === 'blocked' ? 'warn' : ''}>
      <div className="ca">
        <div className="ca-info">
          <div className="big-s">{acc === 'allowed' ? 'Apps may use it' : acc === 'blocked' ? 'Blocked for apps' : acc === undefined ? 'Reading…' : 'Unknown'}</div>
          <p className="dim note" title="Windows privacy switch: blocks apps from the camera, does not unplug it.">Windows privacy switch: blocks apps from the camera, does not unplug it.</p>
        </div>
        <div className="ca-act">
          {acc === 'allowed' && <HoldButton icon={<IconCameraOff size={18} />} s={{ id: 'cam-block', label: 'Block camera', danger: 'safe' }} onRun={() => set(false, async () => true)} />}
          {acc === 'blocked' && <HoldButton icon={<IconCamera size={18} />} s={{ id: 'cam-allow', label: 'Allow camera', danger: 'confirm' }} onRun={(_s, hold) => set(true, hold)} />}
        </div>
      </div>
    </Tile>
  );
}

// ------------------------------------------------------------------------------------------- batteries
export function BatteriesTile({ items, className = '', cap = 99 }: { items: NonNullable<State['deviceBatteries']>; className?: string; cap?: number }) {
  return (
    <Tile label="Device batteries" className={className} live={false} amb="ripple" lv={items.length ? Math.min(...items.map((d) => d.percent)) / 100 : 0.5}>
      {items.slice(0, cap).map((d) => (
        <div className="prog wn" key={d.name}>
          <span className="name"><IconBluetooth size={15} /> {d.name}</span>
          <Meter value={d.percent} level={d.percent <= 15 ? 'crit' : d.percent <= 30 ? 'warn' : ''} label={`${d.name} battery`} />
          <span className="now">{d.percent}%</span>
        </div>
      ))}
    </Tile>
  );
}

// ------------------------------------------------------------------------------------------- cameras
type Feed = 'connecting' | 'live' | 'busy' | 'down';

function CameraView({ id, name, onOpen, big = false }: { id: string; name: string; onOpen?: () => void; big?: boolean }) {
  const visible = useVisible();
  const [src, setSrc] = useState('');
  const [feed, setFeed] = useState<Feed>('connecting');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!visible) return;
    const ac = new AbortController();
    let timer: number | undefined;
    setFeed('connecting');
    void watchCamera(id, (u) => { setSrc(u); setFeed('live'); }, ac.signal).then((why) => {
      if (ac.signal.aborted) return;
      setFeed(why === 'busy' ? 'busy' : why === 'ended' ? 'connecting' : 'down');
      // try again: quickly after a dropped stream, slowly when the camera cannot be reached
      timer = window.setTimeout(() => setAttempt((n) => n + 1), why === 'ended' ? 2000 : why === 'busy' ? 6000 : 12000);
    });
    return () => { ac.abort(); window.clearTimeout(timer); };
  }, [id, visible, attempt]);
  const text = feed === 'live' ? '' : feed === 'busy' ? 'Paused: two other cameras are playing' : feed === 'down' ? 'No picture. Check the camera is on and reachable.' : 'Connecting…';
  const inner = (
    <>
      {src && feed === 'live' && <img src={src} alt={`Live view of ${name}`} draggable={false} />}
      {text && <span className="cam-msg">{text}</span>}
    </>
  );
  return onOpen
    ? <button className="cam" data-big={big} onClick={onOpen} aria-label={`${name}. Tap to enlarge.`}>{inner}</button>
    : <div className="cam" data-big={big}>{inner}</div>;
}

export function CameraTile({ cam, className = '', onOpen }: { cam: { id: string; name: string }; className?: string; onOpen: () => void }) {
  return (
    <Tile label={cam.name} className={`camtile ${className}`} live={false}>
      <CameraView id={cam.id} name={cam.name} onOpen={onOpen} />
    </Tile>
  );
}

/**
 * Touch becomes the mouse on the second display: tap = click, press and hold = right-click, drag = drag,
 * two fingers = scroll. Events go out in small batches (about 30 per second), moves merged so only the last counts.
 */
function useScreenTouch(img: React.RefObject<HTMLCanvasElement | null>, on: boolean) {
  const queue = useRef<ScreenEvent[]>([]);
  const busy = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const flush = useCallback(() => {
    timer.current = undefined;
    if (busy.current || !queue.current.length) return;
    const batch = queue.current.splice(0, 60);
    busy.current = true;
    void sendScreenInput(batch).catch(() => 0).finally(() => {
      busy.current = false;
      if (queue.current.length) timer.current = window.setTimeout(flush, 30);
    });
  }, []);
  const push = useCallback((e: ScreenEvent) => {
    const q = queue.current, last = q[q.length - 1];
    if (e.t === 'move' && last?.t === 'move') q[q.length - 1] = e; else q.push(e);
    if (timer.current === undefined && !busy.current) timer.current = window.setTimeout(flush, 30);
  }, [flush]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  // where on the PC display a finger is, inside the picture (object-fit: contain leaves bars when the shapes differ)
  const at = (cx: number, cy: number) => {
    const el = img.current;
    if (!el) return { x: 0, y: 0 };
    const r = el.getBoundingClientRect();
    const nw = el.width || r.width, nh = el.height || r.height;
    const s = Math.min(r.width / nw, r.height / nh);
    const w = nw * s, h = nh * s, left = r.left + (r.width - w) / 2, top = r.top + (r.height - h) / 2;
    const c = (v: number) => Math.max(0, Math.min(1, v));
    return { x: c((cx - left) / w), y: c((cy - top) / h) };
  };

  const g = useRef<{ pts: Map<number, { x: number; y: number }>; sx: number; sy: number; mode: 'wait' | 'drag' | 'scroll' | 'done'; hold?: number; my?: number }>({ pts: new Map(), sx: 0, sy: 0, mode: 'done' });
  if (!on) return {};
  const midY = () => { let s = 0; for (const p of g.current.pts.values()) s += p.y; return s / g.current.pts.size; };
  return {
    onPointerDown: (e: React.PointerEvent) => {
      const s = g.current;
      (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
      s.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (s.pts.size === 1) {
        s.sx = e.clientX; s.sy = e.clientY; s.mode = 'wait';
        const p = at(e.clientX, e.clientY);
        push({ t: 'move', ...p });
        window.clearTimeout(s.hold);
        s.hold = window.setTimeout(() => {
          if (s.mode !== 'wait') return;
          s.mode = 'done';
          navigator.vibrate?.(15);
          push({ t: 'down', ...p, b: 'right' }); push({ t: 'up', ...p, b: 'right' });
        }, 500);
      } else {
        window.clearTimeout(s.hold);
        if (s.mode === 'drag') { const f = s.pts.values().next().value!; push({ t: 'up', ...at(f.x, f.y), b: 'left' }); }
        s.mode = 'scroll'; s.my = midY();
      }
    },
    onPointerMove: (e: React.PointerEvent) => {
      const s = g.current;
      if (!s.pts.has(e.pointerId)) return;
      s.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (s.mode === 'scroll') {
        const y = midY(), dy = y - (s.my ?? y);
        if (Math.abs(dy) >= 6) { s.my = y; push({ t: 'wheel', ...at(e.clientX, e.clientY), dy: Math.round(dy * 4) }); }
        return;
      }
      if (s.mode === 'wait' && Math.hypot(e.clientX - s.sx, e.clientY - s.sy) > 10) {
        window.clearTimeout(s.hold);
        s.mode = 'drag';
        push({ t: 'down', ...at(s.sx, s.sy), b: 'left' });
      }
      if (s.mode === 'drag') push({ t: 'move', ...at(e.clientX, e.clientY) });
    },
    onPointerUp: (e: React.PointerEvent) => {
      const s = g.current;
      if (!s.pts.delete(e.pointerId)) return;
      const p = at(e.clientX, e.clientY);
      if (s.mode === 'drag') push({ t: 'up', ...p, b: 'left' });
      else if (s.mode === 'wait') { window.clearTimeout(s.hold); push({ t: 'down', ...p, b: 'left' }); push({ t: 'up', ...p, b: 'left' }); }
      if (s.mode !== 'scroll' || s.pts.size === 0) s.mode = 'done';
      else s.my = midY();
    },
    onPointerCancel: (e: React.PointerEvent) => {
      const s = g.current;
      if (!s.pts.delete(e.pointerId)) return;
      window.clearTimeout(s.hold);
      if (s.mode === 'drag') push({ t: 'up', ...at(e.clientX, e.clientY), b: 'left' });
      s.mode = 'done';
    },
  };
}

/** The phone as a second monitor: the PC's second display, live, filling the whole page. With touch on, it drives the mouse there. */
export function ScreenPage({ touch = false, onLeave }: { touch?: boolean; onLeave?: () => void }) {
  const imgRef = useRef<HTMLCanvasElement>(null);
  const hands = useScreenTouch(imgRef, touch);
  // newest frame waiting to be drawn; while one is decoding, any newer one replaces it, so the picture never lags behind
  const pending = useRef<Blob | null>(null);
  const drawing = useRef(false);
  const draw = useCallback(() => {
    const jpeg = pending.current;
    if (drawing.current || !jpeg) return;
    pending.current = null;
    drawing.current = true;
    void createImageBitmap(jpeg).then((bmp) => new Promise<void>((done) => requestAnimationFrame(() => {
      const c = imgRef.current;
      if (c) {
        if (c.width !== bmp.width || c.height !== bmp.height) { c.width = bmp.width; c.height = bmp.height; }
        c.getContext('2d')?.drawImage(bmp, 0, 0);
      }
      bmp.close();
      done();
    }))).catch(() => {}).finally(() => { drawing.current = false; if (pending.current) draw(); });
  }, []);
  const visible = useVisible();
  const [src, setSrc] = useState('');
  const [state, setStateMsg] = useState<'connecting' | 'live' | 'down'>('connecting');
  const [why, setWhy] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!visible) return;
    const ac = new AbortController();
    let timer: number | undefined;
    void watchCamera('@screen', () => {}, ac.signal, (jpeg) => { pending.current = jpeg; setSrc('on'); setStateMsg('live'); setWhy(''); draw(); }, setWhy).then((why) => {
      if (ac.signal.aborted) return;
      setStateMsg(why === 'ended' ? 'connecting' : 'down');
      timer = window.setTimeout(() => setAttempt((n) => n + 1), why === 'ended' ? 1500 : 6000);
    });
    return () => { ac.abort(); window.clearTimeout(timer); };
  }, [visible, attempt]);
  return (
    <div className="screen-page" data-touch={touch || undefined}>
      {src && <canvas ref={imgRef} hidden={state !== 'live'} role="img" aria-label="The PC's second screen" onContextMenu={(e) => e.preventDefault()} {...hands} />}
      {touch && onLeave && <button className="screen-leave" onClick={onLeave} aria-label="Back to your other pages"><IconChevronLeft size={18} /></button>}
      {state !== 'live' && <p className="screen-msg">{state === 'down' ? (why ? `No picture from the PC: ${why}` : 'No picture from the PC. Check that screen sharing is on and the second display is connected.') : 'Connecting to the PC screen…'}</p>}
    </div>
  );
}

/** Mirror: this PC's screen, live. Tap to fill the phone with it. */
export function ScreenTile({ className = '', onOpen }: { className?: string; onOpen: () => void }) {
  return (
    <Tile label="PC screen" className={`camtile screentile ${className}`} live={false}>
      <CameraView id="@screen" name="PC screen" onOpen={onOpen} />
    </Tile>
  );
}
/** The PC's screen filling the phone, with one way back. */
export function ScreenSheet({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="PC screen" onClose={onClose} className="sheet screensheet" labelClass="sr">
      <CameraView id="@screen" name="PC screen" big />
      <button className="btn screen-close" onClick={onClose} aria-label="Close the PC screen"><IconClose /></button>
    </Dialog>
  );
}

export function CameraSheet({ cam, onClose }: { cam: { id: string; name: string }; onClose: () => void }) {
  return (
    <Dialog title={cam.name} onClose={onClose} className="sheet camsheet">
      <CameraView id={cam.id} name={cam.name} big />
      <div className="foot"><button className="btn" onClick={onClose}><IconClose /> Close</button></div>
    </Dialog>
  );
}

// ------------------------------------------------------------------------------------------- the page
export function DevicesPage({ state, onToast, onPower, powerPending }: { state: State | null; onToast: (t: string, bad?: boolean) => void; onPower: (a: PowerAction, hold: () => Promise<boolean>) => Promise<void>; powerPending: { what: string; until: number } | null }) {
  const fit = useFit();
  const [open, setOpen] = useState<{ id: string; name: string } | null>(null);
  if (!state) return <div className="empty"><h2>Waiting for the PC…</h2>Devices appear as soon as the agent answers.</div>;
  const c = state.controls;
  const cams = state.cameras ?? [];
  const tiles: { key: string; node: (cls: string) => ReactNode }[] = [];
  if (c?.audio) tiles.push({ key: 'sound', node: (cls) => <SoundTile className={`${cls}${fit ? ' grow2' : ' full'}`} apps={fit ? 2 : 5} onToast={onToast} /> });
  if (c?.cameraAccess) tiles.push({ key: 'camacc', node: (cls) => <CameraAccessTile className={`${cls}${fit ? ' grow15' : ''}`} onToast={onToast} /> });
  if (c?.power?.length) tiles.push({ key: 'power', node: (cls) => <PowerTile actions={c.power!} onAction={onPower} pending={powerPending} className={cls} /> });
  if (state.deviceBatteries?.length) tiles.push({ key: 'batt', node: (cls) => <BatteriesTile items={state.deviceBatteries!} className={cls} cap={fit ? 3 : 8} /> });
  for (const cam of cams) tiles.push({ key: `cam-${cam.id}`, node: (cls) => <CameraTile cam={cam} className={`${cls}${fit ? '' : ' full'}`} onOpen={() => setOpen(cam)} /> });
  const sheet = open && <CameraSheet cam={open} onClose={() => setOpen(null)} />;
  if (fit) {
    const rows = Math.min(2, Math.max(1, Math.ceil(tiles.length / 3)));
    return (<><FitRows layout={evenRows(tiles.map((t) => <Fragment key={t.key}>{t.node('')}</Fragment>), rows)} />{sheet}</>);
  }
  return (
    <div className="bento">
      {tiles.map((t) => <Fragment key={t.key}>{t.node('')}</Fragment>)}
      {sheet}
    </div>
  );
}
