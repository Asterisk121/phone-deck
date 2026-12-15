import { useEffect, useState } from 'react';
import { IconCamera, IconCameraOff, IconFlipCamera, IconMic, IconMicOff, IconMute, IconVolUp } from './icons';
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

type CamBridge = { camOn?: () => boolean; toggleCam?: () => void; camFront?: () => boolean; flipCam?: () => void };
const camBridge = () => (window as unknown as { PhoneDeckHome?: CamBridge }).PhoneDeckHome;

/** Reads the phone app's answer once a second while the tile is on screen; the app owns the camera. */
function useCam(shown: boolean, ask: (b: CamBridge | undefined) => boolean, can: (b: CamBridge | undefined) => boolean): [boolean, boolean, () => void] {
  const bridge = camBridge();
  const able = !!appHome && can(bridge);
  const [on, setOn] = useState(() => ask(bridge));
  useEffect(() => {
    if (!able || !shown) return;
    const read = () => setOn(ask(bridge));
    read();
    const id = window.setInterval(read, 1000);
    return () => window.clearInterval(id);
  }, [able, shown, bridge]);
  return [on, able, () => window.setTimeout(() => setOn(ask(bridge)), 400)];
}

export function PhoneCameraTile({ className = '', shown }: { className?: string; shown: boolean }) {
  const [on, can, soon] = useCam(shown, (b) => !!b?.camOn?.(), (b) => !!b?.toggleCam);
  const press = () => { camBridge()?.toggleCam?.(); soon(); };
  return (
    <Tile label="Phone camera" live={false} className={`panic ${className}`}>
      <button className="big-key" data-on={on ? '' : undefined} aria-pressed={on} disabled={!can} aria-label={!can ? 'Only in the Phone Deck app' : on ? "The phone is the PC's camera. Tap to stop." : "Use this phone as the PC's camera"} onClick={press}>
        {on ? <IconCamera size={26} /> : <IconCameraOff size={26} />}<span className="w">{!can ? 'App only' : on ? 'Camera on' : 'Camera off'}</span><span className="s" aria-hidden="true">{!can ? 'App' : on ? 'On' : 'Off'}</span>
      </button>
    </Tile>
  );
}

export function PhoneCameraSwitchTile({ className = '', shown }: { className?: string; shown: boolean }) {
  const [front, can, soon] = useCam(shown, (b) => !!b?.camFront?.(), (b) => !!b?.flipCam);
  const press = () => { camBridge()?.flipCam?.(); soon(); };
  return (
    <Tile label="Switch camera" live={false} className={`panic ${className}`}>
      <button className="big-key" disabled={!can} aria-label={!can ? 'Only in the Phone Deck app' : front ? 'Front camera. Tap for the back camera.' : 'Back camera. Tap for the front camera.'} onClick={press}>
        <IconFlipCamera size={26} /><span className="w">{!can ? 'App only' : front ? 'Front camera' : 'Back camera'}</span><span className="s" aria-hidden="true">{!can ? 'App' : front ? 'Front' : 'Back'}</span>
      </button>
    </Tile>
  );
}
