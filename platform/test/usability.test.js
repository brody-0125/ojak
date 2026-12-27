// 신규 기능 시나리오로 평가하면서 찾은 결함의 회귀 시험
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { parse } from 'yaml';
import { dropGroups, registry, workspace } from './support.js';
import { checkGenerated, declare, generate } from '../lib/generation/codegen.js';
import { eventSchema } from '../lib/compatibility/compat.js';
import { show } from '../lib/explore.js';
import { keep, leaves, narrowOpenapi } from '../lib/contracts/fields.js';
import { importSpecs } from '../lib/mocks.js';
import { carryExtensions } from '../lib/overlay.js';
import { requestSubscription } from '../lib/events/request.js';
import { contracts } from '../lib/specs.js';

let w;
before(() => { w = workspace(); });
after(async () => { w.remove(); await dropGroups(); });

test('확장 필드가 없는 초안은 지금 계약의 확장 필드를 옮겨 검사한다', () => {
  const order = contracts().find((c) => c.artifactId === 'order-openapi');
  assert.deepEqual(parse(carryExtensions(order.content, order.source)), parse(order.content));
  // 확장 필드를 적은 초안과 지금 계약에 없는 위치는 바꾸지 않는다.
  assert.equal(carryExtensions(order.content, order.content), order.content);
  assert.equal(carryExtensions(order.content, 'openapi: 3.1.0\n'), 'openapi: 3.1.0\n');
});

test('이벤트만 바꾸는 제안은 모의 서버에 올릴 것이 없어도 실패하지 않는다', async () => {
  assert.deepEqual(await importSpecs({ docs: new Map(), proposed: new Map() }, {}, 'events-only'), {});
});

const base = { type: 'object', required: ['id'], properties: { id: { type: 'string' }, note: { type: 'string' } } };
const combined = { allOf: [{ $ref: '#/components/schemas/Base' }, { type: 'object', required: ['total'], properties: { total: { type: 'integer' } } }] };

test('allOf로 합친 응답에서도 필드를 고른다', () => {
  const doc = { openapi: '3.1.0', paths: { '/a': { get: { operationId: 'getA', responses: { 200: { content: { 'application/json': { schema: combined } } } } } } }, components: { schemas: { Base: base } } };
  const narrowed = narrowOpenapi(doc, { getA: ['total', 'id'] }), schema = narrowed.components.schemas.GetAResult;
  assert.deepEqual(Object.keys(schema.properties).sort(), ['id', 'total']);
  assert.deepEqual(schema.required.sort(), ['id', 'total']);
  const resolved = { allOf: [base, combined.allOf[1]] };
  assert.deepEqual(Object.keys(keep(resolved, ['note']).properties), ['note']);
  assert.deepEqual(leaves(resolved).sort(), ['id', 'note', 'total']);
  assert.throws(() => keep({ oneOf: [base] }, ['id']), /oneOf/);
});

test('등록하지 않은 스펙 변경은 --local을 안내하고, 바꾸지 않은 계약의 버전은 남긴다', async () => {
  const locked = () => JSON.parse(readFileSync(`${w.root}/services/display/ojak.lock.json`, 'utf8')).contracts;
  const project = () => w.catalog().project('display');
  const before = locked(), [id] = Object.entries(before).find(([key, c]) => key.endsWith('-openapi') && c.version);
  const file = `${w.root}/specs/openapi/${id.replace(/-openapi$/, '')}.yaml`, original = readFileSync(file, 'utf8');
  appendFileSync(file, '\nx-note: local change\n');
  assert.deepEqual((await checkGenerated(w.catalog(), project())).local, [id]);
  await generate(w.catalog(), [project()], { source: 'local' });
  const after = locked();
  assert.equal(after[id].version, undefined);
  for (const [other, c] of Object.entries(before)) if (other !== id) assert.equal(after[other].version, c.version, other);
  writeFileSync(file, original);
});

