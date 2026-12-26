// The scope guard: Trespass runs against a host only when a bug bounty program
// has listed it. The program's scope file IS your authorisation; without a match
// here the scan does not start. This is the line between research and a crime.

export const isLocal = (host) =>
  ['localhost', '127.0.0.1', '[::1]', '::1'].includes(host) || host.endsWith('.localhost');

// A pattern is a hostname, optionally with a leading "*." that matches any subdomain.
// "*.example.com" matches a.example.com and example.com itself; "api.example.com" is exact.
function matches(host, pattern) {
  const p = String(pattern).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!p) return false;
  if (p.startsWith('*.')) {
    const base = p.slice(2);
    return host === base || host.endsWith('.' + base);
  }
  return host === p;
}

// Read a HackerOne/Bugcrowd-style scope file:
//   { "program": "...", "url": "...", "in_scope": [...], "out_of_scope": [...] }
// in_scope / out_of_scope may be bare strings or objects with a "host"/"asset"/"identifier".
function patterns(list) {
  if (!Array.isArray(list)) return [];
  return list.map((x) => (typeof x === 'string' ? x : x.host || x.asset || x.identifier || x.target || '')).filter(Boolean);
}

export function loadScope(scope) {
  if (!scope || typeof scope !== 'object') throw new Error('Scope file must be a JSON object.');
  const inScope = patterns(scope.in_scope ?? scope.inScope ?? scope.scope);
  const outScope = patterns(scope.out_of_scope ?? scope.outOfScope ?? scope.exclusions);
  if (!inScope.length) throw new Error('Scope file lists nothing in scope. Add the program\'s assets under "in_scope".');
  return { program: scope.program || scope.name || 'unnamed program', url: scope.url || '', inScope, outScope };
}

// The gate. Returns the reason to proceed, or throws the reason to stop.
export function checkInScope(target, scope) {
  const host = new URL(target).hostname.toLowerCase();
  if (isLocal(host)) return `${host} is on this machine (practice target).`;
  const loaded = loadScope(scope);
  const blocked = loaded.outScope.find((p) => matches(host, p));
  if (blocked) throw new Error(`${host} is explicitly OUT of scope for ${loaded.program} (matched "${blocked}"). Do not test it.`);
  const allowed = loaded.inScope.find((p) => matches(host, p));
  if (!allowed) throw new Error(`${host} is not in scope for ${loaded.program}. Only test assets the program has listed; add it to the scope file only if the program really lists it.`);
  return `${host} is in scope for ${loaded.program} (matched "${allowed}").`;
}
