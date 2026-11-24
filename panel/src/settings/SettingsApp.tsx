import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Dialog } from '../a11y';
import { LayoutEditor } from './LayoutEditor';
import { StylePicker, THEMES, useTheme } from '../theme';
import '../themes.css';
import './settings.css';

// The agent validates everything again before writing, so these types are deliberately loose.
type Cfg = Record<string, any>;
interface Change { area: string; text: string; danger: boolean }
interface Meta { supervised: boolean; path: string; backups: { name: string; at: string }[]; existed: boolean }
interface Check { errors: string[]; warnings: string[]; changes: Change[]; dangerous: boolean }
interface Pending { kind: 'save' | 'restore'; name?: string; changes: Change[]; dangerous: boolean }
interface Notice { msg: string; undo?: () => void }
interface Ask { title: string; body: string; label: string; run: () => Promise<void> }

const TOKEN_KEY = 'phonebox.settingsToken';

async function api<T = any>(method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
  const token = sessionStorage.getItem(TOKEN_KEY);
  const res = await fetch(path, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: 'no-store',
    credentials: 'omit',
  });
  return { status: res.status, data: (await res.json().catch(() => ({}))) as T };
}

/** Sets (or, for undefined / empty text, removes) one value inside a copy of the config. */
function setIn(obj: Cfg, path: string, value: unknown): Cfg {
  const next = structuredClone(obj);
  const keys = path.split('.');
  let cur: Cfg = next;
  for (const k of keys.slice(0, -1)) {
    if (!cur[k] || typeof cur[k] !== 'object') cur[k] = {};
    cur = cur[k];
  }
  const last = keys[keys.length - 1]!;
  if (value === undefined || value === '') delete cur[last];
  else cur[last] = value;
  return next;
}
const tidy = (o: Cfg): Cfg => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)));

/** Times are stored in UTC; people read them in their own clock. */
const local = (s: unknown, seconds = false) => {
  const d = new Date(String(s));
  return Number.isNaN(+d) ? String(s ?? '') : d.toLocaleString([], { dateStyle: 'medium', timeStyle: seconds ? 'medium' : 'short' });
};
const localDay = (s: unknown) => {
  const d = new Date(String(s));
  return Number.isNaN(+d) ? String(s ?? '').slice(0, 10) : d.toLocaleDateString([], { dateStyle: 'medium' });
};

// ----------------------------------------------------------------------------------------------- validation errors, shown where they happen
interface Problem { path: string; msg: string }
const parseProblems = (errors: string[]): Problem[] => errors.map((e) => {
  const i = e.indexOf(': ');
  return i > 0 ? { path: e.slice(0, i), msg: e.slice(i + 2) } : { path: '', msg: e };
});
const ErrCtx = createContext<Record<string, string[]>>({});

