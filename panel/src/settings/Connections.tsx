import { api } from './api';
import { Card, Copyable, Dot, More, Toggle } from './Fields';
import { type Ask, type Cfg, localDay, type SectionProps, splitAddresses } from './settingsModel';
import qrcode from 'qrcode-generator';
import { useCallback, useEffect, useMemo, useState } from 'react';

// ----------------------------------------------------------------------------------------------- Connection status
interface Status { phone: { secondsAgo: number; via: 'usb' | 'wifi' } | null; usb: { found: boolean; phones: string[]; problem?: string; waiting?: { serial: string; state: string }[]; sight?: 'ready' | 'driver' | 'no-debugging' | 'none' | 'unknown'; app?: string } | null; wifi: { setUp: boolean; listening: boolean; enrolled: number } }

export function useStatus(): Status | null {
  const [s, setS] = useState<Status | null>(null);
  useEffect(() => {
    let on = true;
    const tick = () => void api<Status>('GET', '/api/settings/status').then((r) => { if (on && r.status === 200) setS(r.data); }).catch(() => {});
    tick();
    const t = window.setInterval(tick, 5000);
    return () => { on = false; window.clearInterval(t); };
  }, []);
  return s;
}

// ----------------------------------------------------------------------------------------------- the cable, in words
type UsbLine = { tone: 'good' | 'warn' | 'off'; text: string };
export function usbLine(st: Status | null): UsbLine {
  const u = st?.usb;
  if (!u) return { tone: 'off', text: 'The USB connection is turned off. Turn it on under Connection options, above.' };
  if (!u.found) return { tone: 'warn', text: 'One thing is missing on this PC: the USB tool (adb, part of Android platform-tools). Get it below.' };
  if (u.phones.length && u.app === 'other-signature') return { tone: 'warn', text: 'A phone is connected, but its Phone Deck app came from a different build, so this PC cannot update it. Uninstall Phone Deck on the phone once and install the APK from the same release as this PC.' };
  if (u.phones.length) return { tone: 'good', text: 'A phone is plugged in and connected.' };
  const is = (s: string) => u.waiting?.some((w) => w.state === s);
  if (is('unauthorized')) return { tone: 'warn', text: 'A phone is plugged in but has not allowed this PC yet. On the phone, tick Always allow and tap Allow. No prompt? Unplug it, turn USB debugging off and on, and plug it in again.' };
  if (is('no permissions')) return { tone: 'warn', text: 'Windows sees a phone but cannot talk to it. Install the phone maker’s USB driver (for Samsung: Samsung USB Driver for Mobile Phones), then plug it in again.' };
  if (u.waiting?.length) return { tone: 'warn', text: 'A phone is plugged in but not ready yet (offline). Unplug it and plug it in again.' };
  if (u.sight === 'no-debugging') return { tone: 'warn', text: 'A phone is plugged in, but USB debugging is off on it. Turn it on in Settings › Developer options on the phone.' };
  if (u.sight === 'driver') return { tone: 'warn', text: 'Windows sees the phone but has no working driver for it. Install the phone maker’s USB driver, then plug it in again.' };
  if (u.sight === 'ready') return { tone: 'warn', text: 'Windows sees the phone, but the USB tool does not answer. Phone Deck is starting the tool again; give it half a minute.' };
  if (u.problem) return { tone: 'warn', text: `The USB tool reported a problem: ${u.problem}` };
  if (u.sight === 'none') return { tone: 'off', text: 'No phone found on USB. Plugged in already? Try another cable (some only charge) or another USB port.' };
  return { tone: 'off', text: 'Waiting for a phone to be plugged in.' };
}
/** Google's adb, which can't be bundled: one button fetches it. */
export function GetUsbTool({ why = 'Phone Deck needs Google’s free Android platform-tools to talk to the phone over the cable.' }: { why?: string }) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');
  const get = async () => {
    setBusy(true); setSaid('');
    const r = await api<Cfg>('POST', '/api/settings/usb/install', {});
    setBusy(false);
    setSaid(r.status === 200 ? 'The USB tool is ready. You can plug the phone in now.' : `Could not get the USB tool: ${r.data?.error ?? 'no answer'}.`);
  };
  return (
    <div className="getadb">
      <p className="help">{why} It is about 7 MB. Phone Deck uses winget if this PC has it, otherwise it downloads the tools from Google. By continuing you accept <a href="https://developer.android.com/studio/releases/platform-tools" target="_blank" rel="noreferrer">Google’s terms</a>.</p>
      <div className="row-btns"><button className="btn primary" disabled={busy} onClick={() => void get()}>{busy ? 'Getting the USB tool… (up to a minute)' : 'Get the USB tool'}</button></div>
      {said && <p className="help" role="status">{said}</p>}
    </div>
  );
}

