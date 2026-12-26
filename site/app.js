// The page around the demo. Every result comes from the same engine the command line uses.
import { isLocal, readHar, scan } from '../src/engine.js';
import { regressionTest } from '../src/regression.js';
import { report } from '../src/report.js';
import { aliceHar, bobHar, createShop, identities, shopFetch } from '../demo/shop-core.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const requests = readHar(aliceHar);
const otherRequests = readHar(bobHar);
const owner = { headers: { authorization: 'Bearer alice-token' }, private: identities.owner.private };
const other = { headers: { authorization: 'Bearer bob-token' } };
const attack = (fixed, list, onStep) => scan({ target: 'http://shop.example.test', requests: list, otherRequests, owner, other, allowWrites: true, fetch: shopFetch(createShop({ fixed })), onStep });

const rupees = (n) => '₹' + n.toLocaleString('en-IN');
const DOORS = [
  ['orders/101', 'Order', (o) => [rupees(o.total), o.status]],
  ['products/7', 'Product', (o) => [o.name, 'Shop page']],
  ['invoices/501', 'Invoice', (o) => [rupees(o.amount), 'Alice’s bill']],
  ['profiles/1', 'Profile', (o) => ['Profile', o.email]],
  ['messages/31', 'Message', (o) => ['“' + o.text + '”']],
  ['wallets/61', 'Wallet', () => ['Wallet']],
  ['addresses/11', 'Address', (o) => [o.city, 'Home']],
  ['reviews/5', 'Review', (o) => [o.stars + ' stars', 'Public review']],
  ['cards/21', 'Card', (o) => ['•••• ' + o.last4]],
  ['announcements/3', 'Notice', (o) => [o.text, 'For all users']],
  ['settings/41', 'Settings', (o) => [o.theme]],
  ['me', 'My page', (o) => ['Bob’s own page']],
].map(([path, name, show]) => {
  const root = el('button', 'door'); root.type = 'button';
  const inside = el('span', 'in'), slip = el('span', 'slip'), face = el('span', 'face'), mark = el('span', 'mark'), stamp = el('span', 'stamp'), tag = el('span', 'tag');
  const id = path.split('/')[1] || 'Me';
  inside.append(tag, slip);
  face.append(el('span', 'num', id), el('span', 'name', name), mark, el('span', 'lock'), stamp);
  root.append(inside, face);
  $('wall').append(root);
  const d = { path, name, show, root, slip, mark, stamp, tag, id, label: path === 'me' ? 'My page' : `${name} ${id}` };
  root.addEventListener('click', () => { if (!busy) play([d]); });
  return d;
});
const doorFor = (r) => DOORS.find((d) => r.path === `/api/${d.path}` || r.path.startsWith(`/api/${d.path}/`));

const key = el('div', 'key'); key.setAttribute('aria-hidden', 'true');
key.innerHTML = '<svg viewBox="0 0 96 40"><defs><linearGradient id="gold" x2="0" y2="1"><stop stop-color="#ffe9a6"/><stop offset=".5" stop-color="#ffc94a"/><stop offset="1" stop-color="#d08a1c"/></linearGradient><linearGradient id="silver" x2="0" y2="1"><stop stop-color="#fff"/><stop offset="1" stop-color="#c9ced6"/></linearGradient></defs><path class="metal" fill-rule="evenodd" d="M2 16h46a21 20 0 1 1 0 8H26v8h-6v-5h-5v5H9v-8H2z"/><text x="69" y="26">Bob</text></svg>';
$('wall').append(key);

// One tick per request, in the order the engine runs them.
const order = [...requests.filter((r) => r.method === 'GET'), ...requests.filter((r) => r.method !== 'GET').sort((a, b) => (a.method === 'DELETE') - (b.method === 'DELETE'))];
const ticks = order.map(() => $('ticks').appendChild(el('i')));
const tick = (r, cls) => { ticks[order.indexOf(r)].className = cls; };

// Push the camera in on one door, keeping the wall edge to edge.
function focus(d) {
  const w = $('wall'), s = 1.9, W = w.offsetWidth, H = w.offsetHeight;
  w.classList.toggle('focus', !!d);
  if (!d) { w.style.transform = ''; return; }
  const at = (size, start, len) => Math.max(size - s * size, Math.min(0, size / 2 - s * (start + len / 2)));
  w.style.transform = `translate(${at(W, d.root.offsetLeft, d.root.offsetWidth)}px,${at(H, d.root.offsetTop, d.root.offsetHeight)}px) scale(${s})`;
}

