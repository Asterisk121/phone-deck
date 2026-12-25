import { api } from './api';
import { Dot, Field, Sw } from './Fields';
import { type SectionProps } from './settingsModel';
import { useEffect, useState } from 'react';

interface PcDisplay { name: string; width: number; height: number; primary: boolean; virtual: boolean; output: number }
interface Driver { installed: boolean; canInstall: boolean }
const DRIVER_SAID: Record<string, string> = {
  cancelled: 'Windows was not given permission, so nothing was installed.',
  damaged: 'The driver file that came with Phone Deck is damaged. Install Phone Deck again.',
  unsigned: 'Windows could not confirm who signed the driver, so it was not installed.',
  failed: 'Windows did not accept the driver. Nothing was added.',
  waiting: 'Windows is still asking. Look for its window on the taskbar, answer it, then open this page again.',
};
const FFMPEG_SAID: Record<string, string> = {
  'no-winget': 'This Windows has no winget, so Phone Deck can’t install ffmpeg. Get “App Installer” from the Microsoft Store, then try again.',
  waiting: 'Still installing. Wait a few minutes, then check again.',
  failed: 'ffmpeg was not installed. Check that the PC is online, then try again.',
  installed: 'Installed, but ffmpeg still isn’t found. If you set a path under Security cameras, clear it.',
};
/** Shown only while the PC has no ffmpeg: what that stops, and a button that installs it. */
export function FfmpegMissing({ lost }: { lost: string }) {
  const [found, setFound] = useState(true);
  const [installing, setInstalling] = useState(false);
  const [said, setSaid] = useState('');
  const load = () => void api<{ found: boolean }>('GET', '/api/settings/ffmpeg').then((r) => { if (r.status === 200) setFound(r.data.found); });
  useEffect(load, []);
  const install = async () => {
    setInstalling(true); setSaid('');
    const r = await api<{ result: string; found: boolean }>('POST', '/api/settings/ffmpeg/install');
    setInstalling(false);
    if (r.status !== 200) return setSaid(FFMPEG_SAID.failed!);
    setFound(r.data.found);
    if (!r.data.found) setSaid(FFMPEG_SAID[r.data.result] ?? FFMPEG_SAID.failed!);
  };
  if (found) return null;
  return (
    <div className="vdd">
      <div className="warnline">ffmpeg isn’t installed, so {lost}.</div>
      <p className="help">It’s a free program under the GPL licence. Installing downloads it with Windows’ own installer and accepts its terms.</p>
      <div className="row-btns">
        <button className="btn primary" disabled={installing} onClick={() => void install()}>{installing ? 'Installing, a few minutes…' : 'Install ffmpeg'}</button>
        <button className="btn" disabled={installing} onClick={load}>Check again</button>
      </div>
      {said && <p className="help" role="status">{said}</p>}
    </div>
  );
}
export function SoundCard({ d, set }: SectionProps) {
  return (
    <section className="card wide" data-card="sound" tabIndex={-1}>
      <h2>Phone as a speaker</h2>
      <p className="help">The phone plays whatever this PC is playing, so turn this on only for phones you trust. The PC’s own speakers keep playing; mute them if you want only the phone.</p>
      <Sw d={d} set={set} path="controls.sound" label="Let phones hear this PC" help="Save and restart, then switch it on in the phone’s settings, under Sound." />
    </section>
  );
}
const CABLE_SAID: Record<string, string> = {
  opened: 'In the window that opened, press Install Driver. Then restart this PC to finish.',
  declined: 'Windows was told no, so nothing was installed. Press the button again and choose Yes.',
  download: 'VB-CABLE could not be downloaded. Check that the PC is online, or get it from vb-audio.com.',
  untrusted: 'The download was not signed by VB-Audio, so it was not run. Get VB-CABLE from vb-audio.com.',
  failed: 'The installer did not start. Get VB-CABLE from vb-audio.com.',
};
export function MicCard({ d, set }: SectionProps) {
  const [cable, setCable] = useState<boolean | null>(null);
  const [installing, setInstalling] = useState(false);
  const [said, setSaid] = useState('');
  const install = async () => {
    setInstalling(true);
    setSaid('');
    const r = await api<{ result: string }>('POST', '/api/settings/mic/install');
    setInstalling(false);
    setSaid((r.status === 200 && CABLE_SAID[r.data.result]) || CABLE_SAID.failed!);
  };
  useEffect(() => {
    const look = () => void api<{ cable: boolean }>('GET', '/api/settings/mic').then((r) => r.status === 200 && setCable(r.data.cable));
    look();
    window.addEventListener('focus', look); // back from installing it
    return () => window.removeEventListener('focus', look);
  }, []);
  return (
    <section className="card wide" data-card="mic" tabIndex={-1}>
      <h2>Phone as a microphone</h2>
      <p className="help">Talk into the phone and this PC hears it. It needs VB-CABLE, a free audio device from VB-Audio (they welcome donations).</p>
      {cable !== null && <div className="status-line"><Dot tone={cable ? 'good' : 'warn'} /><span>{cable ? 'VB-CABLE is on this PC.' : 'VB-CABLE is not on this PC yet.'}</span></div>}
      {cable === false && (
        <>
          <p className="help">This downloads it from VB-Audio and opens their installer; Windows asks you first. <a href="https://vb-audio.com/Cable/" target="_blank" rel="noreferrer">About VB-CABLE</a></p>
          <div className="row-btns"><button className="btn primary" disabled={installing} onClick={() => void install()}>{installing ? 'Downloading…' : 'Install VB-CABLE'}</button></div>
          {said && <p className="help" role="status">{said}</p>}
        </>
      )}
      <Sw d={d} set={set} path="controls.mic" label="Let a phone be the microphone" help="Save and restart, then switch it on in the Phone Deck app’s settings, under Sound. In your call or recording app, pick CABLE Output as the microphone. With the speaker on too, use headphones on the phone or others hear an echo." />
    </section>
  );
}
interface PhoneCamState { supported: boolean; packaged: boolean; installed: boolean; current: boolean; running: boolean }
const PHONECAM_SAID: Record<string, string> = {
  ok: 'Done. Phone Deck Camera is on this PC.',
  declined: 'Windows was told no, so nothing changed. Press the button again and choose Yes.',
  damaged: 'The camera file that came with Phone Deck is damaged. Install Phone Deck again.',
  unsupported: 'The phone camera needs Windows 11.',
  missing: 'This copy of Phone Deck does not carry the camera.',
  waiting: 'Windows did not answer in time. Try again.',
  failed: 'The camera could not be changed. Try again, or restart this PC first.',
};
/** The camera Phone Deck itself puts on this PC: any Android phone, over the cable or Wi-Fi, in every app. Windows 11 only. */
export function PhoneCamCard({ d, set }: SectionProps) {
  const [st, setSt] = useState<PhoneCamState | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');
  const look = () => void api<PhoneCamState>('GET', '/api/settings/phonecam').then((r) => r.status === 200 && setSt(r.data));
  useEffect(() => {
    look();
    window.addEventListener('focus', look);
    return () => window.removeEventListener('focus', look);
  }, []);
  const change = async (what: 'install' | 'remove') => {
    setBusy(true); setSaid('');
    const r = await api<{ result: string; state: PhoneCamState }>('POST', `/api/settings/phonecam/${what}`);
    setBusy(false);
    if (r.status === 200) { setSt(r.data.state); setSaid(what === 'remove' && r.data.result === 'ok' ? 'Phone Deck Camera is off this PC.' : PHONECAM_SAID[r.data.result] ?? PHONECAM_SAID.failed!); }
    else setSaid(PHONECAM_SAID.failed!);
  };
  return (
    <section className="card wide" data-card="phonecam" tabIndex={-1}>
      <h2>Phone Deck Camera</h2>
      <p className="help">Your phone’s camera as a webcam on this PC, in every app. Any Android phone, over the cable or Wi-Fi. It needs Windows 11.</p>
      {st && !st.supported && <div className="status-line"><Dot tone="warn" /><span>This PC has an older Windows, so the camera cannot be added.</span></div>}
      {st && st.supported && !st.packaged && <div className="status-line"><Dot tone="warn" /><span>This copy of Phone Deck does not carry the camera.</span></div>}
      {st && st.supported && st.packaged && (
        <>
          <div className="status-line"><Dot tone={st.installed ? 'good' : 'warn'} /><span>{st.installed ? (st.current ? 'Phone Deck Camera is on this PC.' : 'Phone Deck Camera is on this PC, and a newer one came with this Phone Deck.') : 'Phone Deck Camera is not on this PC yet.'}</span></div>
          {!st.installed && <p className="help">Adding it copies one small file under Program Files, and Windows asks you first.</p>}
          <div className="row-btns">
            {(!st.installed || !st.current) && <button className="btn primary" disabled={busy} onClick={() => void change('install')}>{busy ? 'Waiting for Windows…' : st.installed ? 'Update the camera' : 'Add the camera'}</button>}
            {st.installed && <button className="btn quiet" disabled={busy} onClick={() => void change('remove')}>Remove</button>}
          </div>
          {said && <p className="help" role="status">{said}</p>}
          {st.installed && <Sw d={d} set={set} path="controls.phoneCamera" label="Let a phone be the webcam" help="Save and restart, then switch it on in the Phone Deck app’s settings, under Camera. In your call or recording app, pick Phone Deck Camera. It works while Phone Deck is open on the phone." />}
        </>
      )}
    </section>
  );
}
/** Windows can already do this, and as a real webcam every app sees, so Phone Deck only opens the page where it is switched on. */
export function CameraCard() {
  const [said, setSaid] = useState('');
  const open = async () => {
    const r = await api<{ opened: boolean }>('POST', '/api/settings/camera/open');
    setSaid(r.status === 200 && r.data.opened ? 'Turn on “Use as a connected camera” for your phone.' : 'Windows could not open that page. Open Windows Settings › Bluetooth & devices › Mobile devices yourself.');
  };
  return (
    <section className="card wide" data-card="camera" tabIndex={-1}>
      <h2>Phone as a webcam</h2>
      <p className="help">Windows 11 can use your phone’s camera as a webcam over Wi-Fi, in every app. The phone needs Android 10 or later and the Link to Windows app.</p>
      <div className="row-btns"><button className="btn primary" onClick={() => void open()}>Set up the phone camera</button></div>
      {said && <p className="help" role="status">{said}</p>}
    </section>
  );
}
export function SecondScreen({ d, set }: SectionProps) {
  const [all, setAll] = useState<PcDisplay[] | null>(null);
  const [driver, setDriver] = useState<Driver | null>(null);
  const [installing, setInstalling] = useState(false);
  const [said, setSaid] = useState('');
  const load = () => void api<{ displays: PcDisplay[]; driver: Driver | null }>('GET', '/api/settings/displays').then((r) => { if (r.status === 200) { setAll(r.data.displays); setDriver(r.data.driver); } });
  useEffect(load, []);
  const install = async () => {
    setInstalling(true); setSaid('');
    const before = all?.length ?? 0;
    const r = await api<{ result: string; driver: Driver }>('POST', '/api/settings/displays/install');
    setInstalling(false);
    if (r.status !== 200) return setSaid(DRIVER_SAID.failed!);
    setDriver(r.data.driver);
    if (r.data.result !== 'installed') return setSaid(DRIVER_SAID[r.data.result] ?? DRIVER_SAID.failed!);
    // Windows takes a moment to bring the new display up
    await new Promise((done) => setTimeout(done, 4000));
    const now = await api<{ displays: PcDisplay[] }>('GET', '/api/settings/displays');
    if (now.status === 200) setAll(now.data.displays);
    setSaid(now.status === 200 && now.data.displays.length > before
      ? 'Installed. Press Windows + P and choose Extend to use the new display.'
      : 'Installed, but no new display has appeared yet. Press Windows + P and choose Extend, or restart the PC.');
  };
  const others = (all ?? []).filter((x) => !x.primary && x.output >= 0);
  const chosen: string = d.controls?.screenDisplay ?? '';
  const made = others.some((x) => x.virtual);
  const label = (x: PcDisplay) => `${x.virtual ? 'Virtual display' : `Display ${x.name.replace(/\D/g, '')}`}, ${x.width} × ${x.height}`;
  return (
    <section className="card wide" data-card="screen" tabIndex={-1}>
      <h2>Phone as a second monitor</h2>
      <p className="help">The phone shows one of this PC’s displays on a Screen page, and you drag windows onto it (Windows + P, Extend). Everything on the display shown is visible on the phone, so turn this on only for phones you trust.</p>
      <Sw d={d} set={set} path="controls.screen" label="Show a display on the phone" help="A virtual display takes the phone’s shape by itself; if black bars stay, restart this PC once. Needs ffmpeg, the same as cameras. Save and restart Phone Deck after turning it on." />
      <FfmpegMissing lost="the phone gets no picture" />
      <Field label="Which display the phone shows" help="The mouse from the phone goes to the same one. Save and restart after changing it.">
        <select value={chosen} onChange={(e) => set('controls.screenDisplay', e.target.value || undefined)}>
          <option value="">{made ? 'Automatic: the virtual display' : 'Automatic: the second screen'}</option>
          {others.map((x) => <option key={x.name} value={x.name}>{label(x)}</option>)}
          {chosen && !others.some((x) => x.name === chosen) && <option value={chosen}>Display {chosen.replace(/\D/g, '')}, not connected now</option>}
        </select>
      </Field>
      {all && !made && !driver?.canInstall && <p className="help">{driver?.installed ? 'The virtual display driver is installed, but its display is not on. Press Windows + P and choose Extend.' : others.length ? 'No virtual display on this PC, so the phone copies a real screen you already have.' : 'This PC has one display, so there is nothing extra to show yet.'}</p>}
      {driver?.canInstall && (
        <div className="vdd">
          <p className="help">{others.length ? 'Right now the phone copies a screen you already have.' : 'This PC has one display.'} Add a monitor just for the phone with the free Virtual Display Driver. Windows asks for an administrator’s permission, and may ask you to trust SignPath Foundation. The driver stays if you remove Phone Deck; remove it in Device Manager, under Display adapters.</p>
          <button className="btn primary" disabled={installing} onClick={() => void install()}>{installing ? 'Waiting for Windows…' : 'Add a virtual display'}</button>
        </div>
      )}
      {said && <p className="help" role="status">{said}</p>}
      <Sw d={d} set={set} path="controls.screenInput" label="Let the phone use the mouse on that display" help="Tap to click, press and hold to right-click, drag to move windows, two fingers to scroll. Only on what the phone is shown; no typing. Each stretch of use is logged. Save and restart after turning it on." />
      <Sw d={d} set={set} path="controls.screenMain" label="Also show your main screen when there is only one display" help="For Duplicate and Second screen only. It also applies to PC screen only and to a missing second display. The phone then sees everything on your desktop, and can click anywhere on it if the mouse is on. Save and restart after turning it on." />
    </section>
  );
}
