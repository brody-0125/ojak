// The same requests are sent to the mock server at MOCK_SERVER_URL. Prints one JSON line per case.
const base = process.env.MOCK_SERVER_URL ?? 'http://localhost:8586';
const svc = (t) => `${base}/rest/${encodeURIComponent(t)}/1.0.0`;
const INV = svc('재고 API'), CART = svc('장바구니 API'), PROD = svc('상품 API');
const json = { 'content-type': 'application/json' }, key = { 'X-Service-Key': 'mock' };
const CASES = [
  ['get example', `${INV}/availability?skuIds=SKU-10023`], ['other query value', `${INV}/availability?skuIds=zzz`], ['missing required query', `${INV}/availability`],
  ['extra query', `${INV}/availability?skuIds=a&x=1`], ['unknown path', `${INV}/nope`], ['wrong method', `${INV}/availability?skuIds=a`, { method: 'DELETE' }],
  ['unknown service', `${svc('없는 API')}/x`], ['unknown version', `${base}/rest/${encodeURIComponent('재고 API')}/9.9.9/availability?skuIds=a`],
  ['post valid', `${INV}/reservations`, { method: 'POST', headers: { ...json, 'Idempotency-Key': 'k' }, body: '{"orderId":"o","items":[{"skuId":"a","quantity":1}]}' }],
  ['post invalid body', `${INV}/reservations`, { method: 'POST', headers: json, body: '{"x":1}' }],
  ['post no body', `${INV}/reservations`, { method: 'POST' }], ['delete 204', `${INV}/reservations/rsv_1`, { method: 'DELETE' }],
  ['path parameter any value', `${PROD}/products/none`], ['trailing slash', `${INV}/availability/?skuIds=a`],
  ['cart delete', `${CART}/cart/items/SKU-1`, { method: 'DELETE', headers: { 'x-member-id': 'm' } }],
  ['preflight', `${INV}/availability`, { method: 'OPTIONS', headers: { origin: 'http://localhost:3100', 'access-control-request-method': 'GET', 'access-control-request-headers': 'x-service-key' } }],
  ['cors get', `${INV}/availability?skuIds=a`, { headers: { origin: 'http://localhost:3100' } }],
];
for (const [name, url, init = {}] of CASES) {
  const r = await fetch(url, { ...init, headers: { ...key, ...init.headers } });
  console.log(JSON.stringify({ name, status: r.status, type: r.headers.get('content-type'), origin: r.headers.get('access-control-allow-origin'), body: (await r.text()).slice(0, 300) }));
}
