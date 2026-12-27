// 같은 내용을 다르게 적은 OpenAPI도 같은 기준으로 판정하는지 본다. $ref로 나눈 파라미터와 응답, 이름을 붙이지 않은 스키마, 2XX와 default 응답.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { parse, stringify } from 'yaml';
import { workspace } from './support.js';
import { apiChanges, pairProblems, responseSchema, typeChanges } from '../lib/compatibility/compat.js';
import { subset } from '../lib/generation/codegen.js';
import { checkDraft } from '../lib/explore.js';
import { callPolicies } from '../lib/policy.js';
import { restShape } from '../lib/contracts/shape.js';

let w;
before(() => { w = workspace(); });
after(() => w.remove());

const json = (schema) => ({ description: 'ok', content: { 'application/json': { schema } } });
const object = (properties, required = []) => ({ type: 'object', properties, required });
const text = { type: 'string' }, number = { type: 'integer' };
/** 경로와 응답만 바꿔 만든 계약 */
const spec = ({ path = '/items/{id}', name = 'id', responses = { 200: json(object({ v: text })) }, schemas = {}, operation = {}, more = {} }) => ({ type: 'OPENAPI', artifactId: 'item-openapi', content: stringify({
  openapi: '3.0.3', info: { title: 'item', version: '1.0.0', contact: { name: '상품팀' } },
  paths: { [path]: { get: { operationId: 'getItem', parameters: [{ name, in: 'path', required: true, schema: text }], responses, ...operation } } }, components: { schemas, ...more },
}, { aliasDuplicateObjects: false }) });
const problems = (now, built) => pairProblems(spec(now), spec(built), { operations: ['getItem'], caller: 'order' }).map((p) => `${p.level} ${p.path}: ${p.message}`);

test('경로 변수의 이름만 바꾸면 보내는 주소가 같으므로 문제가 없다', () => {
  assert.deepEqual(problems({ path: '/items/{itemId}', name: 'itemId' }, {}), []);
  assert.deepEqual(typeChanges(spec({ path: '/items/{itemId}', name: 'itemId' }), spec({})), []);
  assert.match(problems({ path: '/goods/{id}' }, {})[0], /^block getItem: the address changed/);
});

test('헤더 이름은 대소문자만 바뀌면 같은 헤더다', () => {
  const header = (name, more) => ({ operation: { parameters: [{ name: 'id', in: 'path', required: true, schema: text }, { name, in: 'header', required: true, schema: text, ...more }] } });
  assert.deepEqual(problems(header('x-trace-id'), header('X-Trace-Id')), []);
  assert.deepEqual(problems(header('x-trace-id', { schema: number }), header('X-Trace-Id')), ['block getItem x-trace-id: type string is read as integer']);
});
test('2XX로 묶어 적은 응답은 200과 201을 모두 설명한다', () => {
  const range = { responses: { '2XX': json(object({ v: text })) } };
  assert.deepEqual(problems({ responses: { 200: json(object({ v: text })), 201: json(object({ v: text })) } }, range), []);
  assert.match(problems({ responses: { 201: json(object({ v: number })) } }, range)[0], /^block getItem response\.v|^block getItem response v|type integer is read as string/);
});

test('default만 적은 응답은 성공 응답으로 비교하고, 성공 응답이 따로 있으면 오류 응답으로 본다', () => {
  const only = (v) => ({ responses: { default: json(object({ v })) } });
  assert.equal(problems(only(number), only(text)).length, 1);
  assert.equal(typeChanges(spec(only(number)), spec(only(text))).length, 1);
  assert.deepEqual(Object.keys(responseSchema(spec(only(text)), 'getItem').properties), ['v']);
  const both = (v) => ({ responses: { 200: json(object({ v: text })), default: json(object({ v })) } });
  assert.deepEqual(problems(both(number), both(text)), []);
  const doc = { info: {}, paths: { '/a': { get: only(text) } } };
  assert.deepEqual(restShape(doc, '/a', 'get').leaves, ['v']);
});

