// 계약 저장소의 Apicurio Registry 구현. 이 제품의 경로, 상태 코드, 오류 본문은 이 파일 밖에서 알지 않는다.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { parsed as parse } from '../yamldoc.js';
import { load as loadCopy, save as saveCopy } from '../cachestore.js';
import { addressOf, sourceOf } from '../addresses.js';
import { signedRequest } from '../auth.js';
import { CACHE } from '../cache.js';
import { fail, reasonOf } from '../fail.js';
import { bodyOf } from '../http.js';
import { policy } from '../policy.js';
import { CONTENT_TYPE, canonical, codeFirstComparable, contracts, FILE, sameContent, schemaRefs } from '../specs.js';

// graphql은 읽는 데 시간이 걸려 쓸 때만 읽는다.
const graphql = () => createRequire(import.meta.url)('graphql');

export const GROUP = process.env.REGISTRY_GROUP || policy.registryGroup;
export const REGISTRY_URL = addressOf('registry');
const API = `${REGISTRY_URL}/apis/registry/v3`;

/**
 * 이벤트에 필드를 더할 수 있으면서, 옛 구독자가 쓰는 필드를 없애면 막히는 규칙이다.
 * FULL은 JSON과 Protobuf 모두에서 선택 필드 추가까지 막는다. 방향이 다른 까닭은 Apicurio의 비교 방식이 형식마다 달라서다.
 * 근거가 된 실행 결과는 platform/README.md의 "호환성 규칙"에 있다.
 */
const RULES = {
  JSON: { COMPATIBILITY: 'FORWARD_TRANSITIVE' },
  PROTOBUF: { COMPATIBILITY: 'BACKWARD_TRANSITIVE' },
  OPENAPI: { COMPATIBILITY: 'BACKWARD' },
  GRAPHQL: {},
  ASYNCAPI: { INTEGRITY: 'FULL' },
};

/** 명령 하나를 실행하는 동안 최신 버전을 다시 묻지 않는다. 오래 실행되는 MCP 서버는 켜지 않는다. */
let remembered;
export const oneCommand = () => { remembered = new Map(); };
/** 같은 key의 읽기는 명령 하나에서 한 번만 한다. 실패한 읽기는 남기지 않는다. */
function keep(key, read) {
  if (!remembered) return read();
  if (!remembered.has(key)) {
    const found = read();
    remembered.set(key, found);
    found.catch(() => remembered?.delete(key));
  }
  return remembered.get(key);
}
const writes = (method, path) => method !== 'GET' && !path.startsWith('/search/') && !path.includes('dryRun=true');

export async function api(method, path, body, headers, raw) {
  if (!writes(method, path)) return send(method, path, { body, headers, raw });
  remembered?.clear();
  try { return await send(method, path, { body, headers, raw }); } finally { remembered?.clear(); }
}

/** 주소가 다른 서버나 로그인 화면을 가리킨다. */
const notRegistry = () => Object.assign(new Error(`${REGISTRY_URL} is not the registry. If the address is wrong, ${sourceOf('registry')}`), { expected: true, kind: 'UPSTREAM_ERROR' });

const UNREADABLE = ['UnprocessableSchemaException', 'IllegalArgumentException'];
async function send(method, path, { body, headers = {}, raw, artifactBody = false }) {
  const response = await signedRequest('registry', REGISTRY_URL, API + path, { method, headers: { ...(body && { 'content-type': 'application/json' }), ...headers }, body: raw ?? (body && JSON.stringify(body)) });
  const { text } = response;
  const data = bodyOf('registry', response);
  // 호출하는 쪽에서 상태를 보고 처리하기도 하므로 상태는 그대로 남긴다.
  if (response.status === 403) throw Object.assign(new Error(`This account is not permitted to do this in the registry (${method} ${path.split('?')[0]})`), { status: 403, problem: data, expected: true });
  // 레지스트리는 없는 것을 물으면 오류의 이름을 함께 보낸다. 이름이 없는 404를 '등록되지 않음'으로 읽으면 주소가 틀렸을 때 깨지는 변경도 새 계약으로 통과한다.
  if (response.status === 404 && !data?.name) throw notRegistry();
  // 앞에 있는 프록시의 로그인 화면은 200으로 온다. 검색의 답은 언제나 객체이고, JSON이라고 알린 답은 비어 있지 않다.
  if (response.ok && (response.headers.get('content-type')?.includes('text/html') || (method === 'GET' && data === '' && response.status === 200 && response.headers.get('content-type')?.includes('json')) || (path.startsWith('/search/') && typeof data !== 'object'))) throw notRegistry();
  // 비교하거나 읽지 못하는 본문에 422나 500으로 답한다. 다시 보내도 결과가 같다.
  if (UNREADABLE.includes(data?.name)) throw Object.assign(new Error(`The registry could not read this contract: ${reasonOf(400, data, '')}`), { status: response.status, problem: data, expected: true, kind: 'INVALID_INPUT', detail: text.slice(0, 2000) });
  if (!response.ok) throw Object.assign(new Error(reasonOf(response.status, data, 'The registry could not process the request')), { status: response.status, problem: data, detail: text.slice(0, 2000) });
  // bodyOf validates the response, but a parsed JSON object may have lost
  // digits. Keep the wire text until the artifact type is known.
  return artifactBody && typeof data !== 'string' ? { json: text } : data;
}
// Never interpret a truncated page or an unrelated JSON object as an empty catalog.
function readPage(page, key) {
  const rows = page?.[key];
  if (!Array.isArray(rows) || !Number.isSafeInteger(page.count) || page.count < rows.length ||
      rows.some((row) => !row || typeof row !== 'object' || Array.isArray(row))) throw notRegistry();
  return rows;
}

