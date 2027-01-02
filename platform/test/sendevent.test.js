// ojak send-event가 만드는 이벤트. Kafka에 연결하지 않는 시험이다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import protobuf from 'protobufjs';
import { SOURCE, workspace } from './support.js';
import { eventSchema, mainMessage } from '../lib/compatibility/compat.js';
import { messageChecker } from '../lib/datacontracts.js';
import { eventMock, exampleOf } from '../lib/mockexamples.js';
import { encode, keyOf, parseEventData } from '../lib/sendevent.js';
import { parse } from 'yaml';
import { contracts } from '../lib/specs.js';
import { spawnSync } from 'node:child_process';

const all = contracts(), events = all.filter((c) => ['JSON', 'PROTOBUF'].includes(c.type));
const send = (args, env, input) => spawnSync('node', [`${SOURCE}platform/ojak.js`, 'send-event', ...args], { cwd: SOURCE, input, encoding: 'utf8', env: { ...process.env, ...env } });

const capture = (id, args, input, cwd = SOURCE) => spawnSync(process.execPath, [
  '--experimental-test-module-mocks', '--import', new URL('./fixtures/capture-kafka.js', import.meta.url).href,
  join(SOURCE, 'platform/ojak.js'), 'send-event', id, ...args,
], { cwd, input, encoding: 'utf8' });

for (const id of ['commerce.order.completed.v1', 'commerce.wms.outbound-shortage.v1']) {
  test('send-event uses the example only for omitted data: ' + id, (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'ojak-event-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'input.json');
    writeFileSync(file, 'null');
    const example = capture(id, []);
    assert.equal(example.status, 0, example.stderr);
    const contract = events.find((c) => c.artifactId === id);
    const value = JSON.parse(example.stdout.slice(example.stdout.indexOf('\n') + 1));
    assert.deepEqual(example.stderr.match(/^(?:ADMIN|SEND .*)$/gm), ['ADMIN', 'SEND ' + encode(contract, value).toString('hex')]);

    for (const [path, input] of [[file], ['-', 'null'], ['-', '[]'], ['-', '{']]) {
      const result = capture(id, ['--data', path], input);
      assert.equal(result.status, 2, result.stderr);
      assert.match(result.stderr, input === '{' ? /--data is not JSON/ : /must be (?:a JSON )?object/);
      assert.doesNotMatch(result.stderr, /^(ADMIN|SEND)/m);
    }
  });
}

test('nullable JSON has no key field and encodes null as data, not a Kafka tombstone', () => {
  const contract = { type: 'JSON', content: '{"type":["object","null"]}' };
  assert.deepEqual(encode(contract, null), Buffer.from('null'));
  assert.equal(keyOf(null, 'orderId'), undefined);
});

test('모든 이벤트는 계약의 예시로 보낼 수 있다', () => {
  assert.ok(events.some((c) => c.type === 'PROTOBUF') && events.some((c) => c.type === 'JSON'));
  for (const contract of events) assert.deepEqual(messageChecker(contract)(encode(contract, exampleOf(eventSchema(contract)))), [], contract.id);
});

test('send-event preserves Protobuf seconds and nanos across the epoch and UTC offsets', () => {
  const contract = events.find((c) => c.artifactId === 'commerce.wms.outbound-shortage.v1');
  const { root, package: name } = protobuf.parse(contract.content, { keepCase: true });
  root.addJSON(protobuf.common.get('google/protobuf/timestamp.proto').nested);
  const type = mainMessage(root, name);
  const decode = (confirmed_at) => type.decode(encode(contract, { confirmed_at })).confirmed_at;
  for (const [value, seconds, nanos] of [
    ['0001-01-01T00:00:00Z', -62135596800, 0],
    ['1969-12-31T23:59:59.999999999Z', -1, 999999999],
    ['1970-01-01T00:00:00.000000001Z', 0, 1],
    ['1970-01-01T09:00:00.000000001+09:00', 0, 1],
    ['1969-12-31T23:00:00.25-01:00', 0, 250000000],
    ['2000-02-29T00:00:00.250Z', 951782400, 250000000],
    ['2026-01-02T03:04:05.123456Z', 1767323045, 123456000],
    ['2026-01-02T03:04:05.123456789Z', 1767323045, 123456789],
    ['2026-01-02T03:04:05.123456790Z', 1767323045, 123456790],
    ['9999-12-31T23:59:59.999999999Z', 253402300799, 999999999],
  ]) {
    const time = decode(value);
    assert.deepEqual([Number(time.seconds), time.nanos], [seconds, nanos], value);
  }
  assert.deepEqual(encode(contract, { confirmed_at: null }), encode(contract, {}));
  for (const bad of ['yesterday', 0, true, {}, ['1970-01-01T00:00:00Z'], '2026-01-01', '2026-01-01T00:00:00',
    '2026-02-30T00:00:00Z', '1900-02-29T00:00:00Z', '2026-01-01T24:00:00Z', '2026-01-01T00:00:00.1234567890Z',
    '0000-01-01T00:00:00Z', '0001-01-01T00:00:00+00:01', '9999-12-31T23:59:59-00:01', '2026-01-01T00:00:00+24:00']) {
    assert.throws(() => decode(bad), (e) => e.expected && e.message.startsWith('confirmed_at must be an RFC 3339 timestamp'));
  }
});

