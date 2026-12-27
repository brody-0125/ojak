// 예시 서비스가 쓰지 않는 OpenAPI 표기도 검사, 모의 응답, 언어별 코드 생성이 모두 처리하는지 본다.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, globSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import Ajv from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { SOURCE, typecheck, workspace } from './support.js';
import { declare, generate, plain, renamedTypes } from '../lib/generation/codegen.js';
import { checkDraft } from '../lib/explore.js';
import { LANGUAGES } from '../lib/languages/index.js';
import { lint } from '../lib/lint.js';
import { withExamples } from '../lib/mockexamples.js';
import { portalData } from '../lib/portal.js';

const FIXTURE = `${SOURCE}platform/test/fixtures/media.openapi.yaml`, local = { source: 'local' }, EVENT = 'commerce.media.file-changed.v1';
let w;
before(() => {
  w = workspace();
  cpSync(FIXTURE, `${w.root}/specs/openapi/media.yaml`);
  cpSync(`${SOURCE}platform/test/fixtures/media.asyncapi.yaml`, `${w.root}/specs/asyncapi/media.yaml`);
  cpSync(`${SOURCE}platform/test/fixtures/media.file-changed.schema.json`, `${w.root}/specs/json-schema/${EVENT.slice(9)}.schema.json`);
});
after(() => w.remove());
const run = (command, args, cwd) => { try { return execFileSync(command, args, { cwd, encoding: 'utf8', stdio: 'pipe' }); } catch (e) { return assert.fail(e.stdout + e.stderr); } };
const all = (...operations) => `uses:\n  media:\n    apis: { ${operations.map((o) => `${o}: { fields: all }`).join(', ')} }\n`;
function create(name, config) {
  mkdirSync(`${w.root}/services/${name}`, { recursive: true });
  writeFileSync(`${w.root}/services/${name}/ojak.yaml`, `service: ${name}\n${config}`);
  return `${w.root}/services/${name}`;
}
/** 이벤트를 구독하는 서비스 */
function subscriber(name, config) {
  writeFileSync(`${w.root}/specs/asyncapi/${name}.yaml`, `asyncapi: 3.0.0\ninfo: { title: ${name}, version: 1.0.0, contact: { name: 상품팀 } }\nchannels: { changed: { address: ${EVENT} } }\noperations: { onChanged: { action: receive, channel: { $ref: '#/channels/changed' } } }\n`);
  return create(name, `${config}events:\n  ${EVENT}: all\n`);
}
const generated = (name) => generate(w.catalog(), [w.catalog().project(name)], local);

test('경로에 함께 적은 인자는 API로 검사하지 않는다', async () => {
  assert.deepEqual((await lint(w.catalog())).filter((p) => p.rule !== 'unknown-service'), []);
  assert.deepEqual((await checkDraft(w.catalog(), { id: 'media-openapi', content: readFileSync(FIXTURE, 'utf8') })).contracts.flatMap((c) => c.ruleViolations ?? []).filter((v) => v.rule !== 'unknown-service'), []);
});

test('모든 응답의 예시가 그 응답의 스키마에 맞는다', () => {
  const doc = withExamples(w.catalog().docs.get('media-openapi')), ajv = new Ajv({ strict: false }); addFormats(ajv);
  let checked = 0;
  for (const item of Object.values(doc.paths)) for (const op of Object.values(item)) for (const response of Object.values(op.responses)) for (const [type, content] of Object.entries(response.content ?? {})) {
    if (!type.includes('json') || !content.examples) continue;
    const accepts = ajv.compile({ ...content.schema, components: doc.components });
    assert.ok(accepts(content.examples.default.value), `${op.operationId} ${JSON.stringify(content.examples)} ${JSON.stringify(accepts.errors)}`);
    checked++;
  }
  assert.ok(checked >= 4);
  assert.doesNotThrow(() => portalData(w.catalog()));
});

