import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, test } from 'node:test';
import { SOURCE, workspace } from './support.js';
import { lint } from '../lib/lint.js';
import { mistakes } from '../lib/mistakes.js';
import { nextStep } from '../lib/nextstep.js';
import { search } from '../lib/explore.js';
import { earlier, requestSubscription, requestTopic, syncProtobuf } from '../lib/events/request.js';
import { describe, desired, hashOf, planWith } from '../lib/topics.js';
import { policy } from '../lib/policy.js';

let w;
beforeEach(() => { w = workspace(); });
afterEach(() => w.remove());
const rules = async () => (await lint(w.catalog())).map((p) => [p.rule, p.message]);
const REVIEW = 'specs/asyncapi/review.yaml';

test('예시의 계약은 모든 규칙을 지킨다', async () => assert.deepEqual(await rules(), []));
test('충돌 07: 일부 언어가 읽지 못하는 압축과 본문 형식을 막는다', async () => {
  w.conflict('07');
  const found = await rules();
  assert.ok(found.some(([, m]) => m.startsWith('Compression snappy')));
  assert.ok(found.some(([, m]) => m.startsWith('Some languages cannot read a message with a schema ID')));
});
test('충돌 08: 개인정보를 표시 없이 넣거나, 이유 없이 받거나, 오래 보관하면 막는다', async () => {
  w.conflict('08');
  assert.deepEqual((await rules()).map(([r]) => r).sort(), ['privacy-marked', 'subscription', 'topic-config']);
});
test('메시지 키, 확장 필드, 파티션 수, 처리 횟수가 규칙과 다르면 막는다', async () => {
  w.edit(REVIEW, 'description: productId', 'description: product\n            x-owner: 상품팀');
  w.edit(REVIEW, "        $ref: '#/components/messages/ReviewPublished'\n", "        $ref: '#/components/messages/ReviewPublished'\n    bindings: { kafka: { partitions: 1 } }\n");
  w.edit('services/spring/order/ojak.yaml', 'service: order\n', 'service: order\ndelivery: { attempts: 50 }\n');
  const text = (await rules()).map(([, m]) => m).join('\n');
  for (const expected of ['The message key product is not in the body', 'Extension fields are not used in event specs: x-owner', 'at least 3 partitions', '(delivery.attempts) must be 3 to 10']) assert.ok(text.includes(expected), text);
});

