// Keycloak 토큰으로 Apicurio와 모의 서버를 부른다. CI는 서비스 계정을, 개발자는 ojak login으로 로그인한 자기 계정을 쓴다.
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { endpoints } from './adapters/oidc.js';
import { addressOf, sourceOf } from './addresses.js';
import { request } from './http.js';
import { withLock } from './lock.js';

export const REALM_URL = addressOf('Keycloak');
const { OJAK_CLIENT_ID: ID, OJAK_CLIENT_SECRET: SECRET } = process.env;
const CLI = 'ojak-cli';
const FILE = join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'ojak', 'login.json');
const expected = (message) => Object.assign(new Error(message), { expected: true });
/** 연결은 됐지만 계정을 쓸 수 없다. 저장해 둔 계약으로 넘어가지 않고 멈춘다. */
const denied = (message) => Object.assign(expected(message), { denied: true, kind: 'AUTH_REQUIRED' });

async function post(url, body, headers) {
  const response = await request('Keycloak', url, { method: 'POST', body: new URLSearchParams(body), headers });
  const data = (() => { try { return JSON.parse(response.text); } catch { return {}; } })();
  if (response.status === 404) throw expected(`There is no Keycloak realm at ${url.replace(/\/protocol\/openid-connect\/.*$/, '')}. To correct the address, ${sourceOf('Keycloak')}.`);
  if (!response.ok) throw Object.assign(expected(data.error_description ?? `Keycloak refused the request (${response.status}).`), { code: data.error });
  return data;
}