test('send-event rejects null timestamps in collections and masks map keys', () => {
  const contract = { type: 'PROTOBUF', content: 'syntax = "proto3"; package p; message M { repeated google.protobuf.Timestamp dates = 1; map<string, google.protobuf.Timestamp> times = 2; }' };
  const date = '2026-01-01T00:00:00Z';
  assert.throws(() => encode(contract, { dates: [date, null] }), /^Error: dates\[1\] must be an RFC 3339 timestamp/);
  assert.throws(() => encode(contract, { times: { secret: null } }), /^Error: times\[\*\] must be an RFC 3339 timestamp/);
});

test('send-event rejects invalid timestamps from file and stdin before Kafka', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ojak-time-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'input.json');
  const payload = JSON.stringify({ confirmed_at: '2026-02-30T00:00:00Z', order_id: 'not-for-logs' });
  writeFileSync(file, payload);
  for (const [path, input] of [[file], ['-', payload]]) {
    const result = capture('commerce.wms.outbound-shortage.v1', ['--data', path], input);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /confirmed_at must be an RFC 3339 timestamp/);
    assert.doesNotMatch(result.stderr + result.stdout, /2026-02-30|not-for-logs|^ADMIN|^SEND/m);
  }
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

for (const scalar of ['int32', 'sint32', 'sfixed32', 'uint32', 'fixed32']) {
  test('send-event preserves exact integers and rejects lossy conversions for ' + scalar, () => {
    const contract = { type: 'PROTOBUF', content: 'syntax = "proto3"; package p; message M { ' + scalar + ' count = 1; }' };
    const type = protobuf.parse(contract.content).root.lookupType('p.M');
    const [min, max] = ['uint32', 'fixed32'].includes(scalar) ? [0, 4294967295] : [-2147483648, 2147483647];
    for (const count of [min, max, String(min), String(max), 0, '42', '1e2', '1.0', '2.50E+1', '1200e-2', '0e-400']) {
      assert.equal(type.decode(encode(contract, { count })).count, Number(count));
    }
    assert.equal(Object.hasOwn(type.decode(encode(contract, { count: null })), 'count'), false);
    for (const count of [min - 1, max + 1, String(min - 1), String(max + 1), 1.5, -1.5, true, false, [], {}, '', ' ', ' 1', '0x10', 'bad', '1.00000000000000001', '1e-400', '1e99999999', '10e-2']) {
      assert.throws(() => encode(contract, { count }), (e) => e.expected && e.message.startsWith('count must be an integer in the ' + scalar + ' range'));
    }
  });
}

test('send-event identifies nested and repeated fields without printing map keys or values', () => {
  const shipment = events.find((c) => c.artifactId === 'commerce.wms.outbound-shipped.v1');
  const packages = [{ lines: [{ quantity: 7 }, { quantity: 2147483648 }] }];
  assert.throws(() => encode(shipment, { packages }), /packages\[0\]\.lines\[1\]\.quantity must be an integer/);
  const contract = { type: 'PROTOBUF', content: 'syntax = "proto3"; package p; message M { map<string, uint32> counts = 1; repeated sint32 changes = 2; map<string, M> groups = 3; }' };
  const type = protobuf.parse(contract.content).root.lookupType('p.M');
  const body = encode(contract, { counts: { a: '4294967295' }, changes: ['-2.5e1', 0] });
  assert.deepEqual(type.toObject(type.decode(body)), { counts: { a: 4294967295 }, changes: [-25, 0] });
  for (const bad of [null, 'private-value', -1, 4294967296]) {
    assert.throws(() => encode(contract, { counts: { secret: bad } }), (e) =>
      e.expected && e.message === 'counts[*] must be an integer in the uint32 range (0 to 4294967295)');
  }
  assert.throws(() => encode(contract, { changes: [1, null] }), /changes\[1\] must be an integer/);
  assert.throws(() => encode(contract, { groups: { secret: { changes: [0, 1.5] } } }), /groups\[\*\]\.changes\[1\] must be an integer/);
});

