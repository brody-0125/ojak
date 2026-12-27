import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { after, before, test } from 'node:test';
import { promisify } from 'node:util';
import { SOURCE, typecheck, workspace } from './support.js';
import { messageChecker } from '../lib/datacontracts.js';
import { connect } from '../lib/kafka.js';
import { requestSubscription, requestTopic } from '../lib/events/request.js';
import { callable, checkGenerated, declare, generate, subset } from '../lib/generation/codegen.js';

const exec = promisify(execFile);
let w;
const OK = { problems: [], updates: [] };
const state = async (name) => { const { problems, updates } = await checkGenerated(w.catalog(), project(name)); return { problems, updates }; };
const local = { source: 'local' };
const project = (name) => w.catalog().project(name);
const file = (path) => readFileSync(`${w.root}/${path}`, 'utf8');
function create(dir, config) {
  mkdirSync(`${w.root}/services/${dir}`, { recursive: true });
  rmSync(`${w.root}/platform/external/${dir}.yaml`, { force: true });
  writeFileSync(`${w.root}/services/${dir}/ojak.yaml`, config);
}
/** display가 설치한 패키지를 빌려 쓴다. */
function nodeProject(name) {
  const dir = `${w.root}/services/${name}`, installed = `${SOURCE}services/display/node_modules`;
  mkdirSync(`${dir}/node_modules`, { recursive: true });
  for (const entry of readdirSync(installed)) symlinkSync(`${installed}/${entry}`, `${dir}/node_modules/${entry}`);
  symlinkSync(`${SOURCE}platform/node_modules/@bufbuild`, `${dir}/node_modules/@bufbuild`);
  writeFileSync(`${dir}/package.json`, '{"type":"module"}');
  cpSync(`${SOURCE}services/display/tsconfig.json`, `${dir}/tsconfig.json`);
  return dir;
}
/** SKU-1만 아는 catalog를 띄우고 프로그램을 실행한다. 서비스 키와 추적 헤더가 없어도 거절한다. */
async function callsCatalog(command, args, cwd, caller) {
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const chunk of req) body += chunk;
    const known = body.includes('SKU-1') && req.headers['x-service-key'] === `temp-${caller}-key` && req.headers.traceparent;
    res.writeHead(known ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(known ? { items: [{ skuId: 'SKU-1', productId: 'P', name: 'n', price: 1200, imageUrl: 'u', barcode: 'b' }] } : { code: 'SKU_NOT_FOUND', detail: '없음' }));
  });
  await new Promise((r) => server.listen(0, r));
  const { stdout } = await exec(command, args, { cwd, env: { ...process.env, SERVICE_KEY: `temp-${caller}-key`, CATALOG_URL: `http://localhost:${server.address().port}/api/v1` } }).finally(() => server.close());
  return stdout;
}
before(() => { w = workspace(); });
after(() => w.remove());

test('쓰는 API와 그 타입만 남긴다', () => {
  const doc = subset(w.catalog().docs.get('inventory-openapi'), ['getAvailability']);
  assert.deepEqual(Object.keys(doc.paths), ['/availability']);
  assert.deepEqual(Object.keys(doc.components.schemas).sort(), ['Availability', 'Item', 'Problem']);
});
test('승인이 필요한 API는 더할 수 없고, 어디에 승인을 요청할지 알려 준다', () => {
  assert.deepEqual(callable(w.catalog().docs.get('inventory-openapi'), 'cart').denied.includes('reserveStock'), true);
  create('cart', 'service: cart\nlanguage: typescript\noutput: src/clients\n');
  assert.throws(() => declare(w.catalog(), 'cart', 'inventory', ['reserveStock']), /MR that adds cart to x-allowed-callers/);
  assert.throws(() => declare(w.catalog(), 'cart', 'inventory', ['없는API']), /has no such API/);
});

