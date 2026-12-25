import { api } from './api';
import { Card, ErrCtx, Field, hasErrUnder, Item, Lines, More, Num, Select, Text, Toggle } from './Fields';
import { FfmpegMissing } from './PhoneFeatures';
import { type Cfg, localDay, makeId, type SectionProps, tidy } from './settingsModel';
import { useCallback, useContext, useEffect, useState } from 'react';

// ----------------------------------------------------------------------------------------------- Advanced
function Rules({ d, set }: SectionProps) {
  const list: Cfg[] = d.rules ?? [];
  const ids: Cfg[] = (d.shortcuts ?? []).filter((s: Cfg) => s.id);
  const put = (next: Cfg[]) => set('rules', next.length ? next : undefined);
  const upd = (i: number, patch: Cfg) => put(list.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <Card wide id="rules" title="Automation rules" help="When another service sends this PC a value (with a key from Webhook keys, above), press a shortcut. Only shortcuts with “Let an automation rule press it” turned on can run.">
      {list.map((r, i) => (
        <Item key={i} path={`rules[${i}]`} title={`Rule ${i + 1}`} onRemove={() => put(list.filter((_, j) => j !== i))}>
          <div className="row3">
            <Field label="When the value named" path={`rules[${i}].when.key`}><Text value={r.when?.key} onChange={(v) => upd(i, { when: { ...r.when, key: v ?? '' } })} placeholder="build" /></Field>
            <Field label="becomes" path={`rules[${i}].when.equals`}><Text value={r.when?.equals} onChange={(v) => upd(i, { when: { ...r.when, equals: v ?? '' } })} placeholder="done" /></Field>
            <Field label="press" path={`rules[${i}].run`}>
              <Select value={r.run ?? ''} onChange={(v) => upd(i, { run: v })}>
                <option value="">Choose a shortcut…</option>
                {ids.map((s) => <option key={s.id} value={s.id}>{s.label || s.id}</option>)}
              </Select>
            </Field>
          </div>
          <Field label="Then wait (seconds) before it can run again" path={`rules[${i}].cooldownMs`}><Num value={r.cooldownMs === undefined ? undefined : r.cooldownMs / 1000} onChange={(v) => upd(i, { cooldownMs: v === undefined ? undefined : Math.round(v * 1000) })} min={0} max={86400} /></Field>
        </Item>
      ))}
      {!list.length && <p className="empty">No rules.</p>}
      <div className="row-btns"><button className="btn" onClick={() => put([...list, { when: { key: '', equals: '' }, run: '' }])}>Add a rule</button></div>
    </Card>
  );
}

export function Cameras({ d, set }: SectionProps) {
  const errs = useContext(ErrCtx);
  const cam: Cfg = d.cameras ?? {};
  const items: Cfg[] = cam.items ?? [];
  const [show, setShow] = useState<Record<number, boolean>>({});
  const put = (next: Cfg[]) => set('cameras.items', next.length ? next : undefined);
  const upd = (i: number, patch: Cfg) => put(items.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <Card wide id="cameras" title="Security cameras" help="Live pictures from cameras on your home network, on any phone page you add them to in Layout. The PC reads the video (it needs the free program ffmpeg) and the camera’s password never leaves this PC." path="cameras.items">
      <FfmpegMissing lost="cameras show no picture" />
      {items.map((c, i) => (
        <Item key={i} path={`cameras.items[${i}]`} title={c.name || `Camera ${i + 1}`} onRemove={() => put(items.filter((_, j) => j !== i))}>
          <div className="row2">
            <Field label="Name on the phone" path={`cameras.items[${i}].name`}><Text value={c.name} onChange={(v) => upd(i, { name: v ?? '', ...(c.id?.startsWith('camera-') && v ? { id: makeId(v, items.filter((_, j) => j !== i).map((x) => x.id)) } : {}) })} placeholder="Front door" /></Field>
            <Field label="Camera address" help="From the camera’s app or manual. Usually starts with rtsp://" path={`cameras.items[${i}].url`}>
              <div className="inline">
                <Text type={show[i] ? 'text' : 'password'} value={c.url} onChange={(v) => upd(i, { url: v ?? '' })} placeholder="rtsp://user:password@192.168.1.20:554/stream1" />
                <button type="button" className="btn" onClick={() => setShow({ ...show, [i]: !show[i] })} aria-pressed={!!show[i]}>{show[i] ? 'Hide' : 'Show'}</button>
              </div>
            </Field>
          </div>
          <More open={hasErrUnder(errs, `cameras.items[${i}].id`)}><Field label="Id" path={`cameras.items[${i}].id`}><Text value={c.id} onChange={(v) => upd(i, { id: v ?? '' })} /></Field></More>
        </Item>
      ))}
      {items.length < 4 && <div className="row-btns"><button className="btn" onClick={() => put([...items, { id: `camera-${items.length + 1}`, name: '', url: '' }])}>Add a camera</button></div>}
      <More label="Where ffmpeg is" open={hasErrUnder(errs, 'cameras.path')}>
        <Field label="Path to ffmpeg" help="Leave empty if ffmpeg is installed normally." path="cameras.path"><Text value={cam.path ?? undefined} onChange={(v) => set('cameras.path', v)} placeholder="ffmpeg" /></Field>
      </More>
    </Card>
  );
}

