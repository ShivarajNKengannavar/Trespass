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

// onStep is awaited, so a caller can follow along or slow the scan down.
export async function scan({ target, requests, otherRequests = [], owner, other, allowWrites = false, fetch: go = fetch, onStep = () => {} }) {
  const origin = new URL(target).origin;
  let sent = 0;
  const send = async (r, who) => {
    sent++;
    const res = await go(origin + r.path, {
      method: r.method,
      headers: { ...r.headers, ...(who?.headers || {}) },
      body: READS.has(r.method) ? undefined : r.body,
      redirect: 'manual', // never carry a login to another host
      signal: AbortSignal.timeout(10_000),
    });
    const text = await res.text();
    const reply = { status: res.status, ok: res.status >= 200 && res.status < 300, text, json: parse(text) };
    await onStep({ type: 'sent', as: who === owner ? 'owner' : who === other ? 'other' : 'nobody', request: r, reply });
    return reply;
  };
  const secrets = owner.private || [];
  const leaked = (t) => secrets.filter((s) => t.includes(s));
  const shared = new Set(otherRequests.map((r) => `${r.method} ${r.path}`));

  // Each check returns an outcome, with a finding or the reason it was skipped.
  async function checkRead(r) {
    const mine = await send(r, owner);
    if (!mine.ok) return { outcome: 'skipped', why: `owner got ${mine.status}` };
    const theirs = await send(r, other);
    if (!theirs.ok) return { outcome: 'blocked' };
    const anon = await send(r, null);
    const again = await send(r, owner);
    // Timestamps and request ids differ on every call, so compare only the fields that hold still.
    const same = (x) => x.text === mine.text || Boolean(mine.json && again.json && x.json && !changedFields(mine.json, again.json, x.json).length);
    if (anon.ok && same(anon)) return { outcome: 'public' };
    const hit = leaked(theirs.text).filter((s) => mine.text.includes(s));
    if (hit.length) {
      return { outcome: 'found', finding: { kind: 'read', level: 'proven', request: r, status: theirs.status, markers: hit, why: `the other user received the owner's private value: ${hit.join(', ')}` } };
    }
    if (shared.has(`GET ${r.path}`)) return { outcome: 'shared' };
    if (hasId(r) && same(theirs)) {
      return { outcome: 'found', finding: { kind: 'read', level: 'suspected', request: r, status: theirs.status, why: 'both users get the same object, but nothing in it shows who owns it' } };
    }
    return { outcome: 'different' };
  }

  async function checkWrite(r) {
    if (!allowWrites) return { outcome: 'skipped', why: 'changes data; needs --allow-writes' };
    const readerPath = requests.filter((q) => q.method === 'GET' && hasId(q) && (pathOf(r) === pathOf(q) || pathOf(r).startsWith(pathOf(q) + '/')))
      .sort((a, b) => b.path.length - a.path.length)[0]?.path || pathOf(r);
    const reader = { method: 'GET', path: readerPath, headers: {} };
    const before = await send(reader, owner);
    const again = await send(reader, owner);
    if (!before.ok || !before.json) return { outcome: 'skipped', why: `cannot read ${readerPath} to check the effect` };
    const otherCanRead = (await send(reader, other)).ok;
    const tag = `trespass-${Math.random().toString(36).slice(2, 10)}`;
    const attack = { ...r, body: mutate(r.body, tag) };
    const reply = await send(attack, other);
    const after = await send(reader, owner);
    const gone = [404, 410].includes(after.status);
    if (!gone && !after.ok) return { outcome: 'skipped', why: `owner got ${after.status} when checking the effect` };
    const fields = gone ? [] : changedFields(before.json, again.json, after.json);
    if (!gone && !fields.length) return { outcome: reply.ok ? 'no effect' : 'blocked' }; // whatever the server said, nothing changed
    const refused = [401, 403].includes(reply.status); // the server itself says this was not allowed
    const owned = leaked(before.text).length > 0;
    const level = refused || !otherCanRead || (owned && r.method !== 'POST') ? 'proven' : 'suspected';
    const was = flatten(before.json);
    const now = flatten(after.json);
    const effect = gone ? "the owner's object is gone" : fields.map((f) => `${f}: ${JSON.stringify(was[f])} -> ${JSON.stringify(now[f])}`).join('; ');
    if (['PATCH', 'PUT'].includes(r.method) && !gone) {
      const top = parse(attack.body);
      if (top && typeof top === 'object' && !Array.isArray(top)) {
        const undo = Object.fromEntries(Object.keys(top).map((k) => [k, k in before.json ? before.json[k] : top[k]]));
        await send({ ...r, body: JSON.stringify(undo) }, owner);
      }
    }
    return { outcome: 'found', finding: { kind: 'write', level, request: attack, reader: readerPath, fields, gone, status: reply.status, lied: !reply.ok, why: effect } };
  }

  const reads = requests.filter((q) => q.method === 'GET');
  // Deletes go last so they do not remove objects other checks need.
  const writes = requests.filter((q) => WRITES.has(q.method) && hasId(q)).sort((a, b) => (a.method === 'DELETE') - (b.method === 'DELETE'));
  const findings = [];
  const skipped = [];
  for (const [list, check] of [[reads, checkRead], [writes, checkWrite]]) for (const request of list) {
    await onStep({ type: 'start', request });
    const result = await check(request);
    if (result.finding) findings.push(result.finding);
    if (result.outcome === 'skipped') skipped.push({ request, why: result.why });
    await onStep({ type: 'verdict', request, ...result });
  }
  return { findings, skipped, sent, tested: requests.length };
}
