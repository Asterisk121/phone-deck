// Verify the exact files expected by the installed updater. No credentials or network needed.
import { createHash, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { RELEASE_KEY } from '../agent/src/release-key.ts';

const root = resolve(import.meta.dirname, '..');
const dir = join(root, 'release');
const { version } = JSON.parse(readFileSync(join(root, 'agent/package.json'), 'utf8'));
const gradle = readFileSync(join(root, 'android/app/build.gradle.kts'), 'utf8');
const files = ['PhoneDeck-Setup-' + version + '.exe', 'PhoneDeck-' + version + '.apk'];

try {
  if (!/^[\w.-]+$/.test(version) || gradle.match(/versionName\s*=\s*"([^"]+)"/)?.[1] !== version) {
    throw new Error('The Windows and Android versions must match.');
  }
  const list = process.argv[2] === '--pending' ? 'SHA256SUMS.pending.txt' : 'SHA256SUMS.txt';
  const sums = readFileSync(join(dir, list));
  const signature = readFileSync(join(dir, list + '.sig'));
  if (!verify('sha256', sums, RELEASE_KEY, signature)) throw new Error('Invalid checksum signature.');
  const lines = sums.toString('utf8').trim().split(/\r?\n/);
  if (lines.length !== files.length) throw new Error('Expected a signed list of the installer and APK.');
  for (const name of files) {
    const hash = createHash('sha256').update(readFileSync(join(dir, name))).digest('hex');
    if (!lines.some(line => line === hash + '  ' + name || line === hash + ' *' + name)) {
      throw new Error('Missing or mismatched signed checksum for ' + name);
    }
  }
  console.log('Verified Phone Deck ' + version + ' update signature, installer and APK hashes.');
} catch (error) {
  console.error('Release ' + version + ' is not ready. ' + error.message);
  process.exitCode = 1;
}