/** 목록을 끝까지 읽는다. */
export async function every(path, key, limit = 100) {
  const found = [];
  for (;;) {
    const page = await api('GET', `${path}${path.includes('?') ? '&' : '?'}limit=${limit}&offset=${found.length}`);
    const rows = readPage(page, key);
    if (!rows.length && found.length < page.count) throw notRegistry();
    found.push(...rows);
    if (found.length >= page.count) return found;
  }
}
const PROPOSALS = `${GROUP}-proposals`;
export const PROPOSAL = 'proposal-';
const artifact = (id, version = '') => `/groups/${version.startsWith(PROPOSAL) ? PROPOSALS : GROUP}/artifacts/${encodeURIComponent(id)}`;

/** 레지스트리가 규칙 위반을 알릴 때의 이름. 상태 코드는 형식 오류가 400, 호환성 오류가 409라서 잘못 보낸 요청과 구분되지 않는다. */
const VIOLATION = 'RuleViolationException';
const violates = (e) => e.problem?.name === VIOLATION;
const violation = (message, causes = []) => Object.assign(new Error(message), { expected: true, problem: { name: VIOLATION, causes } });

/** 참조한 파일을 등록된 계약과 잇는다. 등록하지 않은 파일이면 문서와 스키마가 어긋난 것이다. */
function referenceTargets(contract, all) {
  if (!contract.refs?.length) return [];
  const byFile = new Map(all.map((c) => [c.file, c]));
  return contract.refs.map((name) => {
    const target = byFile.get(resolve('/', dirname(contract.file), name).slice(1));
    if (!target) throw violation(`Refers to a schema that is not published: ${name}. The repository that owns the event must publish it first`);
    return { name, target };
  });
}

async function references(contract, all) {
  return Promise.all(referenceTargets(contract, all).map(async ({ name, target }) => {
    // 없으면 레지스트리의 404가 그대로 나가게 다시 묻는다.
    const version = (await latest(target.artifactId)) ?? (await api('GET', `${artifact(target.artifactId)}/versions/branch=latest`)).version;
    return { name, groupId: GROUP, artifactId: target.artifactId, version };
  }));
}

/** 호환성 규칙 없이 등록한 이유를 버전에 남기는 이름표. 등록한 계정은 레지스트리가 로그인에서 읽어 버전의 owner에 적으므로 따로 보내지 않는다. */
const ALLOWED = 'allow-breaking';
const REASON_LIMIT = 500;
const versionBody = (c, refs, reason) => ({ ...(reason && { description: reason, labels: { [ALLOWED]: 'true' } }), content: { content: c.content, contentType: c.contentType, references: refs } });

const makeGroup = (groupId, description) => api('POST', '/groups', { groupId, description }).catch((e) => { if (e.status !== 409) throw e; });

/** 등록된 규칙을 우리가 정한 규칙과 똑같이 맞춘다. 등록하다 멈췄거나 RULES를 바꿨어도 다음 실행에서 맞춰진다. 하나라도 고쳤으면 true를 돌려준다. */
async function syncRules(path, wanted) {
  const present = await rulesOf(path);
  if (isDeepStrictEqual(present, wanted)) return false;
  for (const ruleType of Object.keys(present).filter((r) => !wanted[r])) await api('DELETE', `${path}/rules/${ruleType}`);
  for (const [ruleType, config] of Object.entries(wanted)) {
    if (!present[ruleType]) await api('POST', `${path}/rules`, { ruleType, config });
    else if (present[ruleType] !== config) await api('PUT', `${path}/rules/${ruleType}`, { ruleType, config });
  }
  return true;
}
const rulesOf = async (path) => Object.fromEntries(await Promise.all((await api('GET', `${path}/rules`)).map(async (r) => [r, (await api('GET', `${path}/rules/${r}`)).config])));

/** 여러 계약을 10개씩 함께 읽는다. */
async function eachOf(list, work) { for (let i = 0; i < list.length; i += 10) await Promise.all(list.slice(i, i + 10).map(work)); }

/**
 * 등록할 것이 없는 계약. 대부분의 계약은 바뀌지 않으므로 쓰기 전에 함께 읽어 가려낸다.
 * 참조하는 계약을 이번에 등록하면 참조의 버전이 바뀌므로, 그런 계약은 넣지 않는다.
 */
async function settled(all, mine) {
  const found = new Map();
  await eachOf(mine, async (c) => {
    const before = await latest(c.artifactId);
    if (!before) return;
    // 참조 대상이 아직 없으면 등록하는 차례에 확인한다.
    const refs = await references(c, all).catch((e) => { if (e.status === 404 || violates(e)) return null; throw e; });
    if (refs && await published(c, refs, before) && isDeepStrictEqual(await rulesOf(artifact(c.artifactId)), RULES[c.type])) found.set(c.artifactId, refs);
  });
  const names = new Set(mine.map((c) => c.artifactId)), waits = ([, refs]) => refs.some((r) => names.has(r.artifactId) && !found.has(r.artifactId));
  for (let next; (next = [...found].find(waits));) found.delete(next[0]);
  return found;
}