test('새 Node 프로젝트: 명령 한 번으로 만든 코드가 고치지 않고 컴파일되고 첫 호출에 성공한다', async () => {
  declare(w.catalog(), 'cart', 'catalog', ['batchGetSkus']);
  const [result] = await generate(w.catalog(), [project('cart')], local);
  assert.equal(result.created, 'src/clients/clients.ts');
  assert.match(file('services/cart/src/clients/events/generated/topics.ts'), /attempts: 5, deadLetter: 'commerce.cart.dead-letter.v1'/);
  const dir = nodeProject('cart');
  writeFileSync(`${dir}/src/main.ts`, `import http from 'node:http';
import { RemoteError, remote } from '@commerce/gateway';
import { clients } from './clients/clients.ts';
const { items } = await remote('catalog', clients.catalog.batchGetSkus({ skuBatchRequest: { skuIds: ['SKU-1'] } }));
console.log(items[0].price);
await remote('catalog', clients.catalog.batchGetSkus({ skuBatchRequest: { skuIds: ['없음'] } })).catch((e: RemoteError) => console.log(e.kind, e.code));
`);
  // 흔히 켜는 엄격한 옵션에서도 생성 코드의 오류가 나오지 않는다. 공통 코드는 배포할 때 .d.ts로 넣으므로 여기서는 빼고 본다.
  const strict = spawnSync('node_modules/.bin/tsc', ['--noEmit', '-p', '.', '--noUnusedLocals', '--noUnusedParameters', '--noImplicitOverride', '--exactOptionalPropertyTypes'], { cwd: dir, encoding: 'utf8' });
  assert.deepEqual(strict.stdout.split('\n').filter((line) => /^src\/clients\/.*error/.test(line)), []);
  typecheck(dir);
  // Node.js가 타입만 지우고 실행한다. tsx 같은 도구가 없어도 된다.
  const stdout = await callsCatalog('node', ['src/main.ts'], dir, 'cart');
  assert.equal(stdout, '1200\nrejected SKU_NOT_FOUND\n');
});

test('새 Go 프로젝트: 명령 한 번으로 만든 API 클라이언트가 고치지 않고 컴파일되고, 거절된 이유를 알려 준다', async () => {
  create('review', 'service: review\nlanguage: go\noutput: internal/generated\n');
  const dir = `${w.root}/services/review`;
  declare(w.catalog(), 'review', 'catalog', ['batchGetSkus']);
  await assert.rejects(generate(w.catalog(), [project('review')], local), /go mod init/);
  for (const f of ['go.mod', 'go.sum']) cpSync(`${SOURCE}services/shipping/${f}`, `${dir}/${f}`);
  w.edit('services/review/go.mod', 'module commerce/shipping', 'module commerce/review');
  w.edit('services/review/go.mod', '../../platform/runtime/go', `${SOURCE}platform/runtime/go`);
  assert.equal((await generate(w.catalog(), [project('review')], local))[0].created, 'internal/clients/clients.go');
  mkdirSync(`${dir}/cmd`);
  writeFileSync(`${dir}/cmd/main.go`, `package main

import (
	"context"
	"errors"
	"fmt"

	gateway "gitlab.example.com/commerce/platform/platform/runtime/go"
	"commerce/review/internal/clients"
	"commerce/review/internal/generated/catalog"
)

func main() {
	api := clients.New().Catalog.CatalogAPI
	found, err := gateway.Call("catalog", api.BatchGetSkus(context.Background()).SkuBatchRequest(catalog.SkuBatchRequest{SkuIds: []string{"SKU-1"}}).Execute)
	if err != nil {
		panic(err)
	}
	fmt.Println(found.Items[0].Price)
	_, err = gateway.Call("catalog", api.BatchGetSkus(context.Background()).SkuBatchRequest(catalog.SkuBatchRequest{SkuIds: []string{"없음"}}).Execute)
	var remote *gateway.RemoteError
	if errors.As(err, &remote) {
		fmt.Println(remote.Kind, remote.Code)
	}
}
`);
  assert.equal(await callsCatalog('go', ['run', './cmd'], dir, 'review'), '1200\nrejected SKU_NOT_FOUND\n');
});

