// specs/의 계약과 각 프로젝트의 ojak.yaml을 읽어 "누가 무엇을 제공하고 쓰는가"를 만든다.
import { pointed } from './contracts/openapi.js';
import { requireMap, requireReadable } from './readable.js';
import { headerRules } from './headers.js';
import { existsSync, globSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsed as parse, readYaml } from './yamldoc.js';
import { unreadable } from './text.js';
import { requireSchema } from './contracts/graphql.js';
import { fail, unknownService } from './fail.js';
import { isMap } from './settings.js';
import { declared } from './contracts/fields.js';
import { LANGUAGES } from './languages/index.js';
import { distance } from './discovery/near.js';
import { deadLetterOf, isDeadLetter, ownerOf } from './names.js';
import { findFiles } from './paths.js';
import { PRODUCTION } from './policy.js';
import { servicesOfRepository } from './ci.js';
import { contracts, PROPOSAL, proposed, registered } from './registry.js';
import { PLACE, readPlace, requirePlaces } from './places.js';
import { CLIENTS } from './orval.js';
import { fillTopics } from './events/topicmodel.js';
import { updateHint, workspaceOf } from './workspace.js';

// 스펙이 모두 있는 예시 저장소에는 platform/policy.yaml과 specs/가 함께 있다. 그 밖의 저장소는 자기 스펙만 가지거나, 플랫폼 저장소처럼 스펙이 없다.
const complete = (dir) => existsSync(`${dir}/platform/policy.yaml`) && existsSync(`${dir}/specs`);
const PACKAGE = fileURLToPath(new URL('../..', import.meta.url));
function findRoot(dir = process.cwd()) {
  for (let at = dir; ; at = dirname(at)) {
    // A separately installed CLI must resolve the example just as an npm-linked CLI does.
    const example = `${at}/examples/commerce`;
    if (existsSync(`${example}/tools/prepare-workspace.sh`) && existsSync(`${at}/platform/ojak.js`)) {
      if (!complete(example)) fail('Incomplete commerce workspace. From the Ojak repository root, run bash examples/commerce/tools/prepare-workspace.sh');
      return `${example}/`;
    }
    if (complete(at) || existsSync(`${at}/.git`)) return `${at}/`;
    if (at === dirname(at)) return existsSync(`${dir}/ojak.yaml`) || existsSync(`${dir}/specs`) ? `${dir}/` : PACKAGE;
  }
}
if (process.env.OJAK_ROOT && !existsSync(process.env.OJAK_ROOT)) fail(`The folder of OJAK_ROOT does not exist: ${process.env.OJAK_ROOT}`);
export const ROOT = process.env.OJAK_ROOT ? `${resolve(process.env.OJAK_ROOT)}/` : findRoot();
/** 저장소 밖에서 설치된 ojak을 실행했는지. 이때 ROOT는 ojak이 설치된 폴더라, 스펙을 읽거나 쓰면 안 된다. */
export const OUTSIDE = ROOT === PACKAGE && !complete(ROOT) && !existsSync(`${ROOT}.git`);

