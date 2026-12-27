// 토큰 확인. 인프라가 필요 없다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateKeyPair, SignJWT } from 'jose';
import { verifier } from './auth.js';

const sign = async (alg, key) => `Bearer ${await new SignJWT({}).setProtectedHeader({ alg, kid: 'k' }).setIssuer('i').setExpirationTime('1m').sign(key)}`;
const verify = verifier({ issuer: 'i', jwks: 'http://127.0.0.1:1/certs', clients: ['c'] });

test('공개 키를 읽지 못하면 503이다', async () => {
  const { privateKey } = await generateKeyPair('RS256');
  assert.equal((await verify(await sign('RS256', privateKey))).status, 503);
});

test('RS256이 아닌 토큰은 401이다', async () => {
  assert.equal((await verify(await sign('HS256', new TextEncoder().encode('x'.repeat(32))))).status, 401);
});

// 인증 방식의 이름은 대소문자를 가리지 않는다(RFC 9110). 가렸다면 키를 읽기 전에 401로 답한다.
test('bearer를 소문자로 적은 토큰도 읽는다', async () => {
  const { privateKey } = await generateKeyPair('RS256');
  assert.equal((await verify((await sign('RS256', privateKey)).replace('Bearer', 'bearer'))).status, 503);
  assert.equal((await verify('Basic abc')).status, 401);
});
