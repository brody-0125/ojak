import assert from 'node:assert/strict';
import { test } from 'node:test';
import { meaningChanges } from '../lib/compatibility/meaning.js';
import { deployReport } from '../lib/explore.js';
import Ajv2020 from 'ajv/dist/2020.js';
import { apiChanges, canRead, newlyRequired, operationSchemas, pairProblems, protoSchema, responseSchema, typeChanges } from '../lib/compatibility/compat.js';

const event = (properties, required = []) => ({ type: 'object', properties, required });
const text = { type: 'string' };
const levels = (writer, reader) => canRead(writer, reader).map((p) => `${p.level} ${p.path}`);

test('발행자가 더한 항목은 구독자를 깨뜨리지 않는다', () => assert.deepEqual(levels(event({ a: text, b: text }, ['a', 'b']), event({ a: text }, ['a'])), []));
test('구독자가 필수로 읽는 항목이 없거나 선택으로 바뀌면 깨진다', () => {
  assert.deepEqual(levels(event({}), event({ a: text }, ['a'])), ['block a']);
  assert.deepEqual(levels(event({ a: text }), event({ a: text }, ['a'])), ['block a']);
});
test('선택 항목이 없으면 주의만 준다', () => assert.deepEqual(levels(event({}), event({ a: text })), ['warn a']));
test('안쪽 항목의 타입, 숫자 크기, 모르는 값을 찾는다', () => {
  const nested = (schema) => event({ lines: { type: 'array', items: event({ v: schema }) } });
  assert.deepEqual(levels(nested({ type: 'integer' }), nested(text)), ['block lines[].v']);
  assert.deepEqual(levels(nested({ type: 'integer', format: 'int64' }), nested({ type: 'integer', format: 'int32' })), ['block lines[].v']);
  assert.deepEqual(levels(nested({ ...text, enum: ['A', 'B'] }), nested({ ...text, enum: ['A'] })), ['block lines[].v']);
});

const kinds = (values) => protoSchema(`syntax = "proto3"; package p; enum Kind { UNKNOWN = 0; ${values} } message M { Kind kind = 1; }`);
const proto = (fields) => protoSchema(`syntax = "proto3"; package p; message M { ${fields} }`);
test('Protobuf: 번호를 reserved로 남겨도 구독자가 쓰는 필드를 지우면 깨진다', () => {
  assert.deepEqual(levels(proto('reserved 2; string a = 1;'), proto('string a = 1; string b = 2;')), ['block b']);
  assert.deepEqual(levels(proto('string a = 3;'), proto('string a = 1;')), ['block a']);
});

const api = (operation, access = {}) => ({ type: 'OPENAPI', content: JSON.stringify({ openapi: '3.0.3', paths: { '/x': { post: { operationId: 'x', ...access, ...operation } } } }) });
const body = (schema) => ({ content: { 'application/json': { schema } } });
const use = { caller: 'a', operations: ['x'] };
test('API: 요청은 제공자가, 응답은 사용자가 읽는 방향으로 비교한다', () => {
  const op = (request, response) => api({ requestBody: body(request), responses: { 200: body(response) } });
  const before = op(event({ a: text }, ['a']), event({ r: text }, ['r']));
  assert.deepEqual(pairProblems(op(event({ a: text }, ['a']), event({ r: text, s: text }, ['r', 's'])), before, use), []);
  assert.equal(pairProblems(op(event({ a: text, b: text }, ['a', 'b']), event({ r: text }, ['r'])), before, use)[0].path, 'x request.b');
  assert.equal(pairProblems(op(event({ a: text }, ['a']), event({})), before, use)[0].path, 'x response.r');
});
test('API: 쓰지 않는 API의 변경은 무시하고, 승인이 없으면 막는다', () => {
  const before = api({ responses: { 204: {} } });
  assert.deepEqual(pairProblems(api({ operationId: 'y', responses: {} }), before, { caller: 'a', operations: [] }), []);
  const restricted = api({ responses: { 204: {} } }, { 'x-allowed-callers': ['b'] });
  assert.equal(pairProblems(restricted, before, use)[0].message, 'the caller is not approved');
});

const integer = { type: 'integer' }, date = { ...text, format: 'date' };
const response = (schema, components = {}) => ({ type: 'OPENAPI', content: JSON.stringify({ openapi: '3.1.0', paths: { '/x': { get: { operationId: 'x', responses: { 200: body(schema) } } } }, components }) });
const blocks = (now, built) => pairProblems(now, built, use).filter((p) => p.level === 'block').map((p) => p.path);
/** 이름, 새 스키마, 사용자가 코드를 만든 스키마, 막혀야 하는 곳 */
const CHANGES = [
  ['allOf 안에서 지운 필드', { allOf: [event({ b: text }, ['b'])] }, { allOf: [event({ a: text, b: text }, ['a', 'b'])] }, ['x response.a']],
  ['oneOf에 하나뿐인 종류의 타입', { oneOf: [event({ a: integer }, ['a'])] }, { oneOf: [event({ a: text }, ['a'])] }, ['x response.a']],
  ['oneOf에 새로 생긴 종류', { oneOf: [event({ card: text }, ['card']), event({ bank: text }, ['bank'])] }, { oneOf: [event({ card: text }, ['card']), event({ point: text }, ['point'])] }, ['x response']],
  ['oneOf 옆에 공통으로 적은 필드', { ...event({ id: integer }, ['id']), oneOf: [event({ a: text }), event({ b: text })] }, { ...event({ id: text }, ['id']), oneOf: [event({ a: text }), event({ b: text })] }, ['x response.id']],
  ['map의 값 타입', { type: 'object', additionalProperties: integer }, { type: 'object', additionalProperties: text }, ['x response{}']],
  ['null을 허용하게 된 필드(3.0)', event({ a: { ...text, nullable: true } }, ['a']), event({ a: text }, ['a']), ['x response.a']],
  ['null을 허용하게 된 필드(3.1)', event({ a: { type: ['string', 'null'] } }, ['a']), event({ a: text }, ['a']), ['x response.a']],
  ['date에서 date-time으로', event({ a: { ...text, format: 'date-time' } }), event({ a: date }), ['x response.a']],
  ['바꾸지 않은 3.1의 null 허용', event({ a: { type: ['string', 'null'] } }), event({ a: { type: ['string', 'null'] } }), []],
  ['표기만 바꾼 null 허용', event({ a: { anyOf: [text, { type: 'null' }] } }), event({ a: { ...text, nullable: true } }), []],
  ['null을 더는 보내지 않음', event({ a: text }), event({ a: { type: ['string', 'null'] } }), []],
  ['날짜를 문자열로 읽음', event({ a: date }), event({ a: text }), []],
];
for (const [name, now, built, expected] of CHANGES) test(`API 응답: ${name}`, () => assert.deepEqual(blocks(response(now), response(built)), expected));

test('API: $ref로 적은 응답과 파라미터, path에 적은 공통 파라미터도 비교한다', () => {
  const doc = (item, components) => ({ type: 'OPENAPI', content: JSON.stringify({ openapi: '3.0.3', paths: { '/x': item }, components }) });
  const shared = (schema) => doc({ get: { operationId: 'x', responses: { 200: { $ref: '#/components/responses/R' } } } }, { responses: { R: body(schema) } });
  assert.deepEqual(blocks(shared(event({ b: text })), shared(event({ a: text }, ['a']))), ['x response.a']);
  const get = { operationId: 'x', responses: { 204: {} } }, q = { in: 'query', name: 'q', required: true, schema: text };
  const plain = doc({ get });
  assert.deepEqual(blocks(doc({ parameters: [q], get }), plain), ['x q']);
  const byRef = doc({ get: { ...get, parameters: [{ $ref: '#/components/parameters/Q' }] } }, { parameters: { Q: q } });
  assert.deepEqual(blocks(byRef, plain), ['x q']);
  assert.deepEqual(blocks(byRef, byRef), []);
});
test('자기 자신을 참조하는 타입도 끝까지 비교하고 멈춘다', () => {
  const tree = (name) => response({ $ref: '#/components/schemas/Node' }, { schemas: { Node: event({ [name]: text, children: { type: 'array', items: { $ref: '#/components/schemas/Node' } } }, [name]) } });
  assert.deepEqual(blocks(tree('a'), tree('a')), []);
  assert.deepEqual(blocks(tree('b'), tree('a')), ['x response.a']);
  assert.deepEqual(levels(proto('string a = 1; M next = 2;'), proto('string a = 1; M next = 2;')), []);
  assert.deepEqual(levels(proto('M next = 2;'), proto('string a = 1; M next = 2;')), ['block a']);
});
test('Protobuf: 모든 숫자 타입과 map을 읽고, 전송 방식이나 범위가 달라지면 막는다', () => {
  for (const type of ['uint32', 'uint64', 'sint32', 'sint64', 'fixed32', 'fixed64', 'sfixed32', 'sfixed64', 'float', 'double', 'bool', 'bytes']) assert.deepEqual(levels(proto(`${type} a = 1;`), proto(`${type} a = 1;`)), [], type);
  for (const [now, built] of [['uint32', 'int32'], ['int32', 'sint32'], ['float', 'double'], ['map<string, int64>', 'map<string, string>'], ['map<int32, string>', 'map<string, string>'], ['int32', 'map<string, int32>']]) {
    assert.equal(levels(proto(`${now} a = 1;`), proto(`${built} a = 1;`)).length, 1, `${now}를 ${built}로 읽음`);
  }
  assert.deepEqual(levels(proto('int32 a = 1;'), proto('int64 a = 1;')), []);
});
test('이벤트에 더한 필수 필드만 고른다', () => {
  const contract = (schema) => ({ type: 'JSON', content: JSON.stringify(schema) });
  const before = contract(event({ a: text, b: text, lines: { type: 'array', items: event({ sku: text }, ['sku']) } }, ['a']));
  const after = contract(event({ a: text, b: text, c: text, d: text, lines: { type: 'array', items: event({ sku: text, qty: integer }, ['sku', 'qty']) } }, ['a', 'b', 'c']));
  assert.deepEqual(newlyRequired(before, after), ['b', 'c', 'lines[].qty']);
  assert.deepEqual(newlyRequired(before, before), []);
});

