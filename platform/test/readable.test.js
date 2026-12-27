// 읽을 수 없거나 뜻이 두 가지인 OpenAPI를 파일과 줄 번호로 알리는지 본다. 예전에는 내부 오류로 끝나거나 그대로 통과했다.
import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { workspace } from './support.js';
import { responseSchema } from '../lib/compatibility/compat.js';
import { requireReadable } from '../lib/readable.js';

const operation = (id, more = '') => `{ operationId: ${id}${more}, responses: { '200': { description: ok, content: { application/json: { schema: { $ref: '#/components/schemas/Item' } } } } } }`;
const spec = ({ version = 'openapi: 3.0.3', item = '{ type: object }', paths = '', ref = '#/components/schemas/Item' } = {}) => `${version}
info: { title: point, version: 1.0.0, contact: { name: 상품팀 } }
paths:
  /points/{id}:
    parameters: [{ name: id, in: path, required: true, schema: { type: string } }]
    get: ${operation('getPoint').replace('#/components/schemas/Item', ref)}
${paths}components:
  schemas:
    Item: ${item}
`;
const contract = (content) => ({ type: 'OPENAPI', artifactId: 'point-openapi', file: 'openapi/point.yaml', content });
const read = (given) => { try { requireReadable([contract(spec(given))]); return undefined; } catch (e) { if (!e.expected) throw e; return e.message; } };

test('뜻이 두 가지인 API와 설명하지 않은 경로 변수를 알린다', () => {
  assert.equal(read(), undefined);
  assert.match(read({ paths: `  /points:\n    get: ${operation('getPoint')}\n` }), /^specs\/openapi\/point.yaml:8 paths\.\/points\.get\.operationId is getPoint, which GET \/points\/\{id\} already uses/);
  assert.match(read({ paths: `  /points/{key}:\n    get: ${operation('getOther', ', parameters: [{ name: key, in: path, required: true, schema: { type: string } }]')}\n` }), /:8 .* has the same address as GET \/points\/\{id\}/);
  assert.equal(read({ paths: `  /points/{key}:\n    delete: ${operation('deletePoint', ', parameters: [{ name: key, in: path, required: true, schema: { type: string } }]')}\n` }), undefined);
  assert.match(read({ paths: `  /users/{key}:\n    get: ${operation('getUser')}\n` }), /:8 paths\.\/users\/\{key\}\.get does not describe the path variable key/);
  assert.match(read({ paths: "  /shared:\n    $ref: '#/components/schemas/Item'\n" }), /paths\.\/shared uses \$ref/);
});

