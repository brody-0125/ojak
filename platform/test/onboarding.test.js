// 처음 설정하고 매일 쓸 때의 안내: 서버 주소, 이름 제안, 에이전트 규칙 갱신, 커밋 훅, 상태 확인, 모의 서버 주소, 알림 구분
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { after, test } from 'node:test';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { parse } from 'yaml';
import { SOURCE, linkJars } from './support.js';
import { addressOf, sourceOf } from '../lib/addresses.js';
import { read } from '../lib/cli.js';
import { init } from '../lib/init.js';
import { distance, nearest } from '../lib/discovery/near.js';
import { block, hook, hookState, refresh, rulesState } from '../lib/rules.js';
import { touched } from '../lib/touched.js';

const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const git = (dir, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dir, encoding: 'utf8' });
function repository(files = {}) {
  const dir = mkdtempSync(`${tmpdir()}/onboarding-`);
  made.push(dir);
  git(dir, 'init', '-q');
  for (const [file, text] of Object.entries(files)) { mkdirSync(`${dir}/${file}`.replace(/\/[^/]*$/, ''), { recursive: true }); writeFileSync(`${dir}/${file}`, text); }
  if (Object.keys(files).length) { git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'first'); }
  return dir;
}
const agents = (dir) => readFileSync(`${dir}/AGENTS.md`, 'utf8');
/** 레지스트리에서 읽는 별도 저장소에서 실행한다. */
const run = (dir, line, env = {}) => { const r = spawnSync('node', [`${SOURCE}platform/ojak.js`, ...line.split(' ')], { cwd: dir, encoding: 'utf8', env: { ...process.env, CI: '', OJAK_ROOT: '', REGISTRY_GROUP: 'commerce', ...env } }); return { code: r.status, out: r.stdout, err: r.stderr }; };
const LOGGED_OUT = { OJAK_CLIENT_ID: '', OJAK_CLIENT_SECRET: '', XDG_CONFIG_HOME: '/nonexistent' };

test('주소는 환경 변수, policy.yaml, 예시 환경의 순서로 정한다', () => {
  const addresses = { registry: 'https://registry.example.com/' };
  assert.equal(addressOf('registry', { REGISTRY_URL: 'http://localhost:1' }, addresses), 'http://localhost:1');
  assert.equal(addressOf('registry', { REGISTRY_URL: '' }, addresses), 'https://registry.example.com');
  assert.equal(addressOf('mock server', {}, addresses), 'http://localhost:8586');
  assert.match(sourceOf('registry', { REGISTRY_URL: 'x' }), /^fix the environment variable REGISTRY_URL$/);
  assert.match(sourceOf('Keycloak', {}), /KEYCLOAK_REALM_URL.*addresses\.keycloakRealm/);
  assert.equal(sourceOf('issuer', {}), undefined);
  // 배포하는 파일에는 다섯 주소가 모두 있어야 한다.
  assert.deepEqual(Object.keys(parse(readFileSync(`${SOURCE}platform/policy.yaml`, 'utf8')).addresses), ['registry', 'keycloakRealm', 'mockServer', 'portal', 'tempo']);
});

test('가까운 이름만 제안한다', () => {
  assert.equal(distance('shwo', 'show'), 1);
  const commands = ['search', 'show', 'users', 'update', 'usage'], contracts = ['catalog-openapi', 'catalog-asyncapi', 'cart-openapi'];
  assert.deepEqual(['serch', 'shwo', 'nope', 'us'].map((w) => nearest(w, commands)), ['search', 'show', undefined, undefined]);
  assert.deepEqual(['catalgo-openapi', 'catalog', 'zzz'].map((w) => nearest(w, contracts)), ['catalog-openapi', 'catalog-openapi', undefined]);
  assert.throws(() => read(['serch']), (e) => e.expected && /Did you mean search\?/.test(e.message) && !/Get started/.test(e.message));
  assert.throws(() => read(['nope']), /Get started/);
});

