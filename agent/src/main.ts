import { Steam } from './steam.ts';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { lookAtUsb } from './usb-look.ts';
import { slowExec } from './exec.ts';
import { AdbTunnel, adbCandidates, resolveAdb } from './adb.ts';
import { ConfigStore } from './config.ts';
import { CameraHub, findFfmpeg, screenArgs } from './cameras.ts';
import { installFfmpeg } from './ffmpeg-install.ts';
import { installCable } from './cable-install.ts';
import { openPhoneCameraSettings } from './camera-link.ts';
import { makeFitter, parseFit } from './display-fit.ts';
import { cableFound, MicHub } from './mic.ts';
import { PhoneCameraHub } from './camera.ts';
import { CameraHolder, cameraPackage, cameraState, installCamera, removeCamera } from './phonecam.ts';
import { SoundHub } from './sound.ts';
import { ScreenInput } from './screen-input.ts';
import { listDisplays, pickDisplay } from './displays.ts';
import { driverState, installDriver } from './vdd.ts';
import { PcControls } from './controls.ts';
import { CameraAccess, DeviceBatteries } from './devices.ts';
import { LocalExtras } from './local-extras.ts';
import { Pulse } from './pulse.ts';
import { OnlineFeeds } from './online.ts';
import { SystemSampler } from './sampler.ts';
import { powerShellIconReader, ShortcutIcons } from './icons.ts';
import { shortcutLauncher } from './launch.ts';
import { createAgent } from './server.ts';
import { allowFirewall, allowFrameReading, firewallState, installAdb } from './setup-tools.ts';
import { canReadFrames, FpsReader, installPresentMon, presentMonPath } from './fps.ts';
import { SteamWeb } from './steamweb.ts';
import { PlayHistory } from './games.ts';
import { pickPath, scanFolder } from './game-scan.ts';
import { checkForUpdate, readReportUrl, readVersion } from './updates.ts';
import { Reports } from './reports.ts';
import { isInstalled, selfUpdate, type UpdateResult } from './selfupdate.ts';
import { RELEASE_KEY } from './release-key.ts';
import { SettingsSessions } from './sessions.ts';
import { detectHosts, WifiPki } from './wifi.ts';

const dataDir = process.env.PHONEBOX_DATA ?? join(homedir(), '.phonebox-safe');
const mainPort = Number(process.env.PHONEBOX_PORT ?? 8765);

// Settings live in config.json and are read at startup. The Settings page (PC only, admin only) can edit
// them; it validates everything, shows what will change, keeps backups, and restarts the agent to apply.
// Anything invalid in the file is dropped (and reported here) rather than stopping the agent.
const store = new ConfigStore(dataDir, mainPort);
const loaded = store.load();
const config = loaded.config;
for (const e of loaded.errors) console.log(`config.json: ${e}`);
for (const w of loaded.warnings) console.log(`config.json (note): ${w}`);
if (loaded.errors.length) console.log('config.json has problems; the valid parts are used. Fix them on the Settings page (scripts\\settings.cmd).');

// Built panel (run `npm run build` in ../panel). Served from the agent so one process is enough.
const panelDir = process.env.PHONEBOX_PANEL ?? join(import.meta.dirname, '..', '..', 'panel', 'dist');

// Read-only machine stats, sampled in the background and cached (one sampler however many panels poll).
const statsCfg = config.stats ?? {};
// They all rest while no phone or page asks for the figures.
const pulse = new Pulse();
const sampler = new SystemSampler({
  pulse,
  features: { disks: statsCfg.disks, network: statsCfg.network, processes: statsCfg.processes },
  disks: statsCfg.diskPaths,
  log: (m) => console.log(m),
});
sampler.start();

// Optional local extras (GPU, battery, Wi-Fi signal, top by CPU, ping, containers) and internet feeds (weather, ...).
const extras = new LocalExtras({
  pulse,
  features: { gpu: statsCfg.gpu, battery: statsCfg.battery, processes: statsCfg.processes, wifi: statsCfg.wifi, wifiName: statsCfg.wifiName },
  ping: statsCfg.ping,
  docker: statsCfg.docker,
  log: (m) => console.log(m),
});
extras.start();

