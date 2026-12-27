import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { SOURCE, workspace } from './support.js';
import { checkGenerated, generate } from '../lib/generation/codegen.js';
import { LANGUAGES } from '../lib/languages/index.js';

let w;
const file = (path) => readFileSync(`${w.root}/${path}`, 'utf8');
const has = (path) => existsSync(`${w.root}/${path}`);
const put = (path, text) => { mkdirSync(dirname(`${w.root}/${path}`), { recursive: true }); writeFileSync(`${w.root}/${path}`, text); };
const names = () => w.catalog().projects.filter((p) => !p.external).map((p) => p.name);
const make = async (...services) => { const catalog = w.catalog(); return generate(catalog, services.map((n) => catalog.project(n)), { source: 'local' }); };
const problems = async (name) => { const catalog = w.catalog(); return (await checkGenerated(catalog, catalog.project(name))).problems; };
beforeEach(() => { w?.remove(); w = workspace(); });
after(() => w.remove());

const web = (service, output) => `service: ${service}\nlanguage: typescript\noutput: ${output}\nuses:\n  catalog:\n    apis: { getProduct: [name] }\n`;

test('ojak.yaml을 깊이에 상관없이 찾고, 받은 패키지와 빌드 결과와 안에 든 다른 저장소는 보지 않는다', () => {
  const before = names();
  put('apps/backend/domains/sales/src/deep/ojak.yaml', web('deep', 'src/clients'));
  for (const dir of ['node_modules/x', 'apps/a/node_modules/x', 'apps/b/build/resources', 'apps/c/target', 'web/dist', '.cache/x', 'vendor/x', 'modules/other/services/y']) put(`${dir}/ojak.yaml`, web('hidden', 'src'));
  put('modules/other/.git', 'gitdir: ../../.git/modules/other\n');
  assert.deepEqual(names().sort(), [...before, 'deep'].sort());
  assert.equal(w.catalog().project('deep').dir, 'apps/backend/domains/sales/src/deep');
});

test('같은 서비스 이름을 두 파일에 적으면 두 파일을 알려 준다', () => {
  put('apps/a/b/c/d/ojak.yaml', web('display', 'src'));
  assert.throws(() => w.catalog(), /display is written in two files: apps\/a\/b\/c\/d\/ojak\.yaml, services\/display\/ojak\.yaml/);
});

test('두 서비스의 생성 위치가 겹치면 파일을 쓰기 전에 알리고, ojak check도 실패한다', async () => {
  put('apps/one/ojak.yaml', web('one', 'src/clients'));
  await make('one');
  const lock = file('apps/one/ojak.lock.json'), client = 'apps/one/src/clients/catalog/generated/index.ts';
  put('apps/two/ojak.yaml', web('two', '../one/src/clients'));
  await assert.rejects(make('two'), /the API code of catalog would be written to a place that one also uses: apps\/one\/src\/clients\/catalog\/generated\. Give each service its own output/);
  assert.ok(!has('apps/two/ojak.lock.json') && has(client) && file('apps/one/ojak.lock.json') === lock);
  assert.match((await problems('one')).join('\n'), /that two also uses[\s\S]*the connection file would be written to a place that two also uses/);
  put('apps/two/ojak.yaml', web('two', '../two-clients'));
  await make('two');
  assert.deepEqual(await problems('one'), []);
});

test('이벤트 폴더가 겹쳐도 알리고, 브라우저 앱이 http.ts를 함께 쓰는 것은 막지 않는다', async () => {
  const order = file('services/spring/order/ojak.yaml'), wms = file('services/spring/wms/ojak.yaml');
  put('services/spring/order/ojak.yaml', order.replace('eventsOutput: events/src/main', 'eventsOutput: ../events/src/main'));
  put('services/spring/wms/ojak.yaml', wms.replace('eventsOutput: events/src/main', 'eventsOutput: ../events/src/main'));
  await assert.rejects(make('order'), /the event code would be written to a place that wms also uses: services\/spring\/events\/src\/main/);
  put('services/spring/order/ojak.yaml', order);
  put('services/spring/wms/ojak.yaml', wms);
  for (const name of ['shop', 'admin']) put(`frontend/apps/${name}/ojak.yaml`, `service: ${name}\nlanguage: typescript\nclient: fetch\noutput: src/api\nowned: ../../packages/http/src/http.ts\nuses:\n  storefront-bff:\n    apis: { getMyPage: all }\n`);
  await make('shop', 'admin');
  assert.deepEqual(await problems('shop'), []);
});

test('직접 쓴 파일이 있는 곳에는 생성하지 않고, 실패하면 이전 생성 파일을 그대로 둔다', async () => {
  put('apps/one/ojak.yaml', web('one', 'src/clients'));
  await make('one');
  const lock = file('apps/one/ojak.lock.json');
  put('apps/one/src/adapter/catalog/generated/index.ts', 'export const mine = 1;\n');
  put('apps/one/ojak.yaml', web('one', 'src/adapter'));
  await assert.rejects(make('one'), /are not in ojak\.lock\.json, and generating would overwrite them: src\/adapter\/catalog\/generated\/index\.ts\n/);
  assert.equal(file('apps/one/src/adapter/catalog/generated/index.ts'), 'export const mine = 1;\n');
  assert.ok(has('apps/one/src/clients/catalog/generated/index.ts') && file('apps/one/ojak.lock.json') === lock);
});

