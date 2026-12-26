import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { aliceHar, bobHar, identities, startShop } from './shop.js';

const shop = await startShop({ fixed: process.argv.includes('--fixed') });
const dir = mkdtempSync(join(tmpdir(), 'trespass-'));
const save = (n, o) => { const f = join(dir, n); writeFileSync(f, JSON.stringify(o)); return f; };
const child = spawn(process.execPath, [new URL('../src/cli.js', import.meta.url).pathname, save('alice.har', aliceHar), '--other-har', save('bob.har', bobHar),
  '--identities', save('identities.json', identities), '--target', shop.url, '--allow-writes', '--test-out', join(dir, 'access.generated.test.mjs')],
{ stdio: 'inherit', env: { ...process.env, ALICE_TOKEN: 'alice-token', BOB_TOKEN: 'bob-token' } });
child.on('exit', () => shop.close());