/** 쓰는 도중의 파일을 다른 ojak이 읽지 않도록 임시 파일에 쓰고 이름을 바꾼다. */
function save(token, origins, addresses) {
  mkdirSync(dirname(FILE), { recursive: true, mode: 0o700 });
  const temporary = `${FILE}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify({ realm: REALM_URL, refreshToken: token.refresh_token, accessToken: token.access_token, expiresAt: Date.now() + token.expires_in * 1000, origins, endpoints: addresses }), { mode: 0o600 });
  renameSync(temporary, FILE);
}

function saved() {
  try { const login = JSON.parse(readFileSync(FILE, 'utf8')); return login.realm === REALM_URL && login.origins && login.endpoints ? login : undefined; } catch { return undefined; }
}

/** 저장한 로그인은 한 번에 하나의 ojak만 바꾼다. Keycloak이 갱신 토큰을 한 번만 받는 설정이면, 동시에 갱신할 때 세션이 끊긴다. */
const locked = (work) => withLock(`${FILE}.lock`, work);

/** 서버가 받지 않은 접근 토큰. 기한이 남았어도 다시 쓰지 않는다. */
let refused;
/** 저장해 둔 접근 토큰이 30초 넘게 남았으면 그대로 쓴다. */
const usable = (login) => (login.accessToken && login.accessToken !== refused && login.expiresAt - Date.now() > 30_000 ? { access_token: login.accessToken, expires_in: (login.expiresAt - Date.now()) / 1000, origins: login.origins } : undefined);

async function refresh() {
  const login = saved();
  if (!login) throw denied('You need to log in. Run ojak login.');
  if (usable(login)) return usable(login); // 기다리는 동안 다른 ojak이 갱신했다.
  const token = await post(login.endpoints.token, { grant_type: 'refresh_token', client_id: CLI, refresh_token: login.refreshToken }).catch((e) => { throw e.code ? denied('Your login has expired. Run ojak login again.') : e; });
  save(token, login.origins, login.endpoints);
  return { ...token, origins: login.origins };
}

async function issue() {
  // GitLab은 보호 변수를 보호하지 않은 브랜치에 전달하지 않는다. 그러면 비었거나 $로 시작하는 이름이 그대로 온다.
  if (ID && (!SECRET || SECRET.startsWith('$'))) throw denied(`OJAK_CLIENT_SECRET for the account ${ID} is empty. Check that the CI variable is defined and passed to this branch.`);
  if (!ID && SECRET) throw denied('OJAK_CLIENT_SECRET is set but OJAK_CLIENT_ID is not. Set the account name that matches the secret.');
  if (SECRET) {
    return post((await endpoints(REALM_URL)).token, { grant_type: 'client_credentials' }, { authorization: `Basic ${Buffer.from(`${encodeURIComponent(ID)}:${encodeURIComponent(SECRET)}`).toString('base64')}` })
      .catch((e) => { throw e.code ? denied(`Keycloak refused the account ${ID}. Check OJAK_CLIENT_ID and OJAK_CLIENT_SECRET.`) : e; });
  }
  const login = saved();
  if (!login) throw denied('You need to log in. Run ojak login.');
  return usable(login) ?? locked(refresh);
}

/** 계약 시험이 고객이나 단말로 부를 때 쓰는 토큰. 시험용 클라이언트로 받는다. 비밀 값이 없으면 undefined다. */
export async function testToken({ issuer, client, secretEnv }) {
  const secret = process.env[secretEnv];
  if (!secret || secret.startsWith('$')) return undefined;
  const { access_token } = await post((await endpoints(issuer)).token, { grant_type: 'client_credentials', client_id: client, client_secret: secret })
    .catch((e) => { throw e.code ? denied(`${new URL(issuer).origin} refused the test account ${client}. Check ${secretEnv}.`) : e; });
  return access_token;
}

let token, expires = 0;

/** 요청마다 부른다. 토큰은 끝나기 30초 전까지 다시 쓰고, 한꺼번에 불러도 한 번만 받는다. url은 토큰을 보낼 주소다. */
export async function authHeader(url) {
  if (Date.now() > expires) {
    expires = Infinity;
    token = issue();
    token.then((t) => { expires = Date.now() + (t.expires_in - 30) * 1000; }, () => { expires = 0; });
  }
  const { access_token: access, origins } = await token;
  // 개발자의 토큰은 로그인할 때의 서버에만 보낸다. 주소 환경 변수가 바뀌면 그 주소로 토큰이 가기 때문이다.
  const allowed = url && origins && Object.values(origins), origin = url && new URL(url).origin;
  if (allowed && !allowed.includes(origin)) throw denied(`The saved login is only used for ${allowed.join(', ')}. To connect to ${origin}, run ojak login again.`);
  return { authorization: `Bearer ${access}` };
}

/**
 * 로그인을 붙여 요청한다. Keycloak의 키나 세션이 바뀌면 기한이 남은 토큰도 거절되므로, 401이면 토큰을 새로 받아 한 번만 다시 보낸다.
 * 401은 요청을 처리하지 않았다는 뜻이라 쓰는 요청도 다시 보낼 수 있다.
 */
export async function signedRequest(name, base, url, options) {
  const send = async () => { const headers = await authHeader(base); return { headers, response: await request(name, url, { ...options, headers: { ...headers, ...options.headers } }) }; };
  const first = await send();
  if (first.response.status !== 401) return first.response;
  const mine = first.headers.authorization.slice('Bearer '.length);
  // 함께 보낸 다른 요청이 이미 새로 받았으면 그 토큰을 쓴다.
  if (refused !== mine) { refused = mine; expires = 0; }
  const { response } = await send();
  if (response.status !== 401) return response;
  throw Object.assign(denied(`The ${name} did not accept the login (${base}). ${ID ? `Check that the account ${ID} is in the Keycloak realm that the ${name} trusts: ${REALM_URL}` : 'Run ojak login again.'}`), { status: 401 });
}

/** Keycloak이 모든 사용자에게 주는 역할. 권한을 확인하는 데 도움이 되지 않는다. */
const COMMON_ROLE = /^(default-roles-.*|offline_access|uma_authorization)$/;
/** 지금 쓰는 계정의 이름과 역할. 토큰이 없으면 authHeader와 같은 이유로 실패한다. */
export async function whoami() {
  await authHeader();
  const { access_token: access } = await token, claims = JSON.parse(Buffer.from(access.split('.')[1], 'base64url'));
  const mine = Object.entries(claims.resource_access ?? {}).filter(([client]) => client !== 'account').flatMap(([client, { roles }]) => roles.map((r) => `${client}:${r}`));
  return { name: claims.preferred_username, roles: [...(claims.realm_access?.roles ?? []).filter((r) => !COMMON_ROLE.test(r)), ...mine] };
}

/** 인가 요청에 보낼 challenge와 토큰을 받을 때 낼 verifier */
function pkce() {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: { code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' } };
}

/** 받은 토큰을 저장하고 사용자 이름을 돌려준다. servers는 이 토큰을 보낼 수 있는 주소다. */
async function keep(issued, servers) {
  const addresses = await endpoints(REALM_URL);
  await locked(() => save(issued, Object.fromEntries(Object.entries(servers).map(([name, url]) => [name, new URL(url).origin])), addresses));
  return JSON.parse(Buffer.from(issued.access_token.split('.')[1], 'base64url')).preferred_username;
}

/** 기본 브라우저로 주소를 연다. 열지 못해도 화면에 적은 주소로 로그인할 수 있다. */
function open(url) {
  if (process.env.OJAK_NO_BROWSER) return;
  const [command, ...args] = process.platform === 'darwin' ? ['open'] : process.platform === 'win32' ? ['rundll32', 'url.dll,FileProtocolHandler'] : ['xdg-open'];
  spawn(command, [...args, url], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

/**
 * 브라우저에서 로그인하고 이 컴퓨터의 127.0.0.1로 결과를 한 번 받는다(authorization code + PKCE, RFC 8252).
 * state가 다른 요청은 무시하고 계속 기다린다. 다른 곳에서 만든 로그인 결과를 받지 않기 위해서다.
 */
export async function login(show, servers, { timeoutMs = 300_000 } = {}) {
  const [{ verifier, challenge }, state] = [pkce(), randomBytes(16).toString('base64url')];
  const server = createServer();
  await new Promise((done, stop) => server.once('error', stop).listen(0, '127.0.0.1', done));
  const redirect = `http://127.0.0.1:${server.address().port}/callback`;
  let timer;
  try {
    const result = new Promise((done, stop) => {
      timer = setTimeout(() => stop(expected('Timed out waiting for the login. Run ojak login again. If this computer has no browser, use ojak login --device.')), timeoutMs);
      let used = false;
      server.on('request', async (req, res) => {
        const url = new URL(req.url, redirect), answer = (status, text) => res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', connection: 'close' }).end(text);
        if (used || req.method !== 'GET' || url.pathname !== '/callback' || url.searchParams.get('state') !== state) return answer(400, 'This is not the response to this login request.');
        used = true;
        try {
          const code = url.searchParams.get('code');
          if (!code) throw expected(`Could not log in: ${url.searchParams.get('error_description') ?? url.searchParams.get('error') ?? 'no authorization code'}`);
          const issued = await post((await endpoints(REALM_URL)).token, { grant_type: 'authorization_code', client_id: CLI, code, redirect_uri: redirect, code_verifier: verifier });
          const name = await keep(issued, servers);
          answer(200, 'Logged in. Close this window and return to the terminal.');
          res.once('finish', () => done(name));
        } catch (e) {
          answer(400, 'Could not log in. See the message in the terminal.');
          res.once('finish', () => stop(e));
        }
      });
    });
    const url = `${(await endpoints(REALM_URL)).authorize}?${new URLSearchParams({ client_id: CLI, response_type: 'code', redirect_uri: redirect, state, ...challenge })}`;
    show(url);
    open(url);
    return await result;
  } finally {
    clearTimeout(timer);
    server.close();
    server.closeAllConnections();
  }
}