/** all은 참조를 찾을 전체 계약, mine은 이 저장소가 소유해 등록할 계약이다. allowBreaking에 적은 계약 하나는 reason을 버전에 남기고 호환성 규칙 없이 등록한 뒤, 규칙을 다시 붙이고 호환되지 않는 이전 버전을 비교 대상에서 뺀다. */
export async function publish(all = contracts(), mine = all, { allowBreaking, reason: given } = {}) {
  const reason = given?.replace(/[\s\p{Cc}]+/gu, ' ').trim();
  if (allowBreaking && !reason) fail(`Give the reason for publishing ${allowBreaking} without the compatibility rules`);
  if (reason?.length > REASON_LIMIT) fail(`The reason is too long (${reason.length} characters). Keep it within ${REASON_LIMIT}`);
  if (allowBreaking && !mine.some((c) => c.artifactId === allowBreaking)) throw Object.assign(new Error(`This repository does not publish that contract: ${allowBreaking}`), { expected: true });
  // Reject missing local reference targets before creating groups or writing
  // any artifact; a later payload update is allowed to advance the reference.
  for (const c of mine) referenceTargets(c, all);
  // 제안을 올리는 계정은 제안 그룹 안에만 쓸 수 있고 그룹을 만들지는 못한다.
  await Promise.all([makeGroup(GROUP, 'Published contracts'), makeGroup(PROPOSALS, 'Spec proposals in review')]);
  // 계약별 규칙은 등록한 뒤에 붙는다. 첫 버전도 형식 검사를 받도록 그룹에 규칙을 둔다.
  await syncRules(`/groups/${GROUP}`, { VALIDITY: 'FULL' });
  const [artifacts] = await listing(), hidden = new Set(artifacts.filter((a) => a.labels?.[UNLISTED]).map((a) => a.artifactId));
  for (const c of mine) if (hidden.has(c.artifactId)) await setListed(c.artifactId, c.owner, true);
  const done = await settled(all, mine.filter((c) => c.artifactId !== allowBreaking));
  const result = { created: 0, unchanged: done.size, updated: 0, rules: 0, excluded: [] };
  for (const c of mine.filter((x) => !done.has(x.artifactId))) {
    const refs = await references(c, all);
    const before = await api('GET', `${artifact(c.artifactId)}/versions/branch=latest`).catch((e) => { if (e.status === 404) return null; throw e; });
    // 최신 버전과 내용이 같으면 새 버전을 만들지 않는다. 그래서 파이프라인에서 매번 실행해도 된다.
    // 이전 버전과만 같으면 되돌린 것이다. 최신 버전이 되돌린 내용을 가리키도록 새 버전을 만든다.
    const same = before && await published(c, refs, String(before.version));
    // 빠진 규칙이 있으면 새 버전을 비교하기 전에 채운다.
    const unchecked = before && !same && c.artifactId === allowBreaking;
    if (before && await syncRules(artifact(c.artifactId), unchecked ? {} : RULES[c.type]) && !unchecked) result.rules++;
    // 등록한 뒤 멈춰 이전 버전을 빼지 못했으면 같은 명령을 다시 실행해 마저 뺀다.
    if (same) { result.unchanged++; if (c.artifactId === allowBreaking) result.excluded = await excludeIncompatible(c, refs); continue; }
    const body = { artifactId: c.artifactId, artifactType: c.type, labels: { owner: c.owner }, firstVersion: versionBody(c, refs, unchecked && reason) };
    await api('POST', `/groups/${GROUP}/artifacts?ifExists=CREATE_VERSION`, body).catch(async (e) => {
      if (!violates(e)) throw e;
      const causes = (e.problem.causes ?? []).map((v) => `\n  ${v.context ?? ''} ${v.description ?? ''}`).join('');
      const old = before && await versionOfContent(c);
      const revert = old ? ` This change restores the content of an earlier version (${old}). If no service uses what version ${before.version} changed, publish with ojak publish --allow-breaking ${c.artifactId} --reason <text>.` : '';
      throw Object.assign(new Error(`The registry refused to publish ${c.artifactId}. Check the impact with ojak impact.${revert}${causes}`), { expected: true });
    }).finally(() => unchecked && syncRules(artifact(c.artifactId), RULES[c.type]));
    result[before ? 'updated' : 'created']++;
    if (!before) await syncRules(artifact(c.artifactId), RULES[c.type]);
    if (unchecked) result.excluded = await excludeIncompatible(c, refs);
  }
  return result;
}

/**
 * 이벤트의 규칙은 등록된 모든 버전과 비교한다. 최신 버전과 호환되지 않는 이전 버전을 그대로 두면 다음 변경이 모두 거절된다.
 * 그래서 그 버전만 DISABLED로 바꾼다(DEPRECATED는 계속 비교한다). 본문은 fetchContract가 읽을 수 있으므로, 이 버전으로 배포된 서비스의 영향은 계속 확인한다.
 * Apicurio는 어느 버전과 어긋나는지 알려 주지 않아 하나씩 바꿔 가며 찾는다.
 */
async function excludeIncompatible(c, refs) {
  const path = `${artifact(c.artifactId)}/versions`;
  const accepted = () => api('POST', `${path}?dryRun=true`, versionBody(c, refs)).then(() => true, (e) => { if (violates(e)) return false; throw e; });
  const set = (version, state) => api('PUT', `${path}/${version}/state`, { state });
  if (await accepted()) return [];
  const versions = await every(`${path}?orderby=globalId&order=desc`, 'versions');
  const older = versions.slice(1).filter((v) => v.state !== 'DISABLED').map((v) => String(v.version)), excluded = [];
  let passed = false;
  for (const version of older) { await set(version, 'DISABLED'); excluded.push(version); if ((passed = await accepted())) break; }
  if (!passed) { for (const version of excluded) await set(version, 'ENABLED'); throw Object.assign(new Error(`The latest version of ${c.artifactId} does not meet the publishing rules. Check the spec with ojak lint`), { expected: true }); }
  // 마지막에 바꾼 버전은 어긋나는 것이 확실하다. 나머지는 되돌려 보고 호환되면 비교 대상으로 남긴다.
  for (const version of excluded.slice(0, -1)) {
    await set(version, 'ENABLED');
    if (await accepted()) excluded.splice(excluded.indexOf(version), 1); else await set(version, 'DISABLED');
  }
  return excluded.reverse();
}