test('서비스 이름은 원격 저장소의 이름을 쓰고, 저장소 안쪽 폴더와 원격이 없는 저장소에서는 폴더 이름을 쓴다', () => {
  const serviceOf = (dir, options = {}) => { init(options, { project: 'a/b', ref: 'main', image: 'x' }, dir); return parse(readFileSync(`${dir}/ojak.yaml`, 'utf8')).service; };
  for (const [origin, expected] of [['git@gitlab.example.com:commerce/reward.git', 'reward'], ['https://gitlab.example.com/commerce/order-api', 'order-api'], ['ssh://git@gitlab.example.com:22/a/b/point.git/', 'point']]) {
    const dir = repository({ 'package.json': '{}' });
    git(dir, 'remote', 'add', 'origin', origin);
    assert.equal(serviceOf(dir), expected);
  }
  const dir = repository({ 'package.json': '{}', 'services/gift/package.json': '{}' });
  assert.equal(serviceOf(dir), dir.split('/').at(-1));
  git(dir, 'remote', 'add', 'origin', 'https://gitlab.example.com/commerce/shop.git');
  assert.equal(serviceOf(`${dir}/services/gift`), 'gift');
  const named = repository({ 'package.json': '{}' });
  git(named, 'remote', 'add', 'origin', 'https://gitlab.example.com/commerce/shop.git');
  assert.equal(serviceOf(named, { service: 'other' }), 'other');
});

test('필드를 선언할 API를 적지 않으면 고를 수 있는 API를 알려 준다', () => {
  const dir = repository({ 'package.json': '{}' });
  const { code, err } = run(dir, 'fields catalog-api');
  assert.equal(code, 2);
  assert.match(err, /The operationId is missing\. APIs of catalog-openapi: getProduct, .*batchGetSkus/);
});

test('처음 만든 규칙에는 표시가 있고, 다시 갱신해도 바뀌지 않는다', () => {
  const dir = repository({ 'package.json': '{}', 'AGENTS.md': '# Team\n\nOur own rule.\n' });
  const { outdated } = init({ service: 'sample' }, { project: 'a/b', ref: 'main', image: 'x' }, dir);
  assert.deepEqual([outdated, rulesState(dir), hookState(dir)], [false, 'current', 'current']);
  const before = agents(dir);
  assert.ok(before.startsWith('# Team\n\nOur own rule.\n\n<!-- ojak:start '));
  assert.deepEqual(refresh(dir), { changed: [], notes: [] });
  assert.equal(agents(dir), before);
});

test('표시 안쪽만 새 규칙으로 바꾸고 팀이 쓴 글은 그대로 둔다', () => {
  const old = block().replace('Do not write code', 'Never write code'), dir = repository({ 'AGENTS.md': `# Team\n\nBefore.\n\n${old}\n## After\n\nojak stays.\n` });
  assert.equal(rulesState(dir), 'old');
  assert.deepEqual(refresh(dir).changed, ['AGENTS.md', '.ojak/ojak.schema.json']);
  assert.equal(agents(dir), `# Team\n\nBefore.\n\n${block()}\n## After\n\nojak stays.\n`);
  // Windows에서 받은 줄바꿈은 다른 내용으로 보지 않는다.
  writeFileSync(`${dir}/AGENTS.md`, agents(dir).replaceAll('\n', '\r\n'));
  assert.equal(rulesState(dir), 'current');
});

test('표시가 없는 이전 규칙은 커밋한 뒤에만 절 전체를 바꾼다', () => {
  const dir = repository({ 'AGENTS.md': '# Team\n\n## Service integration rules\n\nOld.\n\n### Planning\n\n```sh\n# not a heading\n```\n\nOld too.\n\n## Ours\n\nKeep.\n' });
  assert.equal(rulesState(dir), 'unmarked');
  writeFileSync(`${dir}/AGENTS.md`, `${agents(dir)}\nNot committed.\n`);
  const before = agents(dir);
  assert.throws(() => refresh(dir), (e) => e.expected && /Commit AGENTS\.md first/.test(e.message));
  assert.equal(agents(dir), before);
  git(dir, 'commit', '-qam', 'second');
  const { changed, notes } = refresh(dir);
  assert.deepEqual([changed, notes.length], [['AGENTS.md', '.ojak/ojak.schema.json'], 1]);
  assert.equal(agents(dir), `# Team\n\n${block()}\n## Ours\n\nKeep.\n\nNot committed.\n`);
});

