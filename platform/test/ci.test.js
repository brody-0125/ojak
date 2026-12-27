// GitLab CI 템플릿이 계정과 순서를 지키는지 본다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { parseAllDocuments } from 'yaml';
import { onDefaultBranch, servicesOfRepository, SUPERSEDED } from '../lib/ci.js';
import { policy, PRODUCTION } from '../lib/policy.js';

const read = (name) => readFileSync(new URL(`../ci/${name}.yml`, import.meta.url), 'utf8');
const jobs = (name) => parseAllDocuments(read(name))[1].toJS(), inputs = (name) => parseAllDocuments(read(name))[0].toJS().spec.inputs;
const verify = jobs('verify'), secret = (job) => (job.variables ?? verify[job.extends]?.variables)?.OJAK_CLIENT_SECRET;

test('MR에서 실행하는 작업에는 등록 계정을 주지 않는다', () => {
  const all = Object.fromEntries(Object.entries(verify).filter(([name]) => name.startsWith('ojak:')).map(([name, job]) => [name, secret(job)]));
  assert.deepEqual(all, { 'ojak:check': '$OJAK_READ_SECRET', 'ojak:impact': '$OJAK_READ_SECRET', 'ojak:propose': '$OJAK_PROPOSE_SECRET', 'ojak:withdraw': '$OJAK_PROPOSE_SECRET', 'ojak:approval': '$OJAK_READ_SECRET', 'ojak:publish': '$OJAK_PUBLISH_SECRET', 'ojak:retire': '$OJAK_PUBLISH_SECRET' });
  const merged = { if: '$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH' }, [deploy] = Object.values(jobs('deploy'));
  assert.deepEqual([verify['ojak:publish'].rules, secret(verify['ojak:publish'])], [[merged], '$OJAK_PUBLISH_SECRET']);
  assert.deepEqual([deploy.rules, inputs('deploy').rules.default, secret(deploy)], ['$[[ inputs.rules ]]', [merged], '$OJAK_PUBLISH_SECRET']);
});
test('제안을 거두는 작업은 사람이 실행하고, 실행하지 않아도 MR을 막지 않는다', () => {
  const { rules, script } = verify['ojak:withdraw'], [{ if: when }] = verify['ojak:propose'].rules;
  assert.deepEqual([rules, script], [[{ if: when, when: 'manual', allow_failure: true }], ['ojak propose "${CI_MERGE_REQUEST_SOURCE_BRANCH_NAME#proposal/}" --withdraw']]);
});
test('배포 기록에서 버전을 빼는 작업은 기본 브랜치에서만 사람이 실행한다', () => {
  const { rules, script } = verify['ojak:retire'];
  assert.deepEqual([rules, script], [[{ if: '$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH', when: 'manual', allow_failure: true }], ['ojak retire "$SERVICE" --env "$ENVIRONMENT" --revision "$REVISION"']]);
});
test('저장소가 소유한 서비스는 CI의 저장소 경로로, CI가 아니면 origin의 주소로 찾는다', () => {
  const repositories = { 'commerce/point': ['point'], 'commerce/checkpoint': ['other'] }, root = mkdtempSync(`${tmpdir()}/ojak-origin-`);
  const at = (url) => { spawnSync('git', ['-C', root, 'config', 'remote.origin.url', url]); return servicesOfRepository(root, { env: {}, repositories }); };
  try {
    spawnSync('git', ['init', '-q', root]);
    assert.deepEqual(servicesOfRepository(root, { env: {}, repositories }), []);
    for (const url of ['git@gitlab.example.com:commerce/point.git', 'https://gitlab.example.com/commerce/point', 'ssh://git@gitlab.example.com:22/commerce/point.git', 'https://example.com/gitlab/commerce/point.git/']) assert.deepEqual(at(url), ['point'], url);
    assert.deepEqual(at('git@gitlab.example.com:my-commerce/point.git'), []);
    assert.deepEqual(servicesOfRepository(root, { env: { CI_PROJECT_PATH: 'commerce/checkpoint' }, repositories }), ['other']);
    assert.deepEqual(servicesOfRepository(root, { env: { CI_PROJECT_PATH: 'someone/point', CI_MERGE_REQUEST_PROJECT_PATH: 'commerce/point' }, repositories }), ['point']);
  } finally { rmSync(root, { recursive: true }); }
});
test('템플릿이 쓰는 입력은 모두 선언되어 있고, 선언한 입력은 모두 쓴다', () => {
  for (const name of ['verify', 'deploy', 'portal']) {
    const used = [...read(name).split(/^---$/m)[1].matchAll(/\$\[\[ inputs\.(\w+) \]\]/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(used)].sort(), Object.keys(inputs(name)).sort(), name);
  }
});
test('개발과 통합 검증 환경은 알리기만 하고 운영 환경은 막는다. 환경을 적지 않으면 운영 환경과 비교한다', () => {
  assert.deepEqual(policy.deployGate, { dev: 'report', staging: 'report', prod: 'block' });
  assert.equal(PRODUCTION, 'prod');
});
test('태그 파이프라인의 배포는 기본 브랜치의 새 커밋 때문에 멈추지 않는다', () => {
  assert.equal(onDefaultBranch({ CI_COMMIT_TAG: 'v1.2.0', CI_DEFAULT_BRANCH: 'develop' }), false);
  assert.equal(onDefaultBranch({ CI_COMMIT_BRANCH: 'develop', CI_DEFAULT_BRANCH: 'develop' }), true);
});
test('병합한 뒤 등록하기 전에 다시 검사한다', () => assert.deepEqual(verify['ojak:publish'].script.slice(0, 2), ['ojak check', 'ojak publish']));
test('더 새로운 커밋이 있어 건너뛴 배포는 파이프라인을 실패시키지 않는다', () => assert.equal(Object.values(jobs('deploy'))[0].allow_failure.exit_codes, SUPERSEDED));
test('배포를 시작한다고 기록하고 다시 확인한 뒤에 배포한다', () => {
  const [{ script }] = Object.values(jobs('deploy'));
  assert.match(script[1], /record-deploy .* --rolling$/);
  assert.equal(script[2], '$[[ inputs.script ]]');
});
test('포털은 비밀 값 없이 빌드하고, 외부 패키지의 설치 스크립트를 실행하지 않는다', () => {
  const { 'ojak:portal': job } = jobs('portal'), npm = job.script.filter((line) => line.includes('npm ci'));
  assert.deepEqual([job.variables, secret(job)], [undefined, undefined]);
  assert.equal(job.script[0], 'unset OJAK_READ_SECRET OJAK_PROPOSE_SECRET OJAK_PUBLISH_SECRET');
  assert.equal(npm.length, 2);
  for (const line of npm) assert.match(line, /npm ci .*--ignore-scripts/);
});
test('포털 서버의 이미지를 만들고 배포한다. GitLab Pages로는 게시하지 않는다', () => {
  const { variables, ...all } = jobs('portal'), { 'ojak:portal': build, 'ojak:portal-image': image, 'ojak:portal-deploy': deploy } = all;
  assert.deepEqual([Object.keys(all).length, build.needs, image.needs, deploy.needs], [3, undefined, ['ojak:portal'], ['ojak:portal-image']]);
  for (const job of Object.values(all)) assert.deepEqual([job.pages, job.rules], [undefined, build.rules]);
  assert.match(image.script.at(-1), /crane append .*-b .* -t "\$KKAMAGWI_IMAGE"/);
  // npm 패키지를 실행하는 작업에는 이미지를 올리는 비밀 값을 쓰지 않는다.
  assert.ok(!JSON.stringify(build).includes('CI_REGISTRY'));
  assert.match(variables.KKAMAGWI_IMAGE, /:\$CI_PIPELINE_ID$/);
});
test('CI와 Dockerfile은 포털 서버가 쓰는 파일을 빠뜨리지 않는다', () => {
  const docker = readFileSync(new URL('../portal/Dockerfile', import.meta.url), 'utf8').split('FROM gcr')[1], ci = jobs('portal')['ojak:portal'].script.join(' ');
  for (const name of ['package.json', 'ojak.js', 'main.js', 'policy.yaml', 'catalog.yaml', 'lib', 'external', 'node_modules', 'portal/dist']) assert.deepEqual([docker.includes(name), ci.includes(name)], [true, true], name);
});
