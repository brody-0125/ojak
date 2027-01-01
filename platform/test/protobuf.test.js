// Protobuf의 판정을 protobufjs로 실제로 쓰고 읽은 결과와 대조하고, 필드만 남긴 본문이 같은 값을 읽는지 확인한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import protobuf from 'protobufjs';
import { canRead, protoSchema } from '../lib/compatibility/compat.js';
import { narrowEvent } from '../lib/contracts/fields.js';

const VALUES = { string: ['', '한글'], bool: [true, false], bytes: [Buffer.from([1, 255])], double: [1.5, -2e200], float: [1.5, -2], int32: [-5, 2 ** 31 - 1], int64: [-5, 2 ** 40], uint32: [3, 2 ** 32 - 1], uint64: [3, 2 ** 40], sint32: [-5, 9], sint64: [-5, 2 ** 40], fixed32: [3, 2 ** 32 - 1], sfixed32: [-3, 8], fixed64: [3, 2 ** 40], sfixed64: [-3, 2 ** 40], Kind: ['ONE', 'TWO'] };
const TYPES = Object.keys(VALUES);
const text = (type, label) => `syntax = "proto3"; package p; message M { ${label} ${type} a = 1; string last = 2; } enum Kind { ZERO = 0; ONE = 1; TWO = 2; }`;
const read = (written, reader, value) => reader.toObject(reader.decode(written.encode(written.fromObject(value)).finish()), { longs: Number, enums: String, bytes: String, defaults: true });
const message = (content) => protobuf.parse(content, { keepCase: true }).root.lookupType('p.M');

test('문제가 없다고 판정한 타입 변경은 직렬화한 값도 그대로 읽는다', () => {
  for (const label of ['', 'repeated']) for (const from of TYPES) for (const to of TYPES) {
    const [writer, reader] = [text(from, label), text(to, label)];
    if (canRead(protoSchema(writer), protoSchema(reader)).length) continue;
    for (const one of VALUES[from]) {
      const value = { a: label ? [one, one] : one, last: 'end' };
      assert.deepEqual(read(message(writer), message(reader), value), read(message(writer), message(writer), value), `${label} ${from}를 ${to}로 읽음`);
    }
  }
});

const WRITTEN = `syntax = "proto3";
package p;
/* 여러 줄 주석; { */
message M {
  message One { string id = 1; int32 used = 2; } // 한 줄에 적은 메시지
  enum Kind { ZERO = 0; A = 1; }
  One one = 1; string next = 2 [deprecated = true, json_name = "a;b}"]; // 같은 줄; 주석
  // 지울 필드의 주석
  map<string, One> labels = 3;
  oneof choice { string text = 4; Kind kind = 5; }
  repeated
    One many = 6;
  Other other = 7;
}
message Other { message One { string id = 1; } One one = 1; string note = 2; }
`;
const narrow = (...fields) => narrowEvent({ type: 'PROTOBUF', artifactId: 'p', content: WRITTEN }, fields);
const fieldsOf = (content, name) => protobuf.parse(content, { keepCase: true }).root.lookupType(name).fieldsArray.map((f) => f.name);