/** 요청 본문이 schema인 API. more에는 바꿔 볼 부분을 적는다. */
const takes = (schema, more = {}, components = {}) => ({ type: 'OPENAPI', content: JSON.stringify({ openapi: '3.1.0', paths: { '/x': { post: { operationId: 'x', requestBody: body(schema), responses: { 204: {} }, ...more } } }, components }) });
const all = (now, built) => pairProblems(now, built, use).map((p) => `${p.level} ${p.path}`);
const one = (schema) => event({ a: schema });
/** 이름, 새 요청 스키마, 이전 요청 스키마, 나와야 하는 문제. 두 스키마를 바꾸면 조건이 느슨해진 것이라 문제가 없어야 한다. */
const STRICTER = [
  ['maxLength가 줄어듦', one({ ...text, maxLength: 10 }), one({ ...text, maxLength: 50 }), ['block x request.a']],
  ['minLength가 생김', one({ ...text, minLength: 1 }), one(text), ['block x request.a']],
  ['maximum이 생김', one({ ...integer, maximum: 5 }), one(integer), ['block x request.a']],
  ['경계를 뺀 범위(3.0)', one({ type: 'number', maximum: 5, exclusiveMaximum: true }), one({ type: 'number', maximum: 5 }), ['block x request.a']],
  ['경계를 뺀 범위(3.1)', one({ type: 'number', exclusiveMinimum: 0 }), one({ type: 'number', minimum: 0 }), ['block x request.a']],
  ['minItems가 생김', one({ type: 'array', items: text, minItems: 1 }), one({ type: 'array', items: text }), ['block x request.a']],
  ['배열 안의 조건', one({ type: 'array', items: { ...text, maxLength: 3 } }), one({ type: 'array', items: text }), ['block x request.a[]']],
  ['allOf 안의 조건', one({ allOf: [{ ...text, maxLength: 9 }, { maxLength: 5 }] }), one({ ...text, maxLength: 9 }), ['block x request.a']],
  ['multipleOf가 생김', one({ ...integer, multipleOf: 10 }), one({ ...integer, multipleOf: 5 }), ['block x request.a']],
  ['uniqueItems가 생김', one({ type: 'array', items: text, uniqueItems: true }), one({ type: 'array', items: text }), ['block x request.a']],
  ['pattern이 생김', one({ ...text, pattern: '^A' }), one(text), ['block x request.a']],
];
for (const [name, now, built, expected] of STRICTER) test(`API 요청의 조건: ${name}`, () => {
  assert.deepEqual(all(takes(now), takes(built)), expected);
  assert.deepEqual(all(takes(built), takes(now)), []);
  assert.deepEqual(all(takes(now), takes(now)), []);
});
test('API 요청의 조건: 표기만 다르거나, 보내는 값이 정해져 있고 조건에 맞으면 문제로 보지 않는다', () => {
  assert.deepEqual(all(takes(one({ ...integer, exclusiveMaximum: 10 })), takes(one({ ...integer, maximum: 9 }))), []);
  assert.deepEqual(all(takes(one({ ...text, minLength: 0 })), takes(one(text))), []);
  assert.deepEqual(all(takes(one({ ...text, maxLength: 3, pattern: '^[A-Z]+$' })), takes(one({ ...text, enum: ['ABC'] }))), []);
  assert.deepEqual(all(takes(one({ ...text, maxLength: 2 })), takes(one({ ...text, enum: ['ABC'] }))), ['block x request.a']);
});
test('API 요청의 조건: 어느 쪽이 엄격한지 계산할 수 없으면 확인하라고 알린다', () => {
  assert.deepEqual(all(takes(one({ ...text, pattern: '^A' })), takes(one({ ...text, pattern: '^B' }))), ['warn x request.a']);
  assert.deepEqual(all(takes(one({ ...text, format: 'email' })), takes(one(text))), ['warn x request.a']);
});
test('API 요청: 받지 않게 된 필드는 거절되면 막고, 무시되면 확인하라고 알린다', () => {
  const before = takes(event({ a: text, b: text }));
  assert.deepEqual(all(takes({ ...event({ a: text }), additionalProperties: false }), before), ['block x request.b']);
  assert.deepEqual(all(takes(event({ a: text })), before), ['warn x request.b']);
});
test('API 요청: 본문이 필수가 되거나 content type이 바뀌면 막는다', () => {
  const plain = takes(one(text)), none = takes(one(text), { requestBody: undefined }), required = takes(one(text), { requestBody: { required: true, ...body(one(text)) } });
  assert.deepEqual([all(required, plain), all(required, none), all(plain, none), all(plain, required)], [['block x request'], ['block x request'], [], []]);
  assert.deepEqual(all(none, plain), ['warn x request']);
  assert.deepEqual(all(takes(one(text), { requestBody: { content: { 'multipart/form-data': { schema: one(text) } } } }), plain), ['block x request']);
  assert.deepEqual(all(takes(one(text), { requestBody: { content: { 'text/csv': {}, 'application/json; charset=utf-8': { schema: one(text) } } } }), plain), []);
});
test('API 파라미터: 배열을 적는 방식과 조건을 비교하고, 없어진 파라미터를 알린다', () => {
  const list = (more) => takes(one(text), { parameters: [{ name: 'q', in: 'query', schema: { type: 'array', items: text }, ...more }] });
  assert.deepEqual(all(list({ explode: false }), list()), ['block x q']);
  assert.deepEqual(all(list({ explode: true, style: 'form' }), list()), []);
  assert.deepEqual(all(list({ schema: { type: 'array', items: text, maxItems: 5 } }), list()), ['block x q']);
  assert.deepEqual(all(takes(one(text)), list()), ['warn x q']);
});
test('API 인증: 이름이 아니라 방식과 scope를 비교한다', () => {
  const key = { type: 'apiKey', in: 'header', name: 'X-Service-Key' }, oauth = { type: 'oauth2', flows: {} };
  const secured = (security, securitySchemes) => takes(one(text), { security }, { securitySchemes });
  const before = secured([{ k: [] }], { k: key });
  assert.deepEqual(all(before, takes(one(text))), ['block x']);
  assert.deepEqual(all(takes(one(text)), before), []);
  assert.deepEqual(all(secured([{ renamed: [] }], { renamed: { ...key, name: 'x-service-key' } }), before), []);
  assert.deepEqual(all(secured([{ k: [] }], { k: { ...key, name: 'X-Other' } }), before), ['block x']);
  assert.deepEqual(all(secured([{ o: ['read', 'write'] }], { o: oauth }), secured([{ o: ['read'] }], { o: oauth })), ['block x']);
  assert.deepEqual(all(before, secured([{ k: [] }, { o: [] }], { k: key, o: oauth })), ['warn x']);
});
test('API 응답: 헤더와 content type을 비교한다', () => {
  const gives = (r) => takes(one(text), { responses: { 200: { ...body(one(text)), ...r } } }), etag = (required) => gives({ headers: { ETag: { required, schema: text } } });
  assert.deepEqual(all(gives({}), etag(true)), ['block x response header ETag']);
  assert.deepEqual(all(gives({}), etag(false)), ['warn x response header ETag']);
  assert.deepEqual(all(gives({ headers: { etag: { required: true, schema: text } } }), etag(true)), []);
  assert.deepEqual(all(gives({ content: { 'text/csv': { schema: text } } }), gives({})), ['block x response']);
  assert.deepEqual(all(gives({ content: { 'application/hal+json': { schema: one(text) } } }), gives({})), []);
});
test('API: springdoc이 적는 */*는 JSON으로 읽는다', () => {
  const as = (type, schema = one(text)) => takes(one(text), { requestBody: { content: { [type]: { schema } } }, responses: { 200: { content: { [type]: { schema } } } } });
  for (const [now, built] of [['*/*', 'application/json'], ['application/json', '*/*'], ['application/*', '*/*'], ['*/*', '*/*']]) assert.deepEqual(all(as(now), as(built)), [], `${built} -> ${now}`);
  assert.deepEqual(all(as('*/*', event({})), as('*/*', event({ a: text }, ['a']))).filter((p) => p.includes('response')), ['block x response.a']);
  assert.deepEqual(responseSchema({ content: JSON.stringify({ paths: { '/x': { get: { operationId: 'x', responses: { 200: { content: { 'application/xml': { schema: { type: 'object' } }, '*/*': { schema: text } } } } } } } }) }, 'x'), text);
});
test('자리마다 타입이 다른 배열은 자리별로 비교한다', () => {
  const pair = (...prefixItems) => event({ p: { type: 'array', prefixItems } }), list = event({ p: { type: 'array', items: text } }), int = { type: 'integer' };
  assert.deepEqual(levels(pair(text, text), pair(text, int)), ['block p[1]']);
  assert.deepEqual(levels(pair(text, int), list), ['block p[1]']);
  assert.deepEqual([levels(pair(text, int), pair(text, int)), levels(pair(text, text), list)], [[], []]);
  const api = (schema) => ({ type: 'OPENAPI', content: JSON.stringify({ openapi: '3.1.0', paths: { '/x': { get: { operationId: 'x', responses: { 200: body(schema) } } } } }) });
  assert.deepEqual(typeChanges(api(pair(text, text)), api(pair(text, int))), [{ path: 'x response.p[1]', before: 'integer', after: 'string' }]);
});
test('응답과 이벤트에서는 길이나 정규식 조건을 비교하지 않는다', () => assert.deepEqual(levels(one(text), one({ ...text, maxLength: 5, pattern: '^A' })), []));

