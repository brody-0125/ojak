// 계약 시험과 모의 서버에 올리는 예시 값.
import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { withExamples } from '../lib/mockexamples.js';
import { resolve } from '../lib/compatibility/compat.js';
import { credentialsOf, needsServiceKey } from '../lib/credentials.js';
import { contractTest } from '../lib/mocks.js';

test('예시가 없는 선택 인자에는 값을 지어 넣지 않고, 필수 인자는 형식에 맞춘다', () => {
  const parameter = (name, required, schema, more = {}) => ({ name, in: 'query', required, schema, ...more });
  const doc = withExamples({ openapi: '3.0.3', info: { title: 't', version: '1' }, paths: { '/a': { get: {
    operationId: 'a', responses: { 200: { description: 'ok' } },
    parameters: [parameter('from', false, { type: 'string', format: 'date' }), parameter('on', true, { type: 'string', format: 'date' }), parameter('id', true, { type: 'string', format: 'uuid' }), parameter('size', false, { type: 'integer', example: 5 })],
  } } } });
  const value = Object.fromEntries(doc.paths['/a'].get.parameters.map((p) => [p.name, Object.values(p.examples ?? {})[0]?.value]));
  assert.deepEqual(value, { from: undefined, on: '2026-01-01', id: '00000000-0000-4000-8000-000000000000', size: 5 });
});

test('갈래마다 다시 참조하는 스키마는 펼치다 말고 알린다', () => {
  const schemas = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`S${i}`, { type: 'object', properties: { a: { $ref: `#/s/S${i + 1}` }, b: { $ref: `#/s/S${i + 1}` } } }]));
  assert.throws(() => resolve({ $ref: '#/s/S0' }, { s: { ...schemas, S30: { type: 'string' } } }), /expands to more than/);
});

test('계약 시험은 API가 스펙에 적은 자격 증명만 쓰고, 토큰이 없으면 시작하기 전에 알린다', async () => {
  const schemes = { serviceKey: { type: 'apiKey', in: 'header', name: 'X-Service-Key' }, customerToken: { type: 'http', scheme: 'bearer' } };
  const of = (security, op = {}) => credentialsOf({ components: { securitySchemes: schemes }, security }, op);
  assert.deepEqual(of([{ customerToken: [] }]), { keyHeaders: [], tokens: ['customerToken'], tokenOnly: true });
  assert.deepEqual(of([{ customerToken: [] }, { serviceKey: [] }]), { keyHeaders: ['X-Service-Key'], tokens: ['customerToken'], tokenOnly: false });
  assert.deepEqual(of([{ customerToken: [] }], { security: [] }), { keyHeaders: [], tokens: [], tokenOnly: false });
  assert.deepEqual(of(undefined), { keyHeaders: ['X-Service-Key'], tokens: [], tokenOnly: false });
  const doc = { info: { title: 't', version: '1' }, components: { securitySchemes: schemes }, security: [{ customerToken: [] }], paths: { '/me': { get: { operationId: 'getMe' } } } };
  await assert.rejects(contractTest({ docs: new Map([['a-openapi', doc]]) }, 'a', { endpoint: 'http://localhost:1', key: 'k' }), /These APIs need a token: getMe\. Set OJAK_BEARER_TOKEN/);
  await assert.rejects(contractTest({ docs: new Map([['a-openapi', doc]]) }, 'a', { endpoint: 'http://localhost:1', key: 'k', secretEnvOf: () => 'A_SECRET' }), /set A_SECRET to the client secret/);
});

test('계약 시험의 --local은 모의 서버 없이 이 저장소의 스펙으로 시험한다', async () => {
  const seen = [], server = http.createServer((req, res) => { seen.push([req.url, req.headers['x-service-key']]); res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ total: seen.length > 1 ? '3' : 3 })); });
  await new Promise((r) => server.listen(0, r));
  const doc = { openapi: '3.0.3', info: { title: 't', version: '1' }, components: { schemas: { Invoice: { type: 'object', required: ['total'], properties: { total: { type: 'integer' } } } } }, paths: { '/invoices/{id}': { get: {
    operationId: 'getInvoice', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'ok', content: { 'application/json': { schema: { $ref: '#/components/schemas/Invoice' } } } } } } } } };
  const run = (values) => contractTest({ docs: new Map([['a-openapi', doc]]) }, 'a', { endpoint: `http://localhost:${server.address().port}`, key: 'k', local: true, examples: { id: 'INV-1' }, values });
  try {
    assert.deepEqual(await run(), { success: true, cases: [{ operation: 'getInvoice', success: true, messages: [] }] });
    const { success, cases } = await run({ id: 'INV-2' });
    assert.equal(success, false);
    assert.match(cases[0].messages.join(), /integer/);
    assert.deepEqual(seen, [['/invoices/INV-1', 'k'], ['/invoices/INV-2', 'k']]);
  } finally { server.close(); }
  await assert.rejects(contractTest({ docs: new Map([['a-openapi', doc]]) }, 'a', { endpoint: 'http://localhost:1', key: 'k', local: true }), (e) => e.kind === 'UPSTREAM_UNAVAILABLE' && /There was no response from http:\/\/localhost/.test(e.message));
});

test('인증 방식은 이름이 아니라 종류로 읽는다', () => {
  const schemes = { partner: { type: 'apiKey', in: 'header', name: 'X-Partner-Key' }, session: { type: 'apiKey', in: 'cookie', name: 'SID' }, serviceKey: { type: 'openIdConnect', openIdConnectUrl: 'https://id.example.com' } };
  const doc = { components: { securitySchemes: schemes } }, of = (...security) => [credentialsOf(doc, { security }).keyHeaders, needsServiceKey(doc, { security })];
  assert.deepEqual(of({ partner: [] }), [['X-Partner-Key'], true]);
  assert.deepEqual(of({ session: [] }), [[], false]);
  assert.deepEqual(of({ serviceKey: [] }), [[], false]);
  assert.deepEqual(of({ partner: [] }, { serviceKey: [] }), [['X-Partner-Key'], false]);
  assert.deepEqual(of({ partner: [], serviceKey: [] }), [['X-Partner-Key'], true]);
  assert.deepEqual(of(), [[], false]);
});

test('Kotlin 소스가 아직 없어도 빌드 파일에 Kotlin 플러그인이 있으면 Kotlin이다', async () => {
  const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { LANGUAGES } = await import('../lib/languages/index.js');
  const dir = mkdtempSync(`${tmpdir()}/ojak-kotlin-`);
  try {
    writeFileSync(`${dir}/build.gradle.kts`, 'plugins { java }');
    assert.equal(LANGUAGES.kotlin.detect(dir), false);
    writeFileSync(`${dir}/build.gradle.kts`, 'plugins { kotlin("jvm") version "2.3.0" }');
    assert.equal(LANGUAGES.kotlin.detect(dir), true);
  } finally { rmSync(dir, { recursive: true }); }
});