// Connected Bluetooth device batteries (read-only), off unless enabled.
const devices = new DeviceBatteries({ pulse, log: (m) => console.log(m) });
if (statsCfg.deviceBatteries === true) devices.start();

// Live cameras on your own network (off unless some are set up in config.json).
const ffmpeg = () => findFfmpeg(config.cameras?.path ?? undefined) ?? config.cameras?.path ?? 'ffmpeg';
const cameras = new CameraHub({ items: config.cameras?.items ?? [], ffmpeg, log: (m) => console.log(m) });
// Mirror: the PC's own screen, as one more picture source (off unless controls.screen is on)
// the phone's own monitor: the second display (the virtual display driver), captured at its full size; the main screen only
// with controls.screenMain, and only while it is the one display Windows has
const screenDef = { id: 'screen', name: 'PC screen', url: '', args: screenArgs(1, 1280, 30) };
/** asked before each viewing, since Windows can gain or lose the display while Phone Deck runs */
let shownDisplay: string | null = null;
let input: ScreenInput | undefined;
const fitDisplay = makeFitter(undefined, (m) => console.log(m));
const screenReady = async (fit?: string | null) => {
  let all = await listDisplays();
  let d = pickDisplay(all, config.controls?.screenDisplay, config.controls?.screenMain === true);
  // the virtual display takes the phone's shape, so the picture has no black bars
  const want = parseFit(fit);
  if (d && want && await fitDisplay(d, want)) {
    input?.close(); // its picture of where the display is, is stale now
    all = await listDisplays();
    d = pickDisplay(all, config.controls?.screenDisplay, config.controls?.screenMain === true);
  }
  // so a monitor that doesn't show up on someone else's PC says what Windows had (sizes and numbers, no names of anything)
  if (!d || all.some((x) => x.virtual && x.output < 0)) reports.add('error', 'pc', `screen: ${d ? 'a virtual display cannot be captured' : 'no display to show'}: ${JSON.stringify(all.map((x) => [x.width, x.height, x.primary, x.virtual, x.card, x.output]))}`);
  shownDisplay = d?.name ?? null;
  if (!d) return false;
  screenDef.args = screenArgs(d.output, d.width, 30, d.card);
  return d.primary ? 'main' as const : true;
};
const screen = config.controls?.screen ? new CameraHub({ items: [screenDef], ffmpeg, maxStreams: 1, onNoPicture: (why) => reports.add('error', 'pc', `screen: no picture: ${why}`), log: (m) => console.log(m) }) : undefined;
if (screen) console.log('screen: the phone may watch this PC\'s screen (Mirror)');
if (screen && config.controls?.screenInput) input = new ScreenInput({ display: () => shownDisplay, log: (m) => console.log(m) });
const sound = process.platform === 'win32' && config.controls?.sound ? new SoundHub() : undefined;
if (sound) console.log('sound: the phone may play this PC\'s sound');
const mic = process.platform === 'win32' && config.controls?.mic ? new MicHub() : undefined;
if (mic) console.log('mic: a phone may be this PC\'s microphone');
const appDir = join(import.meta.dirname, '..', '..');
const holder = new CameraHolder();
// the program that puts the Phone Deck Camera on the PC's list runs only while the camera is switched on and installed
const startHolder = async () => {
  if (process.platform !== 'win32' || !config.controls?.phoneCamera) return;
  const pack = cameraPackage(appDir);
  const state = await cameraState(appDir, holder);
  if (pack && state.supported && state.installed) holder.start(pack.holder);
};
void startHolder();
const phoneCamera = process.platform === 'win32' && config.controls?.phoneCamera ? new PhoneCameraHub() : undefined;
if (phoneCamera) void phoneCamera.listen().then((ok) => console.log(ok ? 'camera: a phone may be this PC\'s webcam' : 'camera: the camera pipe could not be opened'));
if (cameras.size) console.log(`cameras: ${cameras.size} configured (pulled by the agent only while someone is watching)`);

