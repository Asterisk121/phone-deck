import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanStack, Reports, scrub, type Send } from '../src/reports.ts';
// @ts-expect-error: the Worker is plain JavaScript
import { handle, harmless, parse } from '../../relay/worker.js';

const names = ['C:\\Users\\sam', 'sam-pc', 'samuel'];

describe('cleaning a report', () => {
  it('takes out names, paths, addresses, keys and typed text', () => {
    const cases: [string, string[]][] = [
      ["ENOENT: open 'C:\\Users\\sam\\Videos\\holiday.mp4'", ['sam\\', 'holiday']],
      ['cannot read C:\\Program Files\\Games\\x.exe on SAM-PC', ['Program Files', 'SAM-PC']],
      ['connect ECONNREFUSED 192.168.1.20:8766 from fe80::1c2d:3e4f:5a6b:7c8d', ['192.168', '1c2d']],
      ['mail samuel@example.com failed', ['samuel', 'example.com']],
      ['Bearer abcDEF123456 and key 3f9a1c7e5b2d4a6f8e0c1b3d5a7f9e2c', ['abcDEF', '3f9a1c']],
      ['pairing 4UaarZRPP2AvfQGIBWQz2g, phone 3ec5bd52', ['4Uaar', '3ec5bd52']],
      ['calendar https://calendar.google.com/ical/private-abc/basic.ics', ['google', 'private']],
      ['command "shutdown /r /t 0" failed', ['shutdown']],
    ];
    for (const [input, gone] of cases) for (const part of gone) assert.ok(!scrub(input, names).includes(part), `${part} is left in: ${scrub(input, names)}`);
  });
  it('keeps what helps find the bug', () => {
    for (const name of ['java.lang.IllegalStateException', 'IllegalArgumentException', 'ERR_HTTP_HEADERS_SENT', 'ERR_UNHANDLED_REJECTION', 'getExternalStorageDirectory']) assert.equal(scrub(name, names), name);
    assert.equal(scrub('code qZkvWmTxRpLnBsHdGfJcYw here', names), 'code <secret> here');
    assert.equal(scrub('froze after C:\\Users\\bo\\a.txt, then stopped', names), 'froze after <path>, then stopped');
    assert.equal(scrub('open C:\\Videos\\My Summer Trip.mp4 failed', names), 'open <path> failed');
    assert.equal(scrub("Cannot read properties of undefined (reading 'layout')", names), "Cannot read properties of undefined (reading 'layout')");
    assert.equal(cleanStack('Error: x\n    at place (file:///C:/Users/sam/app/agent/src/catalog.ts:12:5)\n    at C:\\Users\\sam\\x.ts:3:1', names), 'at place (catalog.ts:12)\nat (x.ts:3)');
  });
});

describe('sending reports', () => {
  const setup = (answer = true) => {
    const dir = mkdtempSync(join(tmpdir(), 'pd-rep-')), posted: string[] = [];
    const send: Send = async (_u, init) => { posted.push(init.body); return { ok: answer }; };
    return { dir, posted, reports: new Reports({ dir, url: 'https://x.workers.dev/report', app: '1.0.0', names, send }) };
  };
  it('sends nothing until the owner says yes, and nothing after a no', async () => {
    const { dir, posted, reports } = setup();
    try {
      reports.add('error', 'pc', 'boom');
      await reports.flush();
      assert.equal(posted.length, 0);
      assert.equal(reports.view().auto, null);
      reports.setAuto(false);
      assert.equal(reports.view().waiting, 0);
      reports.add('error', 'pc', 'boom');
      await reports.flush();
      assert.equal(posted.length, 0);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it('sends each error once, at most ten a day, and keeps what failed', async () => {
    const { dir, posted, reports } = setup();
    try {
      reports.setAuto(true);
      for (let i = 0; i < 12; i++) reports.add('error', 'pc', `boom ${'x'.repeat(i + 1)}`);
      reports.add('error', 'pc', 'boom x');
      await reports.flush();
      assert.equal(posted.length, 10);
      assert.equal(reports.view().waiting, 2);
    } finally { rmSync(dir, { recursive: true, force: true }); }
    const down = setup(false);
    try {
      down.reports.setAuto(true);
      down.reports.add('crash', 'pc', 'boom');
      await down.reports.flush();
      assert.equal(down.reports.view().waiting, 1);
    } finally { rmSync(down.dir, { recursive: true, force: true }); }
  });
});

describe('the relay', () => {
  const report = { kind: 'error', where: 'pc', app: '1.0.0', os: 'Windows', message: 'boom @someone #12 ```', stack: 'at a (b.ts:1)' };
  const github = (existing: object[] = []) => {
    const made: { title: string; body: string }[] = [];
    const fetchFn = async (url: string, init: { method?: string; body?: string }) => {
      if (init.method === 'POST') { made.push(JSON.parse(init.body!)); return new Response('{}', { status: 201 }); }
      return new Response(JSON.stringify(existing));
    };
    return { made, fetchFn };
  };
  const post = (body: unknown) => new Request('https://x.workers.dev/report', { method: 'POST', body: JSON.stringify(body) });
  const env = { REPO: 'o/r', GITHUB_TOKEN: 't' };

  it('files a report with mentions, links and fences made harmless', async () => {
    const { made, fetchFn } = github();
    assert.equal((await handle(post(report), env, fetchFn)).status, 201);
    assert.ok(!/@someone|#12|```\n```\n```/.test(made[0]!.title + made[0]!.body));
    assert.equal(harmless('a ``` b'), "a ''' b");
  });
  it('does not file the same report twice, and refuses what is not a report or is over the limit', async () => {
    const first = github();
    await handle(post(report), env, first.fetchFn);
    const known = github([{ title: first.made[0]!.title }]);
    assert.equal((await handle(post(report), env, known.fetchFn)).status, 200);
    assert.equal(known.made.length, 0);
    assert.equal(parse({ ...report, kind: 'other' }), null);
    assert.equal((await handle(post({ nope: 1 }), env, github().fetchFn)).status, 400);
    assert.equal((await handle(post({ ...report, message: 'x'.repeat(20_000) }), env, github().fetchFn)).status, 400);
    assert.equal((await handle(post(report), { ...env, LIMIT: { limit: async () => ({ success: false }) } }, github().fetchFn)).status, 429);
  });
});
