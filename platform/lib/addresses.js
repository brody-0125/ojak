// ojak이 접속하는 서버의 주소. policy.yaml의 addresses를 쓰고, 환경 변수가 있으면 환경 변수를 먼저 쓴다.
import { fail } from './fail.js';
import { policy } from './policy.js';
import { isUrl } from './settings.js';

/** 이름마다 policy.yaml의 항목과 환경 변수, 둘 다 없을 때 쓰는 예시 환경의 주소 */
const SETTINGS = {
  registry: ['registry', 'REGISTRY_URL', 'http://localhost:8070'],
  Keycloak: ['keycloakRealm', 'KEYCLOAK_REALM_URL', 'http://localhost:8180/realms/platform'],
  'mock server': ['mockServer', 'MOCK_SERVER_URL', 'http://localhost:8586'],
  portal: ['portal', 'PORTAL_URL', 'http://localhost:3100'],
  Tempo: ['tempo', 'TEMPO_URL', 'http://localhost:3200'],
};

/** 끝에 /를 적은 주소도 받는다. 경로를 붙일 때 //가 되지 않게 뗀다. */
export function addressOf(server, env = process.env, addresses = policy.addresses) {
  const [key, variable, local] = SETTINGS[server];
  if (env[variable] && !isUrl(env[variable])) fail(`${variable} is an address that starts with http:// or https://: ${env[variable]}`);
  return (env[variable] || addresses?.[key] || local).replace(/\/+$/, '');
}

/** 주소가 틀렸을 때 고칠 곳. 주소를 정하지 않는 서버면 undefined다. */
export function sourceOf(server, env = process.env) {
  if (!Object.hasOwn(SETTINGS, server)) return undefined;
  const [key, variable] = SETTINGS[server];
  return env[variable] ? `fix the environment variable ${variable}` : `set the environment variable ${variable}, or fix addresses.${key} in platform/policy.yaml`;
}
