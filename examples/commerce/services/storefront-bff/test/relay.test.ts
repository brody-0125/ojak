import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readdirSync, readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, test } from 'node:test';
import { RELAYED, relayRoutes } from '../src/relay/controller.ts';
import { closeCache } from '../src/support/cache.ts';
import { memberId, requireGateway } from '../src/support/auth.ts';
import { createHandler, route, type Request } from '../src/support/http.ts';

after(closeCache);
const request = (headers: Request['headers']): Request => ({ method: 'GET', path: '/', query: '', headers, params: [], body: undefined });
const fromGateway = { 'x-service-key': 'temp-auth-gateway-key' };

test('제한 API는 전달하지 않는다', () => {
  const specs = '../../specs/openapi';
  let restricted = 0;
  for (const file of readdirSync(specs).filter((f) => f.endsWith('.overlay.yaml'))) {
    // 호출자를 정한 API는 Overlay에 경로와 함께 적혀 있다.
    for (const [, path, method] of readFileSync(`${specs}/${file}`, 'utf8').matchAll(/target: \$\.paths\['([^']+)'\]\.(\w+)\n    update: \{.*x-allowed-callers/g)) {
      restricted++;
      const url = `/api/v1${path.replace(/\{\w+\}/g, 'x')}`;
      assert.ok(!relayRoutes.some((r) => r.method === method.toUpperCase() && r.pattern.test(url)), `${method} ${path}`);
    }
  }
  assert.ok(restricted > 20);
});

test('게이트웨이가 확인한 회원만 받는다', () => {
  assert.equal(memberId(request({ ...fromGateway, 'x-member-id': 'mem_1' })), 'mem_1');
  assert.throws(() => memberId(request(fromGateway)), { status: 401 });
  requireGateway(request(fromGateway));
  // 다른 서비스의 키나 고객의 토큰으로 직접 부르면 회원 ID를 적어도 받지 않는다.
  for (const headers of [{}, { 'x-service-key': 'temp-order-key' }, { authorization: 'Bearer x' }]) {
    assert.throws(() => requireGateway(request({ ...headers, 'x-member-id': 'mem_1' })), { status: 401 });
  }
});

test('본문이 글자 중간에서 나뉘어 와도 한글이 깨지지 않고, 읽을 수 없는 경로는 400으로 답한다', async () => {
  const server = http.createServer(createHandler([route('POST', '/echo/{id}', async (req) => ({ status: 200, body: req.body }))])).listen(0);
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  const send = async (path: string, parts: Buffer[]) => {
    const req = http.request({ port, method: 'POST', path, headers: { ...fromGateway, 'content-type': 'application/json' } });
    const response = once(req, 'response') as Promise<[http.IncomingMessage]>;
    for (const part of parts) { req.write(part); await new Promise((r) => setTimeout(r, 20)); }
    req.end();
    const [res] = await response;
    return { status: res.statusCode, body: JSON.parse(Buffer.concat(await res.toArray()).toString()) };
  };
  try {
    const body = Buffer.from(JSON.stringify({ line1: '서울시' })), middle = body.indexOf(Buffer.from('울')) + 1;
    assert.deepEqual(await send('/api/v1/echo/1', [body.subarray(0, middle), body.subarray(middle)]), { status: 200, body: { line1: '서울시' } });
    assert.equal((await send('/api/v1/echo/%zz', [body])).status, 400);
  } finally {
    server.close();
  }
});

test('전달하는 API와 명세의 경로가 같고, 로그인 없이 부르는 API도 같다', () => {
  const spec = readFileSync('../../specs/openapi/storefront-bff.yaml', 'utf8').split('\ncomponents:')[0].split('\npaths:\n')[1];
  const listed = [...spec.matchAll(/^  (\/\S+):\n((?:(?!  \/).*\n?)*)/gm)].flatMap(([, path, block]) =>
    [...block.matchAll(/^    (get|put|post|patch|delete):\n((?:(?:      |    - ).*\n?)*)/gm)].map(([, method, body]) => `${/^      security: \[\]$/m.test(body) ? 'anyone' : 'member'} ${method.toUpperCase()} ${path}`));
  // BFF가 여러 서비스의 응답을 합쳐 만드는 API
  const composed = ['member POST /checkout', 'member POST /checkout/{orderId}/confirm', 'member GET /my-page', 'member GET /orders/{orderId}/tracking'];
  const relayed = RELAYED.map(([, access, method, path]) => `${access === 'anyone' ? 'anyone' : 'member'} ${method} ${path}`);
  assert.deepEqual(listed.filter((x) => !composed.includes(x)).sort(), relayed.sort());
});
