import { api } from './api';
import { Card, Dot, Toggle, Sw } from './Fields';
import { type Cfg, local, type Meta, type SectionProps } from './settingsModel';
import { useEffect, useState } from 'react';

// ----------------------------------------------------------------------------------------------- History
export const ACTION: Record<string, (detail: string) => string> = {
  run: (x) => `Pressed the shortcut “${x}”`,
  'run.denied': (x) => `Refused a shortcut: ${x}`,
  'config.changed': () => 'Changed settings',
  'settings.session': () => 'Opened Settings',
  'settings.code': () => 'Asked to open Settings',
  'settings.exchange.fail': () => 'Refused an expired Settings link',
  'auth.fail': (x) => `Refused a request without a valid key (${x})`,
  'device.created': (x) => `Added a phone${x ? `: ${x}` : ''}`,
  'device.paired': (x) => `Added a phone: ${x}`,
  'webhook.created': (x) => `Made a webhook key${x ? `: ${x}` : ''}`,
  'credential.revoked': () => 'Removed a phone or key',
  'layout.save': () => 'Changed the phone layout',
  media: (x) => `Media key: ${x}`,
  'media.now': (x) => `Now playing: ${x}`,
  audio: (x) => `Sound: ${x}`,
  'audio.device': (x) => `Switched sound device: ${x}`,
  'audio.panic': (x) => `Panic mute: ${x}`,
  'audio.ptt': (x) => `Push to talk: ${x}`,
  power: (x) => `Power: ${x}`,
  'power.denied': (x) => `Refused a power action: ${x}`,
  'power.failed': (x) => `A power action failed: ${x}`,
  'process.kill': (x) => `Closed a program: ${x}`,
  'process.kill.denied': (x) => `Refused to close a program: ${x}`,
  'process.kill.failed': (x) => `Could not close a program: ${x}`,
  'camera.access': (x) => `Camera switch: ${x}`,
  'camera.view': (x) => `Watched the camera ${x}`,
  docker: (x) => `Container: ${x}`,
  push: (x) => `Value pushed: ${x}`,
  notify: (x) => `Notification: ${x}`,
  'wifi.setup': () => 'Set up Wi-Fi',
  'wifi.enrolled': (x) => `Added a Wi-Fi phone: ${x}`,
  'wifi.revoked': () => 'Removed a Wi-Fi phone',
  'wifi.denied': (x) => `Refused a Wi-Fi phone: ${x}`,
};