test('읽을 수 없는 참조와 버전을 내부 오류 없이 알린다', () => {
  for (const [given, message] of [
    [{ item: "{ type: object, properties: { a: { $ref: './common.yaml#/A' } } }" }, /refers to another file: \.\/common\.yaml#\/A/],
    [{ item: "{ $ref: '#/components/schemas/Item' }" }, /only refers back to itself/],
    [{ item: "{ type: object, properties: { default: { $ref: '#/components/schemas/None' } } }" }, /properties\.default refers to a schema that does not exist: #\/components\/schemas\/None/],
    [{ item: '{ <<: { type: object } }' }, /components\.schemas\.Item uses << to merge/],
    [{ version: "swagger: '2.0'" }, /:1 ojak reads OpenAPI 3\.0 and 3\.1, but this document is Swagger 2\.0\. Convert it/],
    [{ version: 'openapi: 3.2.0' }, /but this document is 3\.2\.0$/],
    [{ version: 'x-note: 1' }, /not marked with a version\. Write openapi: 3\.0\.3/],
  ]) assert.match(read(given) ?? 'readable', message, JSON.stringify(given));
});

test('예시 안의 $ref는 참조로 보지 않고, 도구가 %로 바꿔 적은 참조는 따라간다', () => {
  assert.equal(read({ item: "{ type: object, properties: { example: { type: string } }, example: { $ref: './any' } }" }), undefined);
  const ref = '#/paths/~1points~1%7Bid%7D/parameters/0/schema';
  assert.equal(read({ ref }), undefined);
  assert.equal(responseSchema(contract(spec({ ref })), 'getPoint').type, 'string');
});

test('빈 파일과 계약이 아닌 파일은 어느 명령에서나 파일 이름을 알린다', () => {
  const w = workspace();
  try {
    for (const [file, text, message] of [['openapi/cart.yaml', '', 'This file is empty'], ['openapi/cart.yaml', '- 1\n', 'This file is not a contract'], ['asyncapi/order.yaml', '# 메모\n', 'This file is empty'], ['json-schema/claim.completed.v1.schema.json', 'null', 'This file is empty']]) {
      const path = `${w.root}/specs/${file}`, before = readFileSync(path);
      rmSync(`${w.root}/specs/openapi/cart.overlay.yaml`, { force: true });
      writeFileSync(path, text);
      assert.throws(() => w.catalog(), (e) => e.expected && e.message.startsWith(`specs/${file}:1 ${message}`), `${file} ${text}`);
      writeFileSync(path, before);
    }
  } finally { w.remove(); }
});
test('읽을 수 없는 Protobuf는 파일과 줄을 알린다', () => {
  const head = 'syntax = "proto3";\npackage shop.v1;\n', file = 'proto/commerce/shop/v1/a_done.proto';
  const read = (content) => { try { requireReadable([{ type: 'PROTOBUF', file, content }]); return undefined; } catch (e) { if (!e.expected) throw e; return e.message.replace(`specs/${file}`, ''); } };
  assert.equal(read(`${head}message A { map<string, B> b = 1; message B { bytes x = 1; google.protobuf.Timestamp t = 2; oneof o { K k = 3; } } enum K { Z = 0; } }\n`), undefined);
  for (const [content, message] of [
    ['', /^:1 has no package/], [`${head}enum K { Z = 0; }\n`, /^:2 has no message/], [`${head}message A {\n  string a = 1\n}\n`, /^:5 Cannot read the Protobuf: illegal token '}'/],
    [`${head}message A {\n  other.B b = 1;\n}\n`, /^:4 The type of A\.b is not in this file: other\.B/],
    [`${head}message A {\n  google.protobuf.Duration b = 1;\n}\n`, /^:4 ojak cannot read the type of A\.b: google\.protobuf\.Duration\. The only Google type/], [`<<<<<<< a\n${head}`, /^:1 This file still has merge conflict markers/],
  ]) assert.match(read(content) ?? 'readable', message);
});
test('레지스트리를 멈추게 할 만큼 넓은 Protobuf의 reserved를 줄과 함께 막는다', () => {
  const head = 'syntax = "proto3";\npackage shop.v1;\n', file = 'proto/commerce/shop/v1/a_done.proto';
  const read = (body) => { try { requireReadable([{ type: 'PROTOBUF', file, content: head + body }]); return undefined; } catch (e) { if (!e.expected) throw e; return e.message.replace(`specs/${file}`, ''); } };
  const message = (...reserved) => `message A {\n  string a = 1;\n${reserved.map((r) => `  reserved ${r};\n`).join('')}}\n`;
  for (const [body, line, count] of [
    [message('100 to max'), 5, '536,870,812'], [message('2, 100 to max'), 5, '536,870,813'], [message('"b"', '4', '100 to 0x1FFFFFFF'), 7, '536,870,813'], [message('0x64 to max'), 5, '536,870,812'],
    [message('10 to 10010'), 5, '10,001'], [message('10 to 5009', '6000 to 11999'), 6, '11,000'], // 범위 하나씩은 좁아도 합이 넓다.
    ['message A {\n  string a = 1;\n  message B {\n    string b = 1;\n    reserved 2 to max;\n  }\n}\n', 7, '536,870,910'], ['message A { string a = 1; }\nmessage B {\n  reserved 2 to\n    max;\n}\n', 5, '536,870,910'],
  ]) assert.match(read(body) ?? 'readable', new RegExp(`^:${line} reserves ${count} field numbers`), body);
  for (const body of [
    message('2', '4, 7 to 9', '"b", "c"'), message('10 to 10009'), `${message('4')}enum K {\n  Z = 0;\n  reserved 100 to max;\n}\n`,
    `// reserved 100 to max;\n${message('4').replace('string a = 1;', 'string a = 1; /* reserved 100 to max; */')}`,
  ]) assert.equal(read(body), undefined, body);
  assert.equal(read(message('4')), undefined);
});