test('새 Node 프로젝트: 생성된 코드로 JSON과 Protobuf 이벤트를 받고, 계속 실패하면 실패 토픽으로 보낸다', async () => {
  create('notification', 'service: notification\nlanguage: typescript\noutput: src/clients\n');
  await generate(w.catalog(), [project('notification')], local);
  const dir = nodeProject('notification');
  const fail = `fail-${Date.now()}`, ok = `ok-${Date.now()}`, topics = project('notification').consumes;
  const proto = topics.find((t) => t.startsWith('commerce.wms.')), json = topics.find((t) => t === 'commerce.order.confirmed.v1');
  assert.ok(proto && json);
  writeFileSync(`${dir}/src/main.ts`, `import { create, toBinary } from '@bufbuild/protobuf';
import { connect, type Handlers } from '@commerce/gateway/kafka';
import { OutboundShippedSchema } from './clients/events/generated/commerce/wms/v1/outbound_shipped_pb.ts';
import { delivery, readers, topics } from './clients/events/generated/topics.ts';
const as = (username: string) => ({ sasl: { mechanism: 'plain' as const, username, password: \`temp-\${username}-kafka\` } });
const wms = await connect('wms', { ...delivery, consumes: [] }, as('wms')), kafka = await connect('notification', delivery, as('notification'));
const seen: string[] = [], attempts = { count: 0 };
const ignore = async () => {};
const handlers = { ...Object.fromEntries(Object.keys(readers).map((t) => [t, ignore])),
  [topics.wmsOutboundShipped]: async (event, { id }) => {
    if (id === '${ok}') seen.push(\`\${event.orderId} \${event.packages[0].trackingNumber}\`);
    if (id === '${fail}') { attempts.count++; throw new Error('일부러 실패'); }
  } } as Handlers<typeof readers>;
await kafka.consume(readers, handlers);
const body = toBinary(OutboundShippedSchema, create(OutboundShippedSchema, { orderId: 'ord_gen', packages: [{ trackingNumber: 'T1' }] }));
for (const id of ['${fail}', '${ok}']) await wms.publish({ id, topic: topics.wmsOutboundShipped, key: 'ord_gen', body, at: new Date() });
for (let i = 0; i < 300 && !seen.length; i++) await new Promise((r) => setTimeout(r, 100));
console.log(attempts.count, seen.join());
await Promise.all([kafka.close(), wms.close()]);
`);
  typecheck(dir);
  const { stdout } = await exec('node', ['src/main.ts'], { cwd: dir, timeout: 60_000 });
  assert.equal(stdout.trim().split('\n').at(-1), '5 ord_gen T1');
  const logs = stdout.split('\n').filter((l) => l.includes(fail)).map((l) => JSON.parse(l));
  assert.deepEqual(logs.map((l) => l.level), ['warn', 'warn', 'warn', 'warn', 'warn', 'error']);
  assert.match(logs[0].error, /일부러 실패/);
  assert.match(logs.at(-1).msg, /^Event moved to the dead letter topic commerce\.notification\.dead-letter\.v1: commerce\.wms\./);
  const consumer = connect().consumer({ groupId: `ojak-test-${Date.now()}` });
  await consumer.connect();
  await consumer.subscribe({ topic: 'commerce.notification.dead-letter.v1', fromBeginning: true });
  await new Promise((resolve, reject) => {
    setTimeout(() => reject(new Error('실패 토픽에 없음')), 20_000).unref();
    consumer.run({ eachMessage: async ({ message }) => { if (message.headers.ce_id?.toString() === fail) resolve(); } });
  }).finally(() => consumer.disconnect());
});

