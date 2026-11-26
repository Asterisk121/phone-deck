import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Keeps the screen on while the panel is visible (Screen Wake Lock API).
 * The browser drops the lock whenever the tab is hidden, so it is re-acquired on return.
 */
export function useWakeLock() {
  // in the Phone Deck app the app itself keeps the screen on, and only while the phone is charging
  const supported = typeof navigator !== 'undefined' && 'wakeLock' in navigator && !/\bPhoneDeckApp\//.test(navigator.userAgent);
  const [wanted, setWanted] = useState(true);
  const [active, setActive] = useState(false);
  const sentinel = useRef<WakeLockSentinel | null>(null);

  const acquire = useCallback(async () => {
    if (!supported || sentinel.current || document.visibilityState !== 'visible') return;
    try {
      const s = await navigator.wakeLock.request('screen');
      sentinel.current = s;
      setActive(true);
      s.addEventListener('release', () => {
        if (sentinel.current === s) sentinel.current = null;
        setActive(false);
      });
    } catch {
      setActive(false); // denied (battery saver, no user activation yet, ...)
    }
  }, [supported]);

  const release = useCallback(async () => {
    const s = sentinel.current;
    sentinel.current = null;
    setActive(false);
    try { await s?.release(); } catch { /* already released */ }
  }, []);

  useEffect(() => {
    if (!wanted) { void release(); return; }
    void acquire();
    const onVisible = () => { if (document.visibilityState === 'visible') void acquire(); };
    // Some browsers only grant the lock after a user gesture, so retry on the first touch.
    const onGesture = () => { void acquire(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pointerdown', onGesture);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pointerdown', onGesture);
    };
  }, [wanted, acquire, release]);

  useEffect(() => () => { void release(); }, [release]);

  return { supported, active, wanted, toggle: () => setWanted((w) => !w) };
}

/**
 * The agent opens the panel with ?fs=1 after a phone is plugged in (and taps the screen once). Browsers only go full screen on a touch, so
 * for that first touch a gate covers the screen; touching it goes full screen and the gate goes away. The flag is removed from the address,
 * so a reload does not bring the gate back.
 */
export function useFullscreenGate() {
  const [open, setOpen] = useState(() => new URLSearchParams(location.search).get('fs') === '1' && !document.fullscreenElement && !!document.documentElement.requestFullscreen);
  useEffect(() => {
    if (!open) return;
    const u = new URL(location.href);
    u.searchParams.delete('fs');
    history.replaceState(null, '', u.pathname + (u.search || '') + u.hash);
  }, [open]);
  const enter = async () => {
    setOpen(false);
    try { await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); } catch { /* not allowed here */ }
  };
  return { open, enter, close: () => setOpen(false) };
}

export function useFullscreen() {
  const [on, setOn] = useState(!!document.fullscreenElement);
  useEffect(() => {
    const h = () => setOn(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', h);
    return () => document.removeEventListener('fullscreenchange', h);
  }, []);
  const toggle = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    } catch { /* not allowed here */ }
  };
  return { supported: !!document.documentElement.requestFullscreen, on, toggle };
}
