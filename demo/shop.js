// A deliberately vulnerable shop. Listens on this machine only. fixed=true closes every hole.
import http from 'node:http';

export function startShop({ fixed = false, port = 0 } = {}) {
  const users = { 'alice-token': { id: 1, email: 'alice@example.test' }, 'bob-token': { id: 2, email: 'bob@example.test' } };
  const db = {
    orders: { 101: { id: 101, owner: 1, email: 'alice@example.test', status: 'paid', total: 4200 } },
    invoices: { 501: { id: 501, owner: 1, billedTo: 'alice@example.test', amount: 4200 } },
    addresses: { 11: { id: 11, owner: 1, contact: 'alice@example.test', city: 'Pune' } },
    cards: { 21: { id: 21, owner: 1, holder: 'alice@example.test', last4: '4242' } },
    messages: { 31: { id: 31, owner: 1, text: 'The spare key is under the mat' } },
    settings: { 41: { id: 41, owner: 1, theme: 'dark' } },
    profiles: { 1: { id: 1, owner: 1, email: 'alice@example.test' } },
  };
  // Where the ownership check was forgotten.
  const holes = new Set(['GET orders', 'GET invoices', 'GET messages', 'PATCH addresses', 'DELETE cards']);
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    const reply = (s, o) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    const [, , kind, id, action] = req.url.split('/');
    if (kind === 'products') return reply(200, { id: 7, name: 'Kettle' });
    if (kind === 'reviews') return reply(200, { id: 5, by: 'alice@example.test', stars: 4 });
    const user = users[(req.headers.authorization || '').replace('Bearer ', '')];
    if (!user) return reply(401, { error: 'log in' });
    if (kind === 'me') return reply(200, user);
    if (kind === 'announcements') return reply(200, { id: 3, text: 'Sale on Friday' });
    if (kind === 'wallets') return reply(200, user.id === 1 ? { id: 61, holder: 'alice@example.test' } : { error: 'forbidden' });
    const row = db[kind]?.[id];
    if (!row) return reply(404, { error: 'not found' });
    const mine = row.owner === user.id;
    if (action === 'cancel') {
      if (fixed && !mine) return reply(403, { error: 'forbidden' });
      row.status = 'cancelled'; // bug: acts first, checks afterwards
      return mine ? reply(200, row) : reply(403, { error: 'forbidden' });
    }
    if (kind === 'settings' && req.method === 'PATCH' && !mine) return reply(200, { ok: true }); // says yes, does nothing
    if (!mine && (fixed || !holes.has(`${req.method} ${kind}`))) return reply(403, { error: 'forbidden' });
    if (req.method === 'PATCH') Object.assign(row, JSON.parse(body));
    if (req.method === 'DELETE') { delete db[kind][id]; return reply(200, { ok: true }); }
    reply(200, { ...row, servedAt: process.hrtime.bigint().toString() });
  });
  return new Promise((ok) => server.listen(port, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } })));
}

const har = (list) => ({ log: { entries: list.map(([method, path, body]) => ({ request: { method, url: `https://shop.example.test${path}`,
  headers: [{ name: 'Content-Type', value: 'application/json' }, { name: 'Authorization', value: 'Bearer recorded-secret' }], ...(body && { postData: { text: JSON.stringify(body) } }) } })) } });
export const aliceHar = har([
  ['GET', '/api/me'], ['GET', '/api/products/7'], ['GET', '/api/reviews/5'], ['GET', '/api/announcements/3'], ['GET', '/api/wallets/61'], ['GET', '/api/profiles/1'],
  ['GET', '/api/orders/101'], ['GET', '/api/invoices/501'], ['GET', '/api/messages/31'], ['GET', '/api/addresses/11'], ['GET', '/api/settings/41'], ['GET', '/api/cards/21'],
  ['DELETE', '/api/cards/21'], ['PATCH', '/api/addresses/11', { city: 'Pune' }], ['PATCH', '/api/settings/41', { theme: 'dark' }], ['POST', '/api/orders/101/cancel'],
]);
export const bobHar = har([['GET', '/api/me'], ['GET', '/api/announcements/3']]);
export const identities = {
  owner: { headers: { authorization: 'Bearer ${ALICE_TOKEN}' }, private: ['alice@example.test'] },
  other: { headers: { authorization: 'Bearer ${BOB_TOKEN}' } },
};