test('TypeScript: 자기 참조, allOf, oneOf와 File 타입이 컴파일된다', async () => {
  const dir = subscriber('album', `language: typescript\noutput: src/clients\n${all('getFolder', 'createFile', 'openFile', 'downloadFile', 'getDetail')}`), installed = `${SOURCE}services/display/node_modules`;
  mkdirSync(`${dir}/node_modules`);
  for (const entry of readdirSync(installed)) symlinkSync(`${installed}/${entry}`, `${dir}/node_modules/${entry}`);
  writeFileSync(`${dir}/package.json`, '{"type":"module"}');
  cpSync(`${SOURCE}services/display/tsconfig.json`, `${dir}/tsconfig.json`);
  await generated('album');
  typecheck(dir);
});

test('Go: File과 NewFile이 함께 있어도 컴파일되고, oneOf가 있으면 필요한 패키지를 알린다', async () => {
  const dir = create('album-go', `language: go\noutput: internal/generated\n${all('getFolder', 'createFile', 'openFile')}`);
  for (const f of ['go.mod', 'go.sum']) cpSync(`${SOURCE}services/shipping/${f}`, `${dir}/${f}`);
  w.edit('services/album-go/go.mod', 'module commerce/shipping', 'module commerce/album');
  w.edit('services/album-go/go.mod', '../../platform/runtime/go', `${SOURCE}platform/runtime/go`);
  assert.deepEqual((await generated('album-go'))[0].requires, []);
  run('go', ['vet', './...'], dir);
  create('album-go', `language: go\noutput: internal/generated\n${all('getDetail')}`);
  assert.match((await generated('album-go'))[0].requires.join('\n'), /Run in services\/album-go: go get gopkg\.in\/validator\.v2/);
});

test('Kotlin과 Java: File이라는 스키마를 java.io.File로 만들지 않는다', async () => {
  const kotlin = create('album-kt', `language: kotlin\npackage: album\noutput: src/main/kotlin\n${all('createFile')}`), java = create('album-java', `language: java\npackage: album\noutput: src/main/java\n${all('createFile')}`);
  writeFileSync(`${kotlin}/build.gradle.kts`, 'plugins { kotlin("jvm") }'); writeFileSync(`${java}/build.gradle`, "plugins { id 'java' }");
  await generated('album-kt'); await generated('album-java');
  for (const [dir, ext] of [[kotlin, 'kt'], [java, 'java']]) {
    const files = globSync(`**/generated/**/*.${ext}`, { cwd: dir });
    assert.ok(files.some((f) => f.endsWith(`/FileModel.${ext}`)), files.join('\n'));
    // 연결 코드의 java.io.File은 보낼 파일을 가리는 데 쓴다.
    assert.ok(files.filter((f) => !f.endsWith('/infrastructure/ApiClient.kt')).every((f) => !/java\.io\.File/.test(f) && !/\bjava\.io\.File\b/.test(readFileSync(`${dir}/${f}`, 'utf8').replace(/^import java\.io\.File;$/m, ''))));
  }
});

test('이벤트의 null 허용, 자기 참조, 날짜, 열거형을 언어마다 만든다', async () => {
  const go = subscriber('album-events-go', 'language: go\noutput: internal/generated\n');
  for (const f of ['go.mod', 'go.sum']) cpSync(`${SOURCE}services/shipping/${f}`, `${go}/${f}`);
  w.edit('services/album-events-go/go.mod', '../../platform/runtime/go', `${SOURCE}platform/runtime/go`);
  const kotlin = subscriber('album-events-kt', 'language: kotlin\npackage: album\noutput: src/main/kotlin\n'), rust = subscriber('album-events-rust', 'language: rust\noutput: generated\n');
  writeFileSync(`${kotlin}/build.gradle.kts`, 'plugins { kotlin("jvm") }'); writeFileSync(`${rust}/Cargo.toml`, '[package]\nname = "album"\n');
  await generated('album-events-go'); await generated('album-events-kt'); await generated('album-events-rust');
  const read = (dir, name) => readFileSync(`${dir}/${globSync(`**/${name}`, { cwd: dir })[0]}`, 'utf8');
  assert.match(read(go, 'model_media_file_changed.go'), /Note\s+NullableString/);
  assert.match(read(kotlin, 'MediaFileChangedFolder*.kt'), /val parent: \w*Folder\w*\?/);
  assert.match(read(rust, 'media_file_changed.rs'), /pub note: Option<Option<String>>/);
  // 생성 코드가 쓰는 crate를 모두 적는다.
  const cargo = readFileSync(`${rust}/generated/events/Cargo.toml`, 'utf8');
  for (const crate of ['serde_with', 'serde_repr', 'uuid']) assert.match(cargo, new RegExp(`^${crate} = `, 'm'));
});