test('Go: out 모듈마다 go.mod가 있어도 가장 가까운 모듈로 import하고 빌드된다', async () => {
  const dir = 'apps/go/shop', gateway = `\nrequire gitlab.example.com/commerce/platform/platform/runtime/go v0.0.0\nreplace gitlab.example.com/commerce/platform/platform/runtime/go => ${SOURCE}platform/runtime/go\n`;
  const manifest = (owned) => put(`${dir}/ojak.yaml`, `service: shop\nlanguage: go\noutput: internal/generated\n${owned}uses:\n  catalog:\n    apis: { getProduct: [name] }\n  point:\n    output: adapters/point/generated\n    apis: { getPointBalance: all }\n`);
  manifest('');
  put(`${dir}/go.mod`, `module example.com/shop\n\ngo 1.24\n${gateway}`);
  put(`${dir}/adapters/point/go.mod`, 'module example.com/shop/adapters/point\n\ngo 1.24\n');
  const [first] = await make('shop');
  assert.match(first.missing, /^For adapters\/point\/generated: Install the common package/);
  assert.match(file(`${dir}/adapters/point/clients/clients.go`), /"example\.com\/shop\/adapters\/point\/generated\/point"/);
  assert.match(file(`${dir}/internal/clients/clients.go`), /"example\.com\/shop\/internal\/generated\/catalog"/);
  assert.deepEqual(first.requires, []);

  put(`${dir}/adapters/point/go.mod`, `module example.com/shop/adapters/point\n\ngo 1.24\n${gateway}`);
  manifest('owned: cmd/clients/clients.go\n');
  const [second] = await make('shop');
  assert.equal(second.missing, undefined);
  assert.match(file(`${dir}/cmd/clients/clients.go`), /"example\.com\/shop\/adapters\/point\/generated\/point"/);
  assert.equal(second.requires.length, 1);
  const command = /go mod edit (\S+) (\S+), or list both/.exec(second.requires[0]);
  assert.deepEqual(command.slice(1), ['-require=example.com/shop/adapters/point@v0.0.0', '-replace=example.com/shop/adapters/point=./adapters/point']);
  const go = (cwd, ...args) => execFileSync('go', args, { cwd: `${w.root}/${cwd}`, encoding: 'utf8', stdio: 'pipe', env: { ...process.env, GOFLAGS: '-mod=mod' } });
  go(dir, 'mod', 'edit', ...command.slice(1));
  go(dir, 'build', './...');
  go(`${dir}/adapters/point`, 'build', './...');
  assert.deepEqual((await make('shop'))[0].requires, []);
});

test('Go: go.work에 두 모듈이 있으면 더 할 일을 알리지 않는다', async () => {
  put('go.work', 'go 1.24\n\nuse (\n\t./apps/shop\n\t./apps/shop/point\n)\n');
  put('apps/shop/go.mod', 'module example.com/shop\n');
  put('apps/shop/point/go.mod', 'module example.com/point\n');
  put('apps/shop/ojak.yaml', 'service: shop\nlanguage: go\nowned: cmd/clients.go\nuses:\n  point:\n    output: point/generated\n    apis: { getPointBalance: all }\n');
  assert.deepEqual((await make('shop'))[0].requires, []);
  assert.match(file('apps/shop/cmd/clients.go'), /"example\.com\/point\/generated\/point"/);
});

test('Rust: 한 workspace에서 crate 이름이 겹치면 알리고, package로 이름을 바꾼다', async () => {
  const crate = (name, extra = '', events = '') => { put(`crates/${name}/Cargo.toml`, `[package]\nname = "${name}"\n`); put(`crates/${name}/ojak.yaml`, `service: ${name}\nlanguage: rust\noutput: generated\n${events}uses:\n  catalog:\n${extra}    apis: { getProduct: [name] }\n`); };
  crate('one'); crate('two');
  await make('one', 'two');
  put('Cargo.toml', '[workspace]\nmembers = ["crates/*"]\n');
  await assert.rejects(make('two'), /two crates with the same name in one workspace: the crate catalog_client is also generated for one\. Set package/);
  crate('two', '    package: two_catalog_client\n    output: ../two-adapter/generated\n');
  put('crates/two-adapter/Cargo.toml', '[package]\nname = "two-adapter"\n');
  await make('two');
  assert.match(file('crates/two-adapter/generated/catalog-client/Cargo.toml'), /^name = "two_catalog_client"$/m);
  crate('two', '    package: renamed\n    output: ../two-adapter/generated\n');
  assert.match((await problems('two')).join(), /crate name of \.\.\/two-adapter\/generated\/catalog-client in ojak\.yaml changed/);
  const catalog = w.catalog();
  assert.match(LANGUAGES.rust.addSnippet(catalog.project('two'), 'catalog', '', `${catalog.root}/`, catalog.docs.get('catalog-openapi')), /add to crates\/two-adapter\/Cargo\.toml:\ncatalog_client = \{ path = "generated\/catalog-client", .*package = "renamed" \}/);
});

test('Kotlin: 따로 만든 모듈의 빌드 파일에 공통 패키지가 없으면 그 모듈을 알려 준다', async () => {
  const dir = 'services/spring/order';
  put(`${dir}/infrastructure/build.gradle.kts`, 'dependencies { implementation(project(":gateway")) }\n');
  put(`${dir}/out-payment/build.gradle.kts`, '\n');
  w.edit(`${dir}/ojak.yaml`, '  payment:\n', '  payment:\n    output: out-payment/src/main/kotlin\n');
  assert.match((await make('order'))[0].missing, /^For out-payment\/src\/main\/kotlin: Add the common package to your build file/);
  cpSync(`${w.root}/${dir}/infrastructure/build.gradle.kts`, `${w.root}/${dir}/out-payment/build.gradle.kts`);
  assert.equal((await make('order'))[0].missing, undefined);
});