test('send-event checks original numeric literals at each collection entry', () => {
  const contract = { type: 'PROTOBUF', content: 'syntax = "proto3"; package p; message M { map<string, uint32> counts = 1; repeated int32 changes = 2; }' };
  const fromJson = (text) => {
    const { value, numbers } = parseEventData(text);
    return encode(contract, value, numbers);
  };
  assert.throws(() => fromJson('{"counts":{"a":1,"b":-1e-400}}'), /counts\[\*\] must be an integer/);
  assert.throws(() => fromJson('{"changes":[1,1.00000000000000001]}'), /changes\[1\] must be an integer/);
  const type = protobuf.parse(contract.content).root.lookupType('p.M');
  const body = fromJson('{"counts":{"a":2.5e1},"changes":[1.0,1e2]}');
  assert.deepEqual(type.toObject(type.decode(body)), { counts: { a: 25 }, changes: [1, 100] });
});

for (const scalar of ['int64', 'sint64', 'sfixed64', 'uint64', 'fixed64']) {
  test('send-event checks exact Protobuf integers before converting ' + scalar, () => {
    const contract = { type: 'PROTOBUF', content: 'syntax = "proto3"; package p; message M { ' + scalar + ' id = 1; }' };
    const type = protobuf.parse(contract.content).root.lookupType('p.M');
    const [min, max] = ['uint64', 'fixed64'].includes(scalar) ? [0n, 18446744073709551615n] : [-9223372036854775808n, 9223372036854775807n];
    for (const [id, expected] of [[String(min), min], [String(max), max], [0, 0], ['9007199254740993', '9007199254740993'],
      ['1e2', 100], ['1200e-2', 12], ['2.50E+1', 25], [max + '0e-1', max], ['0e99999999', 0]]) {
      assert.equal(type.decode(encode(contract, { id })).id.toString(), String(expected));
    }
    assert.equal(Object.hasOwn(type.decode(encode(contract, { id: null })), 'id'), false);
    for (const id of [String(min - 1n), String(max + 1n), '2.5', '-1.5', true, false, [], {}, '', ' ', '0x10', 'xyz', '1e-400', '1e99999999']) {
      assert.throws(() => encode(contract, { id }), (e) => e.expected && e.message.startsWith('id must be an integer in the ' + scalar + ' range'));
    }
  });
}

test('send-event checks 64-bit literals in nested, repeated and map values', () => {
  const contract = { type: 'PROTOBUF', content: 'syntax = "proto3"; package p; message M { repeated int64 ids = 1; map<string, uint64> labels = 2; M child = 3; }' };
  const type = protobuf.parse(contract.content).root.lookupType('p.M');
  const fromJson = (text) => {
    const { value, numbers } = parseEventData(text);
    return encode(contract, value, numbers);
  };
  const body = fromJson('{"child":{"ids":[1e2,9007199254740991],"labels":{"a":"18446744073709551615"}}}');
  assert.deepEqual(type.toObject(type.decode(body), { longs: String }),
    { child: { ids: ['100', '9007199254740991'], labels: { a: '18446744073709551615' } } });
  for (const literal of ['null', '9007199254740993', '9.007199254740993e15', '1.00000000000000001', '1e-400']) {
    assert.throws(() => fromJson('{"child":{"ids":[0,' + literal + ']}}'), /child\.ids\[1\] must be/);
  }
  for (const label of [null, '-1', 'private-value']) {
    assert.throws(() => encode(contract, { labels: { secret: label } }), (e) =>
      e.expected && e.message === 'labels[*] must be an integer in the uint64 range (0 to 18446744073709551615)');
  }
});

test('send-event rejects unsafe or overflowing 64-bit input from files and stdin before Kafka', (t) => {
  const w = workspace();
  t.after(w.remove);
  copyFileSync(join(SOURCE, 'platform/policy.yaml'), join(w.root, 'platform/policy.yaml'));
  w.edit('specs/proto/commerce/wms/v1/stock_adjusted.proto', 'int32 quantity_delta = 2;',
    'int32 quantity_delta = 2; uint64 id = 6; map<string, int64> labels = 7;');
  const id = 'commerce.wms.stock-adjusted.v1', file = join(w.root, 'input.json');
  writeFileSync(file, '{"id":9007199254740993}');
  for (const [path, input, field] of [[file, undefined, 'id'], ['-', '{"labels":{"secret":"9223372036854775819"}}', 'labels[*]']]) {
    const result = capture(id, ['--data', path], input, w.root);
    assert.equal(result.status, 2, result.stderr);
    assert.ok(result.stderr.includes(field + ' must be'), result.stderr);
    assert.doesNotMatch(result.stderr + result.stdout, /secret|9223372036854775819|9007199254740993|^(ADMIN|SEND)/m);
  }
  const ok = capture(id, ['--data', '-'], '{"id":"18446744073709551615"}', w.root);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stderr, /^SEND 30ffffffffffffffffff01$/m);
});

