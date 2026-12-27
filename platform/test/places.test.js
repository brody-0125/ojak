import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { after, beforeEach, test } from 'node:test';
import { SOURCE, typecheck, workspace } from './support.js';
import { checkGenerated, declare, generate } from '../lib/generation/codegen.js';

let w;
const project = (name) => w.catalog().project(name);
const file = (path) => readFileSync(`${w.root}/${path}`, 'utf8');
const has = (path) => existsSync(`${w.root}/${path}`);
const make = async (name) => (await generate(w.catalog(), [project(name)], { source: 'local' }))[0];
const problems = async (name) => (await checkGenerated(w.catalog(), project(name))).problems;
const manifest = (dir, text) => { mkdirSync(`${w.root}/${dir}`, { recursive: true }); writeFileSync(`${w.root}/${dir}/ojak.yaml`, text); };
beforeEach(() => { w?.remove(); w = workspace(); });
after(() => w.remove());

const ORDER = 'services/spring/order', OUT = 'out-payment/src/main/kotlin/commerce/order/out';
const order = (extra = '', payment = '') => manifest(ORDER, `service: order
language: kotlin
output: infrastructure/src/main/kotlin
package: commerce.order.infrastructure.client
${extra}uses:
  member:
    apis: { getAddress: [recipient] }
  payment:
${payment}    apis: { createPayment: [paymentId] }
`);
const PAYMENT = '    output: out-payment/src/main/kotlin\n    package: commerce.order.out\n';

