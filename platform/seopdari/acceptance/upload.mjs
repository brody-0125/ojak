// 시험용 산출물을 모의 서버에 올린다.
import { readFileSync } from 'node:fs';

export const BASE = process.env.MOCK_SERVER_URL ?? 'http://localhost:8586';
const ISSUER = process.env.KEYCLOAK_REALM_URL ?? 'http://localhost:8180/realms/platform';

export async function token() {
  const form = new URLSearchParams({ grant_type: 'client_credentials', client_id: process.env.OJAK_CLIENT_ID ?? 'ojak-ci', client_secret: process.env.OJAK_CLIENT_SECRET ?? 'ojak-ci-temp-secret' });
  return (await (await fetch(`${ISSUER}/protocol/openid-connect/token`, { method: 'POST', body: form })).json()).access_token;
}

export async function upload(file, main = true) {
  const body = new FormData();
  body.set('file', new Blob([readFileSync(new URL(`fixtures/${file}`, import.meta.url))]), file);
  const res = await fetch(`${BASE}/api/artifact/upload?mainArtifact=${main}`, { method: 'POST', headers: { authorization: `Bearer ${await token()}` }, body });
  return { status: res.status, text: await res.text() };
}
