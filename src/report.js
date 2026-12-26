// The plain-text report, shared by the command line and the web demo.
export function report({ findings, skipped, sent, tested }) {
  const n = (l) => findings.filter((f) => f.level === l).length;
  return [
    ...findings.map((f) => [`${f.level.toUpperCase()}  ${f.request.method} ${f.request.path}`, `  ${f.why}`,
      ...(f.lied ? [`  The server answered ${f.status}, but the change happened anyway.`] : [])].join('\n')),
    ...skipped.map((s) => `NOT TESTED  ${s.request.method} ${s.request.path}: ${s.why}`),
    `${n('proven')} proven, ${n('suspected')} suspected. ${tested} recorded requests, ${sent} sent.`,
  ].join('\n\n');
}
