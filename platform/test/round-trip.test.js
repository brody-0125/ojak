// 생성한 코드가 스펙에 맞는 JSON을 읽고 다시 쓸 때 값을 잃거나 바꾸지 않는지 본다. 컴파일만 해서는 드러나지 않는다.
// 이 시험은 TypeScript와 Go를 실행한다. Kotlin, Java, Rust는 같은 표본으로 따로 확인했고, 여기서는 생성기에 넘기는 모양을 본다.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { stringify } from 'yaml';
import { SOURCE, workspace } from './support.js';
import { generate, renamedFields, renamedValues } from '../lib/generation/codegen.js';
import { withNulls } from '../lib/languages/kotlin.js';
import { readOnce } from '../lib/languages/rust.js';
import { parameters } from '../lib/parameters.js';
import { forLanguage } from '../lib/contracts/shapes.js';

const ref = (n) => ({ $ref: `#/components/schemas/${n}` }), S = { type: 'string' }, INT = { type: 'integer' }, f = (format, type = 'string') => ({ type, format });
const o = (properties, required = Object.keys(properties), more = {}) => ({ type: 'object', required, properties, ...more }), arr = (items) => ({ type: 'array', items }), map = (additionalProperties) => ({ type: 'object', additionalProperties });
/** 스키마와, 그 스키마에 맞는 값 */
const T = {
 Names: [o({ 'order-id': S, 'a.b': S, _links: S, '1st': S, snake_case: S, PascalCase: S, URLPath: S, xId: S, aB: S, orderId: S, orderID: S, type: S, class: S, $ref2: S, '@type': S, 'with space': S, is_active: { type: 'boolean' }, isOpen: { type: 'boolean' } }), { 'order-id': 'a', 'a.b': 'b', _links: 'c', '1st': 'd', snake_case: 'e', PascalCase: 'f', URLPath: 'g', xId: 'h', aB: 'i', orderId: 'o1', orderID: 'o2', type: 'j', class: 'k', $ref2: 'l', '@type': 'm', 'with space': 'n', is_active: true, isOpen: false }],
 Formats: [o({ at: f('date-time'), off: f('date-time'), ms: f('date-time'), d: f('date'), u: f('uuid'), l: f('uri'), i64: f('int64', 'integer'), i32: f('int32', 'integer'), dbl: f('double', 'number'), flt: f('float', 'number'), num: { type: 'number' }, dec: f('decimal'), b: f('byte'), t: f('time'), dur: f('duration') }), { at: '2026-01-02T03:04:05Z', off: '2026-01-02T03:04:05+09:00', ms: '2026-01-02T03:04:05.123Z', d: '2026-01-02', u: '00000000-0000-4000-8000-000000000001', l: 'https://example.com/a?b=c', i64: 9007199254740991, i32: 5, dbl: 1.25, flt: 2.5, num: 12345.67, dec: '10.50', b: 'aGVsbG8=', t: '10:11:12', dur: 'P1D' }],
 Dates: [o({ list: arr(f('date-time')), days: arr(f('date')), byKey: map(f('date-time')), opt: f('date-time'), inner: o({ at: f('date-time') }) }, ['list']), { list: ['2026-01-02T03:04:05Z'], days: ['2026-01-02'], byKey: { a: '2026-01-02T03:04:05Z' }, opt: '2026-01-02T03:04:05Z', inner: { at: '2026-01-02T03:04:05Z' } }],
 Maps: [o({ m: map(arr(ref('Leaf'))), mm: map(map(INT)), any: { type: 'object' }, leafs: map(ref('Leaf')), nested: arr(arr(ref('Leaf'))), anyv: {} }), { m: { k_1: [{ v_v: 'a' }] }, mm: { a: { b_c: 1 } }, any: { x: 1, y: { z_z: [1, 'a', null] } }, leafs: { q: { v_v: 'b' } }, nested: [[{ v_v: 'c' }], []], anyv: { a_a: [1] } }],
 Open: [{ ...o({ id: S }), additionalProperties: INT }, { id: 'a', extra_a: 1 }],
 Nulls: [o({ a: { ...S, nullable: true }, n: { nullable: true, allOf: [ref('Leaf')] }, l: { ...arr({ ...S, nullable: true }), nullable: true }, e: { type: 'string', enum: ['X', 'Y', null], nullable: true } }), { a: null, n: null, l: ['a', null], e: null }],
 Enums: [o({ e: { type: 'string', enum: ['A-1', 'A 1', '1A', 'a', 'on'] }, n: { ...INT, enum: [1, 2, -1] }, l: arr({ type: 'string', enum: ['x-1', 'y'] }), m: map({ type: 'string', enum: ['x-1', 'y'] }), r: ref('State') }), { e: 'A 1', n: -1, l: ['x-1'], m: { k: 'y' }, r: 'in-progress' }],
 Merged: [{ allOf: [ref('Leaf'), o({ at: f('date-time') }), { type: 'object', properties: { opt: INT } }] }, { v_v: 'a', at: '2026-01-02T03:04:05Z', opt: 3 }],
 Tree: [o({ name: S, kids: arr(ref('Tree')), up: ref('Tree') }, ['name']), { name: 'a', kids: [{ name: 'b', kids: [] }], up: { name: 'c' } }],
 Defaults: [o({ size: { ...INT, default: 20 }, on: { type: 'boolean', default: true }, s: { type: 'string', default: 'x' } }, []), { size: 5, on: false, s: 'y' }],
 Open2: [{ ...o({ id: S }), additionalProperties: true }, { id: 'a' }],
 Lists: [o({ g: arr(arr({ type: 'string', enum: ['x-1', 'y'] })), ml: map(arr({ type: 'string', enum: ['x-1', 'y'] })), mn: map({ ...S, nullable: true }), decs: arr(f('decimal')) }), { g: [['x-1']], ml: { k: ['y'] }, mn: { a: null, b: 'c' }, decs: ['1.10'] }],
 Patch: [o({ req: { ...S, nullable: true }, opt: S, list: arr(S), size: { ...INT, default: 20 }, obj: ref('Leaf') }, ['req']), { req: null, size: 20 }],
 Uniq: [o({ tags: { ...arr(S), uniqueItems: true }, zero: INT, empty: S, no: { type: 'boolean' }, none: arr(S) }, []), { tags: ['b', 'a'], zero: 0, empty: '', no: false, none: [] }],
};
T.Korean = [o({ 상태: { type: 'string', enum: ['판매중', '품절'] }, 주소: o({ 우편번호: S, 목록: arr({ ...INT, enum: [1, 2] }) }), 이력: arr(o({ 시각: f('date-time') })), '주문 번호': S, memo: S }), { 상태: '품절', 주소: { 우편번호: '04524', 목록: [2] }, 이력: [{ 시각: '2026-01-02T03:04:05Z' }], '주문 번호': 'o-1', memo: 'm' }];
T.Hard = [o({ '2fa': { type: 'string', enum: ['ON', 'OFF'] }, URL: { type: 'string', enum: ['A'] }, true: S, option: { type: 'string', enum: ['none', 'entries'] }, levels: arr({ ...INT, enum: [1, 2] }), deep: arr(map({ type: 'string', enum: ['x-1', 'y'] })), raw: { ...f('byte'), nullable: true } }), { '2fa': 'ON', URL: 'A', true: 't', option: 'entries', levels: [2, 1], deep: [{ k: 'y' }], raw: null }];
T.OpenNames = [{ ...o({ 'order-id': S }), additionalProperties: S }, { 'order-id': 'a', other: 'b' }];
T.NullRefs = [o({ wraps: arr({ allOf: [ref('Row')], nullable: true }), byKey: map({ allOf: [ref('Row')], nullable: true }), books: arr({ allOf: [ref('Book')], nullable: true }) }), { wraps: [['a'], null], byKey: { k: ['b'], n: null }, books: [{ x: 1 }, null] }];
const names = Object.keys(T), samples = Object.fromEntries(names.map((n) => [n, T[n][1]])), spec = { openapi: '3.0.3', info: { title: 'rt', version: '1.0.0', contact: { name: '상품팀' } }, paths: Object.fromEntries(names.map((n) => [`/${n}`, { post: { operationId: `send${n}`, summary: n, requestBody: { required: true, content: { 'application/json': { schema: ref(n) } } }, responses: { 200: { description: 'ok', content: { 'application/json': { schema: ref(n) } } } } } }])), components: { schemas: { Leaf: o({ v_v: S }), Row: arr(S), Book: map(INT), State: { type: 'string', enum: ['done', 'in-progress'] }, ...Object.fromEntries(names.map((n) => [n, T[n][0]])) } } };

