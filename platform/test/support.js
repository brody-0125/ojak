// 시험마다 저장소 사본과 레지스트리의 새 그룹을 쓴다. 그래서 등록된 계약을 건드리지 않는다.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const SOURCE = fileURLToPath(new URL('../../examples/commerce/', import.meta.url));
process.env.OJAK_CLIENT_ID ??= 'ojak-ci';
process.env.OJAK_CLIENT_SECRET ??= 'ojak-ci-temp-secret';
process.env.KAFKA_PASSWORD ??= 'temp-admin-kafka';
// 개발자가 받아 둔 계약의 사본을 건드리지 않는다.
// 이미 받은 생성기 jar는 연결해 쓴다. 시험 프로세스마다 다시 받으면 Maven Central이 429로 거절한다.
const downloaded = process.env.XDG_CACHE_HOME ? `${process.env.XDG_CACHE_HOME}/ojak` : `${homedir()}/.cache/ojak`;
/** 받아 둔 jar를 cacheHome에서도 쓰게 연결한다. */
export function linkJars(cacheHome) {
  mkdirSync(`${cacheHome}/ojak`, { recursive: true });
  for (const jar of globSync('*.jar', { cwd: downloaded })) symlinkSync(`${downloaded}/${jar}`, `${cacheHome}/ojak/${jar}`);
}
if (!process.env.XDG_CACHE_HOME) {
  const made = mkdtempSync(`${tmpdir()}/ojak-cache-`);
  linkJars(made);
  process.env.XDG_CACHE_HOME = made;
  process.on('exit', () => rmSync(made, { recursive: true, force: true }));
}
process.env.REGISTRY_GROUP ??= `test-${randomUUID()}`;
export const registry = await import('../lib/registry.js');
const { UNCHECKED } = await import('../lib/languages/typescript.js');
export const { loadCatalog } = await import('../lib/catalog.js');

const COPIED = ['specs', 'conflicts', 'services/display/queries', 'platform/external', ...globSync(['services/{*,*/*}/ojak.{yaml,lock.json}', 'terminal/ojak.{yaml,lock.json}', 'frontend/apps/*/ojak.{yaml,lock.json}'], { cwd: SOURCE })];
export function workspace() {
  const root = mkdtempSync(`${tmpdir()}/platform-`);
  for (const path of COPIED) cpSync(`${SOURCE}${path}`, `${root}/${path}`, { recursive: true });
  return {
    root,
    catalog: () => loadCatalog(root),
    edit(file, from, to) {
      const text = readFileSync(`${root}/${file}`, 'utf8');
      assert.ok(text.includes(from), `${file}에 "${from}"이 없음`);
      writeFileSync(`${root}/${file}`, text.replaceAll(from, to));
    },
    conflict(number) {
      const patch = readdirSync(`${root}/conflicts`).find((f) => f.startsWith(number));
      execFileSync('patch', ['-s', '-p1', '-d', root, '-i', `${root}/conflicts/${patch}`]);
    },
    remove: () => rmSync(root, { recursive: true }),
  };
}

/** 시험이 만든 그룹만 지운다. lib/을 이 파일보다 먼저 불러오면 그룹이 예시의 commerce로 정해져, 등록된 계약을 모두 지우게 된다. */
export async function dropGroups(name = registry.GROUP) {
  assert.match(name, /^test-/, `시험의 그룹이 아니어서 지우지 않는다: ${name}. support.js를 lib/보다 먼저 불러온다`);
  for (const group of [name, `${name}-deployments`, `${name}-proposals`]) await registry.api('DELETE', `/groups/${group}`).catch((e) => { if (e.status !== 404) throw e; });
}
export const ojak = (...args) => spawnSync('node', [`${SOURCE}platform/ojak.js`, ...args], { encoding: 'utf8', env: process.env });

/** 포털을 한 번 빌드해 폴더를 돌려준다. 저장소의 dist는 오래됐을 수 있어 쓰지 않는다. */
export const NO_PORTAL = !existsSync(`${SOURCE}platform/portal/node_modules`) && 'npm install in platform/portal first';
let built;
export function builtPortal() {
  if (built) return built;
  const dir = mkdtempSync(`${tmpdir()}/portal-`), r = spawnSync('npx', ['astro', 'build', '--outDir', dir], { cwd: `${SOURCE}platform/portal`, encoding: 'utf8', env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' } });
  process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return (built = dir);
}

/** TypeScript 코드를 컴파일한다. 생성 코드도 빠짐없이 확인하게, 오류를 알리지 않는 표시를 뺀다. */
export function typecheck(dir) {
  for (const file of globSync('**/*.ts', { cwd: dir, exclude: (name) => name === 'node_modules' })) {
    const text = readFileSync(`${dir}/${file}`, 'utf8');
    if (text.startsWith(UNCHECKED)) writeFileSync(`${dir}/${file}`, text.slice(UNCHECKED.length));
  }
  const { status, stdout, stderr } = spawnSync('node_modules/.bin/tsc', ['--noEmit', '-p', '.'], { cwd: dir, encoding: 'utf8' });
  assert.equal(status, 0, stdout + stderr);
}