/** 이 저장소의 계약에 다른 저장소가 등록한 계약을 더한다. */
export async function openCatalog({ proposal, locked, published } = {}, root = ROOT) {
  const { contracts: others, stale } = complete(root) && !published ? { contracts: [] } : await registered(), catalog = { ...loadCatalog(root, others, [], published), stale };
  // locked는 이미 제안으로 만든 코드를 확인할 때 쓴다.
  const names = proposal ? [proposal] : locked ? [...new Set(catalog.projects.flatMap(usedProposals).map((u) => u.name))] : [];
  if (!names.length) return catalog;
  const found = (await Promise.all(names.map((n) => proposed(n).catch((e) => {
    if (!locked || !e.withdrawn) throw e;
    // 거둔 제안으로 만든 코드는 배포할 수 없다. 어느 파일에서 무엇을 뺄지 알린다.
    const using = catalog.projects.filter((p) => usedProposals(p).some((u) => u.name === n));
    return fail(`${e.message}. Remove its APIs from ${using.map((p) => p.file).join(', ')}, and run ${using.map((p) => updateHint(p.name)).join(' and ')}`, undefined, 'NOT_FOUND');
  })))).flat();
  return { ...loadCatalog(root, others, found), stale, proposed: new Map(found.map((c) => [c.artifactId, c])) };
}
/** 다른 저장소의 프로젝트까지 본다. 그 저장소의 선언은 읽을 수 없으므로, 운영에 배포할 때 남긴 기록에서 찾는다. */
export async function openEverything(env = PRODUCTION, { published } = {}) {
  const catalog = await openCatalog({ published }), { deployed } = await import('./deployment/deployments.js');
  const running = await deployed(env);
  const elsewhere = complete(catalog.root) && !published ? [] : [...running.values()].map((all) => all.at(-1)).filter((r) => r.uses && !catalog.local(r.service));
  // 배포 기록이 없어도 계약을 등록한 서비스는 있다. 무엇을 호출하는지는 배포 기록이 생겨야 알 수 있어 recorded: false로 구분한다.
  const known = new Set([...catalog.projects.map((p) => p.name), ...elsewhere.map((r) => r.service)]);
  const unrecorded = [...new Set(catalog.contracts.map((c) => c.owner))].filter((name) => name && !known.has(name)).sort();
  const projects = [...catalog.projects, ...unrecorded.map((name) => ({ name, external: true, recorded: false, apis: [], events: {}, queries: [], ...contractsOf(name, catalog.contracts, catalog.topics) })), ...elsewhere.map((r) => ({ name: r.service, external: true, language: r.language, ...r.uses, ...contractsOf(r.service, catalog.contracts, catalog.topics) }))]
    .map((p) => ({ ...p, apis: stillUsed(p.apis, running.get(p.name) ?? []), queries: p.queries.map((q) => (q.files.length ? q : recordedQueries(q, running.get(p.name)))) }));
  return { ...catalog, projects };
}
/** 포털 서버에는 외부 클라이언트의 선언만 있고 쿼리 파일은 없다. 그래서 배포할 때 남긴 쿼리를 쓴다. */
const recordedQueries = (query, running = []) => ({ ...query, files: running.at(-1)?.uses?.queries?.find((q) => q.id === query.id)?.files ?? [] });
/** 아직 실행 중인 이전 버전이 쓰는 API도 쓰는 것으로 본다. */
const stillUsed = (apis, running) => {
  const merged = new Map(apis.map((a) => [a.id, a]));
  for (const old of running.flatMap((r) => r.uses?.apis ?? [])) {
    const now = merged.get(old.id) ?? { ...old, operations: [], fields: {} };
    const operations = [...new Set([...now.operations, ...old.operations])];
    const fields = Object.fromEntries(operations.map((id) => {
      const current = now.fields?.[id], previous = old.fields?.[id];
      if (!now.operations.includes(id)) return [id, previous];
      if (!old.operations.includes(id)) return [id, current];
      // No declaration is unknown, not an empty list of fields.
      if (current == null || previous == null) return [id, undefined];
      if (current === 'all' || previous === 'all') return [id, 'all'];
      return [id, [...new Set([...current, ...previous])]];
    }));
    merged.set(old.id, { ...now, operations, fields });
  }
  return [...merged.values()];
};
export const usedProposals = (p) => Object.entries(p.lock?.contracts ?? {}).filter(([, c]) => c.version?.startsWith(PROPOSAL)).map(([id, c]) => ({ id, version: c.version, name: c.version.slice(PROPOSAL.length).replace(/\.\d+$/, '') }));

/** published면 이 폴더의 스펙과 프로젝트는 빼고 등록된 계약과 platform/external만 본다. 포털 서버가 쓴다. */
export function loadCatalog(root = ROOT, others = [], replaced = [], published = false) {
  const own = published ? [] : contracts(`${root.replace(/\/$/, '')}/specs`), mine = new Set(own.map((c) => c.artifactId));
  // 이 저장소의 서비스가 등록했지만 이제 specs/에 없는 계약은 지운 것이다. 등록된 것으로 되살리면 지운 영향을 찾지 못한다.
  const owned = new Set(published ? [] : [...own.map((c) => c.owner), ...(others.length || process.env.CI ? servicesOfRepository(root) : [])]);
  const deleted = others.filter((c) => owned.has(c.owner) && !mine.has(c.artifactId));
  const swap = new Set([...replaced, ...deleted].map((c) => c.artifactId));
  const all = [...[...own, ...others.filter((c) => !mine.has(c.artifactId))].filter((c) => !swap.has(c.artifactId)), ...replaced];
  const byId = new Map(all.map((c) => [c.artifactId, c]));
  const docs = new Map(all.filter((c) => c.type === 'ASYNCAPI' || c.type === 'OPENAPI').map((c) => [c.artifactId, c.doc ?? (mine.has(c.artifactId) && c.file ? readYaml(c.content, `specs/${c.file}`) : parse(c.content))]));

  for (const c of own.filter((x) => x.type === 'OPENAPI')) requireMap(c, docs.get(c.artifactId));
  requireReadable(own.filter((c) => ['ASYNCAPI', 'JSON', 'PROTOBUF'].includes(c.type)), docs);
  for (const c of own.filter((x) => x.type === 'GRAPHQL')) requireSchema(`specs/${c.file}`, c.content);
  const topics = topicsOf(all, docs, byId);

  const files = [...(published ? [] : findFiles(root, 'ojak.yaml')), ...globSync('platform/external/*.yaml', { cwd: root })].sort();
  const projects = files.map((file) => project(root, file, all, topics));
  requireOneFile(projects);
  const workspace = published ? undefined : workspaceOf(root, projects, SERVICE_NAME);
  return { ...(workspace && { workspace }), root, contracts: all, own, owned, deleted, byId, docs, topics, projects, project: (name) => projects.find((p) => p.name === name) ?? unknownService(name, projects.map((p) => p.name)), local: (name) => projects.find((p) => p.name === name) };
}