test('자기 자신을 참조하는 필드를 allOf의 여러 곳에 적어도 비교가 끝난다', { timeout: 20_000 }, () => {
  const node = { $ref: '#/components/schemas/Node' };
  const tree = (v) => ({ responses: { 200: json(node) }, schemas: { Node: { allOf: [object({ child: node, left: node }), object({ child: node, v }), object({ child: node, left: node })] } } });
  assert.deepEqual(problems(tree(text), tree(text)), []);
  assert.deepEqual(typeChanges(spec(tree(text)), spec(tree(text))), []);
  assert.equal(problems(tree(number), tree(text)).filter((p) => /integer is read as string/.test(p)).length, 1);
});

test('oneOf를 두 번 적은 allOf는 양쪽의 변경을 모두 찾는다', () => {
  const kind = (name, type) => object({ [name]: type }, [name]);
  const two = (d) => ({ responses: { 200: json({ allOf: [{ oneOf: [kind('a', text), kind('b', text)] }, { oneOf: [kind('c', text), kind('d', d)] }] }) } });
  assert.deepEqual(problems(two(text), two(text)), []);
  const found = problems(two(number), two(text));
  assert.deepEqual(found, ['block getItem response.d: type integer is read as string']);
  assert.deepEqual(apiChanges(spec(two(text)), spec(two(text))), []);
});

const violations = async (made) => (await checkDraft(w.catalog(), { id: 'point-openapi', content: spec(made).content })).contracts.flatMap((c) => c.ruleViolations ?? []);
const email = { ...text, 'x-privacy': 'direct' };

test('components에 둔 응답에 개인정보가 있어도 호출자를 확인한다', async () => {
  const [found, ...others] = await violations({ responses: { 200: { $ref: '#/components/responses/Item' } }, more: { responses: { Item: json(object({ email })) } } });
  assert.match(found.message, /returns personal data needs callers.*email/);
  assert.deepEqual(others, []);
});

test('components나 경로에 둔 본인 확인 헤더도 읽는다', async () => {
  const header = { name: 'X-Member-Id', in: 'header', required: true, schema: text }, body = { 200: json(object({ email })) };
  const made = spec({ responses: body }).content;
  assert.equal((await violations({ responses: body })).length, 1);
  assert.deepEqual(await violations({ responses: body, operation: { parameters: [{ name: 'id', in: 'path', required: true, schema: text }, { $ref: '#/components/parameters/Member' }] }, more: { parameters: { Member: header } } }), []);
  const shared = made.replace('    get:', '    parameters: [{ name: X-Member-Id, in: header, required: true, schema: { type: string } }]\n    get:');
  assert.deepEqual((await checkDraft(w.catalog(), { id: 'point-openapi', content: shared })).contracts.flatMap((c) => c.ruleViolations ?? []), []);
});

test('이름을 붙이지 않고 본문에 바로 적은 스키마에서도 표시하지 않은 개인정보를 찾는다', async () => {
  for (const made of [{ responses: { 200: json(object({ recipientPhone: text })) } }, { responses: { 200: { $ref: '#/components/responses/Item' } }, more: { responses: { Item: json(object({ recipientPhone: text })) } } }]) {
    const found = await violations(made);
    assert.deepEqual(found.map((v) => v.message), ['A field that looks like personal data has no x-privacy: recipientPhone. Write none, indirect or direct in specs/openapi/point.overlay.yaml']);
    assert.ok(found[0].line > 1);
  }
});

test('components에 둔 Idempotency-Key를 받는 API는 다시 보낼 수 있다', () => {
  const doc = { paths: { '/items': { post: { operationId: 'createItem', parameters: [{ $ref: '#/components/parameters/Key' }] } } }, components: { parameters: { Key: { name: 'Idempotency-Key', in: 'header', required: true } } } };
  const [row] = callPolicies('item', doc, ['createItem'], {}, { defaults: { timeoutMs: 3000, attemptMs: 1000, attempts: 2 }, limits: { timeoutMs: 10_000, attempts: 3 } });
  assert.equal(row.attempts, 2);
});

