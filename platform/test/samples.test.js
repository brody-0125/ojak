// 모의 응답과 시험 요청에 쓰는 값이 스키마에 맞는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import Ajv from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { answer, mainResponse } from '../seopdari/mock.js';
import { runTest } from '../seopdari/tester.js';
import { createServer } from 'node:http';
import { parse } from 'yaml';
import { answerGraphql } from '../seopdari/graphql.js';
import { graphqlMock, withExamples } from '../lib/mockexamples.js';
import { sampleOf } from '../lib/sample.js';

const schemas = {
  Category: { type: 'object', required: ['name'], properties: { name: { type: 'string' }, parent: { $ref: '#/components/schemas/Category' }, children: { type: 'array', items: { $ref: '#/components/schemas/Category' } } } },
  Base: { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } },
  Order: { allOf: [{ $ref: '#/components/schemas/Base' }, { type: 'object', required: ['total'], properties: { total: { type: 'integer', minimum: 10 } } }] },
  Card: { type: 'object', required: ['kind', 'number'], properties: { kind: { type: 'string', enum: ['card'] }, number: { type: 'string', minLength: 12, maxLength: 16 } } },
  Bank: { type: 'object', required: ['kind', 'bank'], properties: { kind: { type: 'string', enum: ['bank'] }, bank: { type: 'string', maxLength: 3 } } },
};
const cases = {
  '자기 자신을 참조하는 타입': { $ref: '#/components/schemas/Category' },
  allOf: { $ref: '#/components/schemas/Order' },
  'oneOf 옆의 공통 필드': { type: 'object', required: ['at'], properties: { at: { type: 'string', format: 'date-time' } }, oneOf: [{ $ref: '#/components/schemas/Card' }, { $ref: '#/components/schemas/Bank' }] },
  'null을 허용하는 anyOf': { anyOf: [{ type: 'null' }, { $ref: '#/components/schemas/Bank' }] },
  '키가 정해지지 않은 객체': { type: 'object', additionalProperties: { type: 'integer' }, minProperties: 1 },
  '숫자의 범위와 배수': { type: 'array', minItems: 2, items: { type: 'number', exclusiveMinimum: 5, maximum: 50, multipleOf: 7 } },
  '1보다 작은 최댓값': { type: 'integer', maximum: -2 },
  '글자 수와 형식': { type: 'object', required: ['a', 'b', 'c'], properties: { a: { type: 'string', minLength: 20 }, b: { type: 'string', format: 'email' }, c: { type: ['string', 'null'], format: 'uri' } } },
  '같은 객체를 나누어 적은 allOf': { allOf: [{ type: 'object', properties: { x: { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] } } }, { type: 'object', properties: { x: { type: 'object', properties: { b: { type: 'string' } }, required: ['b'] } }, required: ['x'] }] },
  '조건을 나누어 적은 글자': { allOf: [{ type: 'string' }, { minLength: 12 }] },
  const: { type: 'object', required: ['v'], properties: { v: { const: 'fixed' } } },
};
for (const [name, schema] of Object.entries(cases)) {
  test(`스키마에 맞는 값을 만든다: ${name}`, () => {
    const ajv = new Ajv({ strict: false }); addFormats(ajv);
    const accepts = ajv.compile({ ...schema, components: { schemas } }), value = sampleOf({ components: { schemas } }, schema);
    assert.ok(accepts(value), `${JSON.stringify(value)}: ${JSON.stringify(accepts.errors)}`);
  });
}

const api = (responses, more = {}) => ({ openapi: '3.0.3', info: { title: 'x', version: '1' }, paths: { '/x': { post: { operationId: 'x', responses, ...more } } }, components: { schemas } });
test('성공 응답이 없는 API도 모의 서버가 답한다', () => {
  const call = (responses) => answer(withExamples(api(responses)), 'post', '/x', new URLSearchParams(), {});
  assert.deepEqual(call({ 302: { description: '' }, 404: { description: '' } }), { status: 302 });
  assert.equal(call({ '2XX': { description: '' } }).status, 200);
  assert.deepEqual(call({ default: { description: '', content: { 'application/json': { schema: { $ref: '#/components/schemas/Bank' } } } } }), { status: 200, type: 'application/json;charset=UTF-8', body: '{"kind":"bank","bank":"exa"}' });
  assert.equal(mainResponse({ 404: {}, 201: {}, 200: {} }).status, 200);
});