// Older Overlay serialization could store flow-style YAML that looks like JSON.
// Do not silently call a semantic match repaired or bypass the registry's rules.
function requireComparableStoredOpenapi(local, stored) {
  if (local.type !== 'OPENAPI' || !local.overlay || !stored.content.trimStart().startsWith('{')) return;
  try { JSON.parse(stored.content); } catch {
    fail(`Published OpenAPI ${local.artifactId} version ${stored.version} is flow-style YAML that looks like JSON. The registry may be unable to compare it. Ask a registry administrator to review the stored version and preserve its history before retrying. Ojak will not rewrite it automatically.`, undefined, 'UPSTREAM_ERROR');
  }
}

/** 이 내용이 최신 버전으로 등록되어 있는지 본다. AsyncAPI는 참조하는 스키마의 버전도 같아야 한다. */
async function published(c, refs, version) {
  const stored = await fetchContract(c.artifactId, version);
  requireComparableStoredOpenapi(c, stored);
  if (!sameContent(stored, c)) return false;
  // Also compare empty AsyncAPI references: an older extractor may have
  // incorrectly registered a reference from an example or comment.
  if (!refs.length && c.type !== 'ASYNCAPI') return true;
  const key = (r) => `${r.name} ${r.artifactId} ${r.version}`, old = await api('GET', `${artifact(c.artifactId)}/versions/${version}/references`);
  return isDeepStrictEqual(old.map(key).sort(), refs.map(key).sort());
}

/** 저장하지 않고 규칙만 돌려 본다. 막힌 계약과 이유를 돌려준다. */
export async function check(all = contracts(), mine = all) {
  const rejected = [];
  const one = async (c) => {
    try {
      const refs = await references(c, all), before = await latest(c.artifactId);
      if (before && await published(c, refs, before)) return; // 바뀌지 않은 계약이다.
      // 새 계약은 비교할 과거가 없어도 형식 검사는 받는다. 409는 최신 버전이 없는 계약이 이미 있다는 뜻이다.
      if (!before) return void await api('POST', `/groups/${GROUP}/artifacts?dryRun=true`, { artifactId: c.artifactId, artifactType: c.type, labels: { owner: c.owner }, firstVersion: versionBody(c, refs) }).catch((e) => { if (e.status !== 409) throw e; });
      await api('POST', `${artifact(c.artifactId)}/versions?dryRun=true`, versionBody(c, refs));
      if (c.type === 'GRAPHQL') await checkGraphql(c);
    } catch (e) {
      if (e.status === 404) return; // 함께 새로 만든 참조 대상처럼 아직 등록되지 않은 것은 비교할 수 없다.
      // 연결 오류나 잘못 보낸 요청까지 규칙 위반으로 보고하면 안전한 변경도 깨진다고 나온다.
      if (!violates(e)) throw e;
      const causes = (e.problem?.causes ?? []).map((v) => `${v.context ?? ''} ${v.description ?? ''}`.trim());
      rejected.push({ artifactId: c.artifactId, owner: c.owner, reason: e.message, causes });
    }
  };
  await eachOf(mine, one);
  return rejected.sort((a, b) => a.artifactId.localeCompare(b.artifactId));
}

/** Apicurio(3.3.0, 3.4.1 확인)는 GraphQL의 문법만 보고 필드 삭제는 막지 않는다. 등록된 최신 버전과 직접 비교한다. */
async function checkGraphql(c) {
  const published = await api('GET', `${artifact(c.artifactId)}/versions/branch=latest/content`);
  const { buildSchema, findBreakingChanges } = graphql();
  const broken = findBreakingChanges(buildSchema(published), buildSchema(c.content));
  if (broken.length === 0) return;
  throw violation('The GraphQL schema has breaking changes.', broken.map((b) => ({ description: b.description })));
}

/** 계약과 버전의 목록. 명령 하나에서는 한 번만 읽고, 오래 실행되는 서버는 매번 읽는다. */
const listing = () => keep('listing', () => Promise.all([every(`/search/artifacts?groupId=${GROUP}&orderby=artifactId&order=asc`, 'artifacts', 1000), every(`/search/versions?groupId=${GROUP}&orderby=globalId&order=desc`, 'versions', 1000)]));
/** 등록된 버전의 본문은 바뀌지 않는다. 레지스트리 주소, 전체에서 하나뿐인 번호, 만든 시각으로 찾는다. 권한은 목록 요청이 확인한다. */
async function stored(group, v, read) {
  // Older contract bodies may already have rounded numbers.
  const key = `${API} ${group} ${v.artifactId} ${v.version} ${v.globalId} ${v.createdOn}${group === GROUP ? ' raw-v2' : ''}`;
  const kept = loadCopy('bodies', key);
  if (kept) return kept.body;
  const body = await read();
  saveCopy('bodies', key, { body });
  return body;
}
const contents = new Map();
const newestOf = (id) => api('GET', `${artifact(id)}/versions/branch=latest`).then((v) => String(v.version)).catch((e) => { if (e.status === 404) return null; throw e; });
export const latest = (id) => keep(id, () => newest(id).catch((e) => { const c = savedFor(e, id); if (!c) throw e; return c.version; }));
async function newest(id) {
  if (!remembered?.has('listing')) return newestOf(id);
  const [, versions] = await listing(), v = versions.find((x) => x.artifactId === id && x.state !== 'DRAFT' && x.state !== 'DISABLED');
  return v ? String(v.version) : null;
}