test('버전 비교: 모든 API를 보고, 호출 권한과 구현 여부는 바뀐 것만 알린다', () => {
  const doc = (ops) => ({ type: 'OPENAPI', content: JSON.stringify({ openapi: '3.0.3', paths: Object.fromEntries(Object.entries(ops).map(([id, op]) => [`/${id}`, { get: { operationId: id, responses: { 204: {} }, ...op } }])) }) });
  const changes = (now, built) => apiChanges(doc(now), doc(built)).map((p) => `${p.level} ${p.path}`);
  const same = { a: { 'x-allowed-callers': ['cart'] }, b: { 'x-draft': ['cart'] }, c: {} };
  assert.deepEqual(changes(same, same), []);
  assert.deepEqual(changes({ a: { 'x-allowed-callers': ['order'] }, b: {} }, same), ['block a', 'block c']);
  assert.deepEqual(changes({ ...same, c: { 'x-allowed-callers': ['cart'] } }, same), ['warn c']);
  assert.deepEqual(changes({ ...same, d: {} }, same), []);
});
test('Protobuf enum은 이름이 아니라 번호로 읽는다', () => {
  const read = (now, built) => canRead(kinds(now), kinds(built)).map((p) => `${p.level} ${p.message}`);
  assert.deepEqual(read('A = 1; B = 2;', 'A = 1;'), ['warn unknown value: B']);
  assert.deepEqual(read('A = 2; B = 1;', 'A = 1; B = 2;'), ['block A is sent as 2, which is read as B', 'block B is sent as 1, which is read as A']);
  assert.deepEqual(read('A = 3;', 'A = 1;'), ['block A is sent as 3, which is read as an unknown value']);
  assert.deepEqual(read('ALPHA = 1;', 'A = 1;'), ['warn the value 1 was renamed from A to ALPHA. Check that it means the same']);
  assert.deepEqual(read('', 'A = 1;'), []);
  assert.deepEqual(read('option allow_alias = true; A = 1; ALPHA = 1;', 'A = 1;'), []);
});
test('Protobuf의 bytes를 문자열로 읽으면 막는다', () => {
  assert.deepEqual(levels(proto('bytes a = 1;'), proto('string a = 1;')), ['block a']);
  assert.deepEqual(levels(proto('string a = 1;'), proto('bytes a = 1;')), ['block a']);
  assert.deepEqual(levels(proto('repeated bytes a = 1;'), proto('repeated string a = 1;')), ['block a[]']);
});

const pay = (kind, fields) => event({ kind: { type: 'string', enum: [kind] }, ...fields }, ['kind', ...Object.keys(fields)]);
test('이름 없는 종류의 필드가 바뀌면 모르는 종류라고 하지 않고 그 필드를 한 번만 알린다', () => {
  const found = (writer, reader) => canRead(writer, reader).map((p) => `${p.path}: ${p.message}`), number = { type: 'integer' };
  const before = { oneOf: [pay('card', { no: text }), pay('point', { used: number })] };
  assert.deepEqual(found({ oneOf: [pay('card', { no: number }), pay('point', { used: number })] }, before), ['no: type integer is read as string']);
  assert.deepEqual(found({ oneOf: [pay('card', {}), pay('point', { used: number })] }, before), ['no: a required field is missing']);
  assert.deepEqual(found({ oneOf: [...before.oneOf, pay('bank', { no: text })] }, before), ['body: unknown variant: object']);
  const shared = (type) => ({ allOf: [event({ id: type }, ['id']), before] });
  assert.deepEqual(found(shared(number), shared(text)), ['id: type integer is read as string']);
});
test('필수 필드만 다르게 적은 oneOf는 응답에서는 객체 하나로 비교하고, 요청에서는 조건으로 비교한다', () => {
  const plain = event({ id: text, email: text, phone: text }, ['id']), either = { ...plain, oneOf: [{ required: ['email'] }, { required: ['phone'] }] };
  assert.deepEqual([canRead(plain, either), canRead(either, plain), canRead(either, either, '', [], true)], [[], [], []]);
  assert.deepEqual(canRead(plain, either, '', [], true).map((p) => p.level), ['block']);
});

test('요청에 enum을 더하면 이제 받는 값을 알린다', () => {
  const messages = canRead({ type: 'string' }, { type: 'string', enum: ['A', 'B'] }, 'v', [], true).map((p) => p.message);
  assert.deepEqual(messages, ['now accepts only: A, B']);
});

test('API: exact and subtype media ranges take precedence over broader wildcards', () => {
  const content = { '*/*': { schema: text }, 'application/*': { schema: text }, 'Application/JSON; charset=utf-8': { schema: integer } };
  const op = (content) => api({ requestBody: { content }, responses: { 200: { content } } });
  const consumer = op(body(text).content);
  for (const entries of [Object.entries(content), Object.entries(content).reverse()]) {
    assert.deepEqual(blocks(op(Object.fromEntries(entries)), consumer), ['x request', 'x response']);
  }
  assert.deepEqual(blocks(op({ '*/*': { schema: text }, 'application/*': { schema: integer } }), consumer), ['x request', 'x response']);
  assert.deepEqual(blocks(op({ '*/*': { schema: integer }, 'application/json': { schema: text } }), consumer), []);
});

test('API: losing every success response blocks both a version diff and a consumer check', () => {
  const before = api({ responses: { 200: body(text) } });
  const after = api({ responses: { 404: {} } });
  assert.deepEqual(blocks(after, before), ['x response']);
  assert.deepEqual(apiChanges(after, before).map((p) => [p.level, p.path]), [['block', 'x response']]);
  assert.deepEqual(blocks(api({ responses: { 200: body(text), 404: {} } }), before), []);
});

test('API: empty media maps produce a blocking result instead of a TypeError', () => {
  const brokenBody = takes(text, { requestBody: { content: {} } });
  assert.deepEqual(blocks(takes(text), brokenBody), ['x request']);
  const param = (content) => takes(text, { parameters: [{ in: 'query', name: 'q', content }] });
  assert.deepEqual(blocks(param({}), param(body(text).content)), ['x q']);
  assert.deepEqual(blocks(param(body(text).content), param({})), ['x q']);
});

test('Integer request bounds agree with the JSON Schema oracle for fractional and integral limits', () => {
  const ajv = new Ajv2020({ strict: false });
  const values = Array.from({ length: 13 }, (_, i) => i - 6);
  const param = (schema) => takes(one(text), { parameters: [{ name: 'q', in: 'query', schema }] });
  // Only compare bounds on the same side. The finite sample includes a witness
  // for every distinct endpoint in this range and tests both directions.
  for (const keys of [['minimum', 'exclusiveMinimum'], ['maximum', 'exclusiveMaximum']]) {
    const samples = keys.flatMap((key) => [-2.5, -2, -1.5, 0, 1, 1.5, 2, 2.5].map((value) => {
      const schema = { type: 'integer', [key]: value };
      return { schema, accepts: ajv.compile(schema) };
    }));
    for (const before of samples) for (const after of samples) {
      const rejected = values.some((v) => before.accepts(v) && !after.accepts(v));
      const why = JSON.stringify([before.schema, after.schema]);
      assert.deepEqual(all(takes(one(after.schema)), takes(one(before.schema))), rejected ? ['block x request.a'] : [], why);
      assert.deepEqual(all(param(after.schema), param(before.schema)), rejected ? ['block x q'] : [], why);
    }
  }
});

