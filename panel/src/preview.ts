import type { State } from './api';

/**
 * Sample data for the Settings page's live preview, so a widget whose data is not set up yet still shows what it
 * will look like. Only fills what the PC did not send; real values always win. Never used on a phone.
 */
export function withSamples(s: State, controls?: State['controls']): State {
  const now = Date.now();
  const day = (i: number) => new Date(now + i * 864e5).toLocaleDateString('en-CA');
  const wave = (b: number, a: number) => Array.from({ length: 72 }, (_, i) => Math.max(0, Math.round(b + a * Math.sin(i / 6))));
  return {
    ...s,
    gpu: s.gpu?.length ? s.gpu : [{ name: 'Graphics card', loadPercent: 32, tempC: 58, memUsedMB: 3100, memTotalMB: 12000 }],
    battery: s.battery ?? { percent: 76, charging: true },
    ping: s.ping?.length ? s.ping : [{ name: 'Router', ms: 3 }, { name: 'Internet', ms: 14 }],
    containers: s.containers?.length ? s.containers : [{ name: 'web', running: true, status: 'Up 3 hours' }, { name: 'db', running: false, status: 'Exited' }],
    wifi: s.wifi ?? { percent: 74, ssid: 'Home' },
    deviceBatteries: s.deviceBatteries?.length ? s.deviceBatteries : [{ name: 'Headphones', percent: 72 }, { name: 'Mouse', percent: 40 }],
    weather: s.weather ?? { name: 'Your town', temp: 24, feels: 25, humidity: 50, wind: 10, text: 'Partly cloudy', icon: 'x', high: 27, low: 19, units: 'metric', days: Array.from({ length: 7 }, (_, i) => ({ date: day(i), text: ['Clear', 'Partly cloudy', 'Rain', 'Cloudy', 'Clear', 'Clear', 'Partly cloudy'][i]!, high: 27 - (i % 3), low: 19 - (i % 2), sunrise: '06:10', sunset: '18:05', uv: 6 })) } as State['weather'],
    air: s.air ?? { aqi: 38, pm25: 9.5, level: 'Good' },
    currency: s.currency ?? { base: 'USD', date: day(0), rates: [{ symbol: 'EUR', rate: 0.92 }, { symbol: 'GBP', rate: 0.79 }] },
    crypto: s.crypto ?? { vs: 'usd', coins: [{ id: 'bitcoin', price: 67000, change24h: 1.8 }, { id: 'ethereum', price: 3400, change24h: -0.6 }] },
    news: s.news ?? { items: [{ title: 'A headline from the front page', points: 312 }, { title: 'Another story people are reading', points: 188 }] },
    calendar: s.calendar ?? { events: [{ title: 'Your next event', start: new Date(now + 3600e3).toISOString(), end: null, allDay: false }, { title: 'Tomorrow’s event', start: new Date(now + 26 * 3600e3).toISOString(), end: null, allDay: false }] },
    prayer: s.prayer ?? { name: 'Your town', tz: Intl.DateTimeFormat().resolvedOptions().timeZone, date: day(0), method: 'Sample', times: { fajr: '05:05', sunrise: '06:20', dhuhr: '12:10', asr: '15:25', maghrib: '18:00', isha: '19:20' } },
    history: s.history ?? { stepSec: 5, cpu: wave(30, 15), mem: wave(55, 4), rx: wave(1e5, 8e4), tx: wave(3e4, 2e4) },
    controls: controls ?? s.controls,
  };
}
