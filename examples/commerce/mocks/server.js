// 구현하지 않은 6개 서비스를 OpenAPI 스펙만으로 띄운다.
// 요청은 스펙으로 검증하고, 응답은 스펙의 example 또는 아래 handlers가 만든다.
import http from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { traced } from '@commerce/gateway';
import { OpenAPIBackend } from 'openapi-backend';
import { parse } from 'yaml';
import { contracts } from '../platform/lib/registry.js';

const SPECS = process.env.SPECS_DIR ?? fileURLToPath(new URL('../specs', import.meta.url));
// 고객 계정은 인증 서버에 있다. 가입하면 회원 서비스가 이 클라이언트로 계정을 만든다.
const { AUTH_URL = 'http://localhost:8180', AUTH_CLIENT_SECRET = 'member-temp-secret' } = process.env;
const PORTS = { member: 8091, catalog: 8092, search: 8093, cart: 8094, review: 8096, notification: 8099 };

// 마우스는 직매입 상품이고, 키보드와 장패드는 입점 셀러의 상품이다.
const SKUS = [
  { skuId: 'SKU-10023', productId: 'PRD-1002', barcode: '8801234567890', name: '무선 마우스 블랙', price: 15900, imageUrl: 'https://img.example.com/10023.jpg' },
  { skuId: 'SKU-10024', productId: 'PRD-1002', barcode: '8801234567891', name: '무선 마우스 화이트', price: 17900, imageUrl: 'https://img.example.com/10024.jpg' },
  { skuId: 'SKU-20001', productId: 'PRD-2001', barcode: '8809876543210', name: '기계식 키보드', price: 39000, imageUrl: 'https://img.example.com/20001.jpg', sellerId: 'SEL-100' },
  { skuId: 'SKU-30001', productId: 'PRD-3001', barcode: '8805555555550', name: '장패드', price: 12000, imageUrl: 'https://img.example.com/30001.jpg', sellerId: 'SEL-200' },
];
const problem = (status, code, detail) => ({ status, body: { type: 'about:blank', title: code, status, code, detail } });

const memberId = (email) => (email === 'a@example.com' ? 'mem_01JABC4T7K' : `mem_${createHash('sha256').update(email).digest('hex').slice(0, 12)}`);

/** 가입한 고객의 로그인 계정을 만든다. 토큰에는 memberId가 들어간다. 이미 있으면 false다. */
async function createAccount({ email, password }) {
  const token = await fetch(`${AUTH_URL}/realms/commerce/protocol/openid-connect/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'client_credentials', client_id: 'member', client_secret: AUTH_CLIENT_SECRET }) });
  if (!token.ok) throw new Error(`인증 서버 로그인 ${token.status}`);
  const created = await fetch(`${AUTH_URL}/admin/realms/commerce/users`, {
    method: 'POST', headers: { authorization: `Bearer ${(await token.json()).access_token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ username: email, email, enabled: true, emailVerified: true, attributes: { memberId: [memberId(email)] }, credentials: [{ type: 'password', value: password, temporary: false }] }),
  });
  if (!created.ok && created.status !== 409) throw new Error(`계정 만들기 ${created.status}`);
  return created.ok;
}

const handlers = {
  // 이메일마다 회원이 다르다. 스펙의 예시와 같은 회원은 a@example.com이다.
  registerMember: async (c) => {
    const { email, password, name } = c.request.requestBody;
    if (!(await createAccount({ email, password }))) return problem(409, 'EMAIL_TAKEN', '이미 가입한 이메일입니다.');
    return { status: 201, body: { memberId: memberId(email), email, name, grade: 'BASIC' } };
  },
  batchGetSkus: (c) => ({ status: 200, body: { items: SKUS.filter((s) => c.request.requestBody.skuIds.includes(s.skuId)) } }),
  getProduct: (c) => {
    const skus = SKUS.filter((s) => s.productId === c.request.params.productId);
    if (!skus.length) return problem(404, 'PRODUCT_NOT_FOUND', '상품이 없습니다.');
    return { status: 200, body: { productId: skus[0].productId, name: skus[0].name, description: '예시 상품입니다.', categoryId: 'CAT-10', imageUrl: skus[0].imageUrl,
      skus: skus.map(({ skuId, barcode, name, price }) => ({ skuId, barcode, name, price })) } };
  },
};

function reply(res, { status, body }) {
  if (body === undefined) return res.writeHead(status).end();
  res.writeHead(status, { 'content-type': status >= 400 ? 'application/problem+json' : 'application/json' }).end(JSON.stringify(body));
}