const FIELD_NAMES: Record<string, string> = {
  id: 'Id', label: 'Label', file: 'Program', args: 'Arguments', danger: 'Confirmation', webhookSafe: 'Webhook access', host: 'Host', name: 'Name',
  run: 'Shortcut to run', when: 'Trigger', cooldownMs: 'Wait time', port: 'Port', bind: 'Listen on', diskPaths: 'Drives', allow: 'Allowed programs',
  latitude: 'Latitude', longitude: 'Longitude', units: 'Units', method: 'Method', base: 'Base currency', symbols: 'Currencies', ids: 'Coin ids',
  vs: 'Price in', count: 'How many', url: 'Calendar link', days: 'Look ahead', maxEvents: 'Event limit', serial: 'Phone serial', browser: 'Browser', path: 'Path', items: 'Cameras',
};
const TAB_FOR: Record<string, string> = { layout: 'layout', shortcuts: 'shortcuts', rules: 'rules', stats: 'stats', controls: 'controls', feeds: 'feeds', wifi: 'network', adb: 'network', cameras: 'cameras' };
const tabFor = (path: string) => TAB_FOR[path.split(/[.[]/)[0] ?? ''] ?? 'shortcuts';
/** "shortcuts[4].id" becomes "Shortcut 5 · Id", the way the page itself numbers things. */
function where(path: string): string {
  const parts: string[] = [];
  const m = /^(shortcuts|rules|stats\.ping|cameras\.items)\[(\d+)\](?:\.(\w+))?/.exec(path);
  if (m) {
    const noun = m[1] === 'shortcuts' ? 'Shortcut' : m[1] === 'rules' ? 'Rule' : m[1] === 'cameras.items' ? 'Camera' : 'Latency host';
    parts.push(`${noun} ${Number(m[2]) + 1}`);
    if (m[3]) parts.push((m[1] === 'cameras.items' && m[3] === 'url' ? 'Stream address' : FIELD_NAMES[m[3]]) ?? m[3]);
    return parts.join(' · ');
  }
  const segs = path.split('.');
  const last = segs[segs.length - 1] ?? path;
  return FIELD_NAMES[last] ? `${segs.length > 1 ? (segs[segs.length - 2] === 'weather' ? 'Weather' : segs[segs.length - 2] === 'prayer' ? 'Prayer times' : segs[segs.length - 2] === 'kill' ? 'End programs' : segs[segs.length - 2]!.replace(/^\w/, (c) => c.toUpperCase())) + ' · ' : ''}${FIELD_NAMES[last]}` : path || 'Settings';
}

// ----------------------------------------------------------------------------------------------- field building blocks
const FieldCtx = createContext<{ path?: string; invalid: boolean; describedBy?: string }>({ invalid: false });

function Field({ label, help, path, children }: { label: string; help?: string; path?: string; children: ReactNode }) {
  const errs = useContext(ErrCtx);
  const uid = useId();
  const mine = path ? errs[path] ?? [] : [];
  const ids = [help ? `${uid}h` : '', mine.length ? `${uid}e` : ''].filter(Boolean).join(' ') || undefined;
  return (
    <label className="f">
      <span className="lab">{label}</span>
      <FieldCtx.Provider value={{ path, invalid: mine.length > 0, describedBy: ids }}>{children}</FieldCtx.Provider>
      {help && <span className="hint" id={`${uid}h`}>{help}</span>}
      {mine.map((m, i) => <span className="ferr" id={i === 0 ? `${uid}e` : undefined} key={i}>{m}</span>)}
    </label>
  );
}
const fieldProps = (c: { path?: string; invalid: boolean; describedBy?: string }) => ({ 'data-path': c.path, 'aria-invalid': c.invalid || undefined, 'aria-describedby': c.describedBy });

function Toggle({ label, help, value, onChange }: { label: string; help?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="check">
      <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />
      <span><b>{label}</b>{help && <small>{help}</small>}</span>
    </label>
  );
}
function Text({ value, onChange, placeholder, type = 'text' }: { value: string | undefined; onChange: (v: string | undefined) => void; placeholder?: string; type?: string }) {
  const c = useContext(FieldCtx);
  return <input type={type} value={value ?? ''} placeholder={placeholder} autoComplete="off" {...fieldProps(c)} onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)} />;
}
function Num({ value, onChange, min, max, step }: { value: number | undefined; onChange: (v: number | undefined) => void; min?: number; max?: number; step?: number }) {
  const c = useContext(FieldCtx);
  return <input type="number" value={value ?? ''} min={min} max={max} step={step} {...fieldProps(c)} onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))} />;
}
function Select({ value, onChange, children }: { value: string; onChange: (v: string) => void; children: ReactNode }) {
  const c = useContext(FieldCtx);
  return <select value={value} {...fieldProps(c)} onChange={(e) => onChange(e.target.value)}>{children}</select>;
}
/** One value per line <-> a list. */
function Lines({ value, onChange, placeholder }: { value: string[] | undefined; onChange: (v: string[] | undefined) => void; placeholder?: string }) {
  const c = useContext(FieldCtx);
  const [text, setText] = useState((value ?? []).join('\n'));
  useEffect(() => { if ((value ?? []).join('\n') !== text.split('\n').map((l) => l.trim()).filter(Boolean).join('\n')) setText((value ?? []).join('\n')); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <textarea
      value={text}
      placeholder={placeholder}
      {...fieldProps(c)}
      onChange={(e) => {
        setText(e.target.value);
        const list = e.target.value.split('\n').map((l) => l.trim()).filter(Boolean);
        onChange(list.length ? list : undefined);
      }}
    />
  );
}
/** Problems that belong to a whole card or item rather than one field. */
function Here({ path }: { path: string }) {
  const errs = useContext(ErrCtx)[path] ?? [];
  return <>{errs.map((m, i) => <div className="note bad-note" key={i} data-path={i === 0 ? path : undefined} tabIndex={-1} style={{ color: 'var(--bad-fg)' }}>{m}</div>)}</>;
}
function Card({ title, help, path, wide, tall, children }: { title: string; help?: string; path?: string; wide?: boolean; tall?: boolean; children: ReactNode }) {
  return <section className={`card${wide ? ' wide' : ''}${tall ? ' tall' : ''}`} data-card={title} tabIndex={-1}><h2>{title}</h2>{help && <p className="help">{help}</p>}{path && <Here path={path} />}{children}</section>;
}
function Item({ title, path, tags, onRemove, children }: { title: string; path: string; tags?: ReactNode; onRemove: () => void; children: ReactNode }) {
  return (
    <div className="item" data-item={path}>
      <div className="top"><h3>{title}{tags}</h3><button className="btn" onClick={onRemove}>Remove</button></div>
      <Here path={path} />
      {children}
    </div>
  );
}

type SectionProps = { d: Cfg; set: (path: string, value: unknown) => void };

// ----------------------------------------------------------------------------------------------- sections
function Shortcuts({ d, set }: SectionProps) {
  const list: Cfg[] = d.shortcuts ?? [];
  const put = (next: Cfg[]) => set('shortcuts', next.length ? next : undefined);
  const upd = (i: number, patch: Cfg) => put(list.map((s, j) => (j === i ? tidy({ ...s, ...patch, ...(Object.keys(patch).includes('webhookSafe') && patch.webhookSafe === false ? { webhookSafe: undefined } : {}) }) : s)));
  return (
    <Card wide title="Shortcuts" help="Buttons on the phone. The phone only ever sends the shortcut's id; the command lives here and nowhere else.">
      <div className="note">Each shortcut runs a program on this PC, as you. Add only commands you trust. Ones marked “needs a hold” ask for a 1.5-second hold on the phone.</div>
      {list.map((s, i) => (
        <Item
          key={i}
          path={`shortcuts[${i}]`}
          title={`Shortcut ${i + 1}${s.label ? ` · ${s.label}` : ''}`}
          tags={<><span className="tag warn">Runs a program</span>{s.danger === 'confirm' && <span className="tag">Needs a hold</span>}</>}
          onRemove={() => put(list.filter((_, j) => j !== i))}
        >
          <div className="row3">
            <Field label="Id" help="lowercase letters, digits, dashes" path={`shortcuts[${i}].id`}><Text value={s.id} onChange={(v) => upd(i, { id: v })} placeholder="calculator" /></Field>
            <Field label="Label on the phone" path={`shortcuts[${i}].label`}><Text value={s.label} onChange={(v) => upd(i, { label: v })} placeholder="Calculator" /></Field>
            <Field label="Confirmation" path={`shortcuts[${i}].danger`}>
              <Select value={s.danger ?? 'safe'} onChange={(v) => upd(i, { danger: v, ...(v === 'confirm' ? { webhookSafe: undefined } : {}) })}>
                <option value="safe">One tap</option>
                <option value="confirm">Needs a hold to confirm</option>
              </Select>
            </Field>
          </div>
          <Field label="Program to run" help="full path, or a program that is on PATH, e.g. calc.exe" path={`shortcuts[${i}].file`}><Text value={s.file} onChange={(v) => upd(i, { file: v })} placeholder="calc.exe" /></Field>
          <Field label="Arguments (one per line)" path={`shortcuts[${i}].args`}><Lines value={s.args} onChange={(v) => upd(i, { args: v })} /></Field>
          {s.danger !== 'confirm' && <Toggle label="A webhook rule may run this" help="Only tick this if an outside signal (webhook) should be able to trigger it." value={!!s.webhookSafe} onChange={(v) => upd(i, { webhookSafe: v })} />}
        </Item>
      ))}
      {!list.length && <p className="help">No shortcuts yet. Add one to get a button on the phone.</p>}
      <button className="btn" onClick={() => put([...list, { id: '', label: '', file: '', danger: 'safe' }])}>Add a shortcut</button>
    </Card>
  );
}

function Rules({ d, set }: SectionProps) {
  const list: Cfg[] = d.rules ?? [];
  const ids: string[] = (d.shortcuts ?? []).map((s: Cfg) => s.id).filter(Boolean);
  const put = (next: Cfg[]) => set('rules', next.length ? next : undefined);
  const upd = (i: number, patch: Cfg) => put(list.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <Card wide title="Rules" help="When another service tells this PC something happened (it calls a web address, called a webhook, with a name and a value), run a shortcut. Only shortcuts marked “a webhook rule may run this” will ever run.">
      {list.map((r, i) => (
        <Item key={i} path={`rules[${i}]`} title={`Rule ${i + 1}`} tags={<span className="tag warn">Triggers a shortcut</span>} onRemove={() => put(list.filter((_, j) => j !== i))}>
          <div className="row3">
            <Field label="When this value…" path={`rules[${i}].when.key`}><Text value={r.when?.key} onChange={(v) => upd(i, { when: { ...r.when, key: v ?? '' } })} placeholder="build" /></Field>
            <Field label="…becomes" path={`rules[${i}].when.equals`}><Text value={r.when?.equals} onChange={(v) => upd(i, { when: { ...r.when, equals: v ?? '' } })} placeholder="done" /></Field>
            <Field label="Run shortcut" path={`rules[${i}].run`}>
              <Select value={r.run ?? ''} onChange={(v) => upd(i, { run: v })}>
                <option value="">Choose…</option>
                {ids.map((id) => <option key={id} value={id}>{id}</option>)}
              </Select>
            </Field>
          </div>
          <Field label="Wait at least (milliseconds) before it can fire again" path={`rules[${i}].cooldownMs`}><Num value={r.cooldownMs} onChange={(v) => upd(i, { cooldownMs: v })} min={0} max={86400000} /></Field>
        </Item>
      ))}
      {!list.length && <p className="help">No rules yet.</p>}
      <button className="btn" onClick={() => put([...list, { when: { key: '', equals: '' }, run: '' }])}>Add a rule</button>
    </Card>
  );
}

function Stats({ d, set }: SectionProps) {
  const s: Cfg = d.stats ?? {};
  const flag = (k: string, label: string, help: string, def = true) => <Toggle label={label} help={help} value={s[k] ?? def} onChange={(v) => set(`stats.${k}`, v === def ? undefined : v)} />;
  const ping: Cfg[] = s.ping ?? [];
  const putPing = (next: Cfg[]) => set('stats.ping', next.length ? next : undefined);
  return (
    <>
      <Card tall title="Widgets from this PC" help="What the phone panel can show. All read-only; everything is on unless you turn it off.">
        {flag('disks', 'Disk usage', 'free space per drive')}
        {flag('network', 'Network speed', 'download and upload')}
        {flag('processes', 'Top programs (by memory and CPU)', 'names only. Turn off if you would rather not expose what is running; this also hides the list the “end program” button uses.')}
        {flag('gpu', 'GPU', 'NVIDIA only; hidden when there is none')}
        {flag('battery', 'Battery', 'hidden on a desktop')}
        {flag('wifi', 'Wi-Fi signal', 'this PC’s own Wi-Fi link; hidden on a wired PC')}
        {flag('wifiName', 'Show the Wi-Fi network name', 'next to the signal')}
        <Field label="Drives to show (one per line)" help="leave empty to detect drives automatically, e.g. C:\ and D:\" path="stats.diskPaths"><Lines value={s.diskPaths} onChange={(v) => set('stats.diskPaths', v)} placeholder={'C:\\\nD:\\'} /></Field>
      </Card>
      <Card title="Latency" help="Ping up to six hosts and show the time. Only hosts you list here are ever pinged." path="stats.ping">
        {ping.map((p, i) => (
          <Item key={i} path={`stats.ping[${i}]`} title={`Host ${i + 1}${p.name ? ` · ${p.name}` : ''}`} onRemove={() => putPing(ping.filter((_, j) => j !== i))}>
            <div className="row2">
              <Field label="Name" path={`stats.ping[${i}].name`}><Text value={p.name} onChange={(v) => putPing(ping.map((x, j) => (j === i ? { ...x, name: v ?? '' } : x)))} placeholder="Router" /></Field>
              <Field label="Host or IP address" path={`stats.ping[${i}].host`}><Text value={p.host} onChange={(v) => putPing(ping.map((x, j) => (j === i ? { ...x, host: v ?? '' } : x)))} placeholder="192.168.1.1" /></Field>
            </div>
          </Item>
        ))}
        {ping.length < 6 && <button className="btn" onClick={() => putPing([...ping, { name: '', host: '' }])}>Add a host</button>}
      </Card>
      <Card title="Device batteries" help="Show the battery level of your connected Bluetooth devices (headphones, mouse, keyboard) on the Devices page. Names and a percentage only.">
        <Toggle label="Show device batteries" value={!!s.deviceBatteries} onChange={(v) => set('stats.deviceBatteries', v ? true : undefined)} />
      </Card>
      <Card title="Containers" help="List Docker containers on the System page.">
        <Toggle label="Show containers" value={!!s.docker?.enabled} onChange={(v) => set('stats.docker', v ? tidy({ ...(s.docker ?? {}), enabled: true }) : undefined)} />
        {s.docker?.enabled && <Field label="Docker command" help="leave empty to use `docker` from PATH" path="stats.docker.command"><Text value={s.docker?.command} onChange={(v) => set('stats.docker', tidy({ ...s.docker, command: v }))} placeholder="docker" /></Field>}
      </Card>
    </>
  );
}

function Controls({ d, set }: SectionProps) {
  const c: Cfg = d.controls ?? {};
  return (
    <Card wide title="Actions on this PC" help="The only things the phone can do beyond running your shortcuts. Both are off unless you turn them on.">
      <div className="note">Over Wi-Fi, an enrolled phone can use these too, just like your shortcuts. If a phone is ever lost, revoke it under “Phones & keys”.</div>
      <Toggle label="Media and volume buttons" help="previous, play/pause, next, volume down and up, mute. A fixed list; nothing else can be sent." value={!!c.media} onChange={(v) => set('controls.media', v ? true : undefined)} />
      <Toggle
        label="End programs from the Top lists"
        help="A ✕ appears next to programs shown in the Top lists. Each needs a hold on the phone and a separate confirmation. System programs, security software and this agent can never be ended."
        value={!!c.kill?.enabled}
        onChange={(v) => set('controls.kill', v ? tidy({ ...(c.kill ?? {}), enabled: true }) : undefined)}
      />
      {c.kill?.enabled && (
        <Field label="Only these programs (one name per line)" help="Leave empty to allow any program that is shown in the Top lists (except the protected ones). Narrowing this list is the safest setting." path="controls.kill.allow">
          <Lines value={c.kill?.allow} onChange={(v) => set('controls.kill', tidy({ ...c.kill, allow: v }))} placeholder={'chrome\nCode'} />
        </Field>
      )}
      {c.kill?.enabled && !(c.kill?.allow?.length) && <div className="warnline">Any program in the Top lists can be ended from the phone. Listing names above narrows this.</div>}
      <Toggle
        label="Sound: volume, microphone mute and level meter"
        help="Adds sliders for the PC’s master volume and for each app that is playing, a microphone mute, and a live loudness meter. The meter shows how loud the PC is, nothing is recorded and no sound is sent to the phone."
        value={!!c.audio} onChange={(v) => set('controls.audio', v ? true : undefined)}
      />
      {!!c.audio && <div className="note">Sound also adds Panic mute (one tap mutes the speakers and microphone) and Push to talk. Push to talk opens the microphone only while held, and the PC closes it by itself within a few seconds if the phone stops responding.</div>}
      <Toggle
        label="Now playing: track, cover, seek and player"
        help="Shows the phone the title, artist and cover of what is playing on this PC, including in a browser tab, and lets it pause, skip, seek and choose the player."
        value={!!c.nowPlaying} onChange={(v) => set('controls.nowPlaying', v ? true : undefined)}
      />
      <Toggle
        label="Switch sound devices"
        help="Lists this PC's speakers, headphones and microphones on the phone and lets it choose the default one."
        value={!!c.audioDevices} onChange={(v) => set('controls.audioDevices', v ? true : undefined)}
      />
      <Toggle
        label="Camera on/off (the Windows privacy switch)"
        help="Blocks or allows apps using any camera, the same as Windows Settings > Privacy > Camera. It does not unplug the camera. Blocking is one tap; allowing again needs a hold on the phone."
        value={!!c.cameraAccess} onChange={(v) => set('controls.cameraAccess', v ? true : undefined)}
      />
      <Toggle
        label="Power buttons: shut down, restart, sleep and lock"
        help="Adds a Power widget (Devices page) that can turn the PC off from the phone. Shut down, restart and sleep need a hold on the phone and a separate confirmation; a shutdown or restart waits 30 seconds with a Cancel button. Lock is one tap. Only Windows."
        value={!!c.power?.enabled}
        onChange={(v) => set('controls.power', v ? tidy({ ...(c.power ?? {}), enabled: true }) : undefined)}
      />
      {c.power?.enabled && (
        <>
          {(['shutdown', 'restart', 'sleep', 'lock'] as const).map((a) => {
            const on = !c.power?.actions?.length || c.power.actions.includes(a);
            const label = { shutdown: 'Offer Shut down', restart: 'Offer Restart', sleep: 'Offer Sleep', lock: 'Offer Lock' }[a];
            return (
              <Toggle key={a} label={label} value={on} onChange={(v) => {
                const all = ['shutdown', 'restart', 'sleep', 'lock'] as const;
                const current = c.power?.actions?.length ? [...c.power.actions] : [...all];
                const next = all.filter((x) => (x === a ? v : current.includes(x)));
                set('controls.power', tidy({ ...c.power, actions: next.length === all.length ? undefined : next }));
              }} />
            );
          })}
          {c.power?.actions?.length === 0 && <div className="warnline">Switch on at least one button, or turn Power buttons off.</div>}
        </>
      )}
      <Toggle
        label="Start, stop and restart containers"
        help="A power button appears next to each container on the System page (turn on Containers under Widgets first). Each action needs a hold on the phone and a separate confirmation."
        value={!!c.docker?.enabled}
        onChange={(v) => set('controls.docker', v ? tidy({ ...(c.docker ?? {}), enabled: true }) : undefined)}
      />
      {c.docker?.enabled && (
        <Field label="Only these containers (one name per line)" help="Leave empty to allow any container that is shown in the list. Narrowing this list is the safest setting." path="controls.docker.allow">
          <Lines value={c.docker?.allow} onChange={(v) => set('controls.docker', tidy({ ...c.docker, allow: v }))} placeholder={'web\ndb'} />
        </Field>
      )}
      {c.docker?.enabled && !(c.docker?.allow?.length) && <div className="warnline">Any listed container can be stopped from the phone. Listing names above narrows this.</div>}
    </Card>
  );
}

function Cameras({ d, set }: SectionProps) {
  const cam: Cfg = d.cameras ?? {};
  const items: Cfg[] = cam.items ?? [];
  const [show, setShow] = useState<Record<number, boolean>>({});
  const put = (next: Cfg[]) => set('cameras.items', next.length ? next : undefined);
  const upd = (i: number, patch: Cfg) => put(items.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <>
      <Card wide title="Live cameras" help="Show live video from cameras on your own network on the phone’s Devices page. The PC pulls the video (it needs ffmpeg) and the phone only ever gets pictures: the camera’s address and password stay on this PC." path="cameras.items">
        <div className="note">Only addresses on your own network are accepted (192.168.x.x, 10.x.x.x, 172.16 to 31, or a .local name). A camera is only started while someone is watching, and at most two run at once. This uses your Wi-Fi and the PC’s processor while it is open.</div>
        {items.map((c, i) => (
          <Item key={i} path={`cameras.items[${i}]`} title={`Camera ${i + 1}${c.name ? ` · ${c.name}` : ''}`} onRemove={() => put(items.filter((_, j) => j !== i))}>
            <div className="row2">
              <Field label="Name on the phone" path={`cameras.items[${i}].name`}><Text value={c.name} onChange={(v) => upd(i, { name: v ?? '' })} placeholder="Front door" /></Field>
              <Field label="Id" help="lowercase letters, digits and dashes" path={`cameras.items[${i}].id`}><Text value={c.id} onChange={(v) => upd(i, { id: v ?? '' })} placeholder="front-door" /></Field>
            </div>
            <Field label="Stream address (rtsp://)" help="Usually rtsp://user:password@192.168.1.20:554/stream1. The password is stored in config.json on this PC and is hidden from the change summary." path={`cameras.items[${i}].url`}>
              <div style={{ display: 'flex', gap: 8 }}>
                <Text type={show[i] ? 'text' : 'password'} value={c.url} onChange={(v) => upd(i, { url: v ?? '' })} placeholder="rtsp://192.168.1.20:554/stream1" />
                <button type="button" className="btn" onClick={() => setShow({ ...show, [i]: !show[i] })} aria-pressed={!!show[i]}>{show[i] ? 'Hide' : 'Show'}</button>
              </div>
            </Field>
          </Item>
        ))}
        {items.length < 4 && <button className="btn" onClick={() => put([...items, { id: `camera-${items.length + 1}`, name: '', url: '' }])}>Add a camera</button>}
      </Card>
      <Card title="ffmpeg" help="The program that reads the camera video. Leave empty to use ffmpeg from the PATH." path="cameras.path">
        <Field label="Path to ffmpeg" path="cameras.path"><Text value={cam.path ?? undefined} onChange={(v) => set('cameras.path', v)} placeholder="ffmpeg" /></Field>
      </Card>
    </>
  );
}

const PRAYER_METHODS: [number, string][] = [
  [1, 'University of Islamic Sciences, Karachi'], [2, 'ISNA (North America)'], [3, 'Muslim World League'], [4, 'Umm Al-Qura, Makkah'], [5, 'Egyptian General Authority'],
  [8, 'Gulf Region'], [9, 'Kuwait'], [10, 'Qatar'], [11, 'Singapore'], [12, 'France (UOIF)'], [13, 'Turkey (Diyanet)'], [14, 'Russia'], [15, 'Moonsighting Committee'], [16, 'Dubai'],
];

function Feeds({ d, set }: SectionProps) {
  const f: Cfg = d.feeds ?? {};
  const [showUrl, setShowUrl] = useState(false);
  const on = (k: string, init: Cfg) => (v: boolean) => set(`feeds.${k}`, v ? init : undefined);
  const w = f.weather, p = f.prayer, cur = f.currency, cr = f.crypto, news = f.news, cal = f.calendar;
  return (
    <>
      <div className="note">These are fetched by the <b>agent</b>, never by the phone. Each service also sees this PC’s IP address, like any website. Everything is off until you turn it on.</div>
      <Card title="Weather and air quality" help="Open-Meteo. Only the coordinates below are sent." path="feeds.weather">
        <Toggle label="Show weather" value={!!w} onChange={on('weather', { units: 'metric' })} />
        {w && (
          <>
            <div className="row3">
              <Field label="Latitude" path="feeds.weather.latitude"><Num value={w.latitude} onChange={(v) => set('feeds.weather.latitude', v)} min={-90} max={90} step={0.01} /></Field>
              <Field label="Longitude" path="feeds.weather.longitude"><Num value={w.longitude} onChange={(v) => set('feeds.weather.longitude', v)} min={-180} max={180} step={0.01} /></Field>
              <Field label="Place name" path="feeds.weather.name"><Text value={w.name} onChange={(v) => set('feeds.weather.name', v)} placeholder="Dubai" /></Field>
            </div>
            <div className="row2">
              <Field label="Units" path="feeds.weather.units"><Select value={w.units ?? 'metric'} onChange={(v) => set('feeds.weather.units', v)}><option value="metric">°C, km/h</option><option value="imperial">°F, mph</option></Select></Field>
              <Toggle label="Also show air quality" value={!!w.airQuality} onChange={(v) => set('feeds.weather.airQuality', v ? true : undefined)} />
            </div>
          </>
        )}
      </Card>
      <Card title="Prayer times" help="Aladhan. Uses the weather location unless you give another." path="feeds.prayer">
        <Toggle label="Show prayer times" value={!!p} onChange={on('prayer', { method: 16 })} />
        {p && (
          <div className="row3">
            <Field label="Calculation method" path="feeds.prayer.method">
              <Select value={String(p.method ?? 16)} onChange={(v) => set('feeds.prayer.method', Number(v))}>
                {!PRAYER_METHODS.some(([n]) => n === (p.method ?? 16)) && <option value={String(p.method)}>Method {p.method}</option>}
                {PRAYER_METHODS.map(([n, name]) => <option key={n} value={String(n)}>{name}</option>)}
              </Select>
            </Field>
            <Field label="Own latitude (optional)" path="feeds.prayer.latitude"><Num value={p.latitude} onChange={(v) => set('feeds.prayer.latitude', v)} step={0.01} /></Field>
            <Field label="Own longitude (optional)" path="feeds.prayer.longitude"><Num value={p.longitude} onChange={(v) => set('feeds.prayer.longitude', v)} step={0.01} /></Field>
          </div>
        )}
      </Card>
      <Card title="Currency" help="European Central Bank rates via Frankfurter. The UAE dirham is not in that list; USD works as a stand-in." path="feeds.currency">
        <Toggle label="Show exchange rates" value={!!cur} onChange={on('currency', { base: 'USD', symbols: ['EUR'] })} />
        {cur && (
          <div className="row2">
            <Field label="Base currency (3 letters)" path="feeds.currency.base"><Text value={cur.base} onChange={(v) => set('feeds.currency.base', v?.toUpperCase())} placeholder="USD" /></Field>
            <Field label="Show these (comma-separated)" path="feeds.currency.symbols"><Text value={(cur.symbols ?? []).join(', ')} onChange={(v) => set('feeds.currency.symbols', v ? v.split(',').map((x) => x.trim().toUpperCase()).filter(Boolean) : undefined)} placeholder="EUR, GBP, INR" /></Field>
          </div>
        )}
      </Card>
      <Card title="Crypto prices" help="CoinGecko, display only. Only the coin ids are sent." path="feeds.crypto">
        <Toggle label="Show crypto prices" value={!!cr} onChange={on('crypto', { ids: ['bitcoin'] })} />
        {cr && (
          <div className="row2">
            <Field label="Coin ids (comma-separated)" help="as on coingecko.com, e.g. bitcoin, ethereum" path="feeds.crypto.ids"><Text value={(cr.ids ?? []).join(', ')} onChange={(v) => set('feeds.crypto.ids', v ? v.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean) : undefined)} /></Field>
            <Field label="Price in" path="feeds.crypto.vs"><Text value={cr.vs} onChange={(v) => set('feeds.crypto.vs', v?.toLowerCase())} placeholder="usd" /></Field>
          </div>
        )}
      </Card>
      <Card title="Hacker News" help="Front-page titles and points only." path="feeds.news">
        <Toggle label="Show headlines" value={!!news} onChange={on('news', { count: 5 })} />
        {news && <Field label="How many (1 to 8)" path="feeds.news.count"><Num value={news.count} onChange={(v) => set('feeds.news.count', v)} min={1} max={8} /></Field>}
      </Card>
      <Card title="Calendar" help="Your calendar’s secret .ics link. Only titles and times are read; locations, notes and attendees never are." path="feeds.calendar">
        <Toggle label="Show upcoming events" value={!!cal} onChange={on('calendar', { url: '' })} />
        {cal && (
          <>
            <Field label="Secret .ics link (https)" help="Google: Settings > your calendar > Integrate calendar > Secret address in iCal format. Anyone with this link can read your calendar, so keep it private." path="feeds.calendar.url">
              <div style={{ display: 'flex', gap: 8 }}>
                <Text type={showUrl ? 'text' : 'password'} value={cal.url} onChange={(v) => set('feeds.calendar.url', v)} placeholder="https://calendar.google.com/calendar/ical/…/basic.ics" />
                <button type="button" className="btn" onClick={() => setShowUrl(!showUrl)} aria-pressed={showUrl}>{showUrl ? 'Hide' : 'Show'}</button>
              </div>
            </Field>
            <div className="row2">
              <Field label="Look ahead (days)" path="feeds.calendar.days"><Num value={cal.days} onChange={(v) => set('feeds.calendar.days', v)} min={1} max={30} /></Field>
              <Field label="Show at most (events)" path="feeds.calendar.maxEvents"><Num value={cal.maxEvents} onChange={(v) => set('feeds.calendar.maxEvents', v)} min={1} max={8} /></Field>
            </div>
          </>
        )}
      </Card>
    </>
  );
}

