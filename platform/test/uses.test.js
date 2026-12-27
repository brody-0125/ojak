import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { workspace } from './support.js';
import { checkGenerated, declare, generate, guidance } from '../lib/generation/codegen.js';
import { headerRules, requireAllowedHeaders } from '../lib/headers.js';
import { LANGUAGES } from '../lib/languages/index.js';

let w;
before(() => { w = workspace(); });
after(() => w.remove());

const file = (path) => readFileSync(`${w.root}/${path}`, 'utf8');
const manifest = (body) => writeFileSync(`${w.root}/services/display/ojak.yaml`, `service: display\nlanguage: typescript\noutput: src/infrastructure/client\n${body}\n`);
const model = () => { const p = w.catalog().project('display'); return { apis: p.apis, http: p.http, queries: p.queries, headers: p.headers }; };

test('uses의 필드와 호출 설정을 읽고, 최상위에 적은 apis와 graphql은 적을 곳을 알린다', () => {
  const original = file('services/display/ojak.yaml');
  try {
    manifest('uses:\n  catalog:\n    apis:\n      getProduct: { fields: [productId], timeoutMs: 2000 }');
    assert.deepEqual(model(), { apis: [{ service: 'catalog', id: 'catalog-openapi', operations: ['getProduct'], fields: { getProduct: ['productId'] } }], http: { catalog: { getProduct: { timeoutMs: 2000 } } }, queries: [], headers: {} });
    for (const key of ['apis', 'graphql']) {
      manifest(`${key}:\n  catalog: [getProduct]`);
      assert.throws(() => w.catalog(), (e) => e.expected && e.message.includes(`unknown entries: ${key} (write it under uses.<service>)`), key);
    }
    manifest('configuration: maybe');
    assert.throws(() => w.catalog(), /configuration is create \(the default\) or none/);
    manifest('uses:\n  catalog:\n    header: {}');
    assert.throws(() => w.catalog(), /unknown entries: header/);
  } finally { writeFileSync(`${w.root}/services/display/ojak.yaml`, original); }
});

test('ojak add는 uses에 적고, configuration none이면 연결 파일을 만들지 않는다', async () => {
  const original = file('services/display/ojak.yaml');
  try {
    manifest('configuration: none\nowned: src/none/clients.ts\nuses:\n  catalog:\n    apis:\n      getProduct: [productId]');
    declare(w.catalog(), 'display', 'point', ['getPointBalance']);
    assert.match(file('services/display/ojak.yaml'), / {2}point:\n {4}apis:\n {6}getPointBalance: all/);
    rmSync(`${w.root}/services/display/src/none`, { recursive: true, force: true });
    await generate(w.catalog(), [w.catalog().project('display')], { source: 'local' });
    assert.ok(!existsSync(`${w.root}/services/display/src/none/clients.ts`));
  } finally { writeFileSync(`${w.root}/services/display/ojak.yaml`, original); }
});

test('이미 있는 연결 파일에 새 서비스가 빠져 있으면 더할 코드와 주소를 알리고, 더한 뒤에는 알리지 않는다', async () => {
  const original = file('services/display/ojak.yaml'), owned = `${w.root}/services/display/src/wired/clients.ts`, make = async () => (await generate(w.catalog(), [w.catalog().project('display')], { source: 'local' }))[0];
  try {
    manifest('owned: src/wired/clients.ts\nuses:\n  catalog:\n    apis:\n      getProduct: [productId]');
    assert.deepEqual((await make()).snippets, []);
    declare(w.catalog(), 'display', 'point', ['getPointBalance']);
    const { snippets } = await make();
    assert.equal(snippets.length, 1);
    assert.match(snippets[0], /Code to add to src\/wired\/clients\.ts:[\s\S]*In urls:\n {2}point: 'http[^']+',\nIn clients:\n {4}point: new PointApi/);
    assert.deepEqual((await make()).snippets, []);
    assert.ok(existsSync(owned));
    // 연결 설정 파일은 서비스 키만 보내므로, 토큰만 받는 API를 처음 쓸 때는 토큰을 직접 넣으라고 알린다.
    declare(w.catalog(), 'display', 'storefront-bff', ['getOrder']);
    const bff = guidance(await make()).join('\n');
    assert.match(bff, /storefront-bff accepts getOrder only with a token .*\(customerToken in the spec\)\. src\/wired\/clients\.ts sends only the service key/);
    assert.doesNotMatch(guidance(await make()).join('\n'), /only with a token/);
  } finally { writeFileSync(`${w.root}/services/display/ojak.yaml`, original); }
});

test('헤더 설정은 salt를 직접 적거나 서명이 안전하지 않으면 거절한다', () => {
  const rule = (sign) => () => headerRules({ 'X-Token': { sign: { account: 'order', saltEnv: 'SALT', ...sign } } }, 'h');
  for (const [sign, message] of [
    [{ salt: 'x' }, /do not write the salt/], [{ expiresInSeconds: 60 }, /used together/], [{ token: '{account}' }, /must contain \{signature\}/],
    [{ token: '{salt}{signature}' }, /cannot use \{salt\}/], [{ token: '{expiresAt}.{signature}', expiresInSeconds: 60 }, /message must contain it too/],
    [{ message: '{salt}' }, /cannot use \{salt\}/], [{ account: '주문', token: '{account}.{signature}' }, /cannot be put into a header/],
    [{ algorithm: 'jwt-hs256', token: '{signature}' }, /does not use token/], [{ algorithm: 'md5' }, /is one of/],
    [{ algorithm: 'sha256' }, /message must contain \{salt\}\. Example/], [{ algorithm: 'sha512', message: '{account}' }, /message must contain \{salt\}/],
    [{ algorithm: 'sha256', message: '{salt}{account}', saltEncoding: 'hex' }, /saltEncoding is text/],
    [{ token: '{account}.{signature}', message: 'x' }, /token contains \{account\}/], [{ token: '{issuedAt}.{signature}' }, /token contains \{issuedAt\}/],
  ]) assert.throws(rule(sign), message, JSON.stringify(sign));
  assert.equal(rule({ algorithm: 'sha256', message: '{salt}{account}' })().length, 1);
  for (const [name, value, message] of [['Host', { value: 'a' }, /cannot be set here/], ['X-A', { value: 'a\nb' }, /cannot be put into a header/], ['X-A', { env: 'A', value: 'b' }, /one of env/]]) {
    assert.throws(() => headerRules({ [name]: value }, 'h'), message);
  }
});

