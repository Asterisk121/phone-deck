import { api } from './api';
import { Card, ErrCtx, Field, hasErrUnder, Lines, More, Num, Select, Text, Toggle } from './Fields';
import { type Cfg, type SectionProps, tidy } from './settingsModel';
import { useContext, useState } from 'react';

// ----------------------------------------------------------------------------------------------- Widgets
export function PlaceSearch({ name, lat, lon, onPick }: { name?: string; lat?: number; lon?: number; onPick: (p: { name: string; latitude: number; longitude: number }) => void }) {
  const [q, setQ] = useState('');
  const [res, setRes] = useState<{ name: string; region: string; country: string; latitude: number; longitude: number }[] | null>(null);
  const [state, setState] = useState<'' | 'busy' | 'fail'>('');
  const search = async () => {
    if (q.trim().length < 2) return;
    setState('busy');
    const r = await api<{ places: typeof res }>('GET', `/api/settings/places?q=${encodeURIComponent(q.trim())}`).catch(() => null);
    if (r?.status === 200) { setRes(r.data.places ?? []); setState(''); } else setState('fail');
  };
  return (
    <div className="place">
      <div className="place-now">
        <span className="lab">Your town</span>
        <b>{lat !== undefined && lon !== undefined ? (name || `${lat}, ${lon}`) : 'Not chosen yet'}</b>
      </div>
      <form className="inline" onSubmit={(e) => { e.preventDefault(); void search(); }}>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type a town or city" aria-label="Find a town or city" />
        <button className="btn" type="submit" disabled={q.trim().length < 2 || state === 'busy'}>{state === 'busy' ? 'Looking…' : 'Find'}</button>
      </form>
      {state === 'fail' && <div className="ferr block">The place search did not answer. Check the PC’s internet connection, or enter the coordinates below.</div>}
      {res && (
        <ul className="pick-list compact">
          {res.map((p) => (
            <li key={`${p.latitude},${p.longitude}`}>
              <button onClick={() => { onPick({ name: p.name, latitude: p.latitude, longitude: p.longitude }); setRes(null); setQ(''); }}>
                <b>{p.name}</b><small>{[p.region, p.country].filter((x, i, a) => x && a.indexOf(x) === i).join(', ')}</small>
              </button>
            </li>
          ))}
          {!res.length && <li className="none">Nothing found for “{q}”.</li>}
        </ul>
      )}
    </div>
  );
}

function Stats({ d, set }: SectionProps) {
  const errs = useContext(ErrCtx);
  const s: Cfg = d.stats ?? {};
  const flag = (k: string, label: string, help: string, def = true) => <Toggle label={label} help={help} value={s[k] ?? def} onChange={(v) => set(`stats.${k}`, v === def ? undefined : v)} />;
  return (
    <Card id="pc" title="From this PC" help="Read straight from this PC. Nothing leaves your home network.">
      {flag('disks', 'Drive space', 'How full each drive is.')}
      {flag('network', 'Network speed', 'Download and upload right now.')}
      {flag('processes', 'Busiest programs', 'Names of the programs using the most memory and processor. Turn off if you would rather not show what is running.')}
      {flag('gpu', 'Graphics card', 'NVIDIA cards only.')}
      {flag('battery', 'Battery', 'On a laptop.')}
      {flag('wifi', 'Wi-Fi signal', 'This PC’s own Wi-Fi link.')}
      {s.wifi !== false && flag('wifiName', 'Show the Wi-Fi network name', 'Next to the signal.')}
      <Toggle label="Bluetooth batteries" help="Headphones, mouse and keyboard battery levels." value={!!s.deviceBatteries} onChange={(v) => set('stats.deviceBatteries', v ? true : undefined)} />
      <More label="Choose drives" open={hasErrUnder(errs, 'stats.diskPaths')}>
        <Field label="Drives to show (one per line)" help="Leave empty to show every drive." path="stats.diskPaths"><Lines value={s.diskPaths} onChange={(v) => set('stats.diskPaths', v)} placeholder={'C:\\\nD:\\'} /></Field>
      </More>
    </Card>
  );
}