async function start(name, port) {
  const api = new OpenAPIBackend({ definition: parse(contracts(SPECS).find((s) => s.artifactId === `${name}-openapi`).content), apiRoot: '/api/v1', quick: false, ajvOpts: { formats: { int64: true, int32: true, 'date-time': true } } });
  api.registerSecurityHandler('serviceKey', (c) => {
    const caller = /^temp-(.+)-key$/.exec(c.request.headers['x-service-key'] ?? '')?.[1];
    if (!caller) return false;
    c.caller = caller;
    return true;
  });
  api.register({
    unauthorizedHandler: () => problem(401, 'UNAUTHENTICATED', '서비스 자격 증명이 필요합니다.'),
    validationFail: (c) => problem(400, 'INVALID_REQUEST', JSON.stringify(c.validation.errors)),
    notFound: () => problem(404, 'NOT_FOUND', '없는 경로입니다.'),
    methodNotAllowed: () => problem(404, 'NOT_FOUND', '없는 경로입니다.'),
    notImplemented: (c) => run(c, () => {
      const { status, mock } = c.api.mockResponseForOperation(c.operation.operationId);
      return { status, body: status === 204 ? undefined : mock };
    }),
  });
  const run = (c, fn) => (c.operation['x-allowed-callers'] && !c.operation['x-allowed-callers'].includes(c.caller)
    ? problem(403, 'CALLER_NOT_ALLOWED', `${c.caller} 서비스는 승인된 호출자가 아닙니다.`) : fn(c));
  await api.init();
  const known = new Set(api.getOperations().map((o) => o.operationId));
  for (const [id, fn] of Object.entries(handlers)) if (known.has(id)) api.register(id, (c) => run(c, fn));

  http.createServer(traced(name, async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString('utf8');
    const url = new URL(req.url, 'http://mock');
    try {
      reply(res, await api.handleRequest({ method: req.method, path: url.pathname, query: url.search.slice(1), headers: req.headers, body: raw ? JSON.parse(raw) : undefined }));
    } catch (e) { reply(res, problem(400, 'INVALID_REQUEST', String(e))); }
  })).listen(port, () => console.log(`${name} 모의 서버 :${port}`));
}

// 외부 PG. 요청 번호(Idempotency-Key)가 같으면 처음 결과를 돌려준다.
// pgToken이 pg_fail로 시작하면 거절하고, pg_lost로 시작하면 승인한 뒤 응답하지 않고 연결을 끊는다. POST /faults는 다음 환불을 몇 번 실패시킬지 정한다.
const approvals = new Map(), refunds = new Map();
let refundFailures = 0;
http.createServer(async (req, res) => {
  const chunks = []; for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  const body = JSON.parse(raw || '{}'), url = new URL(req.url, 'http://pg'), key = req.headers['idempotency-key'];
  if (url.pathname === '/approve') {
    const token = String(body.pgToken);
    if (token.startsWith('pg_fail')) return reply(res, { status: 402, body: { message: '한도 초과' } });
    if (!approvals.has(key)) approvals.set(key, { approvalId: key, transactionId: `pgtx_${randomUUID()}`, amount: body.amount, refundedAmount: 0, approvedAt: new Date().toISOString() });
    if (token.startsWith('pg_lost')) return req.socket.destroy();
    return reply(res, { status: 200, body: { transactionId: approvals.get(key).transactionId } });
  }
  if (url.pathname.startsWith('/approvals/')) {
    const found = approvals.get(url.pathname.slice('/approvals/'.length));
    return reply(res, found ? { status: 200, body: found } : { status: 404, body: { message: '승인되지 않은 요청' } });
  }
  if (url.pathname === '/transactions') return reply(res, { status: 200, body: { items: [...approvals.values()].filter((a) => a.approvedAt >= url.searchParams.get('from')) } });
  if (url.pathname === '/refund') {
    if (refundFailures > 0) { refundFailures--; return reply(res, { status: 503, body: { message: '점검 중' } }); }
    const target = [...approvals.values()].find((a) => a.transactionId === body.transactionId);
    if (!target || (!refunds.has(key) && target.refundedAmount + body.amount > target.amount)) return reply(res, { status: 422, body: { message: '환불할 수 없는 거래' } });
    if (!refunds.has(key)) { refunds.set(key, body.amount); target.refundedAmount += body.amount; }
    return reply(res, { status: 200, body: {} });
  }
  if (url.pathname === '/faults') { refundFailures = body.refundFailures; return reply(res, { status: 200, body: {} }); }
  reply(res, { status: 404, body: { message: '없는 경로' } });
}).listen(8090, () => console.log('PG 모의 서버 :8090'));

await Promise.all(Object.entries(PORTS).map(([n, p]) => start(n, p)));

// 컨테이너의 첫 프로세스는 신호를 직접 처리하지 않으면 강제 종료될 때까지 멈추지 않는다. 모의 서버는 남길 상태가 없어 바로 끝낸다.
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0));
