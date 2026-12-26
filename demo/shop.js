// Serves the vulnerable shop over HTTP, on this machine only.
import http from 'node:http';
import { createShop } from './shop-core.js';
export { aliceHar, bobHar, identities } from './shop-core.js';

export function startShop({ fixed = false, port = 0 } = {}) {
  const handle = createShop({ fixed });
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    const r = handle({ method: req.method, path: req.url, headers: req.headers, body });
    res.writeHead(r.status, { 'content-type': 'application/json' }).end(r.body);
  });
  return new Promise((ok) => server.listen(port, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } })));
}
