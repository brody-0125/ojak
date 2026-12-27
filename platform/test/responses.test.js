// 생성한 코드가 스펙에 맞는 응답을 읽는지 본다. 모델이 없는 응답, 본문이 없는 응답, JSON이 아닌 응답은 컴파일되지 않거나 실행할 때 실패하기 쉽다.
// 이 시험은 TypeScript와 Go를 실행한다. Kotlin, Java, Rust는 같은 스펙으로 따로 실행해 확인했고, 여기서는 고친 부분이 생성 코드에 있는지 본다.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { promisify } from 'node:util';
import { stringify } from 'yaml';
import { SOURCE, workspace } from './support.js';
import { generate } from '../lib/generation/codegen.js';

const S = { type: 'string' }, f = (format) => ({ type: 'string', format }), arr = (items) => ({ type: 'array', items }), ITEM = { $ref: '#/components/schemas/Item' }, JSON_TYPE = 'application/json';
/** 이름마다 [형식, 스키마, 보내는 본문, 읽은 값] */
const CASES = {
  day: [JSON_TYPE, f('date'), '"2026-01-02"', '2026-01-02'], time: [JSON_TYPE, f('date-time'), '"2026-01-02T03:00:00Z"', '2026-01-02T03:00:00Z'], days: [JSON_TYPE, arr(f('date')), '["2026-01-02"]', ['2026-01-02']],
  uid: [JSON_TYPE, f('uuid'), '"00000000-0000-4000-8000-000000000001"', '00000000-0000-4000-8000-000000000001'], count: [JSON_TYPE, { type: 'integer', format: 'int64' }, '9007199254740991', 9007199254740991], yes: [JSON_TYPE, { type: 'boolean' }, 'true', true],
  list: [JSON_TYPE, arr(ITEM), '[{"k":"a"}]', [{ k: 'a' }]], byKey: [JSON_TYPE, { type: 'object', additionalProperties: ITEM }, '{"x":{"k":"a"}}', { x: { k: 'a' } }], any: [JSON_TYPE, {}, '{"a":[1]}', { a: [1] }],
  hal: ['application/hal+json', ITEM, '{"k":"a"}', { k: 'a' }], csv: ['text/csv', S, '가,b', '가,b'], found: [JSON_TYPE, ITEM, '{"k":"a"}', { k: 'a' }], none: [JSON_TYPE, ITEM, undefined, null],
};
const names = Object.keys(CASES), id = (name) => `get${name[0].toUpperCase()}${name.slice(1)}`, VALUES = Object.fromEntries(names.map((name) => [name, CASES[name][3]]));
const spec = { openapi: '3.0.3', info: { title: 'rs', version: '1.0.0', contact: { name: '상품팀' } }, components: { schemas: { Item: { type: 'object', required: ['k'], properties: { k: S } } } },
  paths: Object.fromEntries(names.map((name) => [`/${name}`, { get: { operationId: id(name), responses: { 200: { description: 'ok', content: { [CASES[name][0]]: { schema: CASES[name][1] } } }, ...(['found', 'none'].includes(name) && { 204: { description: 'none' } }) } } }])) };

let w, server, base;
before(async () => {
  w = workspace();
  writeFileSync(`${w.root}/specs/openapi/rs.yaml`, stringify(spec, { aliasDuplicateObjects: false }));
  server = createServer((req, res) => {
    const [type, , body] = CASES[req.url.slice(1)];
    if (body === undefined) res.writeHead(204).end(); else res.writeHead(200, { 'content-type': `${type};charset=UTF-8` }).end(body);
  }).listen(0, '127.0.0.1');
  await new Promise((done) => server.once('listening', done));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); w.remove(); });

