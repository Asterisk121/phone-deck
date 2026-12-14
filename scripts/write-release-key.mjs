// Writes the public key of a certificate into agent/src/release-key.ts. Used by make-update-key.ps1.
import { X509Certificate } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const [pem, out] = process.argv.slice(2);
const key = new X509Certificate(readFileSync(pem)).publicKey.export({ type: 'spki', format: 'pem' }).trim();
writeFileSync(out, `// The public half of the key that signs releases. Public by design; the private half stays on the owner's PC.\nexport const RELEASE_KEY = \`${key}\n\`;\n`);