/** AsyncAPI에 적은 토픽마다 소유 서비스, 발행과 구독, 설정을 모은다. */
export function topicsOf(all, docs, byId) {
  const topics = new Map(); // 주소 -> { owner, team, purpose, key, kafka, channel, message, publishers, subscribers }
  const at = (address) => topics.get(address) ?? topics.set(address, { address, publishers: [], subscribers: [] }).get(address);
  for (const c of all.filter((x) => x.type === 'ASYNCAPI')) {
    const doc = docs.get(c.artifactId);
    for (const { action, channel, message, operation } of operations(doc)) {
      const topic = at(channel.address);
      if (action === 'receive') {
        topic.subscribers.push({ service: c.owner, purpose: operation.description });
        Object.assign(at(deadLetterOf(c.owner)), { owner: c.owner, team: teamOf(doc), publishers: [c.owner], purpose: `Keeps the events that ${c.owner} could not process` });
        continue;
      }
      topic.publishers.push(c.owner);
      if (ownerOf(channel.address) === c.owner) Object.assign(topic, { owner: c.owner, team: teamOf(doc), purpose: channel.description, channel, message });
    }
  }
  fillTopics(topics, byId);
  return topics;
}

/** 같은 서비스를 두 파일에 적으면 어느 쪽을 쓰는지 알 수 없다. 이름으로 찾는 명령은 처음 것만 본다. */
function requireOneFile(projects) {
  const files = new Map();
  for (const p of projects.filter((x) => !x.external && x.name)) {
    if (files.has(p.name)) fail(`The service ${p.name} is written in two files: ${files.get(p.name)}, ${p.file}. Give each ojak.yaml its own service name`);
    files.set(p.name, p.file);
  }
}

/** 담당 팀. OpenAPI와 AsyncAPI의 표준 필드에 적는다. */
export const teamOf = (doc) => doc?.info.contact?.name;
/** 서비스의 담당 팀. 앱처럼 스펙이 없는 서비스는 policy.yaml의 approval.services(listed)에 적는다. */
export const owningTeam = (catalog, service, listed = {}) => (Object.hasOwn(listed, service) ? listed[service] : teamOf(catalog.docs.get(`${service}-openapi`)) ?? teamOf(catalog.docs.get(`${service}-asyncapi`)));

export function operations(doc) {
  const at = (ref) => pointed(doc, ref);
  return Object.entries(doc.operations ?? {}).map(([id, operation]) => {
    const channel = at(operation.channel.$ref);
    return { id, action: operation.action, operation, channel, message: channel.messages && at(Object.values(channel.messages)[0].$ref) };
  });
}

const isEvent = (c) => c.type === 'JSON' || c.type === 'PROTOBUF';
const contractsOf = (name, all, topics) => ({
  // 스키마 파일이 남아 있어도 AsyncAPI에 발행한다고 적지 않은 이벤트는 제공하지 않는 것으로 본다.
  provides: all.filter((c) => c.owner === name && c.type !== 'ASYNCAPI' && (!isEvent(c) || topics.get(c.artifactId)?.owner === name)).map((c) => c.artifactId),
  consumes: [...topics.values()].filter((t) => t.subscribers.some((s) => s.service === name) && !isDeadLetter(t.address)).map((t) => t.address).sort(),
  produces: [...topics.values()].filter((t) => t.owner === name).map((t) => t.address).sort(),
});