async function create(name, config, files = {}) {
  const dir = `${w.root}/services/${name}`;
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/ojak.yaml`, `service: ${name}\n${config}\nuses:\n  rs:\n    apis: { ${names.map((one) => `${id(one)}: all`).join(', ')} }\n`);
  for (const [file, text] of Object.entries(files)) writeFileSync(`${dir}/${file}`, text);
  if (name === 'rs-go') w.edit(`services/${name}/go.mod`, '../../platform/runtime/go', `${SOURCE}platform/runtime/go`);
  await generate(w.catalog(), [w.catalog().project(name)], { source: 'local' });
  return dir;
}
const run = async (command, args, cwd) => { try { return (await promisify(execFile)(command, args, { cwd })).stdout; } catch (e) { return assert.fail(e.stdout + e.stderr); } };
const read = (dir, pattern) => { const [file] = globSync(pattern, { cwd: dir }); assert.ok(file, pattern); return readFileSync(`${dir}/${file}`, 'utf8'); };

test('TypeScript: 응답을 읽고, 날짜만 돌려주는 API의 타입은 문자열이다', async () => {
  const dir = await create('rs-ts', 'language: typescript\noutput: src/clients', { 'package.json': '{"type":"module"}' });
  writeFileSync(`${dir}/run.ts`, `import { Configuration, RsApi } from '${dir}/${globSync('**/rs/generated/index.ts', { cwd: dir })[0]}';
const api = new RsApi(new Configuration({ basePath: '${base}' })) as any, out: any = {};
for (const [name, call] of ${JSON.stringify(names.map((name) => [name, id(name)]))}) out[name] = (await api[call]()) ?? null;
console.log(JSON.stringify(out));
`);
  assert.deepEqual(JSON.parse(await run('node', ['--experimental-transform-types', '--no-warnings', 'run.ts'], dir)), VALUES);
  // 필수 필드가 없으면 값이 아니라 오류다. ojak의 공통 코드가 이 오류를 protocol로 알린다.
  writeFileSync(`${dir}/broken.ts`, `import * as rs from '${dir}/${globSync('**/rs/generated/index.ts', { cwd: dir })[0]}';
for (const [name, body] of [['item', '{}'], ['list', '[{"k":"a"},{}]'], ['array', '[]'], ['null', '{"k":null}']]) {
  const api = new rs.RsApi(new rs.Configuration({ basePath: 'http://x', fetchApi: async () => new Response(body, { headers: { 'content-type': 'application/json' } }) }));
  await (name === 'list' ? api.getList() : api.getHal()).then((value) => console.log(name, JSON.stringify(value)), (e) => console.log(name, e.message));
}
`);
  assert.deepEqual((await run('node', ['--experimental-transform-types', '--no-warnings', 'broken.ts'], dir)).trim().split('\n'), ['item', 'list', 'array', 'null'].map((name) => `${name} Item is missing a required field: k`));
  const api = read(dir, '**/apis/RsApi.ts');
  for (const [name, type] of [['Day', 'string'], ['Time', 'string'], ['Days', 'Array<string>']]) assert.ok(api.includes(`async get${name}(initOverrides?: RequestInit | runtime.InitOverrideFunction): Promise<${type}>`), name);
});

test('Go: 모델 없이 시각만 돌려주는 API도 컴파일되고, 응답을 읽는다', async () => {
  const dir = await create('rs-go', 'language: go\noutput: internal/generated', Object.fromEntries(['go.mod', 'go.sum'].map((file) => [file, readFileSync(`${SOURCE}services/shipping/${file}`, 'utf8')])));
  const calls = names.map((name) => `\tif value, _, err := api.${id(name)[0].toUpperCase()}${id(name).slice(1)}(ctx).Execute(); err != nil {\n\t\tt.Fatal("${name}", err)\n\t} else {\n\t\tout["${name}"] = value\n\t}`).join('\n');
  writeFileSync(`${dir}/internal/generated/rs/responses_test.go`, `package rs\n\nimport (\n\t"context"\n\t"encoding/json"\n\t"os"\n\t"testing"\n)\n\nfunc TestResponses(t *testing.T) {\n\tconfig := NewConfiguration()\n\tconfig.Servers = ServerConfigurations{{URL: "${base}"}}\n\tapi, ctx, out := NewAPIClient(config).RsAPI, context.Background(), map[string]any{}\n${calls}\n\tresult, err := json.Marshal(out)\n\tif err != nil {\n\t\tt.Fatal(err)\n\t}\n\tos.WriteFile("${w.root}/go.json", result, 0o644)\n}\n`);
  await run('go', ['test', '-run', 'TestResponses', './internal/generated/rs'], dir);
  assert.deepEqual(JSON.parse(readFileSync(`${w.root}/go.json`, 'utf8')), VALUES);
});

test('Kotlin: 본문이 없을 수 있는 응답은 null이고, 있어야 하는데 없으면 읽지 못한 응답이다', async () => {
  const api = read(await create('rs-kt', 'language: kotlin\npackage: responses\noutput: src/main/kotlin', { 'build.gradle.kts': 'plugins { kotlin("jvm") }' }), '**/apis/RsApi.kt');
  assert.doesNotMatch(api, /result\.body!!/);
  assert.match(api, /fun getNone\(\): Item\? \{\n.*\n +return result\.body\n/);
  assert.match(api, /fun getList\(\): kotlin\.collections\.List<Item> \{\n.*\n +return result\.body \?: throw org\.springframework\.web\.client\.RestClientException\("The response has no body"\)\n/);
});

test('Rust: 본문이 없을 수 있는 응답은 Option이고, 쓰는 crate를 Cargo.toml에 적는다', async () => {
  const dir = await create('rs-rs', 'language: rust\noutput: generated'), api = read(dir, '**/apis/rs_api.rs'), cargo = read(dir, '**/rs-client/Cargo.toml');
  assert.match(api, /pub async fn get_none\(.*\) -> Result<Option<models::Item>, Error<GetNoneError>> \{/);
  assert.match(api, /if content\.is_empty\(\) \{\n +return Ok\(None\);/);
  assert.match(api, /pub async fn get_hal\(.*\) -> Result<models::Item, /);
  assert.match(api.slice(api.indexOf('fn get_csv(')), /^[\s\S]*?ContentType::Text => return Ok\(content\),/);
  assert.doesNotMatch(api.slice(api.indexOf('fn get_list('), api.indexOf('fn get_list(') + 2000), /ContentType::Text => return Ok/);
  assert.match(read(dir, '**/apis/mod.rs'), /content_type\.starts_with\("text\/"\)/);
  for (const crate of ['chrono', 'uuid']) assert.equal(cargo.match(new RegExp(`^${crate} = `, 'gm'))?.length, 1, crate);
});

test('Node 공통 코드: 오류 응답의 본문이 규약과 달라도 거절로 알린다', async () => {
  const { remote } = await import('../runtime/node/index.ts');
  const kinds = async (status, body) => remote('item', Promise.reject(Object.assign(new Error(), { response: new Response(body, { status }) }))).catch((e) => [e.name, e.kind, e.status, e.code, e.message]);
  for (const body of ['null', '<h1>', '', '{"code":{},"detail":[]}']) assert.deepEqual(await kinds(400, body), ['RemoteError', 'rejected', 400, 'UPSTREAM_REJECTED', 'The item service rejected the request.'], body);
  assert.deepEqual(await kinds(409, '{"code":"OUT","detail":"없음"}'), ['RemoteError', 'rejected', 409, 'OUT', '없음']);
});
