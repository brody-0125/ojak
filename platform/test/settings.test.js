import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { parse, stringify } from 'yaml';
import { SOURCE, workspace } from './support.js';
import { addressOf } from '../lib/addresses.js';
import { checkGenerated, generate } from '../lib/generation/codegen.js';
import { policy } from '../lib/policy.js';
import { httpTimeout, readPolicy } from '../lib/settings.js';

const TEXT = readFileSync(new URL('../policy.yaml', import.meta.url), 'utf8');
const changed = (change) => { const p = parse(TEXT); change(p); return () => readPolicy(stringify(p)); };

let w;
before(() => { w = workspace(); });
after(() => w.remove());
const FILE = 'services/display/ojak.yaml';
/** display의 ojak.yaml을 잠시 바꾼다. */
async function withConfig(change, work) {
  const path = `${w.root}/${FILE}`, original = readFileSync(path, 'utf8');
  try { writeFileSync(path, change(original)); return await work(); } finally { writeFileSync(path, original); }
}

test('policy.yaml의 이름을 잘못 적으면 규칙이 빠진 채 통과하지 않고 가까운 이름을 알린다', () => {
  assert.throws(changed((p) => { p.http.limits = { timeoutMs: 10000, attempt: 3 }; }), /^Error: platform\/policy\.yaml has a problem:\n- http\.limits\.attempt is an unknown entry \(did you mean attempts\?\)$/);
  assert.throws(changed((p) => { p.retention.max = { none: 30, indirect: 7, direkt: 3 }; }), /retention\.max\.direkt is an unknown entry \(did you mean direct\?\)/);
  assert.throws(changed((p) => { delete p.http.limits; delete p.deployGate; }), /has 2 problems:\n- deployGate is missing\n- http\.limits is missing/);
});

test('policy.yaml의 값은 형식과 서로의 크기를 확인한다', () => {
  assert.throws(changed((p) => { p.http.defaults.timeoutMs = '3s'; }), /http\.defaults\.timeoutMs must be a whole number of 1 or more: "3s"/);
  assert.throws(changed((p) => { p.http.defaults.attempts = 5; }), /http\.defaults\.attempts 5 exceeds http\.limits\.attempts 3/);
  assert.throws(changed((p) => { p.delivery.attempts.default = 2; }), /delivery\.attempts\.default 2 is outside/);
  assert.throws(changed((p) => { p.deployGate.prod = 'blcok'; }), /deployGate\.prod must be report or block: "blcok"/);
  assert.throws(changed((p) => { p.topicPrefix = 'commerce'; }), /topicPrefix must be a prefix that ends with a dot/);
  assert.throws(changed((p) => { p.ci.ref = 1.1; }), /ci\.ref must be text\. Put a value such as "1\.10" in quotes: 1\.1/);
  assert.throws(() => readPolicy('a: [1'), /platform\/policy\.yaml:1 Cannot read the YAML/);
});

test('레지스트리의 그룹, 본인을 확인하는 방법, 계약 시험의 키는 policy.yaml이 정한다', () => {
  assert.throws(changed((p) => { delete p.registryGroup; }), /registryGroup is missing/);
  assert.throws(changed((p) => { p.registryGroup = 'a/b'; }), /registryGroup must be a name of letters/);
  assert.throws(changed((p) => { p.identity = { headers: 'X-User' }; }), /identity\.headers is an unknown entry \(did you mean header\?\)/);
  assert.deepEqual(changed((p) => { delete p.identity; })().identity, { header: undefined, tokens: [] });
  assert.equal(changed((p) => { delete p.contractTest; })().contractTest.serviceKey, undefined);
  assert.equal(addressOf('Tempo', {}, { tempo: 'https://tempo.example.com/' }), 'https://tempo.example.com');
});
test('생략할 수 있는 항목은 빈 값으로 채운다', () => {
  const read = changed((p) => { for (const key of ['addresses', 'usage', 'contractTest', 'approval', 'repositories']) delete p[key]; })();
  assert.deepEqual([read.usage, read.contractTest, read.approval, read.repositories], [{ ignoreGroups: [], gateways: [] }, { tokens: {}, values: {} }, { teams: {}, bots: [], services: {} }, {}]);
});

