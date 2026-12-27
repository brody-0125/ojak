import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { parse } from 'yaml';
import { workspace } from './support.js';
import { checkGenerated, declare, declareAndGenerate, declareFields, generate, subset } from '../lib/generation/codegen.js';
import { declared, keep, leaves, narrowEvent, narrowOpenapi, remaining } from '../lib/contracts/fields.js';

let w;
before(() => { w = workspace(); });
after(() => w.remove());
const doc = () => w.catalog().docs.get('catalog-openapi'), event = (id) => w.catalog().byId.get(id);
const config = (name) => parse(readFileSync(`${w.root}/services/${name}/ojak.yaml`, 'utf8'));

test('목록이나 all만 받고, 빼는 문법은 받지 않는다', () => {
  assert.equal(declared(undefined, 'x'), undefined);
  assert.equal(declared('all', 'x'), 'all');
  assert.deepEqual(declared(['name', 'name', 'skus[].price'], 'x'), ['name', 'skus[].price']);
  assert.deepEqual(declared(['상태', '주소.우편번호', '@type', '주문 번호', '목록[].이름'], 'x').length, 5);
  for (const wrong of ['name', [], ['-name'], ['!name'], ['a..b'], ['a.'], [' a'], ['a.-b'], { except: ['name'] }]) assert.throws(() => declared(wrong, 'x'), /a list of the used fields|cannot read the field/);
});