// Small synthesised sounds, off until asked for.
let audio;
function sound(kind) {
  if (!audio || skipping) return;
  const t = audio.currentTime;
  const hit = (freq, end, dur, vol, type = 'sine') => {
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(end, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
    o.connect(g).connect(audio.destination); o.start(t); o.stop(t + dur);
  };
  const noise = (dur, vol, cut) => {
    const n = audio.createBufferSource(), f = audio.createBiquadFilter(), g = audio.createGain();
    const buf = n.buffer = audio.createBuffer(1, audio.sampleRate * dur, audio.sampleRate), a = buf.getChannelData(0);
    for (let i = 0; i < a.length; i++) a[i] = (Math.random() * 2 - 1) * (1 - i / a.length) ** 3;
    f.type = 'lowpass'; f.frequency.value = cut; g.gain.value = vol;
    n.connect(f).connect(g).connect(audio.destination); n.start(t);
  };
  if (kind === 'key') { noise(.05, .25, 6000); hit(2300, 1500, .05, .04, 'triangle'); }
  if (kind === 'held') { noise(.09, .35, 900); hit(150, 70, .12, .22); }
  if (kind === 'open') { noise(.28, .22, 1400); hit(330, 495, .32, .07); }
  if (kind === 'stamp') { noise(.16, .8, 700); hit(110, 38, .3, .5); }
}

let busy = false, skipping = false, timer, wake;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const wait = (ms) => skipping ? null : new Promise((ok) => { wake = ok; timer = setTimeout(ok, ms); });
const skip = () => { skipping = true; clearTimeout(timer); wake?.(); };

function heads(...t) { ['l-sent', 'l-said', 'l-found'].forEach((id, i) => { $(id).textContent = t[i]; }); }
function say(sent, said, found, bad) {
  for (const [id, v] of [['t-sent', sent], ['t-said', said], ['t-found', found]]) if (v != null) $(id).textContent = v;
  $('t-found').className = bad ? 'bad' : '';
}
function setDoor(d, state, mark = '') {
  d.root.className = `door ${state}`;
  d.mark.textContent = mark;
  d.root.setAttribute('aria-label', `${d.label}. ${d.told || 'Not tried yet'}. Press to send Bob.`);
}
function fillSlip(d, lines) { d.slip.replaceChildren(el('span', '', d.label), ...lines.map((t, i) => el(i ? 'span' : 'b', '', t))); }
function moveKey(d, who) {
  const w = $('wall'), b = d.root, k = key.offsetWidth;
  // Keep the key on the wall when the door is in the last column.
  const x = Math.min(b.offsetLeft + b.offsetWidth * .8, w.offsetWidth - k), y = b.offsetTop + b.offsetHeight * .8 - key.offsetHeight / 2;
  key.className = `key on ${who === 'Alice' ? 'alice' : ''}`;
  key.querySelector('text').textContent = who;
  key.style.transform = `translate(${x}px,${y}px)`;
}
function reset() {
  focus(null); $('desk').classList.remove('done');
  for (const t of ticks) t.className = '';
  for (const d of DOORS) { d.told = ''; d.ways = 0; fillSlip(d, []); setDoor(d, ''); }
  moveKey(DOORS[0], 'Bob');
  heads('Bob sent', 'Server said', 'Alice found');
  say('Nothing yet', 'Waiting', 'All 12 doors shut');
  $('hint').textContent = 'Or press any door to try just that one.';
  $('go').textContent = 'Send Bob in';
}

const NAMES = { 200: 'OK', 401: 'Not logged in', 403: 'Forbidden', 404: 'Not found' };
const status = (n) => `${n} ${NAMES[n] || ''}`;
const isWrite = (r) => r.method !== 'GET';

async function play(doors) {
  busy = true; skipping = calm.matches && doors.length > 1;
  const fixed = $('shop-fixed').checked;
  const all = doors.length > 1;
  if (all) reset(); else { $('desk').classList.remove('done'); heads('Bob sent', 'Server said', 'Alice found'); doors[0].told = ''; doors[0].ways = 0; }
  $('go').textContent = 'Skip';
  let current, reply, bobSent, last;
  const onStep = async (e) => {
    if (e.type === 'start') {
      current = doorFor(e.request); reply = null; bobSent = false;
      for (const d of DOORS) d.root.classList.remove('sel');
      setDoor(current, 'sel');
      moveKey(current, 'Bob');
      tick(e.request, 'now');
      current.star = e.request.path.endsWith('/cancel');
      if (current.star) { focus(current); await wait(450); }
      say(`${e.request.method} ${e.request.path}`, '…', '…');
      await wait(isWrite(e.request) ? 380 : 230);
    } else if (e.type === 'sent') {
      if (e.as === 'owner' && e.reply.json && !bobSent && e.request.method === 'GET') last = e.reply.json;
      const isAttack = e.as === 'other' && e.request.method === (current.now = current.now || e.request.method);
      if (!isAttack && !(bobSent && e.as === 'owner' && e.request.method === 'GET')) return;
      if (isAttack && !bobSent) {
        bobSent = true; reply = e.reply;
        key.classList.add('turn'); sound('key'); setDoor(current, 'sel try');
        await wait(230);
        key.classList.remove('turn');
        say(null, status(reply.status), current.now === 'GET' ? '…' : 'Checking…');
        if (current.now !== 'GET') {
          current.stamp.replaceChildren(el('b', '', reply.status), NAMES[reply.status] || '');
          setDoor(current, 'sel stamped');
          sound(reply.ok ? 'key' : 'stamp');
          if (current.star) $('room').classList.add('thud');
        }
        await wait(current.now === 'GET' ? 60 : reply.ok ? 420 : current.star ? 1100 : 450);
      } else if (current.now !== 'GET' && !current.checked) {
        current.checked = true;
        moveKey(current, 'Alice');
        await wait(current.star ? 750 : 350);
      }
    } else {
      const { finding: f, outcome, request } = e;
      const d = current;
      tick(request, f ? 'hit' : 'ok');
      sound(f ? 'open' : 'held');
      if (f) {
        d.ways++;
        let found;
        if (f.kind === 'read') { fillSlip(d, d.show(reply.json)); found = f.level === 'proven' ? 'Bob can read Alice’s private data' : 'Bob gets the same data. Is that intended?'; }
        else if (f.gone) { fillSlip(d, ['Gone']); found = `Her ${d.name.toLowerCase()} is gone`; }
        else {
          const field = f.fields[0], was = last?.[field];
          const now = field === 'status' ? 'cancelled' : 'changed';
          d.slip.replaceChildren(el('span', '', d.label), el('s', '', String(was)), el('b', '', now));
          found = `${field[0].toUpperCase() + field.slice(1)} changed: ${was} → ${now}`;
        }
        d.told = `${f.level === 'proven' ? 'Proven' : 'Suspected'}: ${found}`;
        d.tag.textContent = f.level === 'proven' ? 'Proven' : 'Suspected';
        setDoor(d, `sel open ${f.gone ? 'gone' : ''}`);
        say(null, null, found, true);
      } else {
        const [state, mark, found] = {
          blocked: ['no', 'Held', 'Nothing changed. The lock held'],
          public: ['open safe', 'Public', 'Anyone may see this. Not a leak'],
          shared: ['open safe', 'Shared', 'Every user gets this. Not a leak'],
          different: ['no', 'Held', 'Bob got nothing of Alice’s'],
          'no effect': ['no', 'No effect', 'Nothing changed, so no alarm'],
          skipped: ['', 'Not tested', 'Not tested'],
        }[outcome];
        if (d.ways) setDoor(d, 'sel open'); // an earlier attempt already got in
        else {
          d.told = found;
          d.tag.textContent = mark;
          if (state.startsWith('open')) fillSlip(d, d.show(reply.json));
          setDoor(d, `sel ${state}`, mark);
        }
        say(null, null, found);
      }
      await wait(isWrite(request) ? (f?.lied ? 2000 : 550) : 200);
      $('room').classList.remove('thud');
      if (d.star) { focus(null); await wait(350); }
    }
  };
  const list = requests.filter((r) => doors.includes(doorFor(r)));
  const hooked = (e) => { if (e.type === 'start') { const d = doorFor(e.request); d.now = e.request.method; d.checked = false; } return onStep(e); };
  const result = await attack(fixed, list, hooked);
  const n = result.findings.length, proven = result.findings.filter((f) => f.level === 'proven').length;
  if (all) {
    for (const d of DOORS) d.root.classList.remove('sel');
    key.classList.remove('on');
    $('desk').classList.add('done');
    heads('Bob tried', 'He got in', 'Evidence');
    say(`${list.length} requests`, n ? `${n} ways` : 'Nowhere', n ? `${proven} proven, ${n - proven} suspected` : 'Every private door held', n > 0);
    $('hint').textContent = n ? 'Now switch to the fixed shop and send him again.' : 'Same doors, same key. The ownership checks are back.';
  }
  $('live').textContent = all ? (n ? `${n} ways in: ${proven} proven, ${n - proven} suspected.` : 'No way in. Every private door held.') : `${doors[0].label}. ${doors[0].told}.`;
  $('go').textContent = all ? 'Send again' : 'Send Bob in';
  busy = false;
}

$('go').addEventListener('click', () => (busy ? skip() : play(DOORS)));
for (const r of document.querySelectorAll('[name=shop]')) r.addEventListener('change', async () => {
  while (busy) { skip(); await new Promise((ok) => setTimeout(ok, 20)); }
  reset();
});
$('sound').addEventListener('click', () => {
  if (audio) { audio.close(); audio = null; } else { audio = new AudioContext(); sound('key'); }
  $('sound').setAttribute('aria-pressed', String(!!audio));
  $('sound').textContent = audio ? 'Turn sound off' : 'Turn sound on';
});
if (matchMedia('(hover: hover) and (pointer: fine)').matches && !calm.matches) {
  const c = $('case');
  document.querySelector('.hero').addEventListener('pointermove', (e) => {
    const b = $('wall').parentElement.getBoundingClientRect(), x = (e.clientX - b.left) / b.width, y = (e.clientY - b.top) / b.height;
    const lean = (v) => Math.max(-1, Math.min(1, v * 2 - 1));
    c.style.setProperty('--ry', `${lean(x) * 3.2}deg`); c.style.setProperty('--rx', `${lean(y) * -2.6}deg`);
    $('sheen').style.setProperty('--mx', `${x * 100}%`); $('sheen').style.setProperty('--my', `${y * 100}%`);
  });
  document.querySelector('.hero').addEventListener('pointerleave', () => { c.style.setProperty('--ry', '0deg'); c.style.setProperty('--rx', '0deg'); });
}
for (const b of document.querySelectorAll('.copy')) b.addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($(b.dataset.copy).textContent); b.textContent = 'Copied'; }
  catch { getSelection().selectAllChildren($(b.dataset.copy)); b.textContent = 'Selected'; }
  setTimeout(() => { b.textContent = 'Copy'; }, 1600);
});