const PRAYER_METHODS: [number, string][] = [
  [1, 'University of Islamic Sciences, Karachi'], [2, 'ISNA (North America)'], [3, 'Muslim World League'], [4, 'Umm Al-Qura, Makkah'], [5, 'Egyptian General Authority'],
  [8, 'Gulf Region'], [9, 'Kuwait'], [10, 'Qatar'], [11, 'Singapore'], [12, 'France (UOIF)'], [13, 'Turkey (Diyanet)'], [14, 'Russia'], [15, 'Moonsighting Committee'], [16, 'Dubai'],
];

export function Feeds({ d, set, only }: SectionProps & { only?: string }) {
  const errs = useContext(ErrCtx);
  const show = (id: string) => !only || only === id;
  const f: Cfg = d.feeds ?? {};
  const [showUrl, setShowUrl] = useState(false);
  const on = (k: string, init: Cfg) => (v: boolean) => set(`feeds.${k}`, v ? init : undefined);
  const w = f.weather, p = f.prayer, cur = f.currency, cr = f.crypto, news = f.news, cal = f.calendar;
  return (
    <>
      {!only && <div className="note wide-note">These come from the internet. The PC fetches them, never the phone, and each is off until you turn it on. The services see this PC’s internet address, like any website.</div>}
      {show('weather') && <Card id="weather" title="Weather" help="From Open-Meteo. Only your town’s position is sent." path="feeds.weather">
        <Toggle label="Show the weather" value={!!w} onChange={on('weather', { units: 'metric' })} />
        {w && (
          <>
            <PlaceSearch name={w.name} lat={w.latitude} lon={w.longitude} onPick={(pl) => set('feeds.weather', tidy({ ...w, name: pl.name, latitude: pl.latitude, longitude: pl.longitude }))} />
            <Field label="Units" path="feeds.weather.units"><Select value={w.units ?? 'metric'} onChange={(v) => set('feeds.weather.units', v)}><option value="metric">°C and km/h</option><option value="imperial">°F and mph</option></Select></Field>
            <Toggle label="Air quality too" help="How clean the air is, from the same service." value={!!w.airQuality} onChange={(v) => set('feeds.weather.airQuality', v ? true : undefined)} />
            <More label="Enter the position yourself" open={hasErrUnder(errs, 'feeds.weather.latitude') || hasErrUnder(errs, 'feeds.weather.longitude')}>
              <div className="row3">
                <Field label="Latitude" path="feeds.weather.latitude"><Num value={w.latitude} onChange={(v) => set('feeds.weather.latitude', v)} min={-90} max={90} step={0.01} /></Field>
                <Field label="Longitude" path="feeds.weather.longitude"><Num value={w.longitude} onChange={(v) => set('feeds.weather.longitude', v)} min={-180} max={180} step={0.01} /></Field>
                <Field label="Name to show" path="feeds.weather.name"><Text value={w.name} onChange={(v) => set('feeds.weather.name', v)} /></Field>
              </div>
            </More>
          </>
        )}
      </Card>}
      {show('prayer') && <Card id="prayer" title="Prayer times" help="From Aladhan, for the town chosen under Weather." path="feeds.prayer">
        <Toggle label="Show prayer times" value={!!p} onChange={on('prayer', { method: 16 })} />
        {p && (
          <>
            <Field label="Calculation method" path="feeds.prayer.method">
              <Select value={String(p.method ?? 16)} onChange={(v) => set('feeds.prayer.method', Number(v))}>
                {!PRAYER_METHODS.some(([n]) => n === (p.method ?? 16)) && <option value={String(p.method)}>Method {p.method}</option>}
                {PRAYER_METHODS.map(([n, name]) => <option key={n} value={String(n)}>{name}</option>)}
              </Select>
            </Field>
            {!w?.latitude && p.latitude === undefined && <div className="warnline">Choose your town under Weather first, or enter a position below.</div>}
            <More label="Use a different place" open={hasErrUnder(errs, 'feeds.prayer.latitude') || hasErrUnder(errs, 'feeds.prayer.longitude')}>
              <div className="row2">
                <Field label="Latitude" path="feeds.prayer.latitude"><Num value={p.latitude} onChange={(v) => set('feeds.prayer.latitude', v)} step={0.01} /></Field>
                <Field label="Longitude" path="feeds.prayer.longitude"><Num value={p.longitude} onChange={(v) => set('feeds.prayer.longitude', v)} step={0.01} /></Field>
              </div>
            </More>
          </>
        )}
      </Card>}
      {show('currency') && <Card id="currency" title="Exchange rates" help="Daily rates from ExchangeRate-API for about 160 currencies. Only your currency’s code is sent." path="feeds.currency">
        <Toggle label="Show exchange rates" value={!!cur} onChange={on('currency', { base: 'USD', symbols: ['EUR'] })} />
        {cur && (
          <div className="row2">
            <Field label="Your currency" help="Three letters, like AED or USD." path="feeds.currency.base"><Text value={cur.base} onChange={(v) => set('feeds.currency.base', v?.toUpperCase())} placeholder="USD" /></Field>
            <Field label="Show prices in" help="Separate them with commas." path="feeds.currency.symbols"><Text value={(cur.symbols ?? []).join(', ')} onChange={(v) => set('feeds.currency.symbols', v ? v.split(',').map((x) => x.trim().toUpperCase()).filter(Boolean) : undefined)} placeholder="EUR, GBP, INR" /></Field>
          </div>
        )}
      </Card>}
      {show('calendar') && <Card id="calendar" title="Calendar" help="Your next events from a private calendar link. Only titles and times are read." path="feeds.calendar">
        <Toggle label="Show upcoming events" value={!!cal} onChange={on('calendar', { url: '' })} />
        {cal && (
          <>
            <Field label="Private calendar link" help="Google Calendar: Settings, your calendar, “Secret address in iCal format”. Anyone with this link can read your calendar, so keep it private." path="feeds.calendar.url">
              <div className="inline">
                <Text type={showUrl ? 'text' : 'password'} value={cal.url} onChange={(v) => set('feeds.calendar.url', v)} placeholder="https://calendar.google.com/calendar/ical/…/basic.ics" />
                <button type="button" className="btn" onClick={() => setShowUrl(!showUrl)} aria-pressed={showUrl}>{showUrl ? 'Hide' : 'Show'}</button>
              </div>
            </Field>
            <div className="row2">
              <Field label="Days ahead" path="feeds.calendar.days"><Num value={cal.days} onChange={(v) => set('feeds.calendar.days', v)} min={1} max={30} /></Field>
              <Field label="Events to show" path="feeds.calendar.maxEvents"><Num value={cal.maxEvents} onChange={(v) => set('feeds.calendar.maxEvents', v)} min={1} max={8} /></Field>
            </div>
          </>
        )}
      </Card>}
      {show('crypto') && <Card id="crypto" title="Crypto prices" help="From CoinGecko, to look at only. Only the coin names are sent." path="feeds.crypto">
        <Toggle label="Show crypto prices" value={!!cr} onChange={on('crypto', { ids: ['bitcoin'] })} />
        {cr && (
          <div className="row2">
            <Field label="Coins" help="As named on coingecko.com, separated by commas: bitcoin, ethereum." path="feeds.crypto.ids"><Text value={(cr.ids ?? []).join(', ')} onChange={(v) => set('feeds.crypto.ids', v ? v.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean) : undefined)} /></Field>
            <Field label="Price in" path="feeds.crypto.vs"><Text value={cr.vs} onChange={(v) => set('feeds.crypto.vs', v?.toLowerCase())} placeholder="usd" /></Field>
          </div>
        )}
      </Card>}
      {show('news') && <Card id="news" title="Tech headlines" help="Titles from the Hacker News front page." path="feeds.news">
        <Toggle label="Show headlines" value={!!news} onChange={on('news', { count: 5 })} />
        {news && <Field label="How many (1 to 8)" path="feeds.news.count"><Num value={news.count} onChange={(v) => set('feeds.news.count', v)} min={1} max={8} /></Field>}
      </Card>}
    </>
  );
}