test('구독하는 이벤트가 하나뿐인 Kotlin과 Java 서비스에도 이벤트 타입을 만든다', async () => {
  await generate(w.catalog(), [project('settlement')], local);
  assert.match(file('services/spring/settlement/events/src/main/kotlin/commerce/settlement/events/generated/OrderCompleted.kt'), /data class OrderCompleted /);
  // Java 생성도 같은 서비스의 언어만 바꿔 확인한다.
  const manifest = 'services/spring/settlement/ojak.yaml';
  w.edit(manifest, 'language: kotlin', 'language: java');
  w.edit(manifest, 'src/main/kotlin', 'src/main/java');
  try {
    await generate(w.catalog(), [project('settlement')], local);
    assert.match(file('services/spring/settlement/events/src/main/java/commerce/settlement/events/generated/OrderCompleted.java'), /class OrderCompleted /);
  } finally {
    w.edit(manifest, 'language: java', 'language: kotlin');
    w.edit(manifest, 'src/main/java', 'src/main/kotlin');
    await generate(w.catalog(), [project('settlement')], local);
  }
});
test('프로젝트가 고친 연결 파일은 다시 생성해도 그대로다', async () => {
  appendFileSync(`${w.root}/services/cart/src/clients/clients.ts`, '// 프로젝트 설정\n');
  await generate(w.catalog(), [project('cart')], local);
  assert.match(file('services/cart/src/clients/clients.ts'), /프로젝트 설정/);
});
test('ojak check: 생성 파일을 손으로 고치면 막는다', async () => {
  assert.deepEqual(await state('cart'), OK);
  appendFileSync(`${w.root}/services/cart/src/clients/catalog/generated/runtime.ts`, '\n');
  assert.deepEqual((await checkGenerated(w.catalog(), project('cart'))).problems, ['A generated file was edited by hand: src/clients/catalog/generated/runtime.ts']);
  await generate(w.catalog(), [project('cart')], local);
});
test('ojak check: API 목록을 바꾸고 다시 만들지 않으면 막는다', async () => {
  w.edit('services/cart/ojak.yaml', 'batchGetSkus', 'getProduct');
  assert.match((await checkGenerated(w.catalog(), project('cart'))).problems[0], /API list of \S+ in ojak.yaml changed/);
  await generate(w.catalog(), [project('cart')], local);
});
test('ojak check: 스펙의 새 버전은 막지 않고 알려 주며, ojak update로 반영한다', async () => {
  w.edit('specs/openapi/catalog.yaml', '  title: 상품 API', '  title: 상품 카탈로그 API');
  assert.deepEqual(await state('cart'), { problems: [], updates: ['catalog-openapi'] });
  await generate(w.catalog(), [project('cart')], local);
  assert.deepEqual(await state('cart'), OK);
});
test('쓰지 않게 된 API의 생성 파일은 지운다', async () => {
  create('cart', 'service: cart\nlanguage: typescript\noutput: src/clients\n');
  await generate(w.catalog(), [project('cart')], local);
  assert.ok(!existsSync(`${w.root}/services/cart/src/clients/catalog/generated/runtime.ts`));
});

