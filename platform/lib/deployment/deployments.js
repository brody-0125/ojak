// 환경마다 어떤 서비스가 어떤 계약 버전으로 실행 중인지 기록한다. 배포하는 동안이나 사용자 기기에 설치하는 앱처럼 여러 버전이 함께 실행되면 모두 남긴다.
// 기록도 계약 저장소에 두어 배포할 때마다 버전이 하나씩 쌓인다. 배포 도구가 이 정보를 준다면 이 파일만 바꾸면 된다.
import { readFileSync } from 'node:fs';
import { usedContracts } from '../catalog.js';
import { fail } from '../fail.js';
import { deployGate } from '../policy.js';
import { deploymentRecord, deploymentRecords, latest, prepareDeployments, saveDeploymentRecord, versionOfContent } from '../registry.js';

const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const nonBlank = (v) => typeof v === 'string' && v.trim().length > 0;
const versions = (v) => object(v) && Object.values(v).every(nonBlank);
const fields = (v) => v === undefined || (object(v) && Object.values(v).every((list) => list === 'all' || (Array.isArray(list) && list.length && list.every(nonBlank))));

/** 이전 기록은 uses 없이 저장했으므로 이때만 로컬 선언으로 대체한다. */
function validUsage(uses) {
  return uses === undefined || (
    object(uses) && fields(uses.events) &&
    Array.isArray(uses.apis) && uses.apis.every((a) => nonBlank(a?.id) && Array.isArray(a.operations) && a.operations.every(nonBlank) && fields(a.fields)) &&
    Array.isArray(uses.queries) && uses.queries.every((q) => nonBlank(q?.id) && Array.isArray(q.files) && q.files.every((f) => nonBlank(f?.file) && typeof f.text === 'string'))
  );
}

/** 목록에 있는 기록이 깨졌거나 사라졌다면 빈 환경으로 판정하지 않는다. */
export function deploymentRuns(found, env, service) {
  const invalid = (reason) => fail(`Invalid deployment record for ${service} in ${env}: ${reason}. Check the registry and record the deployed versions again`, undefined, 'UPSTREAM_ERROR');
  let entry;
  try { entry = typeof found === 'string' ? JSON.parse(found) : found; }
  catch { invalid('invalid JSON'); }
  if (!object(entry) || entry.service !== service || entry.env !== env || !Array.isArray(entry.running)) invalid('expected the matching service, environment and running list');
  for (const [index, record] of entry.running.entries()) {
    if (!object(record) || record.service !== service || record.env !== env || !nonBlank(record.revision) ||
        !versions(record.consumes) || !versions(record.provides) || !validUsage(record.uses)) invalid(`invalid running[${index}]`);
  }
  return entry.running;
}

// 단건 조회의 404는 아직 한 번도 배포하지 않은 서비스다.
const read = (env, service) => deploymentRecord(env, service).then((found) => found === null ? [] : deploymentRuns(found, env, service));
const write = (env, service, running) => saveDeploymentRecord(env, service, JSON.stringify({ service, env, running }, null, 2));

/**
 * 서버는 배포가 끝나면 이전 버전을 바꾼다. rolling이면 배포하는 동안이므로 이전 버전도 남긴다.
 * ojak.yaml에 installed: true로 적은 앱은 사용자가 언제 새 버전을 설치할지 알 수 없으므로 retire를 실행할 때까지 이전 버전을 남긴다.
 */
export async function recordDeployment(catalog, env, service, revision, { rolling = false } = {}) {
  deployGate(env);
  if (!nonBlank(revision)) fail('The deployment revision must not be blank');
  const p = catalog.project(service);
  const versionOf = async (id) => (await latest(id)) ?? missing(id);
  const committed = async (id) => (await versionOfContent(catalog.byId.get(id))) ?? missing(id);
  const pairs = async (ids, version) => Object.fromEntries(await Promise.all(ids.map(async (id) => [id, await version(id)])));
  // 잠금 파일이 없는 외부 프로젝트는 지금 등록된 최신 버전으로 만들었다고 본다.
  const dependencies = usedContracts(p);
  for (const id of dependencies) {
    const version = p.lock?.contracts[id]?.version;
    if (version !== undefined && !nonBlank(version)) fail(`Invalid version for ${id} in ojak.lock.json. Run ojak update ${service} before recording the deployment`);
  }
  const consumes = await pairs(dependencies, async (id) => p.lock?.contracts[id]?.version ?? versionOf(id));
  // 다른 저장소에서도 영향을 볼 수 있게, 배포한 코드가 쓰는 API, 필드, 쿼리를 함께 남긴다.
  const uses = { apis: p.apis, events: p.events, queries: p.queries.map(({ service: provider, id, files }) => ({ service: provider, id, files: files.map((file) => ({ file, text: readFileSync(`${catalog.root}/${file}`, 'utf8') })) })) };
  const record = { service, env, revision, at: new Date().toISOString(), language: p.language, uses, provides: await pairs(p.provides, committed), consumes };
  await prepareDeployments();
  const before = await read(env, service);
  const others = rolling || p.config.installed ? before.filter((r) => r.revision !== revision) : [];
  await write(env, service, [...others, record]);
  return { record, undo: () => write(env, service, before) };
}

/**
 * 배포를 시작한다고 기록하고, 기록한 뒤에 한 번 더 확인한다. can-i-deploy와 기록 사이에 다른 저장소의 배포가 시작될 수 있다.
 * GitLab의 resource_group은 한 프로젝트 안에서만 순서를 지킨다. 둘 다 기록부터 하므로 적어도 한쪽은 상대의 기록을 보고 멈춘다.
 * 막아야 하면 기록을 되돌리고 깨지는 연동을 돌려준다.
 */
export async function startDeployment(catalog, env, service, revision, blocks) {
  const { blocking, canIDeploy } = await import('./impact.js');
  const { undo } = await recordDeployment(catalog, env, service, revision, { rolling: true });
  let broken;
  try { broken = (await canIDeploy(catalog, service, env)).filter((r) => blocking(r.problems)); } catch (e) { await undo(); throw e; }
  if (broken.length && blocks) await undo();
  return broken;
}

/** 더는 실행되지 않는 버전을 기록에서 뺀다. */
export async function retireDeployment(env, service, revision) {
  deployGate(env);
  const running = await read(env, service), left = running.filter((r) => r.revision !== revision);
  if (left.length === running.length) fail(`This version of ${service} is not recorded as running in ${env}: ${revision}. Recorded versions: ${running.map((r) => r.revision).join(', ') || 'none'}`);
  await write(env, service, left);
  return left.map((r) => r.revision);
}
const missing = (id) => fail(`This contract is not published. Run ojak publish first: ${id}`, undefined, 'NOT_FOUND');

/** 서비스 이름 -> 실행 중인 버전들. 없는 환경이면 기록이 비어 있어 깨지는 곳이 없다고 나오므로 멈춘다. */
export async function deployed(env) {
  deployGate(env);
  const all = (await deploymentRecords(env)).map(([service, found]) => [service, deploymentRuns(found, env, service)]);
  return new Map(all.filter(([, running]) => running.length));
}
