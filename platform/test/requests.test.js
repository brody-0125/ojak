// 생성한 코드가 보내는 요청과 읽는 응답이 스펙과 같은지 본다. 컴파일만 해서는 드러나지 않는다.
// 이 시험은 TypeScript, 브라우저 앱, Go를 실행한다. Kotlin, Java, Rust는 같은 스펙으로 따로 실행해 확인했고, 여기서는 고친 부분이 생성 코드에 있는지 본다.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { promisify } from 'node:util';
import { stringify } from 'yaml';
import { SOURCE, workspace } from './support.js';
import { generate } from '../lib/generation/codegen.js';
import { parameters } from '../lib/parameters.js';

const S = { type: 'string' }, INT = { type: 'integer' }, arr = (items) => ({ type: 'array', items }), o = (properties, required = Object.keys(properties)) => ({ type: 'object', required, properties });
const q = (name, schema, more = {}) => ({ name, in: 'query', schema, ...more }), h = (name, schema) => ({ name, in: 'header', schema });
const none = { responses: { 204: { description: 'none' } } }, body = (type, schema) => ({ requestBody: { required: true, content: { [type]: { schema } } } }), gives = (type, schema) => ({ responses: { 200: { description: 'ok', content: { [type]: { schema } } } } });
const BINARY = { type: 'string', format: 'binary' }, DATE = { type: 'string', format: 'date' }, TIME = { type: 'string', format: 'date-time' }, MAP = { type: 'object', additionalProperties: S };
const ops = {
  '/query': { get: { operationId: 'query', parameters: [q('ids', arr(S), { explode: false }), q('tags', arr({ type: 'string', enum: ['A-1', 'B'] })), q('pipes', arr(S), { style: 'pipeDelimited', explode: false }), q('from', TIME), q('days', arr(DATE)), q('kind', { type: 'string', enum: ['x-1', 'y'] }), h('X-At', TIME), h('X-List', arr(INT))], ...none } },
  '/objects': { get: { operationId: 'objects', parameters: [q('filter', o({ a: S, n: INT }, []), { style: 'deepObject', explode: true }), q('page', o({ size: INT, sort: S }, [])), { name: 'json', in: 'query', content: { 'application/json': { schema: o({ a: S }) } } }], ...none } },
  '/map': { get: { operationId: 'mapParam', parameters: [q('m', MAP)], ...none } },
  '/deep-map': { get: { operationId: 'deepMap', parameters: [q('m', MAP, { style: 'deepObject', explode: true })], ...none } },
  '/form': { post: { operationId: 'form', ...body('application/x-www-form-urlencoded', o({ a: S, list: arr(S) })), ...none } },
  '/multi': { post: { operationId: 'multi', ...body('multipart/form-data', o({ files: arr(BINARY), tags: arr(S), meta: { $ref: '#/components/schemas/Meta' } })), ...none } },
  '/text': { post: { operationId: 'sendText', ...body('text/plain', S), ...gives('text/plain', S) } },
  '/file': { post: { operationId: 'sendFile', ...body('application/octet-stream', BINARY), ...gives('application/octet-stream', BINARY) } },
  '/name': { get: { operationId: 'name', ...gives('application/json', S) } },
};
const spec = { openapi: '3.0.3', info: { title: 'rq', version: '1.0.0', contact: { name: '상품팀' } }, paths: ops, components: { schemas: { Meta: o({ k: S }) } } };
const ids = Object.values(ops).flatMap((item) => Object.values(item)).map((op) => op.operationId);

