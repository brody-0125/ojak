// 제품을 아는 코드가 lib/adapters/ 밖으로 새지 않는지 본다. 인프라가 필요 없다.
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (f) => readFileSync(`${ROOT}/${f}`, 'utf8');
const sources = ['ojak.js', 'main.js', ...globSync('lib/**/*.js', { cwd: ROOT })].map((f) => f.replaceAll('\\', '/'));
const outside = sources.filter((f) => !f.startsWith('lib/adapters/'));
/** 각 제품의 구현을 부를 수 있는 경계 모듈 */
const BOUNDARIES = { apicurio: ['lib/registry.js'], seopdari: ['lib/mocks.js'], oidc: ['lib/auth.js'], gitlab: ['lib/approval.js', 'lib/ci.js'] };

const adapterNames = (source) => [...source.matchAll(/['"][./]*(?:lib\/)?(?:\.\/)?adapters\/([\w-]+)\.js['"]/g)].map((m) => m[1]);

test('모듈 이름에 하이픈이 있어도 import와 re-export를 모두 검사한다', () => {
  const source = "import { check } from './adapters/example-client.js'; export { run } from '../adapters/example-client.js';";
  assert.deepEqual(adapterNames(source), ['example-client', 'example-client']);
});

test('제품별 구현은 정해진 경계 모듈만 가져온다', () => {
  const found = outside.flatMap((f) => adapterNames(read(f)).map((name) => [f, name]));
  assert.deepEqual([...new Set(found.map(([, name]) => name))].sort(), Object.keys(BOUNDARIES).sort());
  assert.deepEqual(found.filter(([f, name]) => !BOUNDARIES[name]?.includes(f)), []);
});

test('제품의 API 경로는 adapters 밖에 없다', () => {
  const paths = /apis\/registry\/|\/protocol\/openid-connect|\/merge_requests\/|['"`]\/(?:groups|search\/(?:artifacts|versions)|ids\/contentIds|secrets|jobs|tests)\b/;
  assert.deepEqual(outside.filter((f) => paths.test(read(f))), []);
});

test('GitLab의 CI 변수는 adapters 밖에서 읽지 않는다', () => {
  assert.deepEqual(outside.filter((f) => /env\.CI_[A-Z_]+/.test(read(f))), []);
});

test('저장소를 직접 부르는 함수는 경계 밖에서 쓰지 않는다', () => {
  const direct = /import\s*(?:\(\s*)?\{[^}]*\b(?:api|every)\b[^}]*\}[^;]*registry\.js|\{[^}]*\b(?:api|every)\b[^}]*\}\s*=\s*await import\([^)]*registry\.js/;
  assert.deepEqual(outside.filter((f) => f !== 'lib/registry.js' && direct.test(read(f))), []);
});

const HANGUL = /[가-힣]/;
const lines = (file, text = read(file)) => text.split('\n').map((line, i) => ({ file, line: i + 1, text: line }));

test('CLI와 MCP가 보여 주는 문구, 만드는 파일, CI 템플릿, 공통 코드의 메시지, 포털 화면은 영어로 적는다', () => {
  // 한글 검색어에서 조사와 흔한 낱말을 떼는 목록만 남긴다. 소스의 주석은 확인하지 않는다.
  const allowed = [/const ENDING = /, /const EVENT = /, /const GENERIC = /, /const READ = /];
  const code = sources.flatMap((f) => lines(f, read(f).replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, '')))).map((x) => ({ ...x, text: x.text.replace(/(^|\s)\/\/\s.*$/, '') }));
  const proxy = globSync('kkachi/*.go', { cwd: ROOT }).filter((f) => !f.endsWith('_test.go')).flatMap((f) => lines(f)).map((x) => ({ ...x, text: x.text.replace(/(^|\s)\/\/\s.*$/, '') }));
  const runtime = globSync(['runtime/go/*.go', 'runtime/node/*.ts', 'runtime/java/src/main/**/*.java', 'runtime/rust*/src/**/*.rs'], { cwd: ROOT }).filter((f) => !f.endsWith('_test.go'))
    .flatMap((f) => lines(f, read(f).replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, '')).split(/^#\[cfg\(test\)\]/m)[0])).map((x) => ({ ...x, text: x.text.replace(/(^|\s)\/\/.*$/, '') }));
  const portal = globSync(['portal/src/**/*.{astro,ts,css}', 'portal/public/*.{html,js}', 'portal/astro.config.mjs'], { cwd: ROOT })
    .flatMap((f) => lines(f, read(f).replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, '')))).map((x) => ({ ...x, text: x.text.replace(/(^|\s)\/\/\s.*$/, '') }));
  const files = [...proxy, ...runtime, ...portal, ...globSync(['init/*', 'ci/*'], { cwd: ROOT }).flatMap((f) => lines(f))];
  assert.deepEqual([...code, ...files].filter((x) => HANGUL.test(x.text) && !allowed.some((a) => a.test(x.text))), []);
});

test('policy.yaml과 catalog.yaml의 주석은 영어로 적는다', () => assert.deepEqual([...lines('policy.yaml'), ...lines('catalog.yaml')].filter((x) => HANGUL.test(/(^|\s)#.*$/.exec(x.text)?.[0] ?? '')), []));

test('시험 파일은 lib보다 support.js를 먼저 불러온다', () => {
  // support.js가 시험용 계정을 정하므로, lib가 먼저 읽으면 로그인하지 않은 컴퓨터에서 실패한다.
  const late = globSync('test/*.test.js', { cwd: ROOT }).filter((file) => {
    const imports = read(file).split('\n').filter((line) => /^import /.test(line));
    const at = (pattern) => imports.findIndex((line) => pattern.test(line));
    const lib = at(/'\.\.\/lib\//), support = at(/'\.\/support\.js'/);
    return lib >= 0 && support > lib;
  });
  assert.deepEqual(late, []);
});

test('출시하는 커머스 예제의 잠금 파일은 현재 생성기 버전을 기록한다', () => {
  const { version } = JSON.parse(read('package.json'));
  const commerce = `${ROOT}/../examples/commerce`;
  const paths = globSync(['services/{*,*/*}/ojak.yaml', 'frontend/apps/*/ojak.yaml', 'terminal/ojak.yaml'], { cwd: commerce });
  assert.ok(paths.length > 0, 'No commerce app manifests found');
  for (const manifest of paths) {
    const lock = manifest.replace(/ojak\.yaml$/, 'ojak.lock.json');
    assert.equal(JSON.parse(readFileSync(`${commerce}/${lock}`, 'utf8')).ojak, version, lock);
  }
});

test('함께 출시하는 패키지와 잠금 파일의 버전은 CLI 버전과 같다', () => {
  const { version } = JSON.parse(read('package.json'));
  for (const file of ['seopdari/package.json', 'runtime/node/package.json']) {
    assert.equal(JSON.parse(read(file)).version, version, file);
  }
  for (const file of ['package-lock.json', 'seopdari/package-lock.json']) {
    const lock = JSON.parse(read(file));
    assert.equal(lock.version, version, file);
    assert.equal(lock.packages[''].version, version, `${file} root package`);
  }
});
