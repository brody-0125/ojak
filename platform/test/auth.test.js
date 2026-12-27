// 사람과 CI가 각각 어디까지 할 수 있는지 확인한다. Keycloak, 레지스트리, 모의 서버가 필요하다: examples/commerce/tools/run-mock.sh
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { before, test } from 'node:test';
import { spawn } from 'node:child_process';
import { SOURCE } from './support.js';

const REGISTRY = process.env.REGISTRY_URL ?? 'http://localhost:8070', MOCKS = process.env.MOCK_SERVER_URL || 'http://localhost:8586';
const { authHeader, REALM_URL } = await import('../lib/auth.js');
const API = `${REGISTRY}/apis/registry/v3`;
const PORTAL = 'http://localhost:3100/signed-in.html', OIDC = `${REALM_URL}/protocol/openid-connect`;

/** 쿠키를 지니고 이동하는 작은 브라우저. 폼을 채워 보내고 다음 화면을 돌려준다. */
function browser() {
  const jar = new Map();
  const visit = async (url, options = {}) => {
    const response = await fetch(url, { ...options, redirect: 'manual', headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } });
    for (const c of response.headers.getSetCookie()) { const [, name, value] = /^([^=]+)=([^;]*)/.exec(c); jar.set(name, value); }
    const next = response.headers.get('location') && new URL(response.headers.get('location'), url).href;
    return !next || next.startsWith(PORTAL) ? { url: next ?? url, html: await response.text() } : visit(next);
  };
  const submit = ({ url, html }, fields) => {
    const hidden = [...html.matchAll(/type="hidden" name="([^"]+)" value="([^"]*)"/g)].map((m) => [m[1], m[2]]);
    return visit(new URL(/action="([^"]+)"/.exec(html)[1].replaceAll('&amp;', '&'), url).href, { method: 'POST', body: new URLSearchParams([...hidden, ...Object.entries(fields)]) });
  };
  return { visit, submit };
}