function readConfig(path, file) {
  return readYaml(readFileSync(path, 'utf8'), file, (line) => (/\[.*\[\]/.test(line) ? '\nIn a list written inside [], quote a field such as skus[].price as "skus[].price".' : ''));
}

/** ojak.yaml의 최상위 항목. installed는 platform/external의 외부 클라이언트가 쓴다. */
export const KEYS = ['service', 'language', 'client', 'package', 'output', 'owned', 'eventsOutput', 'eventsPackage', 'configuration', 'uses', 'events', 'delivery', 'installed'];
/** uses.<서비스>의 항목, 그리고 API 하나를 map으로 적을 때의 항목 */
export const USES = ['apis', 'graphql', 'headers', ...PLACE], CALL = ['fields', 'timeoutMs', 'attemptMs', 'attempts'];
function requireKeys(config, file) {
  if (config === null || typeof config !== 'object' || Array.isArray(config)) fail(`${file} is empty or has the wrong format. Write entries such as service: <service name>`);
  const unknown = Object.keys(config).filter((k) => !KEYS.includes(k)).map((k) => {
    if (USES.includes(k)) return `${k} (write it under uses.<service>)`;
    const near = KEYS.find((known) => distance(k.toLowerCase(), known.toLowerCase()) <= 2);
    return near ? `${k} (did you mean ${near}?)` : k;
  });
  if (unknown.length) fail(`${file} has unknown entries: ${unknown.join(', ')}. Allowed entries: ${KEYS.join(', ')}`);
  requireShapes(config, file);
}
const EXAMPLES = {
  events: 'events:\n  commerce.order.confirmed.v1: [orderId]',
  uses: 'uses:\n  order:\n    apis:\n      getOrder: all\n      cancelOrder: { fields: [orderId], timeoutMs: 5000 }',
  graphql: 'uses:\n  display:\n    graphql: queries/*.graphql',
};
/** 형식이 다른 값을 Object.entries로 읽으면 사용 관계가 조용히 사라진다. 비워 둔 값과 빈 목록은 쓰는 것이 없다는 뜻으로 받는다. */
function requireShapes(config, file) {
  const wrong = (entry, expected, key) => fail(`${file}: ${entry} must be ${expected}. Example:\n${EXAMPLES[key]}`);
  for (const key of ['events', 'uses']) {
    const value = config[key];
    if (value === null || value === undefined || (Array.isArray(value) && !value.length)) continue;
    if (!isMap(value)) wrong(key, 'a map', key);
  }
}
/** 계약 ID, 소비자 그룹, 토픽 이름에 들어가는 서비스 이름 */
export const SERVICE_NAME = /^[A-Za-z0-9][A-Za-z0-9.-]*$/;
/** 하나의 값을 적는 항목. 형식이 다르면 무시되거나 생성 코드에 그대로 들어간다. */
function requireValues({ service, language, client, delivery, installed }, file) {
  if (typeof service !== 'string' || !SERVICE_NAME.test(service)) fail(`${file}: service must be the service name, made of letters, digits, - and .${service === undefined ? '' : `: ${JSON.stringify(service)}`}`);
  if (client !== undefined && !Object.hasOwn(CLIENTS, client)) fail(`${file}: client is one of ${Object.keys(CLIENTS).join(', ')}: ${JSON.stringify(client)}`);
  if (client !== undefined && language !== 'typescript') fail(`${file}: client is used only with typescript`);
  if (installed !== undefined && typeof installed !== 'boolean') fail(`${file}: installed is true or false: ${JSON.stringify(installed)}`);
  if (delivery === undefined || delivery === null) return;
  const unknown = isMap(delivery) ? Object.keys(delivery).filter((k) => k !== 'attempts') : ['the value'];
  if (unknown.length || !Number.isInteger(delivery.attempts ?? 1)) fail(`${file}: delivery takes only attempts, a whole number. Example:\ndelivery: { attempts: 5 }`);
}
/** uses.<서비스>에 적은 것을 종류별로 모은다. */
function fromUses(config, file) {
  const apis = {}, http = {}, graphql = {}, headers = {}, places = {};
  for (const [service, use] of Object.entries(config.uses ?? {})) {
    const where = `${file}: uses.${service}`;
    if (!isMap(use)) fail(`${where} must be a map. Example:\n${EXAMPLES.uses}`);
    const unknown = Object.keys(use).filter((k) => !USES.includes(k));
    if (unknown.length) fail(`${where} has unknown entries: ${unknown.join(', ')}. Allowed entries: ${USES.join(', ')}`);
    if (use.graphql !== undefined) {
      if (![use.graphql].flat().every((v) => typeof v === 'string')) fail(`${where}.graphql must be a file path pattern or a list of them. Example:\n${EXAMPLES.graphql}`);
      graphql[service] = use.graphql;
    }
    const place = readPlace(use, config.language, where);
    if (place) places[service] = place;
    const rules = headerRules(use.headers, `${where}.headers`);
    if (rules.length) headers[service] = rules;
    if (use.apis === null || use.apis === undefined) continue;
    if (Array.isArray(use.apis)) { apis[service] = use.apis; continue; }
    if (!isMap(use.apis)) fail(`${where}.apis must be a list of operations or a map. Example:\n${EXAMPLES.uses}`);
    apis[service] = Object.fromEntries(Object.entries(use.apis).map(([id, value]) => {
      if (!isMap(value) || !Object.keys(value).some((k) => CALL.includes(k))) return [id, value];
      const bad = Object.keys(value).filter((k) => !CALL.includes(k));
      if (bad.length) fail(`${where}.apis.${id} has unknown entries: ${bad.join(', ')}. Allowed entries: ${CALL.join(', ')}`);
      const { fields, ...options } = value;
      if (Object.keys(options).length) (http[service] ??= {})[id] = options;
      return [id, fields];
    }));
  }
  return { apis, http, graphql, headers, places };
}
function readLock(path, file) {
  const text = readFileSync(path, 'utf8');
  try {
    const lock = JSON.parse(text);
    if (!lock?.files || !lock.contracts) throw new Error('files or contracts is missing');
    return lock;
  } catch (e) {
    if (!/^(<{7}|>{7})/m.test(text)) return fail(`Cannot read ${file}: ${e.message}\nRestore the previous content from the repository and run ojak update`);
    // 만든 파일이라 손으로 합치지 않는다. 한쪽을 고르면 ojak update가 ojak.yaml에 맞게 다시 만든다.
    return fail(`${file} still has merge conflict markers. First merge ojak.yaml by hand. Then take one side of the lock file with git checkout --ours ${file} and run ojak update, which adds what is missing. If you removed an API from ojak.yaml, check that its generated folder is gone`);
  }
}

/** 쓰는 API와 API마다 쓰는 응답 필드. API 이름만 나열하면 쓰는 필드를 선언하지 않은 것이다. */
function usedApi(service, ops, file) {
  const uses = Array.isArray(ops) ? Object.fromEntries(ops.map((id) => [id, undefined])) : Object.fromEntries(Object.entries(ops ?? {}).map(([id, fields]) => [id, declared(fields, `${service} ${id} in ${file}`)]));
  return { service, id: `${service}-openapi`, operations: Object.keys(uses), fields: uses };
}

/** 어떤 이벤트를 구독하는지는 AsyncAPI가 원본이다. ojak.yaml의 events에는 그 이벤트에서 쓰는 필드만 적는다. */
function project(root, file, all, topics) {
  const config = readConfig(`${root}/${file}`, file);
  requireKeys(config, file);
  if (config.language && !Object.hasOwn(LANGUAGES, config.language)) fail(`${file}: unsupported language: ${config.language}. Supported languages: ${Object.keys(LANGUAGES).join(', ')}`);
  const external = file.startsWith('platform/external/');
  const dir = dirname(file);
  const lockFile = `${root}/${dir}/ojak.lock.json`;
  const name = config.service;
  requireValues(config, file);
  if (!config.language && !external && existsSync(lockFile)) fail(`${file}: language is missing. ${dir}/ojak.lock.json shows that code was generated here. Supported languages: ${Object.keys(LANGUAGES).join(', ')}`);
  if (config.configuration !== undefined && !['create', 'none'].includes(config.configuration)) fail(`${file}: configuration is create (the default) or none`);
  requirePlaces(config, file);
  const { apis, http, graphql, headers, places } = fromUses(config, file);
  return {
    name, dir, external, language: config.language, output: config.output, config, file,
    lock: !external && existsSync(lockFile) ? readLock(lockFile, `${dir}/ojak.lock.json`) : null,
    apis: Object.entries(apis).map(([service, ops]) => usedApi(service, ops, file)),
    http, headers, places,
    events: Object.fromEntries(Object.entries(config.events ?? {}).map(([id, fields]) => [id, declared(fields, `${id} in ${file}`)])),
    queries: Object.entries(graphql).map(([service, pattern]) => ({ service, id: `${service}-graphql`, pattern, files: globSync(pattern, { cwd: root }).sort() })),
    ...contractsOf(name, all, topics),
  };
}

/** 이 프로젝트가 계약에서 쓰는 범위. 배포 기록에도 같은 모양으로 남긴다. */
export function fieldsOf(p, id) {
  const api = p.apis.find((a) => a.id === id);
  return api ? api.fields : p.events?.[id];
}
export const usedContracts = (p) => [...p.apis.map((a) => a.id), ...p.queries.map((q) => q.id), ...p.consumes];
export const pathFromRoot = (path) => relative(ROOT, path);