// Actions on the PC (media keys, ending programs, sound, camera privacy switch, containers): off unless enabled in config.json.
const controls = new PcControls({
  config: config.controls ?? {},
  cameraAccess: config.controls?.cameraAccess ? new CameraAccess() : undefined,
  containers: () => (extras.latest().containers ?? []).map((c) => c.name),
  dockerCommand: statsCfg.docker?.command,
  // only programs currently shown in the Top lists can be ended
  listed: () => [...(sampler.latest().top ?? []).map((p) => p.name), ...(extras.latest().topCpu ?? []).map((p) => p.name)],
});
if (controls.info.media) console.log('controls: media and volume keys are enabled');
if (controls.info.kill) console.log('controls: ending programs from the Top lists is enabled (with confirmation)');
if (controls.info.audio) console.log('controls: volume, microphone mute and the level meter are enabled');
if (controls.info.nowPlaying) console.log('controls: now playing (title, artist, cover), seeking and choosing the player are enabled');
if (controls.info.audioDevices) console.log('controls: switching the default sound device is enabled');
if (controls.info.cameraAccess) console.log('controls: the camera privacy switch is enabled (allowing needs a hold)');
if (controls.info.docker) console.log('controls: starting, stopping and restarting listed containers is enabled (with confirmation)');
if (controls.info.power) console.log(`controls: power buttons are enabled (${controls.info.power.join(', ')}); shutdown, restart and sleep need a hold on the phone`);

const feeds = new OnlineFeeds(config.feeds ?? {}, { log: (m) => console.log(m) });
feeds.start();
if (feeds.active().length) {
  console.log(`feeds: the agent will fetch ${feeds.active().join(', ')} from the internet (the phone never does)`);
}

// Wi-Fi mode (off unless enabled AND set up). Port and address were already validated with the rest of the config.
const wifiCfg = config.wifi ?? {};
let wifi: { pki: WifiPki; hosts: ReturnType<typeof detectHosts>; port: number; bind: string } | undefined;
if (wifiCfg.enabled === true) {
  const pki = new WifiPki(join(dataDir, 'wifi'));
  if (!pki.hasCa()) console.log('Wi-Fi mode is enabled but not set up yet. Run:  npm.cmd run wifi -- init');
  else wifi = { pki, hosts: detectHosts(), port: wifiCfg.port ?? 8766, bind: wifiCfg.bind ?? '0.0.0.0' };
}

// The Settings page can list and revoke enrolled Wi-Fi phones whenever a CA exists.
// always present, so Wi-Fi mode can be set up from the Settings page; it only creates files when asked
const settingsPki = wifi?.pki ?? new WifiPki(join(dataDir, 'wifi'));
// run-agent.cmd sets this and starts the agent again after exit code 75, so the page can offer "Save and restart".
const supervised = process.env.PHONEBOX_SUPERVISED === '1';