/** 포털과 같은 인가 코드 + PKCE 방식으로 로그인한다. */
async function portalLogin(username) {
  const verifier = randomBytes(32).toString('base64url'), code_challenge = createHash('sha256').update(verifier).digest('base64url'), { visit, submit } = browser();
  const page = await visit(`${OIDC}/auth?${new URLSearchParams({ client_id: 'platform-portal', redirect_uri: PORTAL, response_type: 'code', scope: 'openid', code_challenge, code_challenge_method: 'S256' })}`);
  const code = new URL((await submit(page, { username, password: 'temp' })).url).searchParams.get('code');
  return (await fetch(`${OIDC}/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', client_id: 'platform-portal', code, redirect_uri: PORTAL, code_verifier: verifier }) })).json();
}
const status = async (method, url, headers = {}, body) => {
  const response = await fetch(url, { method, headers: { ...headers, ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body) });
  await response.arrayBuffer();
  return response.status;
};
const bearer = (token) => ({ authorization: `Bearer ${token}` });
const TESTS = { serviceId: '주문 API:1.0.0', testEndpoint: 'http://localhost:1', runnerType: 'OPEN_API_SCHEMA', timeout: 100 };

const people = {};
before(async () => { for (const name of ['admin', 'owner', 'dev', 'guest']) people[name] = await portalLogin(name); });

test('포털 사용자: 역할에 따라 읽기, 계약 시험, 등록 권한이 다르다', async () => {
  const group = `auth-${randomBytes(4).toString('hex')}`;
  const actual = {};
  for (const [name, headers] of [['로그인 안 함', {}], ...Object.entries(people).map(([n, t]) => [n, bearer(t.access_token)])]) {
    actual[name] = [
      await status('GET', `${MOCKS}/api/services`, headers), await status('POST', `${MOCKS}/api/tests`, headers, TESTS),
      await status('GET', `${API}/groups`, headers), await status('POST', `${API}/groups`, headers, { groupId: group }),
    ];
  }
  await fetch(`${API}/groups/${group}`, { method: 'DELETE', headers: bearer(people.admin.access_token) });
  // 모의 서버 조회, 계약 시험 실행, 레지스트리 읽기, 레지스트리 등록
  assert.deepEqual(actual, { '로그인 안 함': [401, 401, 401, 401], admin: [200, 201, 200, 200], owner: [200, 201, 200, 403], dev: [200, 201, 200, 403], guest: [403, 403, 403, 403] });
});

test('쓸 수 없는 토큰: 고친 토큰, 서명 없는 토큰, ID 토큰을 거절한다', async () => {
  const [header, payload, signature] = people.dev.access_token.split('.'), claims = JSON.parse(Buffer.from(payload, 'base64url'));
  claims.realm_access.roles.push('sr-admin');
  const changed = Buffer.from(JSON.stringify(claims)).toString('base64url'), none = Buffer.from('{"alg":"none"}').toString('base64url');
  for (const token of [`${header}.${changed}.${signature}`, `${none}.${changed}.`, people.dev.id_token]) assert.equal(await status('GET', `${API}/groups`, bearer(token)), 401);
});

test('모의 서버에는 화면이 없고, 모의 주소는 로그인 없이 답한다', async () => {
  assert.equal(await status('GET', `${MOCKS}/`), 403);
  assert.equal(await status('GET', `${MOCKS}/rest/${encodeURIComponent('재고 API')}/1.0.0/availability?skuIds=SKU-10023`), 200);
});

test('ojak login: 개발자는 자기 계정으로 읽고, 등록은 하지 못한다', async () => {
  const home = mkdtempSync(`${tmpdir()}/ojak-`), { OJAK_CLIENT_ID, OJAK_CLIENT_SECRET, ...env } = process.env;
  const ojak = (args, onLine) => new Promise((done) => {
    const child = spawn('node', [`${SOURCE}platform/ojak.js`, ...args], { env: { ...env, XDG_CONFIG_HOME: home, REGISTRY_GROUP: 'commerce', OJAK_NO_BROWSER: '1' } });
    let out = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => { out += d; onLine?.(out); });
    child.on('close', (code) => done({ code, out }));
  });
  try {
    assert.match((await ojak(['pull', 'order-openapi', `${home}/order.yaml`])).out, /ojak login/);
    const signIn = async (args, finish) => {
      let approved;
      const login = await ojak(args, (out) => {
        const url = /https?:\S+/.exec(out)?.[0], { visit, submit } = browser();
        if (url) approved ??= visit(url).then((page) => submit(page, { username: 'dev', password: 'temp' })).then((page) => finish(page, submit));
      });
      await approved;
      assert.match(login.out, /Logged in as dev/);
    };
    // 다른 기기의 브라우저로 하는 방식과, 로그인한 뒤 127.0.0.1로 돌아오는 기본 방식을 차례로 확인한다.
    await signIn(['login', '--device'], (page, submit) => submit(page, { accept: 'yes' }));
    await signIn(['login'], (page) => page);
    assert.equal((await ojak(['pull', 'order-openapi', `${home}/order.yaml`])).code, 0);
    assert.match((await ojak(['publish'])).out, /not authorized|not permitted/);
    // 기한이 남은 토큰을 서버가 받지 않으면 다시 로그인하지 않아도 새 토큰을 받는다.
    const file = `${home}/ojak/login.json`, login = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, JSON.stringify({ ...login, accessToken: 'no.longer.valid' }));
    const again = await ojak(['pull', 'order-openapi', `${home}/order.yaml`]);
    assert.equal(again.code, 0, again.out);
    assert.notEqual(JSON.parse(readFileSync(file, 'utf8')).accessToken, 'no.longer.valid');
  } finally { rmSync(home, { recursive: true }); }
});

/** CI의 서비스 계정으로 토큰을 받는다. */
const account = async (id) => (await (await fetch(`${OIDC}/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id, client_secret: `${id}-temp-secret` }) })).json()).access_token;

test('CI 계정: 읽기, 제안, 등록 계정은 맡은 일만 할 수 있다', async () => {
  const id = `ci-${randomBytes(4).toString('hex')}`, draft = (artifactId) => ({ artifactId, artifactType: 'OPENAPI', firstVersion: { content: { content: 'openapi: 3.0.3\ninfo: { title: t, version: "1" }\npaths: {}\n', contentType: 'application/x-yaml' } } });
  const actual = {}, admin = bearer(people.admin.access_token);
  // 다른 시험이 이 계약을 제안으로 읽지 않도록, 실패해도 지운다.
  try {
    for (const name of ['ojak-ci-read', 'ojak-ci-propose', 'ojak-ci']) {
      const headers = bearer(await account(name)), post = (group) => status('POST', `${API}/groups/${group}/artifacts`, headers, draft(`${id}-${name}`));
      actual[name] = [await status('GET', `${API}/groups/commerce/artifacts`, headers), await post('commerce-proposals'), await post(`auth-${id}`), await post('commerce-deployments')];
    }
  } finally {
    const groups = ['commerce-proposals', 'commerce-deployments'], names = ['ojak-ci-read', 'ojak-ci-propose', 'ojak-ci'];
    for (const path of [`auth-${id}`, ...groups.flatMap((g) => names.map((n) => `${g}/artifacts/${id}-${n}`))]) await fetch(`${API}/groups/${path}`, { method: 'DELETE', headers: admin });
  }
  // 계약 읽기, 제안, 계약 등록, 배포 기록
  assert.deepEqual(actual, { 'ojak-ci-read': [200, 403, 403, 403], 'ojak-ci-propose': [200, 200, 403, 403], 'ojak-ci': [200, 200, 200, 200] });
});
test('읽기 계정으로도 MR의 영향 확인을 할 수 있다', async () => {
  const env = { ...process.env, OJAK_CLIENT_ID: 'ojak-ci-read', OJAK_CLIENT_SECRET: 'ojak-ci-read-temp-secret', REGISTRY_GROUP: 'commerce' };
  const code = await new Promise((done) => spawn('node', [`${SOURCE}platform/ojak.js`, 'impact', '--env', 'prod'], { env }).on('close', done));
  assert.equal(code, 0);
});