test('send-event leaves enum, int64 and JSON conversion alone', () => {
  const contract = { type: 'PROTOBUF', content: 'syntax = "proto3"; package p; message M { enum Kind { NONE = 0; SALE = 1; } Kind kind = 1; int64 id = 2; }' };
  const type = protobuf.parse(contract.content).root.lookupType('p.M');
  const value = { id: '9007199254740993', kind: 'SALE' };
  assert.deepEqual(type.toObject(type.decode(encode(contract, value)), { enums: String, longs: String }), value);
  const json = { type: 'JSON', content: '{"type":"object","properties":{"count":{"type":"number"}}}' };
  assert.deepEqual(JSON.parse(encode(json, { count: 1.5 })), { count: 1.5 });
});

test('send-event rejects a fractional JSON number even when it rounds to an integer', () => {
  const input = '{"quantity_delta":1.00000000000000001,"sku_id":"not-for-logs"}';
  const result = send(['commerce.wms.stock-adjusted.v1', '--data', '-'], { KAFKA_BROKERS: '127.0.0.1:1' }, input);
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /quantity_delta must be an integer in the int32 range/);
  assert.doesNotMatch(result.stderr + result.stdout, /not-for-logs|1\.00000000000000001|connect to Kafka/);
});

test('send-event preserves explicit WMS booleans and leaves singular null unset', () => {
  const contract = events.find((c) => c.artifactId === 'commerce.wms.outbound-shortage.v1');
  const { root, package: name } = protobuf.parse(contract.content, { keepCase: true });
  root.addJSON(protobuf.common.get('google/protobuf/timestamp.proto').nested);
  const type = mainMessage(root, name);
  for (const continues of [false, true]) {
    const decoded = type.decode(encode(contract, { continues }));
    assert.ok(Object.hasOwn(decoded, 'continues'));
    assert.equal(decoded.continues, continues);
  }
  assert.deepEqual(encode(contract, { continues: null }), encode(contract, {}));
  for (const continues of ['false', '0', 'not-a-bool', 1, 0, [], {}]) {
    assert.throws(() => encode(contract, { continues }), /^Error: continues must be a boolean$/);
  }
});

test('send-event checks each Protobuf boolean without printing map keys or values', () => {
  const contract = { type: 'PROTOBUF', content: 'syntax = "proto3"; package p; message M { repeated bool flags = 1; map<string, bool> byId = 2; map<string, M> groups = 3; }' };
  const type = protobuf.parse(contract.content).root.lookupType('p.M');
  const value = { flags: [false, true], byId: { a: false }, groups: { b: { flags: [true] } } };
  assert.deepEqual(type.toObject(type.decode(encode(contract, value))), value);
  for (const bad of ['private-value', 0, null]) {
    assert.throws(() => encode(contract, { byId: { secret: bad } }), /^Error: byId\[\*\] must be a boolean$/);
    assert.throws(() => encode(contract, { groups: { secret: { flags: [true, bad] } } }), /^Error: groups\[\*\]\.flags\[1\] must be a boolean$/);
  }
});

test('send-event rejects a quoted boolean before connecting to Kafka', () => {
  const result = send(['commerce.wms.outbound-shortage.v1', '--data', '-'], { KAFKA_BROKERS: '127.0.0.1:1' }, '{"continues":"false","order_id":"not-for-logs"}');
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /continues must be a boolean/);
  assert.doesNotMatch(result.stderr + result.stdout, /not-for-logs|connect to Kafka/);
});

test('send-event validates Protobuf strings before conversion', () => {
  const contract = { type: 'PROTOBUF', content: 'syntax = "proto3"; package p; message M { string id = 1; repeated string ids = 2; map<string, string> labels = 3; }' };
  const type = protobuf.parse(contract.content).root.lookupType('p.M');
  const value = { id: '0042', ids: ['', '한글'], labels: { x: 'a,b' } };
  assert.deepEqual(type.toObject(type.decode(encode(contract, value))), value);
  assert.deepEqual(encode(contract, { id: null }), encode(contract, {}));
  for (const bad of [42, false, ['a'], { value: 'private' }, null]) {
    if (bad !== null) assert.throws(() => encode(contract, { id: bad }), /^Error: id must be a string$/);
    assert.throws(() => encode(contract, { ids: ['a', bad] }), /^Error: ids\[1\] must be a string$/);
    assert.throws(() => encode(contract, { labels: { secret: bad } }), /^Error: labels\[\*\] must be a string$/);
  }
});

test('send-event rejects unpaired surrogates in Protobuf strings and map keys', () => {
  const contract = { type: 'PROTOBUF', content: 'syntax = "proto3"; package p; message M { string id = 1; repeated string ids = 2; map<string, string> labels = 3; M child = 4; }' };
  const type = protobuf.parse(contract.content).root.lookupType('p.M');
  const value = { id: '한글😀', ids: ['', '\ufffd'], labels: { '😀': '\ufffd', '\ufffd': '😀' } };
  assert.deepEqual(type.toObject(type.decode(encode(contract, value))), value);

  for (const bad of ['a'.repeat(38) + '\ud800', 'b'.repeat(39) + '\udfff']) {
    assert.throws(() => encode(contract, { id: bad }), /^Error: id must be valid Unicode$/);
    assert.throws(() => encode(contract, { child: { ids: ['ok', bad] } }), /^Error: child\.ids\[1\] must be valid Unicode$/);
    assert.throws(() => encode(contract, { labels: { secret: bad } }), /^Error: labels\[\*\] must be valid Unicode$/);
    assert.throws(() => encode(contract, { labels: { [bad]: 'private' } }), /^Error: labels\[\*\] must have a valid Unicode key$/);
  }
});