type PhoneAddresses = { usb: { url: string }; wifi: { on: boolean; enrolled: number; addresses: { name: string; url: string }[]; restartNeeded: boolean } };

function AddressRow({ label, url }: { label: string; url: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch { /* the address stays on screen to select by hand */ }
  };
  return (
    <div className="addr">
      <span className="addr-label">{label}</span>
      <span className="mono addr-url">{url}</span>
      <button className="btn" onClick={() => void copy()} aria-label={`Copy ${url}`}>{copied ? 'Copied' : 'Copy'}</button>
    </div>
  );
}

function PhoneAddressesCard() {
  const [a, setA] = useState<PhoneAddresses | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let on = true;
    api<PhoneAddresses>('GET', '/api/settings/addresses')
      .then((r) => { if (!on) return; if (r.status === 200) setA(r.data); else setFailed(true); })
      .catch(() => { if (on) setFailed(true); });
    return () => { on = false; };
  }, []);
  return (
    <Card wide title="Open on your phone" help="Type one of these into Chrome on the phone.">
      {failed && <div className="note">Could not read the addresses. Reload this page.</div>}
      {!a && !failed && <div className="help">Loading…</div>}
      {a && (
        <>
          <h3 className="addr-head">USB cable</h3>
          <AddressRow label="Wired" url={a.usb.url} />
          <p className="help">Works on a phone plugged into this PC with USB debugging on.</p>
          <h3 className="addr-head">Wi-Fi</h3>
          {a.wifi.addresses.map((x) => <AddressRow key={x.url} label={x.name} url={x.url} />)}
          {a.wifi.on && !a.wifi.addresses.length && <p className="help">This PC has no local network address right now.</p>}
          {!a.wifi.on && <p className="help">Wi-Fi mode is off. Turn on “Accept phones over Wi-Fi” below, save, and restart the agent.</p>}
          {a.wifi.on && <p className="help">The phone must be on the same network and enrolled with a certificate. {a.wifi.enrolled === 1 ? '1 phone is' : `${a.wifi.enrolled} phones are`} enrolled.</p>}
          {a.wifi.restartNeeded && <div className="note">This PC has a new network address. Restart the agent to use it.</div>}
        </>
      )}
    </Card>
  );
}

