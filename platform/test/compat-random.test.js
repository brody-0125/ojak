// 무작위로 만든 스키마 짝에서 호환성 판정을 JSON Schema 검사기(ajv)의 결과와 대조한다.
// 문제가 없다고 판정했으면 보내는 쪽 스키마로 만든 값이 받는 쪽 스키마의 검사를 통과해야 한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import Ajv from 'ajv';
import { canRead, resolve } from '../lib/compatibility/compat.js';

const PAIRS = 1500, VALUES = 40;
/** 같은 시드는 같은 짝을 만든다. 실패하면 메시지의 스키마로 재현한다. */
function random(seed) {
  let state = seed;
  const next = () => { state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff; return state / 0x80000000; };
  const int = (least, most) => least + Math.floor(next() * (most - least + 1));
  return { chance: (rate) => next() < rate, int, pick: (list) => list[int(0, list.length - 1)] };
}

const FIELDS = ['a', 'b', 'c'];
/** strict가 아니면 값의 조건(길이, 범위)을 넣지 않는다. 응답을 읽는 코드는 조건을 검사하지 않아 판정에도 넣지 않기 때문이다. */
const generator = ({ chance, int, pick }, strict) => {
  const scalar = () => ({
    text: () => (strict ? { type: 'string', minLength: int(0, 2), maxLength: int(2, 4) } : { type: 'string' }),
    number: () => ({ type: pick(['integer', 'number']), ...(strict && { minimum: int(-3, 2), maximum: int(3, 6) }) }),
    flag: () => ({ type: 'boolean' }), choice: () => ({ type: 'string', enum: ['x', 'y', 'z'].slice(0, int(1, 3)) }), fixed: () => ({ enum: ['x'] }),
  })[pick(['text', 'number', 'flag', 'choice', 'fixed'])]();
  const kind = (name, value) => ({ type: 'object', properties: { kind: { type: 'string', enum: [name] }, [value]: scalar(), ...(chance(0.2) && { note: { type: 'string' } }) }, required: ['kind', value] });
  const schema = (depth = 0) => {
    const roll = int(1, 10);
    if (depth > 2 || roll <= 4) { const made = scalar(); return !made.enum && chance(0.15) ? { ...made, type: [made.type, 'null'] } : made; }
    if (roll === 6 && chance(0.4)) return { oneOf: [{ type: ['string', 'null'] }, { type: 'boolean' }, ...(chance(0.5) ? [{ type: 'null' }] : [])] };
    if (roll === 9) return { type: 'array', items: schema(depth + 1), ...(strict && { maxItems: int(1, 3) }) };
    if (roll === 10) return { oneOf: [kind('m', 'v'), kind('n', 'w')] };
    // 두 조각이 서로 다른 필드를 적는다. 바꾼 뒤에는 같은 필드를 양쪽에 적을 수도 있다.
    if (roll === 8) return { allOf: [fields(['a', 'd'], depth), chance(0.4) ? { oneOf: [kind('m', 'v'), kind('n', 'w')] } : fields(['b', 'c'], depth)] };
    if (roll === 7) return { type: 'object', additionalProperties: schema(depth + 1) };
    return fields(FIELDS, depth);
  };
  const fields = (names, depth) => {
    const properties = Object.fromEntries(names.filter(() => chance(0.7)).map((name) => [name, schema(depth + 1)]));
    return { type: 'object', properties, required: Object.keys(properties).filter(() => chance(0.6)), ...(chance(0.1) && { additionalProperties: scalar() }) };
  };
  const inside = (node) => (node && typeof node === 'object' ? [...(node.type || node.oneOf ? [node] : []), ...Object.values(node).flatMap(inside)] : []);
  const changed = (before) => {
    const after = structuredClone(before), node = pick(inside(after)), name = pick(FIELDS);
    if (!node.properties && !node.oneOf && chance(0.7)) {
      if (node.enum) node.enum = [...node.enum, 'w'];
      else if (node.maximum !== undefined) node.maximum += int(-1, 3);
      else if (node.maxLength !== undefined) node.maxLength += int(0, 2);
      else node.type = [...new Set([node.type, 'null'].flat())];
    } else if (!node.properties || chance(0.3)) { const other = schema(2); for (const key of Object.keys(node)) delete node[key]; Object.assign(node, other); }
    else if (node.properties[name] && chance(0.5)) { delete node.properties[name]; node.required = node.required.filter((x) => x !== name); }
    else { node.properties[name] = schema(2); node.required = [...new Set([...node.required, ...(chance(0.5) ? [name] : [])])]; }
    return after;
  };
  const value = (node) => {
    if (node.oneOf) return value(pick(node.oneOf));
    if (node.allOf) return Object.assign({}, ...node.allOf.map(value));
    if (node.enum) return pick(node.enum);
    const type = pick([node.type].flat());
    if (type === 'object' && !node.properties) return Object.fromEntries(['p', 'q'].filter(() => chance(0.5)).map((key) => [key, value(node.additionalProperties)]));
    if (type === 'array') return Array.from({ length: int(0, node.maxItems ?? 2) }, () => value(node.items));
    if (type === 'object') return Object.fromEntries(Object.entries(node.properties).filter(([name]) => node.required.includes(name) || chance(0.6)).map(([name, inner]) => [name, value(inner)]));
    return { null: () => null, boolean: () => chance(0.5), string: () => 'p'.repeat(int(node.minLength ?? 0, node.maxLength ?? 6)), integer: () => int(node.minimum ?? -9, node.maximum ?? 9), number: () => (chance(0.3) ? node.maximum ?? 9 : int((node.minimum ?? -9) * 2, (node.maximum ?? 9) * 2) / 2) }[type]();
  };
  const root = () => ({ type: 'object', properties: Object.fromEntries(FIELDS.map((name) => [name, schema(1)])), required: FIELDS.slice(0, int(0, 3)) });
  return { root, changed, value };
};