test('send-event rejects malformed WMS text from files and stdin before Kafka', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ojak-event-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'input.json');
  writeFileSync(file, JSON.stringify({ order_id: 'private\ud800' }));
  for (const [path, input, field] of [
    [file, undefined, 'order_id'],
    ['-', JSON.stringify({ missing_lines: [{ sku_id: 'private\udfff' }] }), 'missing_lines[0].sku_id'],
  ]) {
    const result = capture('commerce.wms.outbound-shortage.v1', ['--data', path], input);
    assert.equal(result.status, 2, result.stderr);
    assert.ok(result.stderr.includes(field + ' must be valid Unicode'), result.stderr);
    assert.doesNotMatch(result.stderr + result.stdout, /private|^(ADMIN|SEND)/m);
  }
});

test('send-event rejects invalid WMS IDs before Kafka admin or send', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ojak-event-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'input.json');
  writeFileSync(file, '{"order_id":{"value":"private"}}');
  const id = 'commerce.wms.outbound-shortage.v1';
  for (const [path, input, error] of [
    [file, undefined, /order_id must be a string/],
    ['-', '{"missing_lines":[{"sku_id":["private"]}]}', /missing_lines\[0\]\.sku_id must be a string/],
  ]) {
    const result = capture(id, ['--data', path], input);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, error);
    assert.doesNotMatch(result.stderr + result.stdout, /private|^(ADMIN|SEND)/m);
  }
  for (const key of ['A', 'B']) {
    const result = capture(id, ['--data', '-'], JSON.stringify({ order_id: key }));
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes('key ' + key + ')'));
    assert.match(result.stderr, /^SEND /m);
  }
});

test('send-event preserves declared enum names, aliases, integer inputs and singular null', () => {
  const contract = { type: 'PROTOBUF', content: 'syntax = "proto3"; package p; message M { enum Kind { option allow_alias = true; NONE = 0; SALE = 1; SOLD = 1; } Kind kind = 1; repeated Kind items = 2; map<string, Kind> tags = 3; }' };
  const type = protobuf.parse(contract.content).root.lookupType('p.M');
  const value = { kind: 'NONE', items: ['SALE', 'SOLD', 0], tags: { a: 1, b: 'NONE' } };
  assert.deepEqual(type.toObject(type.decode(encode(contract, value))), { kind: 0, items: [1, 1, 0], tags: { a: 1, b: 0 } });
  assert.deepEqual(encode(contract, { kind: null }), encode(contract, {}));
  assert.throws(() => encode(contract, { kind: 99 }), /differs from the contract: kind: enum value expected/);
});

test('send-event checks enum names before conversion, including nested and collection values', () => {
  const contract = { type: 'PROTOBUF', content: 'syntax = "proto3"; package p; message M { enum Kind { NONE = 0; SALE = 1; } Kind kind = 1; repeated Kind items = 2; map<string, Kind> tags = 3; map<string, M> groups = 4; }' };
  for (const bad of ['SAEL', '0', '1', 'toString', '', false, {}, []]) {
    assert.throws(() => encode(contract, { kind: bad }), /^Error: kind must be a declared enum name or an integer$/);
  }
  for (const bad of ['private', null]) {
    assert.throws(() => encode(contract, { items: ['SALE', bad] }), /^Error: items\[1\] must be a declared enum name or an integer$/);
    assert.throws(() => encode(contract, { tags: { secret: bad } }), /^Error: tags\[\*\] must be a declared enum name or an integer$/);
  }
  assert.throws(() => encode(contract, { groups: { secret: { kind: 'private' } } }), /^Error: groups\[\*\]\.kind must be a declared enum name or an integer$/);
});

test('send-event checks each enum literal before rounding can change its value', () => {
  const contract = { type: 'PROTOBUF', content: 'syntax = "proto3"; package p; message M { enum Kind { NONE = 0; SALE = 1; } Kind kind = 1; repeated Kind items = 2; map<string, Kind> tags = 3; double rate = 4; }' };
  const fromJson = (text) => {
    const { value, numbers } = parseEventData(text);
    return encode(contract, value, numbers);
  };
  assert.throws(() => fromJson('{"kind":1.0000000000000001}'), /^Error: kind must be a declared enum name or an integer$/);
  assert.throws(() => fromJson('{"items":[0,1e-400]}'), /^Error: items\[1\] must be a declared enum name or an integer$/);
  assert.throws(() => fromJson('{"tags":{"secret":0.99999999999999999}}'), /^Error: tags\[\*\] must be a declared enum name or an integer$/);
  const body = fromJson('{"kind":1.0,"items":[10e-1],"tags":{"a":0e-400},"rate":1.0000000000000001}');
  assert.deepEqual(body, encode(contract, { kind: 1, items: [1], tags: { a: 0 }, rate: 1 }));
});