test('Integer bounds are normalized after allOf and only for the writer numeric domain', () => {
  const compare = (before, after) => all(takes(one(after)), takes(one(before)));
  const int = { type: 'integer' }, num = { type: 'number' }, mixed = { type: ['integer', 'number'] };
  const composed = { allOf: [int, { exclusiveMaximum: 2.5 }] };
  assert.deepEqual(compare(composed, { ...int, maximum: 1.8 }), ['block x request.a']);
  assert.deepEqual(compare(composed, { ...int, maximum: 2 }), []);
  assert.deepEqual(compare({ ...int, maximum: 1 }, { ...num, exclusiveMaximum: 1.5 }), []);
  assert.deepEqual(compare({ ...num, maximum: 1.8 }, { ...num, maximum: 1.1 }), ['block x request.a']);
  assert.deepEqual(compare({ ...mixed, maximum: 1.8 }, { ...mixed, maximum: 1.1 }), ['block x request.a']);
  assert.deepEqual(compare({ type: ['integer', 'null'], maximum: 1.8 }, { type: ['integer', 'null'], maximum: 1.1 }), []);
  assert.deepEqual(compare({ ...int, maximum: 1.8, exclusiveMaximum: 2.5 }, { ...int, maximum: 1 }), []);
  // OpenAPI 3.0's boolean-exclusive syntax denotes the same open bound.
  const v30 = (schema) => ({ ...takes(one(schema)), content: takes(one(schema)).content.replace('3.1.0', '3.0.3') });
  assert.deepEqual(all(v30({ ...int, maximum: 1.8 }), v30({ ...int, maximum: 2.5, exclusiveMaximum: true })), ['block x request.a']);
  assert.deepEqual(all(v30({ ...int, minimum: -1.5, exclusiveMinimum: true }), v30({ ...int, minimum: -1 })), []);
});

test('Strict request oneOf uses exact-one semantics, including split enum coverage', () => {
  const int = { type: 'integer' }, num = { type: 'number' }, strings = (...values) => ({ type: 'string', enum: values });
  const a = event({ a: text }, ['a']), b = event({ a: text, b: text }, ['a']);
  const branches = [strings('A', 'C'), strings('B', 'C')];
  const cases = [
    [int, { oneOf: [int, num] }, 1, true],
    [strings('A', 'B'), { oneOf: [strings('A', 'B'), strings('B', 'C')] }, 'B', true],
    [a, { oneOf: [a, b] }, { a: 'a' }, true],
    [int, { anyOf: [int, num] }, 1, false],
    [int, { oneOf: [int, text] }, 1, false],
    [{ oneOf: [int, num] }, { oneOf: [int, num] }, 0.5, false],
    [strings('A', 'B'), { oneOf: branches }, 'A', false],
    [strings('A', 'B', 'C'), { oneOf: branches }, 'C', true],
    [strings('A', 'B', 'D'), { oneOf: branches }, 'D', true],
    [strings('A', 'B', 'C'), { anyOf: branches }, 'C', false],
    [strings('A', 'B'), { oneOf: [...branches].reverse() }, 'B', false],
    [{ type: ['integer', 'null'] }, { oneOf: [int, { type: 'null' }, { type: ['string', 'null'] }] }, null, true],
    [int, { allOf: [{ minimum: 0 }, { oneOf: [num, int] }] }, 1, true],
    [pay('card', {}), { oneOf: [pay('card', {}), pay('point', {})], discriminator: { propertyName: 'kind' } }, { kind: 'card' }, false],
    [a, { oneOf: [a, b], discriminator: { propertyName: 'a' } }, { a: 'a' }, true],
  ];
  const ajv = new Ajv2020({ strict: false });
  for (const [before, after, witness, block] of cases) {
    assert.ok(ajv.compile(before)(witness), JSON.stringify(before));
    assert.equal(ajv.compile(after)(witness), !block, JSON.stringify(after));
    const problems = all(takes(after), takes(before));
    assert.equal(problems.some((p) => p.startsWith('block')), block, JSON.stringify({ before, after, problems }));
  }
});

test('Unproven oneOf overlap is a warning, not a block or a proof of compatibility', () => {
  const old = { type: 'string', pattern: '^X' };
  const next = { oneOf: [{ type: 'string' }, { type: 'string', pattern: '^Y' }] };
  const problems = canRead(old, next, 'request', [], true);
  assert.equal(problems.length, 1);
  assert.equal(problems[0].level, 'warn');
  assert.match(problems[0].message, /oneOf exclusivity could not be established/);
  assert.deepEqual(canRead(old, next), []);
  const nested = canRead(old, { anyOf: [next, { type: 'integer' }] }, 'request', [], true);
  assert.equal(nested.length, 1);
  assert.equal(nested[0].level, 'warn');
  assert.match(nested[0].message, /oneOf exclusivity could not be established/);
});

test('All nonempty subsets of four enum symbols agree with Ajv for both request combinators', () => {
  const ajv = new Ajv2020({ strict: false }), values = ['A', 'B', 'C', 'D'];
  const schemas = Array.from({ length: 15 }, (_, i) => ({ type: 'string', enum: values.filter((_, k) => (i + 1) & (1 << k)) }));
  for (const key of ['oneOf', 'anyOf']) for (const a of schemas) for (const b of schemas) {
    const reader = { [key]: [a, b] }, validate = ajv.compile(reader);
    for (const writer of schemas) {
      const expected = writer.enum.some((v) => !validate(v));
      assert.equal(canRead(writer, reader, 'request', [], true).some((p) => p.level === 'block'), expected, JSON.stringify({ writer, reader }));
    }
  }
});

// Exercise the public request comparison against an independent JSON Schema oracle.
test('OpenAPI 3.1 request reference siblings are conjunctive, not overrides', () => {
  const ref = (siblings = {}) => ({ $ref: '#/components/schemas/Base', ...siblings });
  const num = (bounds) => ({ type: 'integer', ...bounds });
  const object = (properties, required = []) => ({ type: 'object', properties, required });
  const cases = [
    [num({ maximum: 5 }), ref({ maximum: 5 }), num({ maximum: 3 }), [-1, 0, 3, 4, 5, 6], true],
    [ref({ maximum: 5 }), num({ maximum: 3 }), num({ maximum: 3 }), [-1, 0, 3, 4, 5, 6], false],
    [num({ minimum: 0 }), ref({ minimum: 0 }), num({ minimum: 2 }), [-1, 0, 1, 2, 3], true],
    [num({ maximum: 3 }), ref({ maximum: 5 }), num({ maximum: 3 }), [0, 3, 4], false],
    [num({ maximum: 5 }), ref(), num({ maximum: 3 }), [0, 3, 4, 5], true],
    [num({ maximum: 5 }), { allOf: [ref(), { maximum: 5 }] }, num({ maximum: 3 }), [0, 3, 4, 5], true],
    [ref({ maximum: 5 }), ref({ maximum: 5 }), num({ maximum: 3 }), [0, 3, 4], false],
    [object({ a: text, b: text }, ['a']), ref({ required: ['a'] }), object({ a: text, b: text }, ['b']), [{}, { a: 'x' }, { b: 'x' }, { a: 'x', b: 'x' }], true],
    [object({ a: num({ maximum: 5 }) }), ref({ properties: { a: num({ maximum: 5 }) } }), object({ a: num({ maximum: 3 }) }), [{}, { a: 3 }, { a: 4 }, { a: 5 }], true],
    [ref({ properties: { a: num({ maximum: 5 }) } }), object({ a: num({ maximum: 3 }) }), object({ a: num({ maximum: 3 }) }), [{}, { a: 3 }, { a: 4 }], false],
  ];
  const doc = (schema, base, parameter, version = '3.1.0') => ({ type: 'OPENAPI', content: JSON.stringify({ openapi: version, components: { schemas: { Base: base } }, paths: { '/x': { post: { operationId: 'x', ...(parameter ? { parameters: [{ name: 'q', in: 'query', schema }] } : { requestBody: body(schema) }), responses: { 204: {} } } } } }) });
  const check = (schema, base) => new Ajv2020({ strict: false }).compile({ ...schema, components: { schemas: { Base: base } } });
  for (const [before, after, base, sample, expected] of cases) {
    const old = check(before, base), now = check(after, base);
    assert.equal(sample.some((x) => old(x) && !now(x)), expected, JSON.stringify([before, after]));
    for (const parameter of [false, true]) {
      assert.equal(blocks(doc(after, base, parameter), doc(before, base, parameter)).length > 0, expected, JSON.stringify([before, after, parameter]));
    }
  }
  // The existing 3.0 reference interpretation and generated response path are unchanged.
  assert.deepEqual(blocks(doc(ref({ maximum: 5 }), num({ maximum: 3 }), false, '3.0.3'), doc(num({ maximum: 5 }), num({ maximum: 3 }), false, '3.0.3')), []);
  assert.deepEqual(blocks(response(ref({ maximum: 3 }), { schemas: { Base: num({ maximum: 5 }) } }), response(num({ maximum: 5 }))), []);
});