/** 이 커밋의 계약이 등록된 버전. 옛 커밋을 배포하거나 되돌릴 때 최신 버전으로 잘못 기록하지 않게 한다. */
export async function versionOfContent(c) {
  // A representation-only re-export intentionally creates no new version.
  // Prefer the current equivalent version, otherwise retain the exact-content
  // lookup for historical revisions. Never guess a historical semantic match.
  if (codeFirstComparable(c)) {
    const current = await latest(c.artifactId);
    if (current) {
      const stored = await fetchContract(c.artifactId, current);
      requireComparableStoredOpenapi(c, stored);
      if (sameContent(stored, c)) return current;
    }
  }
  const query = new URLSearchParams({ groupId: GROUP, artifactId: c.artifactId, orderby: 'globalId', order: 'desc', limit: '1', ...(c.type === 'JSON' && { canonical: 'true', artifactType: 'JSON' }) });
  const { versions } = await api('POST', `/search/versions?${query}`, undefined, { 'content-type': c.contentType ?? CONTENT_TYPE[c.type] }, c.content);
  return versions[0] ? String(versions[0].version) : null;
}

/** 비교 대상에서 뺀(DISABLED) 버전의 본문은 버전 주소로 읽을 수 없어 본문의 ID로 읽는다. */
function readContent(id, version) {
  return keep(`content ${id}@${version}`, () => loadContent(id, version));
}
async function loadContent(id, version) {
  const path = `${artifact(id, version)}/versions/${version}`;
  try { return await send('GET', `${path}/content`, { artifactBody: true }); } catch (e) {
    if (e.status !== 404) throw e;
    const { state, contentId } = await api('GET', path);
    if (state !== 'DISABLED') throw e;
    return send('GET', `/ids/contentIds/${contentId}`, { artifactBody: true });
  }
}

/** 등록된 계약을 읽는다. 버전의 내용은 바뀌지 않으므로 한 번만 읽는다. */
export function fetchContract(id, version) {
  const key = `${id}@${version}`;
  if (!contents.has(key)) {
    // 동시에 물어도 한 번만 읽는다. 실패한 읽기는 남기지 않는다.
    const both = async () => {
      if (remembered?.has('listing') && !String(version).startsWith(PROPOSAL)) {
        const [artifacts, versions] = await listing(), meta = artifacts.find((a) => a.artifactId === id), v = versions.find((x) => x.artifactId === id && String(x.version) === String(version));
        if (meta && v && v.state !== 'DRAFT') return [meta, await stored(GROUP, v, () => readContent(id, version))];
      }
      return Promise.all([api('GET', artifact(id, version)), readContent(id, version)]);
    };
    const read = both().then(([meta, body]) => ({ artifactId: id, type: meta.artifactType, owner: meta.labels?.owner, version: String(version), content: textOf(meta.artifactType, body) }))
      .catch((e) => { const c = savedFor(e, id, version); if (!c) throw e; contents.delete(key); return { artifactId: id, type: c.type, owner: c.owner, version: c.version, content: c.content }; });
    contents.set(key, read);
    read.catch(() => contents.delete(key));
  }
  return contents.get(key);
}

/** 레지스트리에서 읽은 계약을 contracts()가 만드는 것과 같은 모양으로 맞춘다. */
const shaped = ({ artifactId, type, owner, version, content }) => ({ type, file: FILE[type](artifactId), artifactId, owner, version, content, contentType: CONTENT_TYPE[type], ...(type === 'ASYNCAPI' && { refs: schemaRefs(content) }) });
const remote = async (id, version) => shaped(await fetchContract(id, version));

/** 거둔 제안에 붙이는 라벨. 제안 계정은 지우지 못하고 올리기만 하므로, 거두는 것도 새 버전으로 남긴다. */
const WITHDRAWN = 'withdrawn';
/** 제안은 별도 그룹에 둔다. 같은 계약의 초안 버전으로 올리면, 제안과 상관없는 변경까지 제안과 비교되어 등록이 막힌다. */
async function drafts(name) {
  const query = new URLSearchParams({ groupId: PROPOSALS, ...(name && { labels: `proposal:${name}` }) });
  const versions = await every(`/search/versions?${query}`, 'versions');
  const newest = new Map();
  // 이름이 없는 버전은 ojak propose로 올린 제안이 아니다.
  for (const v of versions.filter((x) => x.labels?.proposal).sort((a, b) => a.globalId - b.globalId)) newest.set(`${v.labels.proposal} ${v.artifactId}`, { id: v.artifactId, version: v.version, revision: Number(v.version.split('.').pop()), proposal: v.labels.proposal, url: v.labels.url, at: v.createdOn, ...(v.labels[WITHDRAWN] && { withdrawn: true }) });
  return [...newest.values()];
}
export const proposals = async () => (await drafts()).filter((p) => !p.withdrawn);
export async function proposed(name) {
  const found = await drafts(name);
  if (!found.length) throw Object.assign(new Error(`No such proposal: ${name}`), { expected: true, kind: 'NOT_FOUND' });
  const open = found.filter((d) => !d.withdrawn);
  if (!open.length) throw Object.assign(new Error(`The proposal ${name} was withdrawn`), { expected: true, kind: 'NOT_FOUND', withdrawn: name });
  return Promise.all(open.map((d) => remote(d.id, d.version)));
}