test('CLI: 계정을 쓸 수 없으면 저장해 둔 계약으로 넘어가지 않고 멈춘다', async () => {
  const home = mkdtempSync(`${tmpdir()}/ojak-`), work = `${home}/repo`, { OJAK_CLIENT_ID, OJAK_CLIENT_SECRET, CI, ...rest } = process.env;
  mkdirSync(`${work}/.git`, { recursive: true });
  writeFileSync(`${work}/ojak.yaml`, 'service: front\n');
  const check = (env) => new Promise((done) => {
    const child = spawn('node', [`${SOURCE}platform/ojak.js`, 'check'], { cwd: work, env: { ...rest, XDG_CONFIG_HOME: home, XDG_CACHE_HOME: home, REGISTRY_GROUP: 'commerce', OJAK_ROOT: '', ...env } });
    let out = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => { out += d; });
    child.on('close', (code) => done([code, out]));
  });
  const empty = createServer((req, res) => res.writeHead(200, { 'content-type': 'application/json' }).end('{"artifacts":[],"versions":[],"count":0}'));
  await new Promise((done) => empty.listen(0, done));
  const login = { OJAK_CLIENT_ID, OJAK_CLIENT_SECRET, REGISTRY_URL: `http://localhost:${empty.address().port}` };
  try {
    assert.equal((await check(login))[0], 0); // 사본이 저장된다.
    await new Promise((done) => empty.close(done));
    const [code, out] = await check(login);
    assert.deepEqual([code, /last downloaded contracts/.test(out)], [0, true]);
    for (const [env, message] of [[{}, /ojak login/], [{ OJAK_CLIENT_ID }, /OJAK_CLIENT_SECRET for the account \S+ is empty/], [{ OJAK_CLIENT_ID, OJAK_CLIENT_SECRET: '$OJAK_READ_SECRET' }, /is empty/], [{ OJAK_CLIENT_ID, OJAK_CLIENT_SECRET: 'wrong' }, /refused the account/], [{ ...login, CI: 'true' }, /Cannot connect to registry/]]) {
      const [failed, text] = await check({ REGISTRY_URL: login.REGISTRY_URL, ...env });
      assert.equal(failed, 2, text);
      assert.match(text, message);
    }
  } finally { rmSync(home, { recursive: true }); }
});

/** ojak login과 같은 방식으로 사람의 토큰을 받는다. */
async function deviceLogin(username) {
  const post = async (path, body) => (await fetch(`${OIDC}/${path}`, { method: 'POST', body: new URLSearchParams({ client_id: 'ojak-cli', ...body }) })).json(), { visit, submit } = browser();
  const verifier = randomBytes(32).toString('base64url');
  const device = await post('auth/device', { code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' });
  await submit(await submit(await visit(device.verification_uri_complete), { username, password: 'temp' }), { accept: 'yes' });
  return (await post('token', { grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: device.device_code, code_verifier: verifier })).access_token;
}
const mcp = await fetch('http://localhost:8770/-/live').then(() => true, () => false);
test('공용 MCP 서버: 레지스트리를 읽을 수 없는 사람은 들어오지 못한다', { skip: !mcp && '공용 MCP 서버가 없다: docker compose -f docker-compose.infra.yml --profile mcp up -d' }, async () => {
  const message = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } };
  const enter = (token) => status('POST', 'http://localhost:8770/mcp', { ...bearer(token), accept: 'application/json, text/event-stream' }, message);
  assert.deepEqual([await enter(await deviceLogin('guest')), await enter(await deviceLogin('dev')), await enter(await account('ojak-ci-read'))], [403, 200, 200]);
});