test('이 저장소의 스펙에만 있는 API는 없는 API가 아니라 등록 전이라고 알린다', async () => {
  const file = `${w.root}/specs/openapi/point.yaml`, original = readFileSync(file, 'utf8'), yaml = `${w.root}/services/display/ojak.yaml`, before = readFileSync(yaml, 'utf8');
  const waiting = (e) => e.expected && /^getExpiringPoints of point-openapi is in specs\/openapi\/point\.yaml but not published yet\./.test(e.message);
  const published = w.catalog();
  await registry.publish(published.contracts);
  writeFileSync(file, original.replace('  /points/transactions:\n', "  /points/expiring:\n    get:\n      operationId: getExpiringPoints\n      summary: 곧 만료되는 적립금\n      responses: {'204': {description: 성공}}\n  /points/transactions:\n"));
  try {
    await assert.rejects(show(() => w.catalog(), { id: 'point-openapi', operation: 'getExpiringPoints' }), waiting);
    declare(w.catalog(), 'display', 'point', ['getExpiringPoints']);
    await assert.rejects(generate(w.catalog(), [w.catalog().project('display')]), (e) => waiting(e) && /again with --local/.test(e.hint.cli) && /ojak update display --local/.test(e.hint.mcp));
    // 스펙에서 지운 API를 쓰는 서비스가 있어도 확인을 멈추지 않고, 그 파일을 알린다.
    writeFileSync(file, original);
    assert.match((await checkGenerated(w.catalog(), w.catalog().project('display'))).denied.join(), /^services\/display\/ojak\.yaml: point-openapi has no such API: getExpiringPoints/);
  } finally { writeFileSync(file, original); writeFileSync(yaml, before); }
});

test('이 저장소의 스펙에만 있는 필드도 등록 전이라고 알리고, --local이면 만든다', async () => {
  const yaml = `${w.root}/services/display/ojak.yaml`, before = readFileSync(yaml, 'utf8'), event = 'commerce.catalog.product-changed.v1';
  await registry.publish(w.catalog().contracts);
  const spec = `${w.root}/specs/openapi/catalog.yaml`, original = readFileSync(spec, 'utf8');
  const schema = `${w.root}/specs/${w.catalog().own.find((c) => c.artifactId === event).file}`, eventBefore = readFileSync(schema, 'utf8');
  const project = () => w.catalog().project('display'), failing = (source) => generate(w.catalog(), [project()], source);
  try {
    writeFileSync(spec, original.replace(/^( {4}Product:\n(?: {6,}.*\n)*? {6}properties:\n)/m, '$1        brand:\n          type: string\n'));
    declare(w.catalog(), 'display', 'catalog', ['getProduct'], ['name', 'brand']);
    await assert.rejects(failing(), (e) => /^getProduct brand of catalog-openapi is in specs\/openapi\/catalog\.yaml but not published yet\./.test(e.message) && /--local/.test(e.hint.cli));
    await failing({ source: 'local' });
    writeFileSync(spec, original); writeFileSync(yaml, before.replace(`${event}: [productId]`, `${event}: [productId, brand]`));
    writeFileSync(schema, JSON.stringify({ ...JSON.parse(eventBefore), properties: { ...JSON.parse(eventBefore).properties, brand: { type: 'string' } } }));
    await assert.rejects(failing(), /^Error: brand of commerce\.catalog\.product-changed\.v1 is in specs\//);
  } finally { writeFileSync(spec, original); writeFileSync(yaml, before); writeFileSync(schema, eventBefore); }
});

test('구독을 신청할 때 쓰는 필드를 적을 수 있고, 없는 필드는 파일을 고치기 전에 거절한다', () => {
  const id = 'commerce.order.confirmed.v1', config = () => readFileSync(`${w.root}/services/display/ojak.yaml`, 'utf8'), before = config();
  assert.throws(() => requestSubscription(w.catalog(), id, 'display', '구매 확인', undefined, ['nothing']), /nothing/);
  assert.equal(config(), before);
  const [field] = leaves(eventSchema(w.catalog().byId.get(id))).filter((f) => !f.includes('['));
  requestSubscription(w.catalog(), id, 'display', '구매 확인', undefined, [field]);
  assert.deepEqual(w.catalog().project('display').events[id], [field]);
});
