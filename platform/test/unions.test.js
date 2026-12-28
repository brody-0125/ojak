// oneOf, anyOf, discriminator로 적은 스키마를 생성 코드, 예시, 영향 확인이 같은 뜻으로 읽는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apiChanges, responseSchema, typeChanges } from '../lib/compatibility/compat.js';
import { narrowOpenapi } from '../lib/contracts/fields.js';
import { sampleOf } from '../lib/sample.js';
import { subset } from '../lib/generation/codegen.js';
import { forLanguage } from '../lib/contracts/shapes.js';
import { branches, unions } from '../lib/contracts/unions.js';

const S = { type: 'string' }, INT = { type: 'integer' }, ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const obj = (properties, more = {}) => ({ type: 'object', required: Object.keys(properties), properties, ...more });
const oneOf = (names, propertyName, mapping) => ({ oneOf: names.map(ref), ...(propertyName && { discriminator: { propertyName, ...(mapping && { mapping }) } }) });
const MAPPING = { CARD: ref('Card').$ref, POINT: ref('Point').$ref };
/** Spring에서 흔한, 부모에 discriminator를 적고 자식이 allOf로 잇는 모양 */
const family = (mapping = MAPPING, card = { number: S }) => ({
  Payment: obj({ method: S }, { discriminator: { propertyName: 'method', mapping } }),
  Card: { allOf: [ref('Payment'), obj(card)] }, Point: { allOf: [ref('Payment'), obj({ used: INT })] }, Bank: { allOf: [ref('Payment'), obj({ account: S })] },
});
const PETS = { Pet: oneOf(['Dog', 'Cat'], 'kind'), Dog: obj({ kind: { type: 'string', enum: ['dog'] }, bark: S }), Cat: obj({ kind: { type: 'string', enum: ['cat'] }, lives: INT }) };
const doc = (schemas, schema) => ({ openapi: '3.0.3', info: { title: 'x', version: '1' }, paths: { '/x': { post: { operationId: 'x', requestBody: { required: true, content: { 'application/json': { schema } } }, responses: { 200: { description: 'ok', content: { 'application/json': { schema } } } } } } }, components: { schemas } });
const result = (d) => d.paths['/x'].post.responses[200].content['application/json'].schema;