for (const [strict, name] of [[true, '요청'], [false, '응답과 이벤트']]) {
  test(`${name}: 문제가 없다고 판정한 짝은 만든 값도 모두 통과한다`, () => {
    const make = generator(random(strict ? 7 : 11), strict), counts = { none: 0, some: 0 };
    for (let i = 0; i < PAIRS; i++) {
      const writer = make.root(), same = canRead(resolve(writer, writer), resolve(structuredClone(writer), writer), '', [], strict);
      assert.deepEqual(same, [], `바뀌지 않은 스키마에 문제가 있다고 한다: ${JSON.stringify(writer)}`);
      const reader = make.changed(writer), problems = canRead(resolve(writer, writer), resolve(reader, reader), '', [], strict);
      if (problems.length) { counts.some++; continue; }
      counts.none++;
      // 여러 종류에 맞는 값도 읽을 수 있으므로 oneOf를 anyOf로 바꿔 검사한다.
      const checker = (schema) => new Ajv({ strict: false }).compile(JSON.parse(JSON.stringify(schema).replaceAll('"oneOf"', '"anyOf"'))), accepts = checker(reader);
      // allOf의 한 조각에 적은 additionalProperties 때문에, 만든 값이 보내는 쪽 스키마에도 맞지 않으면 세지 않는다.
      let own;
      for (let n = 0; n < VALUES; n++) { const sent = make.value(writer); assert.ok(accepts(sent) || !(own ??= checker(writer))(sent), `${JSON.stringify(writer)}\n${JSON.stringify(reader)}\n${JSON.stringify(sent)}: ${accepts.errors?.[0].message}`); }
    }
    // 한쪽 판정만 나오면 대조한 것이 없다.
    assert.ok(counts.none > PAIRS / 5 && counts.some > PAIRS / 5, JSON.stringify(counts));
  });
}