// ----------------------------------------------------------------------------------------------- Connect a phone
type PhoneAddresses = { usb: { url: string }; wifi: { on: boolean; enrolled: number; ca: string | null; addresses: { name: string; url: string }[]; restartNeeded: boolean } };
interface Enrolment { device: { id: string; name: string; notAfter: string }; password: string; files: { name: string; base64: string; type: string }[]; pushed?: string; pushError?: string }

function download(f: { name: string; base64: string; type: string }) {
  const bytes = Uint8Array.from(atob(f.base64), (ch) => ch.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: f.type }));
  const a = document.createElement('a');
  a.href = url; a.download = f.name; a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** A QR code for the Android app's scanner. Dark on light so any phone camera reads it. */
function Qr({ text, label }: { text: string; label: string }) {
  const svg = useMemo(() => { const q = qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({ cellSize: 4, margin: 3, scalable: true }); }, [text]);
  return <div className="qr" role="img" aria-label={label} dangerouslySetInnerHTML={{ __html: svg }} />;
}

/** Pairs the Phone Deck app on a phone plugged in by USB: a one-time code that works for five minutes. */
function AppPairing({ notify }: { notify: (m: string) => void }) {
  const [pair, setPair] = useState<{ link: string; until: number } | null>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!pair) return; const t = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(t); }, [pair]);
  const make = async () => {
    const r = await api<{ code: string; url: string; expiresIn: number }>('POST', '/api/settings/pair-code', { name: 'Phone Deck app' });
    if (r.status !== 200) return notify('Could not make a pairing code.');
    setPair({ link: `phonedeck://pair?url=${encodeURIComponent(r.data.url)}&code=${encodeURIComponent(r.data.code)}`, until: Date.now() + r.data.expiresIn * 1000 });
    setNow(Date.now());
  };
  const left = pair ? Math.max(0, Math.round((pair.until - now) / 1000)) : 0;
  return (
    <More label="Pair the Phone Deck app">
      <p className="help">With the phone plugged in, open the Phone Deck app and tap <b>Scan pairing code</b>. The code works once, for five minutes.</p>
      {pair && left > 0 ? (
        <div className="qr-row">
          <Qr text={pair.link} label="Pairing code for the Phone Deck app" />
          <p className="help">Works for {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')} more.</p>
        </div>
      ) : <div className="row-btns"><button className="btn" onClick={() => void make()}>{pair ? 'Make a new code' : 'Show a pairing code'}</button></div>}
    </More>
  );
}

