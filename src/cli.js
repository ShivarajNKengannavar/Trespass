#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { isLocal, readHar, scan } from './engine.js';
import { checkInScope } from './scope.js';
import { bountyReports } from './bounty.js';
import { regressionTest } from './regression.js';
import { report } from './report.js';

const HELP = `trespass <owner.har> --target <url> --identities <file> [options]

  --other-har <file>   the other user's recording; pages in both are treated as shared
  --scope <file>       a bug bounty program's scope file; the target must be listed in it
  --allow-writes       also test requests that change or delete data
  --i-have-permission  required for any target that is not on this machine
  --report <file>      write a bug-bounty submission (Markdown) for the proven findings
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
    scope: { type: 'string' }, report: { type: 'string' },
    'allow-writes': { type: 'boolean' }, 'i-have-permission': { type: 'boolean' }, help: { type: 'boolean' } } });
  if (o.help) { console.log(HELP); process.exit(0); }
  if (!har || !o.target || !o.identities) throw new Error(HELP);
  if (!isLocal(o.target)) {
    // A scope file, when given, decides it; otherwise permission must be attested by hand.
    if (o.scope) console.error(checkInScope(o.target, json(o.scope)));
    if (!o['i-have-permission']) throw new Error('That target is not on this machine. Only test systems you are authorised to test (a bug bounty program that lists it counts), then add --i-have-permission.');
  }
  const ids = json(o.identities);
  const result = await scan({ target: o.target, requests: readHar(json(har)), otherRequests: o['other-har'] ? readHar(json(o['other-har'])) : [],
    owner: fill(ids.owner), other: fill(ids.other), allowWrites: o['allow-writes'] });
  console.log(report(result));
  if (o.report) {
    const b = bountyReports(result, { origin: new URL(o.target).origin, program: o.scope ? json(o.scope).program : '', identities: ids });
    writeFileSync(o.report, b.markdown);
    console.log(`Bounty report: ${o.report} (${b.proven} proven, ${b.suspected} to confirm by hand)`);
  }
  if (o['test-out']) { writeFileSync(o['test-out'], regressionTest(result.findings, ids)); console.log(`Regression test: ${o['test-out']}`); }
  process.exitCode = result.findings.length ? 1 : 0;
} catch (e) { console.error(e.message); process.exitCode = 2; }