test('토픽 신청: 초안이 규칙을 통과하고 토픽과 권한 계획에 나온다', async () => {
  requestTopic(w.root, 'commerce.order.address-changed.v1', 'order', { format: 'json', key: 'orderId', purpose: '배송지 변경을 알린다', days: 7 });
  requestTopic(w.root, 'commerce.wms.location-moved.v1', 'wms', { format: 'protobuf', key: 'skuId', purpose: '보관 위치 이동을 알린다', days: 7 });
  requestSubscription(w.catalog(), 'commerce.order.address-changed.v1', 'cart');
  assert.deepEqual(await rules(), []);
  const { topics, acls } = desired(w.catalog());
  assert.equal(topics.length, 39);
  assert.ok(acls.includes('order TOPIC commerce.order.address-changed.v1 WRITE'));
  assert.ok(acls.includes('cart TOPIC commerce.order.address-changed.v1 READ'));
  assert.ok(!acls.includes('cart TOPIC commerce.order.address-changed.v1 WRITE'));
});
test('토픽 신청: 새 주 버전은 이전 버전의 스키마에서 시작한다', async () => {
  requestTopic(w.root, 'commerce.order.completed.v2', 'order', { format: 'json', key: 'orderId', purpose: '구매 확정을 상품별로 알린다' });
  assert.deepEqual(await rules(), []);
  const { schema, topic } = { schema: w.catalog().byId.get('commerce.order.completed.v2').content, topic: w.catalog().topics.get('commerce.order.completed.v2') };
  assert.deepEqual([JSON.parse(schema).title, JSON.parse(schema).required.includes('orderId'), topic.key], ['OrderCompletedV2', true, 'orderId']);
});
test('토픽 신청: 남의 이름으로 토픽을 만들거나 같은 토픽을 두 번 만들 수 없다', () => {
  const options = { format: 'json', key: 'orderId', purpose: 'x', days: 7 };
  assert.throws(() => requestTopic(w.root, 'commerce.order.moved.v1', 'cart', options), /owner of \S+ is order/);
  assert.throws(() => requestTopic(w.root, 'commerce.order.confirmed.v1', 'order', options), /already exists/i);
});
test('개인정보가 든 이벤트를 구독 신청하면 이유가 필요하다', async () => {
  const subscribe = (purpose) => requestSubscription(w.catalog(), 'commerce.member.registered.v1', 'cart', purpose);
  assert.throws(() => subscribe(), /--purpose/); // 파일을 만들기 전에 멈춘다.
  subscribe('가입 환영 장바구니');
  assert.deepEqual(await rules(), []);
  // 문서를 직접 고쳐 이유를 지우면 lint가 막는다.
  w.edit('specs/asyncapi/cart.yaml', 'description: 가입 환영 장바구니', 'summary: 구독');
  assert.deepEqual((await rules()).map(([r]) => r), ['subscription']);
});
test('AsyncAPI에 든 Protobuf 사본이 파일과 다르면 막고, ojak sync로 맞춘다', async () => {
  w.edit('specs/proto/commerce/wms/v1/stock_adjusted.proto', 'int32 quantity_delta = 2;', 'int32 quantity_delta = 2;\n  string note = 9;');
  assert.deepEqual([...new Set((await rules()).map(([, m]) => m.split('.')[0]))], ['The Protobuf in the document differs from specs/proto/commerce/wms/v1/stock_adjusted']);
  assert.deepEqual(syncProtobuf(w.catalog()), ['specs/asyncapi/wms.yaml']);
  assert.deepEqual(await rules(), []);
});

test('specs/에서 읽지 않는 파일과 없는 서비스의 파일 이름을 찾는다', async () => {
  const w = workspace();
  try {
    assert.deepEqual((await lint(w.catalog())).filter((p) => ['unread-file', 'unknown-service'].includes(p.rule)), []);
    mkdirSync(`${w.root}/specs/openapi/admin`);
    for (const file of ['openapi/admin/order.yaml', 'openapi/order-admin.yaml', 'openapi/cart.yml', 'openapi/search-admin.overlay.yaml']) cpSync(`${w.root}/specs/openapi/cart.yaml`, `${w.root}/specs/${file}`);
    const found = (await lint(w.catalog())).filter((p) => ['unread-file', 'unknown-service'].includes(p.rule));
    assert.deepEqual(found.map((p) => [p.rule, p.file]), [
      ['unread-file', 'specs/openapi/admin/order.yaml'], ['unread-file', 'specs/openapi/cart.yml'], ['unread-file', 'specs/openapi/search-admin.overlay.yaml'], ['unknown-service', 'specs/openapi/order-admin.yaml'],
    ]);
    assert.match(found.find((p) => p.file.endsWith('cart.yml')).message, /only with the name <service>\.yaml/);
  } finally { w.remove(); }
});

