import { StylePicker, THEMES } from '../theme';
import { api } from './api';
import { GetUsbTool, usbLine, useStatus } from './Connections';
import { PlaceSearch } from './Feeds';
import { Dot, Toggle } from './Fields';
import { ago, type Cfg, local, type SectionProps, tidy } from './settingsModel';
import { ACTION } from './SystemSettings';
import { useEffect, useMemo, useState } from 'react';

const TIPS = [
  'Tip: Ctrl+S shows exactly what will change before it saves, and the last ten versions are kept.',
  'Tip: night dimming and keep-awake are set on each phone, under the gear.',
  'Tip: mark a risky shortcut “Hold to run”, so a stray tap cannot start it.',
  'Tip: plug in a USB cable to charge and connect at once, with nothing going over your network.',
  'Tip: drag a tile onto another page tab in Layout to move it.',
];
export function Home({ d, set, theme, go, addShortcut, onSetup }: { d: Cfg; set: (path: string, value: unknown) => void; theme: string; go: (tab: string, card?: string) => void; addShortcut: () => void; onSetup: () => void }) {
  const st = useStatus();
  const [recent, setRecent] = useState<Cfg[] | null>(null);
  useEffect(() => { void api<Cfg>('GET', '/api/audit').then((r) => setRecent(r.data.entries ?? [])).catch(() => setRecent([])); }, []);
  const phoneNow = st?.phone && st.phone.secondsAgo < 30;
  const phoneLine = !st ? 'Checking…'
    : phoneNow ? `Your phone is connected ${st.phone!.via === 'usb' ? 'by USB cable' : 'over Wi-Fi'}`
    : st.phone ? `Your phone was last connected ${ago(st.phone.secondsAgo)}, ${st.phone.via === 'usb' ? 'by USB cable' : 'over Wi-Fi'}`
    : 'No phone has connected since the PC started';
  const cable = !st?.usb ? 'The USB connection is turned off (Phone, Connection options).'
    : !st.usb.found ? 'The USB tool (adb) was not found on this PC, so the cable connection cannot work yet.'
    : st.usb.phones.length ? `${st.usb.phones.length === 1 ? 'A phone is' : `${st.usb.phones.length} phones are`} plugged in by USB.`
    : 'No phone is plugged in by USB right now.';
  const shortcuts = (d.shortcuts ?? []).length;
  const steps: { done: boolean; title: string; text: string; action: string; run: () => void }[] = [
    { done: !!st?.phone, title: 'Connect your phone', text: 'Plug it in with a USB cable, or set it up over Wi-Fi.', action: 'Show me how', run: () => go('settings', 'usb') },
    { done: !!d.feeds?.weather?.latitude, title: 'Choose your town', text: 'For the weather, sunrise and prayer times.', action: 'Choose', run: () => go('widgets', 'weather') },
    { done: shortcuts > 0, title: 'Add a button for an app', text: 'Open a program on this PC with one tap on the phone.', action: 'Add a shortcut', run: addShortcut },
    { done: !!d.layout, title: 'Arrange the phone screen', text: 'Pick which widgets show, and where.', action: 'Arrange', run: () => go('layout') },
  ];
  const left = steps.filter((s) => !s.done).length;
  const next = steps.find((s) => !s.done);
  const tip = useMemo(() => Math.floor(Math.random() * TIPS.length), []);
  const lastE = [...(recent ?? [])].reverse().find((e) => !/^(auth\.fail|settings\.(code|session)|media\.now)$/.test(e.action));
  const last = lastE ? `${(ACTION[lastE.action] ?? ((x: string) => `${lastE.action.replace(/[._]/g, ' ')}${x ? `: ${x}` : ''}`))(lastE.action === 'run' ? (((d.shortcuts ?? []) as Cfg[]).find((x) => x.id === lastE.detail)?.label ?? lastE.detail ?? '') : lastE.action.endsWith('.created') ? '' : lastE.detail ?? '')}, ${local(lastE.ts)}` : '';
  const c: Cfg = d.controls ?? {};
  const allowed = [c.media && 'media keys', c.audio && 'volume', c.nowPlaying && 'now playing', c.audioDevices && 'sound devices', c.power?.enabled && 'power', c.cameraAccess && 'camera switch', c.kill?.enabled && 'closing programs'].filter(Boolean) as string[];
  return (
    <>
      <section className="card wide home-hero" data-card="status" tabIndex={-1}>
        <Dot tone={phoneNow ? 'good' : st?.phone ? 'warn' : 'off'} />
        <h2>{phoneLine}</h2>
        <p className="help">{cable}{st?.wifi.setUp ? ` Wi-Fi: ${st.wifi.listening ? 'on' : 'set up, not on'}, ${st.wifi.enrolled === 1 ? '1 phone' : `${st.wifi.enrolled} phones`} added.` : ''}</p>
        {last && <p className="home-last">Last thing it did: {last}</p>}
      </section>

      {next && (
        <section className="card wide home-next" data-card="next" tabIndex={-1}>
          <div><small>{left === steps.length ? 'First step' : `Next step, ${left} to go`}</small><h2>{next.title}</h2><p className="help">{next.text}</p></div>
          <button className="btn primary" onClick={next.run}>{next.action}</button>
        </section>
      )}

      <div className="home-tiles">
        <button className="home-tile" onClick={() => go('layout')}><b>Arrange the screen</b><span>Choose which widgets show, and where.</span></button>
        <button className="home-tile" onClick={addShortcut}><b>Add a shortcut</b><span>Open a program on this PC with one tap.</span></button>
        {st?.phone && <button className="home-tile" onClick={() => go('phone', 'usb')}><b>Connect a phone</b><span>By USB cable or over Wi-Fi.</span></button>}
      </div>

      <p className="home-tip" role="note">{TIPS[tip]}</p>
    </>
  );
}