test('이름이 없는 종류에 선택 필드를 더하거나 지우면 주의만 준다', () => {
  const kind = (more) => ({ oneOf: [{ type: 'object', properties: { card: { type: 'string' }, ...more }, required: ['card'] }, { type: 'object', properties: { bank: { type: 'string' } }, required: ['bank'] }] });
  assert.deepEqual(canRead(kind(), kind({ memo: { type: 'string' } }), '', [], true).map((p) => [p.level, p.path]), [['warn', 'memo']]);
  assert.deepEqual(canRead(kind({ memo: { type: 'string' } }), kind(), '', [], true).map((p) => [p.level, p.path]), [['warn', 'memo']]);
  assert.deepEqual(canRead(kind(), { oneOf: [kind().oneOf[1], { type: 'object', properties: { point: { type: 'string' } }, required: ['point'] }] }, '', [], true).map((p) => p.level), ['block']);
});
test('같은 뜻을 다르게 적은 스키마는 서로 읽을 수 있다', () => {
  const TEXT = { type: 'string' }, INT = { type: 'integer' }, NULL = { type: 'null' }, A = { type: 'object', properties: { a: TEXT }, required: ['a'] };
  const SAME = [
    [{ type: 'string', enum: ['x'] }, { const: 'x' }, { enum: ['x'] }], [{ type: 'integer', enum: [1, 2] }, { enum: [1, 2] }],
    [{ type: ['string', 'null'] }, { oneOf: [TEXT, NULL] }, { ...TEXT, nullable: true }], [{ type: ['string', 'integer', 'null'] }, { oneOf: [TEXT, INT, NULL] }, { anyOf: [{ type: ['string', 'null'] }, INT] }, { anyOf: [{ ...TEXT, nullable: true }, INT, NULL] }],
    [{ anyOf: [A, NULL] }, { allOf: [A], nullable: true }, { ...A, type: ['object', 'null'] }], [{ type: ['string', 'integer'] }, { oneOf: [TEXT, INT] }],
  ];
  for (const forms of SAME) for (const w of forms) for (const r of forms) for (const strict of [true, false]) assert.deepEqual(canRead(w, r, '', [], strict), [], `${JSON.stringify(w)} -> ${JSON.stringify(r)}`);
  const either = (type) => ({ oneOf: [{ type }, INT] });
  assert.deepEqual(canRead(either(['string', 'null']), either('string'), 'f').map((p) => p.message), ['the value can be null but the reader does not accept null']);
});
test('읽는 쪽이 그 밖의 필드의 타입을 적었으면 새 필드도 그 타입이어야 한다', () => {
  const o = (properties, more) => ({ type: 'object', properties, ...more }), TEXT = { type: 'string' }, open = o({ a: TEXT }, { additionalProperties: { type: 'integer' } });
  const problems = (w, r, strict = false) => canRead(w, r, '', [], strict).map((p) => `${p.level} ${p.path}`);
  assert.deepEqual(problems(o({ a: TEXT, b: TEXT }, { additionalProperties: { type: 'integer' } }), open), ['block b']);
  assert.deepEqual(problems(o({ a: TEXT, b: { type: 'integer' } }, { additionalProperties: { type: 'integer' } }), open), []);
  // 요청을 보내는 코드는 정한 필드만 보내므로, 서버가 그 밖의 필드를 정해도 문제가 없다.
  assert.deepEqual([problems(o({ a: TEXT }), open, true), problems(o({ a: TEXT }), open)], [[], ['block {}']]);
});
test('oneOf 안의 정수가 int32를 넘을 수 있으면 확인하라고 알린다', () => {
  const kinds = (id) => ({ oneOf: [{ type: 'object', properties: { id }, required: ['id'] }, { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] }] });
  assert.deepEqual(canRead(kinds({ type: 'integer' }), kinds({ type: 'integer', format: 'int32' })).map((p) => [p.level, p.path]), [['warn', 'id']]);
});
