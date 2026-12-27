// Keycloak이 발급한 access token을 확인한다. 조건은 레지스트리 앞의 까치(platform/kkachi)와 같다.
import { createRemoteJWKSet, jwtVerify } from 'jose';

export function verifier({ issuer, jwks, clients }) {
  const keys = createRemoteJWKSet(new URL(jwks));
  return async (authorization = '') => {
    const [scheme, raw = ''] = authorization.split(' ');
    if (scheme.toLowerCase() !== 'bearer') return { status: 401, title: 'login is required' };
    let claims;
    try {
      ({ payload: claims } = await jwtVerify(raw, keys, { issuer, requiredClaims: ['exp'], algorithms: ['RS256'] }));
    } catch (e) {
      // 공개 키를 읽지 못한 것은 토큰의 문제가 아니다.
      if (!e.code || e.code === 'ERR_JWKS_TIMEOUT' || e.code === 'ERR_JOSE_GENERIC') return { status: 503, title: 'could not read the keys of the login server' };
      return { status: 401, title: e.code === 'ERR_JWT_EXPIRED' ? 'the login has expired' : 'could not verify the token' };
    }
    if (claims.typ !== 'Bearer' || !clients.includes(claims.azp)) return { status: 401, title: 'this token cannot be used for this service' };
    return { client: claims.azp, user: claims.preferred_username, roles: claims.resource_access?.['seopdari']?.roles ?? [] };
  };
}