function AppWifi({ addresses, ca, notify }: { addresses: { name: string; url: string }[]; ca: string | null; notify: (m: string) => void }) {
  const [wifi, setWifi] = useState<{ code: string; until: number } | null>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!wifi) return; const t = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(t); }, [wifi]);
  const make = async () => {
    const r = await api<{ code: string; expiresIn: number }>('POST', '/api/settings/wifi/app-code', { name: 'Phone Deck app' });
    if (r.status !== 200) return notify('Could not make a Wi-Fi code.');
    setWifi({ code: r.data.code, until: Date.now() + r.data.expiresIn * 1000 });
    setNow(Date.now());
  };
  const left = wifi ? Math.max(0, Math.round((wifi.until - now) / 1000)) : 0;
  return (
    <More label="Set up the Phone Deck app on Wi-Fi">
      <p className="help">With the phone plugged in over USB, open the Phone Deck app and tap <b>Scan pairing code</b>. The app gets its own Wi-Fi certificate, so nothing has to be installed in the phone’s settings. The code works once, for five minutes.</p>
      {wifi && left > 0 && ca ? (() => {
        const { home, other } = splitAddresses(addresses);
        const code = (x: { name: string; url: string }) => {
          const host = new URL(x.url).hostname;
          return (
            <figure className="qr-item" key={x.url}>
              <Qr text={`phonedeck://wifi?url=${encodeURIComponent(x.url)}&ca=${ca}&code=${encodeURIComponent(wifi.code)}`} label={`Wi-Fi code for ${x.name}, ${host}`} />
              <figcaption><b>{x.name}</b><span className="mono">{host}</span></figcaption>
            </figure>
          );
        };
        return (
          <>
            <div className="qr-row">{home.map(code)}</div>
            <p className="help">Works for {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')} more.{home.length > 1 ? ' Scan the one for the network your phone is on.' : ''}</p>
            {other.length > 0 && <More label="Other networks"><p className="help">Virtual adapters and VPNs. A phone on your home Wi-Fi can’t use these.</p><div className="qr-row">{other.map(code)}</div></More>}
          </>
        );
      })() : <div className="row-btns"><button className="btn" onClick={() => void make()}>{wifi ? 'Make a new code' : 'Show a Wi-Fi code'}</button></div>}
    </More>
  );
}