test('더 새로운 ojak이 만든 규칙과 끝 표시가 없는 규칙은 바꾸지 않는다', () => {
  const dir = repository({ 'AGENTS.md': block().replace(/ojak:start [\d.]+\./, 'ojak:start 99.0.0.') });
  assert.equal(rulesState(dir), 'newer');
  assert.throws(() => refresh(dir), /Update ojak/);
  writeFileSync(`${dir}/AGENTS.md`, block().replace('<!-- ojak:end -->', ''));
  assert.throws(() => refresh(dir), (e) => e.expected && /without ojak:end/.test(e.message));
});

test('ojak이 만든 이전 훅만 갱신하고 팀이 고친 훅은 그대로 둔다', () => {
  // 바로 앞 버전이 만든 훅. GraphQL 쿼리를 고친 커밋은 확인하지 않았다.
  const old = hook().replace(', GraphQL queries', '').replace('generated/)|\\.(graphqls?|gql)$', 'generated/)'), dir = repository({ 'AGENTS.md': block(), '.githooks/pre-commit': old });
  assert.equal(hookState(dir), 'old');
  assert.deepEqual(refresh(dir).changed, ['.githooks/pre-commit', '.ojak/ojak.schema.json']);
  assert.equal(hookState(dir), 'current');
  writeFileSync(`${dir}/.githooks/pre-commit`, `${old}npm test\n`);
  assert.deepEqual([hookState(dir), refresh(dir).changed, refresh(dir).notes.length], ['edited', [], 1]);
});

test('로그인하지 않았으면 훅은 커밋을 허용하고, 직접 실행하거나 CI에서는 실패한다', () => {
  const dir = repository({ 'ojak.yaml': 'service: sample\nlanguage: go\n' });
  const { code, err } = run(dir, 'check', { ...LOGGED_OUT, OJAK_HOOK: '1' });
  assert.equal(code, 0, err);
  assert.match(err, /You need to log in[\s\S]*the commit goes through/);
  assert.equal(run(dir, 'check', LOGGED_OUT).code, 2);
  assert.equal(run(dir, 'check', { ...LOGGED_OUT, OJAK_HOOK: '1', CI: 'true' }).code, 2);
  // 훅을 거친 실제 커밋도 확인한다.
  const bin = `${dir}/.git/bin`;
  mkdirSync(bin);
  writeFileSync(`${bin}/ojak`, `#!/bin/sh\nexec node ${SOURCE}platform/ojak.js "$@"\n`);
  mkdirSync(`${dir}/.githooks`);
  writeFileSync(`${dir}/.githooks/pre-commit`, hook());
  for (const file of [`${bin}/ojak`, `${dir}/.githooks/pre-commit`]) chmodSync(file, 0o755);
  writeFileSync(`${dir}/ojak.yaml`, 'service: sample\nlanguage: go\noutput: gen\n');
  const commit = (env) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.hooksPath=.githooks', 'commit', '-qam', 'change'], { cwd: dir, encoding: 'utf8', env: { ...process.env, CI: '', OJAK_ROOT: '', REGISTRY_GROUP: 'commerce', PATH: `${bin}:${process.env.PATH}`, ...env } });
  const done = commit(LOGGED_OUT);
  assert.equal(done.status, 0, done.stderr);
});

test('훅은 로그인과 상관없는 문제가 있으면 커밋을 막는다', () => {
  const dir = repository({ 'ojak.yaml': 'service: sample\nlanguage: go\nuses:\n  catalog:\n    apis: { getProduct: all }\n' });
  const { code, out } = run(dir, 'check', { OJAK_HOOK: '1' });
  assert.equal(code, 1);
  assert.match(out, /ojak\.lock\.json is missing/);
});

