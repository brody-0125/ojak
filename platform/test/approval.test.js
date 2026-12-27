// GitLab과 레지스트리는 가짜 서버로 대신한다. 실제 GitLab에서는 시험하지 않았다.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const spec = (extra = '') => `openapi: 3.0.3
info: { title: 상품, version: 1.0.0, contact: { name: 상품팀 } }
paths:
  /products:
    get: { operationId: getProducts, responses: {} }
${extra}`;
const draft = (callers) => spec(`  /related:\n    get: { operationId: getRelated, ${callers ? `x-draft: [${callers}], ` : 'x-draft: [], '}responses: {} }\n`);
const policy = { teams: { 상품팀: ['kim', 'lee'], 전시팀: ['park', 'choi'] }, services: { display: '전시팀' } };
const T = (minute) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();
const approve = (username, minute, state = 'active') => ({ user: { username, state }, approved_at: T(minute) });
let published = { version: '1', content: spec() };
let state, registry, gitlab, checkApproval, env;

before(async () => {
  const json = (res, body, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  registry = createServer((req, res) => {
    if (req.method === 'POST') return json(res, { access_token: 'registry', expires_in: 300 });
    if (req.url.includes('/search/artifacts')) return json(res, { count: 1, artifacts: [{ artifactId: 'display-openapi', artifactType: 'OPENAPI' }] });
    if (req.url.includes('/search/versions')) return json(res, { count: 1, versions: [{ artifactId: 'display-openapi', version: published.version, globalId: 1, createdOn: T(0) }] });
    if (req.url.includes('/display-openapi') && req.url.endsWith('/content')) { res.writeHead(200, { 'content-type': 'application/x-yaml' }); return res.end(spec().replace('상품팀', '전시팀')); }
    if (req.url.endsWith('/content')) { res.writeHead(200, { 'content-type': 'application/x-yaml' }); return res.end(published.content); }
    if (req.url.includes('/versions/')) return json(res, { version: published.version });
    return json(res, { artifactType: 'OPENAPI', labels: { owner: 'catalog' } });
  }).listen(0);
  gitlab = createServer((req, res) => {
    state.calls.push(req.url);
    if (state.status || req.headers['private-token'] !== 'token') return json(res, {}, state.status ?? 401);
    // 사용자 조회. 번호는 이름이 처음 나온 순서다.
    if (req.url.startsWith('/users?username=')) { const name = decodeURIComponent(req.url.split('=')[1]); state.names.push(name); return json(res, [{ id: state.names.length, username: name }]); }
    if (req.url.startsWith('/users/')) return state.lookupFails ? json(res, {}, 500) : json(res, { bot: state.bots.includes(state.names[Number(req.url.split('/')[2]) - 1]) });
    const path = req.url.replace('/projects/7/merge_requests/3', '');
    if (path.startsWith('/versions')) return json(res, state.versions);
    return json(res, path === '/approvals' ? { approved_by: state.approvals } : { author: { username: state.author } });
  }).listen(0);
  process.env.REGISTRY_URL = `http://127.0.0.1:${registry.address().port}`;
  Object.assign(process.env, { KEYCLOAK_REALM_URL: process.env.REGISTRY_URL, OJAK_CLIENT_ID: 'ojak-ci', OJAK_CLIENT_SECRET: 'secret' });
  ({ checkApproval } = await import('../lib/approval.js'));
});
after(() => { registry.close(); gitlab.close(); });
beforeEach(() => {
  published = { version: '1', content: spec() };
  state = { calls: [], names: [], bots: [], author: 'kim', approvals: [approve('lee', 20), approve('park', 21)], versions: [{ head_commit_sha: 'c2', created_at: T(10), patch_id_sha: 'p2' }, { head_commit_sha: 'c1', created_at: T(0), patch_id_sha: 'p1' }] };
  env = { CI_API_V4_URL: `http://127.0.0.1:${gitlab.address().port}`, CI_MERGE_REQUEST_PROJECT_ID: '7', CI_MERGE_REQUEST_IID: '3', CI_MERGE_REQUEST_SOURCE_BRANCH_NAME: 'proposal/related', CI_COMMIT_SHA: 'c2', OJAK_GITLAB_TOKEN: 'token' };
});
const run = (content = draft('display')) => {
  const own = [{ artifactId: 'catalog-openapi', type: 'OPENAPI', owner: 'catalog', content }];
  return checkApproval({ own, docs: new Map([['catalog-openapi', parse(content)]]), topics: new Map() }, policy, env, 1);
};
const oks = async (content) => (await run(content)).results.map((r) => r.ok);

