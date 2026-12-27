// 저장한 로그인(ojak login)을 여러 ojak이 함께 쓰는 동작을 본다. Keycloak은 가짜 서버로 대신하므로 인프라가 필요 없다.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { after, before, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const AUTH = fileURLToPath(new URL('../lib/auth.js', import.meta.url)), REGISTRY = 'http://registry.example';
let server, realm, home, valid, calls;
const file = () => `${home}/ojak/login.json`;

/** 갱신 토큰을 한 번만 받는다. 쓴 토큰이 다시 오면 세션을 끊는다(revokeRefreshToken). */
before(async () => {
  server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const form = new URLSearchParams(body), path = req.url.split('/').at(-1), send = (status, data) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
    calls.push(path);
    if (path !== 'token') return send(200, {});
    if (form.get('grant_type') === 'authorization_code') return form.get('code') === 'good' && form.get('code_verifier') ? send(200, { access_token: `x.${Buffer.from('{"preferred_username":"dev"}').toString('base64url')}.x`, refresh_token: 'refresh-0', expires_in: 300 }) : send(400, { error: 'invalid_grant' });
    if (form.get('refresh_token') !== `refresh-${valid}`) { valid = -1; return send(400, { error: 'invalid_grant' }); }
    valid += 1;
    setTimeout(() => send(200, { access_token: `access-${valid}`, refresh_token: `refresh-${valid}`, expires_in: 300 }), 100);
  });
  await new Promise((done) => server.listen(0, done));
  realm = `http://localhost:${server.address().port}/realms/test`;
});
after(() => server.close());
beforeEach(() => { rmSync(home ?? '', { recursive: true, force: true }); home = mkdtempSync(`${tmpdir()}/ojak-login-`); mkdirSync(`${home}/ojak`); valid = 0; calls = []; });

const login = (more = {}) => writeFileSync(file(), JSON.stringify({ realm, refreshToken: 'refresh-0', origins: { registry: new URL(REGISTRY).origin }, endpoints: Object.fromEntries(['token', 'revoke'].map((name) => [name, `${realm}/protocol/openid-connect/${name}`])), ...more }), { mode: 0o600 });
const run = (code) => new Promise((done) => {
  const { OJAK_CLIENT_ID, OJAK_CLIENT_SECRET, ...env } = process.env;
  execFile('node', ['--input-type=module', '-e', `import * as auth from ${JSON.stringify(AUTH)};\n${code}`], { env: { ...env, XDG_CONFIG_HOME: home, KEYCLOAK_REALM_URL: realm }, timeout: 30_000 }, (e, out) => done([e?.code ?? 0, out.trim()]));
});
const header = (url = REGISTRY) => run(`auth.authHeader(${JSON.stringify(url)}).then((h) => console.log(h.authorization), (e) => { console.log(e.message); process.exit(2); });`);

test('여러 ojak이 동시에 실행돼도 한 번만 갱신하고 세션이 유지된다', async () => {
  login();
  assert.deepEqual(await Promise.all(Array.from({ length: 6 }, () => header())), Array(6).fill([0, 'Bearer access-1']));
  assert.deepEqual(calls, ['token']);
  assert.deepEqual(await header(), [0, 'Bearer access-1']); // 만료 전에는 갱신하지 않는다.
  assert.equal(calls.length, 1);
  if (process.platform !== 'win32') assert.equal(statSync(file()).mode & 0o777, 0o600);
});
test('접근 토큰이 만료됐거나, 끝난 ojak의 잠금이 남아 있어도 갱신한다', async () => {
  login({ accessToken: 'old', expiresAt: Date.now() });
  writeFileSync(`${file()}.lock`, '999999999');
  assert.deepEqual(await header(), [0, 'Bearer access-1']);
});
test('저장한 로그인의 토큰은 로그인할 때의 서버가 아닌 주소에 보내지 않는다', async () => {
  login({ origins: { registry: REGISTRY, mocks: 'http://mocks.example' } });
  const [code, out] = await header('http://elsewhere.example/apis');
  assert.equal(code, 2, out);
  assert.match(out, /ojak login/);
  assert.equal((await header(`${REGISTRY}/apis`))[0], 0);
  assert.deepEqual(JSON.parse(readFileSync(file(), 'utf8')).origins.registry, REGISTRY); // 갱신해도 남는다.
});
test('logout은 ojak의 토큰만 폐기하고 저장한 파일을 지운다', async () => {
  login();
  assert.deepEqual(await run('await auth.logout();'), [0, '']);
  assert.deepEqual(calls, ['revoke']);
  assert.throws(() => statSync(file()), /ENOENT/);
});

test('ojak login: state가 다른 응답은 무시하고, 맞는 응답의 코드로 토큰을 받는다', async () => {
  const [code, out] = await run(`process.env.OJAK_NO_BROWSER = '1';
let answers;
const name = await auth.login((address) => {
  const q = new URL(address).searchParams, back = q.get('redirect_uri');
  answers = (async () => [q.get('code_challenge_method'), new URL(back).hostname, (await fetch(back + '?state=other&code=x')).status, (await fetch(back + '?state=' + q.get('state') + '&code=good')).status])();
}, { registry: ${JSON.stringify(REGISTRY)} }, { timeoutMs: 10_000 }).catch((e) => e.message);
console.log(JSON.stringify([name, await answers]));`);
  assert.equal(code, 0, out);
  assert.deepEqual(JSON.parse(out), ['dev', ['S256', '127.0.0.1', 400, 200]]);
});
test('ojak login: 응답이 없으면 기다리다가 --device를 안내하고 끝난다', async () => {
  const [, out] = await run("process.env.OJAK_NO_BROWSER = '1';\nconsole.log(await auth.login(() => {}, {}, { timeoutMs: 200 }).catch((e) => e.message));");
  assert.match(out, /--device/);
});

