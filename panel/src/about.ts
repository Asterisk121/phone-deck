import { useEffect, useState } from 'react';
import { checkAbout, getAbout, installAbout } from './api';

export interface About { pc: string; said: string; action: 'check' | 'update' | null; busy: boolean; press: () => void }

/** The phone's About section: the PC's version, and checking for and installing a newer one from the phone. */
export function useAbout(open: boolean): About {
  const [info, setInfo] = useState<{ version: string; updates: boolean; install: boolean } | null>(null);
  const [newer, setNewer] = useState('');
  const [said, setSaid] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) void getAbout().then((r) => { if (r.status === 200) setInfo(r.data); }).catch(() => {});
  }, [open]);
  const press = () => {
    if (busy) return;
    setBusy(true);
    const done = (words: string) => { setSaid(words); setBusy(false); };
    if (newer && info?.install) {
      setSaid('Downloading on the PC. It restarts for about a minute');
      void installAbout().then((r) => {
        setNewer('');
        done(r.status !== 200 ? r.data.error ?? 'The update did not install' : r.data.status === 'installing' ? `Installing ${r.data.version}. The PC restarts Phone Deck` : 'The PC already has the newest version');
      }).catch(() => done('Lost the PC. If it is updating, it comes back by itself'));
      return;
    }
    setSaid('Checking…');
    void checkAbout().then((r) => {
      if (r.status !== 200) return done(r.data.error ?? 'Could not check');
      if (!r.data.newer) return done('You have the newest version');
      setNewer(r.data.latest ?? '');
      done(info?.install ? `Version ${r.data.latest} is ready` : `Version ${r.data.latest} is out. Install it on the PC`);
    }).catch(() => done('Could not reach the PC'));
  };
  return { pc: info?.version ?? '', said, busy, action: !info?.updates ? null : newer && info.install ? 'update' : 'check', press };
}
