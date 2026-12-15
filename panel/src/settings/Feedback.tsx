import { useEffect, useState } from 'react';
import { api } from './SettingsApp';

interface Report { kind: 'crash' | 'error' | 'bug' | 'idea'; where: 'pc' | 'phone' | 'screen'; app: string; os: string; message: string; stack: string; at?: number }
interface View { configured: boolean; auto: boolean | null; waiting: number; sent: Report[] }

const KIND = { crash: 'Crash', error: 'Error', bug: 'Bug', idea: 'Idea' };
const WHERE = { pc: 'PC', phone: 'Phone app', screen: 'Panel screen' };

function useReports() {
  const [view, setView] = useState<View | null>(null);
  const load = () => void api<View>('GET', '/api/settings/reports').then((r) => { if (r.status === 200) setView(r.data); });
  useEffect(load, []);
  const setAuto = async (auto: boolean) => {
    const r = await api<View>('POST', '/api/settings/reports', { auto });
    if (r.status === 200) setView(r.data);
  };
  return { view, load, setAuto };
}

/** Asked once, on Home: nothing is sent automatically until the owner answers yes. */
export function AskReports() {
  const { view, setAuto } = useReports();
  if (!view?.configured || view.auto !== null) return null;
  return (
    <section className="card wide">
      <h2>Send bug reports automatically?</h2>
      <p className="help">When something breaks, Phone Deck sends the error, its version and your Windows version to the person who makes it. Names, file paths, addresses and keys are removed first. You can change this under More, Feedback.</p>
      <div className="row-btns">
        <button className="btn primary" onClick={() => void setAuto(true)}>Send them</button>
        <button className="btn" onClick={() => void setAuto(false)}>Don’t send</button>
      </div>
    </section>
  );
}

function Shown({ report }: { report: Report }) {
  return (
    <pre className="fb-shown">
      {`Version ${report.app}${report.os ? `, ${report.os}` : ''}\n\n${report.message}${report.stack ? `\n\n${report.stack}` : ''}`}
    </pre>
  );
}

export function FeedbackPage() {
  const { view, load, setAuto } = useReports();
  const [kind, setKind] = useState<'bug' | 'idea'>('bug');
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<Report | null>(null);
  const [state, setState] = useState<'' | 'busy' | 'sent' | 'failed'>('');

  const send = async (only: boolean) => {
    setState('busy');
    const r = await api<{ report: Report }>('POST', '/api/settings/feedback', { kind, text, preview: only });
    if (r.status !== 200) return setState('failed');
    if (only) { setPreview(r.data.report); return setState(''); }
    setPreview(null); setText(''); setState('sent'); load();
  };

  if (view && !view.configured) return <section className="card wide" data-card="feedback"><h2>Feedback</h2><p className="help">This copy of Phone Deck has nowhere to send reports yet.</p></section>;
  return (
    <>
      <section className="card wide" data-card="feedback">
        <h2>Report a bug or share an idea</h2>
        <p className="help">You see exactly what will be sent before it goes. Leave out anything private.</p>
        <div className="subnav" role="radiogroup" aria-label="What is it">
          {(['bug', 'idea'] as const).map((k) => <button key={k} role="radio" aria-checked={kind === k} aria-selected={kind === k} onClick={() => { setKind(k); setPreview(null); }}>{k === 'bug' ? 'A bug' : 'An idea'}</button>)}
        </div>
        {preview ? <Shown report={preview} /> : (
          <textarea className="fb-text" rows={5} maxLength={2000} value={text} aria-label={kind === 'bug' ? 'What went wrong' : 'Your idea'}
            placeholder={kind === 'bug' ? 'What did you do, and what happened instead?' : 'What would make Phone Deck better?'}
            onChange={(e) => { setText(e.target.value); setState(''); }} />
        )}
        <div className="row-btns">
          {preview ? (
            <>
              <button className="btn primary" disabled={state === 'busy'} onClick={() => void send(false)}>{state === 'busy' ? 'Sending…' : 'Send'}</button>
              <button className="btn" onClick={() => setPreview(null)}>Edit</button>
            </>
          ) : <button className="btn primary" disabled={!text.trim() || state === 'busy'} onClick={() => void send(true)}>Check what will be sent</button>}
        </div>
        {state === 'sent' && <p className="help" role="status">Sent. Thank you.</p>}
        {state === 'failed' && <div className="warnline" role="alert">It could not be sent. Check your internet connection and try again.</div>}
      </section>
      <section className="card wide" data-card="feedback">
        <h2>Automatic bug reports</h2>
        <label className="check">
          <span className="txt"><b>Send errors by themselves</b><small>Names, file paths, addresses and keys are removed. Logs and settings are never sent.</small></span>
          <input type="checkbox" role="switch" className="sw" checked={view?.auto === true} disabled={!view} onChange={(e) => void setAuto(e.target.checked)} />
        </label>
        {view?.sent.length ? view.sent.slice(0, 5).map((r, i) => (
          <details className="fb-sent" key={`${r.at}-${i}`}>
            <summary><span>{KIND[r.kind]} · {WHERE[r.where]} · {r.message.split('\n')[0]}</span><time>{new Date(r.at!).toLocaleDateString()}</time></summary>
            <Shown report={r} />
          </details>
        )) : <p className="help">Nothing has been sent from this PC.</p>}
      </section>
    </>
  );
}
