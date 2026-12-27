// 인증 서버의 주소를 OIDC discovery로 찾는다. 찾지 못하면 Keycloak의 표준 경로를 쓴다.
// 로그인할 때 찾은 주소는 저장해 두고 갱신과 logout에서 다시 쓴다.
const FIELDS = { token: ['token_endpoint', 'token'], authorize: ['authorization_endpoint', 'auth'], device: ['device_authorization_endpoint', 'auth/device'], revoke: ['revocation_endpoint', 'revoke'] };
const found = new Map();

/** Keycloak의 표준 경로. 주소를 저장하지 않은 이전 로그인에도 쓴다. */
export const standard = (issuer) => Object.fromEntries(Object.entries(FIELDS).map(([name, [, path]]) => [name, `${issuer}/protocol/openid-connect/${path}`]));

async function discover(issuer) {
  try {
    const response = await fetch(`${issuer}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(5_000), redirect: 'error' });
    return response.ok ? await response.json() : {};
  } catch { return {}; }
}

/** 비밀 값과 토큰을 보내는 주소이므로, 설정한 서버가 아닌 곳을 가리키는 값은 쓰지 않는다. */
export async function endpoints(issuer) {
  if (!found.has(issuer)) {
    found.set(issuer, discover(issuer).then((document) => Object.fromEntries(Object.entries(FIELDS).map(([name, [field]]) => {
      const usable = URL.canParse(document?.[field] ?? '') && new URL(document[field]).origin === new URL(issuer).origin;
      return [name, usable ? document[field] : standard(issuer)[name]];
    }))));
  }
  return found.get(issuer);
}