test('ojak lint는 읽지 않는 계약 파일을 출력하고 실패한다', () => {
  cpSync(`${SOURCE}platform/policy.yaml`, `${w.root}/platform/policy.yaml`);
  const run = () => spawnSync(process.execPath, [fileURLToPath(new URL('../ojak.js', import.meta.url)), 'lint'], { cwd: w.root, encoding: 'utf8', env: { ...process.env, OJAK_ROOT: w.root } });
  writeFileSync(`${w.root}/specs/notes.txt`, 'memo');
  const clean = run();
  assert.equal(clean.status, 0, clean.stdout + clean.stderr);
  mkdirSync(`${w.root}/specs/openapi/common`);
  writeFileSync(`${w.root}/specs/openapi/common/money.yaml`, 'type: object\n');
  const r = run();
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /specs\/openapi\/common\/money\.yaml:1 unread-file/);
  assert.doesNotMatch(r.stdout, /notes\.txt/);
});
test('개인정보로 보이는 필드에 표시가 없으면 어디에 적을지 알린다', async () => {
  w.edit('specs/openapi/catalog.yaml', '        productId:\n', '        receiverName: { type: string }\n        productId:\n');
  const found = (await lint(w.catalog())).filter((p) => p.rule === 'privacy-marked').map((p) => p.message);
  assert.ok(found.length, 'catalog.yaml에 receiverName을 넣지 못했다');
  assert.match(found[0], /receiverName\. Write none, indirect or direct in specs\/openapi\/catalog\.overlay\.yaml$/);
});
test('이벤트의 새 주 버전: 적지 않은 값은 이전 버전에서 가져오고, 이전 버전을 보면 새 버전을 알린다', () => {
  const before = earlier(w.catalog(), 'commerce.shipping.delivered.v2');
  assert.deepEqual(before, { service: 'shipping', format: 'json', key: 'orderId', purpose: '배송 완료를 알린다' });
  assert.deepEqual(earlier(w.catalog(), 'commerce.shipping.lost.v2'), {});
  assert.equal(earlier(w.catalog(), 'commerce.wms.outbound-shipped.v2').format, 'protobuf');
  requestTopic(w.root, 'commerce.shipping.delivered.v2', 'shipping', before);
  const catalog = w.catalog(), next = (id) => nextStep(catalog, catalog.byId.get(id), { caller: 'review' });
  assert.match(next('commerce.shipping.delivered.v1').note, /newer version of this event is commerce\.shipping\.delivered\.v2/);
  assert.doesNotMatch(next('commerce.shipping.delivered.v2').note, /newer version/);
});
test('스펙에서 지운 이벤트는 스키마가 남아 있어도 검색되지 않고, 받을 수 없다고 알린다', () => {
  const catalog = w.catalog(), id = 'commerce.order.cancelled.v1', found = () => search(catalog, { limit: 10_000 }).results.map((r) => r.id);
  assert.ok(found().includes(id));
  catalog.topics.delete(id);
  assert.ok(!found().includes(id) && found().includes('commerce.order.cancelled.v2'));
  const { status, command, note } = nextStep(catalog, catalog.byId.get(id), { caller: 'review' });
  assert.deepEqual([status, command], ['not-published', undefined]);
  assert.match(note, /cancelled\.v2/);
});
test('Protobuf 이벤트의 새 주 버전: 이전 버전의 필드를 그대로 두고 패키지와 메시지의 이름을 바꾼다', async () => {
  const id = 'commerce.wms.outbound-shipped.v2';
  const [, file] = requestTopic(w.root, id, 'wms', earlier(w.catalog(), id));
  assert.equal(file, 'specs/proto/commerce/wms/v2/outbound_shipped.proto');
  const text = readFileSync(`${w.root}/${file}`, 'utf8'), before = readFileSync(`${w.root}/${file.replace('/v2/', '/v1/')}`, 'utf8');
  assert.match(text, /^package commerce\.wms\.v2;$/m);
  assert.match(text, /^message OutboundShippedV2 \{$/m);
  assert.ok(!/wms\.v1|wmsv1/.test(text));
  assert.equal(text.slice(text.indexOf('{')), before.slice(before.indexOf('{')));
  assert.deepEqual(await rules(), []);
});

test('Kafka plans compare explicit replica counts, not ISR or creation defaults', async () => {
  const name = 'commerce.member.withdrawn.v1', implicit = w.catalog();
  w.edit('specs/asyncapi/member.yaml', '        topicConfiguration:', '        replicas: 3\n        topicConfiguration:');
  const catalog = w.catalog();
  const partition = (partitionId, replicas) => ({ partitionId, partitionErrorCode: 0, replicas, isr: [0] });
  const plan = (partitions, spec = catalog) => planWith({
    listTopics: async () => [name],
    fetchTopicMetadata: async () => ({ topics: [{ name, partitions }] }),
    describeConfigs: async () => ({ resources: [] }),
  }, spec, { authenticated: false });
  const full = [0, 1, 2].map((id) => partition(id, [0, 1, 2]));
  const matching = await plan(full);
  const drift = await plan([full[0], partition(1, [0, 1]), full[2]]);
  const report = drift.find((s) => s.kind === 'replicas');
  assert.ok(report);
  assert.equal(report.different, 1);
  assert.equal(report.unknown, 0);
  assert.match(describe(report), /commerce\.member\.withdrawn\.v1.*3 replicas.*1 partition/);
  assert.equal(hashOf(drift), hashOf(matching));
  assert.deepEqual(drift.filter((s) => s !== report), matching);
  assert.ok(!matching.some((s) => s.kind === 'replicas'));
  assert.ok(!(await plan(full, implicit)).some((s) => s.kind === 'replicas'));

  const partial = await plan([partition(0, [0]), partition(1, []), { ...full[2], partitionErrorCode: 6 }]);
  const warning = partial.find((s) => s.kind === 'replicas');
  assert.deepEqual([warning.different, warning.unknown], [1, 2]);
  assert.match(describe(warning), /unknown: 2/);
  assert.equal(hashOf(partial), hashOf(matching));
  assert.ok((await plan([partition(0, undefined)])).some((s) => s.kind === 'replicas' && s.unknown === 1 && s.different === 0));
  assert.match(describe((await plan([])).find((s) => s.kind === 'replicas')), /partition metadata unknown/);
  const malformed = await plan([partition(0, [0, 0]), partition(undefined, [1]), partition(2, [-1])]);
  assert.ok(malformed.some((s) => s.kind === 'replicas' && s.unknown === 3 && s.different === 0));
  assert.ok((await plan([full[0]])).some((s) => s.kind === 'partitions' && s.from === 1));
});

test('Kafka topic counts must fit the signed fields in CreateTopics', async () => {
  const file = 'specs/asyncapi/member.yaml', path = `${w.root}/${file}`, original = readFileSync(path, 'utf8');
  const marker = '        topicConfiguration:', line = original.split('\n').indexOf(marker) + 1;
  const admin = { listTopics: async () => [] };
  for (const [key, max] of [['replicas', 32767], ['partitions', 2147483647]]) {
    const withCount = (count) => {
      writeFileSync(path, original.replace(marker, `        ${key}: ${count}\n${marker}`));
      return w.catalog();
    };
    const invalid = withCount(max + 1), problems = await lint(invalid);
    assert.deepEqual(problems.map((p) => [p.file, p.line, p.rule]), [[file, line, 'topic-config']]);
    assert.ok(problems[0].message.includes(`${key} must not exceed ${max}`));
    await assert.rejects(planWith(admin, invalid, { authenticated: false }), /commerce\.member\.withdrawn\.v1: .* must not exceed/);

    const valid = withCount(max);
    assert.deepEqual(await lint(valid), []);
    const steps = await planWith(admin, valid, { authenticated: false });
    assert.equal(steps.find((s) => s.topic?.name === 'commerce.member.withdrawn.v1').topic[key], max);
  }
});

test('Kafka count limits also apply to inherited policy values', async () => {
  const { delivery } = policy, before = delivery.replicas;
  try {
    delivery.replicas = 32768;
    const catalog = w.catalog();
    assert.ok((await lint(catalog)).some((p) => p.rule === 'topic-config' && p.message.includes('replicas must not exceed 32767')));
    assert.throws(() => desired(catalog), /replicas must not exceed 32767/);
  } finally { delivery.replicas = before; }
});

test('cleanup.policy checks each mode before the topic planner joins the list', async () => {
  const file = 'specs/asyncapi/member.yaml', path = `${w.root}/${file}`, original = readFileSync(path, 'utf8');
  const marker = 'retention.ms: 259200000', line = original.split('\n').findIndex((s) => s.includes(marker)) + 1;
  const withCleanup = (value) => {
    writeFileSync(path, value === undefined ? original : original.replace(marker, `cleanup.policy: ${value}\n          ${marker}`));
    return w.catalog();
  };
  for (const value of ['[archive]', '[delete, archive]', '[true]', '[123]', '[Compact]', 'null', '{}', '[]', '[null]', '[[delete]]', '["delete,compact"]', '""', '"delete,"', '"delete, archive"', '"delete\u00a0"']) {
    const problems = await lint(withCleanup(value));
    assert.deepEqual(problems.map((p) => [p.file, p.line, p.rule]), [[file, line, 'topic-config']], value);
    assert.match(problems[0].message, /^cleanup\.policy /, value);
  }
  for (const [value, expected] of [[undefined, 'delete'], ['[delete]', 'delete'], ['[compact]', 'compact'], ['[delete, compact]', 'delete,compact'], ['[compact, delete]', 'compact,delete'], ['compact', 'compact'], ['" compact, delete "', ' compact, delete ']]) {
    const catalog = withCleanup(value);
    assert.deepEqual(await lint(catalog), [], value);
    const topic = desired(catalog).topics.find((t) => t.name === 'commerce.member.withdrawn.v1');
    assert.equal(topic.config['cleanup.policy'], expected, value);
  }
});

test('retention.ms accepts decimal milliseconds without coercing other YAML values', async () => {
  const file = 'specs/asyncapi/member.yaml', path = `${w.root}/${file}`, original = readFileSync(path, 'utf8');
  const field = 'retention.ms: 259200000', line = original.split('\n').findIndex((s) => s.includes(field)) + 1;
  const withRetention = (value) => {
    writeFileSync(path, original.replace(field, value === undefined ? '' : `retention.ms: ${value}`));
    return w.catalog();
  };
  for (const value of ['true', 'false', 'null', '""', '"  "', '[]', '[1]', '{ toString: 0 }', '"1e3"', '"0x10"', '"1.0"', '"1\\u00a0"', '3.5']) {
    const problems = await lint(withRetention(value));
    assert.deepEqual(problems.map((p) => [p.file, p.line, p.rule]), [[file, line, 'topic-config']], value);
    assert.match(problems[0].message, /^retention\.ms /, value);
  }
  for (const value of ['-1', '"604800001"']) {
    const problems = await lint(withRetention(value));
    assert.equal(problems.length, 1, value);
    assert.match(problems[0].message, /Privacy level indirect/, value);
  }
  for (const [value, expected] of [['0', '0'], ['1', '1'], ['259200000', '259200000'], ['"259200000"', '259200000'], ['" +001 "', ' +001 '], ['"604800000"', '604800000'], [undefined, '604800000']]) {
    const catalog = withRetention(value);
    assert.deepEqual(await lint(catalog), [], value);
    const topic = desired(catalog).topics.find((t) => t.name === 'commerce.member.withdrawn.v1');
    assert.equal(topic.config['retention.ms'], expected, value);
  }
});

test('delivery checks the effective message media type, not parameters or schemaFormat', async () => {
  for (const [owner, format, valid, invalid] of [
    ['member', 'json', ['Application/JSON', 'application/vnd.shop+JSON; charset=utf-8'], ['multipart/mixed; boundary=json', 'application/json-seq', 'application/*+json', 'application/*', 'null', '[application/json]']],
    ['wms', 'protobuf', ['Application/Protobuf', 'application/x-protobuf; version=3'], ['text/plain; note=protobuf', 'application/json']],
  ]) {
    const file = `specs/asyncapi/${owner}.yaml`, path = `${w.root}/${file}`, original = readFileSync(path, 'utf8');
    const field = `      contentType: application/${format}\n`;
    const line = original.slice(0, original.indexOf(field)).split('\n').length;
    const check = async (message, fallback) => {
      const header = fallback ? `defaultContentType: ${fallback}\n` : '';
      writeFileSync(path, header + original.replace(field, message ? `      contentType: ${message}\n` : ''));
      return (await lint(w.catalog())).map((p) => [p.rule, p.file, p.line]);
    };
    assert.deepEqual(await check(), []);
    for (const value of valid) {
      assert.deepEqual(await check(value, 'application/avro'), [], value);
      assert.deepEqual(await check(undefined, value), [], value);
    }
    for (const value of invalid) {
      assert.deepEqual(await check(value), [['delivery', file, line]], value);
      assert.deepEqual(await check(undefined, value), [['delivery', file, 1]], value);
    }
    writeFileSync(path, original);
  }
});

test('ojak lint points to the inherited default and names the message to override', () => {
  cpSync(`${SOURCE}platform/policy.yaml`, `${w.root}/platform/policy.yaml`);
  const file = 'specs/asyncapi/member.yaml', path = `${w.root}/${file}`;
  const spec = readFileSync(path, 'utf8').replace('      contentType: application/json\n', '').replace('application/json', 'Application/JSON');
  writeFileSync(path, 'defaultContentType: application/avro\n' + spec);
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('../ojak.js', import.meta.url)), 'lint', '--json'], { cwd: w.root, encoding: 'utf8', env: { ...process.env, OJAK_ROOT: w.root } });
  assert.equal(result.status, 1, result.stderr);
  const { violations } = JSON.parse(result.stdout);
  assert.deepEqual(violations.map((p) => [p.file, p.line, p.rule]), [[file, 1, 'delivery']]);
  assert.match(violations[0].message, /^defaultContentType is application\/avro, .*Set contentType to application\/json for commerce\.member\.registered\.v1$/);
});

