import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { adbCandidates, realExec, resolveAdb } from './adb.ts';
import { detectHosts, WifiPki } from './wifi.ts';

/**
 * Wi-Fi mode administration. Run from the agent folder:
 *   npm.cmd run wifi -- init | status | add "<name>" [--push] [--serial S] | list | revoke <id> | clean
 * Everything happens locally on the PC; the CA key never leaves the data folder and no network
 * endpoint can create or revoke devices.
 */

const dataDir = process.env.PHONEBOX_DATA ?? join(homedir(), '.phonebox-safe');
const pki = new WifiPki(join(dataDir, 'wifi'));
const outDir = join(pki.dir, 'out');

const args = process.argv.slice(2);
const cmd = args[0] ?? 'help';
const flag = (name: string) => args.includes(`--${name}`);
const option = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };

function wifiPort(): number {
  try {
    const cfg = JSON.parse(readFileSync(join(dataDir, 'config.json'), 'utf8'));
    return Number(cfg?.wifi?.port ?? 8766);
  } catch { return 8766; }
}
function wifiEnabled(): boolean {
  try { return JSON.parse(readFileSync(join(dataDir, 'config.json'), 'utf8'))?.wifi?.enabled === true; } catch { return false; }
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'phone';
const when = (iso: string) => iso.slice(0, 10);

function say(...lines: string[]) { console.log(lines.join('\n')); }

function firewallHint(port: number) {
  say(
    '',
    'Windows Firewall: the first time the agent listens on Wi-Fi, Windows may ask whether to allow it.',
    'Allow it on PRIVATE networks only. Or add the rule yourself, in an administrator PowerShell:',
    `  New-NetFirewallRule -DisplayName "PhoneBox Safe Wi-Fi" -Direction Inbound -Protocol TCP -LocalPort ${port} -Profile Private -Action Allow -Program "${process.execPath}"`,
  );
}

async function adbFor(serial?: string): Promise<{ adb: string; serial: string }> {
  const adb = await resolveAdb(adbCandidates(process.env));
  if (!adb) throw new Error('adb was not found. Install Android platform-tools, or copy the files to the phone another way.');
  const out = await realExec(adb, ['devices']);
  const found = out.split(/\r?\n/).map((l) => l.trim().split(/\s+/)).filter((p) => p[1] === 'device').map((p) => p[0]!);
  const pick = serial ?? (found.length === 1 ? found[0] : undefined);
  if (!pick || !found.includes(pick)) {
    throw new Error(found.length ? `Several phones are connected; choose one with --serial (${found.join(', ')}).` : 'No authorized phone is connected over USB.');
  }
  if (!/^[A-Za-z0-9._:-]{1,64}$/.test(pick)) throw new Error('unexpected device serial');
  return { adb, serial: pick };
}

async function main() {
  switch (cmd) {
    case 'init': {
      const created = pki.initCa();
      const hosts = detectHosts();
      const { renewed } = pki.ensureServerCert(hosts);
      const port = wifiPort();
      say(
        created ? 'Created the private CA for this PC.' : 'The CA already exists; it was kept.',
        renewed ? 'Issued the server certificate.' : 'The server certificate is already up to date.',
        '',
        `  CA fingerprint : ${pki.caFingerprint()}`,
        `  CA expires     : ${when(new Date(pki.caNotAfter()).toISOString())}`,
        `  Addresses      : ${hosts.ips.filter((i) => i !== '127.0.0.1').join(', ') || '(none found: connect to your Wi-Fi first)'}`,
        '',
        'Next:',
        `  1. In ${join(dataDir, 'config.json')} add:   "wifi": { "enabled": true }   (port ${port})`,
        '  2. Enrol a phone:   npm.cmd run wifi -- add "my phone" --push',
        '  3. Restart the agent:   scripts\\autostart.cmd stop   then   scripts\\autostart.cmd start',
      );
      firewallHint(port);
      break;
    }

    case 'add': {
      const name = args[1];
      if (!name || name.startsWith('--')) throw new Error('usage: add "<phone name>" [--push] [--serial SERIAL]');
      if (!pki.hasCa()) throw new Error('run "init" first');
      const { device, p12, password, caPem } = pki.issueClient(name);
      mkdirSync(outDir, { recursive: true });
      const p12Name = `phonebox-${slug(name)}-${device.id.slice(0, 4)}.p12`;
      const caName = 'phonebox-ca.crt';
      writeFileSync(join(outDir, p12Name), p12, { mode: 0o600 });
      writeFileSync(join(outDir, caName), caPem);
      say(
        `Enrolled "${device.name}" (id ${device.id}, valid until ${when(device.notAfter)}).`,
        '',
        `  Certificate password (shown once): ${password}`,
        `  Files: ${outDir}`,
        `    ${caName}   - the CA the phone must trust`,
        `    ${p12Name}  - the phone's private identity (keep it private)`,
      );
      if (flag('push')) {
        const { adb, serial } = await adbFor(option('serial'));
        for (const f of [caName, p12Name]) await realExec(adb, ['-s', serial, 'push', join(outDir, f), `/sdcard/Download/${f}`]);
        say('', `Copied both files to the Download folder of phone ${serial}.`);
      } else {
        say('', 'Copy both files to the phone (for example with --push over USB).');
      }
      say(
        '',
        'On the phone (menu names vary by brand; searching Settings for "certificate" helps):',
        '  Settings > Security > Encryption & credentials > Install a certificate',
        `  1. CA certificate  -> pick ${caName}   (Android will warn you; that is expected)`,
        `  2. VPN & app user certificate -> pick ${p12Name}, enter the password above, name it anything`,
        '  A screen lock is required for installing certificates.',
        '',
        `Then open  https://<this PC's address>:${wifiPort()}/  in Chrome and choose the certificate when asked.`,
        'When done, delete the files:   npm.cmd run wifi -- clean',
      );
      break;
    }

    case 'list': {
      const list = pki.listDevices();
      if (!list.length) { say('No phones are enrolled.'); break; }
      for (const d of list) say(`${d.id}  ${d.name.padEnd(20)}  enrolled ${when(d.createdAt)}  expires ${when(d.notAfter)}`);
      break;
    }

    case 'revoke': {
      const id = args[1];
      if (!id) throw new Error('usage: revoke <id>   (see "list")');
      say(pki.revoke(id) ? `Revoked ${id}. That phone is refused immediately; no restart needed.` : `No enrolled phone has id ${id}.`);
      break;
    }

    case 'clean': {
      const names = existsSync(outDir) ? readdirSync(outDir).filter((f) => /^phonebox-[a-z0-9.-]+\.(p12|crt)$/.test(f)) : [];
      for (const f of names) rmSync(join(outDir, f), { force: true });
      say(`Deleted ${names.length} file(s) from ${outDir}.`);
      try {
        const { adb, serial } = await adbFor(option('serial'));
        // Look at what is actually on the phone, so leftovers are removed even after the PC copies are gone.
        const listing = await realExec(adb, ['-s', serial, 'shell', 'ls', '/sdcard/Download/']);
        const onPhone = listing.split(/\r?\n/).map((l) => l.trim()).filter((f) => /^phonebox-[a-z0-9.-]+\.(p12|crt)$/.test(f));
        for (const f of onPhone) await realExec(adb, ['-s', serial, 'shell', 'rm', '-f', `/sdcard/Download/${f}`]);
        say(onPhone.length ? `Removed ${onPhone.length} file(s) from the Download folder of phone ${serial}.` : `No phonebox files were left on phone ${serial}.`);
      } catch (e) {
        say(`(Phone not cleaned: ${(e as Error).message}) Delete phonebox-*.p12 and phonebox-ca.crt from its Download folder yourself.`);
      }
      break;
    }

    case 'status': {
      const port = wifiPort();
      say(`Wi-Fi mode in config.json : ${wifiEnabled() ? 'enabled' : 'disabled (add "wifi": { "enabled": true })'}`, `Port                      : ${port}`);
      if (!pki.hasCa()) { say('CA                        : not created yet (run "init")'); break; }
      const hosts = detectHosts();
      const { x509 } = pki.ensureServerCert(hosts);
      say(
        `CA fingerprint            : ${pki.caFingerprint()}`,
        `Server certificate covers : ${(x509.subjectAltName ?? '').replace(/IP Address:/g, '').replace(/DNS:/g, '')}`,
        `Server certificate expires: ${when(new Date(x509.validTo).toISOString())}`,
        `Enrolled phones           : ${pki.listDevices().length}`,
        `Open on the phone         : ${hosts.ips.filter((i) => i !== '127.0.0.1').map((i) => `https://${i}:${port}/`).join('  ') || '(no LAN address found)'}`,
      );
      firewallHint(port);
      break;
    }

    default:
      say(
        'phonebox-safe Wi-Fi mode',
        '  init                      create the private CA and the server certificate',
        '  status                    show what is set up and the addresses to open on the phone',
        '  add "<name>" [--push]     enrol a phone (--push copies the files to it over USB)',
        '  list                      show enrolled phones',
        '  revoke <id>               refuse a phone immediately',
        '  clean                     delete the exported files from the PC and the phone',
      );
  }
}

main().catch((e) => {
  console.error(`Error: ${(e as Error).message}`);
  process.exitCode = 1;
});