test('discriminator의 값은 mapping, 하나로 정한 enum, 스키마 이름 순서로 정한다', () => {
  const values = (schemas, name) => branches(doc(schemas, {}), schemas[name], ref(name).$ref).map(([value, to]) => `${value}=${to.split('/').pop()}`);
  assert.deepEqual(values(PETS, 'Pet'), ['dog=Dog', 'cat=Cat']);
  assert.deepEqual(values(family(), 'Payment'), ['CARD=Card', 'POINT=Point', 'Bank=Bank']);
  assert.deepEqual(values(family({ C: 'Card' }), 'Payment'), ['C=Card', 'Point=Point', 'Bank=Bank']);
});
test('예시는 discriminator의 값과 그 값이 고르는 스키마가 맞는다', () => {
  const sample = (schemas, schema) => sampleOf(doc(schemas, {}), schema);
  assert.deepEqual(sample(family(), ref('Payment')), { method: 'CARD', number: 'example' });
  assert.deepEqual(sample(family(), ref('Point')), { method: 'POINT', used: 1 });
  assert.deepEqual(sample(family(), oneOf(['Point', 'Card'], 'method', MAPPING)), { method: 'POINT', used: 1 });
  assert.deepEqual(sample(PETS, ref('Pet')), { kind: 'dog', bark: 'example' });
  assert.deepEqual(sample({ ...family(), Card: { allOf: [ref('Payment'), { type: 'object', properties: { next: ref('Payment') } }] } }, ref('Payment')), { method: 'CARD', next: { method: 'POINT', used: 1 } });
});
test('부모만 가리키는 응답에서도 자식 스키마를 생성기에 넘긴다', () => assert.deepEqual(Object.keys(subset(doc({ ...family(), Unused: S }, ref('Payment')), ['x'], {}).components.schemas), ['Payment', 'Card', 'Point', 'Bank']));
test('Kotlin과 Java: discriminator가 있으면 부모와 자식으로, 없으면 어느 쪽이든 읽는 객체 하나로 만든다', () => {
  for (const language of ['kotlin', 'java']) {
    const pets = forLanguage(doc(PETS, ref('Pet')), language).components.schemas;
    assert.deepEqual(pets.Pet, { type: 'object', required: ['kind'], properties: { kind: S }, discriminator: { propertyName: 'kind', mapping: { dog: ref('Dog').$ref, cat: ref('Cat').$ref } } });
    assert.deepEqual(pets.Dog, { allOf: [ref('Pet'), obj({ bark: S })] });
    // 이미 같은 부모를 가진 스키마의 oneOf는 그 부모로 읽는다.
    for (const kind of ['method', undefined]) assert.deepEqual(result(forLanguage(doc(family(), oneOf(['Card', 'Point'], kind, kind && MAPPING)), language)), { allOf: [ref('Payment')] });
    const plain = forLanguage(doc({ A: obj({ id: S, a: S }), B: obj({ id: INT, b: INT }) }, { ...oneOf(['A', 'B']), description: '둘 중 하나' }), language);
    assert.deepEqual(result(plain), { description: '둘 중 하나', type: 'object', required: ['id'], properties: { id: {}, a: S, b: INT } });
    assert.deepEqual(result(forLanguage(doc({}, { oneOf: [S, INT, { type: 'null' }] }), language)), { nullable: true });
    const inline = forLanguage(doc({ Dog: PETS.Dog, Cat: PETS.Cat }, { type: 'array', items: oneOf(['Dog', 'Cat'], 'kind') }), language);
    assert.deepEqual([result(inline).items, Object.keys(inline.components.schemas)], [{ allOf: [ref('DogOrCat')] }, ['Dog', 'Cat', 'DogOrCat']]);
  }
});
test('Go: 자식은 부모의 필드를 모두 가지고, 부모는 자식 가운데 하나다', () => {
  const { Payment, Card, PaymentBase } = forLanguage(doc(family(), ref('Payment')), 'go').components.schemas;
  assert.deepEqual(Payment.oneOf, ['Card', 'Point', 'Bank'].map(ref));
  assert.deepEqual([Card.allOf[0], PaymentBase], [ref('PaymentBase'), obj({ method: S })]);
});
test('Rust: anyOf는 맞는 것을 찾는 enum이 되고, null만 더한 것은 그대로 둔다', () => {
  const schemas = { A: obj({ a: S }), B: obj({ b: S }) };
  assert.deepEqual(result(forLanguage(doc(schemas, { anyOf: [ref('A'), ref('B')] }), 'rust')), { oneOf: [ref('A'), ref('B')] });
  assert.deepEqual(result(forLanguage(doc(schemas, { anyOf: [ref('A'), { type: 'null' }] }), 'rust')), { anyOf: [ref('A'), { type: 'null' }] });
});
test('종류를 나누지 않은 스펙은 바꾸지 않는다', () => { const same = doc({ A: obj({ a: S }) }, ref('A')); for (const language of ['kotlin', 'go', 'rust', 'typescript']) assert.deepEqual(forLanguage(same, language), same); });
test('필드를 고르면 discriminator를 남기지 않는다', () => assert.deepEqual(narrowOpenapi(doc(family(), ref('Payment')), { x: ['method'] }).components.schemas.XResult, obj({ method: S })));
test('영향 확인: discriminator의 값과 자식의 필드가 바뀌면 알린다', () => {
  const contract = (schemas, schema) => ({ type: 'OPENAPI', artifactId: 'x-openapi', content: JSON.stringify(doc(schemas, schema)) });
  const changes = (after, before) => apiChanges(contract(...after), contract(...before)).map((p) => `${p.level} ${p.path}: ${p.message}`);
  const payment = ref('Payment'), both = (mapping) => oneOf(['Card', 'Point'], 'method', mapping), RENAMED = { C: MAPPING.CARD, POINT: MAPPING.POINT };
  assert.deepEqual(changes([family(), payment], [family(), payment]), []);
  assert.deepEqual(changes([family(RENAMED), payment], [family(), payment]), ['block x request.method: unknown value: CARD', 'block x response.method: unknown value: C']);
  assert.deepEqual(changes([family(RENAMED), both(RENAMED)], [family(), both(MAPPING)]), ['block x request.method: unknown value: CARD', 'block x response.method: unknown value: C']);
  assert.deepEqual(changes([family(MAPPING, { number: INT }), payment], [family(), payment]), ['block x request.number: type string is read as integer', 'block x response.number: type integer is read as string']);
  assert.deepEqual(typeChanges(contract(family(MAPPING, { number: INT }), payment), contract(family(), payment)).map((t) => t.path), ['x request.number', 'x response.number']);
  // 모양이 이미 있는 종류와 같아도, 받는 쪽은 discriminator의 값을 몰라 읽지 못한다.
  const alike = { ...PETS, Puppy: obj({ kind: { type: 'string', enum: ['puppy'] }, bark: S }), Hound: PETS.Dog }, wide = { Pet: oneOf(['A', 'B'], 'kind'), A: obj({ kind: S, a: S }), B: obj({ kind: S, b: S }), C: obj({ kind: S, a: S, c: S }) };
  // Adding an overlapping referenced request alternative needs confirmation;
  // the existing response-side discriminator block remains unchanged.
  assert.deepEqual(changes([{ ...wide, Pet: oneOf(['A', 'B', 'C'], 'kind') }, ref('Pet')], [wide, ref('Pet')]), ['warn x request: oneOf exclusivity could not be established. Check that every previously accepted request matches exactly one branch', 'block x response: unknown variant: C']);
  const mapped = (names, mapping) => oneOf(names, 'kind', mapping), DOG = { dog: ref('Dog').$ref, cat: ref('Cat').$ref };
  assert.deepEqual(changes([alike, mapped(['Hound', 'Cat'], { ...DOG, dog: ref('Hound').$ref })], [alike, mapped(['Dog', 'Cat'], DOG)]), []);
  assert.ok(!JSON.stringify(responseSchema(contract(family(), payment), 'x')).includes('kinds'));
});
test('readOnly 필드는 요청에서, writeOnly 필드는 응답에서 필수가 아니다', () => {
  const RO = { ...INT, readOnly: true }, WO = { ...S, writeOnly: true }, schemas = {
    User: obj({ id: RO, password: WO, name: S }), Reply: obj({ id: RO, secret: WO }), Base: obj({ at: RO, name: S }),
    Extended: { allOf: [ref('Base'), { ...obj({ note: S }), required: ['note', 'at'] }] }, Tree: obj({ id: RO, children: { type: 'array', items: ref('Tree') } }),
  };
  const d = doc(schemas, { type: 'object', properties: { user: ref('User'), extended: ref('Extended'), tree: ref('Tree') } });
  d.paths['/y'] = { get: { operationId: 'y', responses: { 200: { description: '', content: { 'application/json': { schema: ref('Reply') } } } } } };
  const shaped = forLanguage(d, 'go').components.schemas, required = (name) => shaped[name].required;
  assert.deepEqual([required('User'), required('Reply'), required('Base'), shaped.Extended.allOf?.[1].required ?? required('Extended'), required('Tree')], [['name'], ['id'], ['name'], ['note'], ['children']]);
  assert.deepEqual(d.components.schemas.User.required, ['id', 'password', 'name']);
});
test('allOf의 한 조각에 additionalProperties: false를 더하면 다른 조각의 필드를 보내지 못한다', () => {
  const both = (more) => doc({ A: obj({ a: S }, more), B: { allOf: [ref('A'), obj({ b: S })] } }, ref('B')), contract = (d) => ({ type: 'OPENAPI', content: JSON.stringify(d) }), closed = { additionalProperties: false };
  assert.deepEqual(apiChanges(contract(both(closed)), contract(both())).map((p) => `${p.level} ${p.path}`), ['block x request.b']);
  assert.deepEqual([apiChanges(contract(both(closed)), contract(both(closed))), apiChanges(contract(both()), contract(both(closed)))], [[], []]);
});

