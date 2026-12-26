// Turns a proven finding into a bug-bounty submission you can paste into
// HackerOne / Bugcrowd. It renders the exact request as curl, keeps your
// tokens as placeholders (never the live value), and states impact and fix.
//
// It writes a submission ONLY for a proven finding. A suspected one is listed
// as "confirm by hand first" and never dressed up as a report: a triager who
// gets an unconfirmed report closes it as noise and your reputation drops.

const sev = {
  // Broken access control, graded by what Trespass actually observed.
  'read:proven': { label: 'High', cvss: 'CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N',
    impact: 'Any authenticated user can read another user\'s private data by changing an identifier in the request. No special access is needed.' },
  'write:proven': { label: 'Critical', cvss: 'CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:H',
    impact: 'Any authenticated user can change or delete another user\'s data by changing an identifier in the request. This can destroy or tamper with records that are not theirs.' },
};

const curl = (origin, r, authHeader) => {
  const lines = [`curl -i '${origin}${r.path}'`, `  -X ${r.method}`];
  if (authHeader) lines.push(`  -H '${authHeader}'`);
  for (const [k, v] of Object.entries(r.headers || {})) lines.push(`  -H '${k}: ${v}'`);
  if (r.body) lines.push(`  --data '${r.body.replace(/'/g, "'\\''")}'`);
  return lines.join(' \\\n');
};

// authHeaderFor returns the OTHER user's auth header with the token left as its
// placeholder (${OTHER_TOKEN}), so a live credential never lands in the report.
function authHeaderFor(identities) {
  const h = identities?.other?.headers || {};
  const key = Object.keys(h).find((k) => k.toLowerCase() === 'authorization');
  return key ? `${key}: ${h[key]}` : null;
}

export function bountyReport(finding, { origin, program = '', identities = {} } = {}) {
  const grade = sev[`${finding.kind}:${finding.level}`];
  if (!grade) return null; // suspected findings get no auto-report
  const auth = authHeaderFor(identities);
  const title = finding.kind === 'read'
    ? `IDOR: authenticated user can read another user's data via ${finding.request.method} ${finding.request.path.split('?')[0]}`
    : `IDOR: authenticated user can ${finding.gone ? 'delete' : 'modify'} another user's data via ${finding.request.method} ${finding.request.path.split('?')[0]}`;

  const proof = finding.kind === 'read'
    ? `The second user's response contained the first user's private value(s): **${(finding.markers || []).join(', ')}**. These belong to the first account and must never appear for another user.`
    : finding.gone
      ? `After the second user sent the request, the first user's object returned ${finding.status === 403 ? '**403 at the API but was gone anyway**' : 'as deleted'} — the record was removed by someone who does not own it.`
      : `After the second user sent the request, the first user's own data changed: **${finding.why}**${finding.lied ? ` — even though the server answered ${finding.status}, the change still happened.` : ''}`;

  return [
    `# ${title}`,
    program ? `**Program:** ${program}` : null,
    `**Suggested severity:** ${grade.label}  \n**Suggested CVSS 3.1:** \`${grade.cvss}\``,
    `## Summary`,
    `${grade.impact} This was confirmed by observing the effect on the owner's own account, not by trusting the HTTP status code.`,
    `## Steps to reproduce`,
    [`1. Register two independent test accounts of your own (call them A and B). Do not use any real user's account.`,
     `2. As user A, note an object that belongs only to A (the identifier in the request below).`,
     `3. As user B, send the exact request below, keeping A's identifier but B's own session token:`,
     '',
     '```sh',
     curl(origin, finding.request, auth),
     '```',
     `4. Observe the result.`].join('\n'),
    `## What proves it is a real finding`,
    proof,
    `## Impact`,
    grade.impact,
    `## Remediation`,
    `On every request, check that the object named by the identifier belongs to the authenticated user before returning or changing it. Enforce this server-side (an ownership check in the data layer), not in the UI.`,
    `---`,
    `*Found with [Trespass](https://github.com/ShivarajNKengannavar/Trespass). Verify by hand before submitting; tokens above are placeholders — never paste a live credential into a report.*`,
  ].filter(Boolean).join('\n\n');
}

// A whole-run summary: one report per proven finding, plus a list of the
// suspected ones to confirm by hand.
export function bountyReports(result, opts) {
  const proven = result.findings.filter((f) => sev[`${f.kind}:${f.level}`]);
  const suspected = result.findings.filter((f) => !sev[`${f.kind}:${f.level}`]);
  const parts = proven.map((f) => bountyReport(f, opts));
  if (suspected.length) {
    parts.push([`# Confirm by hand before submitting (${suspected.length})`,
      `Trespass is not sure these are exploitable. Reproduce each one yourself; submit only what you can prove.`,
      ...suspected.map((f) => `- **${f.request.method} ${f.request.path}** — ${f.why}`)].join('\n\n'));
  }
  return { proven: proven.length, suspected: suspected.length, markdown: parts.join('\n\n\n') };
}