const PILL_CHOICES: [string, string][] = [['weather', 'Weather'], ['prayer', 'Next prayer'], ['system', 'CPU and memory'], ['now-playing', 'Now playing'], ['sound', 'Sound'], ['shortcuts', 'Shortcuts']];
function PillPicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="pill-picks">
      {PILL_CHOICES.map(([id, name]) => (
        <label key={id}><input type="checkbox" checked={value.includes(id)} onChange={(e) => onChange(PILL_CHOICES.map(([x]) => x).filter((x) => (x === id ? e.target.checked : value.includes(x))))} />{name}</label>
      ))}
    </div>
  );
}

// ----------------------------------------------------------------------------------------------- the Glass wallpaper
const WALLPAPERS: [string, string, string][] = [
  ['drift', 'Drift (moving)', 'radial-gradient(55% 80% at 20% 30%, #7060e6, transparent 70%), radial-gradient(55% 75% at 78% 72%, #2496aa, transparent 70%), radial-gradient(45% 65% at 74% 20%, #be5aa0, transparent 72%), #07080d'],
  ['dusk', 'Dusk', 'radial-gradient(60% 80% at 15% 20%, #5e348c, transparent 70%), radial-gradient(60% 80% at 90% 10%, #1c4078, transparent 70%), radial-gradient(55% 70% at 70% 100%, #aa5218, transparent 72%), #0b0b10'],
  ['ocean', 'Ocean', 'radial-gradient(60% 80% at 15% 20%, #145a96, transparent 70%), radial-gradient(60% 80% at 90% 15%, #14828c, transparent 70%), radial-gradient(60% 70% at 60% 100%, #283c8c, transparent 72%), #070b12'],
  ['ember', 'Ember', 'radial-gradient(60% 80% at 18% 25%, #aa3c14, transparent 70%), radial-gradient(60% 80% at 85% 10%, #c8781e, transparent 70%), radial-gradient(60% 70% at 60% 100%, #781e32, transparent 72%), #0f0907'],
  ['forest', 'Forest', 'radial-gradient(60% 80% at 15% 20%, #1e6e46, transparent 70%), radial-gradient(60% 80% at 88% 15%, #5a8228, transparent 70%), radial-gradient(60% 70% at 60% 100%, #14505a, transparent 72%), #070c09'],
  ['rose', 'Rose', 'radial-gradient(60% 80% at 15% 20%, #a03264, transparent 70%), radial-gradient(60% 80% at 88% 15%, #6e3ca0, transparent 70%), radial-gradient(60% 70% at 60% 100%, #be5a46, transparent 72%), #0f080c'],
  ['graphite', 'Graphite', 'radial-gradient(70% 80% at 20% 20%, #4a4a52, transparent 70%), radial-gradient(60% 70% at 85% 90%, #3a3a40, transparent 72%), #0c0c0e'],
];
/** The wallpaper behind the Frosted Glass style. Saved on the PC, so every phone shows the same one. */
export function WallpaperPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="wallpapers">
      <h3 className="gh">Glass wallpaper</h3>
      <p className="help">The backdrop behind the frosted tiles, when a phone uses the Glass style. Every phone shows the same one.</p>
      <div className="wp-row" role="radiogroup" aria-label="Glass wallpaper">
        {WALLPAPERS.map(([id, name, bg]) => (
          <button key={id} role="radio" aria-checked={value === id} className="wp" onClick={() => onChange(id)}>
            <span className="wp-swatch" style={{ background: bg }} aria-hidden="true" />{name}
          </button>
        ))}
      </div>
    </div>
  );
}