test('적은 필드만 남긴 본문은 한 줄에 적은 메시지, 주석, 옵션이 있어도 적은 필드를 모두 읽는다', () => {
  const made = narrow('one.used', 'kind', 'many[].id', 'other.one');
  assert.deepEqual(fieldsOf(made, 'p.M'), ['one', 'kind', 'many', 'other']);
  assert.deepEqual([fieldsOf(made, 'p.M.One'), fieldsOf(made, 'p.Other'), fieldsOf(made, 'p.Other.One')], [['id', 'used'], ['one'], ['id']]);
  assert.doesNotMatch(made, /지울 필드의 주석|같은 줄; 주석/);
  assert.match(made, /여러 줄 주석; \{/);
  assert.deepEqual(fieldsOf(narrow('next'), 'p.M'), ['next']);
  assert.deepEqual(fieldsOf(narrow('labels'), 'p.M'), ['labels']);
});

const SHARED = `syntax = "proto3";
package shared;
message Event { Envelope first = 1; Envelope second = 2; string unused = 3; }
message Envelope { Payload payload = 1; }
message Payload { string id = 1; string name = 2; string detail = 3; }
`;
const projectProto = (content, fields) => narrowEvent({ type: 'PROTOBUF', content }, fields);
const sharedType = (content, name) => protobuf.parse(content, { keepCase: true }).root.lookupType('shared.' + name);
for (const reverse of [false, true]) {
  test(`A complete shared nested message selection keeps all its fields (reverse=${reverse})`, () => {
    const fields = ['first.payload.id', 'second.payload'];
    const made = projectProto(SHARED, reverse ? fields.reverse() : fields);
    assert.deepEqual(fieldsOf(made, 'shared.Event'), ['first', 'second']);
    assert.deepEqual(fieldsOf(made, 'shared.Payload'), ['id', 'name', 'detail']);
    const value = { first: { payload: { id: '1' } }, second: { payload: { id: '2', name: 'two', detail: 'kept' } } };
    const writer = sharedType(SHARED, 'Event'), reader = sharedType(made, 'Event');
    assert.deepEqual(reader.toObject(reader.decode(writer.encode(writer.fromObject(value)).finish())), value);
    assert.deepEqual(reader.fieldsArray.map((f) => f.id), [1, 2]);
    assert.deepEqual(sharedType(made, 'Payload').fieldsArray.map((f) => f.id), [1, 2, 3]);
  });

  test(`Partial shared nested selections retain their union (reverse=${reverse})`, () => {
    const fields = ['first.payload.id', 'second.payload.name'];
    const made = projectProto(SHARED, reverse ? fields.reverse() : fields);
    assert.deepEqual(fieldsOf(made, 'shared.Payload'), ['id', 'name']);
    assert.deepEqual(fieldsOf(made, 'shared.Event'), ['first', 'second']);
  });

  test(`An invalid nested path is rejected even if its type is fully selected (reverse=${reverse})`, () => {
    const fields = ['first.payload.typo', 'second.payload'];
    assert.throws(() => projectProto(SHARED, reverse ? fields.reverse() : fields), /first\.payload\.typo/);
  });

  test(`Complete repeated nested messages retain all fields (reverse=${reverse})`, () => {
    const repeated = SHARED.replace('Payload payload', 'repeated Payload payload');
    const fields = ['first.payload[].id', 'second.payload'];
    const made = projectProto(repeated, reverse ? fields.reverse() : fields);
    assert.deepEqual(fieldsOf(made, 'shared.Payload'), ['id', 'name', 'detail']);
    assert.equal(sharedType(made, 'Envelope').fields.payload.repeated, true);
  });
}

test('Complete selections terminate on mutually recursive message types', () => {
  const recursive = `syntax = "proto3"; package shared;
    message Event { Node payload = 1; string unused = 2; }
    message Node { string name = 1; Link next = 2; }
    message Link { Node node = 1; int32 number = 2; }
  `;
  const made = projectProto(recursive, ['payload']);
  assert.deepEqual(fieldsOf(made, 'shared.Event'), ['payload']);
  assert.deepEqual(fieldsOf(made, 'shared.Node'), ['name', 'next']);
  assert.deepEqual(fieldsOf(made, 'shared.Link'), ['node', 'number']);
  const partial = projectProto(recursive, ['payload.next.node.name']);
  assert.deepEqual(fieldsOf(partial, 'shared.Link'), ['node']);
  assert.deepEqual(fieldsOf(partial, 'shared.Node'), ['name', 'next']);
  assert.throws(() => projectProto(recursive, ['payload.next.node.typo']), /payload\.next\.node\.typo/);
});

const CHOICES = `syntax = "proto3"; package shared;
message Event {
  string id = 1; // Keep the next declaration on its own line.
  oneof choice { /* } */ string label = 2 [json_name = "a;}"]; int32 code = 3; } oneof mode { bool active = 4; bytes tag = 5; }
  repeated Detail details = 6;
  Detail last = 7;
  message Detail { oneof value { string title = 1; int32 count = 2; } string id = 3; }
}`;

test('Selecting no members removes the oneof, not the following field or nested message', () => {
  const made = projectProto(CHOICES, ['id', 'active', 'details[].id']);
  const event = sharedType(made, 'Event'), detail = sharedType(made, 'Event.Detail');
  assert.deepEqual(event.oneofsArray.map((group) => group.name), ['mode']);
  assert.deepEqual(event.fieldsArray.map((field) => field.id), [1, 4, 6]);
  assert.deepEqual(detail.oneofsArray, []);
  assert.deepEqual(detail.fieldsArray.map((field) => field.id), [3]);
  assert.doesNotMatch(projectProto(CHOICES, ['id']), /oneof/);
});

test('A partial oneof keeps its options and combines selections across shared fields', () => {
  const made = projectProto(CHOICES, ['label', 'details[].count', 'last.title']);
  const event = sharedType(made, 'Event'), detail = sharedType(made, 'Event.Detail');
  assert.deepEqual(event.oneofs.choice.oneof, ['label']);
  assert.equal(event.fields.label.id, 2);
  assert.equal(event.fields.label.options.json_name, 'a;}');
  assert.deepEqual(detail.oneofs.value.oneof, ['title', 'count']);
  assert.throws(() => projectProto(CHOICES, ['last.typo']), /last\.typo/);
  assert.equal(projectProto(CHOICES, 'all'), CHOICES);
});