test('헤더를 적으면 생성 코드에 규칙이 들어가고, 바꾸면 ojak check가 알린다', async () => {
  const yaml = (path, service, headers) => { const before = file(path); w.edit(path, `uses:\n  ${service}:\n`, `uses:\n  ${service}:\n    headers:\n${headers}\n`); return () => writeFileSync(`${w.root}/${path}`, before); };
  const headers = '      X-Caller-Token: { env: CALLER_TOKEN }\n      X-Signed:\n        sign: { account: a$b, saltEnv: SALT, algorithm: jwt-hs256, claims: { iss: "q\\"$x" } }';
  const restore = [yaml('services/display/ojak.yaml', 'catalog', headers), yaml('services/shipping/ojak.yaml', 'order', headers),
    yaml('services/spring/order/ojak.yaml', 'member', headers), yaml('terminal/ojak.yaml', 'wms', headers)];
  w.edit('services/shipping/ojak.yaml', 'language: go', 'language: go\nconfiguration: none');
  try {
    const projects = ['display', 'shipping', 'order', 'terminal'].map((n) => w.catalog().project(n));
    await generate(w.catalog(), projects, { source: 'local' });
    assert.match(file('services/display/src/infrastructure/client/catalog/generated/policy.ts'), /name: 'X-Caller-Token', kind: 'env', source: 'CALLER_TOKEN'/);
    assert.match(file('services/shipping/internal/generated/order/call_policies.go'), /Headers: headers/);
    assert.match(file('services/spring/order/infrastructure/src/main/kotlin/commerce/order/infrastructure/client/member/generated/CallPolicies.kt'), /HeaderRule\("X-Caller-Token", "env", "CALLER_TOKEN", null\)/);
    assert.match(file('terminal/generated/wms-client/src/policy.rs'), /headers: HEADERS/);
    assert.deepEqual((await checkGenerated(w.catalog(), w.catalog().project('display'))).problems, []);
    w.edit('services/display/ojak.yaml', 'env: CALLER_TOKEN', 'env: OTHER_TOKEN');
    assert.match((await checkGenerated(w.catalog(), w.catalog().project('display'))).problems.join(), /headers of catalog/);
  } finally { restore.forEach((r) => r()); }
});

test('확장 헤더는 API의 헤더 인자나 자격 증명 헤더를 덮지 못한다', () => {
  const doc = { components: { securitySchemes: { token: { type: 'http', scheme: 'bearer' } }, parameters: { member: { name: 'X-Member-Id', in: 'header' } } },
    paths: { '/a': { parameters: [{ $ref: '#/components/parameters/member' }], post: { parameters: [{ name: 'Idempotency-Key', in: 'header' }, { name: 'q', in: 'query' }] } } } };
  const check = (name, kind = 'env') => () => requireAllowedHeaders('store', doc, [{ name, kind }]);
  assert.throws(check('x-member-id', 'value'), /is a parameter of an API/);
  assert.throws(check('Idempotency-Key'), /is a parameter of an API/);
  assert.throws(check('authorization', 'value'), /as a credential/);
  assert.doesNotThrow(check('Authorization'));
  assert.doesNotThrow(check('q', 'value'));
});

test('Rust의 연결 코드는 스펙이 받는 자격 증명을 넣는다', () => {
  const doc = (schemes, security) => ({ security, components: { securitySchemes: schemes }, paths: { '/orders': { get: { operationId: 'getOrders' }, post: { operationId: 'createOrder', security: [] } } } });
  const key = { type: 'apiKey', in: 'header', name: 'X-Service-Key' }, bearer = { type: 'http', scheme: 'bearer' };
  const code = (operations, spec) => LANGUAGES.rust.addSnippet({ dir: '.', apis: [{ service: 'order', operations }], places: {}, config: {} }, 'order', '', '/nowhere/', spec);
  assert.match(code(['getOrders'], doc({ key }, [{ key: [] }])), /api_key: Some\(order_client::apis::configuration::ApiKey \{ prefix: None, key: std::env::var\("SERVICE_KEY"\)\? \}\)/);
  assert.match(code(['getOrders'], doc({ key, bearer }, [{ bearer: [] }, { key: [] }])), /SERVICE_KEY/);
  assert.match(code(['getOrders'], doc({ bearer }, [{ bearer: [] }])), /access_token is the token[\s\S]*bearer_access_token: Some\(access_token\)/);
  assert.match(code(['getOrders'], doc({ login: { type: 'oauth2' } }, [{ login: [] }])), / oauth_access_token: Some\(access_token\)/);
  assert.doesNotMatch(code(['createOrder'], doc({ key }, [{ key: [] }])), /SERVICE_KEY|access_token/);
});