/** 이 저장소에서 등록된 최신 버전과 다른 계약을 제안으로 올린다. 고쳐서 다시 올리면 개정 번호가 오른다. */
export async function propose(mine, name, url) {
  const before = new Map((await drafts(name)).map((d) => [d.id, d])), result = [], same = new Set();
  await eachOf(mine, async (c) => { const current = await latest(c.artifactId); if (current && sameContent(await fetchContract(c.artifactId, current), c)) same.add(c); });
  for (const c of mine.filter((x) => !same.has(x))) {
    const old = before.get(c.artifactId);
    if (old && !old.withdrawn && sameContent(await fetchContract(c.artifactId, old.version), c)) { result.push({ id: c.artifactId, revision: old.revision, changed: false }); continue; }
    const revision = (old?.revision ?? 0) + 1, link = url ?? old?.url;
    await api('POST', `/groups/${PROPOSALS}/artifacts?ifExists=CREATE_VERSION`, { artifactId: c.artifactId, artifactType: c.type, labels: { owner: c.owner }, firstVersion: { ...versionBody(c, []), version: `${PROPOSAL}${name}.${revision}`, labels: { proposal: name, ...(link && { url: link }) } } });
    result.push({ id: c.artifactId, revision, changed: true });
  }
  return result;
}

/** 병합하지 않기로 한 제안을 거둔다. 목록과 포털에서 빠지고, 같은 이름으로 다시 제안하면 다시 열린다. */
export async function withdraw(name) {
  const open = (await drafts(name)).filter((d) => !d.withdrawn);
  if (!open.length) await proposed(name);
  // 제안 계정은 내용으로 버전을 찾지 못하므로 지금 등록된 버전과만 견준다.
  const isMerged = async (d) => { const current = await latest(d.id); return Boolean(current) && sameContent(await fetchContract(d.id, current), await fetchContract(d.id, d.version)); };
  for (const d of open) if (await isMerged(d)) throw Object.assign(new Error(`The proposal ${name} is already merged, so there is nothing to withdraw`), { expected: true });
  for (const d of open) {
    const c = await remote(d.id, d.version);
    await api('POST', `/groups/${PROPOSALS}/artifacts?ifExists=CREATE_VERSION`, { artifactId: d.id, artifactType: c.type, labels: { owner: c.owner }, firstVersion: { ...versionBody(c, []), version: `${PROPOSAL}${name}.${d.revision + 1}`, labels: { proposal: name, [WITHDRAWN]: 'true', ...(d.url && { url: d.url }) } } });
  }
  return open.map((d) => d.id);
}

/** 버전 주소로 읽으면 들여쓰기가 없어지고, 본문의 ID로 읽으면 남는다. 어느 쪽으로 읽어도 같은 글이 되게 한다. */
function textOf(type, body) {
  if (type === 'JSON') return canonical({ type, content: typeof body === 'string' ? body : body.json }) + '\n';
  const content = typeof body === 'string' ? body : JSON.parse(body.json);
  return typeof content === 'string' ? content : `${JSON.stringify(content, null, 2)}\n`;
}

/**
 * 스펙에서 지운 계약을 검색과 포털의 목록에서 뺀다. 이전에 배포한 서비스가 읽을 수 있게 버전은 남긴다.
 * 스펙을 되살려 다시 등록하면 목록에 돌아온다.
 */
const UNLISTED = 'unlisted';
const setListed = (id, owner, listed) => api('PUT', artifact(id), { labels: { owner, ...(!listed && { [UNLISTED]: 'true' }) } });
export async function unlist(found) { for (const c of found) await setListed(c.artifactId, c.owner, false); }
/** services가 등록했지만 mine에 없는 계약 */
export const absent = async (services, mine) => { const here = new Set(mine.map((c) => c.artifactId)); return (await newestVersions()).filter((c) => services.has(c.owner) && !here.has(c.artifactId)); };

/** 계약마다 최신 버전의 정보. 계약마다 묻지 않고 목록으로 한 번에 읽는다. 초안이거나 비활성화한 버전은 latest()처럼 최신 버전으로 보지 않는다. */
async function newestVersions() {
  const [artifacts, versions] = await listing();
  const newest = new Map();
  for (const v of versions) if (v.state !== 'DRAFT' && v.state !== 'DISABLED' && !newest.has(v.artifactId)) newest.set(v.artifactId, v);
  return artifacts.filter((a) => FILE[a.artifactType] && newest.has(a.artifactId) && !a.labels?.[UNLISTED]).map((a) => ({ artifactId: a.artifactId, type: a.artifactType, owner: a.labels?.owner, ...pick(newest.get(a.artifactId)) }));
}
// 레지스트리를 새로 만들면 버전 번호가 처음부터 다시 시작하므로, 본문을 다시 쓸지는 전체에서 하나뿐인 번호와 만든 시각까지 보고 정한다.
const pick = (v) => ({ version: String(v.version), key: `raw-v2 ${v.globalId} ${v.createdOn}` });