/** 브라우저가 없는 환경(SSH 등)에서 다른 기기의 브라우저로 로그인한다. */
export async function deviceLogin(show, servers) {
  // ojak-cli는 PKCE를 요구하므로 이 방식에도 함께 보낸다.
  const addresses = await endpoints(REALM_URL), { verifier, challenge } = pkce(), device = await post(addresses.device, { client_id: CLI, ...challenge });
  show(device.verification_uri_complete);
  for (let wait = device.interval ?? 5; ; ) {
    await new Promise((done) => setTimeout(done, wait * 1000));
    try {
      const issued = await post(addresses.token, { grant_type: 'urn:ietf:params:oauth:grant-type:device_code', client_id: CLI, device_code: device.device_code, code_verifier: verifier });
      return await keep(issued, servers);
    } catch (e) {
      if (e.code === 'slow_down') wait += 5;
      else if (e.code !== 'authorization_pending') throw e.code ? expected('Could not log in. Run ojak login --device again.') : e;
    }
  }
}

/** ojak의 토큰만 폐기한다. 로그아웃 주소를 부르면 같은 브라우저의 포털 로그인까지 끝난다. */
export async function logout() {
  await locked(async () => {
    const login = saved();
    if (login) await post(login.endpoints.revoke, { client_id: CLI, token: login.refreshToken, token_type_hint: 'refresh_token' }).catch(() => {});
    rmSync(FILE, { force: true });
  });
}