test('Prefer: code=<상태 코드>로 스펙에 있는 오류 응답을 골라 받는다', () => {
  const problem = { type: 'object', required: ['title', 'status'], properties: { title: { type: 'string', example: '충돌' }, status: { type: 'integer', example: 409 } } };
  const body = (schema) => ({ description: '', content: { 'application/problem+json': { schema } } });
  const doc = withExamples(api({ 200: { description: '' }, 404: body(problem), '5XX': body(problem), 409: { description: '', content: { 'application/problem+json': { schema: problem, example: { title: '품절', status: 422 } } } } }, { parameters: [{ name: 'q', in: 'query', required: true, schema: { type: 'string' } }] }));
  const call = (prefer, query = '') => { const { status, body, asked } = answer(doc, 'post', '/x', new URLSearchParams(query), prefer ? { prefer } : {}); return [status, asked, body?.startsWith('{') ? JSON.parse(body) : body]; };
  assert.deepEqual(call('code=404'), [404, true, { title: '충돌', status: 404 }], '필수 인자가 없어도 요청한 응답을 준다');
  assert.deepEqual(call('return=minimal, code=409'), [409, true, { title: '품절', status: 422 }], '스펙에 적은 예시는 바꾸지 않는다');
  assert.equal(call('code="503"')[0], 503);
  assert.deepEqual(call('code=418', 'q=1'), [400, undefined, 'The spec of this API has no 418 response. Responses in the spec: 200, 404, 409, 5XX']);
  for (const other of ['', 'respond-async', 'code=abc', 'barcode=404']) assert.equal(call(other, 'q=1')[0], 200, other);
});

test('계약 테스트: 적힌 성공 상태 가운데 어느 것이든 맞고, 폼 본문은 폼으로 보낸다', async () => {
  let status = 201; const bodies = [];
  const server = createServer(async (req, res) => { bodies.push((await req.toArray()).join('')); res.writeHead(status).end(); }).listen(0);
  try {
    await new Promise((r) => { server.once('listening', r); });
    const form = { requestBody: { content: { 'application/x-www-form-urlencoded': { schema: { type: 'object', properties: { grant: { type: 'string', example: 'a b' }, scope: { type: 'array', items: { type: 'string' } } } } } } } };
    const doc = withExamples(api({ 200: { description: '' }, 201: { description: '' } }, form)), run = async () => (await runTest(doc, { endpoint: `http://localhost:${server.address().port}` })).testCaseResults[0];
    assert.equal((await run()).success, true);
    assert.equal(bodies[0], 'grant=a+b&scope=example');
    status = 204;
    assert.match((await run()).testStepResults[0].message, /Expecting 200 or 201 but got 204/);
  } finally { server.close(); }
});

const answers = async (schema, query) => {
  const mock = graphqlMock({ owner: 'x', content: schema }), { operations } = parse(mock.examples);
  return JSON.parse(answerGraphql({ content: mock.schema, examples: operations }, { query }).body);
};
test('GraphQL: 깊은 타입, 여러 타입이 섞인 목록, 날짜 scalar도 스키마에 맞게 답한다', async () => {
  const schema = `scalar DateTime
type Query { page: Page! }
type Page { sections: [Section!]! }
union Section = Banner | Shelf
type Banner { at: DateTime! }
type Shelf { items: [Item!]! }
type Item { product: Product! }
type Product { price: Price!, related: [Product!]!, parent: Product }
type Price { currency: Currency! }
type Currency { code: String! }`;
  const { data } = await answers(schema, '{ page { sections { ... on Banner { at } ... on Shelf { items { product { price { currency { code } } parent { price { currency { code } } } } } } } } }');
  assert.deepEqual(data, { page: { sections: [{ at: '2026-01-01T00:00:00Z' }, { items: [{ product: { price: { currency: { code: 'example' } }, parent: null } }] }] } });
});
test('GraphQL: 서로를 참조하는 타입이 많아도 예시의 크기가 커지지 않는다', () => {
  const count = 12, types = Array.from({ length: count }, (_, i) => `type T${i} { ${Array.from({ length: count }, (__, j) => `f${j}: T${j}!`).join(' ')} }`);
  assert.ok(graphqlMock({ owner: 'x', content: `type Query { a: T0! }\n${types.join('\n')}` }).examples.length < 1_000_000);
});