test('wms가 아닌 서비스의 Protobuf 이벤트도 등록 대상이 되고 언어마다 코드가 나온다', async () => {
  const id = 'commerce.order.address-changed.v1';
  requestTopic(w.root, id, 'order', { format: 'protobuf', key: 'orderId', purpose: '배송지 변경을 알린다' });
  requestSubscription(w.catalog(), id, 'shipping', '송장의 주소 바꾸기');
  requestSubscription(w.catalog(), id, 'inventory', '출고지 다시 고르기');
  const contract = w.catalog().byId.get(id);
  assert.deepEqual([contract.type, contract.owner, contract.file], ['PROTOBUF', 'order', 'proto/commerce/order/v1/address_changed.proto']);
  cpSync(`${SOURCE}services/shipping/go.mod`, `${w.root}/services/shipping/go.mod`);
  await generate(w.catalog(), ['shipping', 'inventory'].map(project), local);
  assert.match(file('services/shipping/internal/generated/events/orderv1/address_changed.pb.go'), /package orderv1/);
  assert.match(file('services/shipping/internal/generated/events/wmsv1/outbound_shipped.pb.go'), /package wmsv1/);
  assert.match(file('services/inventory/generated/events/src/lib.rs'), /pub mod order \{\n.*commerce\.order\.v1\.rs/);
  assert.match(file('services/inventory/generated/events/src/lib.rs'), /pub mod wms \{/);
  const check = messageChecker(contract);
  assert.deepEqual(check(Buffer.from([0x0a, 1, 0x41])), []); // 1번 필드에 'A'
});

test('새로 구독한 이벤트를 받는 코드의 예시를 언어마다 보여 주고, 이미 받던 이벤트는 다시 보여 주지 않는다', async () => {
  const id = 'commerce.member.registered.v1';
  cpSync(`${SOURCE}services/shipping/go.mod`, `${w.root}/services/shipping/go.mod`);
  const receive = async (name) => (await generate(w.catalog(), [project(name)], local))[0].receive;
  for (const name of ['display', 'shipping', 'inventory', 'order']) await receive(name);
  for (const name of ['display', 'shipping', 'inventory', 'order']) assert.equal(await receive(name), undefined, name);
  for (const [name, expected] of [['display', /\[topics\.memberRegistered\]: async \(event, \{ id \}\)/], ['shipping', /case events\.TopicMemberRegistered:\n\t\tvar event events\.MemberRegistered/], ['inventory', /::MEMBER_REGISTERED => \{/], ['order', /@KafkaListener\(topics = \[Topics\.MEMBER_REGISTERED\]\)/]]) {
    requestSubscription(w.catalog(), id, name, '시험');
    const text = await receive(name);
    assert.match(text, expected, name);
    assert.match(text, /you receive events, for commerce\.member\.registered\.v1:/, name);
  }
});

test('새로 발행하는 이벤트를 보내는 코드의 예시를 언어마다 보여 주고, 이미 발행하던 이벤트는 다시 보여 주지 않는다', async () => {
  cpSync(`${SOURCE}services/shipping/go.mod`, `${w.root}/services/shipping/go.mod`);
  const send = async (name) => (await generate(w.catalog(), [project(name)], local))[0].send;
  const forget = (dir, id) => { const path = `${w.root}/${dir}/ojak.lock.json`, lock = JSON.parse(readFileSync(path, 'utf8')); delete lock.contracts[id]; writeFileSync(path, JSON.stringify(lock)); };
  for (const [name, dir, id, ...expected] of [
    ['shipping', 'services/shipping', 'commerce.shipping.delivered.v1', /func publishShippingDelivered\(ctx context\.Context/, /Key: event\.OrderId/, /gateway\.Parent\(ctx\)/],
    ['inventory', 'services/inventory', 'commerce.inventory.availability-changed.v1', /key: &event\.sku_id/, /Publisher::connect\("inventory", &events::DELIVERY\)/, /uuid = /],
    ['order', 'services/spring/order', 'commerce.order.completed.v1', /class OrderEventPublisher\(private val kafka/, /event\.orderId, json\.writeValueAsBytes\(event\)/],
    ['wms', 'services/spring/wms', 'commerce.wms.stock-adjusted.v1', /import commerce\.wms\.v1\.StockAdjusted/, /event\.skuId, event\.toByteArray\(\)/],
  ]) {
    await send(name);
    assert.equal(await send(name), undefined, name);
    forget(dir, id);
    const text = await send(name);
    assert.ok(text.includes(`Code to publish ${id}:`), text);
    for (const e of [...expected, /use the same id/]) assert.match(text, e, name);
  }
});
test('쿼리 파일이 없거나 스키마에 맞지 않으면 ojak check가 알린다', async () => {
  const query = 'services/display/queries/Home.graphql', denied = async () => (await checkGenerated(w.catalog(), project('web'))).denied;
  assert.deepEqual(await denied(), []);
  w.edit(query, 'soldOut', 'sold');
  assert.match((await denied()).join('\n'), /^services\/display\/queries\/Home.graphql: Cannot query field "sold" on type "\w+"\.$/m);
  w.edit(query, 'sold', 'soldOut');
  w.edit('frontend/apps/web/ojak.yaml', 'queries/{Home', 'query/{Home');
  assert.deepEqual(await denied(), ['frontend/apps/web/ojak.yaml: no query file matches services/display/query/{Home,ProductPage}.graphql, so changes of the display schema cannot be checked']);
  w.edit('frontend/apps/web/ojak.yaml', 'query/{Home', 'queries/{Home');
});
