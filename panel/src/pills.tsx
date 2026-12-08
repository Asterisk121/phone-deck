import { useEffect, useState, type ReactNode } from 'react';
import { Dialog } from './a11y';
import { getNow } from './api';
import { WidgetNode, type Ctx } from './dashboard';
import { IconClose } from './icons';
import { nextPrayer, prayerShows } from './widgets';

/**
 * A thin row of capsules above every page, each showing one live thing; tapping one opens its widget(s) as a card.
 * Which pills appear is chosen on the PC (display.pills). A pill whose feature is off or has no data is left out.
 */
interface Pill { title: string; text: string; widgets: string[] }

function usePlaying(on: boolean): string {
  const [text, setText] = useState('Nothing playing');
  useEffect(() => {
    if (!on) return;
    let gone = false;
    const read = () => {
      if (document.hidden) return;
      void getNow().then((n) => { if (!gone) setText(n?.track?.title ? `${n.track.status === 'paused' ? 'Paused · ' : ''}${n.track.title}` : 'Nothing playing'); }).catch(() => {});
    };
    read();
    const id = window.setInterval(read, 5000);
    return () => { gone = true; window.clearInterval(id); };
  }, [on]);
  return text;
}

export function PillRow({ ids, ctx }: { ids: string[]; ctx: Ctx }) {
  const s = ctx.state;
  const [open, setOpen] = useState<string | null>(null);
  const playing = usePlaying(ids.includes('now-playing') && !!s?.controls?.nowPlaying);
  const pill = (id: string): Pill | null => {
    if (!s) return null;
    switch (id) {
      case 'weather': return s.weather ? { title: 'Weather', text: `${Math.round(s.weather.temp)}° ${s.weather.text}`, widgets: ['weather'] } : null;
      case 'prayer': return s.prayer && prayerShows(s.prayer) ? { title: 'Prayer times', text: nextPrayer(s.prayer, ctx.clock24), widgets: ['prayer'] } : null;
      case 'system': return { title: 'This PC', text: `CPU ${Math.round(s.metrics.cpuPercent)}% · RAM ${Math.round(s.metrics.memUsedPercent)}%`, widgets: ['cpu', 'memory', ...(s.gpu?.length ? ['gpu'] : [])] };
      case 'now-playing': return s.controls?.nowPlaying ? { title: 'Now playing', text: playing, widgets: ['now-playing'] } : null;
      case 'sound': return s.controls?.audio ? { title: 'Sound', text: 'Sound', widgets: ['sound'] } : null;
      case 'shortcuts': return ctx.shortcuts.length ? { title: 'Shortcuts', text: 'Shortcuts', widgets: ['shortcuts'] } : null;
      default: return null;
    }
  };
  const list = ids.flatMap((id): [string, Pill][] => { const p = pill(id); return p ? [[id, p]] : []; });
  const shown = open ? pill(open) : null;
  let card: ReactNode = null;
  if (shown) {
    card = (
      <Dialog title={shown.title} onClose={() => setOpen(null)} className="sheet pill-card">
        <button className="pill-close" onClick={() => setOpen(null)} aria-label="Close"><IconClose size={18} /></button>
        <div className="pill-body" data-n={shown.widgets.length}>{shown.widgets.map((w) => <WidgetNode key={w} id={w} ctx={ctx} />)}</div>
      </Dialog>
    );
  }
  if (!list.length) return null;
  return (
    <>
      <nav className="pills" aria-label="At a glance">
        {list.map(([id, p]) => (
          <button key={id} className="pill" data-pill={id} aria-haspopup="dialog" onClick={() => setOpen(id)}><i aria-hidden="true" /><span>{p.text}</span></button>
        ))}
      </nav>
      {card}
    </>
  );
}