test('ojak status는 준비되지 않은 것을 찾고, 로그인하지 않아도 나머지를 확인한다', () => {
  const dir = repository({ 'ojak.yaml': 'service: sample\nlanguage: go\n', 'AGENTS.md': block() });
  const state = (env) => { const { code, out, err } = run(dir, 'status --json', env); assert.equal(code, 1, err); return Object.fromEntries(JSON.parse(out).map((x) => [x.name, x])); };
  const [mine, nobody] = [state(), state(LOGGED_OUT)];
  assert.deepEqual(['Account', 'Keycloak', 'Registry', 'Service', 'Agent rules'].map((n) => mine[n].state), Array(5).fill('ok'));
  assert.match(mine.Account.text, /^service-account-/);
  assert.equal(mine['Commit hook'].state, 'fix');
  assert.deepEqual([nobody.Account.state, nobody.Keycloak.state, nobody.Registry.state], ['fix', 'ok', 'note']);
  assert.match(nobody.Account.text, /ojak login/);
});
test('ojak status는 연결할 수 없는 서버와 고칠 설정을 알린다', () => {
  const { code, out } = run(repository({ 'ojak.yaml': 'service: sample\n' }), 'status', { REGISTRY_URL: 'http://127.0.0.1:1', MOCK_SERVER_URL: 'http://127.0.0.1:1' });
  assert.equal(code, 1);
  assert.match(out, /FIX {3}Registry .*REGISTRY_URL/);
  assert.match(out, /NOTE {2}Mock server .*MOCK_SERVER_URL/);
});

const NO_MOCK = !(await fetch(`${addressOf('mock server')}/-/ready`).then((r) => r.ok, () => false)) && 'the mock server is not running: examples/commerce/tools/run-mock.sh';
test('ojak mock --list는 등록하지 않고, 쓰는 서비스의 주소만 환경 변수로 출력한다', { skip: NO_MOCK }, async () => {
  const dir = repository({ 'ojak.yaml': 'service: sample\nlanguage: go\nuses:\n  catalog:\n    apis: { getProduct: all }\n' });
  // 등록 권한이 없는 계정으로도 된다.
  const { code, out, err } = run(dir, 'mock --list', { OJAK_CLIENT_ID: 'ojak-ci-read', OJAK_CLIENT_SECRET: 'ojak-ci-read-temp-secret' });
  assert.equal(code, 0, err);
  const [address, key, end] = out.split('\n');
  assert.deepEqual([key, end], ['SERVICE_KEY=local', '']);
  const url = /^CATALOG_URL=(.+)$/.exec(address)[1];
  assert.equal((await fetch(`${url}/products/PRD-1002`)).status, 200);
});
test('--service는 --list와 함께만, --refresh는 혼자 쓴다', () => {
  assert.match(run(repository(), 'mock --service a').err, /only with --list/);
  assert.match(run(repository(), 'init --refresh --service a').err, /without other options/);
});

test('권한이 없다는 문구에 계정을 적는다', () => {
  const { code, err } = run(SOURCE, 'publish', { OJAK_CLIENT_ID: 'ojak-ci-read', OJAK_CLIENT_SECRET: 'ojak-ci-read-temp-secret' });
  assert.equal(code, 2);
  assert.match(err, /not permitted.*service-account-ojak-ci-read/);
});