test('JSON Schema의 낱말을 OpenAPI 3.0의 스키마로 바꾼다', () => {
  assert.deepEqual(plain({ type: ['string', 'null'], enum: ['A', null] }), { type: 'string', enum: ['A'], nullable: true });
  assert.deepEqual(plain({ const: 'file' }), { enum: ['file'], type: 'string' });
  assert.deepEqual(plain({ type: 'number', exclusiveMinimum: 0 }), { type: 'number', minimum: 0, exclusiveMinimum: true });
  assert.deepEqual(plain({ anyOf: [{ type: 'null' }, { type: 'string' }] }), { type: 'string', nullable: true });
  assert.deepEqual(plain({ type: 'array', items: [{ type: 'string' }], patternProperties: {}, 'x-privacy': 'none' }), { type: 'array', items: {} });
  assert.deepEqual(plain({ type: 'object', properties: { type: { type: 'string' }, any: true } }), { type: 'object', properties: { type: { type: 'string' }, any: {} } });
});

test('3.0 문서에 적은 3.1 표기는 lint가 알리고, 코드를 만들 때는 계약과 위치를 알린다', async () => {
  const file = `${w.root}/specs/openapi/media.yaml`, text = readFileSync(file, 'utf8');
  try {
    writeFileSync(file, text.replace('openapi: 3.1.0', 'openapi: 3.0.3'));
    const [found, ...more] = (await lint(w.catalog())).filter((p) => p.rule === 'openapi-version');
    assert.match(found.message, /^type: \["string","null"\] is OpenAPI 3\.1 syntax, but this document says 3\.0\.3\. Write one type, and nullable: true/);
    assert.deepEqual(more, []);
    create('album-old', `language: go\noutput: internal/generated\n${all('createFile')}`);
    writeFileSync(`${w.root}/services/album-old/go.mod`, 'module album\n');
    await assert.rejects(generated('album-old'), (e) => e.expected && /media-openapi: components\.schemas\.File\S* is not of type/.test(e.message));
  } finally { writeFileSync(file, text); }
});

test('이벤트나 GraphQL 계약을 API처럼 더하면 쓸 명령을 알린다', () => {
  create('album-hint', 'language: go\noutput: internal/generated\n');
  assert.throws(() => declare(w.catalog(), 'album-hint', EVENT), /is an event\. To receive it, run ojak request subscribe commerce\.media\S+ --service album-hint/);
  assert.throws(() => declare(w.catalog(), 'album-hint', 'display-graphql'), /is a GraphQL contract\. Write the query in a file .*list it in ojak\.yaml \(uses: \{ display: \{ graphql:/);
});

test('겹치는 이름만 바꾸고, 바꾼 이름이 또 겹치면 다른 이름을 쓴다', () => {
  const doc = (...names) => ({ components: { schemas: Object.fromEntries(names.map((n) => [n, {}])) } });
  assert.deepEqual(renamedTypes(LANGUAGES.kotlin, doc('File', 'Order', 'NewOrder')), { File: 'FileModel' });
  assert.deepEqual(renamedTypes(LANGUAGES.java, doc('File', 'FileModel')), { File: 'FileModelModel' });
  assert.deepEqual(renamedTypes(LANGUAGES.go, doc('Order', 'NewOrder', 'NewItem')), { NewOrder: 'NewOrderModel' });
  assert.deepEqual(renamedTypes(LANGUAGES.typescript, doc('File', 'Set')), { Set: 'SetModel' });
});