test('allOf로 나누어 적은 본문의 필수 필드도 필요한 입력으로 보여 준다', () => {
  const doc = { info: {}, components: { schemas: { Base: object({ name: text }, ['name']) } }, paths: { '/items': { post: { responses: {}, requestBody: { content: { 'application/json': { schema: { allOf: [{ $ref: '#/components/schemas/Base' }, object({ price: number }, ['price'])] } } } } } } } };
  assert.deepEqual(restShape(doc, '/items', 'post').inputs, ['body name', 'body price']);
});

test('readOnly 필드는 요청에서, writeOnly 필드는 응답에서 빼고 비교한다', () => {
  const item = (more, required = []) => ({ schemas: { Item: object({ name: text, ...more }, ['name', ...required]) }, responses: { 200: json({ $ref: '#/components/schemas/Item' }) }, operation: { requestBody: { required: true, ...json({ $ref: '#/components/schemas/Item' }) } } });
  const plain = item({}), id = { ...text, readOnly: true }, secret = { ...text, writeOnly: true };
  assert.deepEqual(problems(item({ id }, ['id']), plain), []);
  assert.deepEqual(problems(item({ id: { allOf: [text], readOnly: true } }, ['id']), plain), []);
  assert.deepEqual(problems(item({ id: text }, ['id']), item({ id }, ['id'])), ['block getItem request.id: a required field is missing']);
  assert.deepEqual(problems(item({ id }, ['id']), item({ id: text }, ['id'])), ['warn getItem request.id: this field became readOnly, so the value you send is ignored']);
  // 응답에서 사라지는 것과 같다.
  assert.deepEqual(problems(item({ secret }, ['secret']), item({ secret: text }, ['secret'])), ['block getItem response.secret: a required field is missing']);
  assert.deepEqual(problems(item({ secret: { ...secret, type: 'integer' } }, ['secret']), item({ secret }, ['secret'])), ['block getItem request.secret: type string is read as integer']);
  assert.deepEqual(restShape(parse(spec(item({ id }, ['id'])).content), '/items/{id}', 'get').inputs, ['path id', 'body name']);
});

test('스키마의 안쪽이나 다른 API를 가리키는 $ref도 쓰는 API만 남긴 스펙에서 읽을 수 있다', () => {
  const price = object({ amount: number }, ['amount']), Item = object({ name: text, price }, ['price']);
  const built = parse(spec({ schemas: { Item }, responses: { 200: json(object({ price: { $ref: '#/components/schemas/Item/properties/price' }, id: { $ref: '#/paths/~1other~1%7Bkey%7D/get/parameters/0/schema' } }, ['price'])) } }).content);
  built.paths['/other/{key}'] = { get: { operationId: 'getOther', parameters: [{ name: 'key', in: 'path', required: true, schema: number }], responses: { 200: json(text) } } };
  const made = subset(built, ['getItem']);
  assert.deepEqual(Object.keys(made.paths), ['/items/{id}']);
  assert.deepEqual(made.paths['/items/{id}'].get.responses[200].content['application/json'].schema.properties, { price, id: number });
  const narrow = subset(built, ['getItem'], { getItem: ['price.amount'] });
  assert.deepEqual(Object.keys(responseSchema({ content: stringify(narrow, { aliasDuplicateObjects: false }) }, 'getItem').properties), ['price']);
  // 자기 자신을 안에 담은 자리는 펼칠 수 없다.
  built.components.schemas.Node = object({ child: object({ next: { $ref: '#/components/schemas/Node/properties/child' } }) });
  assert.throws(() => subset(built, ['getItem']), /Node\/properties\/child contains itself\. Give the schema a name/);
});