test('OpenAPI 3.1 recursive edge constraints are checked without constraining the root', () => {
  const ref = (siblings = {}) => ({ $ref: '#/components/schemas/Node', ...siblings });
  const node = (edge) => ({ type: 'object', properties: { label: text, next: ref(edge) } });
  const doc = (edge) => ({ type: 'OPENAPI', content: JSON.stringify({ openapi: '3.1.0', components: { schemas: { Node: node(edge) } }, paths: { '/x': { post: { operationId: 'x', requestBody: body(ref()), responses: { 204: {} } } } } }) });
  const old = new Ajv2020({ strict: false }).compile({ ...ref(), components: { schemas: { Node: node({}) } } });
  const now = new Ajv2020({ strict: false }).compile({ ...ref(), components: { schemas: { Node: node({ required: ['label'] }) } } });
  for (const [value, valid] of [[{}, true], [{ next: {} }, false], [{ next: { label: 'ok' } }, true], [{ next: { label: 'ok', next: {} } }, false]]) {
    assert.equal(old(value), true); assert.equal(now(value), valid);
  }
  const before = doc({}), after = doc({ required: ['label'] });
  assert.ok(blocks(after, before).includes('x request.next.label'));
  assert.deepEqual(blocks(before, after), []);
  assert.deepEqual(pairProblems(after, after, use), []);
  const rootOnly = (schema) => {
    const value = JSON.parse(before.content);
    value.paths['/x'].post.requestBody = body(schema);
    return { ...before, content: JSON.stringify(value) };
  };
  const root = ref({ required: ['label'] });
  const rootOracle = new Ajv2020({ strict: false }).compile({ ...root, components: { schemas: { Node: node({}) } } });
  assert.equal(rootOracle({ label: 'ok', next: {} }), true);
  assert.deepEqual(blocks(rootOnly(root), before), ['x request.label']);
  assert.deepEqual(blocks(before, rootOnly(root)), []);
  assert.deepEqual(pairProblems(rootOnly(root), rootOnly(root), use), []);
});

test('Unsupported adjacent assertions are visible without claiming a general schema proof', () => {
  const base = { type: 'object', properties: { label: text } };
  const ref = (siblings = {}) => ({ $ref: '#/components/schemas/Base', ...siblings });
  const contract = (schema, schemas = { Base: base }) => ({ type: 'OPENAPI', content: JSON.stringify({ openapi: '3.1.0', components: { schemas }, paths: { '/x': { post: { operationId: 'x', requestBody: body(schema), responses: { 204: {} } } } } }) });
  const before = contract(ref()), after = contract(ref({ unevaluatedProperties: false }));
  const oracle = new Ajv2020({ strict: false }).compile({ ...ref({ unevaluatedProperties: false }), components: { schemas: { Base: base } } });
  // The referenced property is evaluated, so moving the keyword inside an
  // independent allOf branch would change its semantics.
  assert.equal(oracle({ label: 'x' }), true);
  assert.equal(oracle({ other: 'x' }), false);
  assert.deepEqual(pairProblems(after, before, use).map(({ level, path, message }) => [level, path, message]), [['warn', 'x request', 'adjacent reference constraints require manual review: unevaluatedProperties']]);
  assert.deepEqual(pairProblems(contract(ref({ description: 'new description' })), before, use), []);
  const old = contract(ref(), { Base: { $ref: '#/components/schemas/Numeric' }, Numeric: { type: 'integer', maximum: 5 } });
  const now = contract(ref(), { Base: { $ref: '#/components/schemas/Numeric', maximum: 3 }, Numeric: { type: 'integer', maximum: 5 } });
  assert.deepEqual(blocks(now, old), ['x request']);
});

test('Adjacent integer bounds match Ajv across inclusive and exclusive endpoints in both directions', () => {
  const ajv = new Ajv2020({ strict: false }), domain = Array.from({ length: 15 }, (_, i) => i - 7);
  const contract = (schema, base, parameter) => ({ type: 'OPENAPI', content: JSON.stringify({
    openapi: '3.1.0', components: { schemas: { Base: base } }, paths: { '/x': { post: { operationId: 'x',
      ...(parameter ? { parameters: [{ name: 'q', in: 'query', schema }] } : { requestBody: body(schema) }), responses: { 204: {} } } } },
  }) });
  let checked = 0;
  for (const direction of ['Minimum', 'Maximum']) {
    const key = direction.toLowerCase(), exclusive = `exclusive${direction}`;
    const bounds = [{ [key]: -2 }, { [key]: 0 }, { [key]: 2 }, { [exclusive]: -1.5 }, { [exclusive]: 0 }, { [exclusive]: 1.5 }];
    for (const first of bounds) for (const middle of bounds) for (const last of bounds) {
      const base = { type: 'integer', ...middle }, plain = { type: 'integer', ...first }, ref = { $ref: '#/components/schemas/Base', ...last };
      const check = (schema) => ajv.compile({ ...schema, components: { schemas: { Base: base } } });
      const x = check(plain), y = check(ref);
      for (const [old, now, expected] of [[plain, ref, domain.some((v) => x(v) && !y(v))], [ref, plain, domain.some((v) => y(v) && !x(v))]]) {
        for (const parameter of [false, true]) {
          assert.equal(blocks(contract(now, base, parameter), contract(old, base, parameter)).length > 0, expected, JSON.stringify([old, now, base, parameter]));
          checked++;
        }
      }
    }
  }
  assert.equal(checked, 1728);
});


test('Changed unsupported request assertions are review warnings, not proof or automatic blocks', () => {
  const object = (properties) => ({ type: 'object', properties });
  const ab = object({ a: text, b: text });
  const strings = { type: 'string', enum: ['A', 'B'] };
  const integers = { type: 'array', items: { type: 'integer' } };
  const cases = [
    [strings, { ...strings, not: { const: 'B' } }, 'B', '', 'not'],
    [ab, { ...ab, dependentRequired: { a: ['b'] } }, { a: 'A' }, '', 'dependentRequired'],
    [integers, { ...integers, contains: { type: 'integer', minimum: 5 } }, [1], '', 'contains'],
    [ab, { ...ab, if: { required: ['a'] }, then: { required: ['b'] } }, { a: 'A' }, '', 'if, then'],
    [ab, { ...ab, propertyNames: { enum: ['a'] } }, { b: 'B' }, '', 'propertyNames'],
    [object({ payload: ab }), object({ payload: { ...ab, dependentRequired: { a: ['b'] } } }), { payload: { a: 'A' } }, '.payload', 'dependentRequired'],
  ];
  const contract = (schema, parameter = false, schemas = {}) => ({ type: 'OPENAPI', content: JSON.stringify({ openapi: '3.1.0', components: { schemas }, paths: { '/x': { post: { operationId: 'x', ...(parameter ? { parameters: [{ name: 'q', in: 'query', schema }] } : { requestBody: body(schema) }), responses: { 204: {} } } } } }) });
  const ajv = new Ajv2020({ strict: false });
  for (const [before, after, witness, suffix, keywords] of cases) {
    assert.equal(ajv.compile(before)(witness), true);
    assert.equal(ajv.compile(after)(witness), false);
    for (const parameter of [false, true]) {
      const path = (parameter ? 'x q' : 'x request') + suffix;
      const expected = [['warn', path, `unsupported request assertions changed: ${keywords}. Check compatibility manually`]];
      const findings = (a, b) => pairProblems(contract(a, parameter), contract(b, parameter), use).map(({ level, path, message }) => [level, path, message]);
      assert.deepEqual(findings(after, before), expected);
      assert.deepEqual(findings(before, after), expected);
      assert.deepEqual(findings(after, after), []);
      assert.deepEqual(findings({ ...after, description: 'annotation only' }, after), []);
    }
  }
  const before = { ...strings, not: { const: 'B', description: 'old' } };
  assert.deepEqual(pairProblems(contract({ ...before, not: { description: 'new', const: 'B' } }), contract(before), use), []);
  // A known independent block must not hide a changed unsupported assertion.
  const old = object({ bound: { type: 'integer', maximum: 5 }, value: strings });
  const now = object({ bound: { type: 'integer', maximum: 3 }, value: { ...strings, not: { const: 'B' } } });
  assert.deepEqual(pairProblems(contract(now), contract(old), use).map(({ level, path }) => [level, path]).sort(), [['block', 'x request.bound'], ['warn', 'x request.value']]);
  const ref = { $ref: '#/components/schemas/Node' };
  const node = (assertions) => object({ value: { ...strings, ...assertions }, next: ref });
  assert.deepEqual(pairProblems(contract(ref, false, { Node: node({ not: { const: 'B' } }) }), contract(ref, false, { Node: node({}) }), use).map(({ level, path }) => [level, path]), [['warn', 'x request.value']]);
  const warned = (a, b, schemasA = {}, schemasB = {}) => pairProblems(contract(a, false, schemasA), contract(b, false, schemasB), use).filter((p) => p.level === 'warn').map((p) => p.path);
  const child = { ...strings, not: { const: 'B' } };
  for (const [was, is, expected] of [
    [{ type: 'array', items: strings }, { type: 'array', items: child }, 'x request[]'],
    [{ type: 'array', prefixItems: [strings] }, { type: 'array', prefixItems: [child] }, 'x request[0]'],
    [{ type: 'object', additionalProperties: strings }, { type: 'object', additionalProperties: child }, 'x request{}'],
    [{ allOf: [strings] }, { allOf: [child] }, 'x request.allOf[0]'],
    [{ anyOf: [strings, { type: 'integer' }] }, { anyOf: [child, { type: 'integer' }] }, 'x request.anyOf[0]'],
  ]) assert.ok(warned(is, was).includes(expected), expected);
  const constraint = { ...strings, not: { $ref: '#/components/schemas/Excluded' } };
  assert.deepEqual(warned(constraint, constraint, { Excluded: { const: 'B' } }, { Excluded: { const: 'A' } }), ['x request']);
  assert.deepEqual(warned(constraint, constraint, { Excluded: { const: 'B', description: 'new' } }, { Excluded: { const: 'B', description: 'old' } }), []);
  const aliased = { $ref: '#/components/schemas/Alias' };
  const baseWithAssertion = { type: 'integer', maximum: 5, not: { const: 2 } };
  assert.deepEqual(warned({ ...aliased, maximum: 3 }, aliased, { Alias: baseWithAssertion }, { Alias: baseWithAssertion }), []);
  const pattern = { ...ab, patternProperties: { '^description$': { type: 'string' } } };
  assert.deepEqual(warned({ ...pattern, patternProperties: { '^description$': { type: 'integer' } } }, pattern), ['x request']);
  // Generated reader comparisons do not inspect these validation constraints.
  const response = (schema) => api({ responses: { 200: body(schema) } });
  assert.deepEqual(pairProblems(response(now), response(old), use), []);
  assert.deepEqual(canRead(now, old), []);
});