export function History({ d, meta, onRestore }: { d: Cfg; meta: Meta; onRestore: (name: string) => void }) {
  const [rows, setRows] = useState<Cfg[] | null>(null);
  const [ok, setOk] = useState<boolean | null>(null);
  const [who, setWho] = useState<Record<string, string>>({});
  const [all, setAll] = useState(false);
  useEffect(() => {
    void api<Cfg>('GET', '/api/audit').then((r) => { setRows(r.data.entries ?? []); setOk(r.data.integrity?.ok ?? null); });
    void Promise.all([api<Cfg>('GET', '/api/credentials'), api<Cfg>('GET', '/api/settings/wifi/devices')]).then(([c, w]) => {
      const m: Record<string, string> = {};
      for (const x of (c.data.credentials ?? []) as Cfg[]) m[x.id] = x.name;
      for (const x of (w.data.devices ?? []) as Cfg[]) m[`wifi-${x.id}`] = x.name;
      setWho(m);
    });
  }, []);
  const actor = (a: string) => ({ admin: 'This PC', settings: 'Settings', anonymous: 'Unknown' } as Record<string, string>)[a] ?? who[a] ?? (a.startsWith('wifi-') ? 'A Wi-Fi phone' : 'A removed key');
  const label = (id: string) => ((d.shortcuts ?? []) as Cfg[]).find((x) => x.id === id)?.label ?? id;
  const noisy = (e: Cfg) => /^(auth\.fail|settings\.(code|session)|media\.now)$/.test(e.action);
  const list = (rows ?? []).slice().reverse().filter((e) => all || !noisy(e));
  return (
    <>
      <Card wide id="activity" title="What happened" help="Everything the phone or this page changed on this PC, newest first.">
        {ok === false && <div className="ferr block">The history file has been edited outside Phone Deck. Entries may be missing or changed.</div>}
        <Toggle label="Include sign-ins and refused requests" value={all} onChange={setAll} />
        <div className="tscroll">
          <table>
            <thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead>
            <tbody>
              {list.slice(0, 100).map((e, i) => (
                <tr key={i}>
                  <td className="nowrap">{local(e.ts)}</td>
                  <td className="nowrap">{actor(e.actor)}</td>
                  <td>{(ACTION[e.action] ?? ((x: string) => `${e.action.replace(/[._]/g, ' ')}${x ? `: ${x}` : ''}`))(e.action === 'run' ? label(e.detail ?? '') : e.action.endsWith('.created') ? who[e.detail ?? ''] ?? '' : e.detail ?? '')}{e.action === 'config.changed' && e.detail && <small className="detail">{String(e.detail).split(' | ').slice(0, 4).join(' · ')}</small>}</td>
                </tr>
              ))}
              {rows && !list.length && <tr><td colSpan={3} className="muted">Nothing yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
      <Card wide id="backups" title="Earlier versions" help="Each save keeps the version before it (the last ten). Restoring shows you exactly what will change first.">
        <ul className="plain">
          {meta.backups.map((b) => <li key={b.name}><span>{local(b.at)}</span><button className="btn" onClick={() => onRestore(b.name)}>Restore…</button></li>)}
          {!meta.backups.length && <li className="muted">None yet. One is kept the first time you save a change.</li>}
        </ul>
        <p className="help small">The settings file is <span className="mono">{meta.path}</span></p>
      </Card>
    </>
  );
}

// ----------------------------------------------------------------------------------------------- About and updates
interface UpdateInfo { current: string; configured: boolean; latest?: string; newer?: boolean; url?: string }
export function About({ d, set }: SectionProps) {
  const [info, setInfo] = useState<{ version: string; updates: boolean; install?: boolean } | null>(null);
  const [installing, setInstalling] = useState('');
  const [res, setRes] = useState<UpdateInfo | null>(null);
  const [state, setState] = useState<'' | 'busy' | 'error'>('');
  useEffect(() => { void api<{ version: string; updates: boolean; install?: boolean }>('GET', '/api/settings/about').then((r) => { if (r.status === 200) setInfo(r.data); }); }, []);
  const check = async () => {
    setState('busy');
    const r = await api<UpdateInfo>('POST', '/api/settings/updates', {});
    if (r.status !== 200) return setState('error');
    setState(''); setRes(r.data);
  };
  const install = async () => {
    setInstalling('Downloading and checking the new version…');
    const r = await api<{ status: string; version?: string; error?: string }>('POST', '/api/settings/updates/install', {});
    if (r.status !== 200) return setInstalling(`It was not installed: ${r.data.error ?? 'the release page did not answer'}.`);
    setInstalling(r.data.status === 'installing' ? `Installing ${r.data.version}. Phone Deck restarts in a minute.` : 'You already have the newest version.');
  };
  const safeUrl = res?.url && /^https:\/\/github\.com\//.test(res.url) ? res.url : undefined;
  return (
    <section className="card wide" data-card="about" tabIndex={-1}>
      <h2>About</h2>
      <p className="help">Phone Deck {info?.version ?? ''}. {info?.install ? 'It only installs releases signed with the Phone Deck key.' : 'This copy does not update itself.'}</p>
      {info?.install && <Sw d={d} set={set} path="updates.auto" label="Install new versions by itself" help="Looks once a day. Phone Deck restarts for about a minute." def />}
      {info && !info.updates ? <p className="help">Update checks start once Phone Deck has a public release page.</p> : (
        <>
          <div className="row-btns"><button className="btn" disabled={state === 'busy' || !info} onClick={() => void check()}>{state === 'busy' ? 'Checking…' : 'Check for updates'}</button></div>
          {state === 'error' && <div className="warnline">The release page did not answer. Try again later.</div>}
          {res && state !== 'error' && (res.newer
            ? <div className="status-line"><Dot tone="warn" /><span>Phone Deck {res.latest} is out. {safeUrl && <a href={safeUrl} target="_blank" rel="noreferrer">Open the release page</a>}</span>
                {info?.install && <button className="btn" onClick={() => void install()}>Install now</button>}</div>
            : <div className="status-line"><Dot tone="good" /><span>{res.latest ? `You have the newest version (${res.latest}).` : 'No releases are published yet.'}</span></div>)}
        </>
      )}
      {installing && <p className="help" role="status">{installing}</p>}
    </section>
  );
}
