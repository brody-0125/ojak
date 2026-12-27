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
