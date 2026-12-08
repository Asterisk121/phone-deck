import { useEffect, useRef, useState } from 'react';
import { IconPause, IconPlay, IconReset, IconSkipNext, IconClose } from './icons';
import { TileTitle } from './tiles';

/** Everything here runs on the phone itself: no network, nothing sent to the PC. */

const pad = (n: number) => String(n).padStart(2, '0');
const mmss = (ms: number) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`; };
const buzz = (pattern: number[]) => { try { navigator.vibrate?.(pattern); } catch { /* not supported */ } };

function useTicker(active: boolean, ms = 250) {
  const [, force] = useState(0);
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => force((n) => n + 1), ms);
    return () => window.clearInterval(id);
  }, [active, ms]);
}

/** A countdown that survives the browser throttling timers: it stores the END time, not a counter. */
function useCountdown(onDone: () => void) {
  const [endAt, setEndAt] = useState<number | null>(null);
  const [pausedLeft, setPausedLeft] = useState<number | null>(null);
  const done = useRef(onDone);
  done.current = onDone;
  useTicker(endAt !== null);
  const left = endAt !== null ? endAt - Date.now() : pausedLeft ?? 0;
  useEffect(() => {
    if (endAt !== null && endAt - Date.now() <= 0) { setEndAt(null); setPausedLeft(null); done.current(); }
  });
  return {
    running: endAt !== null, left,
    start: (ms: number) => { setPausedLeft(null); setEndAt(Date.now() + ms); },
    pause: () => { if (endAt !== null) { setPausedLeft(endAt - Date.now()); setEndAt(null); } },
    resume: () => { if (pausedLeft !== null) { setEndAt(Date.now() + pausedLeft); setPausedLeft(null); } },
    clear: () => { setEndAt(null); setPausedLeft(null); },
    paused: pausedLeft !== null,
  };
}

const POMO = { work: 25, break: 5, long: 15 } as const;
type PomoMode = keyof typeof POMO;

export function Pomodoro({ className = 'full' }: { className?: string } = {}) {
  const [mode, setMode] = useState<PomoMode>('work');
  const [done, setDone] = useState(0);
  const [finished, setFinished] = useState(false);
  const next = (m: PomoMode, n: number): PomoMode => (m === 'work' ? (n % 4 === 0 ? 'long' : 'break') : 'work');
  const cd = useCountdown(() => {
    const n = mode === 'work' ? done + 1 : done;
    if (mode === 'work') setDone(n);
    buzz([300, 120, 300]);
    setFinished(true);
    setMode(next(mode, n));
  });
  const label = mode === 'work' ? 'Focus' : mode === 'break' ? 'Short break' : 'Long break';
  const shown = cd.running || cd.paused ? cd.left : POMO[mode] * 60_000;
  return (
    <div className={`tile tool ${className}`} data-tone="actions">
      {cd.running && <div className="amb amb-ring" aria-hidden="true" />}
      <TileTitle label={`Pomodoro · ${label}`} />
      <div className="timer-line"><div className={finished && !cd.running ? 'timer done' : 'timer'}>{mmss(shown)}</div><span className="dim timer-note">{done} done today</span></div>
      <div className="btnrow">
        {!cd.running && !cd.paused && <button onClick={() => { setFinished(false); cd.start(POMO[mode] * 60_000); }}>{<IconPlay size={18} />}Start</button>}
        {cd.running && <button onClick={cd.pause}>{<IconPause size={18} />}Pause</button>}
        {cd.paused && <button onClick={() => cd.resume()}>{<IconPlay size={18} />}Resume</button>}
        <button onClick={() => { cd.clear(); setFinished(false); }}>{<IconReset size={18} />}Reset</button>
        <button onClick={() => { cd.clear(); setFinished(false); setMode(next(mode, mode === 'work' ? done + 1 : done)); }}>{<IconSkipNext size={18} />}Skip</button>
      </div>
    </div>
  );
}

export function Timer({ className = 'full' }: { className?: string } = {}) {
  const [total, setTotal] = useState(0);
  const [finished, setFinished] = useState(false);
  const cd = useCountdown(() => { buzz([400, 150, 400, 150, 400]); setFinished(true); });
  return (
    <div className={`tile tool ${className}`} data-tone="time">
      {cd.running && <div className="amb amb-ring" aria-hidden="true" />}
      <TileTitle label="Timer" />
      <div className={finished ? 'timer done' : 'timer'}>{finished ? "Time's up" : mmss(cd.running || cd.paused ? cd.left : total)}</div>
      <div className={cd.running || cd.paused || finished ? 'btnrow presets live' : 'btnrow presets'}>
        {[1, 5, 10, 15, 30].map((m) => (
          <button key={m} onClick={() => { setFinished(false); setTotal(m * 60_000); cd.start(m * 60_000); }}>{m}<span className="u">min</span></button>
        ))}
        {cd.running && <button onClick={cd.pause}>{<IconPause size={18} />}Pause</button>}
        {cd.paused && <button onClick={() => cd.resume()}>{<IconPlay size={18} />}Resume</button>}
        {(cd.running || cd.paused || finished) && <button onClick={() => { cd.clear(); setFinished(false); setTotal(0); }}>{<IconClose size={18} />}Clear</button>}
      </div>
    </div>
  );
}

export function Stopwatch({ className = 'full' }: { className?: string } = {}) {
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [before, setBefore] = useState(0);
  useTicker(startedAt !== null, 100);
  const ms = before + (startedAt !== null ? performance.now() - startedAt : 0);
  const s = Math.floor(ms / 1000);
  return (
    <div className={`tile tool ${className}`} data-tone="sky">
      {startedAt !== null && <div className="amb amb-ring" aria-hidden="true" />}
      <TileTitle label="Stopwatch" />
      <div className="timer">{pad(Math.floor(s / 60))}:{pad(s % 60)}.{Math.floor((ms % 1000) / 100)}</div>
      <div className="btnrow">
        {startedAt === null
          ? <button onClick={() => setStartedAt(performance.now())}>{<IconPlay size={18} />}{before > 0 ? 'Resume' : 'Start'}</button>
          : <button onClick={() => { setBefore(ms); setStartedAt(null); }}>{<IconPause size={18} />}Stop</button>}
        <button onClick={() => { setStartedAt(null); setBefore(0); }}>{<IconReset size={18} />}Reset</button>
      </div>
    </div>
  );
}

const PHASES = ['Breathe in', 'Hold', 'Breathe out', 'Hold'] as const; // box breathing, 4 seconds each

export function Breathing({ className = 'full' }: { className?: string } = {}) {
  const [on, setOn] = useState(false);
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (!on) return;
    const id = window.setInterval(() => setStep((n) => (n + 1) % 4), 4000);
    return () => window.clearInterval(id);
  }, [on]);
  const big = on && (step === 0 || step === 1);
  return (
    <div className={`tile ${className}`} data-tone="prayer">
      <TileTitle label="Breathing" />
      <div className="breath" aria-hidden="true"><div className="orb" style={{ transform: big ? 'scale(1.9)' : 'scale(1)' }} /></div>
      <div style={{ textAlign: 'center', minHeight: 24 }} role="status" aria-live="polite">{on ? PHASES[step] : 'Box, 4-4-4-4'}</div>
      <div className="btnrow">
        <button className={on ? 'on' : ''} onClick={() => { setStep(0); setOn((v) => !v); }}>{on ? <IconPause size={18} /> : <IconPlay size={18} />}{on ? 'Stop' : 'Start'}</button>
      </div>
    </div>
  );
}

const NOTES_KEY = 'phonebox.notes';

/** A scratchpad stored only in this phone's browser. */
export function Notes({ className = 'full hero' }: { className?: string } = {}) {
  const [text, setText] = useState(() => localStorage.getItem(NOTES_KEY) ?? '');
  useEffect(() => {
    const read = (e: StorageEvent) => { if (e.key === NOTES_KEY) setText(localStorage.getItem(NOTES_KEY) ?? ''); };
    window.addEventListener('storage', read);
    return () => window.removeEventListener('storage', read);
  }, []);
  useEffect(() => {
    const id = window.setTimeout(() => localStorage.setItem(NOTES_KEY, text), 400);
    return () => window.clearTimeout(id);
  }, [text]);
  return (
    <div className={`tile ${className}`} data-tone="info">
      <TileTitle label="Notes · stored on this phone only" />
      <textarea aria-label="Notes" value={text} maxLength={2000} onChange={(e) => setText(e.target.value)} placeholder="Type here…" />
    </div>
  );
}