export function Connect({ d, set, notify, ask }: SectionProps & { notify: (m: string) => void; ask: (a: Ask) => void }) {
  const st = useStatus();
  const [addr, setAddr] = useState<PhoneAddresses | null>(null);
  const [creds, setCreds] = useState<Cfg[]>([]);
  const [wifiPhones, setWifiPhones] = useState<{ devices: Cfg[]; available: boolean }>({ devices: [], available: false });
  const [pairName, setPairName] = useState('');
  const [made, setMade] = useState<string | null>(null);
  const [enrolName, setEnrolName] = useState('');
  const [push, setPush] = useState(true);
  const [enrolled, setEnrolled] = useState<Enrolment | null>(null);
  const [busy, setBusy] = useState('');
  const [firewall, setFirewall] = useState<'allowed' | 'missing' | 'unknown' | null>(null);
  const load = useCallback(async () => {
    const [a, c, w] = await Promise.all([api<PhoneAddresses>('GET', '/api/settings/addresses'), api<Cfg>('GET', '/api/credentials'), api<Cfg>('GET', '/api/settings/wifi/devices')]);
    if (a.status === 200) setAddr(a.data);
    setCreds(c.data.credentials ?? []);
    setWifiPhones(w.data as any);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const pair = async () => {
    const r = await api<Cfg>('POST', '/api/pair', { name: pairName || 'phone' });
    if (r.status === 201) { setMade(r.data.secret); setPairName(''); await load(); } else notify('Could not create a pairing key.');
  };
  const setUpWifi = async () => {
    setBusy('setup');
    const r = await api<Cfg>('POST', '/api/settings/wifi/setup', {});
    setBusy('');
    if (r.status !== 200) return notify('Could not set up Wi-Fi.');
    await load();
    if (!d.wifi?.enabled) set('wifi.enabled', true);
    notify('Wi-Fi is set up. Save your changes to turn it on.');
  };
  const wifiSaved = !!addr?.wifi.on;
  useEffect(() => {
    if (!wifiSaved) return;
    void api<Cfg>('GET', '/api/settings/wifi/firewall').then((r) => setFirewall(r.status === 200 ? r.data.state : 'unknown'));
  }, [wifiSaved]);
  const allowFirewall = async () => {
    setBusy('firewall');
    const r = await api<Cfg>('POST', '/api/settings/wifi/firewall', {});
    setBusy('');
    if (r.status !== 200) return notify(`${r.data?.error ?? 'Windows could not add the rule'}.`.replace(/^\w/, (c) => c.toUpperCase()));
    setFirewall(r.data.state);
    notify(r.data.state === 'allowed' ? 'Phones on your home Wi-Fi can now reach this PC.' : 'Windows did not confirm the rule.');
  };
  const enrol = async () => {
    setBusy('enrol');
    const r = await api<Enrolment>('POST', '/api/settings/wifi/devices', { name: enrolName || 'phone', push });
    setBusy('');
    if (r.status !== 201) return notify(r.status === 409 ? 'Set up Wi-Fi first.' : 'Could not add the phone.');
    setEnrolled(r.data); setEnrolName(''); await load();
  };
  const revoke = (id: string, label: string, wifi: boolean) => ask({
    title: `Remove “${label}”?`, body: 'It stops working at once. To use it again you would connect it again.', label: 'Remove',
    run: async () => { await api('DELETE', wifi ? `/api/settings/wifi/devices/${id}` : `/api/credentials/${id}`); await load(); notify(`Removed ${label}.`); },
  });
  const phones = creds.filter((c) => c.role === 'device');
  const usbState = usbLine(st);
  const wifiOn = !!d.wifi?.enabled;
  return (
    <>
      <Card wide id="usb" title="With a USB cable" help="The simplest way: the phone stays charged and nothing goes over your network.">
        <div className="status-line"><Dot tone={usbState.tone} /><span>{usbState.text}</span></div>
        {st?.usb && !st.usb.found && <GetUsbTool />}
        {st?.usb?.found && !st.usb.phones.length && !st.usb.waiting?.length && (
          <More label="The phone is plugged in but nothing happens">
            <ol className="howto">
              <li>Check that <b>USB debugging</b> is on, and that the cable carries data: some cables only charge. A different USB port can help.</li>
              <li>When you plug in, pull down the phone’s notifications and set USB to <b>File transfer</b>. Some phones only allow debugging in that mode.</li>
              <li>Many phones, Samsung especially, need the maker’s USB driver on Windows. Install it from the maker’s website, then plug in again.</li>
              <li>Still nothing? Open Windows <b>Device Manager</b> with the phone plugged in: a yellow warning on the phone means its driver is missing.</li>
            </ol>
          </More>
        )}
        <ol className="howto">
          <li>On the phone, open <b>Settings › About phone</b> and tap <b>Build number</b> seven times to unlock Developer options.</li>
          <li>In <b>Settings › Developer options</b>, turn on <b>USB debugging</b>.</li>
          <li>Plug the phone into this PC and tap <b>Allow</b> when the phone asks. Phone Deck opens on the phone by itself.</li>
        </ol>
        {addr && <Copyable label="Address" text={addr.usb.url} />}
        <AppPairing notify={notify} />
        <More label="Pair a phone by hand">
          <p className="help">Only needed if the phone asks for a pairing key. The key is shown once; type or paste it into the phone.</p>
          {made && <div className="note" role="status">New pairing key: <span className="secret">{made}</span><div className="row-btns"><button className="btn" onClick={() => setMade(null)}>Done</button></div></div>}
          <div className="inline">
            <input type="text" value={pairName} onChange={(e) => setPairName(e.target.value)} placeholder="Name, like Kitchen phone" aria-label="Name for the phone" />
            <button className="btn" onClick={() => void pair()}>Make a pairing key</button>
          </div>
        </More>
      </Card>

      <Card wide id="wifi" title="Over Wi-Fi" help="No cable needed. Each phone gets its own certificate, so no other device on your network can get in." path="wifi">
        {st?.usb && !st.usb.found && <GetUsbTool why="Phone Deck uses Google’s free Android platform-tools to copy the app and certificates to a phone." />}
        {!wifiPhones.available ? (
          <>
            <p className="help">Wi-Fi is not set up on this PC yet. Setting it up creates a private certificate for Phone Deck. Nothing is opened to the network until you also save.</p>
            <div className="row-btns"><button className="btn primary" disabled={busy === 'setup'} onClick={() => void setUpWifi()}>{busy === 'setup' ? 'Setting up…' : 'Set up Wi-Fi'}</button></div>
          </>
        ) : (
          <>
            <Toggle label="Let phones connect over Wi-Fi" help="Opens a second, certificate-only door on this PC’s home network." value={wifiOn} onChange={(v) => set('wifi.enabled', v ? true : undefined)} />
            {wifiOn && addr?.wifi.addresses.map((x) => <Copyable key={x.url} label={x.name} text={x.url} />)}
            {wifiOn && addr?.wifi.on && addr.wifi.addresses.length > 0 && (
              <AppWifi addresses={addr.wifi.addresses} ca={addr.wifi.ca} notify={notify} />
            )}
            {wifiOn && !addr?.wifi.on && <div className="warnline">Save and apply your changes to start listening on Wi-Fi.</div>}
            {wifiOn && addr?.wifi.on && firewall === 'allowed' && <div className="status-line"><Dot tone="good" /><span>Windows Firewall lets phones on your home network in.</span></div>}
            {wifiOn && addr?.wifi.on && firewall === 'missing' && (
              <div className="warnline">
                Windows Firewall may block phones on Wi-Fi. Allowing it opens only the Phone Deck port, only on networks marked private, and Windows asks for administrator approval.
                <div className="row-btns"><button className="btn" disabled={busy === 'firewall'} onClick={() => void allowFirewall()}>{busy === 'firewall' ? 'Waiting for Windows…' : 'Allow on home networks'}</button></div>
              </div>
            )}
            {addr?.wifi.restartNeeded && <div className="warnline">This PC has a new network address. Save and apply, or restart Phone Deck, to use it.</div>}
            <h3 className="gh">Add a phone</h3>
            {!enrolled ? (
              <>
                <div className="inline">
                  <input type="text" value={enrolName} onChange={(e) => setEnrolName(e.target.value)} placeholder="Name, like Kitchen phone" aria-label="Name for the new phone" />
                  <button className="btn primary" disabled={busy === 'enrol'} onClick={() => void enrol()}>{busy === 'enrol' ? 'Adding…' : 'Add phone'}</button>
                </div>
                <Toggle label="Copy the certificate to the phone over USB" help="If the phone is plugged in now, its two files go straight into its Download folder." value={push} onChange={setPush} />
              </>
            ) : (
              <div className="enrol">
                <p><b>“{enrolled.device.name}” is added.</b> {enrolled.pushed ? 'Its two files are in the phone’s Download folder.' : enrolled.pushError ? `The files could not be copied to the phone (${enrolled.pushError}). Download them and move them to the phone.` : 'Download its two files and move them to the phone.'}</p>
                <div className="row-btns">{enrolled.files.map((f) => <button key={f.name} className="btn" onClick={() => download(f)}>Download {f.name.endsWith('.crt') ? 'Phone Deck certificate' : 'phone certificate'}</button>)}</div>
                <p className="help">Certificate password, shown once:</p>
                <Copyable text={enrolled.password} />
                <ol className="howto">
                  <li>On the phone, open <b>Settings</b> and search for <b>certificate</b>, then choose <b>Install a certificate</b>.</li>
                  <li>Choose <b>CA certificate</b> and pick <span className="mono">phonebox-ca.crt</span>. Android warns you; that is expected.</li>
                  <li>Choose <b>VPN and app user certificate</b>, pick the <span className="mono">.p12</span> file and enter the password above.</li>
                  <li>In the Phone Deck app, tap <b>Scan pairing code</b> and scan the code under <b>Set up the Phone Deck app on Wi-Fi</b>. Without the app, open the Wi-Fi address above in Chrome and choose the certificate when asked.</li>
                </ol>
                <div className="row-btns"><button className="btn" onClick={() => setEnrolled(null)}>Done</button></div>
              </div>
            )}
          </>
        )}
      </Card>

      <Card wide id="phones" title="Your phones" help="Every phone that can connect. Remove one you have lost or given away and it stops working at once.">
        <div className="tscroll">
          <table>
            <thead><tr><th>Name</th><th>Connects by</th><th>Added</th><th><span className="sr">Actions</span></th></tr></thead>
            <tbody>
              {phones.map((c) => <tr key={c.id}><td>{c.name}</td><td>USB cable</td><td>{localDay(c.createdAt)}</td><td className="act"><button className="btn quiet" onClick={() => revoke(c.id, c.name, false)}>Remove</button></td></tr>)}
              {wifiPhones.devices.map((c) => <tr key={c.id}><td>{c.name}</td><td>Wi-Fi, until {localDay(c.notAfter)}</td><td>{localDay(c.createdAt)}</td><td className="act"><button className="btn quiet" onClick={() => revoke(c.id, c.name, true)}>Remove</button></td></tr>)}
              {!phones.length && !wifiPhones.devices.length && <tr><td colSpan={4} className="muted">No phones yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
