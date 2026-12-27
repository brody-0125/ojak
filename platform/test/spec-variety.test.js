// 예시의 스펙에는 없지만 실제 스펙에 흔한 표기로도 생성 코드가 컴파일되는가
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, globSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { parse, stringify } from 'yaml';
import { SOURCE, typecheck, workspace } from './support.js';
import { generate } from '../lib/generation/codegen.js';
import { responseSchema } from '../lib/compatibility/compat.js';
import { keep, leaves, narrowOpenapi } from '../lib/contracts/fields.js';
import { lint } from '../lib/lint.js';
import { withExamples } from '../lib/mockexamples.js';
import { sampleOf } from '../lib/sample.js';

const S = { type: 'string' }, INT = { type: 'integer' }, LEAF = { $ref: '#/components/schemas/Leaf' };
const obj = (properties) => ({ type: 'object', required: Object.keys(properties), properties });
const json = (schema) => ({ 'application/json': { schema } }), ok = (schema) => ({ 200: { description: 'ok', content: json(schema) } });
const query = (name, schema, more = {}) => ({ name, in: 'query', schema, ...more }), text = (names) => Object.fromEntries(names.map((n) => [n, S]));
const send = (content, required = true) => ({ method: 'post', requestBody: { required, content }, responses: ok(obj({ a: S })) });
const OPERATIONS = {
  noTag: { responses: ok(obj({ a: S })) },
  otherTag: { tags: ['order-controller', 'admin'], responses: ok(obj({ a: S })) },
  arrayQuery: { parameters: [query('ids', { type: 'array', items: S }, { style: 'form', explode: false }), query('tags', { type: 'array', items: { type: 'string', enum: ['A', 'B'] } })], responses: ok(obj({ a: S })) },
  dateQuery: { parameters: [query('from', { type: 'string', format: 'date' }, { required: true }), query('to', { type: 'string', format: 'date-time' })], responses: ok(obj({ at: { type: 'string', format: 'date' } })) },
  dashedNames: { parameters: [query('sort-by', S), query('page.size', INT), { name: 'X-Trace-Id', in: 'header', schema: S }], responses: ok(obj(text(['order-id', 'a.b', '_links', '1st']))) },
  reservedNames: { parameters: ['type', 'class', 'default', 'func'].map((n) => query(n, S)), responses: ok(obj(text(['type', 'class', 'default', 'func', 'package', 'interface', 'val', 'object', 'fun', 'async', 'map']))) },
  enumValues: { responses: ok(obj({ e: { type: 'string', enum: ['A-1', 'A 1', '1A', '', 'a', 'A'] }, n: { type: 'integer', enum: [1, 2, -1] } })) },
  mapOfArrays: { responses: ok(obj({ m: { type: 'object', additionalProperties: { type: 'array', items: LEAF } } })) },
  nullableRef: { responses: ok(obj({ x: { nullable: true, allOf: [LEAF] }, y: { type: 'array', nullable: true, items: { type: 'string', nullable: true } } })) },
  yamlWords: { parameters: [query('on', S)], responses: ok(obj({ ...text(['no', 'yes', 'y', 'off', 'null', '012', '1e3']), flag: { type: 'string', enum: ['no', 'on', '010', '12:30', '2026-01-01'] } })) },
  noBody: { responses: { 204: { description: 'none' } } },
  topArray: { responses: ok({ type: 'array', items: { type: 'array', items: LEAF } }) },
  topString: { responses: ok(S) },
  freeObject: { responses: ok({ type: 'object' }) },
  textBody: { responses: { 200: { description: 'ok', content: { 'text/plain': { schema: S } } } } },
  anyMedia: { responses: { 200: { description: 'ok', content: { '*/*': { schema: LEAF } } } } },
  charset: { responses: { 200: { description: 'ok', content: { 'application/json;charset=UTF-8': { schema: LEAF } } } } },
  twoMedia: { responses: { 200: { description: 'ok', content: { 'application/xml': { schema: LEAF }, 'application/json': { schema: LEAF } } } } },
  anyText: { responses: { 200: { description: 'ok', content: { '*/*': { schema: S } } } } },
  formats: { responses: ok(obj({ i: { type: 'integer', format: 'int64' }, d: { type: 'number' }, m: { type: 'string', format: 'decimal' }, u: { type: 'string', format: 'uuid' }, l: { type: 'string', format: 'uri' } })) },
  formBody: send({ 'application/x-www-form-urlencoded': { schema: obj({ a: S, b: INT }) } }),
  multipart: send({ 'multipart/form-data': { schema: obj({ file: { type: 'string', format: 'binary' }, note: S }) } }),
  arrayBody: send(json({ type: 'array', items: LEAF })),
  optionalBody: send(json(LEAF), false),
  snake_case_id: { responses: ok(obj({ snake_field: S })) },
  'dash-id': { responses: ok(obj({ a: S })) },
  pathTypes: { path: '/typed/{id}/{kind}', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', format: 'int64' } }, { name: 'kind', in: 'path', required: true, schema: { type: 'string', enum: ['a', 'b'] } }], responses: ok(obj({ a: S })) },
  deepObject: { parameters: [query('filter', obj({ a: S }), { style: 'deepObject', explode: true })], responses: ok(obj({ a: S })) },
};
/** FastAPI가 만드는 OpenAPI 3.1의 모양. null일 수 있는 값을 anyOf로, 자리마다 타입이 다른 배열을 prefixItems로 적는다. */
const nullable = (schema) => ({ anyOf: [schema, { type: 'null' }], title: 'T' });
const PYTHON = { openapi: '3.1.0', info: { title: 'python', version: '1.0.0', contact: { name: '상품팀' } },
  paths: {
    '/items/{item_id}': { get: { summary: 'Read Item', operationId: 'read_item_items__item_id__get', parameters: [{ name: 'item_id', in: 'path', required: true, schema: INT }, query('q', nullable(S)), query('status', nullable({ $ref: '#/components/schemas/Status' }))], responses: ok({ $ref: '#/components/schemas/Item' }) } },
    '/pets': { get: { summary: 'Read Pet', operationId: 'read_pet', responses: ok({ oneOf: [{ $ref: '#/components/schemas/Dog' }, { $ref: '#/components/schemas/Cat' }], discriminator: { propertyName: 'kind' } }) } },
    '/items': { post: { summary: 'Create Item', operationId: 'create_item', requestBody: { required: true, content: json({ $ref: '#/components/schemas/Item' }) }, responses: ok({}) } },
  },
  components: { schemas: {
    Dog: obj({ kind: { type: 'string', const: 'dog' }, bark: S }), Cat: obj({ kind: { type: 'string', const: 'cat' }, lives: INT }),
    Status: { type: 'string', enum: ['on', 'off'] }, Owner: { type: 'object', properties: { team: S, level: INT } },
    Item: { type: 'object', required: ['id', 'kind'], properties: { id: INT, kind: { type: 'string', const: 'item' }, name: { ...nullable(S), default: null }, price: { type: 'number', exclusiveMinimum: 0 }, owner: nullable({ $ref: '#/components/schemas/Owner' }), note: { type: ['string', 'null'] }, pair: { type: 'array', prefixItems: [INT, S], minItems: 2, maxItems: 2 } } },
  } } };
const PICKED = ['id', 'kind', 'name', 'owner.team', 'pair'];
let w;
before(() => {
  w = workspace();
  const paths = Object.fromEntries(Object.entries(OPERATIONS).map(([id, { method = 'get', path = `/${id}`, ...op }]) => [path, { [method]: { operationId: id, summary: id, ...op } }]));
  writeFileSync(`${w.root}/specs/openapi/variety.yaml`, stringify({ openapi: '3.0.3', info: { title: 'variety', version: '1.0.0', contact: { name: '상품팀' } }, paths, components: { schemas: { Leaf: obj({ v: S }) } } }, { aliasDuplicateObjects: false }));
  writeFileSync(`${w.root}/specs/openapi/python.yaml`, stringify(PYTHON, { aliasDuplicateObjects: false }));
});
after(() => w.remove());
const run = (command, args, cwd) => { try { return execFileSync(command, args, { cwd, encoding: 'utf8', stdio: 'pipe' }); } catch (e) { return assert.fail(e.stdout + e.stderr); } };
function create(name, config) {
  const dir = `${w.root}/services/${name}`;
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/ojak.yaml`, `service: ${name}\n${config}\nuses:\n  variety:\n    apis: { ${Object.keys(OPERATIONS).map((id) => `${id}: all`).join(', ')} }\n  python:\n    apis: { ${name === 'variety-go' ? '' : 'read_pet: all, '}create_item: all, read_item_items__item_id__get: [${PICKED.join(', ')}] }\n`);
  return dir;
}
const make = (name) => generate(w.catalog(), [w.catalog().project(name)], { source: 'local' });

test('흔한 표기는 규칙에 걸리지 않는다', async () => assert.deepEqual((await lint(w.catalog())).filter((p) => p.rule !== 'unknown-service'), []));
test('TypeScript: 생성 코드와 연결 코드가 컴파일된다', async () => {
  const dir = create('variety-ts', 'language: typescript\noutput: src/clients'), installed = `${SOURCE}services/display/node_modules`;
  mkdirSync(`${dir}/node_modules`);
  for (const entry of readdirSync(installed)) symlinkSync(`${installed}/${entry}`, `${dir}/node_modules/${entry}`);
  writeFileSync(`${dir}/package.json`, '{"type":"module"}');
  cpSync(`${SOURCE}services/display/tsconfig.json`, `${dir}/tsconfig.json`);
  await make('variety-ts');
  typecheck(dir);
});
test('Go: 생성 코드와 연결 코드가 컴파일된다', async () => {
  const dir = create('variety-go', 'language: go\noutput: internal/generated');
  for (const f of ['go.mod', 'go.sum']) cpSync(`${SOURCE}services/shipping/${f}`, `${dir}/${f}`);
  w.edit('services/variety-go/go.mod', '../../platform/runtime/go', `${SOURCE}platform/runtime/go`);
  await make('variety-go');
  run('go', ['vet', './...'], dir);
});
test('Kotlin과 Java: 태그와 상관없이 서비스 이름의 클래스 하나를 만들고, 빈 문자열의 enum에 이름을 준다', async () => {
  const kotlin = create('variety-kt', 'language: kotlin\npackage: variety\noutput: src/main/kotlin'), java = create('variety-java', 'language: java\npackage: variety\noutput: src/main/java');
  writeFileSync(`${kotlin}/build.gradle.kts`, 'plugins { kotlin("jvm") }'); writeFileSync(`${java}/build.gradle`, "plugins { id 'java' }");
  await make('variety-kt'); await make('variety-java');
  for (const [dir, ext] of [[kotlin, 'kt'], [java, 'java']]) assert.deepEqual(globSync(`**/*Api.${ext}`, { cwd: dir }).map((f) => f.split('/').pop()).sort(), [`PythonApi.${ext}`, `VarietyApi.${ext}`]);
  assert.match(readFileSync(`${kotlin}/${globSync('**/EnumValues200Response.kt', { cwd: kotlin })[0]}`, 'utf8'), /@JsonProperty\(value = ""\) EMPTY\(""\)/);
});
test('YAML 1.1에서 boolean이나 숫자인 이름도 필드와 enum의 값으로 남는다', () => {
  const read = (dir, name) => readFileSync(`${w.root}/services/${dir}/${globSync(`**/${name}`, { cwd: `${w.root}/services/${dir}` })[0]}`, 'utf8');
  const model = read('variety-ts', 'YamlWords200Response.ts'), go = read('variety-go', 'model_yaml_words_200_response.go');
  for (const name of ['no', 'yes', 'y', 'off', 'null', '012', '1e3']) { assert.ok(go.includes(`\`json:"${name}"\``), name); assert.ok(model.includes(`'${name}'`), name); }
  for (const value of ['no', 'on', '010', '12:30', '2026-01-01']) assert.ok(model.includes(`'${value}'`), value);
  assert.match(read('variety-ts', 'VarietyApi.ts'), /queryParameters\['on'\]/);
});
test('*/*로 적은 응답도 필드를 고르고, 모의 서버는 JSON이나 글로 답한다', () => {
  const contract = w.catalog().byId.get('variety-openapi');
  assert.deepEqual(leaves(responseSchema(contract, 'anyMedia')), ['v']);
  assert.doesNotThrow(() => narrowOpenapi(parse(contract.content), { anyMedia: ['v'] }));
  const doc = withExamples(parse(contract.content)), types = (id) => Object.keys(Object.values(doc.paths).flatMap(Object.values).find((op) => op.operationId === id).responses[200].content);
  assert.deepEqual([types('anyMedia'), types('anyText')], [['application/json'], ['text/plain']]);
});
test('OpenAPI 3.1에서 null일 수 있는 객체의 안쪽 필드를 고르고, null일 수 있다는 표시는 남긴다', () => {
  const contract = w.catalog().byId.get('python-openapi'), item = PYTHON.components.schemas.Item, id = 'read_item_items__item_id__get';
  assert.ok(leaves(responseSchema(contract, id)).includes('owner.level'));
  const { Read_item_items__item_id__getResult: top, Read_item_items__item_id__getOwner: owner } = narrowOpenapi(PYTHON, { [id]: PICKED }).components.schemas;
  assert.deepEqual([Object.keys(top.properties), Object.keys(owner.properties)], [['id', 'kind', 'name', 'owner', 'pair'], ['team']]);
  assert.deepEqual(top.properties.owner, { ...item.properties.owner, anyOf: [{ $ref: '#/components/schemas/Read_item_items__item_id__getOwner' }, { type: 'null' }] });
  assert.deepEqual(keep(responseSchema(contract, id), ['owner.team']).properties.owner.anyOf.map((s) => Object.keys(s.properties ?? {})), [['team'], []]);
  assert.throws(() => narrowOpenapi(PYTHON, { [id]: ['owner.none'] }), /not in the spec: owner\.none/);
});
test('여러 모양의 응답: Kotlin과 Java는 하위 타입으로 읽고, TypeScript는 discriminator의 값으로 고른다', () => {
  const read = (dir, name) => readFileSync(`${w.root}/services/${dir}/${globSync(`**/${name}`, { cwd: `${w.root}/services/${dir}` })[0]}`, 'utf8');
  assert.match(read('variety-kt', 'DogOrCat.kt'), /JsonSubTypes\.Type\(value = Cat::class, name = "cat"\)/);
  assert.match(read('variety-kt', 'Cat.kt'), /\) : DogOrCat \{/);
  assert.match(read('variety-java', 'Cat.java'), /class Cat extends DogOrCat/);
  assert.match(read('variety-ts', 'ReadPet200Response.ts'), /case 'cat':/);
});
test('자리마다 타입이 다른 배열은 자리에 맞는 예시를 만든다', () => assert.deepEqual(sampleOf(PYTHON, PYTHON.components.schemas.Item.properties.pair), [1, 'example']));