function Network({ d, set }: SectionProps) {
  const w: Cfg = d.wifi ?? {};
  const a: Cfg = d.adb ?? {};
  return (
    <>
      <PhoneAddressesCard />
      <Card title="Wi-Fi mode" help="Lets enrolled phones connect over Wi-Fi or Tailscale instead of the USB cable. Each phone needs its own certificate.">
        <div className="note">Set up once with <span className="mono">npm.cmd run wifi -- init</span>, then enrol each phone with <span className="mono">npm.cmd run wifi -- add "name" --push</span>. Enrolled phones are listed below and under “Phones & keys”.</div>
        <Toggle label="Accept phones over Wi-Fi" help="Opens a second, certificate-only port on this PC’s network." value={!!w.enabled} onChange={(v) => set('wifi.enabled', v ? true : undefined)} />
        {w.enabled && (
          <div className="row2">
            <Field label="Port" help="default 8766; must differ from the main port" path="wifi.port"><Num value={w.port} onChange={(v) => set('wifi.port', v)} min={1024} max={65535} /></Field>
            <Field label="Listen on (address)" help="0.0.0.0 means every network this PC is on. Enter one address, like 192.168.1.20, to allow only that network." path="wifi.bind"><Text value={w.bind} onChange={(v) => set('wifi.bind', v)} placeholder="0.0.0.0" /></Field>
          </div>
        )}
      </Card>
      <Card title="USB phone tunnel" help="The agent sets up the USB connection and opens the panel on a phone when you plug it in.">
        <Toggle label="Set up the tunnel automatically" value={a.enabled ?? true} onChange={(v) => set('adb.enabled', v ? undefined : false)} />
        <Toggle label="Open the panel on the phone when it is plugged in" value={a.openOnConnect ?? true} onChange={(v) => set('adb.openOnConnect', v ? undefined : false)} />
        <div className="row2">
          <Field label="Only this phone (its adb serial number)" help="adb is Android’s USB tool. Run `adb devices` to see your phone’s serial; leave empty to use any phone you have authorized." path="adb.serial"><Text value={a.serial ?? undefined} onChange={(v) => set('adb.serial', v)} /></Field>
          <Field label="Browser on the phone" path="adb.browser"><Text value={a.browser} onChange={(v) => set('adb.browser', v)} placeholder="com.android.chrome" /></Field>
        </div>
        <Field label="Path to adb.exe" help="only if adb is not found automatically" path="adb.path"><Text value={a.path ?? undefined} onChange={(v) => set('adb.path', v)} /></Field>
      </Card>
    </>
  );
}