let w;
before(() => { w = workspace(); writeFileSync(`${w.root}/specs/openapi/rt.yaml`, stringify(spec, { aliasDuplicateObjects: false })); writeFileSync(`${w.root}/samples.json`, JSON.stringify(samples)); });
after(() => w.remove());
async function create(name, config, files = {}) {
  const dir = `${w.root}/services/${name}`;
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/ojak.yaml`, `service: ${name}\n${config}\nuses:\n  rt:\n    apis: { ${names.map((n) => `send${n}: all`).join(', ')} }\n`);
  for (const [file, text] of Object.entries(files)) writeFileSync(`${dir}/${file}`, text);
  if (name === 'rt-go') w.edit(`services/${name}/go.mod`, '../../platform/runtime/go', `${SOURCE}platform/runtime/go`);
  await generate(w.catalog(), [w.catalog().project(name)], { source: 'local' });
  return dir;
}
const run = (command, args, cwd) => { try { return execFileSync(command, args, { cwd, encoding: 'utf8', stdio: 'pipe' }); } catch (e) { return assert.fail(e.stdout + e.stderr); } };
/** 날짜는 같은 시각이면 같은 값으로 본다. */
const same = (value) => JSON.parse(JSON.stringify(value), (key, v) => (typeof v === 'string' && /^\d{4}-\d\d-\d\d(T|$)/.test(v) ? Date.parse(v) : v));

test('TypeScript: 읽고 다시 쓴 값이 처음과 같다', async () => {
  const dir = await create('rt-ts', 'language: typescript\noutput: src/clients', { 'package.json': '{"type":"module"}' }), models = `${dir}/${globSync('**/models/index.ts', { cwd: dir })[0]}`;
  writeFileSync(`${dir}/run.ts`, `import * as M from '${models}';\nimport { readFileSync } from 'node:fs';\nconst s = JSON.parse(readFileSync('${w.root}/samples.json', 'utf8')), m = M as any;\nconsole.log(JSON.stringify(Object.fromEntries(Object.keys(s).map((n) => [n, m[n + 'ToJSON'](m[n + 'FromJSON'](s[n]))]))));`);
  assert.deepEqual(same(JSON.parse(run('node', ['--experimental-transform-types', '--no-warnings', 'run.ts'], dir))), same(samples));
});
test('Go: 읽고 다시 쓴 값이 처음과 같다', async () => {
  const dir = await create('rt-go', 'language: go\noutput: internal/generated', Object.fromEntries(['go.mod', 'go.sum'].map((f) => [f, readFileSync(`${SOURCE}services/shipping/${f}`, 'utf8')])));
  const each = names.map((n) => `\t{\n\t\tv := ${n}{}\n\t\tif e := json.Unmarshal(m["${n}"], &v); e != nil {\n\t\t\tt.Fatal("${n}", e)\n\t\t}\n\t\to["${n}"] = v\n\t}`).join('\n');
  writeFileSync(`${dir}/internal/generated/rt/trip_test.go`, `package rt\n\nimport (\n\t"encoding/json"\n\t"os"\n\t"testing"\n)\n\nfunc TestTrip(t *testing.T) {\n\tb, _ := os.ReadFile("${w.root}/samples.json")\n\tm, o := map[string]json.RawMessage{}, map[string]any{}\n\tif e := json.Unmarshal(b, &m); e != nil {\n\t\tt.Fatal(e)\n\t}\n${each}\n\tr, e := json.Marshal(o)\n\tif e != nil {\n\t\tt.Fatal(e)\n\t}\n\tos.WriteFile("${w.root}/go.json", r, 0o644)\n}\n`);
  run('go', ['test', '-run', 'TestTrip', './internal/generated/rt'], dir);
  assert.deepEqual(same(JSON.parse(readFileSync(`${w.root}/go.json`, 'utf8'))), same(samples));
});
test('Kotlin과 Java: 넣지 않은 선택 필드는 보내지 않고, null을 허용하는 필수 필드는 null로 보낸다', async () => {
  const kotlin = await create('rt-kt', 'language: kotlin\npackage: trip\noutput: src/main/kotlin', { 'build.gradle.kts': 'plugins { kotlin("jvm") }' }), java = await create('rt-java', 'language: java\npackage: trip\noutput: src/main/java', { 'build.gradle': "plugins { id 'java' }" });
  const read = (dir, name) => readFileSync(`${dir}/${globSync(`**/${name}`, { cwd: dir })[0]}`, 'utf8'), patch = read(kotlin, 'Patch.kt'), sent = read(java, 'Patch.java');
  const inclusion = (field) => new RegExp(`@get:JsonProperty\\("${field}"\\)\\n +@get:JsonInclude\\(JsonInclude\\.Include\\.(\\w+)\\)`).exec(patch)?.[1];
  assert.deepEqual(['req', 'opt', 'list', 'size', 'obj'].map(inclusion), ['ALWAYS', 'NON_NULL', 'NON_NULL', 'NON_NULL', 'NON_NULL']);
  assert.match(patch, /^import com\.fasterxml\.jackson\.annotation\.JsonInclude$/m);
  assert.doesNotMatch(read(kotlin, 'Leaf.kt'), /JsonInclude/);
  assert.doesNotMatch(sent, /USE_DEFAULTS|list = new ArrayList<>\(\);\n\n/);
  assert.match(sent, / List<String> _list;/);
});
test('Kotlin: 필드의 값과 이름에 특별한 글자가 있어도 표시를 한 번만 붙인다', () => {
  const field = (name, rest) => `    @get:JsonProperty("${name}")\n    ${rest}`, text = `import com.fasterxml.jackson.annotation.JsonProperty\n${field('a\\"b', 'override val a: kotlin.String? = "x? = y",')}\n${field('b', 'val b: kotlin.String,')}\n`;
  assert.equal(withNulls(text).match(/@get:JsonInclude/g).length, 1);
});
test('생성기에 넘기는 모양: 문자열 decimal, map 안의 enum, null이 있는 배열, 정하지 않은 필드', () => {
  const shaped = (language, name) => forLanguage(spec, language).components.schemas[name].properties, CODE = { type: 'string', enum: ['x-1', 'y'] };
  for (const language of ['go', 'kotlin', 'java', 'rust', 'typescript', undefined]) assert.deepEqual(shaped(language, 'Lists').decs, arr(S));
  for (const language of ['kotlin', 'java', 'rust']) assert.deepEqual([shaped(language, 'Lists').g, shaped(language, 'Enums').m, shaped(language, 'Enums').l], [arr(arr(S)), map(S), arr(CODE)]);
  assert.deepEqual([shaped('go', 'Enums').m, shaped('rust', 'Lists').mn, shaped('java', 'Lists').mn], [map(CODE), map({}), map({ ...S, nullable: true })]);
  assert.deepEqual(['kotlin', 'java'].map((language) => 'additionalProperties' in forLanguage(spec, language).components.schemas.Open), [false, true]);
  const named = { components: { schemas: { format: o({ enum: S, format: f('decimal'), properties: S }) } } };
  assert.deepEqual(forLanguage(named, 'kotlin'), { components: { schemas: { format: o({ enum: S, format: S, properties: S }) } } });
});
test('생성 코드에서 같은 이름이 되는 필드에는 번호를 붙인다', () => {
  assert.deepEqual(renamedFields('typescript', { components: { schemas: { Names: spec.components.schemas.Names } } }), { orderId: 'orderId2', aB: 'aB2', orderID: 'orderId3', '@type': 'type2' });
  assert.deepEqual([renamedFields('go', spec)['@type'], renamedFields('rust', spec).orderID], ['Type2', 'order_id_3']);
  const split = { components: { schemas: { A: { allOf: [o({ 'a-b': S }), o({ a_b: S })] } } } };
  assert.deepEqual(renamedFields('java', split), { a_b: 'aB2' });
});
test('생성기가 쓰지 못하는 이름은 바꾸고, 보내고 받는 이름과 값은 그대로 둔다', () => {
  const shaped = (language, name) => forLanguage(spec, language).components.schemas[name].properties, moved = (language, name) => Object.entries(shaped(language, name)).filter(([, field]) => (field.items ?? field).$ref).map(([field]) => field);
  for (const language of ['go', 'kotlin', 'java', 'rust', 'typescript']) assert.deepEqual(moved(language, 'Korean'), ['상태', '주소', '이력'], language);
  assert.deepEqual(moved(undefined, 'Korean'), []);
  assert.deepEqual(shaped('rust', 'Korean').상태, ref('KoreanValue'));
  assert.deepEqual(Object.fromEntries(['go', 'kotlin', 'java', 'rust', 'typescript'].map((language) => [language, moved(language, 'Hard')])), { go: [], kotlin: ['2fa', 'URL'], java: ['2fa'], rust: ['option', 'levels'], typescript: [] });
  assert.deepEqual(shaped('java', 'Hard').deep, arr(map(S)));
  assert.deepEqual(['go', 'rust', 'typescript', 'java'].map((language) => renamedFields(language, spec)['주문 번호']), ['X주문_번호', '주문_번호', '주문_번호', undefined]);
  assert.equal(renamedFields('java', spec).true, '_true');
  assert.deepEqual([renamedValues('kotlin', spec).entries, renamedValues('rust', spec).품절], ['entriesValue', '품절']);
  assert.equal(readOnce('    #[serde_as(as = "Option<Base64>")]\n    #[serde(rename = "raw", deserialize_with = "Option::deserialize")]\n'), '    #[serde_as(as = "Option<Base64>")]\n    #[serde(rename = "raw")]\n');
});
test('OpenAPI 3.1의 표기: 여러 타입, 값만 적은 enum과 const, null을 더한 anyOf', () => {
  const NULL = { type: 'null' }, shaped = (language, field) => forLanguage({ components: { schemas: { A: o({ f: field }) } } }, language).components.schemas.A.properties.f;
  const either = { type: ['string', 'integer', 'null'], description: '번호나 이름' }, inner = (one) => map({ anyOf: [one, NULL] });
  for (const language of ['kotlin', 'java', 'rust']) assert.deepEqual(shaped(language, either), { description: '번호나 이름' });
  for (const language of ['go', 'typescript']) assert.deepEqual(shaped(language, either), either);
  for (const language of ['kotlin', 'java']) assert.deepEqual([{ type: 'string', enum: ['A'] }, { enum: ['A'] }, { const: 'A' }].map((one) => shaped(language, inner(one))), Array(3).fill(map(S)), language);
  assert.deepEqual(shaped('java', map({ const: 1 })), map(INT));
  assert.deepEqual(shaped('kotlin', arr({ anyOf: [arr({ enum: ['A'] }), NULL] })), arr(arr(S)));
});
test('같은 이름이 되는 두 필드를 객체마다 다른 순서로 적어도 하나만 번호를 붙인다', () => {
  const swapped = { components: { schemas: { A: o({ Name: S, name: S }), B: o({ name: S, Name: S }), C: o({ name: S, Name: S, _name: S }) } } };
  assert.deepEqual(renamedFields('go', swapped), { name: 'Name2', _name: 'Name3' });
});
test('파라미터: 부르는 이름과, 보낼 수 있는 값의 타입', () => {
  const p = (name, schema, more) => ({ name, in: 'query', schema, ...more }), CODE = { type: 'string', enum: ['A', 'B'] }, SIZES = { type: 'integer', enum: [1, 2] };
  const made = (language, ...list) => { const { doc, names } = parameters({ paths: { '/x': { get: { operationId: 'x', parameters: list } } } }, language); return { names, schemas: Object.fromEntries((doc.paths['/x'].get.parameters).map((one) => [one.name, one.schema])) }; };
  const filter = p('filter', o({ 'created-at': S, owner: S }), { style: 'deepObject', explode: true });
  for (const language of ['go', 'kotlin', 'java', 'rust', 'typescript']) assert.deepEqual(made(language, filter).names, { 'filter[created-at]': 'filterCreatedAt', 'filter[owner]': 'filterOwner' });
  assert.deepEqual([made('go', p('정렬 기준', S)).names, made('rust', p('정렬 기준', S)).names, made(undefined, p('정렬 기준', S)).names], [{ '정렬 기준': 'x정렬기준' }, { '정렬 기준': '정렬기준' }, {}]);
  // Kotlin과 Java의 클래스 파일 이름에 한글이 들어가지 않게 한다. 정수 enum의 배열은 Kotlin에서만 컴파일되지 않는다.
  assert.deepEqual([made('java', p('정렬', CODE)).schemas.정렬, made('java', p('sort', CODE)).schemas.sort], [{ type: 'string', description: 'One of A, B' }, CODE]);
  assert.deepEqual(['kotlin', 'java'].map((language) => made(language, p('sizes', arr(SIZES))).schemas.sizes.items.enum), [undefined, [1, 2]]);
  for (const language of ['go', 'kotlin', 'java', 'rust']) assert.deepEqual(made(language, p('key', { type: ['string', 'integer'] }), p('keys', arr({ oneOf: [S, INT] }))).schemas, { key: S, keys: arr(S) }, language);
  // 브라우저 앱: 헤더로는 null을 보낼 수 없다.
  const header = (name, schema) => p(name, schema, { in: 'header' }), NULL = { type: 'null' };
  assert.deepEqual(made(undefined, header('A', { type: ['string', 'null'] }), header('B', { ...CODE, nullable: true }), header('C', { type: ['string', 'null'], enum: ['A', null] }), header('D', { anyOf: [INT, NULL] }), header('E', S), p('q', { type: ['string', 'null'] })).schemas,
    { A: S, B: CODE, C: { type: 'string', enum: ['A'] }, D: { anyOf: [INT] }, E: S, q: { type: ['string', 'null'] } });
});
test('null을 허용하는 enum과 정수 enum의 배열도 이름을 붙인다', () => {
  const NULL = { type: 'null' }, SIZE = { type: 'integer', enum: [1, 2] }, shaped = (language, properties) => forLanguage({ paths: { '/a': {} }, components: { schemas: { A: o(properties) } } }, language).components.schemas;
  const rust = shaped('rust', { default: { anyOf: [{ type: 'string', enum: ['x'] }, NULL] }, sizes: { anyOf: [arr(SIZE), NULL] } });
  assert.deepEqual([rust.A.properties.default.anyOf[0], rust.A.properties.sizes.anyOf[0].items, rust.SizesValue], [ref('DefaultValue'), ref('SizesValue'), SIZE]);
  const java = { components: { schemas: { A: { ...o({ additionalProperties: S }), additionalProperties: S }, B: o({ other: S }) } } };
  assert.deepEqual(renamedFields('java', java), { additionalProperties: 'additionalPropertiesField' });
});
test('배열과 map 안에 allOf나 anyOf로 하나만 감싸 적은 값도 그 타입으로 읽는다', () => {
  const NULL = { type: 'null' }, CODE = { type: 'string', enum: ['x'] };
  const shaped = (language, properties) => forLanguage({ paths: { '/a': {} }, components: { schemas: { Code: CODE, Line: o({ sku: S }), A: o(properties) } } }, language).components.schemas.A.properties;
  const given = { codes: arr({ allOf: [ref('Code')], nullable: true }), lines: map({ anyOf: [ref('Line'), NULL] }), byName: map({ allOf: [CODE] }) };
  for (const language of ['kotlin', 'java']) assert.deepEqual(shaped(language, given), { codes: arr(ref('Code')), lines: map(ref('Line')), byName: map({ type: 'string' }) }, language);
  // Go는 목록 안의 null을 빈 값으로 읽지만, 필수 필드가 있는 객체의 자리에서는 오류를 낸다.
  assert.deepEqual(shaped('go', given), { ...given, lines: map({}) });
});
test('Go: null을 허용하는 배열과 map의 이름을 배열 안에서 가리켜도 컴파일되는 타입을 쓴다', () => {
  const items = { anyOf: [ref('Row'), { type: 'null' }] }, shaped = (one) => forLanguage({ paths: { '/a': {} }, components: { schemas: { Row: arr(S), A: o({ rows: arr(one) }) } } }, 'go').components.schemas.A.properties.rows;
  assert.deepEqual([shaped(items), shaped(ref('Row'))], [arr({}), arr(ref('Row'))]);
});
