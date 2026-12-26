// Replays the owner's recorded requests as another user and looks for proof of harm.
const DROP = new Set(['host', 'cookie', 'authorization', 'content-length', 'connection', 'accept-encoding', 'x-api-key', 'x-csrf-token', 'x-xsrf-token']);
const STATIC = /\.(js|mjs|css|png|jpe?g|gif|svg|ico|woff2?|map)$/i;
const READS = new Set(['GET', 'HEAD']);
const WRITES = new Set(['PUT', 'PATCH', 'POST', 'DELETE']);
const ID = /^(\d+|[0-9a-f]{8}-[0-9a-f-]{27}|[0-9a-f]{24}|[a-z]+_[A-Za-z0-9]+)$/i;

export const isLocal = (url) => ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);
const pathOf = (r) => r.path.split('?')[0];
const hasId = (r) => r.path.split(/[/?&=]/).some((s) => ID.test(s));

export function readHar(har) {
  const entries = har?.log?.entries;
  if (!Array.isArray(entries) || !entries.length) throw new Error('This HAR file has no recorded requests.');
  const host = new URL(entries[0].request.url).host;
  const seen = new Set();
  const out = [];
  for (const { request: q } of entries) {
    const u = new URL(q.url);
    const method = q.method.toUpperCase();
    // Requests to other hosts (analytics, payment providers) are never replayed.
    if (u.host !== host || STATIC.test(u.pathname) || !(READS.has(method) || WRITES.has(method))) continue;
    const r = { method, path: u.pathname + u.search, body: q.postData?.text, headers: {} };
    for (const { name, value } of q.headers || []) {
      const n = name.toLowerCase();
      if (!DROP.has(n) && !n.startsWith(':')) r.headers[n] = value;
    }
    const key = `${method} ${r.path} ${r.body || ''}`;
    if (!seen.has(key)) { seen.add(key); out.push(r); }
  }
  return out;
}

const parse = (t) => { try { return JSON.parse(t); } catch { return undefined; } };

export function flatten(v, at = '', out = {}) {
  if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) flatten(x, at ? `${at}.${k}` : k, out);
  else out[at] = v;
  return out;
}

// Fields that differ between two states, ignoring ones that change on their own.
export function changedFields(before, again, after) {
  const [a, b, c] = [before, again, after].map((x) => flatten(x));
  return [...new Set([...Object.keys(a), ...Object.keys(c)])].filter((k) => a[k] === b[k] && a[k] !== c[k]);
}

// A write that repeats the current value proves nothing, so send values we can recognise.
export function mutate(body, tag) {
  const j = parse(body);
  if (!j || typeof j !== 'object' || Array.isArray(j)) return body;
  return JSON.stringify(Object.fromEntries(Object.entries(j).map(([k, v]) => [k,
    /(^|_)id$|Id$/.test(k) ? v : typeof v === 'string' ? tag : typeof v === 'number' ? v + 1 : typeof v === 'boolean' ? !v : v])));
}

export async function scan({ target, requests, otherRequests = [], owner, other, allowWrites = false }) {
  const origin = new URL(target).origin;
  let sent = 0;
  const send = async (r, who) => {
    sent++;
    const res = await fetch(origin + r.path, {
      method: r.method,
      headers: { ...r.headers, ...(who?.headers || {}) },
      body: READS.has(r.method) ? undefined : r.body,
      redirect: 'manual', // never carry a login to another host
      signal: AbortSignal.timeout(10_000),
    });
    const text = await res.text();
    return { status: res.status, ok: res.status >= 200 && res.status < 300, text, json: parse(text) };
  };
  const secrets = owner.private || [];
  const leaked = (t) => secrets.filter((s) => t.includes(s));
  const shared = new Set(otherRequests.map((r) => `${r.method} ${r.path}`));
  const findings = [];
  const skipped = [];

  for (const r of requests.filter((q) => q.method === 'GET')) {
    const mine = await send(r, owner);
    if (!mine.ok) { skipped.push({ request: r, why: `owner got ${mine.status}` }); continue; }
    const theirs = await send(r, other);
    if (!theirs.ok) continue;
    const anon = await send(r, null);
    const again = await send(r, owner);
    // Timestamps and request ids differ on every call, so compare only the fields that hold still.
    const same = (x) => x.text === mine.text || Boolean(mine.json && again.json && x.json && !changedFields(mine.json, again.json, x.json).length);
    if (anon.ok && same(anon)) continue; // public by design
    const hit = leaked(theirs.text).filter((s) => mine.text.includes(s));
    if (hit.length) {
      findings.push({ kind: 'read', level: 'proven', request: r, status: theirs.status, markers: hit, why: `the other user received the owner's private value: ${hit.join(', ')}` });
    } else if (hasId(r) && same(theirs) && !shared.has(`GET ${r.path}`)) {
      findings.push({ kind: 'read', level: 'suspected', request: r, status: theirs.status, why: 'both users get the same object, but nothing in it shows who owns it' });
    }
  }

  // Deletes go last so they do not remove objects other checks need.
  const writes = requests.filter((q) => WRITES.has(q.method) && hasId(q)).sort((a, b) => (a.method === 'DELETE') - (b.method === 'DELETE'));
  for (const r of writes) {
    if (!allowWrites) { skipped.push({ request: r, why: 'changes data; needs --allow-writes' }); continue; }
    const readerPath = requests.filter((q) => q.method === 'GET' && hasId(q) && (pathOf(r) === pathOf(q) || pathOf(r).startsWith(pathOf(q) + '/')))
      .sort((a, b) => b.path.length - a.path.length)[0]?.path || pathOf(r);
    const reader = { method: 'GET', path: readerPath, headers: {} };
    const before = await send(reader, owner);
    const again = await send(reader, owner);
    if (!before.ok || !before.json) { skipped.push({ request: r, why: `cannot read ${readerPath} to check the effect` }); continue; }
    const otherCanRead = (await send(reader, other)).ok;
    const tag = `trespass-${Math.random().toString(36).slice(2, 10)}`;
    const attack = { ...r, body: mutate(r.body, tag) };
    const reply = await send(attack, other);
    const after = await send(reader, owner);
    const gone = [404, 410].includes(after.status);
    if (!gone && !after.ok) { skipped.push({ request: r, why: `owner got ${after.status} when checking the effect` }); continue; }
    const fields = gone ? [] : changedFields(before.json, again.json, after.json);
    if (!gone && !fields.length) continue; // whatever the server said, nothing changed
    const owned = leaked(before.text).length > 0;
    const refused = [401, 403].includes(reply.status); // the server itself says this was not allowed
    const level = refused || !otherCanRead || (owned && r.method !== 'POST') ? 'proven' : 'suspected';
    const was = flatten(before.json);
    const now = flatten(after.json);
    const effect = gone ? "the owner's object is gone" : fields.map((f) => `${f}: ${JSON.stringify(was[f])} -> ${JSON.stringify(now[f])}`).join('; ');
    findings.push({ kind: 'write', level, request: attack, reader: readerPath, fields, gone, status: reply.status, lied: !reply.ok, why: effect });
    if (['PATCH', 'PUT'].includes(r.method) && !gone) {
      const top = parse(attack.body);
      if (top && typeof top === 'object' && !Array.isArray(top)) {
        const undo = Object.fromEntries(Object.keys(top).map((k) => [k, k in before.json ? before.json[k] : top[k]]));
        await send({ ...r, body: JSON.stringify(undo) }, owner);
      }
    }
  }
  return { findings, skipped, sent, tested: requests.length };
}