// the USB tunnel, filled in after the agent is listening; read by the Settings home page
let tunnel: AdbTunnel | undefined;
let adbFound = false;
const build = readVersion(join(import.meta.dirname, '..'));
const shortcutIcons = new ShortcutIcons({ dir: join(dataDir, 'icons'), read: powerShellIconReader, log: (m) => console.log(m) });
// An installed copy puts new releases on by itself; the Settings page can switch that off or start it by hand.
const canSelfUpdate = !!RELEASE_KEY && !!build.repo && isInstalled(join(import.meta.dirname, '..', '..'));
let updating: Promise<UpdateResult> | null = null;
function update(once = false): Promise<UpdateResult> {
  updating ??= selfUpdate({ current: build.version, repo: build.repo!, dir: dataDir, once }).finally(() => { updating = null; });
  return updating;
}
if (canSelfUpdate && config.updates?.auto !== false) {
  const daily = () => void update(true).then((r) => { if (r.status === 'installing') console.log(`updates: installing ${r.version}`); }, (e) => console.log(`updates: ${(e as Error).message}`));
  setTimeout(daily, 60_000).unref();
  setInterval(daily, 24 * 3600_000).unref();
}
// Errors are noted as they happen and sent only after the owner says yes (Settings › Feedback).
const reports = new Reports({ dir: dataDir, url: readReportUrl(join(import.meta.dirname, '..')), app: build.version });
// watches without changing what a crash does: the process still ends and the tray starts it again
process.on('uncaughtExceptionMonitor', (e: unknown) => reports.add('crash', 'pc', e instanceof Error ? e.message : String(e), e instanceof Error ? e.stack : ''));
setTimeout(() => void reports.flush(), 15_000).unref();
setInterval(() => void reports.flush(), 10 * 60_000).unref();
const playHistory = new PlayHistory({ dataDir, keep: config.games?.history });
const gameIcons = new Map<string, Promise<string | null>>();
const gameIcon = (path: string) => {
  let p = gameIcons.get(path);
  if (!p) gameIcons.set(path, p = powerShellIconReader([path]).then(([line]) => {
    const b = (line ?? '').trim().replace(/^data:image\/png;base64,/, '');
    return /^[A-Za-z0-9+/=]{40,}$/.test(b) ? `data:image/png;base64,${b}` : null;
  }).catch(() => null));
  return p;
};
const steamGames = config.controls?.steam ? new Steam({ icon: gameIcon, others: config.games?.others, see: (g) => playHistory.see(g) }) : undefined;
// looked at even when no phone is asking, so play history has no gaps
if (steamGames) setInterval(() => void steamGames.now().catch(() => null), 15_000).unref();
const agent = createAgent({
  dataDir,
  wifi,
  controls,
  steam: steamGames,
  games: { config: config.games ?? {}, history: playHistory },
  steamWeb: steamGames && config.feeds?.steam?.key ? new SteamWeb({ key: config.feeds.steam.key, steamId: () => steamGames.steamId() }) : undefined,
  fps: config.controls?.steam && config.controls.fps && steamGames ? new FpsReader({ dataDir, findPid: () => steamGames.gamePid(), allowed: canReadFrames }) : undefined,
  cameras,
  screen,
  screenReady,
  sound,
  mic,
  camera: phoneCamera,
  cableFound: () => cableFound(),
  phoneCam: process.platform === 'win32' ? {
    state: () => cameraState(appDir, holder),
    install: async () => {
      holder.stop(); // the camera services are stopped by the install, so the program is started afresh once it is done
      const r = await installCamera(appDir);
      if (r.result === 'ok') { await new Promise((done) => setTimeout(done, 1500)); await startHolder(); } else await startHolder();
      return r;
    },
    remove: async () => { holder.stop(); return removeCamera(); },
  } : undefined,
  displays: listDisplays,
  ffmpegFound: () => findFfmpeg(config.cameras?.path ?? undefined) !== null,
  ffmpegInstall: process.platform === 'win32' ? () => installFfmpeg() : undefined,
  cableInstall: process.platform === 'win32' ? () => installCable() : undefined,
  openCameraSettings: process.platform === 'win32' ? () => openPhoneCameraSettings() : undefined,
  driver: { state: () => driverState(join(import.meta.dirname, '..', '..')), install: () => installDriver(join(import.meta.dirname, '..', '..')) },
  screenInput: input,
  settings: { store, sessions: new SettingsSessions({ handoffFile: join(dataDir, 'settings-handoff.json') }), supervised, restart: () => { console.log('settings: restarting to apply the new configuration'); process.exit(75); }, pki: settingsPki, usb: () => (config.adb?.enabled === false ? null : { found: adbFound, ...(tunnel?.connected() ?? { phones: [] as string[], problem: '', waiting: [] }) }),
    gameTools: { pick: pickPath, scan: scanFolder },
    fpsSetup: {
      status: async () => ({ installed: !!presentMonPath(dataDir), allowed: await canReadFrames() }),
      install: async () => { await installPresentMon(dataDir); },
      allow: () => allowFrameReading(process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\${process.env.USERNAME ?? ''}` : (process.env.USERNAME ?? '')),
    },
    installAdb: async () => { const r = await installAdb(dataDir); await startUsb(); if (!adbFound) throw new Error('adb was installed but could not be started'); return r; },
    firewall: { state: () => firewallState(wifiCfg.port ?? 8766, process.execPath), allow: () => allowFirewall(wifiCfg.port ?? 8766, process.execPath) },
    updates: { version: build.version, configured: !!build.repo, check: () => checkForUpdate(build.version, build.repo), install: canSelfUpdate ? () => update() : undefined } },
  app: bundledApp,
  reports,
  stats: () => (pulse.asked(), { ...sampler.latest(), ...extras.latest(), ...feeds.latest(), ...devices.latest(), controls: controls.info }),
  panelDir: existsSync(join(panelDir, 'index.html')) ? panelDir : undefined,
  shortcuts: config.shortcuts ?? [],
  rules: config.rules ?? [],
  port: mainPort,
  allowedOrigins: (process.env.PHONEBOX_ALLOWED_ORIGINS ?? '').split(',').filter(Boolean),
  runner: shortcutLauncher(),
  shortcutIcons,
});

const port = await agent.listen();
void shortcutIcons.load(config.shortcuts ?? []);
console.log(`Phone Deck ${build.version} agent on http://127.0.0.1:${port}`);
console.log(`admin key file: ${join(dataDir, 'admin.key')}`);
console.log(existsSync(join(panelDir, 'index.html'))
  ? `panel: open http://127.0.0.1:${port}/   settings: run scripts\\settings.cmd`
  : `panel not built (expected ${panelDir}); run "npm run build" in panel/`);

if (wifi) {
  try {
    const wp = await agent.listenWifi();
    const urls = wifi.hosts.ips.filter((i) => i !== '127.0.0.1').map((i) => `https://${i}:${wp}/`);
    console.log(`wifi: listening on ${wifi.bind}:${wp} (client certificate required); phone URL: ${urls.join('  ') || '(no LAN address found)'}`);
    console.log(`wifi: ${wifi.pki.listDevices().length} phone(s) enrolled`);
  } catch (e) {
    console.log(`wifi: could not start: ${(e as Error).message}`);
  }
}

/** The phone app that came with this copy of Phone Deck (app\PhoneDeck.apk and its version.json), when there is one. */
function bundledApp(): { apk: string; code: number; name: string } | null {
  const dir = join(import.meta.dirname, '..', '..', 'app');
  try {
    const v = JSON.parse(readFileSync(join(dir, 'version.json'), 'utf8')) as { code?: unknown; name?: unknown };
    const apk = join(dir, 'PhoneDeck.apk');
    if (!existsSync(apk) || !Number.isInteger(v.code) || (v.code as number) < 1 || typeof v.name !== 'string') return null;
    return { apk, code: v.code as number, name: v.name.slice(0, 40) };
  } catch { return null; }
}

// Phone tunnel: plug the phone in and it just works (adb reverse for this one port, nothing else).
// Started again by the Settings page after it fetches adb, so no restart is needed.
async function startUsb(): Promise<void> {
  const adbCfg = config.adb ?? {};
  if (adbCfg.enabled === false || tunnel) return;
  const adb = await resolveAdb(adbCandidates(process.env, adbCfg.path, dataDir));
  adbFound = !!adb;
  if (!adb) {
    console.log('adb not found, so the phone tunnel is off. Get it from the Settings page (Phone, Connection options).');
    return;
  }
  try {
    tunnel = new AdbTunnel({
      adb,
      port,
      serial: adbCfg.serial,
      openOnConnect: adbCfg.openOnConnect,
      fullscreen: adbCfg.fullscreen,
      browser: adbCfg.browser,
      look: lookAtUsb,
      app: bundledApp(),
      slowExec,
      log: (m) => console.log(m),
      pairCode: (serial) => agent.pairCode(`Phone ${serial.slice(0, 12)}`),
    });
    tunnel.start();
    console.log(`adb: watching for phones (${adb})`);
  } catch (e) {
    console.log(`adb tunnel disabled: ${(e as Error).message}`);
  }
}
await startUsb();
