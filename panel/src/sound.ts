import { useEffect, useRef, useState } from 'react';
import { BASE, certMode, getKey } from './api';

/**
 * Plays the PC's sound on this phone: 16-bit PCM as it arrives, scheduled a little ahead. It starts from a tap (browsers
 * allow sound only then) and is off again after a reload. `onTrouble` says why it stopped by itself.
 */
const VOLUME_KEY = 'pd.pcSoundVolume';
const savedVolume = () => { const v = Number(localStorage.getItem(VOLUME_KEY)); return localStorage.getItem(VOLUME_KEY) !== null && v >= 0 && v <= 1 ? v : 1; };

export function usePcSound(onTrouble: (why: string) => void): [boolean, (on: boolean) => void, number, (v: number) => void] {
  const [audio, setAudio] = useState<AudioContext | null>(null);
  const [volume, setVolumeState] = useState(savedVolume);
  const gain = useRef<GainNode | null>(null);
  // this phone's own level: the PC's volume and its speakers stay as they are
  const setVolume = (v: number) => {
    const level = Math.min(1, Math.max(0, v));
    setVolumeState(level);
    try { localStorage.setItem(VOLUME_KEY, String(level)); } catch { /* private mode: it just isn't kept */ }
    if (gain.current) gain.current.gain.value = level;
  };

  useEffect(() => {
    if (!audio) return;
    const ac = new AbortController();
    const out = audio.createGain();
    out.gain.value = savedVolume();
    out.connect(audio.destination);
    gain.current = out;
    const AHEAD = 0.12; // seconds kept queued, against Wi-Fi hiccups
    let at = 0;
    const play = async () => {
      const cert = certMode(), key = getKey();
      const res = await fetch(`${BASE}/api/sound/stream`, { headers: !cert && key ? { Authorization: `Bearer ${key}` } : {}, cache: 'no-store', credentials: cert ? 'same-origin' : 'omit', signal: ac.signal });
      if (res.status !== 200 || !res.body) throw new Error(res.status === 404 ? 'PC sound is off on the PC' : 'The PC did not send its sound');
      const rate = Number(res.headers.get('x-audio-rate')) || 48000, channels = Number(res.headers.get('x-audio-channels')) || 2;
      const reader = res.body.getReader();
      let rest = new Uint8Array(0);
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        const all = new Uint8Array(rest.length + value.length);
        all.set(rest); all.set(value, rest.length);
        const frames = Math.floor(all.length / (channels * 2));
        rest = all.slice(frames * channels * 2);
        if (!frames) continue;
        const pcm = new DataView(all.buffer);
        const buffer = audio.createBuffer(channels, frames, rate);
        for (let c = 0; c < channels; c++) {
          const out = buffer.getChannelData(c);
          for (let i = 0; i < frames; i++) out[i] = pcm.getInt16((i * channels + c) * 2, true) / 32768;
        }
        // behind (a gap or the PC was silent): start again a little ahead. Far ahead: drop, so it never lags for long
        if (at < audio.currentTime) at = audio.currentTime + AHEAD;
        if (at > audio.currentTime + 4 * AHEAD) continue;
        const source = audio.createBufferSource();
        source.buffer = buffer;
        source.connect(out);
        source.start(at);
        at += buffer.duration;
      }
    };
    void (async () => {
      // the PC ends the stream now and then to check the phone's key again, so ask again
      let short = 0; // streams that ended at once: the PC cannot capture, so stop asking
      while (!ac.signal.aborted) {
        const began = Date.now();
        await play();
        short = Date.now() - began < 3000 ? short + 1 : 0;
        if (short >= 3) throw new Error('The PC could not capture its sound');
        await new Promise((r) => setTimeout(r, 500));
      }
    })().catch((e: unknown) => {
      if (ac.signal.aborted) return;
      setAudio(null);
      onTrouble(e instanceof Error && !(e instanceof TypeError) ? e.message : 'Lost the sound from the PC');
    });
    return () => { ac.abort(); gain.current = null; void audio.close(); };
  }, [audio]);

  return [audio !== null, (on) => {
    const next = on ? new AudioContext() : null;
    void next?.resume(); // from the app's own settings screen there is no tap on the page
    setAudio(next);
  }, volume, setVolume];
}
