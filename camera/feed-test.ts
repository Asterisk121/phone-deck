// Test only: serves one JPEG from disk on the camera pipe, as the agent would while a phone sends it. Ctrl-C ends it.
// node camera/feed-test.ts <picture.jpg>
import { readFileSync } from 'node:fs';
import { PhoneCameraHub } from '../agent/src/camera.ts';

const file = process.argv[2];
if (!file) { console.error('usage: node camera/feed-test.ts <picture.jpg>'); process.exit(2); }
const jpeg = readFileSync(file);
const hub = new PhoneCameraHub();
if (!await hub.listen()) { console.error('the camera pipe could not be opened (is the agent running with the phone camera on?)'); process.exit(1); }
console.log(`serving ${jpeg.length} bytes on the camera pipe`);
setInterval(() => hub.push(jpeg), 66);
