import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { after, before, beforeEach, afterEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { dropGroups, registry, workspace } from './support.js';
import { deployed, recordDeployment, retireDeployment, startDeployment } from '../lib/deployment/deployments.js';
import { checkGenerated } from '../lib/generation/codegen.js';
import { report, users } from '../lib/explore.js';
import { blocking, canIDeploy, impact, impactMarkdown, requiredInEvents, whenRefused } from '../lib/deployment/impact.js';

const ENV = 'prod';
let w;
before(async () => {
  const start = workspace(), catalog = start.catalog();
  await registry.publish(catalog.contracts);
  await Promise.all(catalog.projects.map((p) => recordDeployment({ ...catalog, project: (n) => ({ ...catalog.project(n), lock: null }) }, ENV, p.name, 'v1')));
  start.remove();
});
after(() => dropGroups());
beforeEach(() => { w = workspace(); });
afterEach(() => w.remove());

/** 잠금 파일 대신 등록된 최신 버전을 쓴다고 본다. */
const unlocked = (catalog) => { for (const p of catalog.projects) p.lock = null; return catalog; };
const broken = async (service) => (await canIDeploy(unlocked(w.catalog()), service, ENV)).filter((r) => blocking(r.problems)).map((r) => [r.contract, r.other]);

test('바꾸지 않은 서비스는 모두 배포할 수 있다', async () => {
  for (const p of w.catalog().projects) assert.deepEqual(await broken(p.name), [], p.name);
});
test('충돌 01: 삭제한 항목을 필수로 읽는 구독자만 찾는다', async () => {
  w.conflict('01');
  assert.deepEqual((await broken('order')).map(([, name]) => name).sort(), ['cart', 'notification', 'point', 'promotion']);
});
test('충돌 02: 바뀐 응답을 쓰는 단말만 깨진다. 다른 API를 쓰는 claim과 backoffice는 괜찮다', async () => {
  w.conflict('02');
  assert.deepEqual(await broken('wms'), [['wms-openapi', 'terminal']]);
});
test('충돌 03: 지운 필드를 조회하는 화면을 찾는다. 편집만 하는 backoffice는 괜찮다', async () => {
  w.conflict('03');
  assert.deepEqual((await broken('display')).map(([, name]) => name).sort(), ['app', 'web']);
});
test('Apicurio가 통과시키는 Protobuf 필드 삭제도 구독자 기준으로 찾는다', async () => {
  w.edit('specs/proto/commerce/wms/v1/outbound_shipped.proto', '  string order_id = 2;', '  reserved 2;\n  reserved "order_id";');
  const [change] = await impact(unlocked(w.catalog()), ENV);
  assert.equal(change.violation, undefined);
  assert.deepEqual(change.users.filter((u) => blocking(u.problems)).map((u) => u.name).sort(), ['inventory', 'notification', 'order']);
});
test('배포 순서: 새 항목이 필요한 사용자는 제공자보다 먼저 배포할 수 없다', async () => {
  w.edit('specs/json-schema/payment.captured.v1.schema.json', '"required": [', '"required": [\n    "method",');
  w.edit('specs/json-schema/payment.captured.v1.schema.json', '"properties": {', '"properties": {\n    "method": { "type": "string" },');
  w.edit('services/spring/order/ojak.yaml', 'commerce.payment.captured.v1: [orderId]', 'commerce.payment.captured.v1: [orderId, method]');
  const catalog = unlocked(w.catalog());
  await registry.publish(catalog.contracts);
  const [found] = (await canIDeploy(catalog, 'order', ENV)).filter((r) => blocking(r.problems));
  assert.equal(found.advice, 'Deploy payment first.');
  assert.ok((await canIDeploy(catalog, 'payment', ENV)).every((r) => !blocking(r.problems)));
  await recordDeployment(catalog, ENV, 'payment', 'v2');
  assert.deepEqual(await broken('order'), []);
});
test('v1을 지우려면 v1을 쓰는 배포가 하나도 없어야 한다', async () => {
  const id = 'commerce.order.cancelled.v1';
  // 아직 v1을 쓰는 cart의 옛 배포를 만든다.
  w.edit('specs/asyncapi/cart.yaml', 'address: commerce.order.confirmed.v1', 'address: commerce.order.confirmed.v1\n  orderCancelled:\n    address: commerce.order.cancelled.v1');
  w.edit('specs/asyncapi/cart.yaml', 'operations:\n', "operations:\n  onOrderCancelled:\n    action: receive\n    channel: { $ref: '#/channels/orderCancelled' }\n    description: 취소한 상품 되돌리기\n");
  await recordDeployment(unlocked(w.catalog()), ENV, 'cart', 'old');
  w.remove(); w = workspace();
  const file = `${w.root}/specs/asyncapi/order.yaml`;
  writeFileSync(file, readFileSync(file, 'utf8').replace(/  publishOrderCancelled:\n(    .*\n)+/, '').replace(/  orderCancelled:\n(    .*\n)+/, '').replace(/    OrderCancelled:\n(      .*\n)+/, ''));
  rmSync(`${w.root}/specs/json-schema/order.cancelled.v1.schema.json`);
  assert.deepEqual(await broken('order'), [[id, 'cart']]);
  const removed = (await impact(unlocked(w.catalog()), ENV)).find((c) => c.id === id);
  assert.deepEqual([removed.removed, removed.users.map((u) => u.name)], [true, ['cart']]);
  await recordDeployment(unlocked(w.catalog()), ENV, 'cart', 'new');
  assert.deepEqual(await broken('order'), []);
});
test('단말은 새 버전을 배포해도 이전 버전을 회수할 때까지 함께 확인한다', async () => {
  // 옛 단말은 작업 목록을 읽는다. 새 단말은 쓰지 않는다.
  const old = unlocked(w.catalog());
  await recordDeployment(old, ENV, 'terminal', '1.0');
  w.edit('terminal/ojak.yaml', '      listMyTasks: all\n', '');
  await recordDeployment(unlocked(w.catalog()), ENV, 'terminal', '2.0');
  w.edit('specs/openapi/wms.yaml', 'operationId: listMyTasks', 'operationId: listTasks');
  const found = () => canIDeploy(unlocked(w.catalog()), 'wms', ENV).then((all) => all.filter((r) => blocking(r.problems)));
  // 처음에 기록한 v1도 남아 있다.
  assert.deepEqual((await found()).map((r) => [r.other, r.revision]), [['terminal', 'v1'], ['terminal', '1.0']]);
  assert.match((await found())[1].advice, /earlier version 1.0 of \S+ is still running/);
  // 스펙에서 이름이 사라진 API도 아직 쓰는 단말을 찾을 수 있다.
  const using = (await users(unlocked(w.catalog()), { id: 'wms-openapi', operation: 'listMyTasks', env: ENV })).users;
  assert.deepEqual(using.flatMap((u) => u.revisions), ['v1', '1.0']);
  await retireDeployment(ENV, 'terminal', 'v1');
  assert.deepEqual(await retireDeployment(ENV, 'terminal', '1.0'), ['2.0']);
  assert.deepEqual(await found(), []);
  await assert.rejects(retireDeployment(ENV, 'terminal', '9.9'), /Recorded versions: 2.0/);
});
test('서버는 배포하는 동안에만 두 버전을 함께 확인한다', async () => {
  const revisions = async () => (await deployed(ENV)).get('shipping').map((r) => r.revision);
  await recordDeployment(unlocked(w.catalog()), ENV, 'shipping', 'v2', { rolling: true });
  assert.deepEqual(await revisions(), ['v1', 'v2']);
  await recordDeployment(unlocked(w.catalog()), ENV, 'shipping', 'v2');
  assert.deepEqual(await revisions(), ['v2']);
});
test('이벤트에 필수 필드를 더하면 이전 메시지를 읽지 못한다고 알린다', async () => {
  const file = 'specs/json-schema/order.confirmed.v1.schema.json';
  w.edit(file, '"required": [', '"required": [\n    "channel",');
  w.edit(file, '"confirmedAt": {', '"channel": { "type": "string" },\n    "confirmedAt": {');
  assert.deepEqual((await requiredInEvents(w.catalog())).map((r) => [r.id, r.fields, r.days > 0]), [['commerce.order.confirmed.v1', ['channel'], true]]);
});
test('MR 보고서에 사용 서비스와 배포 순서를 적는다', async () => {
  w.conflict('02');
  const report = impactMarkdown(await impact(unlocked(w.catalog()), ENV), ENV);
  assert.match(report, /wms-openapi: BREAKING if deployed/);
  assert.match(report, /update and deploy terminal for the new contract first, then deploy wms/);
});
test('깨지는 필드를 이름으로 적고, 배포되지 않은 서비스에는 배포 전에 고칠 곳을 알린다', async () => {
  w.edit('specs/openapi/point.yaml', '      - balance\n      properties:\n        balance:', '      - available\n      properties:\n        available:');
  const env = 'staging', changed = (await impact(unlocked(w.catalog()), env)).filter((c) => c.id === 'point-openapi'), [point] = changed;
  assert.deepEqual(point.breaks.map((p) => p.path), ['getPointBalance response.balance']);
  const user = (name) => point.users.find((u) => u.name === name);
  assert.deepEqual([user('storefront-bff').problems, user('storefront-bff').later.map((p) => p.path)], [[], ['getPointBalance response.balance']]);
  assert.equal(user('order').later, undefined); // 적립금을 예약만 하고 잔액은 읽지 않는다.
  const text = impactMarkdown(changed, env), [{ problems, users: found }] = report(changed, env).contracts;
  assert.match(text, /Breaks code generated from the published version:\n\n- getPointBalance response\.balance: a required field is missing/);
  assert.match(text, /\| storefront-bff \| 프론트팀 \| not deployed \| Not affected now\. Before you deploy it, change its code: getPointBalance response\.balance/);
  assert.match(text, /\| order \| 주문팀 \| not deployed \| OK \|/);
  assert.deepEqual([problems.length, found.find((u) => u.service === 'storefront-bff').problemsWhenDeployed.length], [1, 1]);
});
test('두 저장소가 함께 배포를 시작하면 나중에 기록한 쪽이 멈추고 자기 기록을 되돌린다', async () => {
  const revisions = async (name) => (await deployed(ENV)).get(name).map((r) => r.revision), current = await revisions('wms');
  // 지금 배포된 단말은 작업 목록을 읽지 않는다. 새 단말은 읽고, 새 WMS는 그 API의 이름을 바꾼다.
  const before = workspace();
  before.edit('terminal/ojak.yaml', '      listMyTasks: all\n', '');
  await recordDeployment(unlocked(before.catalog()), ENV, 'terminal', 'without');
  for (const r of await revisions('terminal')) if (r !== 'without') await retireDeployment(ENV, 'terminal', r);
  before.remove();
  const terminal = unlocked(w.catalog()), other = workspace();
  other.edit('specs/openapi/wms.yaml', 'operationId: listMyTasks', 'operationId: listTasks');
  const wms = unlocked(other.catalog()), pass = async (catalog, name) => (await canIDeploy(catalog, name, ENV)).every((r) => !blocking(r.problems));
  assert.deepEqual([await pass(terminal, 'terminal'), await pass(wms, 'wms')], [true, true]);
  terminal.project('terminal').lock = { contracts: { 'wms-openapi': { version: await registry.latest('wms-openapi') } } }; // 이름이 바뀌기 전 스펙으로 만든 코드
  await registry.publish(wms.contracts, wms.contracts.filter((c) => c.artifactId === 'wms-openapi')); // 이 뒤의 시험은 바뀐 계약을 보므로 이 시험을 파일 끝에 둔다.
  other.remove();
  assert.deepEqual(await startDeployment(terminal, ENV, 'terminal', 'reads', true), []);
  assert.deepEqual((await startDeployment(wms, ENV, 'wms', 'renamed', true)).map((r) => [r.contract, r.other, r.revision]), [['wms-openapi', 'terminal', 'reads']]);
  assert.deepEqual(await revisions('wms'), current);
  assert.deepEqual(await revisions('terminal'), ['without', 'reads']);
});
test('필드 하나를 읽는 서비스를 찾고, 배포가 둘이면 하나만 읽어도 알린다', async () => {
  const field = (one, id = 'catalog-openapi', operation = 'getProduct') => users(unlocked(w.catalog()), { id, operation, fields: [one], env: ENV });
  const names = ({ users: found }) => found.map((u) => [u.service, u.reads]);
  const file = 'services/display/ojak.yaml', before = readFileSync(`${w.root}/${file}`, 'utf8');
  assert.deepEqual(names(await field('skus[].price')), [['display', 'yes']]);
  assert.deepEqual(names(await field('skus')), [['display', 'yes']]);
  const barcode = await field('skus[].barcode');
  assert.deepEqual([names(barcode), barcode.notReading], [[], ['display']]);
  // 배포하는 동안에는 이전 배포도 실행 중이다. 이전 배포만 읽는 필드도 나와야 한다.
  assert.match(before, /skus\[\]\.price/);
  w.edit(file, 'skus[].price', 'skus[].barcode');
  await recordDeployment(unlocked(w.catalog()), ENV, 'display', 'v2', { rolling: true });
  for (const one of ['skus[].price', 'skus[].barcode']) assert.deepEqual(names(await field(one)), [['display', 'yes']], one);
  await assert.rejects(field('skus[].prise'), /This field is not in the spec: skus\[\]\.prise\. Did you mean skus\[\]\.price\?/);
  await assert.rejects(field('name', 'catalog-openapi', null), /Give the operation together with fields/);
  const event = await field('lines[].skuId', 'commerce.order.confirmed.v1', null);
  assert.ok(names(event).some(([name, reads]) => name === 'wms' && reads === 'yes') && names(event).some(([, reads]) => reads === 'unknown') && event.notReading.includes('point'));
});
test('ojak users --fields는 필드를 읽는 서비스와 읽지 않는 서비스를 나누어 보인다', () => {
  const run = (...args) => { const r = spawnSync('node', [fileURLToPath(new URL('../ojak.js', import.meta.url)), 'users', ...args, '--env', ENV], { cwd: w.root, encoding: 'utf8' }); return [r.status, r.stdout + r.stderr]; };
  const [status, said] = run('catalog-openapi', 'getProduct', '--fields', 'name, skus[].grade');
  assert.deepEqual([status, /This field is not in the spec/.test(said)], [2, true], said);
  assert.match(run('catalog-openapi', 'getProduct', '--fields', 'categoryId')[1], /^No service reads categoryId\.\nUse the contract without reading it: display\n$/);
  assert.match(run('catalog-openapi', 'getProduct', '--fields', 'name')[1], /^display .*  reads it\n$/);
  assert.match(run('commerce.order.confirmed.v1', '--fields', 'memberId')[1], /unknown: it did not list the fields it reads/);
  assert.match(run('catalog-openapi', 'getProduct', '--fields', ',')[1], /Give at least one field in --fields/);
});
test('쓰던 계약이 없어지면 확인을 멈추지 않고 어디에서 뺄지 알린다', async () => {
  rmSync(`${w.root}/specs/graphql/display.graphql`);
  rmSync(`${w.root}/specs/json-schema/order.confirmed.v1.schema.json`);
  for (const file of ['member.yaml', 'member.overlay.yaml']) rmSync(`${w.root}/specs/openapi/${file}`, { force: true });
  const catalog = w.catalog(), problems = async (name) => (await checkGenerated(catalog, catalog.project(name))).problems.join('\n');
  assert.match(await problems('web'), /^display-graphql is no longer provided\. Remove uses\.display from frontend\/apps\/web\/ojak\.yaml and the code that uses it, and run ojak update web\. To read the version it used, run ojak show display-graphql --version \d+$/m);
  assert.match(await problems('wms'), /^commerce\.order\.confirmed\.v1 is no longer provided\. Remove the subscription from specs\/asyncapi\/wms\.yaml and events in /m);
  const order = await problems('order');
  assert.match(order, /^order publishes commerce\.order\.confirmed\.v1, but its schema file is not in specs\/\. Restore the file/m);
  assert.match(order, /^member-openapi is no longer provided\. Remove uses\.member from /m);
  assert.doesNotMatch(order, /No service named member/);
  const [found] = (await canIDeploy(catalog, 'web', ENV)).filter((r) => r.contract === 'display-graphql');
  assert.deepEqual([found.role, found.problems[0].message, found.advice], ['consumer', 'no longer provided', 'Remove it from web, and run ojak update web.']);
});

test('아무도 깨지지 않는데 레지스트리가 거절하는 변경이면 등록할 명령을 알리고, 깨지는 서비스가 있으면 알리지 않는다', async () => {
  const remove = (file, from) => { const path = `${w.root}/${file}`, text = readFileSync(path, 'utf8'); assert.match(text, from); writeFileSync(path, text.replace(from, '')); };
  // 이 API를 부르는 서비스는 없다.
  remove('specs/openapi/storefront-bff.yaml', /^  \/suggestions:\n(?: {3,}.*\n)+/m);
  const bff = async () => (await impact(unlocked(w.catalog()), ENV)).find((c) => c.id === 'storefront-bff-openapi'), unused = await bff();
  assert.match(whenRefused(unused), /ojak publish --allow-breaking storefront-bff-openapi --reason/);
  assert.match(impactMarkdown([unused], ENV), /No deployed service breaks\..*--allow-breaking storefront-bff-openapi/);
  assert.equal(report([unused], ENV).contracts[0].whenRefused, whenRefused(unused));
  await registry.publish(w.catalog().contracts, w.catalog().contracts.filter((c) => c.artifactId === unused.id), { allowBreaking: unused.id, reason: 'nobody calls it' });
  assert.equal(await bff(), undefined, '안내한 명령을 실행하면 다시 확인할 때 통과한다');
  w.conflict('02');
  const used = (await impact(unlocked(w.catalog()), ENV)).find((c) => c.id === 'wms-openapi');
  assert.equal(whenRefused(used), undefined);
});

test('GraphQL도 배포한 쿼리에서 부르는 조회와 고른 필드를 읽어, 그 조회나 필드를 쓰는 서비스만 찾는다', async () => {
  const catalog = w.catalog(), id = 'display-graphql', find = async (operation, fields) => { const r = await users(catalog, { id, operation, fields, env: ENV }); return [r.users.map((u) => u.service), r.notReading]; };
  assert.deepEqual(await find('page'), [['app', 'web'], undefined]);
  assert.deepEqual(await find('savePageDraft'), [['backoffice'], undefined]);
  const [app] = (await users(catalog, { id, operation: 'page', env: ENV })).users;
  assert.ok(app.fields.page.includes('sections[].products[].price'));
  assert.deepEqual(await find('page', ['sections[].products[].price']), [['app', 'web'], []]);
  assert.deepEqual(await find('page', ['sections[].products[].imageUrl']), [[], ['app', 'web']]);
  await assert.rejects(find('page', ['price']), /not in the spec: price\. It is inside another field: sections\[\]\.products\[\]\.price/);
  await assert.rejects(find(undefined, ['title']), /operation/);
});

test('포털 서버에 쿼리 파일이 없는 외부 클라이언트는 배포 기록의 쿼리로 쓰는 서비스를 찾는다', () => {
  const root = mkdtempSync(`${tmpdir()}/portal-`);
  try {
    mkdirSync(`${root}/platform/external`, { recursive: true });
    for (const name of ['app', 'backoffice']) cpSync(`${w.root}/platform/external/${name}.yaml`, `${root}/platform/external/${name}.yaml`);
    const lib = fileURLToPath(new URL('../lib', import.meta.url));
    const code = `import { openEverything } from '${lib}/catalog.js'; import { portalData } from '${lib}/portal.js';
      console.log(JSON.stringify(portalData(await openEverything('${ENV}', { published: true })).graphql.map((q) => [q.operation, q.users.map((u) => u.service)])));`;
    const r = spawnSync('node', ['--input-type=module', '-e', code], { cwd: root, encoding: 'utf8', env: { ...process.env, OJAK_ROOT: root } });
    assert.equal(r.status, 0, r.stderr);
    const found = Object.fromEntries(JSON.parse(r.stdout));
    assert.deepEqual([found.page.sort(), found.savePageDraft], [['app', 'web'], ['backoffice']]);
  } finally { rmSync(root, { recursive: true }); }
});

test('배포된 서비스가 읽는 선택 필드가 없어지면 깨지지 않더라도 제목에서 경고를 알린다', () => {
  const user = (problems) => ({ name: 'web', deployed: '1', problems }), change = (...users) => ({ id: 'display-openapi', owner: 'display', isNew: false, users });
  const warned = change(user([{ level: 'warn', path: 'getHome response.badge', message: 'an optional field is missing' }]), user([]));
  assert.match(impactMarkdown([warned], ENV), /### display-openapi: no structural break, check the warnings \(1\)\n/);
  assert.match(impactMarkdown([change(user([]))], ENV), /### display-openapi: safe\n/);
});
