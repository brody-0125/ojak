// API를 부르는 쪽이 보내야 하는 자격 증명. 스펙의 security와 securitySchemes만 읽고, 이름은 가정하지 않는다.

/** 인증 방식을 적지 않은 스펙에 보내 볼 서비스 키의 헤더 */
const UNDECLARED = 'X-Service-Key';

const bearer = (s) => (s?.type === 'http' && s.scheme?.toLowerCase() === 'bearer') || ['oauth2', 'openIdConnect'].includes(s?.type);
// 쿠키는 브라우저가 스스로 보내므로 서비스 키로 보지 않는다.
const secretKey = (s) => s?.type === 'apiKey' && s.in !== 'cookie';
const accepted = (doc, op) => op.security ?? doc.security;

/**
 * keyHeaders는 서비스 키를 넣을 헤더, tokens는 bearer 토큰의 이름이고, tokenOnly면 토큰 없이 부를 수 없다.
 * 인증 방식을 적지 않은 스펙은 서비스 키를 받는다고 본다.
 */
export function credentialsOf(doc, op) {
  const ways = accepted(doc, op), schemes = doc.components?.securitySchemes ?? {};
  if (!ways) return { keyHeaders: [UNDECLARED], tokens: [], tokenOnly: false };
  const names = [...new Set(ways.flatMap(Object.keys))];
  return {
    keyHeaders: names.filter((n) => secretKey(schemes[n]) && schemes[n].in === 'header').map((n) => schemes[n].name),
    tokens: names.filter((n) => bearer(schemes[n])),
    tokenOnly: ways.length > 0 && ways.every((one) => Object.keys(one).some((n) => bearer(schemes[n]))),
  };
}

/** 서비스 키가 있어야만 부를 수 있는 API인지. 브라우저에는 키를 둘 수 없다. 키 없이 부르는 방법을 하나라도 적었으면 아니다. */
export function needsServiceKey(doc, op) {
  const ways = accepted(doc, op) ?? [], schemes = doc.components?.securitySchemes ?? {};
  return ways.length > 0 && ways.every((one) => Object.keys(one).some((n) => secretKey(schemes[n])));
}