test('send-event rejects rounded WMS enum numbers before Kafka admin or send', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ojak-event-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'input.json');
  writeFileSync(file, '{"lines":[{"grade":0.99999999999999999}]}');
  for (const [id, path, input, error] of [
    ['commerce.wms.outbound-status-changed.v1', '-', '{"status":1e-400}', /status must be a declared enum name/],
    ['commerce.wms.return-inspected.v1', file, undefined, /lines\[0\]\.grade must be a declared enum name/],
  ]) {
    const result = capture(id, ['--data', path], input);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, error);
    assert.doesNotMatch(result.stderr + result.stdout, /1e-400|0\.99999999999999999|^(ADMIN|SEND)/m);
  }
});

test('send-event rejects WMS enum typos from stdin and files before Kafka admin or send', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ojak-event-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'input.json');
  writeFileSync(file, '{"lines":[{"grade":"GRADE_PRIVTE"}]}');
  const topic = 'commerce.wms.outbound-status-changed.v1';
  for (const [id, path, input, error] of [
    [topic, '-', '{"status":"STATUS_PICKNG"}', /status must be a declared enum name/],
    ['commerce.wms.return-inspected.v1', file, undefined, /lines\[0\]\.grade must be a declared enum name/],
  ]) {
    const result = capture(id, ['--data', path], input);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, error);
    assert.doesNotMatch(result.stderr + result.stdout, /STATUS_PICKNG|GRADE_PRIVTE|^(ADMIN|SEND)/m);
  }
  const ok = capture(topic, ['--data', '-'], '{"status":"STATUS_PICKING"}');
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stderr, /^SEND 1801$/m);
});

for (const type of ['float', 'double']) {
  test(`send-event checks ${type} inputs before conversion and preserves explicit special values`, () => {
    const contract = { type: 'PROTOBUF', content: `syntax = "proto3"; package p;
      message M { ${type} value = 1; repeated ${type} samples = 2; map<string, ${type}> labels = 3; M nested = 4; }` };
    const wire = (value) => encode(contract, { value });
    const read = (value) => type === 'float' ? wire(value).readFloatLE(1) : wire(value).readDoubleLE(1);
    for (const value of [0, -0, 0.1, '-2.5', '2e4', 'NaN', 'Infinity', '-Infinity']) {
      assert.equal(read(value), type === 'float' ? Math.fround(Number(value)) : Number(value));
    }
    assert.deepEqual(wire(null), encode(contract, {}));
    if (type === 'float') {
      assert.equal(read('3.4028235e38'), Math.fround(3.4028235e38));
      for (const value of [1e39, '-1e39']) assert.throws(() => wire(value), /value must be/);
    } else assert.equal(read('1e308'), 1e308);
    for (const value of [true, false, {}, [], [1], '', ' ', 'invalid', '0x10', '3x', '1e400', JSON.parse('1e400')]) {
      assert.throws(() => wire(value), (e) => e.expected && e.message.startsWith('value must be'));
    }
    assert.throws(() => encode(contract, { nested: { samples: [0, null] } }), /nested\.samples\[1\] must be/);
    assert.throws(() => encode(contract, { labels: { private: null } }), /labels\[\*\] must be/);
  });
}

test('send-event rejects floating-point errors in files and stdin before Kafka', (t) => {
  const w = workspace();
  t.after(w.remove);
  copyFileSync(join(SOURCE, 'platform/policy.yaml'), join(w.root, 'platform/policy.yaml'));
  w.edit('specs/proto/commerce/wms/v1/stock_adjusted.proto', 'int32 quantity_delta = 2;',
    'float quantity_delta = 2; map<string, double> reading = 6;');
  const id = 'commerce.wms.stock-adjusted.v1', file = join(w.root, 'input.json');
  writeFileSync(file, '{"quantity_delta":1e39}');
  for (const [path, input, field] of [[file, undefined, 'quantity_delta'], ['-', '{"reading":{"private":"bad-data"}}', 'reading[*]']]) {
    const result = capture(id, ['--data', path], input, w.root);
    assert.equal(result.status, 2, result.stderr);
    assert.ok(result.stderr.includes(field + ' must be'), result.stderr);
    assert.doesNotMatch(result.stderr + result.stdout, /private|bad-data|1e39|^(ADMIN|SEND)/m);
  }
  const ok = capture(id, ['--data', '-'], '{"quantity_delta":1.25}', w.root);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stderr, /^SEND 150000a03f$/m);
});