// ----------------------------------------------------------------------------------------------- first-run setup
/** Four steps for a PC that has never been set up: connect the phone, choose the town, pick a style, save. */
export function SetupFlow({ d, set, theme, setTheme, onSave, onDone }: SectionProps & { theme: string; setTheme: (t: string) => void; onSave: () => void; onDone: () => void }) {
  const [step, setStep] = useState(0);
  const st = useStatus();
  const w: Cfg = d.feeds?.weather ?? {};
  const steps = ['Connect your phone', 'Your town', 'Style', 'Save'];
  const phoneOk = !!st?.phone || !!st?.usb?.phones.length;
  const usb = usbLine(st);
  return (
    <section className="card wide setup" data-card="setup" tabIndex={-1}>
      <ol className="setup-steps" aria-label="Setup steps">
        {steps.map((t, i) => <li key={t} data-on={i === step || undefined} data-done={i < step || undefined}><button className="linkish plain-link" onClick={() => setStep(i)}>{i + 1}. {t}</button></li>)}
      </ol>
      {step === 0 && (
        <div className="setup-body">
          <h2>Connect your phone</h2>
          <div className="status-line"><Dot tone={phoneOk ? 'good' : usb.tone} /><span>{phoneOk ? 'Your phone is connected. It paired itself.' : usb.text}</span></div>
          {st?.usb && !st.usb.found && <GetUsbTool />}
          <ol className="howto">
            <li>On the phone, open <b>Settings › About phone</b> and tap <b>Build number</b> seven times.</li>
            <li>In <b>Settings › Developer options</b>, turn on <b>USB debugging</b>.</li>
            <li>Plug the phone into this PC and tap <b>Allow</b>. Phone Deck opens on the phone and pairs by itself.</li>
          </ol>
          <p className="help">Rather use Wi-Fi? You can add a Wi-Fi phone later under Settings.</p>
        </div>
      )}
      {step === 1 && (
        <div className="setup-body">
          <h2>Your town</h2>
          <p className="help">For the weather, sunrise and sunset. Only the town’s position is sent to the weather service.</p>
          <PlaceSearch name={w.name} lat={w.latitude} lon={w.longitude} onPick={(pl) => set('feeds.weather', tidy({ units: 'metric', ...w, name: pl.name, latitude: pl.latitude, longitude: pl.longitude }))} />
          {d.feeds?.weather && <Toggle label="Prayer times too" help="For the same town." value={!!d.feeds?.prayer} onChange={(v) => set('feeds.prayer', v ? { method: 16 } : undefined)} />}
        </div>
      )}
      {step === 2 && (
        <div className="setup-body">
          <h2>Style</h2>
          <p className="help">How the phone and this page look on this device. You can change it any time under Settings.</p>
          <StylePicker value={theme} onChange={setTheme} />
        </div>
      )}
      {step === 3 && (
        <div className="setup-body">
          <h2>Ready</h2>
          <p className="help">Save to send this to the phone. You can add buttons for your apps and arrange the screen next.</p>
          <ul className="plain">
            <li><span>Phone</span><span className="muted">{phoneOk ? 'Connected' : 'Not connected yet'}</span></li>
            <li><span>Town</span><span className="muted">{w.name || 'Not chosen'}</span></li>
            <li><span>Style</span><span className="muted">{THEMES.find((t) => t.id === theme)?.name}</span></li>
          </ul>
        </div>
      )}
      <div className="row-btns end">
        <button className="btn quiet" onClick={onDone}>{step === 3 ? 'Finish later' : 'Skip setup'}</button>
        {step > 0 && <button className="btn" onClick={() => setStep(step - 1)}>Back</button>}
        {step < 3 ? <button className="btn primary" onClick={() => setStep(step + 1)}>Next</button> : <button className="btn primary" onClick={() => { onSave(); onDone(); }}>Save and finish</button>}
      </div>
    </section>
  );
}

export function PillsCard({ d, set }: SectionProps) {
  return (
    <section className="card wide" data-card="pills" tabIndex={-1}>
      <h2>Pill row</h2>
      <p className="help">A thin row of small capsules above every page on the phone, each showing one live thing. Tap one to open it. A pill appears only when its feature is set up. None ticked means no row.</p>
      <PillPicker value={(d.display as { pills?: string[] } | undefined)?.pills ?? []} onChange={(v) => set('display.pills', v.length ? v : undefined)} />
    </section>
  );
}