test('ojak.yaml의 값이 틀리면 무시하지 않고 고칠 곳을 알린다', async () => {
  const cases = [
    [(t) => t.replace(/^service:.*\n/m, ''), /display\/ojak\.yaml: service must be the service name/],
    [(t) => t.replace(/^service:.*/m, 'service: ../display'), /service must be the service name/],
    [(t) => t.replace(/^language:.*\n/m, ''), /language is missing/],
    [(t) => t.replace(/^output:.*/m, 'output: 3'), /output must be a path/],
    [(t) => `${t}delivery: { attempt: 9 }\n`, /delivery takes only attempts/],
    [(t) => `${t}delivery: { attempts: abc }\n`, /delivery takes only attempts/],
    [(t) => `${t}delivery: many\n`, /delivery takes only attempts/],
    [(t) => `${t}installed: "false"\n`, /installed is true or false/],
    [(t) => `${t}client: vue\n`, /client is one of react-query, fetch: "vue"/],
  ];
  for (const [change, message] of cases) await withConfig(change, () => assert.throws(() => w.catalog(), message));
});

test('처리 횟수를 바꾸고 다시 생성하지 않으면 알리고, 범위를 벗어나면 생성하지 않는다', async () => {
  const check = () => { const catalog = w.catalog(); return checkGenerated(catalog, catalog.project('display')); };
  const STALE = 'delivery.attempts in ojak.yaml changed but the code was not regenerated';
  await withConfig((t) => `${t}delivery: { attempts: 9 }\n`, async () => assert.ok((await check()).problems.includes(STALE)));
  await withConfig((t) => `${t}delivery: { attempts: 99 }\n`, async () => {
    assert.ok((await check()).problems.some((p) => /must be 3 to 10: 99/.test(p)));
    const catalog = w.catalog();
    await assert.rejects(generate(catalog, [catalog.project('display')], { source: 'local' }), /must be 3 to 10: 99/);
  });
  // 공통값이 바뀐 것은 막지 않고 알리기만 한다.
  const { attempts } = policy.delivery, before = attempts.default;
  try {
    attempts.default = before + 1;
    const { problems, updates } = await check();
    assert.ok(!problems.includes(STALE));
    assert.ok(updates.includes(`delivery attempts (${before} to ${before + 1})`));
  } finally { attempts.default = before; }
});

test('환경 변수의 값이 틀리면 연결 오류로 보이지 않게 먼저 알린다', () => {
  assert.equal(httpTimeout({}), 30000);
  assert.equal(httpTimeout({ OJAK_HTTP_TIMEOUT_MS: '500' }), 500);
  for (const wrong of ['abc', '0', '-1', '1.5']) assert.throws(() => httpTimeout({ OJAK_HTTP_TIMEOUT_MS: wrong }), /OJAK_HTTP_TIMEOUT_MS is a number of milliseconds/);
  assert.throws(() => addressOf('registry', { REGISTRY_URL: 'localhost:8070' }), /REGISTRY_URL is an address that starts with http/);
  const run = (env) => spawnSync(process.execPath, ['--disable-warning=UNDICI-EHPA', `${SOURCE}platform/ojak.js`, 'check', 'all'], { encoding: 'utf8', env: { ...process.env, ...env } });
  for (const [env, message] of [[{ OJAK_HTTP_TIMEOUT_MS: 'abc' }, /^OJAK_HTTP_TIMEOUT_MS is a number of milliseconds of 1 or more: abc\n$/], [{ OJAK_ROOT: '/no/such/folder' }, /^The folder of OJAK_ROOT does not exist: \/no\/such\/folder\n$/]]) {
    const { status, stderr } = run(env);
    assert.equal(status, 2);
    assert.match(stderr, message);
  }
});