const copyFile = () => `${CACHE}/${encodeURIComponent(`${API} ${GROUP}`)}.json`;
let savedUsedAt = 0;
/** 이 시각 뒤에 저장한 사본을 썼으면 그 사실을 알리는 문구. MCP는 표준 오류를 보여 주지 않으므로 결과에 넣는다. */
export const savedNotice = (since) => (savedUsedAt >= since ? SAVED : undefined);
const SAVED = 'Cannot connect to the registry, so the last downloaded contracts are used.';
/** 연결할 수 없어 저장한 사본을 써도 되는 오류인지 보고, 쓰면 명령마다 한 번 알린다. 502, 503, 504는 앞의 프록시가 레지스트리에 연결하지 못한 것이다. */
function mayUseSaved(e) {
  if ((e.status && ![502, 503, 504].includes(e.status)) || e.denied || process.env.CI) return false;
  if (!remembered?.has('told')) console.error(SAVED);
  remembered?.set('told', true);
  savedUsedAt = Date.now();
  return true;
}
/** 연결할 수 없을 때 계약 하나를 읽을 사본. 버전을 주면 그 버전일 때만 쓴다. 배포 기록에는 사본이 없으므로 영향 확인과 배포 확인은 그대로 멈춘다. */
function savedFor(e, id, version) {
  if (e.kind !== 'UPSTREAM_UNAVAILABLE' && ![502, 503, 504].includes(e.status)) return undefined;
  const c = readSaved(copyFile())?.find((x) => x.artifactId === id && (version === undefined || x.version === String(version)));
  return c && mayUseSaved(e) ? c : undefined;
}

/**
 * 다른 저장소가 등록한 계약을 최신 버전으로 읽는다. 등록된 버전의 본문은 바뀌지 않으므로 전에 받은 것은 디스크에서 다시 쓴다.
 * 개발자 PC에서 연결할 수 없으면 마지막으로 받은 사본을 쓰고 stale로 알린다.
 * 로그인하지 않았거나 권한이 없으면 멈춘다. CI는 옛 계약으로 통과하지 않도록 사본을 쓰지 않는다.
 */
export async function registered() {
  const file = copyFile(), saved = readSaved(file);
  try {
    const known = new Map(saved?.map((c) => [`${c.artifactId} ${c.key}`, c])), newest = await newestVersions(), all = [];
    for (let i = 0; i < newest.length; i += 20) all.push(...await Promise.all(newest.slice(i, i + 20).map(async (c) => {
      const old = known.get(`${c.artifactId} ${c.key}`);
      if (old) return old;
      const content = textOf(c.type, await readContent(c.artifactId, c.version));
      // YAML은 읽는 데 오래 걸려 풀어 둔 문서도 함께 저장한다.
      return { ...shaped({ ...c, content }), key: c.key, ...(CONTENT_TYPE[c.type].includes('yaml') && { doc: parse(content) }) };
    })));
    save(file, all, saved);
    return { contracts: all, stale: false };
  } catch (e) {
    if (!saved || !mayUseSaved(e)) throw e;
    return { contracts: saved, stale: true };
  }
}
/** 이전 버전의 ojak이 남겼거나 쓰다가 멈춘 파일이면 새로 받는다. */
function readSaved(file) {
  try { const all = JSON.parse(readFileSync(file, 'utf8')); return all.every((c) => c.key?.startsWith('raw-v2 ') && c.contentType && (c.doc || !c.contentType.includes('yaml'))) ? all : undefined; } catch { return undefined; }
}
/** 동시에 실행한 다른 명령이 반만 쓴 파일을 읽지 않게 한다. 쓰지 못해도 명령은 계속한다. */
function save(file, all, saved) {
  if (saved && saved.length === all.length && saved.every((c, i) => c.artifactId === all[i].artifactId && c.key === all[i].key)) return;
  try {
    mkdirSync(CACHE, { recursive: true });
    writeFileSync(`${file}.${process.pid}`, JSON.stringify(all));
    renameSync(`${file}.${process.pid}`, file);
  } catch (e) { console.error(`Could not save the downloaded contracts: ${e.message}`); }
}

/** 다른 저장소에서 specs/ 없이 필요한 계약만 받는다. */
export async function pull(id, out) {
  const version = await latest(id);
  if (!version) throw Object.assign(new Error(`This contract is not published: ${id}`), { expected: true, kind: 'NOT_FOUND' });
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(out, (await fetchContract(id, version)).content);
  return version;
}

/** 없는 계약이나 버전을 읽어서 난 오류인지 본다. */
export const isMissing = (e) => e.status === 404;
const orNull = (e) => { if (isMissing(e)) return null; throw e; };
const exists = (e) => { if (e.status !== 409) throw e; };

/** 새 버전부터 20개. */
export async function versionList(id) {
  const { versions } = await api('GET', `/groups/${GROUP}/artifacts/${encodeURIComponent(id)}/versions?limit=20&orderby=createdOn&order=desc`);
  return versions.map((v) => ({ version: String(v.version), state: v.state, createdOn: v.createdOn, ...(v.labels?.[ALLOWED] && { allowedBreaking: { reason: v.description, account: v.owner } }) }));
}

/** 등록된 계약마다 새 버전부터 20개. 목록으로 한 번에 읽는다. */
export async function versionLists() {
  const [, versions] = await listing(), found = new Map();
  for (const v of versions.filter((x) => x.state !== 'DRAFT')) {
    const list = found.get(v.artifactId) ?? found.set(v.artifactId, []).get(v.artifactId);
    if (list.length < 20) list.push({ version: String(v.version), state: v.state, createdOn: v.createdOn });
  }
  return found;
}

/**
 * 레지스트리의 내용이 바뀌면 달라지는 값. 오래 실행되는 서버가 본문을 다시 읽을지 정할 때 쓴다.
 * 계약은 상태만 바뀌기도 하므로 목록을 모두 본다. 제안과 배포 기록은 버전이 쌓이기만 하므로 가장 새 버전과 개수만 본다.
 */