test('Unsupported assertion paths distinguish literal property names from schema traversal', () => {
  const restricted = { ...text, not: { const: 'B' } };
  const object = (properties) => ({ type: 'object', properties });
  const cases = [
    ['a.b', 'a', (child) => object({ b: child }), { 'a.b': 'A', a: { b: 'B' } }, { 'a.b': 'B', a: { b: 'A' } }, '.a.b'],
    ['rows[]', 'rows', (child) => ({ type: 'array', items: child }), { 'rows[]': 'A', rows: ['B'] }, { 'rows[]': 'B', rows: ['A'] }, '.rows[]'],
    ['rows[0]', 'rows', (child) => ({ type: 'array', prefixItems: [child] }), { 'rows[0]': 'A', rows: ['B'] }, { 'rows[0]': 'B', rows: ['A'] }, '.rows[0]'],
    ['map{}', 'map', (child) => ({ type: 'object', additionalProperties: child }), { 'map{}': 'A', map: { item: 'B' } }, { 'map{}': 'B', map: { item: 'A' } }, '.map{}'],
  ];
  const contract = (schema, parameter) => ({ type: 'OPENAPI', content: JSON.stringify({ openapi: '3.1.0', paths: { '/x': { post: { operationId: 'x', ...(parameter ? { parameters: [{ name: 'q', in: 'query', schema }] } : { requestBody: body(schema) }), responses: { 204: {} } } } } }) });
  const ajv = new Ajv2020({ strict: false });
  for (const [literal, parent, inner, forward, reverse, nestedPath] of cases) {
    const old = object({ [literal]: restricted, [parent]: inner(text) });
    const now = object({ [literal]: text, [parent]: inner(restricted) });
    const acceptsOld = ajv.compile(old), acceptsNow = ajv.compile(now);
    assert.deepEqual([acceptsOld(forward), acceptsNow(forward), acceptsNow(reverse), acceptsOld(reverse)], [true, false, true, false]);
    for (const parameter of [false, true]) {
      const root = parameter ? 'x q' : 'x request';
      const expected = [`${root}[${JSON.stringify(literal)}]`, root + nestedPath].sort();
      const compare = (a, b) => pairProblems(contract(a, parameter), contract(b, parameter), use);
      for (const [a, b] of [[now, old], [old, now]]) {
        const found = compare(a, b);
        assert.ok(found.every((p) => p.level === 'warn'));
        assert.deepEqual(found.map((p) => p.path).sort(), expected);
      }
      assert.deepEqual(compare(old, old), []);
      assert.deepEqual(compare({ ...now, description: 'annotation only' }, now), []);
    }
  }
  // A schema branch and a literal property that looks like it are distinct.
  const compositional = (old) => ({ ...object({ 'allOf[0].item': old ? restricted : text, item: text }), allOf: [object({ item: old ? text : restricted })] });
  // A real property named allOf followed by a tuple position would otherwise
  // render exactly like a schema allOf branch, despite distinct identities.
  const nestedObject = { type: 'object' }, guarded = { ...nestedObject, not: { required: ['a'] } };
  const composition = (old) => ({ ...object({ allOf: { type: 'array', prefixItems: [old ? guarded : nestedObject] }, a: text }), allOf: [old ? nestedObject : guarded] });
  for (const [make, forward, reverse, paths] of [
    [compositional, { 'allOf[0].item': 'A', item: 'B' }, { 'allOf[0].item': 'B', item: 'A' }, ['.allOf[0].item', '["allOf[0].item"]']],
    [composition, { allOf: [{}], a: 'A' }, { allOf: [{ a: 'A' }] }, ['.allOf[0]', '["allOf"][0]']],
  ]) {
    const old = make(true), now = make(false), acceptsOld = ajv.compile(old), acceptsNow = ajv.compile(now);
    assert.deepEqual([acceptsOld(forward), acceptsNow(forward), acceptsNow(reverse), acceptsOld(reverse)], [true, false, true, false]);
    for (const parameter of [false, true]) {
      const root = parameter ? 'x q' : 'x request';
      const compare = (a, b) => pairProblems(contract(a, parameter), contract(b, parameter), use);
      for (const [a, b] of [[now, old], [old, now]]) {
        const found = compare(a, b);
        assert.ok(found.every((p) => p.level === 'warn'));
        assert.deepEqual(found.map((p) => p.path).sort(), paths.map((p) => root + p).sort());
      }
      assert.deepEqual(compare(now, now), []);
    }
  }
});

test('Strict request tuple comparisons ignore unreachable positions but retain reachable ones', () => {
  const tuple = (prefixItems, items, maxItems = 2) => ({ type: 'array', prefixItems, items, maxItems });
  const a = tuple([integer, text], integer), b = tuple([integer], text);
  const c = tuple([integer], integer), d = { ...a, maxItems: 1 };
  const cases = [
    [a, tuple([integer, text], text), false],
    [tuple([integer, text], text), a, false],
    [tuple([integer, text, integer], text), tuple([integer, text, text], text), false],
    [tuple([integer, text, text], text), tuple([integer, text, integer], text), false],
    [a, b, false], [b, a, false], [a, a, false],
    [a, c, true], [b, c, true], [a, d, true],
    [a, tuple([integer, integer], integer), true],
    [tuple([integer, text], integer, 3), tuple([integer, text], text, 3), true],
    [a, tuple([integer, text], text, 3), false],
    [{ allOf: [tuple([integer, text], integer, 3), { maxItems: 2 }] }, b, false],
    [tuple([integer], integer, 0), tuple([text], text, 0), false],
  ];
  const data = [[]], values = [0, 1, 'a', 'b', null, true];
  for (let n = 1; n <= 4; n++) for (const row of data.filter((x) => x.length === n - 1)) for (const value of values) data.push([...row, value]);
  const ajv = new Ajv2020({ strict: false });
  const contract = (schema, parameter) => ({ type: 'OPENAPI', content: JSON.stringify({ openapi: '3.1.0', paths: { '/x': { post: { operationId: 'x', ...(parameter ? { parameters: [{ name: 'q', in: 'query', schema }] } : { requestBody: body(schema) }), responses: { 204: {} } } } } }) });
  const mismatches = [];
  for (const [index, [before, after, block]] of cases.entries()) {
    const acceptsBefore = ajv.compile(before), acceptsAfter = ajv.compile(after);
    assert.equal(data.some((x) => acceptsBefore(x) && !acceptsAfter(x)), block, `reference case ${index}`);
    for (const parameter of [false, true]) {
      const findings = pairProblems(contract(after, parameter), contract(before, parameter), use);
      if (findings.some((p) => p.level === 'block') !== block) mismatches.push({ index, parameter, findings });
    }
  }
  assert.deepEqual(mismatches, []);
  // The comparison of generated response and event readers remains structural.
  assert.deepEqual(levels(a, tuple([integer, text], text)), ['block []']);
});

test('Strict request tuple allOf branch permutations preserve compatibility', () => {
  const number = { type: 'number' };
  const prefix = (...prefixItems) => ({ prefixItems });
  const tuple = (allOf, maxItems = 2) => ({ type: 'array', maxItems, allOf });
  const rules = [
    [prefix(number), prefix(integer)],
    [prefix({ ...text, enum: ['a', 'b'] }), prefix({ ...text, enum: ['a'] })],
    [prefix(number, text), prefix(integer)],
    [prefix(integer), { maxItems: 1 }],
    [prefix(integer), prefix(integer)],
  ];
  const cases = rules.flatMap((parts) => {
    const a = tuple(parts), b = tuple([...parts].reverse());
    return [[a, b, false], [b, a, false]];
  });
  // A length or scalar change is not an order-only edit.
  cases.push([tuple([prefix(number), prefix(integer)]), tuple([prefix(number), prefix(integer)], 1), true]);
  cases.push([tuple([prefix(number), prefix(number)]), tuple([prefix(number), prefix(integer)]), true]);
  const values = [0, 1, 1.5, 'a', 'b', null], data = [[]];
  for (let n = 1; n <= 3; n++) for (const row of data.filter((x) => x.length === n - 1)) for (const v of values) data.push([...row, v]);
  const ajv = new Ajv2020({ strict: false });
  const contract = (schema, parameter) => ({ type: 'OPENAPI', content: JSON.stringify({ openapi: '3.1.0', paths: { '/x': { post: { operationId: 'x', ...(parameter ? { parameters: [{ name: 'q', in: 'query', schema }] } : { requestBody: body(schema) }), responses: { 204: {} } } } } }) });
  const mismatches = [];
  for (const [index, [before, after, block]] of cases.entries()) {
    const old = ajv.compile(before), now = ajv.compile(after);
    assert.equal(data.some((x) => old(x) && !now(x)), block, `reference case ${index}`);
    for (const parameter of [false, true]) {
      const findings = pairProblems(contract(after, parameter), contract(before, parameter), use);
      if (findings.some((p) => p.level === 'block') !== block) mismatches.push({ index, parameter, findings });
    }
  }
  assert.deepEqual(mismatches, []);
});

