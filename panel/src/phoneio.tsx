import { useEffect, useState } from 'react';
import { IconMic, IconMicOff, IconMute, IconVolUp } from './icons';
import { appHome } from './nativehome';
import { Tile } from './tiles';

/**
 * One-button shortcuts to the phone's own speaker and microphone, the same switches as in the phone's settings.
 * The speaker plays here in the page; the microphone belongs to the Phone Deck app, so it is asked through the app.
 */
export function PhoneSpeakerTile({ className = '', on, toggle }: { className?: string; on: boolean; toggle: () => void }) {
  return (
    <Tile label="Phone speaker" live={false} className={`panic ${className}`}>
      <button className="big-key" data-on={on ? '' : undefined} aria-pressed={on} aria-label={on ? "The PC's sound plays on this phone. Tap to stop." : "Play the PC's sound on this phone"} onClick={toggle}>
        {on ? <IconVolUp size={26} /> : <IconMute size={26} />}<span className="w">{on ? 'Speaker on' : 'Speaker off'}</span><span className="s" aria-hidden="true">{on ? 'On' : 'Off'}</span>
      </button>
    </Tile>
  );
}

export function PhoneMicTile({ className = '', shown }: { className?: string; shown: boolean }) {
  const bridge = (window as unknown as { PhoneDeckHome?: { micOn?: () => boolean; toggleMic?: () => void } }).PhoneDeckHome;
  const can = !!appHome && !!bridge?.toggleMic;
  const [on, setOn] = useState(() => !!bridge?.micOn?.());
  useEffect(() => {
    if (!can || !shown) return;
    const read = () => setOn(!!bridge?.micOn?.());
    read();
    const id = window.setInterval(read, 1000);
    return () => window.clearInterval(id);
  }, [can, shown, bridge]);
  const press = () => { bridge?.toggleMic?.(); window.setTimeout(() => setOn(!!bridge?.micOn?.()), 400); };
  return (
    <Tile label="Phone microphone" live={false} className={`panic ${className}`}>
      <button className="big-key" data-on={on ? '' : undefined} aria-pressed={on} disabled={!can} aria-label={!can ? 'Only in the Phone Deck app' : on ? "The phone is the PC's microphone. Tap to stop." : "Use this phone as the PC's microphone"} onClick={press}>
        {on ? <IconMic size={26} /> : <IconMicOff size={26} />}<span className="w">{!can ? 'App only' : on ? 'Mic on' : 'Mic off'}</span><span className="s" aria-hidden="true">{!can ? 'App' : on ? 'On' : 'Off'}</span>
      </button>
    </Tile>
  );
}
