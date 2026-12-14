import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createAgent, type Agent } from '../src/server.ts';

describe('the phone app served to phones', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pd-app-'));
  const apk = join(dir, 'PhoneDeck.apk');
  writeFileSync(apk, 'apk bytes');
  let agent: Agent, base = '', device = '';
  before(async () => {
    agent = createAgent({ dataDir: dir, maxAuthFailures: 1000, shortcuts: [], app: () => ({ apk, code: 6, name: '1.0.0-test' }) });
    base = `http://127.0.0.1:${await agent.listen()}`;
    device = agent.credentials.create('device', 'phone').secret;
  });
  after(async () => { await agent.close(); rmSync(dir, { recursive: true, force: true }); });

  it('says which app it has and sends it, only with a key', async () => {
    const auth = { authorization: `Bearer ${device}` };
    assert.deepEqual(await (await fetch(`${base}/api/app`, { headers: auth })).json(), { code: 6, name: '1.0.0-test' });
    const res = await fetch(`${base}/api/app.apk`, { headers: auth });
    assert.equal(res.headers.get('content-length'), '9');
    assert.equal(await res.text(), 'apk bytes');
    for (const path of ['/api/app', '/api/app.apk']) assert.equal((await fetch(base + path)).status, 401);
  });
});
