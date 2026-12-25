import { Dialog } from '../a11y';
import { api } from './api';
import { Card, ErrCtx, Field, Group, hasErrUnder, Here, Lines, More, Text, Toggle } from './Fields';
import { type Cfg, makeId, type SectionProps, tidy } from './settingsModel';
import { useContext, useEffect, useMemo, useState } from 'react';

// ----------------------------------------------------------------------------------------------- choosing an app for a shortcut
interface AppEntry { name: string; path: string }

function AppPicker({ onPick, onClose, many }: { onPick: (a: AppEntry) => void; onClose: () => void; /** tick several: what is already a button, and what to do with the ticks */ many?: { has: Set<string>; onDone: (add: AppEntry[], remove: Set<string>) => void } }) {
  // only what the person changed; everything else keeps the tick it came with
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const ticked = (a: AppEntry) => ticks[a.path] ?? !!many?.has.has(appKey(fromApp(a)));
  const add = (apps0: AppEntry[]) => apps0.filter((a) => ticked(a) && !many?.has.has(appKey(fromApp(a))));
  const drop = (apps0: AppEntry[]) => apps0.filter((a) => !ticked(a) && many?.has.has(appKey(fromApp(a))));
  const [apps, setApps] = useState<AppEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState('');
  const [manual, setManual] = useState(false);
  const [path, setPath] = useState('');
  useEffect(() => {
    void api<{ apps: AppEntry[] }>('GET', '/api/settings/apps').then((r) => { if (r.status === 200) setApps(r.data.apps); else setFailed(true); }).catch(() => setFailed(true));
  }, []);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (apps ?? []).filter((a) => !t || a.name.toLowerCase().includes(t)).slice(0, 200);
  }, [apps, q]);
  const fileName = (p: string) => p.replace(/^.*[\\/]/, '').replace(/\.(exe|lnk|url)$/i, '');
  return (
    <Dialog title="Choose an app" className="modal picker" onClose={onClose}>
      {!manual ? (
        <>
          <p className="help">The apps from this PC’s Start menu and desktop. {many ? 'Tick the ones to have as buttons on the phone; untick to remove.' : 'The phone gets a button that opens it.'}</p>
          <input type="search" className="pick-search" placeholder="Search apps" aria-label="Search apps" value={q} autoFocus onChange={(e) => setQ(e.target.value)} />
          {!apps && !failed && <div className="help pad">Reading the Start menu…</div>}
          {failed && <div className="ferr block">Could not read the app list. You can still enter a program yourself.</div>}
          {apps && (
            <ul className="pick-list">
              {shown.map((a) => (
                <li key={a.path}>
                  {many ? (
                    <label className="pick-tick"><input type="checkbox" checked={ticked(a)} onChange={(e) => setTicks((x) => ({ ...x, [a.path]: e.target.checked }))} /><span><b>{a.name}</b><small>{appPlace(a)}</small></span></label>
                  ) : <button onClick={() => onPick(a)}><b>{a.name}</b><small>{appPlace(a)}</small></button>}
                </li>
              ))}
              {!shown.length && <li className="none">No app called “{q}”. Try part of the name, or enter it yourself below.</li>}
            </ul>
          )}
          <div className="foot">
            <button className="btn quiet" onClick={() => setManual(true)}>Enter a program myself…</button>
            <button className="btn" onClick={onClose}>Cancel</button>
            {many && (() => {
              const plus = add(apps ?? []), minus = drop(apps ?? []);
              return <button className="btn primary" disabled={!plus.length && !minus.length} onClick={() => many.onDone(plus, new Set(minus.map((a) => appKey(fromApp(a)))))}>{plus.length || minus.length ? [plus.length && `Add ${plus.length}`, minus.length && `Remove ${minus.length}`].filter(Boolean).join(', ') : 'No changes'}</button>;
            })()}
          </div>
        </>
      ) : (
        <>
          <Field label="Program to open" help="The full path of a program or shortcut file, like C:\Program Files\App\app.exe. Tip: in File Explorer, Shift + right-click the file and choose “Copy as path”.">
            <Text value={path} onChange={(v) => setPath(v ?? '')} placeholder="C:\Program Files\App\app.exe" autoFocus />
          </Field>
          <div className="foot">
            <button className="btn quiet" onClick={() => setManual(false)}>Back to the list</button>
            <button className="btn primary" disabled={!path.trim()} onClick={() => onPick({ name: fileName(path.trim().replace(/^"|"$/g, '')) || 'Program', path: path.trim().replace(/^"|"$/g, '') })}>Use this program</button>
          </div>
        </>
      )}
    </Dialog>
  );
}
/** What a picked app becomes in the config: Start-menu apps open the way Start opens them. */
const fromApp = (a: AppEntry): Cfg => (a.path.startsWith('shell:') ? { file: 'C:\\Windows\\explorer.exe', args: [a.path] } : { file: a.path, args: undefined });
/** What makes two shortcuts open the same thing. */
const appKey = (s: Cfg): string => `${String(s.file ?? '').toLowerCase()}|${(s.args ?? []).join(' ').toLowerCase()}`;
const appPlace = (a: AppEntry) => (a.path.startsWith('shell:') ? 'Start menu app' : a.path.replace(/^.*\\(Desktop|Start Menu)\\?/i, '$1 · ').slice(0, 70));
/** A short, human description of what a shortcut opens. */
function opens(s: Cfg): string {
  if (/explorer(\.exe)?$/i.test(s.file ?? '') && /^shell:AppsFolder\\/i.test(s.args?.[0] ?? '')) return 'a Start menu app';
  const f = String(s.file ?? '').replace(/^"|"$/g, '');
  return f ? f.replace(/^.*[\\/]/, '').replace(/\.(exe|lnk|url)$/i, '') : 'nothing yet';
}

