// 서비스마다 저장소가 나뉜 경우. 각 저장소에는 자기 스펙과 ojak.yaml만 있다.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dropGroups, linkJars } from './support.js';

const ROOT = fileURLToPath(new URL('../../examples/commerce/', import.meta.url)), work = mkdtempSync(join(tmpdir(), 'split-'));
const env = { ...process.env, REGISTRY_GROUP: `test-split-${process.pid}`, XDG_CACHE_HOME: `${work}/cache`, OJAK_ROOT: '' };
linkJars(env.XDG_CACHE_HOME);
const catalog = `${work}/catalog`, core = `${work}/core`, terminal = `${work}/terminal`, front = `${work}/front`;
const ojak = (cwd, ...args) => ojakIn({}, cwd, ...args);
const ojakIn = (ci, cwd, ...args) => { const r = spawnSync('node', [`${ROOT}platform/ojak.js`, ...args], { cwd, env: { ...env, ...ci }, encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr }; };
const ok = (r) => { assert.equal(r.code, 0, r.out); return r.out; };
const edit = (file, from, to) => { const text = readFileSync(file, 'utf8'); assert.ok(text.includes(from)); writeFileSync(file, text.replace(from, to)); };
const repo = (dir, files) => {
  mkdirSync(`${dir}/.git`, { recursive: true });
  for (const [from, to] of files) cpSync(`${ROOT}${from}`, `${dir}/${to ?? from}`, { recursive: true });
};

before(() => {
  repo(catalog, [['platform/external/catalog.yaml', 'ojak.yaml'], ['specs/openapi/catalog.yaml'], ['specs/openapi/catalog.overlay.yaml'], ['specs/json-schema/catalog.product-changed.v1.schema.json']]);
  // 한 저장소에 서비스가 여럿인 경우
  repo(core, [['services/spring/wms/ojak.yaml', 'services/wms/ojak.yaml'], ['services/spring/payment/ojak.yaml', 'services/payment/ojak.yaml'], ['specs/openapi/wms.yaml'], ['specs/openapi/wms.overlay.yaml'], ['specs/openapi/payment.yaml'], ['specs/openapi/payment.overlay.yaml']]);
  repo(terminal, [['terminal/ojak.yaml', 'ojak.yaml']]);
  repo(front, [['platform/external/search.yaml', 'ojak.yaml']]);
  writeFileSync(`${front}/ojak.yaml`, 'service: front\nlanguage: typescript\noutput: src/clients\nuses:\n  catalog:\n    apis: [getProduct]\n');
  ok(ojak(catalog, 'publish')); ok(ojak(core, 'publish'));
  ok(ojak(catalog, 'record-deploy', 'catalog', '--env', 'prod'));
  ok(ojak(terminal, 'record-deploy', 'terminal', '--env', 'prod'));
});
after(async () => { rmSync(work, { recursive: true, force: true }); await dropGroups(env.REGISTRY_GROUP); });

test('다른 저장소의 서비스가 깨지는 변경을 찾는다', () => {
  const spec = `${core}/specs/openapi/wms.yaml`, original = readFileSync(spec, 'utf8');
  writeFileSync(spec, original.replaceAll('remainingQuantity', 'remaining'));
  const r = ojak(core, 'impact', '--env', 'prod');
  writeFileSync(spec, original);
  assert.equal(r.code, 1);
  assert.match(r.out, /terminal \| 물류팀 \| 1 \| BREAKING/);
});

test('포털의 목록에는 계약만 등록하고 아직 배포하지 않은 서비스도 있다', () => {
  // 플랫폼 저장소에는 서비스의 스펙이 없다. core의 두 서비스는 계약만 등록했다.
  const code = `import { openEverything } from '${ROOT}platform/lib/catalog.js'; import { portalData } from '${ROOT}platform/lib/portal.js';
    const { services, apis } = portalData(await openEverything(undefined, { published: true }));
    console.log(JSON.stringify({ services: services.map((s) => [s.id, s.recorded]), used: apis.some((a) => a.service === 'wms' && a.users.some((u) => u.service === 'terminal')) }));`;
  repo(`${work}/platform-repo`, [['platform/portal/package.json']]);
  const r = spawnSync('node', ['--input-type=module', '-e', code], { cwd: `${work}/platform-repo`, env: { ...env, OJAK_ROOT: `${work}/platform-repo` }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { services: [['catalog', true], ['payment', false], ['terminal', true], ['wms', false]], used: true });
});

test('자기 스펙만 등록하고 다른 저장소의 계약은 건드리지 않는다', () => {
  assert.match(ok(ojak(core, 'publish')), /0 new, 0 new versions, 2 unchanged/);
});

test('잇달아 병합된 앞선 커밋은 등록과 배포를 건너뛰고, 이미 등록한 커밋은 다시 배포할 수 있다', () => {
  const dir = `${work}/origin`, git = (...args) => { const r = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  mkdirSync(dir); git('init', '-q', '-b', 'main'); git('remote', 'add', 'origin', dir);
  const [first] = ['1', '2'].map((m) => { git('commit', '-q', '--allow-empty', '-m', m); return git('rev-parse', 'HEAD'); });
  const ci = { CI_COMMIT_SHA: first, CI_COMMIT_BRANCH: 'main', CI_DEFAULT_BRANCH: 'main', CI_PROJECT_DIR: dir };
  const record = ['record-deploy', 'catalog', '--env', 'prod', '--revision', 'c1', '--rolling'], check = ['can-i-deploy', 'catalog', '--env', 'prod'];
  for (const args of [check, record]) ok(ojakIn(ci, catalog, ...args));

  const spec = `${catalog}/specs/openapi/catalog.yaml`, original = readFileSync(spec, 'utf8');
  writeFileSync(spec, original.replace('version: 1.0.0', 'version: 1.0.0\n  description: 앞선 커밋'));
  assert.match(ok(ojakIn(ci, catalog, 'publish')), /newer commit/);
  for (const args of [check, record]) {
    const r = ojakIn(ci, catalog, ...args);
    assert.deepEqual([r.code, /contracts of this commit are not published, so it is not deployed/.test(r.out)], [75, true], r.out);
  }
  // MR에서는 아직 등록하지 않은 계약으로 확인하는 것이 정상이다.
  ok(ojakIn({ ...ci, CI_COMMIT_BRANCH: '' }, catalog, ...check));
  writeFileSync(spec, original);
});

test('소유하지 않은 서비스와 승인받지 않은 API를 CI의 ojak check에서 알린다', () => {
  assert.match(ojakIn({ CI_PROJECT_PATH: 'commerce/point' }, catalog, 'check').out, /does not own these services: catalog/);
  const config = `${front}/ojak.yaml`, original = readFileSync(config, 'utf8');
  ok(ojak(front, 'update'));
  edit(config, '[getProduct]', '[getProduct, createProduct]');
  assert.match(ok(ojak(front, 'update')), /need approval: createProduct[\s\S]*Open an MR/);
  const r = ojak(front, 'check');
  assert.equal(r.code, 1);
  assert.match(r.out, /need approval: createProduct/);
  assert.doesNotMatch(r.out, /commit the changed files/);
  writeFileSync(config, original);
  ok(ojak(front, 'update'));
});

test('프로젝트를 새로 설정하면 설치할 공통 패키지와 고치지 않은 CI 파일을 알려 준다', () => {
  const dir = `${work}/fresh`;
  repo(dir, []);
  rmSync(`${dir}/.git`, { recursive: true });
  writeFileSync(`${dir}/package.json`, '{"type":"module"}');
  writeFileSync(`${dir}/.gitlab-ci.yml`, 'stages: [test]\n');
  const hint = () => ok(ojak(dir, 'init'));
  assert.match(hint(), /\.gitlab-ci\.yml was not changed[\s\S]*file: \/platform\/ci\/verify\.yml[\s\S]*Also add these to stages[^\n]*: build/);
  assert.equal(readFileSync(`${dir}/.gitlab-ci.yml`, 'utf8'), 'stages: [test]\n');
  writeFileSync(`${dir}/.gitlab-ci.yml`, 'stages: [test, build]\n');
  assert.doesNotMatch(hint(), /stages/);
  writeFileSync(`${dir}/.gitlab-ci.yml`, 'include:\n  - local: a.yml\n');
  assert.match(hint(), /If an included file declares stages/);
  assert.match(ok(ojak(dir, 'add', 'catalog-api', '--operations', 'getProduct')), /npm install @commerce\/gateway@\d/);
  writeFileSync(`${dir}/package.json`, '{"type":"module","dependencies":{"@commerce/gateway":"1.0.0"}}');
  assert.doesNotMatch(ok(ojak(dir, 'add', 'catalog-api', '--operations', 'batchGetSkus')), /npm install/);
});

test('제안은 합의와 구현이 끝날 때까지 배포를 막는다', () => {
  const spec = `${catalog}/specs/openapi/catalog.yaml`, original = readFileSync(spec, 'utf8'), deploy = () => ojak(front, 'can-i-deploy', 'front', '--env', 'prod');
  ok(ojak(front, 'update'));
  ok(deploy());
  edit(spec, '  /skus/batch-get:\n', `  /products/{productId}/related:
    get:
      operationId: getRelated
      parameters: [{ name: productId, in: path, required: true, schema: { type: string } }]
      responses: { '200': { description: 정상, content: { application/json: { schema: { type: object, properties: { ids: { type: array, items: { type: string } } } } } } } }
  /skus/batch-get:\n`);
  const overlay = `${catalog}/specs/openapi/catalog.overlay.yaml`, agreed = readFileSync(overlay, 'utf8');
  writeFileSync(overlay, `${agreed}  - target: $.paths['/products/{productId}/related'].get\n    update: { x-draft: [front] }\n`);
  assert.match(ok(ojak(catalog, 'propose', 'related', '--url', 'https://gitlab.example.com/x/-/merge_requests/1')), /revision 1/);
  assert.match(ok(ojak(front, 'check')), /Generated code matches/); // 제안은 다른 서비스에 영향을 주지 않는다.
  const proposal = readFileSync(spec, 'utf8'), drafted = readFileSync(overlay, 'utf8'); // 제안과 상관없는 변경은 등록할 수 있어야 한다.
  writeFileSync(overlay, agreed);
  writeFileSync(spec, original.replace('version: 1.0.0', 'version: 1.0.0\n  description: 상품과 가격'));
  assert.doesNotMatch(ok(ojak(catalog, 'impact', '--env', 'prod')), /violates a publishing rule/);
  ok(ojak(catalog, 'publish'));
  writeFileSync(spec, proposal); writeFileSync(overlay, drafted);
  ok(ojak(front, 'add', 'catalog-api', '--proposal', 'related', '--operations', 'getRelated'));
  assert.match(deploy().out, /proposal that is not merged yet/);

  edit(spec, 'properties: { ids:', 'properties: { productIds:');
  assert.match(ok(ojak(catalog, 'propose', 'related')), /revision 2/);
  assert.match(ok(ojak(front, 'check')), /new versions are available/);
  assert.match(ok(ojak(catalog, 'proposals')), /revision 2 {2}in review {2}https/);

  ok(ojak(catalog, 'publish')); // 합의한 MR을 병합
  assert.match(ok(ojak(catalog, 'proposals')), /merged/);
  const compared = ok(ojak(front, 'diff', 'catalog-api')); // 버전을 적지 않으면 코드를 만든 버전부터 견준다.
  assert.match(compared, /Code for version proposal-related\.\d+/);
  assert.match(ok(ojak(front, 'update')), /To see what changed, including changes in meaning that still compile: ojak diff catalog-openapi --from proposal-related\.\d+ --caller front/);
  assert.match(ok(ojak(front, 'diff', 'catalog-api')), /The code of front was generated from version \d+, which is the latest/);
  assert.match(ojak(front, 'diff', 'order-api').out, /--from is missing, and front has no code generated from order-openapi.*ojak show order-openapi --versions/);
  assert.match(ojak(front, 'diff', 'catalog-api', '--caller', 'frnt').out, /front/);
  ok(ojak(catalog, 'record-deploy', 'catalog', '--env', 'prod'));
  const waiting = deploy();
  assert.equal(waiting.code, 1);
  assert.match(waiting.out, /not implemented yet[\s\S]*Wait until catalog implements this API/);

  writeFileSync(overlay, agreed);
  ok(ojak(catalog, 'publish')); ok(ojak(catalog, 'record-deploy', 'catalog', '--env', 'prod'));
  ok(deploy());
  assert.match(ok(ojak(catalog, 'proposals')), /merged/); // 구현을 마치며 스펙이 더 바뀌어도 그대로다.
});