test('계약 이름은 catalog-api로도 받고, 틀리면 가까운 이름을 알린다', () => {
  assert.match(run(SOURCE, 'show catalog-api').out, /^# catalog-openapi /);
  assert.match(run(SOURCE, 'users catalgo-api').err, /No such contract: catalgo-openapi\. Did you mean catalog-openapi\?/);
});

test('고친 파일로 지금 작업하는 서비스를 찾는다', () => {
  const catalog = { own: [{ file: 'openapi/order.yaml', owner: 'order' }, { file: 'openapi/cart.yaml', owner: 'cart' }] };
  const projects = [{ name: 'order', dir: 'services/order' }, { name: 'web', dir: 'services/order/web' }, { name: 'cart', dir: 'services/cart' }];
  const names = (...files) => [...touched(catalog, projects, files)].sort();
  assert.deepEqual(names('README.md'), []);
  assert.deepEqual(names('services/order/web/a.ts'), ['web']);
  assert.deepEqual(names('services/orders/a.ts', 'services/cart/a.ts'), ['cart']);
  assert.deepEqual(names('specs/openapi/order.overlay.yaml'), ['order']);
});
test('전체를 확인할 때 고치지 않은 서비스의 알림은 한 줄로 줄이고, 문제는 그대로 알린다', () => {
  const uses = 'uses:\n  catalog:\n    apis: [getProduct]\n', lock = '{"contracts":{},"files":{}}';
  const dir = repository(Object.fromEntries(['a', 'b'].flatMap((n) => [[`${n}/ojak.yaml`, `service: ${n}\nlanguage: go\noutput: gen\n${uses}`], [`${n}/ojak.lock.json`, lock]])));
  assert.match(run(dir, 'check').out, /^a: used fields[\s\S]*^b: used fields/m); // 고친 것이 없으면 모두 적는다.
  writeFileSync(`${dir}/a/main.go`, 'package a\n');
  const { out } = run(dir, 'check');
  assert.match(out, /^a: used fields/m);
  assert.doesNotMatch(out, /^b: used fields/m);
  assert.match(out, /not changing: b \(1\)/);
  assert.match(out, /^b: Generated code is missing/m);
  assert.match(run(dir, 'check', { CI: 'true' }).out, /^b: used fields/m);
});
test('규칙의 명령 예시는 모두 있는 명령과 옵션이다', () => {
  const lines = readFileSync(`${SOURCE}platform/init/AGENTS.md`, 'utf8').split('```sh\n')[1].split('```')[0].trim().split('\n');
  assert.ok(lines.length > 5);
  for (const line of lines) assert.doesNotThrow(() => read(line.replace(/ {2,}#.*$/, '').replace(/'[^']*'/g, 'x').split(' ').slice(1)), line);
  assert.ok(existsSync(`${SOURCE}platform/init/meaning.md`));
});

test('서비스, API, 토픽의 이름을 틀리거나 빠뜨리면 고칠 이름을 알린다', () => {
  const dir = repository({ 'ojak.yaml': 'service: wishlist\nlanguage: typescript\noutput: src\n' });
  for (const [line, message] of [
    ['add catalgo-api', /No service named catalgo owns a contract\. Did you mean catalog\?/], ['add catalog-api --operations getProdct', /Did you mean getProduct\? Available APIs/], ['show catalog-api getProdct', /Did you mean getProduct\? Available APIs/],
    ['request subscribe commerce.order.confirmd.v1', /Did you mean commerce\.order\.confirmed\.v1\?/], ['request subscribe', /^The topic is missing\.\nUsage/], ['request topic commerce.wishlist.added.v1', /^A new topic needs --key, --purpose and --team\. Fill in this command and run it:\nojak request topic commerce\.wishlist\.added\.v1 --service wishlist --format protobuf --key '<.*>' --purpose '<.*>' --team '<owning team>'$/m], ['request topic wishlist.itemAdded', /such as commerce\.wishlist\.item-added\.v1$/m], ['request topic commerce.wishlist.added.v1 --key id --purpose x --team <team>', /^Replace <team> in --team/], ['diff catalog-api', /^--from is missing, and wishlist has no code generated from catalog-openapi/],
  ]) { const { code, err } = run(dir, line); assert.equal(code, 2, line); assert.match(err, message, line); }
  assert.equal(git(dir, 'status', '--short'), '');
});

test('이벤트 문서를 새로 만들 때 다른 계약에 없는 팀이면 알리고, 이미 있는 문서의 팀은 바꾸지 않는다', () => {
  const dir = repository({ 'ojak.yaml': 'service: wishlist\nlanguage: typescript\noutput: src\n' });
  const subscribe = (topic, team) => { const { code, out, err } = run(dir, `request subscribe ${topic} --purpose test --team ${team}`); assert.equal(code, 0, err); return out; };
  // 빠진 것은 한 번에 알리고, 고를 수 있게 지금 쓰는 팀을 적는다.
  assert.match(run(dir, 'request subscribe commerce.order.confirmed.v1').err, /with --purpose, and the team that owns wishlist with --team\. Teams in use: .*주문팀/);
  assert.match(run(dir, 'request subscribe commerce.order.confirmed.v1 --purpose test').err, /Add --team <owning team> to create one\. Teams in use: .*주문팀/);
  assert.match(run(dir, 'request topic commerce.wishlist.added.v1 --key id --purpose x').err, /--team '<owning team>'\nTeams in use: .*주문팀/);
  assert.equal(git(dir, 'status', '--short'), '');
  assert.match(subscribe('commerce.order.confirmed.v1', '주문팀원'), /^No other contract uses the team 주문팀원\. Did you mean 주문팀\? .*specs\/asyncapi\/wishlist\.yaml/);
  assert.match(subscribe('commerce.order.completed.v1', '주문팀'), /^--team 주문팀 was not used, because specs\/asyncapi\/wishlist\.yaml already names the team 주문팀원\./);
  rmSync(`${dir}/specs`, { recursive: true });
  assert.match(subscribe('commerce.payment.captured.v1', 'zzzzzz'), /^No other contract uses the team zzzzzz\. Teams in use: .*주문팀/);
  rmSync(`${dir}/specs`, { recursive: true });
  assert.doesNotMatch(subscribe('commerce.member.registered.v1', '주문팀'), /the team/);
});

test('배포 확인은 프로젝트 폴더에서 서비스 이름을 적지 않아도 된다', () => {
  const dir = repository({ 'ojak.yaml': 'service: wishlist\nlanguage: typescript\noutput: src\n' });
  assert.match(run(dir, 'can-i-deploy --env prod').out, /^No integrations to compare in prod\./m);
});

test('계약 시험은 이 저장소의 스펙이 등록된 스펙과 다르면 어느 스펙으로 시험했는지 알린다', async () => {
  const spec = readFileSync(`${SOURCE}specs/openapi/inventory.yaml`, 'utf8'), server = http.createServer((_, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ items: [] })));
  await new Promise((r) => server.listen(0, '0.0.0.0', r));
  // 시험 서버가 답할 수 있게 비동기로 실행한다.
  const contractTest = (dir, args) => new Promise((done) => execFile('node', [`${SOURCE}platform/ojak.js`, 'contract-test', 'inventory', '--endpoint', `http://localhost:${server.address().port}/api/v1`, ...args], { cwd: dir, env: { ...process.env, CI: '', OJAK_ROOT: '', REGISTRY_GROUP: 'commerce' } }, (e, out, err) => done({ code: e?.code ?? 0, out, err })));
  try {
    const changed = repository({ 'specs/openapi/inventory.yaml': `${spec}\n# changed\n` }), added = repository({ 'specs/openapi/inventory.yaml': spec.replace('operationId: getAvailability', 'operationId: getStock') });
    const [registered, local, unknown, fresh] = await Promise.all([contractTest(changed, ['--operations', 'getAvailability']), contractTest(changed, ['--operations', 'getAvailability', '--local']), contractTest(added, ['--operations', 'getStock']), contractTest(added, ['--operations', 'getStock', '--local'])]);
    assert.equal(registered.code, 0, registered.err);
    assert.match(registered.err, /The spec in this folder differs from version \d+ in the registry, and the test used the registered one\. .*add --local/);
    assert.deepEqual([local.code, local.err, local.out], [0, '', 'PASSED getAvailability\nThe responses match the spec.\n']);
    assert.equal(unknown.code, 2);
    assert.match(unknown.err, /The registered spec of inventory-openapi does not have these APIs yet: getStock\. .*add --local/);
    assert.match(fresh.out, /^PASSED getStock/);
  } finally { server.close(); }
});

test('ojak.yaml이 없는 저장소에서는 서비스를 찾지 못한 이유와 설정하는 명령을 알린다', () => {
  const dir = repository({ 'README.md': 'x' });
  for (const line of ['check wish', 'update wish', 'add catalog-api --service wish --operations batchGetSkus']) {
    const { code, err } = run(dir, line);
    assert.equal(code, 2, line);
    assert.match(err, /no ojak\.yaml.*ojak init --service wish in the folder/, line);
  }
});

test('레지스트리에 연결할 수 없어도 전에 받은 계약으로 읽고 코드를 만들고, 영향 확인과 CI는 멈춘다', async () => {
  const dir = repository({ 'package.json': '{"name":"wish","type":"module"}', 'ojak.yaml': 'service: wish\nlanguage: typescript\noutput: src/clients\n' }), cache = mkdtempSync(`${tmpdir()}/onboarding-`);
  made.push(cache);
  linkJars(cache);
  const real = process.env.REGISTRY_URL ?? 'http://localhost:8070';
  const relay = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const { host, connection, 'content-length': length, ...headers } = req.headers;
    const r = await fetch(`${real}${req.url}`, { method: req.method, headers, ...(chunks.length && { body: Buffer.concat(chunks) }) });
    res.writeHead(r.status, { 'content-type': r.headers.get('content-type') ?? 'text/plain' }).end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise((done) => relay.listen(0, '127.0.0.1', done));
  const env = { REGISTRY_URL: `http://127.0.0.1:${relay.address().port}`, XDG_CACHE_HOME: cache };
  // 중계 서버가 이 프로세스에 있으므로 기다리는 동안 멈추지 않게 실행한다.
  const go = (line, more) => new Promise((done) => execFile('node', [`${SOURCE}platform/ojak.js`, ...line.split(' ')], { cwd: dir, env: { ...process.env, CI: '', OJAK_ROOT: '', REGISTRY_GROUP: 'commerce', ...env, ...more } }, (e, out, err) => done({ code: e?.code ?? 0, out, err })));
  const online = await go('search sku --limit 1');
  assert.equal(online.code, 0, online.err);
  relay.closeAllConnections();
  await new Promise((done) => relay.close(done));
  const add = await go('add catalog-api --operations batchGetSkus --fields items[].skuId');
  assert.equal(add.code, 0, add.err);
  assert.equal(add.err.match(/last downloaded contracts/g).length, 1, '한 번만 알린다');
  assert.equal(JSON.parse(readFileSync(`${dir}/ojak.lock.json`, 'utf8')).contracts['catalog-openapi'].version, '1');
  assert.match((await go('show catalog-api batchGetSkus')).out, /batch-get/);
  // 에이전트는 표준 오류를 보지 못하므로 결과에 들어 있어야 한다.
  const agent = new Client({ name: 'test', version: '1' });
  await agent.connect(new StdioClientTransport({ command: process.execPath, args: [`${SOURCE}platform/ojak.js`, 'mcp'], cwd: dir, env: { ...process.env, CI: '', OJAK_ROOT: '', REGISTRY_GROUP: 'commerce', ...env }, stderr: 'ignore' }));
  const found = await agent.callTool({ name: 'search_contracts', arguments: { query: 'sku', limit: 1 } });
  assert.match(found.content.at(-1).text, /last downloaded contracts/);
  const added = await agent.callTool({ name: 'add_api', arguments: { service: 'wish', target: 'catalog', operations: ['getProduct'], fields: ['name'] } });
  assert.match(added.structuredContent.notes[0], /last downloaded contracts/);
  await agent.close();
  const impact = await go('impact');
  assert.equal(impact.code, 2);
  assert.match(impact.err, /Deployment records are not saved on this computer/);
  const ci = await go('update wish', { CI: 'true' });
  assert.equal(ci.code, 2);
  assert.doesNotMatch(ci.err, /last downloaded/);
});

test('이미 쓰는 훅과 MCP 설정은 바꾸거나 끄지 않고, 추가할 내용을 그대로 알려 준다', () => {
  const team = repository({ 'package.json': '{"name":"wish"}', '.githooks/pre-commit': '#!/bin/sh\nnpm run lint # ojak\n', '.mcp.json': '{"mcpServers":{"figma":{}}}' });
  const { code, out } = run(team, 'init --service wish');
  assert.equal(code, 0);
  assert.match(out, /The existing \.githooks\/pre-commit was not changed.*OJAK_HOOK=1 ojak check/);
  assert.match(out, /The existing \.mcp\.json was not changed[^]*"ojak": \{ "command": "ojak", "args": \["mcp"\] \}/);
  assert.equal(readFileSync(`${team}/.githooks/pre-commit`, 'utf8'), '#!/bin/sh\nnpm run lint # ojak\n');
  assert.match(run(team, 'status').out, /NOTE +Commit hook +\.githooks\/pre-commit does not run ojak/);
  writeFileSync(`${team}/.githooks/pre-commit`, '#!/bin/sh\nnpm run lint\nOJAK_HOOK=1 ojak check\n');
  assert.doesNotMatch(run(team, 'init').out, /pre-commit was not changed/);
  assert.match(run(team, 'status').out, /OK +Commit hook/);

  // Git의 기본 폴더에 둔 훅은 core.hooksPath를 정하면 실행되지 않는다.
  const local = repository({ 'package.json': '{"name":"wish"}' });
  writeFileSync(`${local}/.git/hooks/pre-push`, '#!/bin/sh\nexit 0\n');
  assert.match(run(local, 'init --service wish').out, /already in use: \.git\/hooks\/pre-push/);
  assert.throws(() => git(local, 'config', 'core.hooksPath'));
  assert.match(run(local, 'status').out, /NOTE +Commit hook +this repository uses other hooks: \.git\/hooks\/pre-push/);

  const plain = repository({ 'package.json': '{"name":"wish"}' });
  run(plain, 'init --service wish');
  assert.equal(git(plain, 'config', 'core.hooksPath').trim(), '.githooks');
});

test('여러 프로젝트를 묶은 폴더에서는 서비스를 만들지 않고 각 폴더를 안내하며, 서비스의 안쪽 폴더에서도 서비스 이름을 찾는다', () => {
  const mono = repository({ 'package.json': '{"private":true,"workspaces":["services/*"]}', 'services/alpha/package.json': '{"name":"alpha"}', 'services/alpha/src/deep/x.ts': '' });
  const refused = run(mono, 'init');
  assert.equal(refused.code, 2);
  assert.match(refused.err, /groups several projects \(services\/\*\)\. Run ojak init in the folder of each service\..*--service/);
  assert.ok(!existsSync(`${mono}/ojak.yaml`) && !existsSync(`${mono}/AGENTS.md`));
  assert.equal(run(`${mono}/services/alpha`, 'init').code, 0);
  assert.match(run(`${mono}/services/alpha/src/deep`, 'update').out, /^alpha: /);
  const inside = run(`${mono}/services/alpha/src/deep`, 'init');
  assert.equal(inside.code, 2);
  assert.match(inside.err, /inside a service that already has \.\.\/\.\.\/ojak\.yaml/);
  assert.doesNotMatch(run(mono, 'update').out, /^mono/m);
  const pnpm = repository({ 'package.json': '{}', 'pnpm-workspace.yaml': 'packages:\n  - apps/*\n  - "!apps/old"\n' });
  assert.match(run(pnpm, 'init').err, /\(apps\/\*\)/);
  assert.equal(run(pnpm, 'init --service whole').code, 0, '이름을 주면 만든다');
});

test('구독을 그만두는 방법을 알려 주고, 스펙과 ojak.yaml에서 모두 지우면 생성한 이벤트 코드도 없앤다', () => {
  const event = 'commerce.order.completed.v1', dir = repository({ 'ojak.yaml': 'service: wishlist\nlanguage: typescript\noutput: src\n' }), go = (line) => { const r = run(dir, line); assert.equal(r.code, 0, `${line}\n${r.err}`); return r.out; };
  go(`request subscribe ${event} --purpose test --team 주문팀 --fields orderId`);
  go('update');
  const generated = () => JSON.parse(readFileSync(`${dir}/ojak.lock.json`, 'utf8')).contracts[event];
  assert.ok(generated());
  writeFileSync(`${dir}/ojak.yaml`, 'service: wishlist\nlanguage: typescript\noutput: src\n');
  go('update');
  assert.match(go('check'), /commerce\.order\.completed\.v1\. To stop receiving an event, also remove its receive operation from specs\/asyncapi\/wishlist\.yaml/);
  const spec = `${dir}/specs/asyncapi/wishlist.yaml`;
  writeFileSync(spec, readFileSync(spec, 'utf8').replace(/channels:[\s\S]*/, 'channels: {}\noperations: {}\n'));
  go('update');
  assert.equal(generated(), undefined);
  assert.doesNotMatch(go('check'), /wishlist:/);
});
