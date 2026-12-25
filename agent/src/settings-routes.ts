import type { IncomingMessage, Server } from 'node:http';
import type { Server as HttpsServer } from 'node:https';
import { dirname } from 'node:path';
import type { AuditLog } from './audit.ts';
import type { Principal } from './auth.ts';
import { describeChanges, type AppConfig } from './config.ts';
import { hasAntiCheat } from './games.ts';
import { HttpError, readJson } from './http.ts';
import type { FetchFn } from './online.ts';
import type { AgentOptions } from './server.ts';
import { listAllApps, searchPlaces, wifiEnrol, wifiSetup } from './settings-helpers.ts';
import { lanAddresses } from './wifi.ts';

interface SettingsContext {
  opts: AgentOptions;
  audit: AuditLog;
  server: Server;
  readonly wifiServer: HttpsServer | undefined;
  readonly lastPhone: { at: number; via: 'usb' | 'wifi' } | null;
  invalidateLayout(): void;
  newPairCode(name: string): string;
  newWifiCode(name: string): string;
}

/** The server checks the admin role and loopback transport before dispatching here. */
export function createSettingsRoute(ctx: SettingsContext) {
  const { opts, audit, server, newPairCode, newWifiCode } = ctx;
  let picking = false;
  let adbInstalling = false;

  /** Validates, shows what would change, and (only when asked and confirmed) writes config.json. */
  function applyConfig(p: Principal, next: AppConfig, body: Record<string, unknown>): [number, unknown] {
    const S = opts.settings!;
    const cur = S.store.load().config;
    const changes = describeChanges(cur, next);
    if (!changes.length) return [200, { ok: true, unchanged: true, changes: [] }];
    // dryRun: show what WOULD change (used to review a restore) without writing anything
    if (body.dryRun === true) return [200, { dryRun: true, changes, dangerous: changes.some((c) => c.danger) }];
    if (changes.some((c) => c.danger) && body.confirmDangerous !== true) return [409, { needsConfirm: true, changes }];
    const { backup } = S.store.save(next);
    ctx.invalidateLayout();
    audit.record(p.id, 'config.changed', changes.map((c) => `${c.area}: ${c.text}`).join(' | ').slice(0, 1500));
    const restarting = body.restart === true && S.supervised;
    if (restarting) {
      S.sessions.saveHandoff(); // so the page is not signed out by the restart it asked for
      setTimeout(S.restart, 400);
    }
    return [200, { ok: true, changes, backup, restarting, supervised: S.supervised }];
  }

  return async function settingsRoute(req: IncomingMessage, p: Principal, m: string, path: string): Promise<[number, unknown]> {
    const S = opts.settings!;
    const { wifiServer, lastPhone } = ctx;
    const BIG = 256 * 1024;
    if (m === 'POST' && path === '/api/settings/session') {
      audit.record(p.id, 'settings.code', 'one-time sign-in code issued');
      return [200, S.sessions.issueCode()];
    }
    if (m === 'GET' && path === '/api/settings') {
      const l = S.store.load();
      return [200, { config: l.config, errors: l.errors, warnings: l.warnings, existed: l.existed, supervised: S.supervised, path: S.store.path, backups: S.store.backups() }];
    }
    if (m === 'POST' && path === '/api/settings/validate') {
      const body = await readJson(req, BIG);
      const v = S.store.validate(body.config);
      const changes = v.errors.length ? [] : describeChanges(S.store.load().config, v.config);
      return [200, { errors: v.errors, warnings: v.warnings, changes, dangerous: changes.some((c) => c.danger) }];
    }
    if (m === 'POST' && path === '/api/settings/save') {
      const body = await readJson(req, BIG);
      const v = S.store.validate(body.config);
      if (v.errors.length) return [400, { errors: v.errors }];
      return applyConfig(p, v.config, body);
    }
    if (m === 'POST' && path === '/api/settings/restore') {
      const body = await readJson(req);
      const b = typeof body.name === 'string' ? S.store.readBackup(body.name) : null;
      if (!b) throw new HttpError(404, 'no such backup');
      if (b.errors.length) return [400, { errors: b.errors }];
      return applyConfig(p, b.config, body);
    }
    if (m === 'GET' && path === '/api/settings/addresses') {
      // where a phone opens the panel: over the USB tunnel, and over the network when Wi-Fi mode is listening
      const main = server.address();
      const usbPort = typeof main === 'object' && main ? main.port : opts.port;
      const lan = wifiServer?.listening ? wifiServer.address() : null;
      const wifiPort = typeof lan === 'object' && lan ? lan.port : null;
      const bind = opts.wifi?.bind ?? '0.0.0.0';
      const live = lanAddresses().filter((x) => bind === '0.0.0.0' || x.ip === bind);
      const served = opts.wifi?.hosts.ips ?? [];
      return [200, {
        usb: { url: `http://127.0.0.1:${usbPort}/` },
        wifi: {
          on: wifiPort !== null,
          enrolled: S.pki?.listDevices().length ?? 0,
          // SHA-256 of this PC's Phone Deck CA (lowercase hex): the Android app trusts only this CA on Wi-Fi
          ca: S.pki?.hasCa() ? S.pki.caFingerprint().replace(/:/g, '').toLowerCase() : null,
          addresses: wifiPort === null ? [] : live.filter((x) => served.includes(x.ip)).map((x) => ({ name: x.name, url: `https://${x.ip}:${wifiPort}/` })),
          // the PC got a new address since the agent started: its certificate does not cover it until a restart
          restartNeeded: wifiPort !== null && live.some((x) => !served.includes(x.ip)),
        },
      }];
    }
    if (m === 'GET' && path === '/api/settings/wifi/devices') {
      return [200, { devices: (S.pki?.listDevices() ?? []).map(({ id, name, createdAt, notAfter }) => ({ id, name, createdAt, notAfter })), available: !!S.pki?.hasCa() }];
    }
    if (m === 'GET' && path === '/api/settings/status') {
      return [200, {
        phone: lastPhone ? { secondsAgo: Math.round((Date.now() - lastPhone.at) / 1000), via: lastPhone.via } : null,
        usb: S.usb?.() ?? null,
        wifi: { setUp: !!S.pki?.hasCa(), listening: !!wifiServer?.listening, enrolled: S.pki?.listDevices().length ?? 0 },
      }];
    }
    if (m === 'GET' && path === '/api/settings/apps') {
      return [200, { apps: await (S.apps ?? listAllApps)() }];
    }
    if (m === 'GET' && path === '/api/settings/places') {
      const q = new URL(req.url ?? '/', 'http://localhost').searchParams.get('q') ?? '';
      try {
        return [200, { places: await searchPlaces(S.fetchFn ?? (fetch as FetchFn), q) }];
      } catch {
        throw new HttpError(502, 'the place search did not answer');
      }
    }
    if (m === 'GET' && path === '/api/settings/about') {
      return [200, { version: S.updates?.version ?? '', updates: !!S.updates?.configured, install: !!S.updates?.install }];
    }
    if (m === 'POST' && path === '/api/settings/updates') {
      if (!S.updates) throw new HttpError(404, 'not available');
      try {
        return [200, await S.updates.check()];
      } catch {
        throw new HttpError(502, 'the release page did not answer');
      }
    }
    if (m === 'GET' && path === '/api/settings/displays') return [200, { displays: opts.displays ? await opts.displays() : [], driver: opts.driver ? await opts.driver.state() : null }];
    if (m === 'POST' && path === '/api/settings/displays/install') {
      if (!opts.driver || !(await opts.driver.state()).canInstall) throw new HttpError(404, 'there is nothing to install');
      const { result, code } = await opts.driver.install();
      audit.record(p.id, 'displays.driver', result === 'failed' ? `failed ${code}` : result);
      // so a failure on someone else's PC is not invisible (sent only if they allow reports)
      if (result === 'failed' || result === 'unsigned' || result === 'damaged') opts.reports?.add('error', 'pc', `virtual display driver install: ${result}, code ${code}`);
      return [200, { result, driver: await opts.driver.state() }];
    }
    if (m === 'GET' && path === '/api/settings/mic') return [200, { cable: opts.mic ? await opts.mic.available() : await (opts.cableFound?.() ?? false) }];
    if (m === 'POST' && path === '/api/settings/mic/install') {
      if (!opts.cableInstall) throw new HttpError(404, 'there is nothing to install');
      const { result, code } = await opts.cableInstall();
      audit.record(p.id, 'cable.install', result === 'failed' ? `failed ${code}` : result);
      if (result !== 'opened' && result !== 'declined') opts.reports?.add('error', 'pc', `VB-CABLE install: ${result}, code ${code}`);
      return [200, { result }];
    }
    if (m === 'GET' && path === '/api/settings/phonecam') {
      if (!opts.phoneCam) return [200, { supported: false, packaged: false, installed: false, current: false, running: false }];
      return [200, await opts.phoneCam.state()];
    }
    if (m === 'POST' && (path === '/api/settings/phonecam/install' || path === '/api/settings/phonecam/remove')) {
      if (!opts.phoneCam) throw new HttpError(404, 'there is nothing to install');
      const removing = path.endsWith('/remove');
      const { result, code } = await (removing ? opts.phoneCam.remove() : opts.phoneCam.install());
      audit.record(p.id, removing ? 'phonecam.remove' : 'phonecam.install', result === 'failed' ? `failed ${code}` : result);
      if (result === 'failed' || result === 'damaged') opts.reports?.add('error', 'pc', `phone camera ${removing ? 'removal' : 'install'}: ${result}, code ${code}`);
      return [200, { result, state: await opts.phoneCam.state() }];
    }
    if (m === 'POST' && path === '/api/settings/camera/open') {
      if (!opts.openCameraSettings) throw new HttpError(404, 'there is nothing to open');
      const opened = await opts.openCameraSettings();
      audit.record(p.id, 'camera.open', opened ? 'opened' : 'failed');
      return [200, { opened }];
    }
    if (m === 'GET' && path === '/api/settings/ffmpeg') return [200, { found: opts.ffmpegFound ? opts.ffmpegFound() : true }];
    if (m === 'POST' && path === '/api/settings/ffmpeg/install') {
      if (!opts.ffmpegInstall) throw new HttpError(404, 'there is nothing to install');
      const { result, code } = await opts.ffmpegInstall();
      audit.record(p.id, 'ffmpeg.install', result === 'failed' ? `failed ${code}` : result);
      if (result === 'failed' || result === 'no-winget') opts.reports?.add('error', 'pc', `ffmpeg install: ${result}, code ${code}`);
      return [200, { result, found: opts.ffmpegFound ? opts.ffmpegFound() : true }];
    }
    if (path === '/api/settings/reports') {
      const R = opts.reports;
      if (!R) throw new HttpError(404, 'not available');
      if (m === 'GET') return [200, R.view()];
      if (m === 'POST') {
        const body = await readJson(req, 1024);
        if (typeof body.auto !== 'boolean') throw new HttpError(400, 'bad request');
        R.setAuto(body.auto);
        audit.record(p.id, 'reports.auto', body.auto ? 'on' : 'off');
        return [200, R.view()];
      }
    }
    if (m === 'POST' && path === '/api/settings/feedback') {
      const R = opts.reports;
      if (!R) throw new HttpError(404, 'not available');
      const body = await readJson(req, 16 * 1024);
      const text = typeof body.text === 'string' ? body.text.trim().slice(0, 2000) : '';
      if (!text || (body.kind !== 'bug' && body.kind !== 'idea')) throw new HttpError(400, 'write something first');
      // the owner's own words are cleaned too, and shown back before anything is sent
      const report = R.make(body.kind, 'pc', text);
      if (body.preview === true) return [200, { report }];
      if (!(await R.feedback(report))) throw new HttpError(502, 'it could not be sent, try again later');
      audit.record(p.id, 'reports.feedback', body.kind);
      return [200, { report }];
    }
    if (m === 'POST' && path === '/api/settings/updates/install') {
      if (!S.updates?.install) throw new HttpError(404, 'only an installed copy can update itself');
      try {
        return [200, await S.updates.install()];
      } catch (e) {
        throw new HttpError(502, (e as Error).message);
      }
    }
    if (m === 'POST' && path === '/api/settings/pair-code') {
      // for the Android app's QR scanner: the USB address plus a one-time code (the code only works over the tunnel)
      const body = await readJson(req);
      const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().replace(/[\u0000-\u001f]/g, '') : 'Phone Deck app';
      const code = newPairCode(name);
      audit.record(p.id, 'pair.code', `QR pairing code for ${name.slice(0, 40)}`);
      const a = server.address();
      return [200, { code, url: `http://127.0.0.1:${typeof a === 'object' && a ? a.port : opts.port ?? 8765}/`, expiresIn: 300 }];
    }
    if (m === 'POST' && path === '/api/settings/wifi/app-code') {
      // for the Android app: a one-time code it swaps over the USB cable for its own Wi-Fi certificate
      if (!S.pki?.hasCa()) throw new HttpError(409, 'set up Wi-Fi first');
      const body = await readJson(req);
      const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().replace(/[\u0000-\u001f]/g, '') : 'Phone Deck app';
      const code = newWifiCode(name);
      audit.record(p.id, 'wifi.app.code', `Wi-Fi code for the Phone Deck app on ${name.slice(0, 40)}`);
      return [200, { code, expiresIn: 300 }];
    }
    if (m === 'POST' && path === '/api/settings/games/pick') {
      if (!S.gameTools) throw new HttpError(404, 'not available');
      if (picking) throw new HttpError(409, 'a window is already open on this PC');
      const body = await readJson(req);
      const kind = body.kind === 'folder' ? 'folder' : 'program';
      picking = true;
      try {
        const chosen = await S.gameTools.pick(kind);
        return [200, { path: chosen, ...(chosen && kind === 'folder' ? { games: S.gameTools.scan(chosen) } : {}) }];
      } catch (e) { throw new HttpError(502, (e as Error).message); } finally { picking = false; }
    }
    if (path === '/api/settings/games' || path === '/api/settings/games/history') {
      if (!opts.steam || !opts.games) throw new HttpError(404, 'turn on Steam games, then save');
      if (m === 'DELETE' && path === '/api/settings/games/history') {
        opts.games.history.clear();
        audit.record(p.id, 'games.history.clear', 'cleared the play history');
        return [200, { ok: true }];
      }
      if (m === 'GET' && path === '/api/settings/games') {
        const st = await opts.steam.state(500);
        return [200, { games: st.games.filter((g) => g.installed).map((g) => { const t = opts.steam!.target(g.id); return { id: g.id, name: g.name, antiCheat: hasAntiCheat(g.id, t?.exact ? dirname(t.path) : t?.path) }; }) }];
      }
    }
    if (path === '/api/settings/fps' || path === '/api/settings/fps/install' || path === '/api/settings/fps/allow') {
      if (!S.fpsSetup) throw new HttpError(404, 'not available');
      if (m === 'GET' && path === '/api/settings/fps') return [200, await S.fpsSetup.status()];
      if (m === 'POST' && path === '/api/settings/fps/install') {
        try { await S.fpsSetup.install(); } catch (e) { throw new HttpError(502, (e as Error).message); }
        audit.record(p.id, 'fps.install', 'downloaded Intel PresentMon (checked against its expected SHA-256)');
        return [200, await S.fpsSetup.status()];
      }
      if (m === 'POST' && path === '/api/settings/fps/allow') {
        try { await S.fpsSetup.allow(); } catch (e) { throw new HttpError(502, (e as Error).message); }
        audit.record(p.id, 'fps.allow', 'added this account to Performance Log Users (takes effect after signing in again)');
        return [200, await S.fpsSetup.status()];
      }
    }
    if (m === 'POST' && path === '/api/settings/usb/install') {
      if (!S.installAdb) throw new HttpError(404, 'not available');
      if (adbInstalling) throw new HttpError(409, 'already getting the USB tool');
      adbInstalling = true;
      try {
        const r = await S.installAdb();
        audit.record(p.id, 'usb.adb-installed', r.via === 'winget' ? 'Android platform-tools from winget' : 'Android platform-tools downloaded from Google');
        return [200, r];
      } catch (e) {
        audit.record(p.id, 'usb.adb-failed', (e as Error).message.slice(0, 200));
        throw new HttpError(502, (e as Error).message);
      } finally { adbInstalling = false; }
    }
    if (m === 'GET' && path === '/api/settings/wifi/firewall') {
      return [200, { state: S.firewall ? await S.firewall.state() : 'unknown' }];
    }
    if (m === 'POST' && path === '/api/settings/wifi/firewall') {
      if (!S.firewall) throw new HttpError(404, 'not available');
      try {
        await S.firewall.allow();
      } catch (e) {
        throw new HttpError(502, (e as Error).message);
      }
      const state = await S.firewall.state();
      audit.record(p.id, 'wifi.firewall', state === 'allowed' ? 'allowed the Wi-Fi port on private networks' : 'tried to allow the Wi-Fi port');
      return [200, { state }];
    }
    if (m === 'POST' && path === '/api/settings/wifi/setup') {
      if (!S.pki) throw new HttpError(404, 'not available');
      const r = wifiSetup(S.pki);
      audit.record(p.id, 'wifi.setup', r.created ? 'created the Wi-Fi certificate authority' : 'checked the Wi-Fi certificates');
      return [200, r];
    }
    if (m === 'POST' && path === '/api/settings/wifi/devices') {
      if (!S.pki?.hasCa()) throw new HttpError(409, 'set up Wi-Fi first');
      const body = await readJson(req);
      const name = typeof body.name === 'string' ? body.name : 'phone';
      const r = await wifiEnrol(S.pki, name, body.push === true);
      audit.record(p.id, 'wifi.enrolled', `${r.device.name} (${r.device.id})${r.pushed ? ', files copied over USB' : ''}`);
      return [201, r];
    }
    if (m === 'DELETE' && path.startsWith('/api/settings/wifi/devices/')) {
      if (!S.pki) throw new HttpError(404, 'Wi-Fi mode is not set up');
      const id = path.slice('/api/settings/wifi/devices/'.length);
      if (!S.pki.revoke(id)) throw new HttpError(404, 'no such phone');
      audit.record(p.id, 'wifi.revoked', id);
      return [200, { ok: true }];
    }
    throw new HttpError(404, 'not found');
  };
}