const messageContract = (fields) => ({ type: 'PROTOBUF', content: 'syntax="proto3"; package p; message M {' + fields + '}' });
const choiceFields = 'string a=1; string b=2;';
const independent = messageContract(choiceFields);
const exclusive = messageContract('oneof choice {' + choiceFields + '}');
const lost = (writer, reader, fields) => pairProblems(writer, reader, { fields })
  .filter((p) => p.level === 'block' && p.message.includes('oneof')).map(p => p.path).sort();

test('Protobuf oneof reports competing tag numbers only in the lossy direction', () => {
  for (const fields of [undefined, 'all', ['b', 'a']]) assert.deepEqual(lost(independent, exclusive, fields), ['a', 'b']);
  assert.deepEqual(pairProblems(independent, exclusive, { fields: ['a'] }), []);
  assert.deepEqual(pairProblems(exclusive, independent), []);
  assert.deepEqual(pairProblems(exclusive, exclusive), []);
  assert.deepEqual(pairProblems(messageContract('oneof renamed {string b=2; string a=1;}'), exclusive), []);
  assert.deepEqual(pairProblems(independent, messageContract('optional string a=1; optional string b=2;')), []);
});

test('Protobuf oneof tracks split groups, not group names or unrelated fields', () => {
  const reader = messageContract('oneof choice {string a=1; string b=2; string c=3;} string d=4;');
  const writer = messageContract('oneof choice {string a=1; string b=2;} oneof other {string c=3; string d=4;}');
  assert.deepEqual(lost(writer, reader), ['a', 'b', 'c']);
  assert.deepEqual(pairProblems(writer, reader, { fields: ['a', 'b', 'd'] }), []);
  assert.deepEqual(lost(writer, reader, ['b', 'c']), ['b', 'c']);
  assert.deepEqual(lost(messageContract('string a=1; string b=3;'), exclusive), []);
  assert.ok(pairProblems(messageContract('string a=1; string b=3;'), exclusive).some(p => p.path === 'b' && p.level === 'block'));
});

test('Protobuf oneof is local to each nested message and terminates on recursion', () => {
  const wrap = fields => messageContract('repeated Item lines=1; map<string, Item> tags=2; message Item {' + fields + ' Item child=3;}');
  const writer = wrap(choiceFields), reader = wrap('oneof value {' + choiceFields + '}');
  assert.deepEqual(lost(writer, reader), ['lines[].a', 'lines[].b', 'tags{}.a', 'tags{}.b']);
  assert.deepEqual(lost(writer, reader, ['lines[].a', 'lines[].b']), ['lines[].a', 'lines[].b']);
  assert.deepEqual(pairProblems(reader, reader), []);
});

for (const openapi of ['3.0.3', '3.1.1']) {
  test(`OpenAPI ${openapi} ignores case only in the type and subtype of parameter content`, () => {
    const param = (media, schema = text) => ({ type: 'OPENAPI', content: JSON.stringify({
      openapi, paths: { '/x': { get: { operationId: 'x', responses: { 204: { description: 'OK' } },
        parameters: [{ in: 'query', name: 'q', content: { [media]: { schema } } }] } } },
    }) });
    const media = 'application/json; profile="AbC;123"';
    const mixed = 'Application/JSON; profile="AbC;123"';
    const before = param(media);
    for (const compare of [apiChanges, (now, built) => pairProblems(now, built, use)]) {
      assert.deepEqual(compare(param(mixed), before), []);
      assert.deepEqual(compare(param(mixed, integer), before).map(p => [p.level, p.path]), [['block', 'x q']]);
      for (const changed of ['Application/XML; profile="AbC;123"', 'Application/JSON; profile="abc;123"']) {
        assert.deepEqual(compare(param(changed), before), [{
          level: 'block', path: 'x q', message: `the way values are written changed: was ${media}, now ${changed}`,
        }]);
      }
    }
  });

  test(`OpenAPI ${openapi} ignores reserved request header parameters after resolving references`, () => {
    const param = (name, location = 'header') => ({ name, in: location, required: true, schema: text });
    const contract = (shared, own) => ({ type: 'OPENAPI', content: JSON.stringify({
      openapi, components: { parameters: { Auth: param('AUTHORIZATION') } },
      paths: { '/x': { parameters: shared, get: { operationId: 'x', parameters: own,
        responses: { 200: { description: 'ok' } } } } },
    }) });
    const before = contract([], []);
    const after = contract([param('Accept')], [param('content-Type'), { $ref: '#/components/parameters/Auth' }]);
    assert.deepEqual(operationSchemas(after, 'x').parameter, operationSchemas(before, 'x').parameter);
    for (const [provider, consumer] of [[after, before], [before, after]]) {
      const problems = pairProblems(provider, consumer, use);
      assert.deepEqual(problems, []);
      assert.deepEqual(apiChanges(provider, consumer), []);
      assert.equal(deployReport([{ contract: 'test-openapi', other: 'reader', problems }], 'api', 'prod').allowed, true);
    }
    for (const input of [param('Accept-Encoding'), param('X-Authorization'), param('Accept', 'query')]) {
      const provider = contract([], [input]);
      assert.deepEqual(operationSchemas(provider, 'x').parameter.required, [input.name]);
      assert.deepEqual(pairProblems(provider, before, use).map(p => p.level), ['block']);
    }
  });

  test(`OpenAPI ${openapi} compares response header schemas separately from body media types`, () => {
    const contract = (headers, media = 'application/json') => ({ type: 'OPENAPI', content: JSON.stringify({
      openapi, components: { headers: { Count: { required: true, ...body(text) } } },
      paths: { '/x': { get: { operationId: 'x', responses: {
        200: { description: 'ok', headers, content: { [media]: { schema: text } } },
      } } } },
    }) });
    const compare = (after, before, expected) => {
      const problems = pairProblems(after, before, use);
      for (const result of [problems, apiChanges(after, before)]) {
        assert.deepEqual(result.map(p => [p.level, p.path]), expected);
      }
      assert.equal(deployReport([{ contract: 'test-openapi', other: 'reader', problems }], 'api', 'prod').allowed,
        !expected.some(([level]) => level === 'block'));
    };
    const before = contract({ 'X-Count': { $ref: '#/components/headers/Count' } });
    const changed = contract({ 'x-count': { required: true, ...body({ type: 'integer' }) } });
    const blocked = [['block', 'x response header X-Count']];
    compare(changed, before, blocked);
    compare(contract({ 'x-count': { required: true, ...body(text) } }), before, []);
    compare(contract({ 'X-Count': { ...body(text) } }), before, blocked);
    compare(contract({}), before, blocked);
    compare(contract({}), contract({ 'Content-Type': { required: true, schema: text } }), []);
    compare(contract({}), contract({ 'cOnTent-tYpe': { required: true, ...body(text) } }), []);
    compare(contract({ 'Content-Type': { schema: text } }, 'text/csv'), contract({}), [['block', 'x response']]);
  });

  test(`OpenAPI ${openapi} compares 2XX at explicit overrides on either side`, () => {
    const contract = (responses) => ({ type: 'OPENAPI', content: JSON.stringify({
      openapi, paths: { '/x': { get: { operationId: 'x', responses } } },
    }) });
    const string = body(event({ v: text, w: text }, ['v', 'w']));
    const integer = body(event({ v: { type: 'integer' }, w: text }, ['v', 'w']));
    const old = contract({ 200: string, '2XX': integer }), range = contract({ '2XX': integer });
    const blocks = (problems) => problems.filter(p => p.level === 'block').map(p => p.path);
    for (const [after, before] of [[range, old], [old, range]]) {
      assert.deepEqual(blocks(apiChanges(after, before)), ['x response.v']);
      assert.deepEqual(blocks(pairProblems(after, before, { ...use, fields: { x: ['v'] } })), ['x response.v']);
      assert.deepEqual(pairProblems(after, before, { ...use, fields: { x: ['w'] } }), []);
      assert.deepEqual(typeChanges(after, before).map(p => p.path), ['x response.v']);
    }
    const header = { required: true, schema: text };
    const headers = contract({ 201: { ...integer, headers: { 'X-Id': header } }, '2XX': integer });
    assert.deepEqual(blocks(pairProblems(range, headers, use)), ['x response header X-Id']);
    assert.deepEqual(pairProblems(old, old, use), []);
    assert.deepEqual(pairProblems(contract({ 201: integer }), old, use), []);
    assert.deepEqual(blocks(pairProblems(contract({ 201: integer }), contract({ 200: integer }), use)), ['x 201']);
    assert.deepEqual(blocks(apiChanges(range, contract({ '2XX': string }))), ['x response.v']);
    assert.deepEqual(pairProblems(contract({ 200: integer }), contract({ default: integer }), use), []);
  });
}