test('Kotlin: 서비스와 이벤트마다 다른 모듈에 만들고, 연결 설정도 그 모듈에 따로 둔다', async () => {
  order('eventsOutput: out-kafka/src/main\neventsPackage: commerce.order.out.kafka\n', PAYMENT);
  const made = await make('order'), main = `${ORDER}/infrastructure/src/main/kotlin/commerce/order/infrastructure`;
  assert.match(file(`${ORDER}/${OUT}/payment/generated/CallPolicies.kt`), /^package commerce\.order\.out\.payment\.generated$/m);
  assert.match(file(`${ORDER}/${OUT}/payment/generated/apis/PaymentApi.kt`), /^package commerce\.order\.out\.payment\.generated\.apis$/m);
  assert.ok(has(`${main}/client/member/generated/CallPolicies.kt`) && !has(`${main}/client/payment/generated/CallPolicies.kt`));
  const connection = file(`${ORDER}/${OUT}/adapter/PaymentClientConfiguration.kt`);
  assert.match(connection, /^package commerce\.order\.out\.adapter\n\nimport commerce\.order\.out\.payment\.generated\.apis\.PaymentApi\n/);
  assert.match(connection, /class PaymentClientConfiguration\(/);
  assert.doesNotMatch(connection, /memberApi/);
  assert.doesNotMatch(file(`${main}/adapter/ClientConfiguration.kt`), /paymentApi/);
  // 설정을 옮기라는 안내는 없다. 이 시험의 ojak.yaml에서 뺀 서비스를 지웠다는 알림만 있다.
  assert.deepEqual(made.moved.filter((line) => !line.startsWith('Removed ')), []);
  assert.match(file(`${ORDER}/out-kafka/src/main/kotlin/commerce/order/out/kafka/generated/Topics.kt`), /^package commerce\.order\.out\.kafka\.generated$/m);
  assert.ok(has(`${ORDER}/out-kafka/src/main/resources/ojak-events.properties`));
  assert.ok(!Object.keys(project('order').lock.files).some((f) => f.startsWith('events/')));
  assert.deepEqual(await problems('order'), []);
});

test('위치를 바꾸면 ojak check가 알리고, 다시 만들면 이전 파일을 지우고 옮길 설정을 알려 준다', async () => {
  order();
  await make('order');
  const old = `${ORDER}/infrastructure/src/main/kotlin/commerce/order/infrastructure`;
  assert.ok(has(`${old}/client/payment/generated/CallPolicies.kt`));
  order('eventsOutput: out-kafka/src/main\n', PAYMENT);
  assert.deepEqual(await problems('order'), ['The output or package of payment in ojak.yaml changed but the code was not regenerated', 'The output or package of events in ojak.yaml changed but the code was not regenerated']);
  const made = await make('order');
  assert.ok(!has(`${old}/client/payment/generated/CallPolicies.kt`));
  assert.equal(made.created, `${OUT}/adapter/PaymentClientConfiguration.kt`);
  assert.equal(made.moved.length, 1);
  assert.match(made.moved[0], /now connects payment\. Move your changes there and remove payment from infrastructure\/.*\/ClientConfiguration\.kt/);
  assert.deepEqual(await problems('order'), []);
  assert.deepEqual((await make('order')).moved, []);
});

test('Kotlin과 Java의 owned에서 패키지와 클래스 이름을 정하고, 여러 서비스를 한 파일에 모은다', async () => {
  order('owned: boot/src/main/kotlin/commerce/order/boot/RemoteConfiguration.kt\n', PAYMENT);
  assert.equal((await make('order')).created, 'boot/src/main/kotlin/commerce/order/boot/RemoteConfiguration.kt');
  const text = file(`${ORDER}/boot/src/main/kotlin/commerce/order/boot/RemoteConfiguration.kt`);
  assert.match(text, /^package commerce\.order\.boot\n/);
  assert.match(text, /class RemoteConfiguration\([\s\S]*memberApi[\s\S]*paymentApi/);
  order('', PAYMENT);
  w.edit(`${ORDER}/ojak.yaml`, 'language: kotlin', 'language: java');
  w.edit(`${ORDER}/ojak.yaml`, 'src/main/kotlin', 'src/main/java');
  await make('order');
  const java = file(`${ORDER}/out-payment/src/main/java/commerce/order/out/adapter/PaymentClientConfiguration.java`);
  assert.match(java, /class PaymentClientConfiguration \{[\s\S]* {4}PaymentClientConfiguration\(RestClient\.Builder/);
  assert.match(java, /new commerce\.order\.out\.payment\.generated\.ApiClient/);
  assert.ok(has(`${ORDER}/out-payment/src/main/java/commerce/order/out/payment/generated/ApiClient.java`));
});

test('Go: 서비스와 이벤트마다 다른 폴더에 만든 코드가 컴파일된다', async () => {
  const dir = `${w.root}/services/shipping`;
  for (const f of ['go.mod', 'go.sum']) cpSync(`${SOURCE}services/shipping/${f}`, `${dir}/${f}`);
  w.edit('services/shipping/go.mod', '../../platform/runtime/go', `${SOURCE}platform/runtime/go`);
  manifest('services/shipping', `service: shipping
language: go
output: internal/generated
eventsOutput: internal/adapter/in/kafka/generated
uses:
  order:
    output: internal/adapter/out/order/generated
    apis: { getShippingAddress: [recipient] }
  catalog:
    apis: { getProduct: [name] }
`);
  const made = await make('shipping');
  assert.deepEqual(made.created.split(', ').sort(), ['internal/adapter/out/order/clients/clients.go', 'internal/clients/clients.go']);
  assert.ok(has('services/shipping/internal/adapter/out/order/generated/order/call_policies.go'));
  assert.ok(has('services/shipping/internal/adapter/in/kafka/generated/topics.go'));
  execFileSync('go', ['build', './internal/...'], { cwd: dir, encoding: 'utf8' });
});

test('TypeScript: owned가 다른 폴더에 있어도 import 경로가 맞고 컴파일된다', async () => {
  const dir = `${w.root}/services/display`, installed = `${SOURCE}services/display/node_modules`;
  manifest('services/display', `service: display
language: typescript
output: src/infrastructure/client
eventsOutput: src/adapter/in/events
owned: src/boot/clients.ts
uses:
  catalog:
    apis: { getProduct: [productId] }
  promotion:
    output: src/adapter/out
    owned: src/adapter/out/promotion/client.ts
    apis: { quote: [discount] }
`);
  await make('display');
  assert.match(file('services/display/src/boot/clients.ts'), /from '\.\.\/infrastructure\/client\/catalog\/generated\/index\.ts'/);
  assert.doesNotMatch(file('services/display/src/boot/clients.ts'), /promotion/);
  assert.match(file('services/display/src/adapter/out/promotion/client.ts'), /from '\.\/generated\/index\.ts'/);
  assert.ok(has('services/display/src/adapter/in/events/topics.ts'));
  mkdirSync(`${dir}/node_modules`);
  for (const entry of readdirSync(installed)) symlinkSync(`${installed}/${entry}`, `${dir}/node_modules/${entry}`);
  writeFileSync(`${dir}/package.json`, '{"type":"module"}');
  cpSync(`${installed}/../tsconfig.json`, `${dir}/tsconfig.json`);
  typecheck(dir);
});

test('Rust와 브라우저 앱도 서비스마다 위치를 정한다', async () => {
  manifest('terminal', 'service: terminal\nlanguage: rust\noutput: generated\nuses:\n  wms:\n    output: crates/out\n    apis: { getTask: all }\n');
  await make('terminal');
  assert.ok(has('terminal/crates/out/wms-client/Cargo.toml') && !has('terminal/generated/wms-client/Cargo.toml'));
  manifest('frontend/apps/web', 'service: web\nlanguage: typescript\nclient: fetch\noutput: src/api\nuses:\n  storefront-bff:\n    output: ../../packages/remote/src\n    apis: { getMyPage: all }\n');
  await make('web');
  assert.match(file('frontend/packages/remote/src/storefront-bff/generated/index.ts'), /from '(\.\.\/){5}apps\/web\/src\/api\/http(\.ts)?'/);
});

test('ojak add는 먼저 적어 둔 위치를 쓰고 주석을 남긴다', async () => {
  order('', PAYMENT);
  const path = `${ORDER}/ojak.yaml`;
  writeFileSync(`${w.root}/${path}`, `${file(path)}  point:\n    output: out-point/src/main/kotlin # 포인트 모듈\n`);
  assert.deepEqual(await problems('order'), ['output, package or owned in ojak.yaml is set for a service whose APIs are not used: point']);
  declare(w.catalog(), 'order', 'point', ['holdPoints']);
  assert.match(file(path), / {2}point:\n {4}output: out-point\/src\/main\/kotlin # 포인트 모듈\n {4}apis:\n {6}holdPoints: all/);
  assert.match((await make('order')).created, /out-point\/.*\/PointClientConfiguration\.kt/);
});

test('잘못된 위치는 파일을 지우거나 쓰기 전에 알린다', async () => {
  order();
  await make('order');
  const lock = file(`${ORDER}/ojak.lock.json`), OWNED = '    owned: out-payment/src/main/kotlin/commerce/order/pay/ClientConfiguration.kt\n';
  for (const [extra, payment, message] of [
    ['', '    output: ../../../../escape\n', /point outside the repository/],
    ['', '    owned: ../../../../escape/A.kt\n', /owned must be|point outside the repository/],
    ['', '    owned: out-payment/Remote.kt\n', /owned must be a \.kt file in a package folder/],
    ['', '    owned: out-payment/src/main/kotlin/commerce/Remote.java\n', /owned must be a \.kt file/],
    ['', OWNED, /Two connection files have the same class name/],
    ['', '    package: "commerce order"\n', /must be a package name/],
    ['', '    output: []\n', /payment\.output must be a path/],
    ['eventsOutput: out/src/main/kotlin\n', '', /Write out\/src\/main$/],
    ['eventsPackage: commerce.order.infrastructure.client.payment\neventsOutput: infrastructure/src/main\n', '', /same folder/],
  ]) {
    order(extra, payment);
    await assert.rejects(async () => make('order'), message, `${extra}${payment}`);
    assert.equal(file(`${ORDER}/ojak.lock.json`), lock);
    assert.ok(has(`${ORDER}/infrastructure/src/main/kotlin/commerce/order/infrastructure/client/payment/generated/CallPolicies.kt`));
  }
  const node = (body) => manifest('services/display', `service: display\nlanguage: typescript\n${body}`);
  node('output: a\nuses:\n  catalog:\n    package: a.b\n    apis: [getProduct]\n');
  assert.throws(() => w.catalog(), /package is used only with kotlin, java and rust/);
  node('eventsOutput: src/events\nuses:\n  catalog:\n    apis: [getProduct]\n');
  await assert.rejects(make('display'), /output is missing in ojak\.yaml for catalog/);
  manifest('terminal', 'service: terminal\nlanguage: rust\noutput: generated\nuses:\n  wms:\n    owned: src/a.rs\n    apis: [getTask]\n');
  await assert.rejects(make('terminal'), /creates no connection file/);
  rmSync(`${w.root}/escape`, { recursive: true, force: true });
});