test('이벤트 문서가 생성 코드와 다른 스키마나 읽지 않는 메시지를 가리키면 막는다', async () => {
  const MEMBER = 'specs/asyncapi/member.yaml', original = readFileSync(`${w.root}/${MEMBER}`, 'utf8');
  const cases = [
    ['json-schema/member.registered', 'json-schema/order.confirmed', 'delivery', /^The payload must be \$ref: \.\.\/json-schema\/member\.registered\.v1\.schema\.json, .* It is \.\.\/json-schema\/order\.confirmed/],
    ["        $ref: '#/components/messages/MemberRegistered'\n", "        $ref: '#/components/messages/MemberRegistered'\n      Other:\n        $ref: '#/components/messages/MemberWithdrawn'\n", 'topic-config', /^A topic carries one kind of message/],
    ['name: commerce.member.registered.v1', 'name: commerce.member.withdrawn.v1', 'topic-config', /^The message in this topic is named commerce\.member\.withdrawn\.v1\. Write the topic name commerce\.member\.registered\.v1/],
    ['application/json', 'application/avro', 'delivery', /^contentType is application\/avro, but the schema .* is JSON\. Write application\/json$/],
    ['retention.ms: 259200000', 'retention.ms: 7d', 'topic-config', /^retention\.ms must be a number of milliseconds: 7d$/],
    ['topicConfiguration:', 'partitions: 3.5\n        topicConfiguration:', 'topic-config', /^partitions must be a whole number: 3\.5$/],
  ];
  for (const [from, to, rule, message] of cases) {
    w.edit(MEMBER, from, to);
    const found = await rules();
    assert.ok(found.some(([name, text]) => name === rule && message.test(text)), `${to}\n${found.map((x) => x.join(': ')).join('\n')}`);
    writeFileSync(`${w.root}/${MEMBER}`, original);
  }
  for (const [from, to, message] of [['asyncapi: 3.0.0', 'asyncapi: 2.6.0', /member\.yaml:1 ojak reads AsyncAPI 3, but this document is 2\.6\.0/], ['address: commerce.member.withdrawn.v1', 'address: commerce.member.registered.v1', /member\.yaml:19 .* is commerce\.member\.registered\.v1, which channels\.memberRegistered already uses/]]) {
    w.edit(MEMBER, from, to);
    assert.throws(() => w.catalog(), message);
    writeFileSync(`${w.root}/${MEMBER}`, original);
  }
});

