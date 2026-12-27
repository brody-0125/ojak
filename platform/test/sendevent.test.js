// ojak send-event가 만드는 이벤트. Kafka에 연결하지 않는 시험이다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import protobuf from 'protobufjs';
import { SOURCE } from './support.js';
import { eventSchema, mainMessage } from '../lib/compatibility/compat.js';
import { messageChecker } from '../lib/datacontracts.js';
import { eventMock, exampleOf } from '../lib/mockexamples.js';
import { encode, keyOf } from '../lib/sendevent.js';
import { parse } from 'yaml';
import { contracts } from '../lib/specs.js';
import { spawnSync } from 'node:child_process';

const all = contracts(), events = all.filter((c) => ['JSON', 'PROTOBUF'].includes(c.type));
const send = (args, env) => spawnSync('node', [`${SOURCE}platform/ojak.js`, 'send-event', ...args], { cwd: SOURCE, encoding: 'utf8', env: { ...process.env, ...env } });

test('모든 이벤트는 계약의 예시로 보낼 수 있다', () => {
  assert.ok(events.some((c) => c.type === 'PROTOBUF') && events.some((c) => c.type === 'JSON'));
  for (const contract of events) assert.deepEqual(messageChecker(contract)(encode(contract, exampleOf(eventSchema(contract)))), [], contract.id);
});

test('Protobuf의 시각은 ISO 8601로 적고, 받는 쪽은 같은 시각을 읽는다', () => {
  const contract = events.find((c) => c.type === 'PROTOBUF' && c.content.includes('google.protobuf.Timestamp')), value = exampleOf(eventSchema(contract));
  const { root, package: name } = protobuf.parse(contract.content, { keepCase: true });
  root.addJSON(protobuf.common.get('google/protobuf/timestamp.proto').nested);
  const type = mainMessage(root, name), field = Object.values(type.fields).find((f) => f.type === 'google.protobuf.Timestamp').name;
  assert.equal(Number(type.decode(encode(contract, { ...value, [field]: '2026-01-02T03:04:05.250Z' }))[field].seconds), Date.parse('2026-01-02T03:04:05Z') / 1000);
  assert.throws(() => encode(contract, { ...value, [field]: 'yesterday' }), /must be an ISO 8601 time: yesterday/);
});

test('계약과 다른 이벤트는 이유를 알리고 보내지 않는다', () => {
  const proto = events.find((c) => c.type === 'PROTOBUF'), json = events.find((c) => c.type === 'JSON');
  assert.throws(() => encode(proto, { ...exampleOf(eventSchema(proto)), nope: 1 }), /no such field: nope\. Fields: /);
  assert.throws(() => encode(json, { orderId: 1 }), /^Error: The event /);
  const packed = events.find((c) => c.artifactId === 'commerce.wms.outbound-shipped.v1');
  for (const [packages, message] of [[{}, /^Error: packages must be an array$/], [null, /^Error: packages must be an array$/], [[null], /^Error: packages must be a JSON object$/]]) assert.throws(() => encode(packed, { packages }), (e) => e.expected && message.test(String(e)));
});

test('메시지 키는 Protobuf의 필드 이름 표기가 달라도 찾는다', () => {
  assert.equal(keyOf({ outbound_order_id: 'o1', order_id: 'o2' }, 'orderId'), 'o2');
  assert.equal(keyOf({ orderId: 'o3' }, 'orderId'), 'o3');
  assert.equal(keyOf({}, 'orderId'), undefined);
});

test('이 컴퓨터의 Kafka가 아니면 보내지 않는다', () => {
  const far = send(['commerce.order.completed.v1'], { KAFKA_BROKERS: 'localhost:9092,kafka.example.com:9092' });
  assert.equal(far.status, 2);
  assert.match(far.stderr, /only to Kafka on this computer/);
  for (const [args, message] of [[['commerce.order.complete.v1'], /commerce\.order\.completed\.v1/], [['order-openapi'], /is not an event/], [['commerce.order.dead-letter.v1'], /could not handle, so it has no contract/], [['commerce.order.completed.v1', '--data', 'nope.json'], /nope\.json/]]) {
    const { status, stderr } = send(args);
    assert.equal(status, 2, stderr);
    assert.match(stderr, message);
  }
});

test('모의 이벤트에도 생성된 코드가 요구하는 헤더가 있다', () => {
  const mock = parse(eventMock(all.find((c) => c.type === 'ASYNCAPI' && c.owner === 'order'), all).schema);
  for (const channel of Object.values(mock.channels)) for (const message of Object.values(channel.messages)) for (const { headers } of message.examples) assert.deepEqual(Object.keys(headers).sort(), ['ce_id', 'ce_source', 'ce_time', 'ce_type']);
});
