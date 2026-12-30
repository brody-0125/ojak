// 옵션을 잘못 적었을 때 무시하지 않는지, 사용자의 실수를 한 줄로 알리는지 본다. 레지스트리가 떠 있고 예시의 계약이 등록되어 있어야 한다.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { SOURCE, registry, dropGroups } from './support.js';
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

test('Sealed AsyncAPI references advance with a payload-only change in the disposable registry', async (t) => {
  assert.equal(registry.REGISTRY_URL, 'http://127.0.0.1:8070', 'Only use the disposable integration registry.');
  assert.equal(process.env.KEYCLOAK_REALM_URL, 'http://localhost:8180/realms/platform');
  assert.equal(process.env.OJAK_CLIENT_ID, 'ojak-ci');
  const root = mkdtempSync(`${tmpdir()}/ojak-event-codefirst-`), group = `test-event-codefirst-${randomUUID()}`;
  t.after(async () => { try { await dropGroups(group); } finally { rmSync(root, { recursive: true, force: true }); } });
  const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.email=fixture@example.invalid', '-c', 'user.name=Fixture', ...args], { encoding: 'utf8' }).trim();
  git('init', '-q');
  for (const dir of ['specs/json-schema', 'specs/asyncapi']) mkdirSync(`${root}/${dir}`, { recursive: true });
  writeFileSync(`${root}/ojak.yaml`, 'service: provider\n');
  const schema = `${root}/specs/json-schema/provider.changed.v1.schema.json`, api = `${root}/specs/asyncapi/provider.yaml`;
  const payload = (extra = {}) => ({ $schema: 'http://json-schema.org/draft-07/schema#', title: 'Changed', type: 'object',
    required: ['id'], properties: { id: { type: 'string' }, ...extra } });
  const asyncapi = 'asyncapi: 3.0.0\ninfo: {title: Provider events, version: 1.0.0, contact: {name: Fixture}}\nservers: {local: {host: localhost:9092, protocol: kafka}}\nchannels:\n  changed:\n    address: commerce.provider.changed.v1\n    description: Fixture update\n    messages:\n      Changed: {$ref: "#/components/messages/Changed"}\noperations:\n  publishChanged: {action: send, channel: {$ref: "#/channels/changed"}}\ncomponents:\n  messages:\n    Changed:\n      name: commerce.provider.changed.v1\n      contentType: application/json\n      bindings: {kafka: {key: {type: string, description: id}, bindingVersion: 0.5.0}}\n      payload:\n        $ref: "../json-schema/provider.changed.v1.schema.json"\n# $ref: ../json-schema/decoy.schema.json\n';
  writeFileSync(schema, JSON.stringify(payload())); writeFileSync(api, asyncapi);
  writeFileSync(`${root}/ojak-contracts.yaml`, 'contracts:\n  - {artifactId: commerce.provider.changed.v1, owner: provider, type: JSON, path: specs/json-schema/provider.changed.v1.schema.json, source: code-first, exporter: fixture@1}\n  - {artifactId: provider-asyncapi, owner: provider, type: ASYNCAPI, path: specs/asyncapi/provider.yaml, source: code-first, exporter: fixture@1}\n');
  git('add', '.'); git('commit', '-qm', 'event export v1');
  let pipeline = 1;
  const run = (...args) => spawnSync(process.execPath, [`${SOURCE}platform/ojak.js`, ...args], {
    cwd: root, encoding: 'utf8', timeout: 20000, env: {
      PATH: process.env.PATH, HOME: root, XDG_CACHE_HOME: `${root}/cache`, NODE_OPTIONS: '--dns-result-order=ipv4first',
      CI: 'true', GITHUB_SHA: git('rev-parse', 'HEAD'), GITHUB_RUN_ID: String(pipeline),
      REGISTRY_URL: registry.REGISTRY_URL, REGISTRY_GROUP: group, KEYCLOAK_REALM_URL: process.env.KEYCLOAK_REALM_URL,
      OJAK_CLIENT_ID: 'ojak-ci', OJAK_CLIENT_SECRET: process.env.OJAK_CLIENT_SECRET,
    },
  });
  const ok = (...args) => { const r = run(...args); assert.equal(r.status, 0, args.join(' ') + '\n' + r.stdout + r.stderr); return r.stdout; };
  const versions = () => registry.every(`/search/versions?groupId=${group}&orderby=globalId&order=asc`, 'versions');
  const references = async (version) => (await registry.api('GET', `/groups/${group}/artifacts/provider-asyncapi/versions/${version}/references`))
    .map((r) => [r.name, r.groupId, r.artifactId, String(r.version)]);
  const ref = (version) => [['../json-schema/provider.changed.v1.schema.json', group, 'commerce.provider.changed.v1', version]];
  ok('seal-contracts');
  assert.match(ok('publish'), /2 new, 0 new versions, 0 unchanged/);
  assert.deepEqual(await references('1'), ref('1'));
  assert.match(ok('publish'), /0 new, 0 new versions, 2 unchanged/);
  writeFileSync(schema, JSON.stringify(payload({ note: { type: 'string' } })));
  assert.equal(readFileSync(api, 'utf8'), asyncapi);
  git('add', 'specs/json-schema/provider.changed.v1.schema.json'); git('commit', '-qm', 'event payload only'); pipeline++;
  ok('seal-contracts');
  assert.match(ok('publish'), /0 new, 2 new versions, 0 unchanged/);
  assert.deepEqual(await references('1'), ref('1'));
  assert.deepEqual(await references('2'), ref('2'));
  const registered = await versions();
  assert.equal(registered.length, 4);
  assert.equal(readFileSync(api, 'utf8'), asyncapi);
  assert.match(ok('publish'), /0 new, 0 new versions, 2 unchanged/);
  assert.deepEqual(await versions(), registered);
  // An incomplete reference must not publish the changed payload first.
  writeFileSync(schema, JSON.stringify(payload({ another: { type: 'string' } })));
  writeFileSync(api, asyncapi.replace('provider.changed.v1.schema.json', 'provider.missing.v1.schema.json'));
  ok('seal-contracts');
  const missing = run('publish');
  assert.equal(missing.status, 2, missing.stdout + missing.stderr);
  assert.match(missing.stderr, /Refers to a schema that is not published/);
  assert.deepEqual(await versions(), registered);
  assert.deepEqual(await references('2'), ref('2'));
});