// ----------------------------------------------------------------------------------------------- Buttons: shortcuts and what the phone may control
export function Shortcuts({ d, set, pickFor, setPickFor }: SectionProps & { pickFor: number | 'new' | null; setPickFor: (v: number | 'new' | null) => void }) {
  const errs = useContext(ErrCtx);
  const list: Cfg[] = d.shortcuts ?? [];
  const [open, setOpen] = useState<number | null>(null);
  const put = (next: Cfg[]) => set('shortcuts', next.length ? next : undefined);
  const upd = (i: number, patch: Cfg) => put(list.map((s, j) => (j === i ? tidy({ ...s, ...patch, ...(Object.keys(patch).includes('webhookSafe') && patch.webhookSafe === false ? { webhookSafe: undefined } : {}) }) : s)));
  const picked = (a: AppEntry) => {
    if (pickFor === 'new') {
      const next = [...list, tidy({ id: makeId(a.name, list.map((s) => s.id)), label: a.name.slice(0, 40), danger: 'safe', ...fromApp(a) })];
      put(next);
      setOpen(next.length - 1);
    } else if (typeof pickFor === 'number') upd(pickFor, fromApp(a));
    setPickFor(null);
  };
  return (
    <Card wide id="shortcuts" title="Shortcuts" help="Buttons on the phone that open an app on this PC. The app opens as you, so add only programs you trust.">
      {list.length > 0 && (
        <ul className="sc-list">
          {list.map((s, i) => {
            const bad = hasErrUnder(errs, `shortcuts[${i}]`);
            const isOpen = open === i || bad;
            return (
              <li key={i} className={isOpen ? 'open' : ''} data-item={`shortcuts[${i}]`}>
                <div className="sc-head">
                  <span className="sc-name"><b>{s.label || 'Untitled'}</b><small>Opens {opens(s)}{s.danger === 'confirm' ? ' · needs a hold' : ''}</small></span>
                  {bad && <span className="tag bad">Needs a fix</span>}
                  <button className="btn quiet" aria-expanded={isOpen} onClick={() => setOpen(isOpen && !bad ? null : i)}>{isOpen ? 'Done' : 'Edit'}</button>
                </div>
                {isOpen && (
                  <div className="sc-body">
                    <Here path={`shortcuts[${i}]`} />
                    <div className="row2">
                      <Field label="Name on the phone" path={`shortcuts[${i}].label`}><Text value={s.label} onChange={(v) => upd(i, { label: v })} placeholder="Calculator" /></Field>
                      <Field label="Opens" path={`shortcuts[${i}].file`}>
                        <div className="inline"><span className="readout">{opens(s)}</span><button className="btn" onClick={() => setPickFor(i)}>Change…</button></div>
                      </Field>
                    </div>
                    <Toggle label="Ask for a hold before running" help="The button needs a 1.5-second press, so it is never pressed by accident." value={s.danger === 'confirm'} onChange={(v) => upd(i, { danger: v ? 'confirm' : 'safe', ...(v ? { webhookSafe: undefined } : {}) })} />
                    <More open={hasErrUnder(errs, `shortcuts[${i}].id`) || hasErrUnder(errs, `shortcuts[${i}].args`)}>
                      <Field label="Program path" help="Filled in when you choose an app." path={`shortcuts[${i}].file`}><Text value={s.file} onChange={(v) => upd(i, { file: v })} /></Field>
                      <Field label="Arguments (one per line)" path={`shortcuts[${i}].args`}><Lines value={s.args} onChange={(v) => upd(i, { args: v })} /></Field>
                      <Field label="Id" help="Made for you from the name. Lowercase letters, digits and dashes." path={`shortcuts[${i}].id`}><Text value={s.id} onChange={(v) => upd(i, { id: v })} /></Field>
                      {s.danger !== 'confirm' && <Toggle label="Let an automation rule press it" help="Only for rules under Settings, Automation, which react to a signal from another service." value={!!s.webhookSafe} onChange={(v) => upd(i, { webhookSafe: v })} />}
                    </More>
                    <div className="row-btns end"><button className="btn danger" onClick={() => { put(list.filter((_, j) => j !== i)); setOpen(null); }}>Remove this shortcut</button></div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {list.length > 0 && (
        <Field label="What the phone's buttons show" help="An app without an icon of its own always keeps its name.">
          <select value={d.display?.shortcutLook ?? ''} onChange={(e) => set('display.shortcutLook', e.target.value || undefined)}>
            <option value="">Icon and name</option>
            <option value="icon">Icon only</option>
            <option value="label">Name only</option>
          </select>
        </Field>
      )}
      {!list.length && <p className="empty">No shortcuts yet. Add one and a button appears on the phone.</p>}
      <div className="row-btns"><button className="btn primary" onClick={() => setPickFor('new')}>Add or remove apps</button></div>
      {pickFor !== null && <AppPicker onPick={picked} onClose={() => setPickFor(null)} many={pickFor !== 'new' ? undefined : {
        has: new Set(list.map(appKey)),
        onDone: (add, remove) => {
          const next = list.filter((s) => !remove.has(appKey(s)));
          for (const a of add) next.push(tidy({ id: makeId(a.name, next.map((s) => s.id)), label: a.name.slice(0, 40), danger: 'safe', ...fromApp(a) }));
          put(next);
          setOpen(null);
          setPickFor(null);
        },
      }} />}
    </Card>
  );
}

function Controls({ d, set }: SectionProps) {
  const c: Cfg = d.controls ?? {};
  return (
    <Card wide id="controls" title="What else the phone can do" help="Each one is off until you turn it on. A phone you no longer trust can be removed under Connect a phone.">
      <Group title="Music and sound">
        <Toggle label="Media keys" help="Play, pause, next, previous, volume up and down, and mute." value={!!c.media} onChange={(v) => set('controls.media', v ? true : undefined)} />
        <Toggle label="Volume and microphone" help="Sliders for the PC and each app, a microphone mute and a loudness meter. Also adds Panic mute and Push to talk. Nothing is recorded or sent to the phone." value={!!c.audio} onChange={(v) => set('controls.audio', v ? true : undefined)} />
        <Toggle label="Now playing" help="The song or video playing on this PC, with its cover, and buttons to pause, skip and seek." value={!!c.nowPlaying} onChange={(v) => set('controls.nowPlaying', v ? true : undefined)} />
        <Toggle label="Switch speakers and microphones" help="Choose which speakers, headphones or microphone the PC uses." value={!!c.audioDevices} onChange={(v) => set('controls.audioDevices', v ? true : undefined)} />
      </Group>
      <Group title="Power and privacy">
        <Toggle label="Power buttons" help="Shut down, restart, sleep and lock. Everything but Lock needs a hold, and a shutdown waits 30 seconds with a Cancel button." value={!!c.power?.enabled} onChange={(v) => set('controls.power', v ? tidy({ ...(c.power ?? {}), enabled: true }) : undefined)} />
        {c.power?.enabled && (
          <div className="sub-choices">
            {(['shutdown', 'restart', 'sleep', 'lock'] as const).map((a) => {
              const on = !c.power?.actions?.length || c.power.actions.includes(a);
              return (
                <label key={a} className="chip-check">
                  <input type="checkbox" checked={on} onChange={(e) => {
                    const all = ['shutdown', 'restart', 'sleep', 'lock'] as const;
                    const current = c.power?.actions?.length ? [...c.power.actions] : [...all];
                    const next = all.filter((x) => (x === a ? e.target.checked : current.includes(x)));
                    set('controls.power', tidy({ ...c.power, actions: next.length === all.length ? undefined : next }));
                  }} />
                  {{ shutdown: 'Shut down', restart: 'Restart', sleep: 'Sleep', lock: 'Lock' }[a]}
                </label>
              );
            })}
            {c.power?.actions?.length === 0 && <div className="warnline">Choose at least one, or turn Power buttons off.</div>}
          </div>
        )}
        <Toggle label="Camera on and off" help="The Windows camera privacy switch: blocks every app from using a camera. Turning it back on needs a hold." value={!!c.cameraAccess} onChange={(v) => set('controls.cameraAccess', v ? true : undefined)} />
        <Toggle label="Close programs" help="A close button next to programs in the Top lists. Each needs a hold and a second confirmation. Windows, security software and Phone Deck itself can never be closed." value={!!c.kill?.enabled} onChange={(v) => set('controls.kill', v ? tidy({ ...(c.kill ?? {}), enabled: true }) : undefined)} />
        {c.kill?.enabled && (
          <Field label="Only these programs (one per line, optional)" help="Leave empty to allow any program in the Top lists. Listing a few is safer." path="controls.kill.allow">
            <Lines value={c.kill?.allow} onChange={(v) => set('controls.kill', tidy({ ...c.kill, allow: v }))} placeholder={'chrome\nCode'} />
          </Field>
        )}
      </Group>
    </Card>
  );
}
