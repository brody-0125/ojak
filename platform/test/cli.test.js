// 옵션을 잘못 적었을 때 무시하지 않는지, 사용자의 실수를 한 줄로 알리는지 본다. 레지스트리가 떠 있고 예시의 계약이 등록되어 있어야 한다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { SOURCE } from './support.js';
import { HELP, read } from '../lib/cli.js';

const given = (line) => { const { args, options } = read(line.split(' ')); return [args, options]; };
test('옵션의 위치와 상관없이 읽고, 값이 없는 옵션은 다음 인자를 가져가지 않는다', () => {
  assert.deepEqual(given('topics --quiet apply'), [['apply'], { quiet: true }]);
  assert.deepEqual(given('search 주문 취소 --limit=5 --kind rest'), [['주문', '취소'], { limit: 5, kind: 'rest' }]);
});
const REFUSED = {
  'topics apply --revok': /no such option: --revok/, 'topics apply --revoke=true': /takes no value/, 'lint -x': /no such option: -x/,
  'search --limit abc': /whole number of 1 or more/, 'search --limit 0': /whole number of 1 or more/, 'search --kind foo': /rest, event, graphql/, 'diff order-openapi --from': /Give a value/, 'diff order-openapi --from --to 2': /Give a value for --from/,
  'lint now': /Unused arguments/, 'users a --env prod --env staging': /given twice/, nope: /Unknown command/, constructor: /Unknown command/, 'help nope': /Unknown command/,
};
for (const [line, message] of Object.entries(REFUSED)) test(`잘못된 입력: ojak ${line}`, () => assert.throws(() => read(line.split(' ')), (e) => e.expected && message.test(e.message)));
test('--help는 명령을 실행하지 않고 사용법을 보여 준다', () => {
  for (const argv of [[], ['--help'], ['-h'], ['help']]) assert.equal(read(argv).help, HELP);
  for (const line of ['login --help', 'publish -h', 'help topics', 'topics --nope --help']) assert.match(read(line.split(' ')).help, /Usage: ojak/);
});
test('이전 Node.js에서 실행하면 필요한 버전과 지금 쓰는 버전을 알린다', () => {
  const old = 'data:text/javascript,Object.defineProperty(process,"versions",{value:{...process.versions,node:"20.18.3"}})';
  const { status, stdout, stderr } = spawnSync(process.execPath, ['--import', old, `${SOURCE}platform/ojak.js`, '--help'], { encoding: 'utf8' });
  assert.deepEqual([status, stdout], [2, '']);
  assert.match(stderr, /^ojak needs Node\.js 22\.23\.4 or later, and this is 20\.18\.3 \(.+\)\./m);
  assert.equal(JSON.parse(readFileSync(`${SOURCE}platform/package.json`, 'utf8')).engines.node, '>=22.23.4');
});
test('설치한 ojak을 저장소 밖에서 실행하면 설치된 폴더에 스펙을 쓰지 않고 멈춘다', () => {
  const base = mkdtempSync(`${tmpdir()}/ojak-outside-`), installed = `${base}/node_modules/@ojak/cli`, away = `${base}/away`;
  mkdirSync(away);
  const { files } = JSON.parse(readFileSync(`${SOURCE}platform/package.json`, 'utf8'));
  for (const name of [...files.filter((f) => !f.startsWith('portal')), 'package.json']) {
    // npm pack copies the notices from the repository root during prepack.
    const base = ['LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES.md'].includes(name) ? '../..' : '..';
    cpSync(new URL(`${base}/${name}`, import.meta.url), `${installed}/${name}`, { recursive: true });
  }
  symlinkSync(`${SOURCE}platform/node_modules`, `${installed}/node_modules`);
  try {
    const { OJAK_ROOT: _, ...env } = process.env;
    for (const line of ['lint', 'impact', 'request topic commerce.cart.cleared.v1 --service cart --key cartId --purpose test --team cart']) {
      const { status, stdout, stderr } = spawnSync(process.execPath, [`${installed}/ojak.js`, ...line.split(' ')], { cwd: away, encoding: 'utf8', env });
      assert.deepEqual([status, stdout], [2, ''], line);
      assert.match(stderr, /^This folder is not in a repository, so there are no specs to read: .+\. Run ojak \w+ in your repository$/m);
    }
    assert.ok(!existsSync(`${base}/node_modules/specs`));
  } finally { rmSync(base, { recursive: true }); }
});
test('도움말에 있는 명령과 구현한 명령이 같다', () => {
  const source = readFileSync(`${SOURCE}platform/main.js`, 'utf8'), made = [...source.matchAll(/^ {2}async '?([a-z-]+)'?\(\) \{/gm)].map((m) => m[1]).sort();
  assert.deepEqual([...HELP.matchAll(/^ {2}([a-z-]+) /gm)].map((m) => m[1]).sort(), made);
});

const ojak = (line, env = {}) => { const r = spawnSync('node', [`${SOURCE}platform/ojak.js`, ...line.split(' ')], { encoding: 'utf8', env: { ...process.env, REGISTRY_GROUP: 'commerce', ...env } }); return [r.status, r.stdout + r.stderr]; };
const MISTAKES = {
  'can-i-deploy order --env prdo': /Available environments: dev, staging, prod/, 'record-deploy order --env prdo': /No such environment/, 'impact --env prdo': /No such environment/, 'retire order --env prdo --revision 1': /No such environment/, 'users order-openapi --env prdo': /No such environment/,
  'diff order-openapi --from 999': /has no version 999/, 'diff order-asyncapi --from 1': /topic name/, 'diff display-graphql --from 1': /GraphQL/,
  'fields order-asyncapi': /Used fields are not declared/, 'fields display-graphql': /Used fields are not declared/, 'users order-openapi nope': /no such API: nope/, 'topics --revoke': /only with ojak topics apply/, 'topics --plan abc': /--plan only with ojak topics apply/, 'topics apply --revoke': /Give --plan together with --revoke/, 'publish --allow-breaking wms-openapi': /Give --reason together/, 'publish --reason x': /only with --allow-breaking/,
  'contract-test nope --endpoint http://localhost:1': /No service named nope owns a contract/, 'contract-test order --endpoint http://localhost:1 --with skuId': /as name=value/,
  'contract-test order --endpoint http://localhost:1 --operations nope': /has no such API: nope/, 'request topic commerce.order.note-added.v1 --service order --key a-b --purpose x': /--key must be a field name/,
  'show order.getOrder': /Write the service and the API separately: order-api getOrder\./, 'users nope.getOrder': /No such contract: nope\.getOrder\. Find/,
  'show orderx': /No such contract: orderx\. Find the name with ojak search/, 'fields orderx.v1': /with ojak search/,
};
for (const [line, message] of Object.entries(MISTAKES)) test(`실수를 한 줄로 알린다: ojak ${line}`, () => {
  const [code, out] = ojak(line);
  assert.equal(code, 2, out);
  assert.match(out, message);
  assert.doesNotMatch(out, /^ {4}at /m);
});
test('ojak의 버전을 알려 준다', () => {
  const { version } = JSON.parse(readFileSync(`${SOURCE}platform/package.json`, 'utf8'));
  assert.deepEqual(ojak('--version'), [0, `${version}\n`]);
  assert.equal(JSON.parse(readFileSync(`${SOURCE}services/shipping/ojak.lock.json`, 'utf8')).ojak, version);
});
test('등록 권한이 없는 계정의 publish는 권한이 없다고 알린다', () => {
  const [code, out] = ojak('publish', { OJAK_CLIENT_ID: 'ojak-ci-read', OJAK_CLIENT_SECRET: 'ojak-ci-read-temp-secret' });
  assert.equal(code, 2);
  assert.match(out, /not permitted[^\n]*\n$/);
});
test('REST API와 이벤트의 두 버전을 비교한다', () => {
  for (const id of ['order-openapi', 'commerce.order.confirmed.v1', 'commerce.wms.outbound-shipped.v1']) assert.match(ojak(`diff ${id} --from 1 --to 1`).join(' '), /^0 .*also works/, id);
});
test('플랫폼 저장소가 아니면 portal은 아무것도 만들지 않고 알린다', () => {
  const dir = mkdtempSync(`${tmpdir()}/ojak-portal-`);
  mkdirSync(`${dir}/.git`);
  try {
    const r = spawnSync('node', [`${SOURCE}platform/ojak.js`, 'portal'], { cwd: dir, encoding: 'utf8', env: { ...process.env, OJAK_ROOT: '' } });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /platform repository/);
  } finally { rmSync(dir, { recursive: true }); }
});
test('README의 작업 표와 에이전트 규칙에 적힌 명령은 옵션 그대로 읽힌다', () => {
  const text = ['README.md', 'README.ko.md'].map((f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('| ')).join('\n')).join('\n');
  const agents = readFileSync(new URL('../init/AGENTS.md', import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('ojak ')).map((l) => l.replace(/ +#.*$/, ''));
  const commands = [...[...text.matchAll(/`ojak ([^`]+)`/g)].map((m) => m[1]).filter((c) => c.includes(' ')), ...agents.map((l) => l.slice('ojak '.length))];
  assert.ok(commands.length > 40);
  for (const command of commands) {
    const args = [...command.replace(/<[^>]*>/g, 'x').matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
    assert.doesNotThrow(() => read(args), (e) => { throw new Error(`ojak ${command}: ${e.message}`); });
  }
});

test('GraphQL mock upload preserves query and mutation identity in the local stack', async () => {
  // This suite runs against a disposable local stack; never upload the fixture elsewhere.
  const { importer, graphqlUrl, URL_BASE } = await import('../lib/adapters/seopdari.js');
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(URL_BASE).hostname), 'use a local mock server');
  const { graphqlMock } = await import('../lib/mockexamples.js');
  const mock = graphqlMock({ owner: 'root-identity-fixture', content: `schema { query: ReadRoot mutation: WriteRoot }
type ReadRoot { status: Int!, health: Boolean! }
type WriteRoot { status: Boolean! }` });
  const register = await importer();
  await register.upload(mock.schema, true);
  await register.upload(mock.examples, false);
  const url = graphqlUrl(mock.title, mock.version);
  for (const [query, data] of [['{ alias: status health }', { alias: 1, health: true }], ['mutation { status }', { status: true }]]) {
    const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query }) });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { data });
  }
});

test('mock registers GraphQL-only and JSON-event-only catalogs in the local stack', async () => {
  const { URL_BASE } = await import('../lib/adapters/seopdari.js');
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(URL_BASE).hostname), 'use a local mock server');
  const { writeMockCatalog } = await import('./mock-catalog-fixture.js');
  // The disposable stack already grants Seopdari access to orderevents-*.
  // A distinct fixture version cannot overwrite the sample's registered mock.
  for (const kinds of [{ graphql: true }, { event: true, eventOwner: 'order', eventVersion: '0.0.38' }]) {
    const dir = mkdtempSync(`${tmpdir()}/ojak-mock-only-`);
    try {
      writeMockCatalog(dir, kinds);
      const result = spawnSync(process.execPath, [`${SOURCE}platform/ojak.js`, 'mock'], {
        cwd: dir, encoding: 'utf8', env: { ...process.env, OJAK_ROOT: dir }, timeout: 20000,
      });
      assert.equal(result.status, 0, result.stdout + result.stderr);
      if (kinds.graphql) {
        const url = URL_BASE + '/graphql/mockfixture%20GraphQL/1';
        assert.ok(result.stdout.includes(url), result.stdout);
        const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: '{ status }' }) });
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), { data: { status: 1 } });
      } else {
        const topic = 'orderevents-0.0.38-publishChanged';
        assert.match(result.stdout, /ORDER_EVENTS_TOPICS\s+orderevents-0\.0\.38-publishChanged/);
        const { kafkaConfig, withAdmin } = await import('../lib/kafka.js');
        assert.ok(kafkaConfig().brokers.every((broker) => ['127.0.0.1', 'localhost', '[::1]'].includes(new URL('http://' + broker).hostname)), 'use a local Kafka broker');
        // The actual event publisher runs asynchronously after the artifact upload.
        const published = await withAdmin(async (admin) => {
          const deadline = Date.now() + 20000;
          do {
            if ((await admin.listTopics()).includes(topic) &&
                (await admin.fetchTopicOffsets(topic)).some(({ high }) => BigInt(high) > 0n)) return true;
            await new Promise((resolve) => setTimeout(resolve, 500));
          } while (Date.now() < deadline);
          return false;
        });
        assert.ok(published, 'Seopdari should publish the registered fixture event to Kafka');
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});