/** 받은 요청을 비교하기 쉬운 모양으로 남긴다. 쿼리의 순서와 인코딩 방식은 언어마다 달라도 된다. */
function seen(req, raw) {
  const url = new URL(req.url, 'http://x'), type = req.headers['content-type'] ?? '', boundary = /boundary="?([^";]+)/.exec(type)?.[1];
  const parts = boundary && raw.split(`--${boundary}`).slice(1, -1).map((part) => {
    const [head, ...rest] = part.trim().split('\r\n\r\n');
    return [/ name="(.*?)"/.exec(head)[1], / filename="(.*?)"/.exec(head) && !/application\/json/i.test(head) ? 'file' : /content-type: ([^;\r\n]+)/i.exec(head)?.[1], rest.join('\r\n\r\n')];
  }).sort((a, b) => (`${a}` < `${b}` ? -1 : 1));
  return { query: [...url.searchParams].sort((a, b) => (`${a}` < `${b}` ? -1 : 1)), type: type.replace(/;.*/, ''), at: req.headers['x-at'], list: req.headers['x-list'], body: parts ?? (type.includes('urlencoded') ? [...new URLSearchParams(raw)].sort((a, b) => (`${a}` < `${b}` ? -1 : 1)) : raw) };
}
const EXPECTED = {
  '/query': { query: [['days', '2026-01-02'], ['from', '2026-01-02T03:00:00Z'], ['ids', '가,b c'], ['kind', 'x-1'], ['pipes', 'p|q'], ['tags', 'A-1'], ['tags', 'B']], type: '', at: '2026-01-02T12:00:00+09:00', list: '1,2', body: '' },
  '/objects': { query: [['filter[a]', 'x+y'], ['filter[n]', '1'], ['json', '{"a":"b"}'], ['size', '2'], ['sort', 'a,b']], type: '', body: '' },
  '/map': { query: [['a.b', '2'], ['k', 'v w']], type: '', body: '' },
  '/deep-map': { query: [['m[k]', 'v']], type: '', body: '' },
  '/form': { query: [], type: 'application/x-www-form-urlencoded', body: [['a', 'x&y'], ['list', '1'], ['list', '2']] },
  '/multi': { query: [], type: 'multipart/form-data', body: [['files', 'file', ''], ['files', 'file', 'data'], ['meta', 'application/json', '{"k":"v"}'], ['tags', undefined, 't,1'], ['tags', undefined, 't2']] },
  '/text': { query: [], type: 'text/plain', body: 'say "hi"' },
  '/file': { query: [], type: 'application/octet-stream', body: 'data' },
  '/name': { query: [], type: '', body: '' },
};
const RESULTS = { text: 'say "hi"', file: [0, 255, 1], name: 'a"b' };

let w, server, base;
const requests = new Map();
before(async () => {
  w = workspace();
  writeFileSync(`${w.root}/specs/openapi/rq.yaml`, stringify(spec, { aliasDuplicateObjects: false }));
  writeFileSync(`${w.root}/data.txt`, 'data');
  writeFileSync(`${w.root}/empty.txt`, '');
  server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const path = new URL(req.url, 'http://x').pathname;
    requests.set(path, seen(req, Buffer.concat(chunks).toString()));
    const [type, answer] = { '/text': ['text/plain', 'say "hi"'], '/file': ['application/octet-stream', Buffer.from([0, 255, 1])], '/name': ['application/json', '"a\\"b"'] }[path] ?? [];
    res.writeHead(type ? 200 : 204, type && { 'content-type': type }).end(answer);
  }).listen(0, '127.0.0.1');
  await new Promise((done) => server.once('listening', done));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); w.remove(); });

