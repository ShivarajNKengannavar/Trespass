import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { aliceHar, bobHar, identities, startShop } from '../demo/shop.js';
import { createShop, shopFetch } from '../demo/shop-core.js';
import { changedFields, readHar, scan } from '../src/engine.js';
import { regressionTest } from '../src/regression.js';

const owner = { headers: { authorization: 'Bearer alice-token' }, private: ['alice@example.test'] };
const other = { headers: { authorization: 'Bearer bob-token' } };
const run = (url, extra) => scan({ target: url, requests: readHar(aliceHar), otherRequests: readHar(bobHar), owner, other, allowWrites: true, ...extra });
const names = (r) => r.findings.map((f) => `${f.level} ${f.request.method} ${f.request.path}`).sort();
const withShop = async (opts, fn) => { const s = await startShop(opts); try { return await fn(s.url); } finally { s.close(); } };
const exec = (args, env) => new Promise((ok) => {
  const e = { ...process.env, ...env }; delete e.NODE_TEST_CONTEXT;
  const p = spawn(process.execPath, args, { env: e }); let out = '';
  p.stdout.on('data', (d) => out += d); p.stderr.on('data', (d) => out += d); p.on('exit', (code) => ok({ code, out }));
});

test('finds every planted bug and none of the decoys', () => withShop({}, async (url) => {
  const r = await run(url);
  assert.deepEqual(names(r), [
    'proven DELETE /api/cards/21', 'proven GET /api/invoices/501', 'proven GET /api/orders/101',
    'proven PATCH /api/addresses/11', 'suspected GET /api/messages/31', 'proven POST /api/orders/101/cancel'].sort());
  assert.equal(r.findings.find((f) => f.request.path.endsWith('cancel')).lied, true);
}));

test('reports nothing once the shop is fixed', () => withShop({ fixed: true }, async (url) => assert.deepEqual(names(await run(url)), [])));

test('sends no writes unless allowed', () => withShop({}, async (url) => {
  const r = await run(url, { allowWrites: false });
  assert.ok(r.findings.every((f) => f.kind === 'read'));
  assert.equal(r.skipped.length, 4);
  const card = await fetch(`${url}/api/cards/21`, { headers: owner.headers });
  assert.equal(card.status, 200);
}));

test('puts an edited value back', () => withShop({}, async (url) => {
  await run(url);
  assert.equal((await (await fetch(`${url}/api/addresses/11`, { headers: owner.headers })).json()).city, 'Pune');
}));

test('the generated test fails on the bug and passes on the fix', async () => {
  const found = await withShop({}, run);
  const src = regressionTest(found.findings, identities);
  assert.ok(!src.includes('alice-token') && !src.includes('recorded-secret'));
  const file = join(mkdtempSync(join(tmpdir(), 'trespass-')), 'a.test.mjs');
  writeFileSync(file, src);
  for (const [fixed, code] of [[false, 1], [true, 0]]) await withShop({ fixed }, async (url) => {
    const r = await exec(['--test', file], { TARGET: url, ALICE_TOKEN: 'alice-token', BOB_TOKEN: 'bob-token' });
    assert.equal(r.code, code, r.out);
  });
});

test('recorded logins and other hosts are dropped', () => {
  const extra = structuredClone(aliceHar);
  extra.log.entries.push({ request: { method: 'POST', url: 'https://pay.example.test/charge/1', headers: [] } });
  const r = readHar(extra);
  assert.ok(!JSON.stringify(r).includes('recorded-secret'));
  assert.ok(!r.some((q) => q.path.includes('charge')));
});

test('fields that change by themselves are ignored', () => assert.deepEqual(changedFields({ t: 1, a: 1 }, { t: 2, a: 1 }, { t: 3, a: 2 }), ['a']));

test('refuses a remote target without permission', async () => {
  const r = await exec(['src/cli.js', 'x.har', '--target', 'https://example.com', '--identities', 'x.json']);
  assert.equal(r.code, 2); assert.match(r.out, /authorised/);
});

test('the web demo, with no network, finds exactly what the real server run finds', async () => {
  for (const fixed of [false, true]) {
    const real = await withShop({ fixed }, (url) => run(url));
    const outcomes = [];
    const web = await run('http://shop.example.test', { fetch: shopFetch(createShop({ fixed })), onStep: (e) => { if (e.type === 'verdict') outcomes.push(e.outcome); } });
    assert.deepEqual(names(web), names(real));
    assert.equal(web.sent, real.sent);
    assert.equal(outcomes.length, 16);
  }
});