test('REST 응답에서 적은 필드만 남기고, 요청과 다른 API의 타입은 그대로 둔다', () => {
  const { paths, components: { schemas } } = subset(doc(), ['getProduct', 'updateProduct'], { getProduct: ['name', 'skus[].price'], updateProduct: 'all' });
  assert.equal(paths['/products/{productId}'].get.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/GetProductResult');
  assert.deepEqual(Object.keys(schemas.GetProductResult.properties), ['name', 'skus']);
  assert.deepEqual(Object.keys(schemas.GetProductSku.properties), ['price']);
  assert.ok(Object.keys(schemas.Product.properties).length > 2);
});

test('없는 필드, []를 빠뜨린 배열, 본문이 없는 응답은 이유를 알려 준다', () => {
  const narrow = (fields) => narrowOpenapi(doc(), { getProduct: fields });
  assert.throws(() => narrow(['price']), /not in the spec: price\. It is inside another field: skus\[\]\.price\. Available fields: /);
  assert.throws(() => narrow(['nme']), /not in the spec: nme\. Did you mean name\? Available fields: .*name/);
  assert.throws(() => narrow(['skus.price']), /Write array fields with \[\]/);
  assert.throws(() => narrow(['name.first']), /name has no sub-fields/);
  assert.throws(() => narrowOpenapi(w.catalog().docs.get('point-openapi'), { releasePointHold: ['holdId'] }), /has no body/);
});

test('JSON과 Protobuf 이벤트에서도 적은 필드만 남긴다. Protobuf의 필드 번호는 그대로다', () => {
  const json = JSON.parse(narrowEvent(event('commerce.order.confirmed.v1'), ['orderId', 'lines[].skuId']));
  assert.deepEqual([Object.keys(json.properties), json.required, Object.keys(json.properties.lines.items.properties)], [['orderId', 'lines'], ['orderId', 'lines'], ['skuId']]);
  const proto = narrowEvent(event('commerce.wms.outbound-shipped.v1'), ['order_id', 'packages[].tracking_number']);
  assert.match(proto, /string order_id = 2;[\s\S]*repeated Package packages = 4;[\s\S]*string tracking_number = 2;/);
  assert.doesNotMatch(proto, /warehouse_id|package_id|sku_id/);
  assert.throws(() => narrowEvent(event('commerce.wms.outbound-shipped.v1'), ['orderId']), /not in the spec: orderId/);
  // 안쪽에만 있는 이름은 경로를 알려 준다. Protobuf의 이름은 생성 코드에서 부르는 이름으로 적어도 찾는다.
  assert.throws(() => narrowEvent(event('commerce.wms.outbound-shipped.v1'), ['trackingNumber']), /not in the spec: trackingNumber\. It is inside another field: packages\[\]\.tracking_number\. /);
  assert.throws(() => narrowEvent(event('commerce.order.confirmed.v1'), ['quantity']), /not in the spec: quantity\. It is inside another field: lines\[\]\.quantity\. /);
});

test('ojak fields --except는 나머지 필드를 목록으로 풀어 적는다', () => {
  const schema = { type: 'object', properties: { a: { type: 'string' }, b: { type: 'object', properties: { c: {}, d: {} } }, e: { type: 'array', items: { type: 'object', properties: { f: {} } } } } };
  assert.deepEqual(leaves(schema), ['a', 'b.c', 'b.d', 'e[].f']);
  assert.deepEqual(remaining(schema, ['b.c']), ['a', 'b.d', 'e[].f']);
  assert.deepEqual(remaining(schema, ['b', 'e']), ['a']);
  assert.throws(() => remaining(schema, ['z']), /field is not in the spec/);
});

test('ojak.yaml의 필드를 고치면 주석은 남고, 다시 만들기 전에는 ojak check가 막는다', async () => {
  await generate(w.catalog(), [w.catalog().project('display')], { source: 'local' });
  declareFields(w.catalog(), 'display', 'catalog-openapi', 'getProduct', ['productId', 'skus[].price']);
  assert.deepEqual(config('display').uses.catalog.apis.getProduct, ['productId', 'skus[].price']);
  assert.match(readFileSync(`${w.root}/services/display/ojak.yaml`, 'utf8'), /# Kept separate so that the api layer/);
  assert.match((await checkGenerated(w.catalog(), w.catalog().project('display'))).problems.join(), /used fields/);
  await generate(w.catalog(), [w.catalog().project('display')], { source: 'local' });
  assert.deepEqual((await checkGenerated(w.catalog(), w.catalog().project('display'))).problems, []);
  assert.throws(() => declareFields(w.catalog(), 'display', 'catalog-openapi', 'updateProduct', ['name']), /does not use it/);
});

test('연동을 추가하다 실패하면 ojak.yaml을 그대로 둔다', async () => {
  const path = `${w.root}/services/display/ojak.yaml`, before = readFileSync(path, 'utf8'), open = async () => w.catalog();
  const add = (operations, fields, options) => declareAndGenerate(open, 'display', (c) => declare(c, 'display', 'catalog', operations, fields), options);
  await assert.rejects(add(['getProduct'], ['nope']), /not in the spec: nope/);
  assert.equal(readFileSync(path, 'utf8'), before);
  // 선언은 맞지만 코드를 만들지 못한 경우
  const { PATH } = process.env; process.env.PATH = '';
  try { await assert.rejects(add(['getProduct'], ['name'], { source: 'local' })); } finally { process.env.PATH = PATH; }
  assert.equal(readFileSync(path, 'utf8'), before);
});
test('지원하지 않는 언어는 설정을 읽을 때 알린다', () => {
  w.edit('services/display/ojak.yaml', 'language: typescript', 'language: python');
  assert.throws(() => w.catalog(), /services\/display\/ojak\.yaml: unsupported language: python\. Supported languages: kotlin, java, go, rust, typescript/);
  w.edit('services/display/ojak.yaml', 'language: python', 'language: typescript');
});

test('시간 제한의 예외를 고치고 다시 만들지 않으면 막는다', async () => {
  const fields = 'getProduct: [productId, "skus[].price"]';
  w.edit('services/display/ojak.yaml', fields, 'getProduct: { fields: [productId, "skus[].price"], timeoutMs: 2000 }');
  const project = () => w.catalog().project('display');
  assert.match((await checkGenerated(w.catalog(), project())).problems.join(), /timeouts and retries of catalog/);
  await generate(w.catalog(), [project()], { source: 'local' });
  assert.deepEqual((await checkGenerated(w.catalog(), project())).problems, []);
  assert.match(readFileSync(`${w.root}/services/display/src/infrastructure/client/catalog/generated/policy.ts`, 'utf8'), /timeoutMs: 2000, attemptMs: 1000, attempts: 2/);
});

test('ojak.yaml의 값이 형식에 맞지 않으면 파일과 항목을 알려 준다', () => {
  const w = workspace();
  try {
    const file = 'services/display/ojak.yaml';
    const load = (text) => { writeFileSync(`${w.root}/${file}`, `service: display\nlanguage: typescript\noutput: src\n${text}\n`); return w.catalog(); };
    for (const [text, entry] of [['uses: 5', 'uses'], ['uses: [order]', 'uses'], ['uses: { order: 5 }', 'uses.order'], ['uses: { order: { apis: 5 } }', 'uses.order.apis'], ['uses: { display: { graphql: 5 } }', 'uses.display.graphql'], ['events: [a]', 'events']]) {
      assert.throws(() => load(text), (e) => e.expected && e.message.startsWith(`${file}: ${entry} must be `), text);
    }
    for (const text of ['uses:', 'uses: []', 'events: []', 'uses: { order: { apis: } }', 'uses: { order: {} }']) assert.doesNotThrow(() => load(text), text);
  } finally { w.remove(); }
});

test('스키마에 이름이 없고 components도 없는 스펙에서도 필드를 고른다', () => {
  const schema = { type: 'object', properties: { id: { type: 'string' }, status: { type: 'string' } } };
  const spec = (more) => ({ openapi: '3.0.3', paths: { '/wishes': { get: { operationId: 'getWish', responses: { 200: { description: 'ok', content: { 'application/json': { schema } } } } } } }, ...more });
  for (const more of [{}, { components: { securitySchemes: {} } }]) {
    const doc = narrowOpenapi(spec(more), { getWish: ['status'] });
    assert.deepEqual(Object.keys(doc.components.schemas.GetWishResult.properties), ['status']);
    assert.equal(narrowOpenapi(spec(more)).components?.schemas, undefined, '고르지 않으면 더하지 않는다');
  }
});
test('같은 스키마에서 자리마다 다른 필드를 고르면 타입을 따로 만든다', () => {
  const S = { type: 'string' }, person = { $ref: '#/components/schemas/Person' }, spec = {
    openapi: '3.0.3', info: { title: 'x', version: '1' }, components: { schemas: { Person: { type: 'object', properties: { name: S, phone: S, zip: S } } } },
    paths: { '/x': { get: { operationId: 'getParcel', responses: { 200: { description: '', content: { 'application/json': { schema: { type: 'object', properties: { from: person, to: person, by: person } } } } } } } } },
  };
  const { schemas } = narrowOpenapi(spec, { getParcel: ['from.name', 'to.zip', 'to.phone', 'by.name'] }).components, of = (field) => schemas.GetParcelResult.properties[field].$ref.split('/').pop();
  assert.deepEqual(['from', 'to', 'by'].map(of), ['GetParcelPerson', 'GetParcelPerson2', 'GetParcelPerson']);
  assert.deepEqual([schemas.GetParcelPerson, schemas.GetParcelPerson2].map((one) => Object.keys(one.properties)), [['name'], ['zip', 'phone']]);
});
test('필드를 고른 객체는 그 밖의 필드의 타입을 남기지 않는다', () => {
  const schema = { type: 'object', properties: { id: { type: 'string' }, line: { type: 'object', properties: { sku: { type: 'string' } } } }, additionalProperties: { type: 'string' } };
  assert.deepEqual(keep(schema, ['id']), { type: 'object', properties: { id: { type: 'string' } }, required: undefined });
  assert.deepEqual(keep(schema, []), schema);
});
test('필수 필드만 다르게 적은 oneOf가 있어도 필드를 고른다', () => {
  const S = { type: 'string' }, either = { type: 'object', required: ['id'], properties: { id: S, email: S, phone: S }, oneOf: [{ required: ['email'] }, { required: ['phone'] }] };
  assert.deepEqual(keep(either, ['id', 'phone']), { type: 'object', required: ['id'], properties: { id: S, phone: S } });
  assert.throws(() => keep({ oneOf: [either, { ...either, properties: { id: S } }] }, ['id']), /fields cannot be picked/);
});