test('send-event preserves Protobuf bytes across base64 alphabets and padding', () => {
  const contract = { type: 'PROTOBUF', content: 'syntax = "proto3"; package p; message M { bytes data = 1; }' };
  for (const data of ['+/8=', '+/8', '-_8=', '-_8']) {
    assert.equal(encode(contract, { data }).toString('hex'), '0a02fbff');
  }
  assert.equal(encode(contract, { data: '' }).toString('hex'), '0a00');
  assert.deepEqual(encode(contract, { data: null }), encode(contract, {}));
  assert.doesNotThrow(() => encode(contract, exampleOf(eventSchema(contract))));
});

test('send-event checks the original bytes input and reports only the field path', () => {
  const contract = { type: 'PROTOBUF', content: 'syntax = "proto3"; package p; message M { bytes data = 1; repeated bytes items = 2; map<string, bytes> labels = 3; M nested = 4; }' };
  for (const data of [[257], [], true, 1, {}, 'AQ==b', 'AQ=', 'A===', 'AAAAA', 'A!AA', 'A Q=', 'AA\n', '+_8=']) {
    assert.throws(() => encode(contract, { data }), (e) => e.expected && e.message.startsWith('data must be'));
  }
  assert.throws(() => encode(contract, { nested: { items: ['AQ==', null] } }), /nested\.items\[1\] must be/);
  assert.throws(() => encode(contract, { labels: { secret: null } }), /labels\[\*\] must be/);
});

test('send-event rejects invalid bytes from file and stdin before Kafka', (t) => {
  const w = workspace();
  t.after(w.remove);
  copyFileSync(join(SOURCE, 'platform/policy.yaml'), join(w.root, 'platform/policy.yaml'));
  w.edit('specs/proto/commerce/wms/v1/stock_adjusted.proto', 'int32 quantity_delta = 2;',
    'int32 quantity_delta = 2; bytes data = 6; map<string, bytes> labels = 7;');
  const id = 'commerce.wms.stock-adjusted.v1', file = join(w.root, 'input.json');
  writeFileSync(file, '{"data":[257]}');
  for (const [path, input, field] of [[file, undefined, 'data'], ['-', '{"labels":{"private":"AQ==b"}}', 'labels[*]']]) {
    const result = capture(id, ['--data', path], input, w.root);
    assert.equal(result.status, 2, result.stderr);
    assert.ok(result.stderr.includes(field + ' must be'), result.stderr);
    assert.doesNotMatch(result.stderr + result.stdout, /private|AQ==b|\[257\]|^(ADMIN|SEND)/m);
  }
  const ok = capture(id, ['--data', '-'], '{"data":"-_8"}', w.root);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stderr, /^SEND 3202fbff$/m);
});

test('send-event preserves Protobuf Boolean map keys in either order, including nested messages', () => {
  const contract = { type: 'PROTOBUF', content: 'syntax="proto3"; package p; message M { map<bool, bool> flags = 1; bool active = 2; M child = 3; }' };
  // Each entry contains a Boolean key (08) and a Boolean value (10).
  for (const [flags, hex] of [
    [{ false: true, true: false }, '0a04080010010a0408011000'],
    [{ true: false, false: true }, '0a04080110000a0408001001'],
  ]) {
    assert.equal(encode(contract, { flags, active: false }).toString('hex'), hex + '1000');
    assert.equal(encode(contract, { child: { flags } }).toString('hex'), '1a0c' + hex);
  }
  for (const key of ['0', '1', 'False', 'trueish', 'notfalse']) {
    assert.throws(() => encode(contract, { flags: { [key]: true } }), /flags\[\*\] must have a "false" or "true" key/);
  }
  assert.throws(() => encode(contract, { flags: { false: 'yes' } }), /flags\[\*\] must be a boolean/);
});

test('send-event checks Protobuf integer map keys before narrowing them', () => {
  for (const bits of [32, 64]) {
    for (const prefix of ['int', 'sint', 'sfixed', 'uint', 'fixed']) {
      const type = prefix + bits, signed = !['uint', 'fixed'].includes(prefix);
      const end = 1n << BigInt(bits - Number(signed)), min = signed ? -end : 0n, max = end - 1n;
      const contract = { type: 'PROTOBUF', content: 'syntax="proto3"; package p; message M { map<' + type + ', string> labels = 1; }' };
      const labels = { [min]: 'low', [max]: 'high' };
      const decoded = protobuf.parse(contract.content).root.lookupType('p.M').decode(encode(contract, { labels }));
      assert.deepEqual(Object.values(decoded.labels).sort(), ['high', 'low']);
      for (const bad of [{ [min]: 'low', [max + 1n]: 'private' }, { [max]: 'high', [min - 1n]: 'private' }, { 0: 'zero', '-0': 'private' }]) {
        assert.throws(() => encode(contract, { labels: bad }), (e) => e.expected && e.message.startsWith('labels[*] must have'));
      }
    }
  }
  const contract = { type: 'PROTOBUF', content: 'syntax="proto3"; package p; message M { map<string, string> labels = 1; }' };
  const labels = { false: 'off', true: 'on', '0042': 'id', '42': 'other' };
  assert.deepEqual(protobuf.parse(contract.content).root.lookupType('p.M').decode(encode(contract, { labels })).labels, labels);
  assert.deepEqual(JSON.parse(encode({ type: 'JSON', content: '{"type":"object"}' }, { labels })), { labels });
});