for (const openapi of ['3.0.4', '3.1.1']) {
  const quote = (responses) => ({ type: 'OPENAPI', artifactId: 'quote-openapi', content: JSON.stringify({
    openapi, info: { title: 'Quote', version: '1' }, paths: { '/quote': { get: { operationId: 'quote', responses } } },
  }) });
  const unit = (note, kind = 'description') => ({ description: 'OK', ...body(event({ unit: { ...text, [kind]: note }, other: text })) });
  const reader = (field) => ({ operations: ['quote'], fields: { quote: [field] } });

  test(`OpenAPI ${openapi} follows a request header through a case change`, () => {
    const param = (name, description, location = 'header') => ({ name, in: location, required: true, schema: { type: 'string', description } });
    const request = (...parameters) => ({ type: 'OPENAPI', artifactId: 'quote-openapi', content: JSON.stringify({
      openapi, paths: { '/quote': { get: { operationId: 'quote', parameters, responses: { 204: { description: 'OK' } } } } },
    }) });
    const before = request(param('x-weight', 'g')), after = request(param('X-Weight', 'mg'));
    const stable = meaningChanges(after, request(param('X-Weight', 'g')));
    assert.deepEqual(stable.map(m => [m.key, m.at]), [['m-0aae117ce714', ['quote header X-Weight']]]);
    assert.deepEqual(meaningChanges(after, before), stable);
    assert.deepEqual(meaningChanges(after, before, reader('unit')), stable);
    assert.deepEqual(meaningChanges(after, before, { operations: ['other'] }), []);
    assert.deepEqual(apiChanges(after, before), []);
    assert.deepEqual(pairProblems(after, before, reader('unit')), []);
    assert.deepEqual(meaningChanges(request(param('X-Weight', 'g')), before), []);
    assert.deepEqual(meaningChanges(request(param('X-Price', 'mg')), before), []);
    for (const location of ['query', 'cookie']) {
      assert.deepEqual(meaningChanges(request(param('X-Weight', 'mg', location)), request(param('x-weight', 'g', location))), []);
    }
    const ambiguous = request(param('X-WEIGHT', 'kg'), param('X-Weight', 'mg'));
    assert.deepEqual(meaningChanges(ambiguous, before), []);
    assert.deepEqual(meaningChanges(before, ambiguous), []);
  });

  test(`OpenAPI ${openapi} scopes response advisories by status without changing judgment keys`, () => {
    const single = meaningChanges(quote({ 200: unit('mg') }), quote({ 200: unit('g') }));
    assert.deepEqual(single.map(m => [m.key, m.at]), [['m-b164893260dd', ['quote response unit']]]);
    for (const kind of ['description', 'default', 'example']) {
      for (const status of ['201', '2XX']) {
        const spec = note => quote({ 200: unit('kg', kind), [status]: unit(note, kind) });
        const after = spec('mg'), before = spec('g'), changes = meaningChanges(after, before);
        assert.deepEqual(changes.map(m => [m.at, m.kind, m.before, m.after]), [[[`quote response ${status} unit`], kind, 'g', 'mg']]);
        assert.deepEqual(meaningChanges(after, before, reader('unit')), changes);
        assert.deepEqual(meaningChanges(after, before, reader('other')), []);
        assert.deepEqual(meaningChanges(after, before, { operations: ['unrelated'] }), []);
        assert.deepEqual(apiChanges(after, before).filter(p => p.level === 'block'), []);
      }
    }
  });

  test(`OpenAPI ${openapi} compares a response override with the range it replaces`, () => {
    const range = quote({ '2XX': unit('g') }), override = note => quote({ 201: unit(note), '2XX': unit('g') });
    for (const [after, before] of [[range, override('mg')], [override('mg'), range]]) {
      assert.deepEqual(meaningChanges(after, before).map(m => m.at), [['quote response 201 unit']]);
    }
    assert.deepEqual(meaningChanges(override('g'), range), []);
    assert.deepEqual(meaningChanges(quote({ 201: unit('mg') }), quote({ 200: unit('g') })), []);
    const exact = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [200 + i, unit('kg')]));
    assert.deepEqual(meaningChanges(quote({ ...exact, '2XX': unit('mg') }), quote({ ...exact, '2XX': unit('g') })), []);
    assert.deepEqual(meaningChanges(quote({ default: unit('g') }), range), []);
  });
}

test('OpenAPI ignores an unreachable 2XX fallback when all statuses have overrides', () => {
  const exact = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [200 + i, body(text)]));
  const explicit = api({ responses: exact });
  const redundant = api({ responses: { ...exact, '2XX': body({ type: 'integer' }) } });
  assert.deepEqual(pairProblems(redundant, explicit, use), []);
  assert.deepEqual(apiChanges(redundant, explicit), []);
  assert.deepEqual(typeChanges(redundant, explicit), []);
});

test('OpenAPI 3.1 reports the same response widening for true and the empty schema', () => {
  const contract = (schema, openapi = '3.1.1') => ({ type: 'OPENAPI', content: JSON.stringify({
    openapi, components: { schemas: { Any: true } },
    paths: { '/x': { get: { operationId: 'x', responses: { 200: schema === undefined ? { description: 'OK' } : body(schema) } } } },
  }) });
  const before = contract(text), after = contract(true);
  const expected = apiChanges(contract({}), before);
  assert.deepEqual(expected.map(p => [p.level, p.path]), [['block', 'x response']]);
  for (const writer of [after, contract({}), contract({ $ref: '#/components/schemas/Any' })]) {
    assert.deepEqual(apiChanges(writer, before), expected);
    const problems = pairProblems(writer, before, use);
    assert.deepEqual(problems, expected);
    assert.equal(deployReport([{ contract: 'x-openapi', other: 'client', problems }], 'api', 'prod').allowed, false);
    assert.deepEqual(pairProblems(writer, after, use), []);
  }
  assert.deepEqual(pairProblems(after, before, { operations: [] }), []);
  assert.deepEqual(apiChanges(before, after), []);
  assert.deepEqual(apiChanges(contract(false), before), []);
  assert.deepEqual(apiChanges(contract(true, '3.0.3'), contract(text, '3.0.3')), []);
  assert.match(apiChanges(contract(undefined), before)[0].message, /response body format/);
});

test('OpenAPI 3.1 Boolean request schemas keep their direction through local references', () => {
  const schemas = [false, true, text, { type: 'integer' }];
  const ajv = new Ajv2020({ strict: false });
  const checks = schemas.map(schema => ajv.compile(schema));
  const values = ['hi', 1, null, true, [], {}];
  for (const openapi of ['3.1.0', '3.1.1']) for (const parameter of [false, true]) {
    const doc = (value, reference) => {
      const schema = reference ? { $ref: '#/components/schemas/Input', description: 'Input' } : value;
      const input = parameter ? { parameters: [{ name: 'q', in: 'query', required: true, schema }] }
        : { requestBody: { ...body(schema), required: true } };
      return { type: 'OPENAPI', content: JSON.stringify({
        openapi, components: { schemas: { Input: value } },
        paths: { '/x': { post: { operationId: 'x', ...input, responses: { 204: {} } } } },
      }) };
    };
    for (const oldRef of [false, true]) for (const newRef of [false, true]) {
      for (const [i, old] of schemas.entries()) for (const [j, next] of schemas.entries()) {
        const lost = values.some(value => checks[i](value) && !checks[j](value));
        const was = doc(old, oldRef), now = doc(next, newRef);
        const problems = pairProblems(now, was, use);
        const report = deployReport([{ contract: 'example-openapi', other: 'reader', problems }], 'api', 'prod');
        const label = JSON.stringify({ openapi, parameter, oldRef, newRef, old, next });
        assert.equal(report.checked, 1);
        assert.equal(report.allowed, !lost, label);
        assert.equal(apiChanges(now, was).some(p => p.level === 'block'), lost, label);
        if (!lost) assert.deepEqual(problems, [], label);
      }
    }
  }
});

test('Boolean request checks preserve missing schemas, reference assertions and empty writers', () => {
  const doc = (schema, openapi = '3.1.1') => ({ type: 'OPENAPI', content: JSON.stringify({
    openapi, components: { schemas: { Never: false, Alias: { $ref: '#/components/schemas/Never' }, Any: true } },
    paths: { '/x': { post: { operationId: 'x', requestBody: body(schema), responses: { 204: {} } } } },
  }) });
  const changes = (old, next, version) => pairProblems(doc(next, version), doc(old, version), use);
  assert.deepEqual(changes(text, { $ref: '#/components/schemas/Alias' }).map(p => p.level), ['block']);
  assert.deepEqual(changes({ $ref: '#/components/schemas/Alias' }, text), []);
  assert.deepEqual(changes(true, {}), []);
  assert.deepEqual(changes(text, undefined), []);
  assert.deepEqual(changes(undefined, false), []);
  assert.deepEqual(changes(text, false, '3.0.3'), []);
  assert.deepEqual(changes({ allOf: [text, { type: 'integer' }] }, false).map(p => p.level), ['warn']);
  const sibling = { $ref: '#/components/schemas/Any', pattern: '^abc' };
  assert.ok(changes(true, sibling).some(p => p.level === 'warn'));
  assert.deepEqual(canRead(text, false), []);
});
