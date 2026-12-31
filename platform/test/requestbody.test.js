// 모의 서버를 부르기 전에 본문이 스펙과 다른 점을 알리는지 본다. 모의 서버는 어떤 본문에도 예시로 답한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { parse } from 'yaml';
import { workspace } from './support.js';
import { callMock } from '../lib/explore.js';
import { withExamples } from '../lib/mocks.js';
import { bodyProblems } from '../lib/contracts/requestbody.js';
import { restShape } from '../lib/contracts/shape.js';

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

for (const [label, flags, expected] of [
  ['true', { required: true }, ['body name', 'body price']],
  ['false', { required: false }, []],
  ['omitted', {}, []],
]) {
  test(`REST search keeps both allOf fields when requestBody.required is ${label}`, () => {
    const Base = { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] };
    const price = { type: 'object', properties: { price: { type: 'integer' } }, required: ['price'] };
    const schema = { allOf: [{ $ref: '#/components/schemas/Base' }, price] };
    const requestBody = { ...flags, content: { 'application/json': { schema } } };
    const spec = { components: { schemas: { Base } }, paths: { '/items': { post: { requestBody, responses: {} } } } };
    const result = restShape(spec, '/items', 'post');
    assert.deepEqual(result.inputs, expected);
    assert.deepEqual([...result.request.keys()].sort(), ['name', 'price']);
  });
}

test('Request diagnostics preserve decoded keys and typed path segments', () => {
  const number = { type: 'integer' };
  const object = (properties) => ({ type: 'object', properties });
  const schema = object({
    'region/zone': number, 'display~name': number, '~1': number,
    'a.b': number, a: object({ b: number }),
    attributes: object({ '0': number }), rows: { type: 'array', items: object({ count: number }) },
    'rows[0]': number, '': number,
  });
  const invalid = {
    'region/zone': 'x', 'display~name': 'x', '~1': 'x',
    'a.b': 'x', a: { b: 'x' }, attributes: { '0': 'x' }, rows: [{ count: 'x' }],
    'rows[0]': 'x', '': 'x',
  };
  const expected = ['["region/zone"]', '["display~name"]', '["~1"]', '["a.b"]', 'a.b',
    'attributes["0"]', 'rows[0].count', '["rows[0]"]', '[""]'].map((p) => p + ' must be integer');
  assert.deepEqual(bodyProblems({}, op(schema), invalid).sort(), expected.sort());
  assert.deepEqual(bodyProblems({}, op(schema), {
    'region/zone': 1, 'display~name': 1, '~1': 1, 'a.b': 1, a: { b: 1 },
    attributes: { '0': 1 }, rows: [{ count: 1 }], 'rows[0]': 1, '': 1,
  }), []);
});

test('Unknown field diagnostics distinguish literal and nested members', () => {
  const schema = { type: 'object', properties: {
    a: { type: 'object', properties: { known: { type: 'integer' } } },
    attributes: { type: 'object', properties: { known: { type: 'integer' } } },
    rows: { type: 'array', items: { type: 'object', properties: { known: { type: 'integer' } } } },
  } };
  const payload = { 'a.b': 1, a: { b: 1 }, attributes: { '0': 1 }, rows: [{ 'x/y': 1 }], '': 1 };
  assert.deepEqual(bodyProblems({}, op(schema), payload).sort(),
    ['["a.b"]', 'a.b', 'attributes["0"]', 'rows[0]["x/y"]', '[""]'].map((p) => p + ' is not in the spec').sort());
});

test('OpenAPI 3.1 request diagnostics use the tuple prefix and tail dialect', () => {
  const spec = { openapi: '3.1.0' };
  const object = (properties, required) => ({ type: 'object', properties, ...(required && { required }) });
  const string = { type: 'string' };
  const tuple = { type: 'array', prefixItems: [{ type: 'integer' }, string], items: false, minItems: 2, maxItems: 2 };
  assert.deepEqual(bodyProblems(spec, op(tuple), [1, 'a']), []);
  for (const jsonSchemaDialect of ['https://spec.openapis.org/oas/3.1/dialect/base', 'https://json-schema.org/draft/2020-12/schema']) {
    assert.deepEqual(bodyProblems({ ...spec, jsonSchemaDialect }, op(tuple), [1, 'a']), []);
    assert.notEqual(bodyProblems({ ...spec, jsonSchemaDialect }, op(tuple), ['a', 1]).length, 0);
  }
  // An unknown dialect is not a promise that the input has been validated.
  assert.deepEqual(bodyProblems({ ...spec, jsonSchemaDialect: 'https://example.org/custom' }, op(tuple), [1, 'a']), []);
  const document = { ...spec, info: { title: 'Fixture', version: '1.0.0' }, paths: { '/x': { post: { operationId: 'x', ...op(tuple), responses: { 200: { description: 'OK' } } } } } };
  const sample = withExamples(document).paths['/x'].post.requestBody.content['application/json'].examples.default.value;
  assert.deepEqual(bodyProblems(document, document.paths['/x'].post, sample), []);
  assert.match(bodyProblems(spec, op(tuple), ['a', 1]).join('; '), /\[0\] must be integer/);
  assert.notEqual(bodyProblems(spec, op(tuple), [1]).length, 0);
  assert.notEqual(bodyProblems(spec, op(tuple), [1, 'a', 2]).length, 0);
  assert.deepEqual(bodyProblems({ ...spec, components: { schemas: { Tuple: tuple } } }, op({ $ref: '#/components/schemas/Tuple' }), [1, 'a']), []);
  assert.deepEqual(bodyProblems(spec, op(true), {}), []);
  assert.notEqual(bodyProblems(spec, op(false), {}).length, 0);
  const mixed = { type: 'array', prefixItems: [object({ label: string })], items: object({ note: string }) };
  assert.deepEqual(bodyProblems(spec, op(mixed), [{ label: 'a' }]), []);
  assert.deepEqual(bodyProblems(spec, op(mixed), [{ label: 'a' }, { note: 'b' }]), []);
  assert.deepEqual(bodyProblems(spec, op(mixed), [{ typo: 'a' }, { typo: 'b' }]), ['[0].typo is not in the spec', '[1].typo is not in the spec']);
  const prefix = { type: 'array', prefixItems: [object({ label: { type: 'string', pattern: '^x$' }, serverId: { ...string, readOnly: true } }, ['label', 'serverId'])], items: false };
  assert.deepEqual(bodyProblems(spec, op(prefix), [{ label: 'a' }]), []);
});

test('OpenAPI 3.0 request diagnostic controls retain existing semantics', () => {
  const spec = { openapi: '3.0.3' };
  const schema = { type: 'object', required: ['id', 'amount', 'memo'], properties: {
    id: { type: 'string', readOnly: true }, amount: { type: 'integer', minimum: 0, exclusiveMinimum: true },
    memo: { type: 'string', nullable: true },
  } };
  assert.deepEqual(bodyProblems(spec, op(schema), { amount: 1, memo: null }), []);
  assert.deepEqual(bodyProblems(spec, op(schema), { amount: 0, memo: null }), ['amount must be > 0']);
});