$('shop-broken').checked = true;
reset();
const full = await attack(false, requests);
for (const line of report(full).split('\n')) $('report').append(el(/^(PROVEN|SUSPECTED)/.test(line) ? 'b' : 'span', '', line), '\n');

// The evidence rail: one tag per finding, each opening its own case file.
function openFile(f, hang) {
  for (const h of $('tags').children) { h.classList.toggle('on', h === hang); h.firstChild.setAttribute('aria-pressed', String(h === hang)); }
  const name = doorFor(f.request).name.toLowerCase(), proven = f.level === 'proven';
  const stamp = $('p-level');
  stamp.textContent = proven ? 'Proven' : 'Suspected';
  stamp.classList.remove('hit'); void stamp.offsetWidth; stamp.classList.add('hit');
  $('p-title').textContent = !proven ? `Bob can open this ${name}. Should he?` : f.kind === 'read' ? `Bob read Alice’s ${name}` : f.gone ? `Bob deleted Alice’s ${name}` : f.lied ? 'Refused, then done anyway' : `Bob changed Alice’s ${name}`;
  $('p-sent').textContent = `${f.request.method} ${f.request.path}`;
  $('p-said').textContent = status(f.status);
  $('p-proof').textContent = f.kind === 'read' ? (proven ? `Her private value was in his reply: ${f.markers.join(', ')}` : 'Both users got the same data, but nothing in it says whose it is')
    : f.gone ? 'Alice looked again and it no longer exists' : `Alice looked again and found ${f.why.replace(' -> ', ' → ')}`;
  $('p-next').textContent = proven ? 'Its test fails until the hole is closed.' : 'A person needs to decide this one, so no test is written.';
  $('code').replaceChildren();
  const code = proven ? regressionTest([f], identities) : '// No test for a suspected finding.\n// Decide whether this access is intended first.';
  for (const part of code.split(/('[^'\n]*'|"[^"\n]*"|^\/\/.*$)/m)) $('code').append(/^['"]/.test(part) ? el('i', '', part) : part.startsWith('//') ? el('em', '', part) : part);
  $('code').scrollTop = 0;
}
for (const f of full.findings) {
  const d = doorFor(f.request), hang = el('div', 'hang'), b = el('button', 'tagged');
  b.type = 'button';
  b.append(el('b', '', d.id), el('span', '', `${d.name} ${f.kind === 'read' ? 'read' : f.gone ? 'deleted' : f.lied ? 'cancelled' : 'changed'}`));
  b.addEventListener('click', () => { openFile(f, hang); sound('key'); });
  hang.append(b); $('tags').append(hang);
}
const star = full.findings.findIndex((f) => f.lied);
openFile(full.findings[star], $('tags').children[star]);
for (const id of ['pane-test', 'pane-report']) $(id).addEventListener('change', () => { $('copy-pane').dataset.copy = $('pane-report').checked ? 'report' : 'code'; });
$('pane-test').checked = true;
$('expect').textContent = report(full).split('\n').at(-1);

// One request, four moments. The replies and the order come from the real demo shop.
const CODE = ['function cancel(req, res) {', '  const order = find(req.params.id);', '  order.status = \'cancelled\';', '  if (order.owner !== req.user.id)', '    return res.sendStatus(403);', '  res.json(order);', '}'];
const lines = CODE.map((t, i) => { const e = el('span', i === 2 ? 'key-line' : '', t); $('lines').append(e); return e; });
const bobKey = key.cloneNode(true); bobKey.className = 'key'; bobKey.removeAttribute('style');
bobKey.querySelector('text').textContent = 'Bob';
// Gradient ids must stay unique in the page.
bobKey.innerHTML = bobKey.innerHTML.replaceAll('gold', 'gold2').replaceAll('silver', 'silver2');
bobKey.querySelector('.metal').style.fill = 'url(#gold2)';
document.querySelector('#giant .door').append(bobKey);
const story = (fixed) => {
  const shop = createShop({ fixed });
  const read = () => JSON.parse(shop({ method: 'GET', path: '/api/orders/101', headers: owner.headers }).body).status;
  const before = read(), code = shop({ method: 'POST', path: '/api/orders/101/cancel', headers: other.headers }).status;
  return { before, code, after: read() };
};
const STORIES = { false: story(false), true: story(true) };
const STOPS = ['Order is paid', 'Bob asks to cancel', 'Server answers', 'Alice checks'];
const stops = STOPS.map((t, i) => {
  const l = el('label'), input = el('input');
  input.type = 'radio'; input.name = 'stop'; input.id = `stop-${i}`;
  input.addEventListener('change', () => { halt(); moment(i); });
  l.append(input, el('i'), el('span', '', t)); $('track').append(l);
  return { l, input };
});
let at = 3, playing, seen;
const halt = () => { clearTimeout(playing); seen?.disconnect(); }; // once someone takes over, never autoplay
function moment(i) {
  at = i;
  const fixed = $('ver-fix').checked, st = STORIES[fixed], harmed = st.after !== st.before, open = i === 0 || i === 3;
  const place = fixed ? [0, 1, 4, 2, 3, 5, 6] : [0, 1, 2, 3, 4, 5, 6]; // the fix moves one line
  const running = [[], fixed ? [3] : [2], [4], []][i];
  lines.forEach((e, n) => {
    e.style.transform = `translateY(calc(var(--lh)*${place[n]}))`;
    e.className = running.includes(n) ? 'run' : n === 2 ? (fixed && i > 1 ? 'never' : 'key-line') : '';
  });
  $('lines').setAttribute('aria-label', [...CODE.keys()].sort((a, b) => place[a] - place[b]).map((n) => CODE[n]).join('\n'));
  $('say').textContent = [
    'Alice’s order is paid. Only she should be able to cancel it.',
    fixed ? 'The server checks who is asking before it touches anything.' : 'The server cancels the order first. It hasn’t checked who is asking.',
    fixed ? 'It isn’t Bob’s order, so the server stops here. The line that cancels it never runs.' : 'Only now does it notice this isn’t Bob’s order. It says no, but the damage is done.',
    fixed ? 'Still paid. The refusal was real.' : 'Cancelled. The refusal was only words.',
  ][i];
  $('giant').className = `giant ${open ? 'ajar' : ''} ${i === 2 ? 'stamped' : ''}`;
  bobKey.className = `key ${i === 1 ? 'on' : ''}`;
  if (i === 2 || i === 3) { $('g-code').textContent = st.code; $('g-word').textContent = NAMES[st.code]; }
  if (open) { $('g-was').textContent = i === 3 && harmed ? st.before : ''; $('g-now').textContent = i === 3 ? st.after : st.before; }
  $('giant').setAttribute('aria-label', open ? `The door to order 101 is open. The order is ${i === 3 ? st.after : st.before}.` : i === 1 ? 'The door to order 101 is shut. Bob’s key is in the lock.' : `The door is stamped ${status(st.code)}.`);
  stops.forEach(({ l, input }, n) => { l.className = n === i ? 'cur' : n < i ? 'past' : ''; input.checked = n === i; });
  $('track').style.setProperty('--at', i);
  const judge = (id, big, small, bad) => { const [, b, p] = $(id).children; b.textContent = big; p.textContent = small; $(id).className = `judge ${bad ? 'bad' : ''}`; };
  judge('j-reply', i < 2 ? 'Waiting' : harmed ? 'Looks safe' : 'Safe', i < 2 ? 'The server hasn’t answered yet.' : harmed ? '403 Forbidden, so the scan moves on and the bug ships.' : '403 Forbidden. This time that is true.');
  judge('j-order', i < 3 ? 'Waiting' : harmed ? 'Proven' : 'Safe', i < 3 ? 'Alice hasn’t looked yet.' : harmed ? `It was ${st.before} before Bob’s request and ${st.after} after it.` : `It was ${st.before} before Bob’s request and is still ${st.after}.`, i === 3 && harmed);
}
function replay() {
  halt();
  const step = (i) => { moment(i); if (i) sound(['', 'key', 'stamp', 'open'][i]); if (i < 3) playing = setTimeout(() => step(i + 1), [1300, 2300, 2300][i]); };
  step(0);
}
for (const id of ['ver-bug', 'ver-fix']) $(id).addEventListener('change', () => { if (calm.matches) moment(at); else replay(); });
$('replay-go').addEventListener('click', replay);
$('ver-bug').checked = true;
moment(3);
if (!calm.matches) {
  seen = new IntersectionObserver(([e]) => { if (e.isIntersecting) replay(); }, { threshold: .55 });
  seen.observe($('replay'));
}

// The command builder follows the same rules as the command line.
function build() {
  const target = $('b-target').value.trim();
  let local = false, valid = false;
  try { valid = /^https?:$/.test(new URL(target).protocol); local = valid && isLocal(target); } catch { /* not a full address yet */ }
  const quoted = /^[\w:/.\-[\]]+$/.test(target) && !/[[\]]/.test(target) ? target : `'${target.replaceAll("'", "'\\''")}'`;
  const parts = ['node src/cli.js alice.har', '--other-har bob.har', '--identities identities.json', `--target ${quoted}`];
  if ($('b-writes').checked) parts.push('--allow-writes');
  if ($('b-ok').checked && !local) parts.push('--i-have-permission');
  if ($('b-test').checked) parts.push('--test-out access.generated.test.mjs');
  $('c3').textContent = parts.join(' \\\n  ');
  const [note, warn] = !valid ? ['Enter a full address, such as http://localhost:3000.', true]
    : !local && !$('b-ok').checked ? ['This isn’t your own machine, so Trespass will refuse to run until you confirm permission.', true]
    : $('b-writes').checked ? ['This will change and delete real data on that target. Reseed it before each run.', true]
    : ['Only GET requests will be sent.', false];
  if ($('b-note').textContent !== note) $('b-note').textContent = note;
  $('b-note').className = warn ? 'note warn' : 'note';
}
$('build').addEventListener('input', build);
$('build').addEventListener('submit', (e) => e.preventDefault());
build();
