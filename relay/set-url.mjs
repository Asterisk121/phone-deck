// Writes the relay's address into agent/package.json, keeping the rest of the file as it is.
import { readFileSync, writeFileSync } from 'node:fs';

const [file, url] = process.argv.slice(2);
const text = readFileSync(file, 'utf8');
if (!/"reports": "[^"]*"/.test(text)) throw new Error('no "reports" field in ' + file);
writeFileSync(file, text.replace(/"reports": "[^"]*"/, `"reports": ${JSON.stringify(url)}`));
