#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { isLocal, readHar, scan } from './engine.js';
import { regressionTest } from './regression.js';

const HELP = `trespass <owner.har> --target <url> --identities <file> [options]

  --other-har <file>   the other user's recording; pages in both are treated as shared
  --allow-writes       also test requests that change or delete data
  --i-have-permission  required for any target that is not on this machine
  --test-out <file>    write a regression test for the proven findings

Exit code: 0 clean, 1 findings, 2 could not run`;

const json = (f) => JSON.parse(readFileSync(f, 'utf8'));
const fill = (who) => ({ ...who, headers: Object.fromEntries(Object.entries(who.headers).map(([k, v]) => [k, v.replace(/\$\{(\w+)\}/g, (_, n) => {
  if (!process.env[n]) throw new Error(`Set the environment variable ${n}.`);
  return process.env[n];
})])) });

try {
  const { values: o, positionals: [har] } = parseArgs({ allowPositionals: true, options: {
    target: { type: 'string' }, identities: { type: 'string' }, 'other-har': { type: 'string' }, 'test-out': { type: 'string' },
    'allow-writes': { type: 'boolean' }, 'i-have-permission': { type: 'boolean' }, help: { type: 'boolean' } } });
  if (o.help) { console.log(HELP); process.exit(0); }
  if (!har || !o.target || !o.identities) throw new Error(HELP);
  if (!isLocal(o.target) && !o['i-have-permission']) throw new Error('That target is not on this machine. Only test systems you are authorised to test, then add --i-have-permission.');
  const ids = json(o.identities);
  const result = await scan({ target: o.target, requests: readHar(json(har)), otherRequests: o['other-har'] ? readHar(json(o['other-har'])) : [],
    owner: fill(ids.owner), other: fill(ids.other), allowWrites: o['allow-writes'] });
  for (const f of result.findings) {
    console.log(`\n${f.level.toUpperCase()}  ${f.request.method} ${f.request.path}`);
    console.log(`  ${f.why}`);
    if (f.lied) console.log(`  The server answered ${f.status}, but the change happened anyway.`);
  }
  for (const s of result.skipped) console.log(`\nNOT TESTED  ${s.request.method} ${s.request.path}: ${s.why}`);
  const n = (l) => result.findings.filter((f) => f.level === l).length;
  console.log(`\n${n('proven')} proven, ${n('suspected')} suspected. ${result.tested} recorded requests, ${result.sent} sent.`);
  if (o['test-out']) { writeFileSync(o['test-out'], regressionTest(result.findings, ids)); console.log(`Regression test: ${o['test-out']}`); }
  process.exitCode = result.findings.length ? 1 : 0;
} catch (e) { console.error(e.message); process.exitCode = 2; }
