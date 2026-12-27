// 응답 본문 검사. OpenAPI 3.0에만 있는 표현을 쓴 스키마도 읽는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validate } from './tester.js';

const Item = { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] }, ref = { $ref: '#/components/schemas/Item' };
const check = (schema, body, openapi = '3.0.3') => validate({ openapi, components: { schemas: { Item } } }, schema, body);
const at = (x) => ({ type: 'object', properties: { x } });

test('nullable을 $ref, allOf, oneOf, enum과 함께 적어도 null과 값을 모두 검사한다', async () => {
  for (const x of [{ allOf: [ref], nullable: true }, { oneOf: [ref], nullable: true }, { ...ref, nullable: true }, { properties: Item.properties, required: ['a'], nullable: true }]) {
    assert.deepEqual([await check(at(x), { x: null }), await check(at(x), { x: { a: 'v' } })], [[], []], JSON.stringify(x));
    assert.equal((await check(at(x), { x: { a: 1 } }))[0], '/x/a: integer found, string expected');
    assert.equal((await check(at(x), { x: {} }))[0], "/x: required property 'a' not found");
  }
  assert.deepEqual([await check({ type: 'string', enum: ['A'], nullable: true }, null), await check({ type: 'string', nullable: true }, null), await check({ ...Item, nullable: false }, { a: 'v' })], [[], [], []]);
  assert.equal((await check({ type: 'string', enum: ['A'], nullable: true }, 'B')).length, 1);
  assert.deepEqual([await check({ allOf: [ref], nullable: true }, null), await check({ allOf: [ref], nullable: true }, { a: 'v' })], [[], []]);
});

test('writeOnly 필드는 응답에 없어도 된다', async () => {
  const schema = { type: 'object', properties: { id: { type: 'string' }, password: { type: 'string', writeOnly: true } }, required: ['id', 'password'] };
  assert.deepEqual(await check(schema, { id: '1' }), []);
  assert.deepEqual(await check(schema, {}), ["/: required property 'id' not found"]);
});

test('필드의 이름이 키워드와 같아도 그 필드의 스키마를 읽는다', async () => {
  const schema = { type: 'object', properties: { default: { type: 'integer', minimum: 1, exclusiveMinimum: true }, nullable: { type: 'boolean' } } };
  assert.deepEqual(await check(schema, { default: 2, nullable: true }), []);
  assert.equal((await check(schema, { default: 1 })).length, 1);
});

test('읽을 수 없는 스키마는 이유를 알린다', async () => {
  assert.match((await check({ type: 'string', pattern: '(' }, 'a'))[0], /^The response schema could not be compiled: .*regular expression/i);
});

test('정수는 형식의 범위도 검사한다. 범위를 넘으면 생성 코드가 읽지 못한다', async () => {
  const check32 = (body) => check({ type: 'integer', format: 'int32' }, body);
  assert.deepEqual([await check32(2 ** 31 - 1), await check({ type: 'integer', format: 'int64' }, 2 ** 40), await check({ type: 'number', format: 'float' }, 1.5), await check({ type: 'integer', format: 'int32', nullable: true }, null)], [[], [], [], []]);
  assert.deepEqual(await check32(2 ** 31), ['/: must match format "int32"']);
});