test('Sealed code-first GraphQL re-exports preserve the registered version, consumer lock and deployment gates', async (t) => {
  assert.equal(registry.REGISTRY_URL, 'http://127.0.0.1:8070', 'Only use the disposable integration registry.');
  assert.equal(process.env.KEYCLOAK_REALM_URL, 'http://localhost:8180/realms/platform');
  assert.equal(process.env.OJAK_CLIENT_ID, 'ojak-ci');
  const root = mkdtempSync(`${tmpdir()}/ojak-graphql-codefirst-`), group = `test-graphql-codefirst-${randomUUID()}`;
  t.after(async () => { try { await dropGroups(group); } finally { rmSync(root, { recursive: true, force: true }); } });
  const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.email=fixture@example.invalid', '-c', 'user.name=Fixture', ...args], { encoding: 'utf8' }).trim();
  git('init', '-q');
  for (const dir of ['specs/graphql', 'provider', 'consumer']) mkdirSync(`${root}/${dir}`, { recursive: true });
  writeFileSync(`${root}/provider/ojak.yaml`, 'service: provider\n');
  writeFileSync(`${root}/consumer/ojak.yaml`, 'service: consumer\nlanguage: typescript\noutput: src\nuses:\n  provider:\n    graphql: consumer/read.graphql\n');
  writeFileSync(`${root}/consumer/read.graphql`, 'query Read { status }\n');
  const file = `${root}/specs/graphql/provider.graphql`;
  const original = '"Status" type Query { status: String! count: Int }\n';
  writeFileSync(file, original);
  git('add', '.'); git('commit', '-qm', 'schema first');
  let pipeline = 1;
  const run = (...args) => spawnSync(process.execPath, [`${SOURCE}platform/ojak.js`, ...args], {
    cwd: root, encoding: 'utf8', timeout: 20000, env: {
      PATH: process.env.PATH, HOME: root, XDG_CACHE_HOME: `${root}/cache`, NODE_OPTIONS: '--dns-result-order=ipv4first',
      CI: 'true', GITHUB_SHA: git('rev-parse', 'HEAD'), GITHUB_RUN_ID: String(pipeline),
      REGISTRY_URL: registry.REGISTRY_URL, REGISTRY_GROUP: group, KEYCLOAK_REALM_URL: process.env.KEYCLOAK_REALM_URL,
      OJAK_CLIENT_ID: 'ojak-ci', OJAK_CLIENT_SECRET: process.env.OJAK_CLIENT_SECRET,
    },
  });
  const ok = (...args) => { const r = run(...args); assert.equal(r.status, 0, args.join(' ') + '\n' + r.stdout + r.stderr); return r.stdout; };
  const versions = () => registry.every(`/search/versions?groupId=${group}&orderby=globalId&order=asc`, 'versions');
  const gate = () => JSON.parse(ok('can-i-deploy', 'consumer', '--env', 'prod', '--json'));
  assert.match(ok('publish'), /1 new, 0 new versions, 0 unchanged/);
  ok('update', 'consumer'); ok('record-deploy', 'all', '--env', 'prod', '--revision', 'schema-first');
  const lock = `${root}/consumer/ojak.lock.json`, baselineLock = readFileSync(lock, 'utf8');
  const baselineVersions = await versions();
  const baselineGate = gate(), baselineSearch = JSON.parse(ok('search', '--json'));
  assert.deepEqual([baselineGate.verdict, baselineGate.checked], ['COMPATIBLE', 1]);
  writeFileSync(`${root}/ojak-contracts.yaml`, 'contracts:\n  - {artifactId: provider-graphql, owner: provider, type: GRAPHQL, path: specs/graphql/provider.graphql, source: code-first, exporter: fixture@1}\n');
  git('add', 'ojak-contracts.yaml'); git('commit', '-qm', 'declare source'); pipeline++;
  writeFileSync(file, '# Exported schema\n"Status"\ntype Query {\n status: String!,\n count: Int\n}\n');
  ok('seal-contracts');
  assert.doesNotMatch(ok('check'), /specs in this repository differ|new versions are available/);
  assert.match(ok('publish'), /0 new, 0 new versions, 1 unchanged/);
  assert.match(ok('propose', 'equivalent'), /No spec differs from the published contracts/);
  assert.deepEqual(await versions(), baselineVersions);
  assert.deepEqual(JSON.parse(ok('search', '--json')), baselineSearch);
  ok('update', 'consumer'); assert.equal(readFileSync(lock, 'utf8'), baselineLock);
  ok('record-deploy', 'provider', '--env', 'prod', '--revision', 'code-first');
  const record = await registry.api('GET', `/groups/${group}-deployments/artifacts/prod.provider/versions/branch=latest/content`);
  assert.deepEqual((typeof record === 'string' ? JSON.parse(record) : record).running.map((r) => [r.revision, r.provides]), [['code-first', { 'provider-graphql': '1' }]]);
  assert.deepEqual(gate(), baselineGate);
  writeFileSync(file, 'type Query { count: Int }\n'); ok('seal-contracts');
  const broken = run('can-i-deploy', 'provider', '--env', 'prod', '--json');
  assert.equal(broken.status, 1, broken.stdout + broken.stderr);
  assert.equal(JSON.parse(broken.stdout).verdict, 'INCOMPATIBLE');
  assert.deepEqual(await versions(), baselineVersions);
});