test('두 서비스의 담당자가 승인하면 통과한다', async () => assert.deepEqual(await oks(), [true, true]));
test('한쪽만 승인하면 통과하지 않는다', async () => { state.approvals.pop(); assert.deepEqual(await oks(), [true, false]); });
test('작성자, 다른 팀, 비활성 계정의 승인은 세지 않는다', async () => {
  state.approvals = [approve('kim', 20), approve('someone', 20), approve('park', 20, 'blocked')];
  assert.deepEqual(await oks(), [false, false]);
});
test('봇의 승인은 세지 않는다. GitLab이 봇이라고 하거나 approval.bots에 적은 계정이다', async () => {
  state.author = 'someone'; state.bots = ['lee']; assert.deepEqual(await oks(), [false, true]);
  state.bots = []; policy.bots = ['park'];
  try { assert.deepEqual(await oks(), [true, false]); } finally { delete policy.bots; }
});
test('사람이 없는 팀은 봇이 작성자여도 통과하지 않는다', async () => {
  state.bots = ['kim', 'lee']; state.author = 'kim';
  const [provider] = (await run()).results;
  assert.deepEqual([provider.ok, provider.noPeople, provider.alone], [false, true, false]);
});
test('봇인지 확인하지 못하면 통과시키지 않는다', async () => { state.lookupFails = true; await assert.rejects(run(), /user lookup/); });
test('내용이 바뀌기 전의 승인은 세지 않는다', async () => {
  state.approvals = [approve('lee', 5), approve('park', 21)];
  const { results } = await run();
  assert.deepEqual(results.map((r) => r.ok), [false, true]);
  assert.deepEqual(results[0].stale, ['lee']);
});
test('리베이스처럼 바뀐 내용이 같은 푸시는 승인을 유지한다', async () => {
  state.versions[1].patch_id_sha = 'p2'; state.approvals = [approve('lee', 5), approve('park', 5)];
  assert.deepEqual(await oks(), [true, true]);
});
test('patch_id_sha가 없으면 마지막 푸시 뒤의 승인만 센다', async () => {
  for (const v of state.versions) v.patch_id_sha = null;
  state.approvals = [approve('lee', 5), approve('park', 5)];
  assert.deepEqual(await oks(), [false, false]);
});
test('브랜치 이름이 달라도 draft API를 더하면 승인을 확인한다', async () => { env.CI_MERGE_REQUEST_SOURCE_BRANCH_NAME = 'feature/x'; state.approvals = []; assert.deepEqual(await oks(), [false, false]); });
test('draft API가 참조하는 스키마만 고쳐도 승인을 확인하고, 다른 스키마를 고치면 확인하지 않는다', async () => {
  const referring = (related, other) => `${spec('  /related:\n    get: { operationId: getRelated, x-draft: [display], responses: { "200": { description: ok, content: { application/json: { schema: { $ref: "#/components/schemas/Related" } } } } } }\n')}components:
  schemas:
    Related: { type: object, properties: { item: { $ref: '#/components/schemas/Item' } } }
    Item: { type: object, properties: { id: { type: ${related} } } }
    Other: { type: object, properties: { id: { type: ${other} } } }
`;
  env.CI_MERGE_REQUEST_SOURCE_BRANCH_NAME = 'feature/x'; state.approvals = []; published = { version: '2', content: referring('string', 'string') };
  assert.deepEqual(await oks(referring('integer', 'string')), [false, false]);
  assert.deepEqual(await run(referring('string', 'integer')), { needed: false });
});
test('제안이 아니면 GitLab을 호출하지 않는다', async () => {
  env.CI_MERGE_REQUEST_SOURCE_BRANCH_NAME = 'feature/x'; delete env.OJAK_GITLAB_TOKEN;
  assert.deepEqual(await run(spec('  /new:\n    get: { operationId: getNew, responses: {} }\n')), { needed: false });
  assert.equal(state.calls.length, 0);
});
test('새 커밋이 올라온 뒤 옛 작업을 다시 실행하면 통과시키지 않는다', async () => { env.CI_COMMIT_SHA = 'c1'; await assert.rejects(run(), /new commit/); });
test('확인할 수 없으면 통과시키지 않는다', async () => {
  await assert.rejects(run(draft()), /x-draft/);
  await assert.rejects(run(draft('unknown')), /owning team of \S+ is unknown/);
  state.status = 403; await assert.rejects(run(), /403/);
  state.status = 500; await assert.rejects(run(), /500/);
  delete env.OJAK_GITLAB_TOKEN; await assert.rejects(run(), /OJAK_GITLAB_TOKEN/);
});
test('명령은 승인이 부족하면 실패하고 모두 받으면 성공한다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'approval-'));
  mkdirSync(`${dir}/.git`); mkdirSync(`${dir}/specs/openapi`, { recursive: true });
  writeFileSync(`${dir}/specs/openapi/catalog.yaml`, spec('  /related:\n    get: { operationId: getRelated, responses: {} }\n'));
  writeFileSync(`${dir}/specs/openapi/catalog.overlay.yaml`, "overlay: 1.0.0\ninfo: { title: 확장 필드, version: 1.0.0 }\nextends: ./catalog.yaml\nactions:\n  - target: $.paths['/related'].get\n    update: { x-draft: [display] }\n");
  const command = () => new Promise((resolve) => execFile('node', [fileURLToPath(new URL('../ojak.js', import.meta.url)), 'approval'], { cwd: dir, env: { ...process.env, ...env, OJAK_ROOT: '', XDG_CACHE_HOME: dir } }, (e, out, err) => resolve({ code: e?.code ?? 0, out: out + err })));
  const { approval: { teams } } = parse(readFileSync(new URL('../policy.yaml', import.meta.url), 'utf8'));
  state.approvals = [approve(teams.상품팀[0], 5), approve(teams.전시팀[0], 20)];
  const waiting = await command();
  state.approvals[0].approved_at = T(21);
  const done = await command();
  rmSync(dir, { recursive: true });
  assert.equal(waiting.code, 1, waiting.out);
  assert.match(waiting.out, /APPROVAL NEEDED {2}Provider catalog \(상품팀\)[\s\S]*Revoke them and approve again[\s\S]*APPROVED {2}Consumers display \(전시팀\)/);
  assert.equal(done.code, 0, done.out);
});