test('스키마에 잘못 적은 형식, 낱말, 필드 이름과 값을 줄과 함께 알린다', async () => {
  const JSON_FILE = 'specs/json-schema/member.registered.v1.schema.json', API = 'specs/openapi/member.yaml';
  const at = (file, text) => readFileSync(`${w.root}/${file}`, 'utf8').split('\n').findIndex((line) => line.includes(text)) + 1;
  const cases = [
    [JSON_FILE, '"type": "string"', '"type": "strng"', 'strng', /^strng is not a type\. Did you mean string\?$/],
    [JSON_FILE, '"required"', '"requried"', 'requried', /^requried is not a schema keyword, so it has no effect\. Did you mean required\?$/],
    [JSON_FILE, '"registeredAt"\n', '"registredAt"\n', '"required"', /^required names registredAt, but properties has no such field\. Did you mean registeredAt\?$/],
    [JSON_FILE, '"title"', '"title": "Old",\n  "title"', '"MemberRegistered"', /^This name is written twice/],
    [JSON_FILE, '"x-privacy": "indirect"', '"x-privacy": "indirect", "enum": [1]', '"enum"', /^enum has 1, but the type is string$/],
    [JSON_FILE, '"x-privacy": "indirect"', '"x-privacy": "indirect", "enum": []', '"enum"', /^enum has no values/],
    [JSON_FILE, '"x-privacy": "indirect"', '"x-privacy": "indirect", "minLength": 9, "maxLength": 2', '"minLength"', /^minLength 9 is greater than maxLength 2/],
    [API, '          type: string', '          type: string\n          pattern: "("', 'pattern', /^pattern is not a regular expression that JavaScript can read: \($/],
    [API, '          type: string', '          type: sting', 'sting', /^sting is not a type\. Did you mean string\?$/],
  ];
  for (const [file, from, to, where, message] of cases) {
    const original = readFileSync(`${w.root}/${file}`, 'utf8');
    writeFileSync(`${w.root}/${file}`, original.replace(from, () => to));
    const found = (await lint(w.catalog())).filter((p) => p.rule === 'schema-mistake');
    assert.deepEqual(found.map((p) => [p.file, p.line, message.test(p.message)]), [[file, at(file, where), true]], `${to}\n${JSON.stringify(found)}`);
    writeFileSync(`${w.root}/${file}`, original);
  }
});
test('스키마 검사: 뜻이 있는 스키마는 막지 않는다', () => {
  const fine = {
    type: 'object', required: ['id'],
    properties: {
      id: { type: 'string', pattern: '^[\\w\\-]+$' }, type: { type: 'string' }, patern: { type: 'string' }, state: { type: 'string', nullable: true, enum: ['A', null] }, code: { type: ['string', 'null'], enum: ['A', null] },
      child: { allOf: [{ $ref: '#/definitions/Base' }, { type: 'object', required: ['name'], properties: { age: { type: 'integer' } } }] },
      whole: { type: 'number', enum: [1, 1.5] }, example: { type: 'object', example: { requried: true }, properties: {} },
    },
    definitions: { Base: { properties: { name: { type: 'string' } } } }, 'x-note': { type: 'strng' }, vendorKeyword: 1,
  };
  assert.deepEqual(mistakes(fine, 'JSON'), []);
});
test('파일 맨 앞의 BOM은 계약의 내용이 아니다', async () => {
  for (const file of ['specs/json-schema/member.registered.v1.schema.json', 'specs/openapi/member.yaml', 'specs/graphql/display.graphql']) {
    const original = readFileSync(`${w.root}/${file}`, 'utf8'), before = w.catalog().own.find((c) => `specs/${c.file}` === file).content;
    writeFileSync(`${w.root}/${file}`, `\uFEFF${original}`);
    assert.equal(w.catalog().own.find((c) => `specs/${c.file}` === file).content, before);
    writeFileSync(`${w.root}/${file}`, original);
  }
});

test('확장 필드에 적은 없는 서비스 이름을 찾고 비슷한 이름을 알려 준다', async () => {
  const w = workspace();
  try {
    w.edit('specs/openapi/catalog.overlay.yaml', 'x-allowed-callers: [backoffice]', 'x-allowed-callers: [back-office]');
    const found = (await lint(w.catalog())).filter((p) => p.rule === 'unknown-service');
    assert.ok(found.length);
    assert.equal(found[0].file, 'specs/openapi/catalog.overlay.yaml');
    assert.match(found[0].message, /x-allowed-callers names back-office, but there is no such service\. Did you mean backoffice\?/);
  } finally { w.remove(); }
});

test('확장 필드 파일이 없으면 저장해서 바로 쓸 수 있는 내용을 준다', async () => {
  const w = workspace();
  try {
    writeFileSync(`${w.root}/specs/openapi/cart.yaml`, `openapi: 3.0.3
info: { title: cart, version: 1.0.0, contact: { name: 주문팀 } }
paths:
  /books/{id}:
    get:
      operationId: getBook
      parameters: [{ name: id, in: path, required: true, schema: { type: string } }]
      responses:
        '200': { description: ok, content: { application/json: { schema: { type: object, properties: { owners: { type: array, items: { type: object, properties: { email: { type: string } } } } } } } } }
`);
    rmSync(`${w.root}/specs/openapi/cart.overlay.yaml`, { force: true });
    const cart = async () => (await lint(w.catalog())).filter((p) => p.file.startsWith('specs/openapi/cart.'));
    const [problem, ...others] = await cart();
    assert.deepEqual([problem.rule, others.length, problem.create.file], ['privacy-marked', 0, 'specs/openapi/cart.overlay.yaml']);
    writeFileSync(`${w.root}/${problem.create.file}`, problem.create.text.replace('direct', 'none'));
    assert.deepEqual(await cart(), []);
    writeFileSync(`${w.root}/${problem.create.file}`, problem.create.text);
    const [access] = await cart();
    assert.deepEqual([access.rule, access.create], ['operation-access', undefined], '파일이 있으면 새로 만들라고 하지 않는다');
  } finally { w.remove(); }
});

test('다른 서비스와 제목과 버전이 같은 OpenAPI 문서를 찾는다', async () => {
  w.edit('specs/openapi/point.yaml', 'title: 적립금 API', 'title: 장바구니 API');
  const found = async () => (await lint(w.catalog())).filter((p) => p.rule === 'same-title');
  assert.deepEqual((await found()).map((p) => [p.file, p.line > 1]), [['specs/openapi/cart.yaml', true], ['specs/openapi/point.yaml', true]]);
  assert.match((await found())[0].message, /^point-openapi has the same title and version \(.*\)\. .*Write the name of the service in info\.title$/);
  w.edit('specs/openapi/point.yaml', 'version: 1.0.0', 'version: 9.9.9');
  assert.deepEqual(await found(), [], '버전이 다르면 모의 서버에서 구분된다');
});

test('이미 쓰는 API의 계약이 코드를 만든 뒤에 바뀌었으면 비교하고 갱신하는 방법을 알려 준다', () => {
  const catalog = w.catalog(), project = catalog.projects.find((p) => p.apis?.length && !p.external), [api] = project.apis, operation = api.operations[0];
  const note = (made, latest) => {
    const lock = { contracts: { [api.id]: { version: made } } };
    return nextStep({ ...catalog, local: () => ({ ...project, lock }) }, { ...catalog.byId.get(api.id), version: latest }, { operation, caller: project.name }).note;
  };
  assert.match(note('1', '3'), new RegExp(`generated from version 1, and this is version 3\\. .*ojak diff ${api.id} --from 1 --caller ${project.name} .*ojak update ${project.name}`));
  for (const [made, latest] of [['3', '3'], ['3', '1'], ['proposal-x.1', '3'], [undefined, '3'], ['1', undefined]]) assert.doesNotMatch(note(made, latest), /generated from version/);
});