test('객체와 배열 인자를 스펙의 방식으로 보내고, 모의 서버도 그렇게 받는다', async () => {
  const urls = [], server = createServer((req, res) => { urls.push(req.url); res.writeHead(200).end(); }).listen(0);
  try {
    await new Promise((r) => { server.once('listening', r); });
    const object = { type: 'object', properties: { owner: { type: 'string', example: 'kim' } } };
    const doc = withExamples(api({ 200: { description: '' } }, { parameters: [{ name: 'filter', in: 'query', required: true, style: 'deepObject', schema: object }, { name: 'page', in: 'query', required: true, schema: object }, { name: 'ids', in: 'query', required: true, explode: false, schema: { type: 'array', minItems: 2, items: { type: 'integer' } } }] }));
    await runTest(doc, { endpoint: `http://localhost:${server.address().port}` });
    assert.equal(decodeURIComponent(urls[0]), '/x?filter[owner]=kim&owner=kim&ids=1,1');
    assert.equal(answer(doc, 'post', '/x', new URL(`http://x${urls[0]}`).searchParams, {}).status, 200);
    assert.equal(answer(doc, 'post', '/x', new URLSearchParams('ids=1&owner=kim'), {}).status, 400);
  } finally { server.close(); }
});

test('요청 예시에는 readOnly 필드를, 응답 예시에는 writeOnly 필드를 넣지 않는다', () => {
  const content = { 'application/json': { schema: { type: 'object', properties: { id: { type: 'string', readOnly: true }, name: { type: 'string' }, password: { type: 'string', writeOnly: true } } } } };
  const { post } = withExamples(api({ 200: { description: '', content } }, { requestBody: { content } })).paths['/x'];
  assert.deepEqual([post.requestBody, post.responses[200]].map((x) => Object.keys(x.content['application/json'].examples.default.value)), [['name', 'password'], ['id', 'name']]);
});

test('pattern을 적은 필드의 예시는 그 정규식에 맞고, 다루지 않는 문법이면 기본 글자를 쓴다', () => {
  const patterns = ['^[A-Z]{3}-\\d{4}$', '^01[016789]-?\\d{3,4}-?\\d{4}$', '^(KRW|USD)$', '^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$', '^#(?:[0-9a-fA-F]{3}){1,2}$', '^[가-힣]{2,10}$', '^\\d{4}-(0[1-9]|1[0-2])$', '^v\\d+(\\.\\d+)*$', '^\\+?[1-9]\\d{1,14}$'];
  for (const pattern of patterns) assert.match(sampleOf({}, { type: 'string', pattern }), new RegExp(pattern));
  assert.deepEqual([sampleOf({}, { type: 'string', pattern: '^\\d+$', minLength: 12 }), sampleOf({}, { type: 'string', pattern: '^[a-z]+$', minLength: 3, maxLength: 4 })], ['0'.repeat(12), 'aaa']);
  for (const pattern of ['^(?!x)a', '(a)\\1', '(', 'a{5000}', '^\\p{L}+$']) assert.equal(sampleOf({}, { type: 'string', pattern }), 'example', pattern);
  const started = Date.now();
  assert.equal(sampleOf({}, { type: 'string', pattern: '^((a+)+)+$', minLength: 200 }).length, 200);
  assert.ok(Date.now() - started < 200);
});
test('타입을 적지 않은 필수 필드도 예시에 들어간다', () => {
  assert.deepEqual(sampleOf({}, { type: 'object', required: ['any', 'none'], properties: { any: {}, none: { type: 'null' }, free: {} } }), { any: 'example', none: null });
});
