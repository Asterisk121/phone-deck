import { Dialog } from '../a11y';
import { metaFor, type PageId } from '../catalog';
import { StylePicker, THEMES, useTheme } from '../theme';
import { api, TOKEN_KEY } from './api';
import { Advanced } from './Automation';
import { Connect } from './Connections';
import { AskReports, FeedbackPage } from './Feedback';
import { Card, Dot, ErrCtx } from './Fields';
import { Home, PillsCard, SetupFlow, WallpaperPicker } from './HomeSetup';
import { LayoutEditor } from './LayoutEditor';
import { OLD_TAB, parseProblems, placeOf, SearchBox, Subs, tabFor, TABS, where, widgetFor } from './Navigation';
import { CameraCard, MicCard, PhoneCamCard, SecondScreen, SoundCard } from './PhoneFeatures';
import { type Ask, type Cfg, type Check, type Meta, type Notice, type Pending, setIn } from './settingsModel';
import { About, History } from './SystemSettings';
import { PhonePreview, SampleNote, WidgetsPage } from './WidgetSettings';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import '../themes.css';
import './settings.css';

// ----------------------------------------------------------------------------------------------- the app
export function SettingsApp() {
  const [auth, setAuth] = useState<'checking' | 'signedout' | 'ready'>('checking');
  const [saved, setSaved] = useState<Cfg>({});
  const [draft, setDraft] = useState<Cfg>({});
  const [meta, setMeta] = useState<Meta>({ supervised: false, path: '', backups: [], existed: false });
  const [loadErrors, setLoadErrors] = useState<string[]>([]);
  const [check, setCheck] = useState<Check>({ errors: [], warnings: [], changes: [], dangerous: false });
  const [tab, setTabRaw] = useState(() => (TABS.some((t) => t.id === location.hash.slice(1)) ? location.hash.slice(1) : 'home'));
  const [pending, setPending] = useState<Pending | null>(null);
  const [problemsOpen, setProblemsOpen] = useState(false);
  const [asking, setAsking] = useState<Ask | null>(null);
  const [styleOpen, setStyleOpen] = useState(false);
  const [pickFor, setPickFor] = useState<number | 'new' | null>(null);
  const [widget, setWidget] = useState('clock');
  const [sub, setSub] = useState<Record<string, string>>({});
  const mainRef = useRef<HTMLElement>(null);
  const [setup, setSetup] = useState(false);
  const [view, setView] = useState<{ page: PageId; wide: boolean }>({ page: 'home', wide: true });
  const [layoutSel, setLayoutSel] = useState<string | null>(null);
  const [theme, setTheme] = useTheme();
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState<Notice | null>(null);
  const booted = useRef(false);
  const booted2 = useRef(false);
  const noticeTimer = useRef<number>(0);

  const setTab = useCallback((t: string) => {
    const id = OLD_TAB[t] ?? t;
    setTabRaw(id);
    if (location.hash.slice(1) !== id && !/code=/.test(location.hash)) history.replaceState(null, '', `#${id}`);
    window.scrollTo({ top: 0 });
  }, []);

  // switching pages: each card first shows as a faint outline, one after another, then fills in with its content
  const swapKey = `${tab}:${sub[tab] ?? ''}`;
  const lastSwap = useRef(swapKey);
  useLayoutEffect(() => {
    const el = mainRef.current;
    if (!el || lastSwap.current === swapKey) { lastSwap.current = swapKey; return; }
    lastSwap.current = swapKey;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let n = 0;
    el.querySelectorAll<HTMLElement>(':scope > .card:not([hidden]), :scope > div > .card:not([hidden]), :scope > .w-split > .card').forEach((c) => c.style.setProperty('--i', String(n++)));
    el.classList.remove('swap'); void el.offsetWidth; el.classList.add('swap');
    const t = window.setTimeout(() => el.classList.remove('swap'), 380 + n * 90);
    return () => window.clearTimeout(t);
  }, [swapKey]);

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
    if (!r.data.existed && !booted2.current) setSetup(true);
    booted2.current = true;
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

  useEffect(() => {
    const out = () => setAuth('signedout');
    window.addEventListener('pb-signedout', out);
    return () => window.removeEventListener('pb-signedout', out);
  }, []);

  // leaving with unsaved changes asks first
  useEffect(() => {
    const onLeave = (e: BeforeUnloadEvent) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, [dirty]);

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
    // removing a whole shortcut, rule or address is the one edit that can lose real work: offer to bring it back
    const list = path === 'shortcuts' || path === 'rules' || path === 'stats.ping' || path === 'cameras.items';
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
    const w = widgetFor(path);
    if (w && !/^layout\b/.test(path)) setWidget(w);
    setTab(tabFor(path));
    const cardOf = [[/^controls\.screen/, 'screen'], [/^display\.pills/, 'pills'], [/^display\.wallpaper/, 'style'], [/^rules\b/, 'rules'], [/^cameras\b/, 'cameras'], [/^adb\b/, 'usb-adv'], [/^wifi\b/, 'wifi-adv']] as [RegExp, string][];
    const hit = cardOf.find(([re]) => re.test(path));
    const where2 = hit && placeOf(hit[1]);
    if (where2) setSub((cur) => ({ ...cur, [where2.tab]: where2.sub }));
    window.setTimeout(() => {
      let p = path;
      let el: HTMLElement | null = null;
      while (p && !el) {
        el = document.querySelector<HTMLElement>(`[data-path="${CSS.escape(p)}"]`) ?? document.querySelector<HTMLElement>(`[data-item="${CSS.escape(p)}"]`);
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
  const goToCard = (t: string, card?: string) => {
    const tabId = OLD_TAB[t] ?? t;
    const place = card ? placeOf(card) : null;
    if (place) { setSub((cur) => ({ ...cur, [place.tab]: place.sub })); setTab(place.tab); }
    else if (tabId === 'widgets' && card && metaFor(card)) { setWidget(card); setTab('widgets'); return; }
    else setTab(t);
    if (!card) return;
    window.setTimeout(() => {
      const el = [...document.querySelectorAll<HTMLElement>('main section[data-card]')].find((c) => c.dataset.card === card);
      if (!el) return;
      el.scrollIntoView({ block: 'start', behavior: 'smooth' });
      el.focus({ preventScroll: true });
      el.classList.add('flash');
      window.setTimeout(() => el.classList.remove('flash'), 1600);
    }, 140);
  };
  const tabErrors = (id: string) => problems.filter((p) => tabFor(p.path) === id).length;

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
    notify('Changes undone.', () => { setDraft(kept); setNotice(null); });
  };

  const openRestore = async (name: string) => {
    const r = await api<Cfg>('POST', '/api/settings/restore', { name, dryRun: true });
    if (r.status === 400) return notify('That version has problems and cannot be restored.');
    if (r.status !== 200) return notify('Could not read that version.');
    if (r.data.unchanged) return notify('That version is the same as the current settings.');
    setAck(false);
    setPending({ kind: 'restore', name, changes: r.data.changes, dangerous: r.data.dangerous });
  };

  const waitForAgent = async () => {
    setBusy('Applying…');
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 750));
      try {
        if (await load()) { setBusy(''); return notify('Saved and applied.'); }
      } catch { /* still restarting */ }
    }
    setBusy('');
    notify('Phone Deck did not come back within 30 seconds. Use “Restart Phone Deck” in the Start menu.');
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
      return notify(restart && !meta.supervised ? 'Saved. Restart Phone Deck to apply it.' : 'Saved. It applies the next time Phone Deck restarts.');
    }
    if (r.status === 409) return notify('Tick the box to confirm the highlighted changes.');
    if (r.status === 400) { setPending(null); return notify(`Not saved: ${(r.data.errors ?? ['invalid']).join('; ')}`); }
    notify('Could not save.');
  };

  if (auth === 'checking') return <div className="center" role="status">Opening…</div>;
  if (auth === 'signedout') {
    return (
      <div className="center card">
        <h1>Open Settings from this PC</h1>
        <p className="help">For your safety, Settings only opens from this PC. Use <b>Phone Deck Settings</b> in the Start menu.</p>
      </div>
    );
  }

  const body = { d: draft, set };
  const status = busy || notice?.msg || (problems.length ? `${problems.length} thing${problems.length > 1 ? 's' : ''} to fix before saving` : dirty ? 'You have changes that are not saved yet' : 'Everything is saved');
  const current = THEMES.find((t) => t.id === theme) ?? THEMES[0]!;

  return (
    <ErrCtx.Provider value={byPath}>
      <div className="app">
        <header className="top">
          <div className="brand">
            <h1>Phone Deck</h1>
            <span className="agentline" role="status"><Dot tone="good" />Running on this PC</span>
          </div>
          <div className="tools">
            <SearchBox onPick={(h) => goToCard(h.tab, h.card)} />
            <button className="btn" onClick={() => goToCard('look', 'style')} aria-label={`Style: ${current.name}`}><span className="swatches" aria-hidden="true">{current.swatches.map((c) => <i key={c} style={{ background: c }} />)}</span>Style</button>
            <button className="btn quiet" onClick={() => setAsking({ title: 'Sign out?', body: dirty ? 'Your unsaved changes will be lost.' : 'To come back, open Phone Deck Settings from the Start menu again.', label: 'Sign out', run: async () => { sessionStorage.removeItem(TOKEN_KEY); setAuth('signedout'); } })}>Sign out</button>
          </div>
        </header>
        {loadErrors.length > 0 && (
          <section className="card warn-card">
            <h2>Some settings could not be read</h2>
            <p className="help">The rest are in use. Saving here writes a clean file and keeps the old one as an earlier version.</p>
            {loadErrors.map((e, i) => <div className="warnline" key={i}>{e}</div>)}
          </section>
        )}
        <div className="layout">
          <nav className="nav" aria-label="Settings sections">
            {TABS.map((t) => (
              <span key={t.id} style={{ display: 'contents' }}>
                {t.group && <div className="group">{t.group}</div>}
                <button aria-current={tab === t.id ? 'page' : undefined} onClick={() => setTab(t.id)}>
                  {t.label}{tabErrors(t.id) > 0 && <span className="badge" aria-label={`${tabErrors(t.id)} to fix`}>{tabErrors(t.id)}</span>}
                </button>
              </span>
            ))}
            <p className="nav-note">Night dimming and keeping the screen on are set on each phone, under the gear.</p>
          </nav>
          <main ref={mainRef}>
            <h1 className="page-title">{TABS.find((t) => t.id === tab)?.label}</h1>
            {tab === 'home' && <AskReports />}
            {tab === 'home' && setup && <SetupFlow {...body} theme={theme} setTheme={setTheme} onSave={() => void openReview()} onDone={() => setSetup(false)} />}
            {tab === 'home' && !setup && <Home onSetup={() => setSetup(true)} d={draft} set={set} theme={theme} go={goToCard} addShortcut={() => { setWidget('shortcuts'); setTab('widgets'); setPickFor('new'); }} />}
            {tab === 'layout' && (
              <LayoutEditor
                d={draft} set={set} onSettings={(id) => { setWidget(id); setTab('widgets'); }} onView={(page, wide) => setView({ page, wide })} select={layoutSel}
                preview={<div className="pv-block"><PhonePreview d={draft} page={view.page} wide={view.wide} theme={theme} /><SampleNote d={draft} page={view.page} open={(id) => { setWidget(id); setTab('widgets'); }} /></div>}
              />
            )}
            {tab === 'widgets' && <WidgetsPage {...body} theme={theme} sel={widget} setSel={setWidget} notify={notify} pickFor={pickFor} setPickFor={setPickFor} showInLayout={(id) => { setLayoutSel(id); setTab('layout'); }} />}
            {tab === 'phone' && (
              <Subs tab="phone" active={sub.phone ?? ''} onPick={(id) => setSub((c) => ({ ...c, phone: id }))}>
                <Connect d={draft} set={set} notify={notify} ask={setAsking} />
                <Advanced d={draft} set={set} notify={notify} only={['usb-adv', 'wifi-adv']} />
                <SecondScreen {...body} />
                <SoundCard {...body} />
                <MicCard {...body} />
                <PhoneCamCard {...body} />
                <CameraCard />
              </Subs>
            )}
            {tab === 'look' && (
              <Subs tab="look" active={sub.look ?? ''} onPick={(id) => setSub((c) => ({ ...c, look: id }))}>
                <Card wide id="style" title="Style" help="How this page and the phone look on this device. Each device keeps its own choice.">
                  <StylePicker value={theme} onChange={setTheme} />
                </Card>
                <Card wide id="wallpaper" title="Wallpaper" help="The picture behind the widgets on the phone.">
                  <WallpaperPicker value={(draft.display as { wallpaper?: string } | undefined)?.wallpaper ?? 'drift'} onChange={(v) => set('display.wallpaper', v === 'drift' ? undefined : v)} />
                </Card>
                <PillsCard {...body} />
              </Subs>
            )}
            {tab === 'automation' && (
              <Subs tab="automation" active={sub.automation ?? ''} onPick={(id) => setSub((c) => ({ ...c, automation: id }))}>
                <Advanced d={draft} set={set} notify={notify} only={['rules', 'webhooks', 'cameras']} />
              </Subs>
            )}
            {tab === 'system' && (
              <Subs tab="system" active={sub.system ?? ''} onPick={(id) => setSub((c) => ({ ...c, system: id }))}>
                <History d={draft} meta={meta} onRestore={(n) => void openRestore(n)} />
                <About d={draft} set={set} />
                <FeedbackPage />
              </Subs>
            )}
          </main>
        </div>
      </div>

      <div className="bar" data-dirty={dirty || undefined}>
        <div className={problems.length && !busy && !notice ? 'msg bad' : 'msg'} role="status" aria-live="polite">{status}</div>
        <div className="btns">
          {notice?.undo && <button className="btn" onClick={notice.undo}>Undo</button>}
          {!busy && problems.length > 0 && <button className="btn" onClick={() => setProblemsOpen(true)}>Show what to fix</button>}
          {dirty && <button className="btn quiet" onClick={discard}>Undo changes</button>}
          <button className="btn primary" disabled={!dirty || !!busy} onClick={() => void openReview()}>Review and save</button>
        </div>
      </div>

      {problemsOpen && (
        <Dialog title={`${problems.length} thing${problems.length > 1 ? 's' : ''} to fix before saving`} className="modal" onClose={() => setProblemsOpen(false)}>
          <p className="help">Each one takes you to the setting it is about.</p>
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
        <Dialog title={pending.kind === 'restore' ? 'Restore this version?' : 'Check your changes'} className="modal" dismissOnBackdrop={false} onClose={() => setPending(null)}>
          <p className="help">This is exactly what will change.{pending.dangerous && ' Changes marked “Check this” let the phone do more on this PC.'}</p>
          {pending.changes.map((c, i) => (
            <div key={i} className={c.danger ? 'chg danger' : 'chg'}>
              <span className="area">{c.area}</span>
              <span>{c.text}</span>
              {c.danger && <span className="tag bad">Check this</span>}
            </div>
          ))}
          {check.warnings.length > 0 && pending.kind === 'save' && check.warnings.map((w, i) => <div className="warnline" key={i}>Note: {w}</div>)}
          {pending.dangerous && (
            <label className="check confirm">
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
              <span className="txt"><b>I want these changes.</b><small>They let the phone open a program or do something on this PC.</small></span>
            </label>
          )}
          <div className="foot">
            <button className="btn quiet" onClick={() => setPending(null)}>Cancel</button>
            {meta.supervised && <button className="btn" disabled={(pending.dangerous && !ack) || !!busy} onClick={() => void apply(false)}>Save for later</button>}
            <button className="btn primary" disabled={(pending.dangerous && !ack) || !!busy} onClick={() => void apply(meta.supervised)}>{meta.supervised ? 'Save and apply' : 'Save'}</button>
          </div>
          <p className="consequence">
            {meta.supervised
              ? 'Applying restarts Phone Deck for about a second; the phone reconnects by itself.'
              : 'Phone Deck was started by hand, so restart it yourself to apply the changes.'}
          </p>
        </Dialog>
      )}

      {styleOpen && (
        <Dialog title="Style" className="modal" onClose={() => setStyleOpen(false)}>
          <p className="help">How this page and the phone look on this device. Each device keeps its own choice.</p>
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