function Phones({ notify, ask }: { notify: (m: string) => void; ask: (a: Ask) => void }) {
  const [creds, setCreds] = useState<Cfg[]>([]);
  const [wifi, setWifi] = useState<{ devices: Cfg[]; available: boolean }>({ devices: [], available: false });
  const [name, setName] = useState('');
  const [made, setMade] = useState<{ kind: string; secret: string } | null>(null);
  const load = useCallback(async () => {
    setCreds(((await api('GET', '/api/credentials')).data as Cfg).credentials ?? []);
    setWifi(((await api('GET', '/api/settings/wifi/devices')).data as Cfg) as any);
  }, []);
  useEffect(() => { void load(); }, [load]);
  const create = async (kind: 'pair' | 'webhooks') => {
    const r = await api<Cfg>('POST', `/api/${kind}`, { name: name || (kind === 'pair' ? 'phone' : 'webhook') });
    if (r.status === 201) { setMade({ kind: kind === 'pair' ? 'device key' : 'webhook key', secret: r.data.secret }); setName(''); await load(); }
    else notify('Could not create it.');
  };
  const revoke = (id: string, label: string) => ask({
    title: `Revoke “${label}”?`, body: 'It stops working immediately. This cannot be undone; you would have to create a new key.', label: 'Revoke',
    run: async () => { await api('DELETE', `/api/credentials/${id}`); await load(); notify(`Revoked ${label}.`); },
  });
  const revokeWifi = (id: string, label: string) => ask({
    title: `Revoke the Wi-Fi phone “${label}”?`, body: 'It is refused immediately. To use it again you would enrol it again.', label: 'Revoke',
    run: async () => { await api('DELETE', `/api/settings/wifi/devices/${id}`); await load(); notify(`Revoked ${label}.`); },
  });
  return (
    <>
      <Card wide title="Keys" help="A device key pairs a phone over USB (it is pasted once into the phone's panel). A webhook key lets an outside service push values. Secrets are shown once and only a hash is kept.">
        {made && (
          <div className="note" role="status">
            New {made.kind} (shown once, copy it now):
            <div className="secret" style={{ margin: '8px 0' }}>{made.secret}</div>
            <button className="btn" onClick={() => setMade(null)}>I have copied it</button>
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, alignItems: 'end', flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 180 }}><Field label="Name for the new key"><Text value={name} onChange={(v) => setName(v ?? '')} placeholder="my phone" /></Field></div>
          <div style={{ display: 'flex', gap: 8, margin: '12px 0' }}>
            <button className="btn primary" onClick={() => void create('pair')}>New device key</button>
            <button className="btn" onClick={() => void create('webhooks')}>New webhook key</button>
          </div>
        </div>
        <div className="tscroll">
          <table>
            <thead><tr><th>Name</th><th>Kind</th><th>Created</th><th><span className="sr">Actions</span></th></tr></thead>
            <tbody>
              {creds.map((c) => (
                <tr key={c.id}><td>{c.name}</td><td>{c.role === 'device' ? 'phone (USB)' : 'webhook'}</td><td>{localDay(c.createdAt)}</td><td style={{ textAlign: 'right' }}><button className="btn danger" onClick={() => revoke(c.id, c.name)}>Revoke</button></td></tr>
              ))}
              {!creds.length && <tr><td colSpan={4} style={{ color: 'var(--muted)' }}>No keys yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
      <Card wide title="Wi-Fi phones" help="Phones enrolled with a certificate (see Network). Revoking takes effect at once.">
        {!wifi.available ? <div className="help">Wi-Fi mode has not been set up on this PC yet.</div> : (
          <div className="tscroll">
            <table>
              <thead><tr><th>Name</th><th>Enrolled</th><th>Expires</th><th><span className="sr">Actions</span></th></tr></thead>
              <tbody>
                {wifi.devices.map((c) => (
                  <tr key={c.id}><td>{c.name}</td><td>{localDay(c.createdAt)}</td><td>{localDay(c.notAfter)}</td><td style={{ textAlign: 'right' }}><button className="btn danger" onClick={() => revokeWifi(c.id, c.name)}>Revoke</button></td></tr>
                ))}
                {!wifi.devices.length && <tr><td colSpan={4} style={{ color: 'var(--muted)' }}>No phones enrolled.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

function Backups({ meta, onRestore }: { meta: Meta; onRestore: (name: string) => void }) {
  return (
    <Card wide title="Backups" help="Every save keeps the previous version (the last 10). Restoring shows you what will change first.">
      <div className="tscroll">
        <table>
          <thead><tr><th>Saved</th><th>File</th><th><span className="sr">Actions</span></th></tr></thead>
          <tbody>
            {meta.backups.map((b) => <tr key={b.name}><td style={{ whiteSpace: 'nowrap' }}>{local(b.at)}</td><td className="mono" style={{ wordBreak: 'break-all' }}>{b.name}</td><td style={{ textAlign: 'right' }}><button className="btn" onClick={() => onRestore(b.name)}>Restore…</button></td></tr>)}
            {!meta.backups.length && <tr><td colSpan={3} style={{ color: 'var(--muted)' }}>No backups yet; one is made the first time you save a change.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="help" style={{ marginTop: 12 }}>The settings file is <span className="mono" style={{ wordBreak: 'break-all' }}>{meta.path}</span>.</p>
    </Card>
  );
}

function Activity() {
  const [rows, setRows] = useState<Cfg[] | null>(null);
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => { void api<Cfg>('GET', '/api/audit').then((r) => { setRows(r.data.entries ?? []); setOk(r.data.integrity?.ok ?? null); }); }, []);
  return (
    <Card wide title="Activity" help="Everything that changed something: shortcuts run, programs ended, settings saved, phones paired or revoked. The log is hash-chained, so edits to it are detectable.">
      {ok !== null && <div className={ok ? 'help' : 'warnline'} style={ok ? undefined : { color: 'var(--bad-fg)' }}>{ok ? 'Log integrity: OK' : 'Log integrity: the log has been tampered with'}</div>}
      <div className="tscroll">
        <table>
          <thead><tr><th>Time</th><th>Who</th><th>What</th></tr></thead>
          <tbody>
            {(rows ?? []).slice().reverse().map((e, i) => <tr key={i}><td style={{ whiteSpace: 'nowrap' }}>{local(e.ts, true)}</td><td>{e.actor}</td><td style={{ wordBreak: 'break-word' }}>{e.action}{e.detail ? ` — ${e.detail}` : ''}</td></tr>)}
            {rows && !rows.length && <tr><td colSpan={3} style={{ color: 'var(--muted)' }}>Nothing recorded yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </Card>
  );
}


// ----------------------------------------------------------------------------------------------- search
interface Hit { tab: string; card: string; label: string; words: string }
/** Every setting a person might look for: where it lives (section and card), what it is called, and the words they may type. */
const INDEX: Hit[] = [
  { tab: 'layout', card: 'Phone layout', label: 'Arrange widgets on the phone', words: 'layout homescreen home screen drag move reorder order tiles place' },
  { tab: 'layout', card: 'Phone layout', label: 'Widget size (small, wide, large)', words: 'resize bigger smaller tile' },
  { tab: 'layout', card: 'Phone layout', label: 'Hide or show a widget', words: 'remove add visible' },
  { tab: 'layout', card: 'Phone layout', label: 'Add, rename, reorder or delete pages', words: 'page tab screen swipe' },
  { tab: 'layout', card: 'Phone layout', label: 'Clock face and per-widget options', words: 'analog digital words rows customize' },
  { tab: 'shortcuts', card: 'Shortcuts', label: 'Shortcut id', words: 'identifier name slug' },
  { tab: 'shortcuts', card: 'Shortcuts', label: 'Label on the phone', words: 'button text name' },
  { tab: 'shortcuts', card: 'Shortcuts', label: 'Confirmation (one tap or hold)', words: 'hold to confirm safe danger risky' },
  { tab: 'shortcuts', card: 'Shortcuts', label: 'Program to run', words: 'command exe file path launch open app' },
  { tab: 'shortcuts', card: 'Shortcuts', label: 'Arguments', words: 'parameters flags command line' },
  { tab: 'shortcuts', card: 'Shortcuts', label: 'A webhook rule may run this', words: 'webhook allow automation' },
  { tab: 'rules', card: 'Rules', label: 'Rule: when a value becomes', words: 'webhook trigger automation key equals' },
  { tab: 'rules', card: 'Rules', label: 'Rule: run shortcut', words: 'webhook trigger automation action' },
  { tab: 'rules', card: 'Rules', label: 'Rule: wait before firing again', words: 'cooldown delay milliseconds repeat' },
  { tab: 'stats', card: 'Widgets from this PC', label: 'Disk usage', words: 'drives storage space free' },
  { tab: 'stats', card: 'Widgets from this PC', label: 'Network speed', words: 'download upload bandwidth' },
  { tab: 'stats', card: 'Widgets from this PC', label: 'Top programs', words: 'processes memory cpu apps running privacy' },
  { tab: 'stats', card: 'Widgets from this PC', label: 'GPU', words: 'graphics nvidia video card' },
  { tab: 'stats', card: 'Widgets from this PC', label: 'Battery', words: 'laptop charge power' },
  { tab: 'stats', card: 'Widgets from this PC', label: 'Wi-Fi signal and network name', words: 'wifi ssid wireless' },
  { tab: 'stats', card: 'Widgets from this PC', label: 'Drives to show', words: 'disk paths c: d: folders' },
  { tab: 'stats', card: 'Latency', label: 'Latency hosts (ping)', words: 'ping router internet host ip address name' },
  { tab: 'stats', card: 'Containers', label: 'Docker containers', words: 'docker command' },
  { tab: 'controls', card: 'Actions on this PC', label: 'Media and volume buttons', words: 'play pause next previous mute volume music' },
  { tab: 'controls', card: 'Actions on this PC', label: 'End programs from the Top lists', words: 'kill close quit force stop process' },
  { tab: 'controls', card: 'Actions on this PC', label: 'Sound: volume, microphone mute, level meter', words: 'audio speaker mic microphone mute slider loudness spectrum app volume' },
  { tab: 'controls', card: 'Actions on this PC', label: 'Now playing: track, cover, seek and player', words: 'music song spotify album art cover seek player media session' },
  { tab: 'controls', card: 'Actions on this PC', label: 'Switch sound devices', words: 'audio output input speakers headphones microphone default device' },
  { tab: 'controls', card: 'Actions on this PC', label: 'Camera on/off (Windows privacy switch)', words: 'webcam camera block allow privacy' },
  { tab: 'controls', card: 'Actions on this PC', label: 'Power buttons: shut down, restart, sleep and lock', words: 'power off turn off shutdown reboot restart sleep lock' },
  { tab: 'controls', card: 'Actions on this PC', label: 'Start, stop and restart containers', words: 'docker container power allow list' },
  { tab: 'stats', card: 'Device batteries', label: 'Bluetooth device batteries', words: 'headphones mouse keyboard earbuds bluetooth charge' },
  { tab: 'cameras', card: 'Live cameras', label: 'Live cameras (rtsp)', words: 'camera video stream rtsp ip cctv security webcam address password' },
  { tab: 'cameras', card: 'ffmpeg', label: 'Path to ffmpeg', words: 'video program camera' },
  { tab: 'controls', card: 'Actions on this PC', label: 'Only these programs may be ended', words: 'allow list kill process names' },
  { tab: 'feeds', card: 'Weather and air quality', label: 'Weather', words: 'temperature forecast location latitude longitude place units celsius fahrenheit' },
  { tab: 'feeds', card: 'Weather and air quality', label: 'Air quality', words: 'aqi pollution pm2.5' },
  { tab: 'feeds', card: 'Prayer times', label: 'Prayer times and calculation method', words: 'salah salat adhan azan fajr dhuhr asr maghrib isha mosque muslim method' },
  { tab: 'feeds', card: 'Currency', label: 'Currency exchange rates', words: 'money base symbols usd eur dollar' },
  { tab: 'feeds', card: 'Crypto prices', label: 'Crypto prices', words: 'bitcoin ethereum coins coingecko' },
  { tab: 'feeds', card: 'Hacker News', label: 'Hacker News headlines', words: 'news front page' },
  { tab: 'feeds', card: 'Calendar', label: 'Calendar events (.ics link)', words: 'google calendar ical secret link agenda days' },
  { tab: 'network', card: 'Open on your phone', label: 'Phone addresses (USB and Wi-Fi)', words: 'ip address url link open mobile phone wired cable lan copy' },
  { tab: 'network', card: 'Wi-Fi mode', label: 'Accept phones over Wi-Fi', words: 'wifi lan tailscale wireless certificate enrol' },
  { tab: 'network', card: 'Wi-Fi mode', label: 'Wi-Fi port and listen address', words: 'bind 0.0.0.0 8766 network interface' },
  { tab: 'network', card: 'USB phone tunnel', label: 'USB tunnel (adb)', words: 'cable android adb serial browser chrome path open on connect' },
  { tab: 'phones', card: 'Keys', label: 'Device keys (pair a phone)', words: 'pairing usb new key secret' },
  { tab: 'phones', card: 'Keys', label: 'Webhook keys', words: 'outside service push token' },
  { tab: 'phones', card: 'Keys', label: 'Revoke a key', words: 'delete remove lost phone disable' },
  { tab: 'phones', card: 'Wi-Fi phones', label: 'Enrolled Wi-Fi phones', words: 'certificate revoke expires' },
  { tab: 'backups', card: 'Backups', label: 'Backups and restore', words: 'previous version undo history config file' },
  { tab: 'activity', card: 'Activity', label: 'Activity log', words: 'audit history who what changed integrity' },
];

function find(q: string): Hit[] {
  const norm = (x: string) => x.toLowerCase().replace(/-/g, ''); // "wi-fi" and "wifi" are the same word
  const toks = norm(q).split(/\s+/).filter(Boolean);
  if (!toks.length) return [];
  return INDEX
    .map((h) => {
      const label = norm(h.label);
      const hay = `${label} ${norm(h.card)} ${h.words}`;
      if (!toks.every((t) => hay.includes(t))) return null;
      return { h, score: toks.reduce((n, t) => n + (label.includes(t) ? 2 : 0), 0) };
    })
    .filter((x): x is { h: Hit; score: number } => x !== null)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map((x) => x.h);
}

function SearchBox({ onPick }: { onPick: (h: Hit) => void }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [i, setI] = useState(0);
  const box = useRef<HTMLInputElement>(null);
  const uid = useId();
  const hits = find(q);
  useEffect(() => { setI(0); }, [q]);
  // "/" jumps to the search from anywhere that is not a field
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
      if (((e.key === '/' && !typing) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) && !document.querySelector('[role="dialog"]')) { e.preventDefault(); box.current?.focus(); box.current?.select(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const pick = (h: Hit) => { setOpen(false); setQ(''); box.current?.blur(); onPick(h); };
  return (
    <div className="search" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false); }}>
      <input
        ref={box}
        type="search"
        role="combobox"
        aria-label="Search settings"
        aria-expanded={open && q.trim().length > 0}
        aria-controls={`${uid}l`}
        aria-activedescendant={open && hits[i] ? `${uid}o${i}` : undefined}
        placeholder="Search settings  ( / )"
        autoComplete="off"
        value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setI((n) => Math.min(hits.length - 1, n + 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setI((n) => Math.max(0, n - 1)); }
          else if (e.key === 'Enter' && hits[i]) { e.preventDefault(); pick(hits[i]!); }
          else if (e.key === 'Escape') { if (q) setQ(''); else box.current?.blur(); setOpen(false); }
        }}
      />
      {open && q.trim() && (
        <ul id={`${uid}l`} role="listbox" className="results">
          {hits.map((h, n) => (
            <li key={h.label} id={`${uid}o${n}`} role="option" aria-selected={n === i} tabIndex={-1} className={n === i ? 'on' : ''} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(h)}>
              <b>{h.label}</b><small>{h.card}</small>
            </li>
          ))}
          {!hits.length && <li className="none" role="option" aria-selected="false" aria-disabled="true">Nothing matches “{q}”. Try a plainer word, like “wifi” or “weather”.</li>}
        </ul>
      )}
    </div>
  );
}

// ----------------------------------------------------------------------------------------------- the app
const TABS: { id: string; label: string; prefix?: string; group?: string }[] = [
  { id: 'layout', label: 'Layout', prefix: 'layout', group: 'On the phone' },
  { id: 'stats', label: 'PC widgets', prefix: 'stats', group: 'Widget data' },
  { id: 'feeds', label: 'Online widgets', prefix: 'feeds' },
  { id: 'cameras', label: 'Cameras', prefix: 'cameras' },
  { id: 'controls', label: 'PC actions', prefix: 'controls' },
  { id: 'shortcuts', label: 'Shortcuts', prefix: 'shortcuts', group: 'Automation' },
  { id: 'rules', label: 'Rules', prefix: 'rules' },
  { id: 'network', label: 'Network', group: 'This PC' },
  { id: 'phones', label: 'Phones & keys' },
  { id: 'backups', label: 'Backups', group: 'Records' },
  { id: 'activity', label: 'Activity' },
];

export function SettingsApp() {
  const [auth, setAuth] = useState<'checking' | 'signedout' | 'ready'>('checking');
  const [saved, setSaved] = useState<Cfg>({});
  const [draft, setDraft] = useState<Cfg>({});
  const [meta, setMeta] = useState<Meta>({ supervised: false, path: '', backups: [], existed: false });
  const [loadErrors, setLoadErrors] = useState<string[]>([]);
  const [check, setCheck] = useState<Check>({ errors: [], warnings: [], changes: [], dangerous: false });
  const [tab, setTab] = useState('layout');
  const [pending, setPending] = useState<Pending | null>(null);
  const [problemsOpen, setProblemsOpen] = useState(false);
  const [asking, setAsking] = useState<Ask | null>(null);
  const [styleOpen, setStyleOpen] = useState(false);
  const [theme, setTheme] = useTheme();
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState<Notice | null>(null);
  const booted = useRef(false);
  const noticeTimer = useRef<number>(0);

  const notify = useCallback((msg: string, undo?: () => void) => {
    setNotice({ msg, undo });
    window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(null), undo ? 9000 : 5500);
  }, []);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);

  const load = useCallback(async (): Promise<boolean> => {
    const r = await api<Cfg>('GET', '/api/settings');
    if (r.status === 401 || r.status === 403) { sessionStorage.removeItem(TOKEN_KEY); setAuth('signedout'); return false; }
    if (r.status !== 200) return false;
    setSaved(r.data.config ?? {});
    setDraft(r.data.config ?? {});
    setMeta({ supervised: !!r.data.supervised, path: r.data.path ?? '', backups: r.data.backups ?? [], existed: !!r.data.existed });
    setLoadErrors(r.data.errors ?? []);
    setAuth('ready');
    return true;
  }, []);

  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    void (async () => {
      const m = /code=([A-Za-z0-9_-]{10,100})/.exec(location.hash);
      if (m) {
        history.replaceState(null, '', location.pathname); // the code is single-use and does not stay in the address bar
        const r = await api<{ token?: string }>('POST', '/api/settings/exchange', { code: m[1] });
        if (r.status === 200 && r.data.token) sessionStorage.setItem(TOKEN_KEY, r.data.token);
      }
      if (sessionStorage.getItem(TOKEN_KEY)) await load();
      else setAuth('signedout');
    })();
  }, [load]);

  // live validation of the draft
  useEffect(() => {
    if (auth !== 'ready' || !dirty) { setCheck({ errors: [], warnings: [], changes: [], dangerous: false }); return; }
    const t = window.setTimeout(async () => {
      const r = await api<Check>('POST', '/api/settings/validate', { config: draft });
      if (r.status === 200) setCheck(r.data);
    }, 400);
    return () => window.clearTimeout(t);
  }, [draft, auth, dirty]);

  const set = (path: string, value: unknown) => {
    // removing a whole shortcut, rule or host is the one edit that can lose real work: offer to bring it back
    const list = path === 'shortcuts' || path === 'rules' || path === 'stats.ping';
    const before = list ? (path.split('.').reduce((o: any, k) => o?.[k], draft) as unknown[] | undefined) : undefined;
    if (list && Array.isArray(before) && before.length > (Array.isArray(value) ? value.length : 0)) {
      const kept = draft;
      notify('Removed.', () => { setDraft(kept); setNotice(null); });
    }
    setDraft((cur) => setIn(cur, path, value));
  };

  const problems = parseProblems(check.errors);
  const byPath: Record<string, string[]> = {};
  for (const p of problems) (byPath[p.path] ??= []).push(p.msg);

  /** Switch to the section, then put the cursor on the field (or the nearest card) the problem is about. */
  const goTo = (path: string) => {
    setProblemsOpen(false);
    setTab(tabFor(path));
    window.setTimeout(() => {
      let p = path;
      let el: HTMLElement | null = null;
      while (p && !el) {
        el = document.querySelector<HTMLElement>(`[data-path="${CSS.escape(p)}"]`);
        const shorter = p.replace(/(\.[^.[\]]+|\[\d+\])$/, '');
        if (shorter === p) break;
        p = shorter;
      }
      el ??= document.querySelector<HTMLElement>('main section');
      el?.scrollIntoView({ block: 'center' });
      el?.focus({ preventScroll: true });
    }, 160);
  };
  /** Open the section, then bring the card into view and flash it so the eye lands on it. */
  const goToHit = (h: Hit) => {
    setTab(h.tab);
    window.setTimeout(() => {
      const el = [...document.querySelectorAll<HTMLElement>('main section[data-card]')].find((c) => c.dataset.card === h.card);
      if (!el) return;
      el.scrollIntoView({ block: 'start', behavior: 'smooth' });
      el.focus({ preventScroll: true });
      el.classList.add('flash');
      window.setTimeout(() => el.classList.remove('flash'), 1600);
    }, 140);
  };
  const tabErrors = (prefix?: string) => (prefix ? check.errors.filter((e) => e.startsWith(prefix)).length : 0);

  const openReview = useCallback(async () => {
    if (!dirty) return;
    setBusy('Checking…');
    const r = await api<Check>('POST', '/api/settings/validate', { config: draft });
    setBusy('');
    if (r.status !== 200) return notify('Could not check the settings.');
    setCheck(r.data);
    if (r.data.errors.length) { setProblemsOpen(true); return; }
    if (!r.data.changes.length) return notify('Nothing has changed.');
    setAck(false);
    setPending({ kind: 'save', changes: r.data.changes, dangerous: r.data.dangerous });
  }, [dirty, draft, notify]);

  // Ctrl+S opens the review instead of the browser's "save page"
  const reviewRef = useRef(openReview);
  reviewRef.current = openReview;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (!document.querySelector('[role="dialog"]')) void reviewRef.current(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const discard = () => {
    const kept = draft;
    setDraft(saved);
    notify('Changes discarded.', () => { setDraft(kept); setNotice(null); });
  };

  const openRestore = async (name: string) => {
    const r = await api<Cfg>('POST', '/api/settings/restore', { name, dryRun: true });
    if (r.status === 400) return notify('That backup has problems and cannot be restored.');
    if (r.status !== 200) return notify('Could not read that backup.');
    if (r.data.unchanged) return notify('That backup is identical to the current settings.');
    setAck(false);
    setPending({ kind: 'restore', name, changes: r.data.changes, dangerous: r.data.dangerous });
  };

  const waitForAgent = async () => {
    setBusy('Restarting the agent…');
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 750));
      try {
        if (await load()) { setBusy(''); return notify('Applied. The agent restarted with the new settings.'); }
      } catch { /* still restarting */ }
    }
    setBusy('');
    notify('The agent did not come back in 30 seconds. Check scripts\\autostart.cmd status.');
  };

  const apply = async (restart: boolean) => {
    if (!pending) return;
    setBusy('Saving…');
    const body = pending.kind === 'save' ? { config: draft, confirmDangerous: ack, restart } : { name: pending.name, confirmDangerous: ack, restart };
    const r = await api<Cfg>('POST', pending.kind === 'save' ? '/api/settings/save' : '/api/settings/restore', body);
    setBusy('');
    if (r.status === 200) {
      setPending(null);
      if (r.data.restarting) return void waitForAgent();
      await load();
      return notify(restart && !meta.supervised ? 'Saved. Restart the agent to apply it (scripts\\autostart.cmd stop, then start).' : 'Saved. The agent applies it the next time it restarts.');
    }
    if (r.status === 409) return notify('Tick the box to confirm the highlighted changes.');
    if (r.status === 400) { setPending(null); return notify(`Not saved: ${(r.data.errors ?? ['invalid']).join('; ')}`); }
    notify('Could not save.');
  };

  if (auth === 'checking') return <div className="center" role="status">Opening…</div>;
  if (auth === 'signedout') {
    return (
      <div className="center card">
        <h1 style={{ fontSize: 20, marginBottom: 8 }}>Sign in from this PC</h1>
        <p className="help">This page can change what your PC runs, so it only opens through a one-time code. Run this on the PC:</p>
        <p><span className="secret">scripts\settings.cmd</span></p>
        <p className="help">It opens this page already signed in. (The code works once, for 60 seconds.)</p>
      </div>
    );
  }

  const body = { d: draft, set };
  const status = busy || notice?.msg || (problems.length ? `${problems.length} problem${problems.length > 1 ? 's' : ''} to fix before saving` : dirty ? 'You have unsaved changes' : 'All saved');

  return (
    <ErrCtx.Provider value={byPath}>
      <div className="app">
        <header className="top">
          <div>
            <h1>PhoneBox Safe settings</h1>
            <div className="agentline" role="status"><i aria-hidden="true" />Connected to the agent on this PC</div>
            <p>
              Changes are checked, shown to you in plain language, and backed up before they are saved.{' '}
              {meta.supervised ? 'The agent can restart itself to apply them.' : 'The agent was not started by the login script, so you will restart it yourself after saving.'}
            </p>
          </div>
          <div className="tools">
          <SearchBox onPick={goToHit} />
          <button className="btn" onClick={() => setStyleOpen(true)}><span className="swatches" aria-hidden="true">{(THEMES.find((t) => t.id === theme) ?? THEMES[0]!).swatches.map((c) => <i key={c} style={{ background: c }} />)}</span>Style</button>
          <button className="btn quiet" onClick={() => setAsking({ title: 'Sign out?', body: dirty ? 'You have unsaved changes. They will be lost.' : 'You will need a new one-time code from scripts\\settings.cmd to come back.', label: 'Sign out', run: async () => { sessionStorage.removeItem(TOKEN_KEY); setAuth('signedout'); } })}>Sign out</button>
          </div>
        </header>
        {loadErrors.length > 0 && (
          <section className="card">
            <h2>The settings file has problems</h2>
            <p className="help">The valid parts are in use; the rest were ignored. Saving here replaces the file (the old one is backed up).</p>
            {loadErrors.map((e, i) => <div className="warnline" key={i}>{e}</div>)}
          </section>
        )}
        <div className="layout">
          <nav className="nav" aria-label="Settings sections">
            {TABS.map((t) => (
              <span key={t.id} style={{ display: 'contents' }}>
                {t.group && <div className="group">{t.group}</div>}
                <button aria-current={tab === t.id ? 'page' : undefined} onClick={() => setTab(t.id)}>
                  {t.label}{tabErrors(t.prefix) > 0 && <span className="badge" aria-label={`${tabErrors(t.prefix)} problems`}>{tabErrors(t.prefix)}</span>}
                </button>
              </span>
            ))}
            <div className="note">The phone’s own settings (night dimming, world clocks, 24-hour clock) are on the phone, under the gear.</div>
          </nav>
          <main>
            {tab === 'layout' && <LayoutEditor d={draft} set={set} jump={(t) => { setTab(t); window.scrollTo({ top: 0 }); }} shortcutsEditor={<Shortcuts {...body} />} />}
            {tab === 'shortcuts' && <Shortcuts {...body} />}
            {tab === 'rules' && <Rules {...body} />}
            {tab === 'stats' && <Stats {...body} />}
            {tab === 'controls' && <Controls {...body} />}
            {tab === 'feeds' && <Feeds {...body} />}
            {tab === 'cameras' && <Cameras {...body} />}
            {tab === 'network' && <Network {...body} />}
            {tab === 'phones' && <Phones notify={notify} ask={setAsking} />}
            {tab === 'backups' && <Backups meta={meta} onRestore={(n) => void openRestore(n)} />}
            {tab === 'activity' && <Activity />}
          </main>
        </div>
      </div>

      <div className="bar">
        <div className={problems.length && !busy && !notice ? 'msg bad' : 'msg'} role="status" aria-live="polite">{status}</div>
        <div className="btns">
          {notice?.undo && <button className="btn" onClick={notice.undo}>Undo</button>}
          {!busy && problems.length > 0 && <button className="btn" onClick={() => setProblemsOpen(true)}>Show problems</button>}
          <button className="btn quiet" disabled={!dirty} onClick={discard}>Discard changes</button>
          <button className="btn primary" disabled={!dirty || !!busy} onClick={() => void openReview()}>Review and save…</button>
        </div>
      </div>

      {problemsOpen && (
        <Dialog title={`${problems.length} thing${problems.length > 1 ? 's' : ''} to fix before saving`} className="modal" onClose={() => setProblemsOpen(false)}>
          <p className="help">Each one jumps to the field it is about.</p>
          <div>
            {problems.map((p, i) => (
              <div className="problem" key={i}>
                <div><div className="where">{where(p.path)}</div><div className="what">{p.msg}</div></div>
                <button className="btn" onClick={() => goTo(p.path)}>Go to it</button>
              </div>
            ))}
          </div>
          <div className="foot"><button className="btn" onClick={() => setProblemsOpen(false)}>Close</button></div>
        </Dialog>
      )}

      {pending && (
        <Dialog title={pending.kind === 'restore' ? 'Restore this backup?' : 'Review your changes'} className="modal" dismissOnBackdrop={false} onClose={() => setPending(null)}>
          <p className="help">This is exactly what will change.{pending.dangerous && ' Items marked “Dangerous” affect what this PC will run or allow.'}</p>
          {pending.changes.map((c, i) => (
            <div key={i} className={c.danger ? 'chg danger' : 'chg'}>
              <span className="area">{c.area}</span>
              <span>{c.text}</span>
              {c.danger && <span className="tag bad">Dangerous</span>}
            </div>
          ))}
          {check.warnings.length > 0 && pending.kind === 'save' && check.warnings.map((w, i) => <div className="warnline" key={i}>Note: {w}</div>)}
          {pending.dangerous && (
            <label className="check" style={{ marginTop: 14 }}>
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
              <span><b>I understand and want the dangerous changes.</b><small>They can make this PC run a program or allow an action from a phone.</small></span>
            </label>
          )}
          <div className="foot">
            <button className="btn quiet" onClick={() => setPending(null)}>Cancel</button>
            {meta.supervised && <button className="btn" disabled={(pending.dangerous && !ack) || !!busy} onClick={() => void apply(false)}>Save only</button>}
            <button className="btn primary" disabled={(pending.dangerous && !ack) || !!busy} onClick={() => void apply(meta.supervised)}>{meta.supervised ? 'Save and apply' : 'Save'}</button>
          </div>
          <p className="consequence">
            {meta.supervised
              ? 'Save and apply restarts the agent for about a second; phones reconnect by themselves. Save only applies the changes the next time it restarts.'
              : 'The agent was not started by the login script, so restart it yourself afterwards to apply the changes.'}
          </p>
        </Dialog>
      )}

      {styleOpen && (
        <Dialog title="Style" className="modal" onClose={() => setStyleOpen(false)}>
          <p className="help">How this page and the phone panel look on this device. Each device keeps its own choice.</p>
          <StylePicker value={theme} onChange={setTheme} />
          <div className="foot"><button className="btn primary" onClick={() => setStyleOpen(false)}>Done</button></div>
        </Dialog>
      )}

      {asking && (
        <Dialog title={asking.title} className="modal" onClose={() => setAsking(null)}>
          <p className="help">{asking.body}</p>
          <div className="foot">
            <button className="btn quiet" onClick={() => setAsking(null)}>Cancel</button>
            <button className="btn danger" onClick={() => { const a = asking; setAsking(null); void a.run(); }}>{asking.label}</button>
          </div>
        </Dialog>
      )}
    </ErrCtx.Provider>
  );
}