async function create(name, config, files = {}) {
  const dir = `${w.root}/services/${name}`;
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/ojak.yaml`, `service: ${name}\n${config}\nuses:\n  rq:\n    apis: { ${ids.map((id) => `${id}: all`).join(', ')} }\n`);
  for (const [file, text] of Object.entries(files)) writeFileSync(`${dir}/${file}`, text);
  if (name === 'rq-go') w.edit(`services/${name}/go.mod`, '../../platform/runtime/go', `${SOURCE}platform/runtime/go`);
  await generate(w.catalog(), [w.catalog().project(name)], { source: 'local' });
  return dir;
}
const run = async (command, args, cwd) => { requests.clear(); try { return (await promisify(execFile)(command, args, { cwd })).stdout; } catch (e) { return assert.fail(e.stdout + e.stderr); } };
const compare = () => { for (const [path, expected] of Object.entries(EXPECTED)) assert.deepEqual(JSON.parse(JSON.stringify(requests.get(path) ?? null)), JSON.parse(JSON.stringify(expected)), path); };
const read = (dir, pattern) => { const [file] = globSync(pattern, { cwd: dir }); assert.ok(file, pattern); return readFileSync(`${dir}/${file}`, 'utf8'); };

test('TypeScript: 스펙대로 요청하고 응답을 읽는다', async () => {
  const dir = await create('rq-ts', 'language: typescript\noutput: src/clients', { 'package.json': '{"type":"module"}' });
  writeFileSync(`${dir}/run.ts`, `import { Configuration, RqApi } from '${dir}/${globSync('**/rq/generated/index.ts', { cwd: dir })[0]}';
const api = new RqApi(new Configuration({ basePath: '${base}' })), file = (text: string) => new File([text], 'a.txt');
await api.query({ ids: ['가', 'b c'], tags: ['A-1', 'B'], pipes: ['p', 'q'], from: new Date('2026-01-02T03:00:00Z'), days: ['2026-01-02'], kind: 'x-1', xAt: '2026-01-02T12:00:00+09:00', xList: [1, 2] } as any);
await api.objects({ filterA: 'x+y', filterN: 1, size: 2, sort: 'a,b', json: '{"a":"b"}' });
await api.mapParam({ m: { k: 'v w', 'a.b': '2' } });
await api.deepMap({ m: { k: 'v' } });
await api.form({ a: 'x&y', list: ['1', '2'] });
await api.multi({ files: [file('data'), file('')], tags: ['t,1', 't2'], meta: { k: 'v' } });
const text = await api.sendText({ body: 'say "hi"' }), given = await api.sendFile({ body: new Blob(['data']) }), name = await api.name();
console.log(JSON.stringify({ text, file: [...new Uint8Array(await given.arrayBuffer())], name }));
`);
  assert.deepEqual(JSON.parse(await run('node', ['--experimental-transform-types', '--no-warnings', 'run.ts'], dir)), RESULTS);
  assert.deepEqual(requests.get('/query').query.find(([name]) => name === 'from'), ['from', '2026-01-02T03:00:00.000Z']);
  requests.get('/query').query.find(([name]) => name === 'from')[1] = '2026-01-02T03:00:00Z';
  compare();
});

test('Go: 스펙대로 요청하고 응답을 읽는다', async () => {
  const dir = await create('rq-go', 'language: go\noutput: internal/generated', Object.fromEntries(['go.mod', 'go.sum'].map((f) => [f, readFileSync(`${SOURCE}services/shipping/${f}`, 'utf8')])));
  writeFileSync(`${dir}/internal/generated/rq/requests_test.go`, `package rq

import (
	"context"
	"encoding/json"
	"io"
	"os"
	"testing"
	"time"
)

func TestRequests(t *testing.T) {
	config := NewConfiguration()
	config.Servers = ServerConfigurations{{URL: "${base}"}}
	api, ctx := NewAPIClient(config).RqAPI, context.Background()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	open := func(name string) *os.File { f, err := os.Open("${w.root}/" + name); must(err); return f }
	_, err := api.Query(ctx).Ids([]string{"가", "b c"}).Tags([]string{"A-1", "B"}).Pipes([]string{"p", "q"}).From(time.Date(2026, 1, 2, 3, 0, 0, 0, time.UTC)).Days([]string{"2026-01-02"}).Kind("x-1").XAt(time.Date(2026, 1, 2, 12, 0, 0, 0, time.FixedZone("", 32400))).XList([]int32{1, 2}).Execute()
	must(err)
	_, err = api.Objects(ctx).FilterA("x+y").FilterN(1).Size(2).Sort("a,b").Json("{\\"a\\":\\"b\\"}").Execute()
	must(err)
	_, err = api.MapParam(ctx).M(map[string]string{"k": "v w", "a.b": "2"}).Execute()
	must(err)
	_, err = api.DeepMap(ctx).M(map[string]string{"k": "v"}).Execute()
	must(err)
	_, err = api.Form(ctx).A("x&y").List([]string{"1", "2"}).Execute()
	must(err)
	_, err = api.Multi(ctx).Files([]*os.File{open("data.txt"), open("empty.txt")}).Tags([]string{"t,1", "t2"}).Meta(Meta{K: "v"}).Execute()
	must(err)
	text, _, err := api.SendText(ctx).Body("say \\"hi\\"").Execute()
	must(err)
	file, _, err := api.SendFile(ctx).Body(open("data.txt")).Execute()
	must(err)
	given, err := io.ReadAll(file)
	must(err)
	name, _, err := api.Name(ctx).Execute()
	must(err)
	numbers := []int{}
	for _, b := range given {
		numbers = append(numbers, int(b))
	}
	out, err := json.Marshal(map[string]any{"text": text, "file": numbers, "name": name})
	must(err)
	must(os.WriteFile("${w.root}/go.json", out, 0o644))
}
`);
  await run('go', ['test', '-run', 'TestRequests', './internal/generated/rq'], dir);
  assert.deepEqual(JSON.parse(readFileSync(`${w.root}/go.json`, 'utf8')), RESULTS);
  compare();
});

test('Kotlin: 값을 인코딩하고 enum의 값, 초까지 적은 시각, 폼과 파일을 보낸다', async () => {
  const dir = await create('rq-kt', 'language: kotlin\npackage: requests\noutput: src/main/kotlin', { 'build.gradle.kts': 'plugins { kotlin("jvm") }' }), api = read(dir, '**/apis/RqApi.kt'), client = read(dir, '**/infrastructure/ApiClient.kt');
  assert.equal(api.match(/override fun toString\(\): kotlin\.String = value\.toString\(\)/g).length, 2);
  assert.match(api, /localVariableHeaders\["X-At"\] = parameterText\(this\)/);
  assert.match(api, /localVariableHeaders\["X-List"\] = this\.joinToString\(separator = collectionDelimiter\("csv"\), transform = ::parameterText\)/);
  assert.match(api, /m\.forEach \{ \(key, value\) -> put\(key, listOf\(parameterText\(value\)\)\) \}/);
  assert.match(api, /m\.forEach \{ \(key, value\) -> put\("m\[" \+ key \+ "\]", listOf\(parameterText\(value\)\)\) \}/);
  assert.match(client, /builder\.queryParam\(name, \*list\.map \{ value -> "query\.\$\{values\.size\}"/);
  assert.match(client, /MediaType\.MULTIPART_FORM_DATA_VALUE, MediaType\.APPLICATION_FORM_URLENCODED_VALUE -> \{/);
  assert.match(client, /is java\.io\.File -> org\.springframework\.core\.io\.FileSystemResource\(value\)/);
  assert.match(client, /fun parameterText\(value: Any\?\): String/);
  assert.match(read(dir, '**/infrastructure/ApiAbstractions.kt'), /\{ item -> parameterText\(item\) \}/);
});

test('Java: deepObject로 보내는 map은 이름[키]로 보낸다', async () => {
  const dir = await create('rq-java', 'language: java\npackage: requests\noutput: src/main/java', { 'build.gradle': "plugins { id 'java' }" }), api = read(dir, '**/api/RqApi.java');
  assert.match(api, /if \(m != null\) m\.forEach\(\(key, value\) -> localVarQueryParams\.add\("m" \+ "\[" \+ key \+ "\]", apiClient\.parameterToString\(value\)\)\);/);
  assert.match(api, /parameterToMultiValueMap\(null, "m", m\)/);
  assert.match(api, /parameterToMultiValueMap\(null, "filter\[a\]", filterA\)/);
});

test('Rust: 배열, map, 글, 파일을 스펙의 형식으로 보낸다', async () => {
  const dir = await create('rq-rs', 'language: rust\noutput: generated'), api = read(dir, '**/apis/rq_api.rs');
  assert.doesNotMatch(api, /models::(?:models|serde_json)::/);
  assert.match(api, /match "pipes" \{\n.*\n.*\.join\("\|"\)/);
  assert.match(api, /header\("X-List", param_value\.iter\(\)\.map\(\|p\| p\.to_string\(\)\)/);
  assert.match(api, /multipart_form_params\.extend\(p_form_list\.into_iter\(\)\.map\(\|p\| \("list", p\.to_string\(\)\)\)\);/);
  assert.match(api, /for value in p_form_tags \{\n +multipart_form = multipart_form\.text\("tags", value\.to_string\(\)\);/);
  assert.match(api, /multipart_form\.part\("meta", reqwest::multipart::Part::text\(serde_json::to_string\(&p_form_meta\)\?\)\.mime_str\("application\/json"\)\?\);/);
  assert.match(api, /header\(reqwest::header::CONTENT_TYPE, "text\/plain"\)\.body\(p_body_body\.to_string\(\)\);/);
  assert.match(api, /header\(reqwest::header::CONTENT_TYPE, "application\/octet-stream"\)\.body\(reqwest::Body::wrap_stream\(stream\)\);/);
  assert.match(api, /req_builder\.query\(&param_value\.iter\(\)\.map\(\|\(key, value\)\| \(key\.to_owned\(\), value\.to_string\(\)\)\)/);
});

test('브라우저 앱: 스펙대로 요청하고 응답을 읽는다', async () => {
  const dir = await create('rq-web', 'language: typescript\nclient: fetch\noutput: src/api', { 'package.json': '{"type":"module"}' }), at = `${dir}/src/api/rq/generated/index.ts`;
  // 번들러 없이 Node에서 실행하려고 import에 확장자를 붙인다.
  writeFileSync(at, readFileSync(at, 'utf8').replace("'../../http'", "'../../http.ts'"));
  writeFileSync(`${dir}/run.ts`, `import * as api from '${at}';
import { settings } from '${dir}/src/api/http.ts';
settings.baseUrl = '${base}';
const file = (text: string) => new File([text], 'a.txt');
await api.query({ ids: ['가', 'b c'], tags: ['A-1', 'B'], pipes: ['p', 'q'], from: '2026-01-02T03:00:00Z', days: ['2026-01-02'], kind: 'x-1' } as any, { 'X-At': '2026-01-02T12:00:00+09:00', 'X-List': [1, 2] } as any);
await api.objects({ 'filter[a]': 'x+y', 'filter[n]': 1, size: 2, sort: 'a,b', json: '{"a":"b"}' });
await api.mapParam({ m: { k: 'v w', 'a.b': '2' } });
await api.deepMap({ m: { k: 'v' } });
await api.form({ a: 'x&y', list: ['1', '2'] });
await api.multi({ files: [file('data'), file('')], tags: ['t,1', 't2'], meta: { k: 'v' } });
const text = await api.sendText('say "hi"'), given = await api.sendFile(new Blob(['data'])), name = await api.name();
console.log(JSON.stringify({ text, file: [...new Uint8Array(await given.arrayBuffer())], name }));
`);
  assert.deepEqual(JSON.parse(await run('node', ['--experimental-transform-types', '--no-warnings', 'run.ts'], dir)), RESULTS);
  requests.get('/query').list = requests.get('/query').list.replace(', ', ',');
  compare();
});

test('나눌 수 없는 객체 파라미터는 그대로 두고, 이름이 겹치면 나누지 않는다', () => {
  const change = (list, shared = []) => parameters({ paths: { '/a': { parameters: shared, get: { parameters: list } } }, components: { schemas: { Loop: o({ next: { $ref: '#/components/schemas/Loop' } }) }, parameters: { Size: q('size', INT) } } });
  const names = ({ doc }) => doc.paths['/a'].get.parameters.map((p) => p.name);
  assert.deepEqual(names(change([q('page', o({ size: INT })), { $ref: '#/components/parameters/Size' }])), ['page', 'size']);
  assert.deepEqual(names(change([q('page', o({ page: INT }))])), ['page']);
  assert.deepEqual(names(change([q('page', o({ inner: o({ a: S }) }))])), ['page']);
  assert.deepEqual(names(change([q('f', { $ref: '#/components/schemas/Loop' }, { style: 'deepObject' })])), ['f']);
  assert.deepEqual(names(change([q('f', { oneOf: [o({ a: S }), o({ b: S })] }, { style: 'deepObject' })])), ['f']);
  const nested = change([q('f', o({ at: o({ from: S, to: S }, ['from']) }), { style: 'deepObject', required: true })]);
  assert.deepEqual(nested.doc.paths['/a'].get.parameters.map((p) => [p.name, p.required]), [['f[at][from]', true], ['f[at][to]', false]]);
  assert.deepEqual(nested.names, { 'f[at][from]': 'fAtFrom', 'f[at][to]': 'fAtTo' });
  // 메서드가 다시 정한 파라미터는 경로에 적은 것을 대신한다.
  assert.deepEqual(change([q('size', S)], [q('size', INT), q('sort', S)]).doc.paths['/a'].get.parameters.map((p) => [p.name, p.schema.type]), [['sort', 'string'], ['size', 'string']]);
});
