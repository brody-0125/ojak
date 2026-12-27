// The same fake service answers are tested by the mock server that MOCK_SERVER_URL points to. Prints one JSON line per case.
import http from 'node:http';
process.env.REGISTRY_GROUP = 'commerce';
const { loadCatalog } = await import('../../test/support.js');
const { contractTest } = await import('../../lib/mocks.js');
const catalog = loadCatalog();

const ok = { items: [{ skuId: 'SKU-10023', available: 3 }] };
const order = catalog.docs.get('order-openapi').components.schemas.Order.example;
const problem = { type: 'about:blank', title: 'X', status: 400, code: 'X', detail: 'x' };
const inv = (name, over = {}) => ({ name, service: 'inventory', op: 'getAvailability', body: ok, ...over });
const ord = (name, patch) => ({ name, service: 'order', op: 'getOrder', body: { ...order, ...patch } });
const CASES = [
  inv('valid'), inv('charset content type', { type: 'application/json; charset=utf-8' }), inv('extra field', { body: { items: [], more: 1 } }),
  inv('empty array', { body: { items: [] } }), inv('missing required field', { body: { items: [{ skuId: 'a' }] } }), inv('missing root field', { body: {} }),
  inv('number as string', { body: { items: [{ skuId: 'a', available: '3' }] } }), inv('decimal for integer', { body: { items: [{ skuId: 'a', available: 1.5 }] } }),
  inv('below minimum', { body: { items: [{ skuId: 'a', available: -1 }] } }), inv('over int32', { body: { items: [{ skuId: 'a', available: 3e9 }] } }),
  inv('null value', { body: { items: [{ skuId: null, available: 1 }] } }), inv('array instead of object', { body: [] }),
  inv('status 201', { status: 201 }), inv('status 204 empty', { status: 204, raw: '' }), inv('status 302', { status: 302, raw: '' }),
  inv('declared 400 with problem', { status: 400, body: problem, type: 'application/problem+json' }),
  inv('declared 400 with wrong body', { status: 400, body: { a: 1 }, type: 'application/problem+json' }),
  inv('declared 401 with problem', { status: 401, body: problem, type: 'application/problem+json' }),
  inv('undeclared 500', { status: 500, body: problem, type: 'application/problem+json' }),
  inv('text/plain content type', { type: 'text/plain' }), inv('problem content type on 200', { type: 'application/problem+json' }),
  inv('no content type', { type: null }), inv('invalid JSON', { raw: '{"items":' }), inv('empty body', { raw: '' }),
  inv('slow 12s', { delay: 12000 }), inv('connection closed', { drop: true }),
  ord('order valid', {}), ord('order unknown enum', { status: 'LOST' }), ord('order bad date-time', { createdAt: 'yesterday' }),
  ord('order null optional', { trackingNumber: null }), ord('order nested type', { lines: [{ ...order.lines[0], quantity: 'two' }] }),
];
const only = process.argv[2];
for (const c of CASES.filter((x) => !only || x.name.includes(only))) {
  let seen;
  const server = http.createServer((req, res) => {
    seen = { method: req.method, url: req.url };
    if (c.drop) return req.socket.destroy();
    setTimeout(() => {
      const type = c.type === undefined ? 'application/json' : c.type;
      res.writeHead(c.status ?? 200, type ? { 'content-type': type } : {}).end(c.raw ?? JSON.stringify(c.body));
    }, c.delay ?? 0);
  });
  await new Promise((r) => server.listen(0, '0.0.0.0', r));
  const out = { name: c.name };
  try {
    const result = await contractTest(catalog, c.service, { endpoint: `http://host.docker.internal:${server.address().port}/api/v1`, key: 'temp-display-key', operations: [c.op], tokenOf: async () => 't' });
    Object.assign(out, { success: result.success, messages: result.cases.flatMap((x) => x.messages).map((m) => String(m).slice(0, 160)), request: seen });
  } catch (e) { out.error = e.message.slice(0, 160); }
  server.closeAllConnections(); server.close();
  console.log(JSON.stringify(out));
}