test('Sealed code-first OpenAPI re-exports preserve versions, generated clients and deployment gates in the disposable registry', async (t) => {
  assert.equal(registry.REGISTRY_URL, 'http://127.0.0.1:8070', 'Only use the disposable integration registry.');
  assert.equal(process.env.KEYCLOAK_REALM_URL, 'http://localhost:8180/realms/platform');
  assert.equal(process.env.OJAK_CLIENT_ID, 'ojak-ci');
  const root = mkdtempSync(`${tmpdir()}/ojak-codefirst-`), group = `test-codefirst-${randomUUID()}`;
  t.after(async () => { try { await dropGroups(group); } finally { rmSync(root, { recursive: true, force: true }); } });
  const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.email=fixture@example.invalid', '-c', 'user.name=Fixture', ...args], { encoding: 'utf8' }).trim();
  git('init', '-q');
  for (const dir of ['specs/openapi', 'provider', 'legacy', 'consumer']) mkdirSync(`${root}/${dir}`, { recursive: true });
  for (const service of ['provider', 'legacy']) writeFileSync(`${root}/${service}/ojak.yaml`, `service: ${service}\n`);
  writeFileSync(`${root}/consumer/ojak.yaml`, 'service: consumer\nlanguage: typescript\nclient: fetch\noutput: src/api\nuses:\n  provider:\n    apis:\n      getStatus: [status]\n  legacy:\n    apis:\n      getLegacy: [status]\n');
  const spec = (owner, operationId) => ({ openapi: '3.0.3', info: { title: `${owner} fixture`, version: '1.0.0', contact: { name: 'Fixture' } }, servers: [{ url: `http://localhost:8080/${owner}` }], paths: {
    '/status': { get: { operationId, responses: { '200': { description: 'OK', content: { 'application/json': { schema: { $ref: '#/components/schemas/Result' } } } } } } },
  }, components: { schemas: { Result: { type: 'object', required: ['status'], properties: { status: { type: 'string' } } } } } });
  const original = spec('provider', 'getStatus'), provider = `${root}/specs/openapi/provider.yaml`, declaration = `${root}/ojak-contracts.yaml`;
  writeFileSync(provider, JSON.stringify(original, null, 2) + '\n');
  writeFileSync(`${root}/specs/openapi/legacy.yaml`, JSON.stringify(spec('legacy', 'getLegacy'), null, 2) + '\n');
  writeFileSync(`${root}/specs/openapi/provider.overlay.yaml`, 'overlay: 1.0.0\ninfo: {title: Fixture policy, version: 1.0.0}\nextends: ./provider.yaml\nactions:\n  - target: "$.paths[\'/status\'].get"\n    update: {x-allowed-callers: [consumer]}\n');
  git('add', '.'); git('commit', '-qm', 'schema first');
  let pipeline = 1;
  const run = (...args) => spawnSync(process.execPath, [`${SOURCE}platform/ojak.js`, ...args], {
    cwd: root, encoding: 'utf8', timeout: 20000, env: {
      PATH: process.env.PATH, HOME: root, XDG_CACHE_HOME: `${root}/cache`, NODE_OPTIONS: '--dns-result-order=ipv4first',
      CI: 'true', GITHUB_SHA: git('rev-parse', 'HEAD'), GITHUB_RUN_ID: String(pipeline),
      REGISTRY_URL: registry.REGISTRY_URL, REGISTRY_GROUP: group, KEYCLOAK_REALM_URL: process.env.KEYCLOAK_REALM_URL,
      OJAK_CLIENT_ID: 'ojak-ci', OJAK_CLIENT_SECRET: process.env.OJAK_CLIENT_SECRET,
    },
  });
  const ok = (...args) => { const r = run(...args); assert.equal(r.status, 0, args.join(' ') + '\n' + r.stdout + r.stderr); return r.stdout; };
  const versions = () => registry.every(`/search/versions?groupId=${group}&orderby=globalId&order=asc`, 'versions');
  const state = async () => ({
    versions: await versions(), artifacts: await registry.every(`/search/artifacts?groupId=${group}&orderby=artifactId&order=asc`, 'artifacts'),
    deployments: await registry.every(`/search/versions?groupId=${group}-deployments&orderby=globalId&order=asc`, 'versions'),
    proposals: await registry.every(`/search/versions?groupId=${group}-proposals&orderby=globalId&order=asc`, 'versions'),
  });
  assert.match(ok('publish'), /2 new, 0 new versions, 0 unchanged/);
  ok('update', 'consumer');
  const lock = `${root}/consumer/ojak.lock.json`, baselineLock = readFileSync(lock, 'utf8');
  ok('check'); ok('record-deploy', 'all', '--env', 'prod', '--revision', 'schema-first');
  const gate = () => JSON.parse(ok('can-i-deploy', 'consumer', '--env', 'prod', '--json'));
  const baselineGate = gate();
  assert.deepEqual([baselineGate.verdict, baselineGate.checked], ['COMPATIBLE', 2]);
  const baselineSearch = JSON.parse(ok('search', '--json'));
  const baselineImpact = JSON.parse(ok('impact', '--env', 'prod', '--json'));
  const baselineRegistry = await state();
  writeFileSync(declaration, 'contracts:\n  - {artifactId: provider-openapi, owner: provider, type: OPENAPI, path: specs/openapi/provider.yaml, source: code-first, exporter: fixture@1}\n  - {artifactId: legacy-openapi, owner: legacy, type: OPENAPI, path: specs/openapi/legacy.yaml, source: schema-first}\n');
  git('add', 'ojak-contracts.yaml'); git('commit', '-qm', 'declare sources'); pipeline++;
  ok('seal-contracts');
  const oldReceipt = readFileSync(`${root}/.ojak-export.json`);
  git('commit', '--allow-empty', '-qm', 'new export pipeline'); pipeline++;
  // An internally valid earlier pipeline receipt must not permit any registry mutation.
  const reject = (...args) => { const r = run(...args); assert.equal(r.status, 2, r.stdout + r.stderr); assert.match(r.stderr, /Contract export receipt does not match|Missing declared contract|Duplicate artifact declaration/); };
  for (const args of [['check'], ['publish'], ['propose', 'stale'], ['record-deploy', 'provider', '--env', 'prod', '--revision', 'stale']]) reject(...args);
  assert.deepEqual(await state(), baselineRegistry);
  unlinkSync(provider);
  reject('publish');
  assert.deepEqual(await state(), baselineRegistry);
  const declared = readFileSync(declaration, 'utf8');
  writeFileSync(declaration, declared + declared.split('\n')[1] + '\n');
  reject('publish');
  assert.deepEqual(await state(), baselineRegistry);
  writeFileSync(declaration, declared);
  // Export the same parsed OpenAPI with a different mapping order and formatting.
  writeFileSync(provider, JSON.stringify({ components: original.components, paths: original.paths, servers: original.servers, info: original.info, openapi: original.openapi }) + '\n');
  assert.deepEqual(readFileSync(`${root}/.ojak-export.json`), oldReceipt);
  ok('seal-contracts');
  assert.doesNotMatch(ok('check'), /specs in this repository differ|new versions are available/);
  assert.match(ok('publish'), /0 new, 0 new versions, 2 unchanged/);
  assert.match(ok('propose', 'equivalent'), /No spec differs from the published contracts/);
  assert.deepEqual(await state(), baselineRegistry);
  assert.deepEqual(JSON.parse(ok('search', '--json')), baselineSearch);
  assert.deepEqual(JSON.parse(ok('impact', '--env', 'prod', '--json')), baselineImpact);
  ok('update', 'consumer');
  assert.equal(readFileSync(lock, 'utf8'), baselineLock);
  ok('record-deploy', 'provider', '--env', 'prod', '--revision', 'code-first');
  const record = await registry.api('GET', `/groups/${group}-deployments/artifacts/prod.provider/versions/branch=latest/content`);
  assert.deepEqual((typeof record === 'string' ? JSON.parse(record) : record).running.map((r) => [r.revision, r.provides]), [['code-first', { 'provider-openapi': '1' }]]);
  assert.deepEqual(gate(), baselineGate);
  const incompatible = structuredClone(original);
  const result = incompatible.components.schemas.Result;
  delete result.properties.status; result.properties.replacement = { type: 'string' };
  result.required = ['replacement'];
  writeFileSync(provider, JSON.stringify(incompatible)); ok('seal-contracts');
  const incompatibleGate = run('can-i-deploy', 'provider', '--env', 'prod', '--json');
  assert.equal(incompatibleGate.status, 1, incompatibleGate.stdout + incompatibleGate.stderr);
  assert.equal(JSON.parse(incompatibleGate.stdout).verdict, 'INCOMPATIBLE');
  assert.ok(JSON.parse(incompatibleGate.stdout).contracts.some((c) => c.id === 'provider-openapi' && c.service === 'consumer' && c.problems.some((p) => p.level === 'block')));
  const impact = run('impact', '--env', 'prod', '--json');
  if (impact.status === 2) {
    // Diagnose an upstream failure using only this isolated fixture. Execute the
    // same dry-run endpoint directly, without source receipts or deployment reads.
    const { readOpenapi } = await import('../lib/overlay.js');
    const { parse, stringify } = await import('yaml');
    const after = readOpenapi(`${root}/specs`, 'openapi/provider.yaml').content;
    const old = await registry.api('GET', `/groups/${group}/artifacts/provider-openapi/versions/branch=latest/content`);
    const legacy = spec('legacy', 'getLegacy');
    legacy.components.schemas.Result = structuredClone(result);
    const probes = [
      ['provider-unchanged', 'provider-openapi', typeof old === 'string' ? old : JSON.stringify(old)],
      ['provider-changed-original', 'provider-openapi', after],
      ['provider-changed-json', 'provider-openapi', JSON.stringify(parse(after))],
      ['provider-changed-yaml', 'provider-openapi', stringify(parse(after))],
      ['legacy-changed-no-overlay', 'legacy-openapi', stringify(legacy)],
    ];
    for (const [probe, id, content] of probes) {
      try {
        await registry.api('POST', `/groups/${group}/artifacts/${id}/versions?dryRun=true`, {
          content: { content, contentType: 'application/x-yaml', references: [] },
        });
        t.diagnostic(`${probe}: accepted`);
      } catch (error) {
        // Only expose the status and error class of the synthetic request.
        t.diagnostic(`${probe}: status=${error.status ?? 'unknown'} name=${String(error.problem?.name ?? error.kind ?? 'unknown').replace(/[^\w.-]/g, '').slice(0, 100)}`);
      }
    }
    assert.deepEqual(await versions(), baselineRegistry.versions, 'Diagnostic dry runs must not change published versions');
  }
  assert.equal(impact.status, 1, impact.stdout + impact.stderr);
  const report = JSON.parse(impact.stdout);
  assert.equal(report.safe, false);
  assert.ok(report.contracts.some((c) => c.id === 'provider-openapi' && c.users.some((u) => u.service === 'consumer' && u.breaks)));
  assert.deepEqual(await versions(), baselineRegistry.versions);

  // Seed the historical representation exactly as an older CLI could have
  // published it. A new export must not hide the unreadable stored version.
  const broken = spec('legacybroken', 'getBroken'), brokenSource = JSON.stringify(broken);
  const older = brokenSource.replace('"operationId":"getBroken"', 'x-allowed-callers: [ consumer ], "operationId":"getBroken"');
  mkdirSync(`${root}/legacybroken`);
  writeFileSync(`${root}/legacybroken/ojak.yaml`, 'service: legacybroken\n');
  writeFileSync(`${root}/specs/openapi/legacybroken.yaml`, brokenSource);
  writeFileSync(`${root}/specs/openapi/legacybroken.overlay.yaml`, readFileSync(`${root}/specs/openapi/provider.overlay.yaml`, 'utf8').replace('./provider.yaml', './legacybroken.yaml'));
  await registry.api('POST', `/groups/${group}/artifacts`, {
    artifactId: 'legacybroken-openapi', artifactType: 'OPENAPI', labels: { owner: 'legacybroken' },
    firstVersion: { content: { content: older, contentType: 'application/x-yaml', references: [] } },
  });
  writeFileSync(provider, JSON.stringify(original));
  const legacyState = await state();
  const legacyError = (...args) => {
    const r = run(...args);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /Published OpenAPI legacybroken-openapi version 1.*flow-style YAML.*registry administrator/);
  };
  unlinkSync(declaration);
  unlinkSync(`${root}/.ojak-export.json`);
  legacyError('impact', '--env', 'prod', '--json');
  writeFileSync(declaration, declared + '  - {artifactId: legacybroken-openapi, owner: legacybroken, type: OPENAPI, path: specs/openapi/legacybroken.yaml, source: code-first, exporter: fixture@1}\n');
  ok('seal-contracts');
  legacyError('impact', '--env', 'prod', '--json');
  legacyError('publish');
  legacyError('record-deploy', 'legacybroken', '--env', 'prod', '--revision', 'legacyblocked');
  assert.deepEqual(await state(), legacyState);
});
