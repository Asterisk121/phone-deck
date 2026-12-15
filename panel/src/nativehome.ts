import type { Item } from './catalog';
import type { State } from './api';

/**
 * The Phone Deck app can draw the Home page itself (android NativeHome.kt). The panel stays in charge: it says when the
 * app's page may cover this one, and the app asks it to turn pages or open its sheets. Only what to show crosses over.
 */
export const appHome = (window as unknown as { PhoneDeckHome?: { view: (json: string) => void; settings?: (json: string) => void; layoutPages?: () => boolean; overview?: () => boolean; pairing?: () => boolean; extras?: () => boolean; gameSides?: () => boolean; freePlace?: () => boolean; night?: () => boolean; banners?: () => boolean; screen?: () => boolean; wifi?: () => boolean; rest?: () => boolean; away?: (gone: boolean) => void; micOn?: () => boolean; toggleMic?: () => void; camOn?: () => boolean; toggleCam?: () => void; camFront?: () => boolean; flipCam?: () => void } }).PhoneDeckHome;

/** the widgets the app can draw; a Home page with any other stays a web page */
const NATIVE = ['clock', 'cpu', 'memory', 'gpu', 'network', 'phone-battery', 'power', 'sound', 'shortcuts',
  'cores', 'trends', 'drive', 'disks', 'uptime', 'wifi', 'battery', 'top-cpu', 'top-memory', 'ping', 'containers', 'gauge', 'stat',
  'weather', 'forecast', 'air', 'sun', 'moon', 'prayer', 'events', 'month', 'world', 'news', 'currency', 'crypto', 'messages', 'pushed', 'progress', 'countdown',
  'pomodoro', 'timer', 'stopwatch', 'breathing', 'notes', 'checklist', 'counter', 'stack',
  'device-batteries', 'media', 'now-playing', 'audio-devices', 'panic-mute', 'push-to-talk', 'phone-speaker', 'phone-mic', 'phone-camera', 'phone-camera-switch', 'camera-access', 'steam', 'game-now', 'play-history', 'steam-friends'];
const DRAWN = new Set(NATIVE);
/** one page per native widget, each showing it at every size; drawn only by the app */
export const SIZE_PAGES = NATIVE.map((w) => `size:${w}`);
/** the game page's side parts every app can draw; newer ones also take the library, music, session and widgets */
const SIDE = new Set(['keys', 'sound', 'friends', 'achievements', 'history']);
export function appCanDrawGame(state: State | null): boolean {
  const g = state?.display?.game;
  const playing = g?.playing ?? ['keys', 'sound', 'friends'];
  const idle = g?.idle ?? (['sound', 'friends', 'library'] as const).filter((k) => g?.[k] !== false);
  const more = (k: string) => !!appHome?.gameSides && (k === 'library' || k === 'music' || k === 'session' || (k.startsWith('w:') && (DRAWN.has(k.slice(2)) || k.startsWith('w:cam-'))));
  return (state?.game ? playing : idle).every((k) => SIDE.has(k) || more(k));
}

// apps without the overview also lack the End and Start/Stop pop-ups, so pages needing those stay web for them
export const appCanDraw = (items: Item[], face: string, controls?: State['controls']): boolean =>
  items.every((i) => i.hidden || ((DRAWN.has(i.w) || i.w.startsWith('cam-')) && (!!appHome?.overview || !((controls?.kill && i.w.startsWith('top-')) || (controls?.docker && i.w === 'containers'))) && (i.w !== 'device-batteries' || !!appHome?.rest) && (i.w !== 'stack' || [1, 2, 3, 4, 5, 6].every((n) => { const w = String(i.opts?.[`slot${n}`] ?? ''); return !w || DRAWN.has(w); })) && (i.w !== 'clock' || !!appHome?.extras || (i.opts?.face || face) === 'digital')));