test('send-event rejects invalid Protobuf map keys from file and stdin before Kafka', (t) => {
  const w = workspace();
  t.after(w.remove);
  copyFileSync(join(SOURCE, 'platform/policy.yaml'), join(w.root, 'platform/policy.yaml'));
  w.edit('specs/proto/commerce/wms/v1/stock_adjusted.proto', 'int32 quantity_delta = 2;',
    'int32 quantity_delta = 2; map<uint32, string> labels = 6; map<bool, string> flags = 7;');
  const id = 'commerce.wms.stock-adjusted.v1', file = join(w.root, 'input.json');
  writeFileSync(file, '{"labels":{"0":"ok","4294967296":"private"}}');
  for (const [path, input, field] of [[file, undefined, 'labels'], ['-', '{"flags":{"secret":"private"}}', 'flags']]) {
    const result = capture(id, ['--data', path], input, w.root);
    assert.equal(result.status, 2, result.stderr);
    assert.ok(result.stderr.includes(field + '[*] must have'), result.stderr);
    assert.doesNotMatch(result.stderr + result.stdout, /private|secret|4294967296|^(ADMIN|SEND)/m);
  }
});

test('JSON event checks distinguish unsupported precision from schema violations', () => {
  const contract = (bound) => ({
    type: 'JSON',
    content: `{"type":"object","definitions":{"price":{"type":"number","maximum":${bound}}},` +
      '"properties":{"items":{"type":"array","items":{"$ref":"#/definitions/price"}}}}',
  });
  const raw = (number) => `{"items":[${number}]}`;
  const check = messageChecker(contract('10'));
  for (const token of ['10.0000000000000001', '1e-400', '9007199254740993', '1e400']) {
    const input = raw(token), { value, numbers } = parseEventData(input);
    assert.deepEqual(check(Buffer.from(input)), ['uses unsupported JSON number precision in the event body']);
    assert.throws(() => encode(contract('10'), value, numbers), /unsupported JSON number precision in the event body/);
  }
  for (const token of ['0.1', '-0', '10.0', '100e-1']) assert.deepEqual(check(Buffer.from(raw(token))), []);
  assert.match(check(Buffer.from(raw('11')))[0], /differs from the schema/);
  const unsupported = messageChecker(contract('10.0000000000000001'));
  assert.deepEqual(unsupported(Buffer.from('{"items":[10],"email":"a@example.com"}')), [
    'uses unsupported JSON number precision in the event schema',
    'a field that is not marked holds a value like an email address: email',
  ]);
});

test('send-event checks JSON precision before Kafka for both files and stdin', (t) => {
  const w = workspace(), id = 'commerce.member.registered.v1';
  t.after(() => w.remove());
  copyFileSync(join(SOURCE, 'platform/policy.yaml'), join(w.root, 'platform/policy.yaml'));
  const schema = join(w.root, 'specs/json-schema/member.registered.v1.schema.json');
  const file = join(w.root, 'input.json');
  for (const [bound, token, problem] of [
    ['1e16', '9007199254740993', 'body'],
    ['10.0000000000000001', '10', 'schema'],
    ['11', '1e1', null],
  ]) {
    writeFileSync(schema, `{"type":"object","properties":{"memberId":{"type":"string"},"qty":{"type":"number","exclusiveMaximum":${bound}}}}`);
    const input = `{"memberId":"sample","qty":${token}}`;
    writeFileSync(file, input);
    for (const path of [file, '-']) {
      const result = capture(id, ['--data', path], path === '-' ? input : undefined, w.root);
      if (problem) {
        assert.equal(result.status, 2, result.stderr);
        assert.ok(result.stderr.includes('unsupported JSON number precision in the event ' + problem), result.stderr);
        assert.doesNotMatch(result.stderr + result.stdout, /^(ADMIN|SEND)|sample|9007199254740993|10\.0000000000000001/m);
      } else {
        assert.equal(result.status, 0, result.stderr);
        const wire = Buffer.from('{"memberId":"sample","qty":10}').toString('hex');
        assert.deepEqual(result.stderr.match(/^(?:ADMIN|SEND .*)$/gm), ['ADMIN', 'SEND ' + wire]);
      }
    }
  }
});