/** 이 계정으로 읽을 수 있는지 확인하고 계약의 수를 돌려준다. */
export const countContracts = async () => (await api('GET', `/search/artifacts?groupId=${GROUP}&limit=1`)).count;
export async function registryState() {
  const newest = (group) => api('GET', `/search/versions?groupId=${group}&orderby=globalId&order=desc&limit=1`);
  const state = await Promise.all([
    every(`/search/artifacts?groupId=${GROUP}&orderby=artifactId&order=asc`, 'artifacts', 1000).then((all) => all.map((a) => [a.artifactId, a.labels])),
    every(`/search/versions?groupId=${GROUP}&orderby=globalId&order=desc`, 'versions', 1000).then((all) => all.map((v) => [v.globalId, v.state, v.createdOn])),
    ...[PROPOSALS, DEPLOYMENTS].map((group) => newest(group).then(({ count, versions: [v] }) => [count, v?.globalId, v?.createdOn])),
  ]);
  return createHash('sha256').update(JSON.stringify(state)).digest('hex');
}

// 배포 기록. 기록 하나가 artifact 하나이고 고칠 때마다 버전이 쌓인다.
const DEPLOYMENTS = `${GROUP}-deployments`;
export const prepareDeployments = () => api('POST', '/groups', { groupId: DEPLOYMENTS, description: 'Deployment records by environment' }).catch(exists);
export const deploymentRecord = (env, service) => api('GET', `/groups/${DEPLOYMENTS}/artifacts/${env}.${service}/versions/branch=latest/content`).catch(orNull);
export const saveDeploymentRecord = (env, service, content) => api('POST', `/groups/${DEPLOYMENTS}/artifacts?ifExists=CREATE_VERSION`, {
  artifactId: `${env}.${service}`, artifactType: 'JSON', labels: { env, service }, firstVersion: { content: { content, contentType: 'application/json' } },
});
/** 환경에 기록이 있는 서비스 이름. */
export async function deploymentServices(env) {
  const found = await every(`/search/artifacts?groupId=${DEPLOYMENTS}&labels=env:${env}&orderby=artifactId&order=asc`, 'artifacts').catch((e) => { if (isMissing(e)) return []; throw e; });
  const names = found.map(({ artifactId }) => {
    if (typeof artifactId !== 'string' || !artifactId.startsWith(env + '.') || artifactId.length <= env.length + 1) throw notRegistry();
    return artifactId.slice(env.length + 1);
  });
  if (new Set(names).size !== names.length) throw notRegistry();
  return names;
}

// ODCS 데이터 계약
const DATA_CONTRACTS = `/groups/${GROUP}/contracts`;
const yaml = { 'content-type': 'application/x-yaml' };
export const dataContractText = (id) => api('GET', `${DATA_CONTRACTS}/${id}`).catch(orNull);
export const createDataContract = (text) => api('POST', DATA_CONTRACTS, undefined, yaml, text);
export const updateDataContract = (id, text) => api('PUT', `${DATA_CONTRACTS}/${id}`, undefined, yaml, text);

// 모의 서버가 읽어 가는 스펙
export const ensureGroup = (groupId, description) => api('POST', '/groups', { groupId, description }).catch(exists);
/** 내용이 바뀌었을 때만 새 버전을 만든다. */
export async function putSpec(group, id, content, { labels, versionLabels }) {
  const path = `/groups/${group}/artifacts`;
  const before = await api('GET', `${path}/${id}/versions/branch=latest/content`, undefined, { accept: '*/*' }).catch(orNull);
  if (before !== content) await api('POST', `${path}?ifExists=CREATE_VERSION`, { artifactId: id, artifactType: 'OPENAPI', labels, firstVersion: { labels: versionLabels, content: { content, contentType: 'application/x-yaml' } } });
}
/** base에서 본 레지스트리의 최신 스펙 주소. */
export const specUrl = (base, group, id) => `${base}/apis/registry/v3/groups/${group}/artifacts/${id}/versions/branch%3Dlatest/content`;

/** 명령이 시작할 때 서로 기다리지 않는 목록을 미리 부른다. 실패는 나중에 실제로 읽을 때 알린다. */
export const prefetch = (env) => { listing().catch(() => {}); if (env) deploymentRecords(env).catch(() => {}); };
/** 한 환경의 최신 기록을 모두 읽는다. 새 버전부터 한 쪽을 읽고, 거기에 없는 서비스만 하나씩 읽는다. */
export const deploymentRecords = (env) => keep(`deployed ${env}`, () => readDeployments(env).catch((e) => {
  // 계약은 저장한 사본으로 읽을 수 있어 앞에서 그렇게 알렸을 수 있다. 배포 기록은 사본이 없는 까닭을 함께 알린다.
  if (e.kind === 'UPSTREAM_UNAVAILABLE' && !/deployment records/.test(e.message)) e.message += '. Deployment records are not saved on this computer, so this command needs the registry';
  throw e;
}));
async function readDeployments(env) {
  const [names, page] = await Promise.all([deploymentServices(env), api('GET', `/search/versions?groupId=${DEPLOYMENTS}&orderby=globalId&order=desc&limit=1000&offset=0`).catch((e) => { if (isMissing(e)) return { versions: [], count: 0 }; throw e; })]);
  const newest = new Map();
  for (const v of readPage(page, 'versions')) if (v.state !== 'DRAFT' && v.state !== 'DISABLED' && !newest.has(v.artifactId)) newest.set(v.artifactId, v);
  return Promise.all(names.map(async (service) => {
    const v = newest.get(`${env}.${service}`), load = () => deploymentRecord(env, service);
    return [service, v ? await stored(DEPLOYMENTS, v, () => api('GET', `/groups/${DEPLOYMENTS}/artifacts/${env}.${service}/versions/${v.version}/content`)) : await load()];
  }));
}
