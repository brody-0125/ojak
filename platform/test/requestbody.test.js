// 모의 서버를 부르기 전에 본문이 스펙과 다른 점을 알리는지 본다. 모의 서버는 어떤 본문에도 예시로 답한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { parse } from 'yaml';
import { workspace } from './support.js';
import { callMock } from '../lib/explore.js';
import { withExamples } from '../lib/mocks.js';
import { bodyProblems } from '../lib/contracts/requestbody.js';

let w;
before(() => { w = workspace(); });
after(() => w.remove());

const op = (schema, more) => ({ requestBody: { required: true, content: { 'application/json': { schema } }, ...more } });
const item = { type: 'object', required: ['id', 'count'], properties: { id: { type: 'string', readOnly: true }, count: { type: 'integer', minimum: 0, exclusiveMinimum: true }, next: { $ref: '#/components/schemas/Item' }, memo: { type: 'string', nullable: true, pattern: '^(a+)+$' } } };
const doc = { components: { schemas: { Item: item }, requestBodies: { Shared: op({ $ref: '#/components/schemas/Item' }).requestBody } } };
const found = (body, given = op({ $ref: '#/components/schemas/Item' })) => bodyProblems(doc, given, body);

test('스펙의 예시로 만든 본문은 모두 통과한다', () => {
  let checked = 0;
  const all = [...w.catalog().docs].filter(([id]) => id.endsWith('-openapi')).map(([, d]) => d);
  for (const spec of [...all, parse(readFileSync(new URL('./fixtures/media.openapi.yaml', import.meta.url), 'utf8'))]) {
    const filled = withExamples(spec);
    for (const [path, methods] of Object.entries(filled.paths)) for (const [method, one] of Object.entries(methods)) {
      const type = Object.keys(one.requestBody?.content ?? {})[0];
      if (!type?.includes('json')) continue;
      assert.deepEqual(bodyProblems(spec, spec.paths[path][method], one.requestBody.content[type].examples.default.value), [], one.operationId);
      checked++;
    }
  }
  assert.ok(checked >= 40);
});
test('없는 필드, 빠진 필드, 다른 타입을 위치와 함께 알린다', () => {
  assert.deepEqual(found({ count: 1, next: { count: 1, memo: null } }), []);
  assert.deepEqual(found({ count: '1', next: { cuont: 1 } }), ['next.cuont is not in the spec', 'count must be integer', "next must have required property 'count'"]);
  assert.deepEqual(found([{ count: 0 }], op({ type: 'array', items: { $ref: '#/components/schemas/Item' } })), ['[0].count must be > 0']);
  assert.deepEqual(found({}, { requestBody: { $ref: '#/components/requestBodies/Shared' } }), ["the body must have required property 'count'"]);
});
test('정수가 형식의 범위를 넘으면 알린다', () => {
  assert.deepEqual([2 ** 31 - 1, 2 ** 31].map((n) => found({ n }, op({ type: 'object', properties: { n: { type: 'integer', format: 'int32' } } }))), [[], ['n must match format "int32"']]);
});
test('본문이 필요한 API에 빠뜨리거나, 받지 않는 API에 보내면 알린다', () => {
  assert.deepEqual([found(undefined), found(undefined, {}), found({}, {}), found(undefined, op({}, { required: false }))], [['it is required'], [], ['this API takes no body'], []]);
});
test('오래 걸리는 정규식을 적은 스펙에서도 바로 답한다', () => {
  const started = Date.now();
  assert.deepEqual(found({ count: 1, memo: `${'a'.repeat(40)}!` }), []);
  assert.ok(Date.now() - started < 1000);
});
test('call_mock은 요청을 보내기 전에 본문의 문제와 스펙의 예시를 알린다', async () => {
  const call = (body) => callMock(w.catalog(), { id: 'order-openapi', operation: 'createOrder', params: { 'X-Member-Id': 'm', 'Idempotency-Key': 'k' }, body });
  await assert.rejects(call({ items: [{ skuId: 'a', qty: 1 }] }), /body differs from the spec: items\[0\]\.qty is not in the spec; .*A body with the examples in the spec: \{"items":\[\{"skuId":"SKU-10023"/);
  await assert.rejects(call(), /it is required/);
});