export function Advanced({ d, set, notify, only }: SectionProps & { notify: (m: string) => void; only?: string[] }) {
  const errs = useContext(ErrCtx);
  const show = (id: string) => !only || only.includes(id);
  const s: Cfg = d.stats ?? {};
  const c: Cfg = d.controls ?? {};
  const a: Cfg = d.adb ?? {};
  const w: Cfg = d.wifi ?? {};
  const ping: Cfg[] = s.ping ?? [];
  const putPing = (next: Cfg[]) => set('stats.ping', next.length ? next : undefined);
  const [hooks, setHooks] = useState<Cfg[]>([]);
  const [made, setMade] = useState<string | null>(null);
  const loadHooks = useCallback(async () => setHooks((((await api<Cfg>('GET', '/api/credentials')).data.credentials ?? []) as Cfg[]).filter((x) => x.role === 'webhook')), []);
  useEffect(() => { void loadHooks(); }, [loadHooks]);
  return (
    <>
      {show('ping') && <Card id="ping" title="Ping" help="Show how quickly up to six addresses answer, such as your router. Only addresses listed here are contacted." path="stats.ping">
        {ping.map((p, i) => (
          <Item key={i} path={`stats.ping[${i}]`} title={p.name || `Address ${i + 1}`} onRemove={() => putPing(ping.filter((_, j) => j !== i))}>
            <div className="row2">
              <Field label="Name" path={`stats.ping[${i}].name`}><Text value={p.name} onChange={(v) => putPing(ping.map((x, j) => (j === i ? { ...x, name: v ?? '' } : x)))} placeholder="Router" /></Field>
              <Field label="Address" path={`stats.ping[${i}].host`}><Text value={p.host} onChange={(v) => putPing(ping.map((x, j) => (j === i ? { ...x, host: v ?? '' } : x)))} placeholder="192.168.1.1" /></Field>
            </div>
          </Item>
        ))}
        {ping.length < 6 && <div className="row-btns"><button className="btn" onClick={() => putPing([...ping, { name: '', host: '' }])}>Add an address</button></div>}
      </Card>}
      {show('docker') && <Card id="docker" title="Docker containers" help="List containers on the System page, and optionally start and stop them (each needs a hold and a second confirmation).">
        <Toggle label="Show containers" value={!!s.docker?.enabled} onChange={(v) => set('stats.docker', v ? tidy({ ...(s.docker ?? {}), enabled: true }) : undefined)} />
        {s.docker?.enabled && <Toggle label="Start, stop and restart from the phone" value={!!c.docker?.enabled} onChange={(v) => set('controls.docker', v ? tidy({ ...(c.docker ?? {}), enabled: true }) : undefined)} />}
        {c.docker?.enabled && <Field label="Only these containers (one per line, optional)" path="controls.docker.allow"><Lines value={c.docker?.allow} onChange={(v) => set('controls.docker', tidy({ ...c.docker, allow: v }))} placeholder={'web\ndb'} /></Field>}
        {s.docker?.enabled && <More open={hasErrUnder(errs, 'stats.docker.command')}><Field label="Docker command" help="Leave empty to use docker as installed." path="stats.docker.command"><Text value={s.docker?.command} onChange={(v) => set('stats.docker', tidy({ ...s.docker, command: v }))} placeholder="docker" /></Field></More>}
      </Card>}
      {show('cameras') && <Cameras d={d} set={set} />}
      {show('rules') && <Rules d={d} set={set} />}
      {show('webhooks') && <Card id="webhooks" title="Webhook keys" help="Let another service, like a build server, send values to the phone (and to your rules). Each key is shown once.">
        {made && <div className="note" role="status">New key: <span className="secret">{made}</span><div className="row-btns"><button className="btn" onClick={() => setMade(null)}>I have copied it</button></div></div>}
        <ul className="plain">{hooks.map((h) => <li key={h.id}><span>{h.name} <small className="muted">added {localDay(h.createdAt)}</small></span><button className="btn quiet" onClick={async () => { await api('DELETE', `/api/credentials/${h.id}`); await loadHooks(); notify(`Removed ${h.name}.`); }}>Remove</button></li>)}{!hooks.length && <li className="muted">No webhook keys.</li>}</ul>
        <div className="row-btns"><button className="btn" onClick={async () => { const r = await api<Cfg>('POST', '/api/webhooks', { name: 'webhook' }); if (r.status === 201) { setMade(r.data.secret); await loadHooks(); } }}>Make a webhook key</button></div>
      </Card>}
      {show('usb-adv') && <Card id="usb-adv" title="USB connection" help="How Phone Deck sets up a phone that is plugged in.">
        <Toggle label="Connect plugged-in phones automatically" value={a.enabled ?? true} onChange={(v) => set('adb.enabled', v ? undefined : false)} />
        <Toggle label="Open Phone Deck on the phone when it is plugged in" value={a.openOnConnect ?? true} onChange={(v) => set('adb.openOnConnect', v ? undefined : false)} />
        <Field label="Only this phone (serial number)" help="Leave empty to use any phone you have allowed. adb devices shows the serial." path="adb.serial"><Text value={a.serial ?? undefined} onChange={(v) => set('adb.serial', v)} /></Field>
        <Field label="Browser on the phone" path="adb.browser"><Text value={a.browser} onChange={(v) => set('adb.browser', v)} placeholder="com.android.chrome" /></Field>
        <Field label="Where adb is" help="Only if it is not found by itself." path="adb.path"><Text value={a.path ?? undefined} onChange={(v) => set('adb.path', v)} /></Field>
      </Card>}
      {show('wifi-adv') && <Card id="wifi-adv" title="Wi-Fi port" help="Only change these if something else on this PC uses the same port.">
        <div className="row2">
          <Field label="Port" help="8766 unless you change it." path="wifi.port"><Num value={w.port} onChange={(v) => set('wifi.port', v)} min={1024} max={65535} /></Field>
          <Field label="Network address" help="Leave empty for every network this PC is on, or enter one address to allow only that network." path="wifi.bind"><Text value={w.bind} onChange={(v) => set('wifi.bind', v)} placeholder="every network" /></Field>
        </div>
      </Card>}
    </>
  );
}