const shapedAs = (language, schemas) => unions({ paths: {}, components: { schemas: { Card: obj({ kind: S, number: S }), Point: obj({ kind: S, used: INT }), ...schemas } } }, language).components.schemas;
test('oneOf와 나란히 적은 필드를 Go, Rust, TypeScript에서도 갈래마다 넣는다', () => {
  for (const language of ['go', 'rust', 'typescript']) {
    const made = shapedAs(language, { Pay: { ...obj({ id: S }), oneOf: [ref('Card'), ref('Point')], discriminator: { propertyName: 'kind', mapping: { card: ref('Card').$ref } } }, Other: { ...obj({ id: S }), oneOf: [ref('Card'), obj({ memo: S })] } });
    assert.deepEqual(made.Pay, { type: 'object', oneOf: [ref('CardWithCommon'), ref('PointWithCommon')], discriminator: { propertyName: 'kind', mapping: { card: ref('CardWithCommon').$ref, Point: ref('PointWithCommon').$ref } } }, language);
    // 같은 필드를 더한 갈래는 한 번만 만들고, 원래 스키마는 그대로 둔다.
    assert.deepEqual([made.Other.oneOf, made.CardWithCommon, made.Card], [[ref('CardWithCommon'), obj({ id: S, memo: S })], obj({ id: S, kind: S, number: S }), obj({ kind: S, number: S })], language);
  }
});
test('갈래에 이미 있는 필드만 나란히 적었으면 갈래를 바꾸지 않는다', () => {
  const made = shapedAs('go', { Pay: { ...obj({ kind: S }), oneOf: [ref('Card'), ref('Point')] } });
  assert.deepEqual([made.Pay.oneOf, Object.keys(made)], [[ref('Card'), ref('Point')], ['Card', 'Point', 'Pay']]);
});
test('allOf로 공통 필드와 oneOf를 함께 적은 것도 갈래마다 공통 필드를 넣는다', () => {
  for (const language of ['go', 'rust', 'typescript']) {
    const made = shapedAs(language, { Base: obj({ id: S }), Any: { oneOf: [ref('Card'), ref('Point')] }, Pay: { description: '결제', allOf: [ref('Base'), ref('Any')] } });
    assert.deepEqual(made.Pay, { description: '결제', type: 'object', oneOf: [ref('CardWithCommon'), ref('PointWithCommon')] }, language);
    assert.deepEqual(made.PointWithCommon, obj({ id: S, kind: S, used: INT }), language);
  }
  // 갈래가 부모를 allOf로 잇는 스펙은 그대로 둔다.
  const family = { Pet: { oneOf: [ref('Cat')] }, Cat: { allOf: [ref('Pet'), obj({ name: S })] } };
  assert.deepEqual(shapedAs('typescript', family).Cat, family.Cat);
});
test('필수 필드만 다르게 적은 oneOf는 모든 언어에서 객체 하나로 읽는다', () => {
  const either = { ...obj({ id: S, email: S, phone: S }, { required: ['id'] }) };
  for (const language of ['go', 'rust', 'typescript', 'kotlin', 'java', undefined]) for (const key of ['oneOf', 'anyOf']) assert.deepEqual(shapedAs(language, { To: { ...either, [key]: [{ required: ['email'] }, { required: ['phone'] }] } }).To, either, language);
});
test('TypeScript: anyOf는 어느 갈래에나 있는 필드만 필수로 둔다', () => {
  const made = shapedAs('typescript', { Pay: { anyOf: [ref('Card'), ref('Point')] }, Text: { anyOf: [S, INT] }, Row: obj({ pay: { anyOf: [ref('Card'), ref('Point'), { type: 'null' }] } }) });
  const whole = obj({ kind: S, number: S, used: INT }, { required: ['kind'] });
  assert.deepEqual([made.Pay, made.Text, made.Row.properties.pay], [whole, { oneOf: [S, INT] }, { ...whole, nullable: true }]);
});
test('Kotlin과 Java: discriminator와 함께 적은 공통 필드를 하위 타입마다 넣는다', () => {
  const mapping = { card: ref('Card').$ref, point: ref('Point').$ref }, kinds = { oneOf: [ref('Card'), ref('Point')], discriminator: { propertyName: 'kind', mapping } };
  for (const language of ['kotlin', 'java']) for (const pay of [{ ...obj({ at: S }), ...kinds }, { allOf: [obj({ at: S }), kinds] }]) {
    const made = shapedAs(language, { Pay: pay });
    assert.deepEqual([made.Pay.discriminator.mapping, made.CardWithCommon.allOf[1]], [{ card: ref('CardWithCommon').$ref, point: ref('PointWithCommon').$ref }, obj({ at: S, number: S })], language);
    assert.deepEqual(made.Card, obj({ kind: S, number: S }), language);
  }
});
test('한 스키마에 서로 다른 공통 필드를 더하면 번호를 붙인다. 밑줄로 끝나는 이름은 Rust가 읽지 못한다', () => {
  const made = shapedAs('rust', { A: { ...obj({ id: S }), oneOf: [ref('Card'), ref('Point')] }, B: { ...obj({ no: S }), oneOf: [ref('Card'), ref('Point')] } });
  assert.deepEqual(made.B.oneOf, [ref('CardWithCommon2'), ref('PointWithCommon2')]);
});
test('Kotlin과 Java: 다른 곳에서 하위 타입으로 쓰는 갈래에 공통 필드를 더한 anyOf는 공통 필드가 있는 객체로 읽는다', () => {
  for (const language of ['kotlin', 'java']) {
    const { Mine, Pet } = shapedAs(language, { ...PETS, Mine: { ...obj({ owner: S }), anyOf: [ref('Dog'), ref('Cat')] } });
    assert.deepEqual([Object.keys(Mine.properties).sort(), Mine.required.sort(), Pet.discriminator.propertyName], [['bark', 'kind', 'lives', 'owner'], ['kind', 'owner'], 'kind'], language);
  }
});
