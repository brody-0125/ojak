// 계약을 찾고 읽고 비교한다. CLI와 MCP 서버가 같은 함수를 쓴다.
import { carryExtensions } from './overlay.js';
import { parse, stringify } from 'yaml';
import { createRequire } from 'node:module';
const buildSchema = (...a) => createRequire(import.meta.url)('graphql').buildSchema(...a), isObjectType = (...a) => createRequire(import.meta.url)('graphql').isObjectType(...a);
import { about } from './about.js';
import { fail, shortened, unknownApi, unknownContract, unknownOwner, unknownService } from './fail.js';
import { restricted, serverOnly, subset } from './generation/codegen.js';
import { eventShape, graphqlShape, restShape } from './contracts/shape.js';
import { apiChanges, eventSchema, pairProblems, responseSchema } from './compatibility/compat.js';
import { fieldHint, leaves, under } from './contracts/fields.js';
import { meaningChanges } from './compatibility/meaning.js';
import { deployed } from './deployment/deployments.js';
import { selections } from './contracts/graphql.js';
import { request } from './http.js';
import { blocking, impact, useOf, whenRefused } from './deployment/impact.js';
import { owningTeam, topicsOf, usedContracts } from './catalog.js';
import { target } from './contracts/openapi.js';
import { requireReadable } from './readable.js';
import { mockUrl, withExamples } from './mocks.js';
import { closeness, entry, matchedFields, matching } from './match.js';
import { nextStep } from './nextstep.js';
import { deployGate, policy, PRODUCTION } from './policy.js';
import { CONTENT_TYPE } from './specs.js';
import { consumers, fetchContract, isMissing, latest, proposals, versionList, versionOfContent } from './registry.js';

const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
export const KINDS = { rest: 'OPENAPI', event: ['JSON', 'PROTOBUF'], graphql: 'GRAPHQL' };
const kindOf = (type) => ({ OPENAPI: 'rest', GRAPHQL: 'graphql' })[type] ?? 'event';
const need = (catalog, id) => catalog.byId.get(id) ?? unknownContract(id, [...catalog.byId.keys()]);
const short = (text, max = 200) => { const line = String(text ?? '').trim().replace(/\s+/g, ' '); return line.length > max ? `${line.slice(0, max)}…` : line; };

const restItems = (doc) => Object.entries(doc.paths).flatMap(([path, item]) => METHODS.filter((m) => item[m]).map((m) => ({
  name: item[m].operationId, address: `${m.toUpperCase()} ${path}`, summary: short(item[m].summary ?? item[m].description),
  ...(item[m]['x-allowed-callers'] && { restricted: true, allowedCallers: item[m]['x-allowed-callers'] }), ...(item[m]['x-draft'] && { notImplemented: true, reviewers: item[m]['x-draft'] }), ...(item[m].deprecated && { deprecated: true }),
})));
const graphqlItems = (content, portal = false, includeRootKind = portal) => {
  const schema = buildSchema(content);
  return (portal ? ['query', 'mutation', 'subscription'] : ['query', 'mutation']).flatMap((kind) => {
    const type = schema.getRootType(kind);
    return Object.values(type?.getFields() ?? {}).map((f) => ({ name: f.name, address: `${type.name}.${f.name}: ${f.type}`, summary: short(f.description), ...(includeRootKind && { rootKind: kind }), ...(f.deprecationReason != null && { deprecated: true }) }));
  });
};
const qualifiedGraphql = (item) => item.address.split(':', 1)[0];
const graphqlIdentity = (item) => `${item.rootKind}.${item.name}`;
function graphqlUsageNames(available) {
  const counts = new Map();
  for (const item of available) counts.set(item.name, (counts.get(item.name) ?? 0) + 1);
  return new Map(available.map((item) => [graphqlIdentity(item), counts.get(item.name) > 1 ? qualifiedGraphql(item) : item.name]));
}
function matchGraphqlField(available, operation) {
  const matches = available.filter((item) => item.name === operation || qualifiedGraphql(item) === operation);
  if (matches.length > 1) fail(`Ambiguous GraphQL field ${shortened(operation)}. Use one of: ${matches.map(qualifiedGraphql).join(', ')}`);
  return matches[0];
}
const graphqlFieldChoices = (available) => [...new Set(available.flatMap((item) => [item.name, qualifiedGraphql(item)]))];

/** 계약 하나가 담은 API, 이벤트, 조회 항목 */
function items(catalog, c, portal = false, includeRootKind = portal) {
  if (c.type === 'OPENAPI') return restItems(catalog.docs.get(c.artifactId));
  if (c.type === 'GRAPHQL') return graphqlItems(c.content, portal, includeRootKind);
  const topic = catalog.topics.get(c.artifactId);
  return [{ name: c.artifactId, address: `topic ${c.artifactId}`, summary: short(topic?.purpose ?? topic?.message?.summary) }];
}

const shapeOf = (catalog, c, item) => {
  if (c.type === 'OPENAPI') { const [method, path] = item.address.split(' '); return restShape(catalog.docs.get(c.artifactId), path, method.toLowerCase()); }
  return c.type === 'GRAPHQL' ? graphqlShape(c, item.name, item.rootKind) : eventShape(c);
};

/** 호출할 서비스가 이 항목을 지금 쓸 수 있는지, 이미 쓰는지 */
function standing(catalog, caller, c, item, rootKind) {
  if (!caller) return {};
  const project = catalog.local(caller);
  if (c.type === 'OPENAPI') {
    const doc = catalog.docs.get(c.artifactId), [method, path] = item.address.split(' '), op = doc.paths[path][method.toLowerCase()];
    // 권한을 받아도 브라우저에서 부를 수 없으므로 BFF가 먼저다. show와 add도 같은 순서로 판정한다.
    // 이 저장소에 caller의 ojak.yaml이 없으면 브라우저 앱인지 알 수 없으므로 ok라고 하지 않는다.
    const access = project && serverOnly(doc, project, [item.name]).length ? 'needs-bff' : c.owner !== caller && restricted(op, caller) ? 'needs-permission' : project || c.owner === caller ? 'ok' : undefined;
    return { ...(access && { access }), ...(project?.apis.some((a) => a.id === c.artifactId && a.operations.includes(item.name)) && { used: true }) };
  }
  if (c.type === 'GRAPHQL') {
    if (!project?.queries.some((q) => q.id === c.artifactId)) return {};
    return selections(c.content, useOf(catalog, project, c.artifactId).queries, true).has(graphqlIdentity({ ...item, rootKind })) ? { used: true } : {};
  }
  return project?.consumes?.includes(c.artifactId) ? { used: true } : {};
}

/** 낱말 묶음마다 이름, 주소, 요약에 있으면 3점, 필드와 설명에만 있으면 1점 */
const scoreOf = (x, words) => words.reduce((sum, w) => sum + closeness(x, w), 0);
const keyOf = (item) => (item.id === item.name ? item.id : `${item.id} ${item.name}`);

/** 발행하는 서비스가 스펙에서 지운 이벤트. 스키마는 레지스트리에 남아 배포된 코드의 영향을 확인할 때 쓰지만, 새로 받을 수는 없다. */
const unpublished = (catalog, c) => kindOf(c.type) === 'event' && !catalog.topics.get(c.artifactId)?.owner;

/** 검색할 API, 이벤트, 조회 항목. 포털의 검색 색인도 이 목록으로 만든다. */
export const entries = (catalog, { kind, owner, portal = false } = {}) => catalog.contracts.filter((c) => c.type !== 'ASYNCAPI' && !unpublished(catalog, c) && (!kind || kindOf(c.type) === kind) && (!owner || c.owner === owner)).flatMap((c) => items(catalog, c, portal, true).map((item) => {
  let text, shaped;
  const shape = () => (shaped ??= shapeOf(catalog, c, item)), body = () => (text ??= `${[...shape().fields, ...shape().request].flat().join(' ').toLowerCase()} ${shape().text}`);
  const { rootKind, ...visible } = item;
  return entry({ id: c.artifactId, kind: kindOf(c.type), owner: c.owner, ...(portal ? item : visible) }, body, { shape, c, rootKind });
}));

/**
 * query는 낱말이 모두 든 항목을, any는 낱말 묶음마다 하나라도 든 항목을 찾는다. outline은 전체를 준다.
 * any와 outline의 결과에는 응답 필드를 넣고, 같은 항목의 내용은 한 번만 적는다.
 */
export function search(catalog, { query = '', any, kind, owner, caller, limit, offset = 0, outline = false } = {}) {
  if ([query.trim(), any?.length, outline].filter(Boolean).length > 1) fail('Use only one of query, any and outline');
  const owners = [...new Set(catalog.contracts.map((c) => c.owner))].filter(Boolean).sort();
  if (owner && !owners.includes(owner)) unknownOwner(owner, owners);
  const all = entries(catalog, { kind, owner });
  const row = (x, words, fields) => {
    const { inputs, leaves, fields: response, request, truncated } = x.shape();
    const matched = matchedFields([...response, ...request], words);
    return { ...x.item, ...(inputs.length && { inputs }), ...(matched.length && { matched }), ...(fields && leaves.length && { fields: leaves }), ...(truncated && { truncated }), ...standing(catalog, caller, x.c, x.item, x.rootKind) };
  };
  if (outline) {
    // 전체를 훑는 목록이라 이름과 요약만 계약마다 묶는다. 필드는 찾은 뒤 any나 get_contract로 읽는다.
    const list = all.toSorted((a, b) => keyOf(a.item).localeCompare(keyOf(b.item))).slice(offset, limit ? offset + limit : undefined);
    const contracts = new Map();
    for (const x of list) {
      const { id, kind, owner, name, summary } = x.item, { access, used } = standing(catalog, caller, x.c, x.item, x.rootKind);
      const tags = [access && access !== 'ok' && access, used && 'already used', x.item.notImplemented && 'not implemented', x.item.deprecated && 'deprecated'].filter(Boolean);
      const found = contracts.get(id) ?? contracts.set(id, { id, kind, owner, operations: [] }).get(id);
      found.operations.push(`${name}: ${summary}${tags.length ? ` [${tags.join(', ')}]` : ''}`);
    }
    return { total: all.length, contracts: [...contracts.values()], results: [] };
  }
  if (any?.length) {
    // 점수가 같으면 caller가 지금 부를 수 있는 것이 먼저고, 곧 없어질 것은 나중이다.
    const last = (x) => Number(Boolean(x.item.deprecated));
    const state = new Map(), blocked = (x) => state.get(x) ?? state.set(x, Number(/^needs/.test(standing(catalog, caller, x.c, x.item, x.rootKind).access))).get(x);
    const seen = new Map(), matchedAnywhere = new Set();
    const groups = any.map((terms) => {
      const words = terms.map((w) => w.trim().toLowerCase()).filter(Boolean);
      if (!words.length) fail('Each group of any needs at least one word');
      const ranked = all.map((x) => ({ x, score: scoreOf(x, words) })).filter((r) => r.score).sort((a, b) => b.score - a.score || blocked(a.x) - blocked(b.x) || last(a.x) - last(b.x) || keyOf(a.x.item).localeCompare(keyOf(b.x.item)));
      ranked.forEach((r) => matchedAnywhere.add(r.x));
      const top = ranked.slice(offset, offset + (limit ?? 8));
      top.forEach(({ x }) => seen.set(x, [...(seen.get(x) ?? []), ...words.flatMap((w) => w.split(/\s+/))]));
      return { terms, total: ranked.length, more: Math.max(0, ranked.length - offset - top.length), candidates: top.map(({ x }) => keyOf(x.item)) };
    });
    return { total: matchedAnywhere.size, groups, results: [...seen].map(([x, words]) => row(x, words, true)) };
  }
  const { used, found, partial } = matching(all, query, about().synonyms);
  return { total: found.length, ...(partial && { partial }), results: found.slice(offset, offset + (limit ?? 20)).map((x) => row(x, used, false)) };
}

/** 등록된 버전 하나를 읽는다. */
const versionOf = (id, version) => fetchContract(id, version).catch(async (e) => {
  if (!isMissing(e)) throw e;
  // 넣을 수 있는 값을 알 수 있게 최근 버전을 함께 적는다.
  const known = await versionList(id).then((list) => list.slice(0, 10).map((v) => v.version), () => []);
  return fail(`${id} has no version ${version}${known.length ? `. Available versions: ${known.join(', ')}` : ''}`, undefined, 'NOT_FOUND');
});

/**
 * operation을 적으면 그 API에 필요한 부분만, 적지 않으면 목록만 준다. 이벤트는 항상 전체 스키마를 준다.
 * open은 전체 계약을 읽는 함수다. 등록된 REST와 GraphQL 계약은 그 계약만 읽고, 이벤트는 구독 서비스를 찾느라 전체를 읽는다.
 */
export async function show(open, { id, operation, version, caller, fields }) {
  if (fields && !caller) fail('Give caller together with fields');
  const found = await read(open, { id, operation, version });
  if (!caller) return found;
  const catalog = await open(), at = found.version === 'not published' ? undefined : found.version;
  const c = at ? { ...(await versionOf(id, at)), owner: found.owner } : need(catalog, id);
  const docs = c.type === 'OPENAPI' ? new Map([...catalog.docs, [id, parse(c.content)]]) : catalog.docs;
  if (!operation && (c.type === 'OPENAPI' || c.type === 'GRAPHQL')) return found;
  return { ...found, next: nextStep({ ...catalog, docs }, c, { operation, caller, fields, version: at }) };
}

async function read(open, { id, operation, version }) {
  const at = version ?? await latest(id) ?? undefined;
  const known = async (names) => {
    if (names.includes(operation)) return;
    // 이 저장소의 스펙에 더하고 아직 등록하지 않은 API인지는 이름을 찾지 못했을 때만 본다.
    const catalog = !version && await open(), draft = catalog?.own?.find((x) => x.artifactId === id);
    if (draft && items(catalog, draft).some((i) => i.name === operation)) fail(`${operation} of ${id} is in specs/${draft.file} but not published yet. Read it in that file.`, undefined, 'NOT_FOUND');
    unknownApi(id, operation, names);
  };
  const c = at ? await versionOf(id, at) : need(await open(), id);
  const base = { id, kind: kindOf(c.type), owner: c.owner, version: at ? String(at) : 'not published', proposal: String(at ?? '').startsWith('proposal-') };
  if (c.type === 'OPENAPI') {
    const doc = parse(c.content);
    if (!operation) return { ...base, operations: restItems(doc) };
    await known(restItems(doc).map((o) => o.name));
    return { ...base, operations: restItems(doc).filter((o) => o.name === operation), format: 'openapi', content: stringify(subset(doc, [operation]), { aliasDuplicateObjects: false, lineWidth: 0 }) };
  }
  if (c.type === 'GRAPHQL') {
    const available = graphqlItems(c.content);
    if (!operation) return { ...base, operations: available };
    const match = matchGraphqlField(available, operation);
    if (!match) await known(graphqlFieldChoices(available));
    const [rootName] = qualifiedGraphql(match).split('.');
    return { ...base, operations: [match], format: 'graphql', content: graphqlPart(c.content, rootName, match.name) };
  }
  // 검색 결과는 이벤트의 이름을 ID로 적으므로 같은 값은 받는다.
  if (operation && operation !== id) fail(`${id} is an event contract and has no operation ${shortened(operation)}. Leave out the operation`);
  const topic = (await open()).topics.get(id);
  return { ...base, operations: [], publisher: topic?.owner, subscribers: topic?.subscribers ?? [], format: { PROTOBUF: 'protobuf', ASYNCAPI: 'asyncapi' }[c.type] ?? 'json-schema', content: c.content };
}

function graphqlPart(content, rootName, name) {
  const schema = buildSchema(content), root = schema.getType(rootName), field = root.getFields()[name];
  const reached = new Map(), named = (t) => { while (t.ofType) t = t.ofType; return t; };
  const walk = (type) => {
    const t = named(type);
    if (reached.has(t.name) || !t.astNode) return;
    reached.set(t.name, content.slice(t.astNode.loc.start, t.astNode.loc.end));
    for (const f of t.getFields ? Object.values(t.getFields()) : []) { walk(f.type); (f.args ?? []).forEach((a) => walk(a.type)); }
    for (const x of [...(t.getTypes?.() ?? []), ...(isObjectType(t) ? t.getInterfaces() : []), ...(t.astNode.kind === 'InterfaceTypeDefinition' ? schema.getPossibleTypes(t) : [])]) walk(x);
  };
  walk(field.type); field.args.forEach((a) => walk(a.type));
  return [`type ${root.name} {\n  ${content.slice(field.astNode.loc.start, field.astNode.loc.end)}\n}`, ...reached.values()].join('\n\n');
}

/** 배포한 코드가 쓰는 필드. 목록이나 all이고, 선언하지 않았으면 비어 있다. */
const used = (record, id, api) => (api ? (api.fields && Object.keys(api.fields).length ? api.fields : undefined) : record.uses?.events?.[id]);

/** 적은 필드 가운데 하나라도 읽는 서비스만 남긴다. 필드를 모두 쓴다고 적었거나 적지 않은 서비스는 실제로 읽는지 알 수 없다. */
function readersOf(c, operation, fields, users, graphqlItem) {
  if (kindOf(c.type) !== 'event' && !operation) fail('Give the operation together with fields');
  const { leaves: known, truncated } = c.type === 'GRAPHQL' ? graphqlShape(c, graphqlItem.name, graphqlItem.rootKind) : { leaves: leaves((c.type === 'OPENAPI' ? responseSchema(c, operation) : eventSchema(c)) ?? {}) };
  for (const field of fields) if (!truncated && !known.some((path) => under(path, field))) fail(`This field is not in the spec: ${shortened(field)}.${fieldHint(field, known)} Available fields: ${known.join(', ')}`, undefined, 'NOT_FOUND', c.artifactId);
  const reads = ({ fields: declared }) => { const list = kindOf(c.type) === 'event' ? declared : declared?.[operation]; return !Array.isArray(list) ? 'unknown' : list.some((f) => fields.some((field) => under(f, field) || under(field, f))) ? 'yes' : 'no'; };
  const all = users.map((u) => ({ ...u, reads: reads(u) }));
  return { users: all.filter((u) => u.reads !== 'no'), notReading: [...new Set(all.filter((u) => u.reads === 'no').map((u) => u.service))] };
}

/** 한 서비스의 두 배포 가운데 하나라도 읽는 필드. 하나가 all이거나 적지 않았으면 그것을 따른다. API마다 적은 목록은 API마다 합친다. */
function eitherFields(a, b, before = [], after = []) {
  if (!a || !b) return undefined;
  if (a === 'all' || b === 'all') return 'all';
  if (Array.isArray(a)) return [...new Set([...a, ...b])];
  const both = Object.keys({ ...a, ...b }).map((api) => [api, !before.includes(api) ? b[api] : !after.includes(api) ? a[api] : eitherFields(a[api], b[api])]);
  return Object.fromEntries(both.filter(([, list]) => list));
}

/** 배포한 쿼리가 부르는 조회와 고른 필드. REST의 선언과 같은 모양이다. */
function queried(c, use, names) {
  if (!use?.files?.length) return undefined;
  const found = new Map([...selections(c.content, use.files, true)].map(([key, fields]) => [names.get(key) ?? key, fields]));
  return { operations: [...found.keys()], fields: Object.fromEntries(found) };
}

/** 배포 기록과 구독 선언에서 이 계약을 쓰는 서비스를 찾는다. fields를 주면 그 응답 필드나 이벤트 필드를 하나라도 읽는 서비스만 찾는다. */
export async function users(catalog, { id, operation, fields, env = PRODUCTION }) {
  const c = need(catalog, id), found = new Map();
  const available = c.type === 'GRAPHQL' ? graphqlItems(c.content, true) : undefined;
  const names = available && graphqlUsageNames(available);
  const graphqlItem = available && operation ? matchGraphqlField(available, operation) : undefined;
  if (available && operation) {
    if (!graphqlItem) unknownApi(id, operation, graphqlFieldChoices(available));
    operation = names.get(graphqlIdentity(graphqlItem));
  }
  for (const r of [...(await deployed(env)).values()].flat()) {
    if (!r.consumes[id]) continue;
    const api = c.type === 'GRAPHQL' ? queried(c, r.uses?.queries?.find((q) => q.id === id), names) : r.uses?.apis.find((a) => a.id === id);
    if (operation && api && !api.operations.includes(operation)) continue;
    // 같은 서비스라도 계약 버전이 다르면 따로 보여 준다.
    const key = `${r.service} ${r.consumes[id]}`, same = found.get(key);
    if (same) {
      same.revisions.push(r.revision);
      same.fields = eitherFields(same.fields, used(r, id, api), same.operations, api?.operations);
      if (api) same.operations = [...new Set([...(same.operations ?? []), ...api.operations])];
      continue;
    }
    found.set(key, { service: r.service, revisions: [r.revision], deployedVersion: r.consumes[id], ...(api && { operations: api.operations }), ...(used(r, id, api) && { fields: used(r, id, api) }) });
  }
  if (kindOf(c.type) === 'event') for (const s of catalog.topics.get(id)?.subscribers ?? []) {
    const known = [...found.values()].filter((u) => u.service === s.service);
    if (known.length) known.forEach((u) => { u.purpose = s.purpose; }); else found.set(s.service, { service: s.service, purpose: s.purpose });
  }
  // 스펙에서 이미 지웠어도 배포된 서비스가 쓰고 있으면 보여 준다.
  if (!available && operation && !(c.type === 'OPENAPI' && found.size) && !items(catalog, c).some((i) => i.name === operation)) unknownApi(id, operation, items(catalog, c).map((i) => i.name));
  const asked = operation && c.type === 'OPENAPI' ? Object.values(catalog.docs.get(id).paths).flatMap((methods) => Object.values(methods)).find((op) => op?.operationId === operation) : undefined;
  const allowed = c.type !== 'OPENAPI' ? [] : operation ? [...(asked?.['x-allowed-callers'] ?? [])].sort() : consumers(c, catalog.contracts);
  const all = [...found.values()].sort((a, b) => a.service.localeCompare(b.service)).map(({ service, ...rest }) => { const team = owningTeam(catalog, service, policy.approval.services); return { service, ...(team && { team }), ...rest }; });
  return { id, env, owner: c.owner, ...(fields?.length ? readersOf(c, operation, fields, all, graphqlItem) : { users: all }), allowedCallers: allowed };
}

/** from으로 만든 코드가 to를 배포한 서비스와 통신할 때 생기는 문제를 찾는다. */
export async function compareVersions(catalog, { id, from, to, caller }) {
  // 버전을 적지 않으면 이 서비스의 코드를 만든 버전부터 견준다.
  if (from === undefined) {
    if (!caller) fail('Give from, the version to compare with, or caller, the service whose generated code to start from');
    from = (catalog.local(caller) ?? unknownService(caller, catalog.projects.map((p) => p.name))).lock?.contracts?.[id]?.version ?? fail(`${caller} has no code generated from ${id}. Give the version to compare with. To see the versions: ojak show ${id} --versions`, undefined, 'NOT_FOUND');
  }
  const draft = /^proposal-(.+)\.\d+$/.exec(from)?.[1], review = draft && (await listProposals()).find((p) => p.name === draft && p.id === id);
  // 제안에만 있는 계약은 카탈로그에 없다. 검토 중인 제안은 그 제안의 가장 새로운 버전과 견준다.
  const c = catalog.byId.get(id) ?? (review ? await versionOf(id, from) : need(catalog, id)), target = to ?? (review?.status === 'reviewing' ? review.version : await latest(id)) ?? fail(`There is no published version: ${id}`, undefined, 'NOT_FOUND');
  // GraphQL은 쿼리마다 깨짐이 달라 구조는 견주지 않는다. 서비스를 주면 그 쿼리가 고른 필드의 뜻만 본다.
  if (c.type === 'GRAPHQL' && !caller) fail('GraphQL versions are not compared because the result differs by query. Give the caller to see meaning changes, or while you are changing the spec, use ojak impact or check_draft');
  if (c.type === 'ASYNCAPI') fail('AsyncAPI documents are not compared. Give the topic name of an event, such as commerce.order.confirmed.v1');
  const [before, after] = await Promise.all([versionOf(id, from), versionOf(id, target)]);
  const problems = c.type === 'GRAPHQL' ? [] : c.type === 'OPENAPI' ? apiChanges(after, before) : pairProblems(after, before);
  let use;
  if (caller) {
    const project = catalog.local(caller) ?? unknownService(caller, catalog.projects.map((p) => p.name));
    if (!usedContracts(project).includes(id)) fail(`${caller} does not use ${id}`);
    use = useOf(catalog, project, id);
  }
  // 그 사이에 여러 번 바뀌었어도 쓰는 버전의 글과 마지막 글만 견준다.
  const meaning = meaningChanges({ ...after, type: c.type, artifactId: id }, before, use);
  return { id, from: String(from), to: String(target), safe: !blocking(problems), problems, ...(meaning?.length && { meaningChanges: meaning }), ...(!meaning && { meaningUnchecked: true }) };
}

export const versions = versionList;

/** 저장소에 넣기 전의 초안을 등록된 계약과 배포 기록에 비춰 본다. 어디에도 저장하지 않는다. */
/** 형식이 아닌 본문은 뒤에서 알아볼 수 없는 오류가 되므로 먼저 알린다. 문법 오류는 파서의 메시지를 그대로 둔다. */
/** 초안을 읽다가 나는 문법, 참조, 깊이 오류. 다른 오류는 ojak의 결함일 수 있으므로 그대로 둔다. */
const UNREADABLE = ['YAMLParseError', 'SyntaxError', 'GraphQLError', 'ReferenceError', 'RangeError', 'Error'];
function unreadable(e) {
  if (e.expected || e.status || e.cause || !UNREADABLE.includes(e.name)) throw e;
  return fail(`Cannot read the draft: ${e.message.split('\n')[0].slice(0, 300)}`);
}
const readable = (read) => { try { return read(); } catch (e) { return unreadable(e); } };

const isObject = (v) => v !== null && typeof v === 'object';

function requireShape(type, content) {
  if (type === 'JSON' && ![readable(() => JSON.parse(content))].every((v) => isObject(v) && !Array.isArray(v))) fail('This is not a JSON Schema document. Send the whole content of the contract');
  if (type !== 'OPENAPI' && type !== 'ASYNCAPI') return;
  const doc = readable(() => parse(content)), object = isObject;
  if (type === 'OPENAPI' && !(object(doc) && object(doc.paths))) fail('This is not an OpenAPI document or it has no paths. Send the whole content of the contract');
  if (type === 'ASYNCAPI' && !(object(doc) && doc.asyncapi)) fail('This is not an AsyncAPI document. Send the whole content of the contract');
}

/** 등록되지 않은 ID는 새 계약이다. 종류는 ID의 접미사와 본문으로 정한다. */
function newContract(catalog, id, content) {
  if (!/^[a-z0-9][a-z0-9.-]{0,120}$/i.test(id)) fail(`Not a contract ID: ${id}`);
  const api = /^(.+)-(openapi|asyncapi|graphql)$/.exec(id), event = /^[a-z0-9-]+\.([a-z0-9-]+)\..+\.v\d+$/.exec(id);
  if (!api && !event) unknownContract(id, [...catalog.byId.keys()], 'To check a new contract, give an ID such as <service>-openapi or commerce.<service>.<name>.v1.');
  const type = api ? api[2].toUpperCase() : content.trimStart().startsWith('{') ? 'JSON' : 'PROTOBUF', owner = api ? api[1] : event[1];
  const file = api ? `${api[2]}/${owner}.${api[2] === 'graphql' ? 'graphql' : 'yaml'}` : type === 'JSON' ? `json-schema/${id}.schema.json` : `proto/${id}.proto`;
  return { artifactId: id, type, owner, file, content, contentType: CONTENT_TYPE[type] };
}

export async function checkDraft(catalog, { id, content, env = PRODUCTION }) {
  const current = catalog.byId.get(id) ?? newContract(catalog, id, content);
  // source는 고치기 전의 원문이므로 지운다. 남기면 위반의 줄 번호가 다른 글에서 나온다.
  requireShape(current.type, content);
  const merged = current.type === 'OPENAPI' && current.content ? carryExtensions(current.content, content) : content;
  const draft = { ...current, content: merged, source: undefined, doc: undefined };
  const contracts = catalog.byId.has(id) ? catalog.contracts.map((c) => (c.artifactId === id ? draft : c)) : [...catalog.contracts, draft];
  // 레지스트리는 $ref나 인증 방식의 이름이 틀린 스펙에 5xx로 답한다. 보내기 전에 고칠 곳을 찾고, 줄 번호는 받은 글에서 센다.
  requireReadable([{ ...draft, content }]);
  const byId = new Map(contracts.map((c) => [c.artifactId, c])), docs = ['OPENAPI', 'ASYNCAPI'].includes(draft.type) ? new Map(catalog.docs).set(id, parse(merged)) : catalog.docs;
  // 이벤트 초안은 토픽의 설정과 구독 관계를 바꾸므로 다시 모은다.
  const topics = draft.type === 'OPENAPI' || draft.type === 'GRAPHQL' ? catalog.topics : readable(() => topicsOf(contracts, docs, byId));
  const next = { ...catalog, draft: true, contracts, own: [draft], byId, docs, topics };
  const result = report(await impact(next, env).catch(unreadable), env);
  // CI의 ojak lint가 거절할 초안은 여기서도 거절한다.
  const { lint } = await import('./lint.js');
  const violations = (await lint(next, id).catch(unreadable)).map(({ rule, line, message }) => ({ rule, line, message }));
  if (!violations.length) return result;
  if (!result.contracts.length) result.contracts.push({ id, owner: draft.owner, isNew: false, users: [] });
  result.contracts[0].ruleViolations = violations;
  return { ...result, safe: false };
}

export const report = (changed, env) => ({
  env, safe: !changed.some((c) => c.violation || c.users.some((u) => blocking(u.problems))),
  contracts: changed.map((c) => ({ id: c.id, owner: c.owner, isNew: c.isNew, ...(c.violation && { registryViolations: [c.violation.reason, ...c.violation.causes].map(String) }), ...(whenRefused(c) && { whenRefused: whenRefused(c) }), ...(c.breaks && { problems: c.breaks }), ...(c.removed && { removed: true }), ...(c.types && { typeChanges: c.types }), ...(c.meaningChanges && { meaningChanges: c.meaningChanges }), ...(c.meaningUnchecked && { meaningUnchecked: true }), users: c.users.map((u) => ({ service: u.name, ...(u.team && { team: u.team }), ...(u.meaningChanges && { meaningChanges: u.meaningChanges }), ...(u.revision && { revision: u.revision }), ...(u.fields && { unsure: u.fields }), ...(u.deployed && { deployedVersion: u.deployed }), breaks: blocking(u.problems), problems: u.problems, ...(u.later && { problemsWhenDeployed: u.later }) })) })),
});

/** 배포해도 되는지의 답. 계약마다 상대 서비스와 할 일을 적는다. */
export function deployReport(results, service, env) {
  const gate = deployGate(env);
  const blocked = results.filter((r) => blocking(r.problems));
  const safe = blocked.length === 0;
  let verdict = results.length ? 'COMPATIBLE' : 'NO_COMPARISONS';
  if (!safe) verdict = blocked.some((r) => !r.missingDeployment) ? 'INCOMPATIBLE' : 'UNKNOWN';
  return {
    service, env, safe, verdict, allowed: safe || gate === 'report', checked: results.length,
    contracts: results.filter((r) => r.problems.length).map((r) => ({ id: r.contract, service: r.other, ...(r.advice && { advice: r.advice }), problems: r.problems })),
  };
}

export async function listProposals() {
  return Promise.all((await proposals()).map(async (p) => {
    // 병합된 뒤에 계약이 더 바뀌었어도 병합된 제안이다.
    const merged = await versionOfContent(await fetchContract(p.id, p.version));
    return { name: p.proposal, id: p.id, version: p.version, revision: p.revision, status: merged ? 'merged' : 'reviewing', ...(merged && { mergedVersion: String(merged) }), ...(p.url && { reviewUrl: p.url }) };
  }));
}

/** 이름이 붙은 제안에서 이 계약의 가장 새로운 버전 */
export async function proposedVersion(id, name) {
  const all = await listProposals(), found = all.find((p) => p.name === name && p.id === id);
  if (found) return found.version;
  const here = all.filter((p) => p.name === name).map((p) => p.id), names = [...new Set(all.map((p) => p.name))];
  return fail(here.length ? `The proposal ${name} does not change ${id}. It changes: ${here.join(', ')}` : `There is no proposal ${name}.${names.length ? ` Proposals: ${names.join(', ')}` : ''}`, undefined, 'NOT_FOUND');
}

/** 찾지 못한 계약이나 API가 검토 중인 제안에 있을 수 있으면 읽고 쓰는 방법을 알린다. 제안은 실패했을 때만 읽고, 읽지 못하면 원래 오류만 보인다. */
export async function proposalHint({ kind, contract }, mcp) {
  if (kind !== 'NOT_FOUND' || !contract) return undefined;
  const found = (await listProposals().catch(() => [])).filter((p) => p.id === contract && p.status === 'reviewing'), short = contract.replace(/-openapi$/, '-api');
  if (!found.length) return undefined;
  return found.map((p) => (mcp ? `The proposal ${p.name} in review changes ${contract}. Read it with get_contract and version ${p.version}, and give proposal ${p.name} to add_api.`
    : `The proposal ${p.name} in review changes ${short}. Read it with ojak show ${short} --proposal ${p.name}${contract === short ? '' : `, and generate code with ojak add ${short} --proposal ${p.name}`}.`)).join('\n');
}

/** 모의 서버의 주소로 요청을 만들어 보낸다. 실제 서비스는 부르지 않는다. */
/** JSON이 아니면 글자 그대로 */
const jsonOr = (text) => { try { return JSON.parse(text); } catch { return text; } };

/** params의 값을 스펙에 적힌 자리(path, query, header)에 나눠 담는다. 스펙에 없는 이름과 빠진 필수 값은 보내기 전에 알린다. */
function mockRequest(doc, method, path, params) {
  const pathItem = doc.paths[path], resolve = (p) => target(p, doc), keyOf = (p) => `${p.in} ${p.name}`;
  const declared = new Map([...(pathItem.parameters ?? []), ...(pathItem[method.toLowerCase()].parameters ?? [])].map(resolve).map((p) => [keyOf(p), p]));
  // 인증 값은 ojak이 넣거나 받지 않는다.
  const all = [...declared.values()].filter((p) => !['authorization', 'x-service-key'].includes(p.name.toLowerCase()) && p.in !== 'cookie');
  const supported = new Set(all.map(keyOf));
  const names = all.map((p) => p.name);
  const collides = (name) => names.filter((n) => n === name).length > 1;
  const located = Object.values(params).some((v) => typeof v !== 'string');
  const label = (p) => located || collides(p.name) ? keyOf(p) : p.name;
  const available = all.map(label);
  const bindings = new Map();
  const unknown = [];
  const grouped = (parameters, value) => Object.fromEntries(['path', 'query', 'header']
    .map((place) => [place, Object.fromEntries(parameters.filter((p) => p.in === place).map((p) => [p.name, value(p)]))])
    .filter(([, values]) => Object.keys(values).length));
  // Nested location maps are an alternative to the existing bare names.
  if (located) {
    for (const [place, values] of Object.entries(params)) {
      if (!['path', 'query', 'header'].includes(place) || !values || typeof values !== 'object' || Array.isArray(values)) {
        fail('Use either bare string values or path, query and header maps of string values');
      }
      for (const [name, value] of Object.entries(values)) {
        const key = keyOf({ in: place, name });
        if (!supported.has(key)) unknown.push(key);
        else if (typeof value !== 'string') fail(`The parameter ${shortened(key)} needs a string value`);
        else bindings.set(key, value);
      }
    }
  } else {
    for (const [name, value] of Object.entries(params)) {
      const matching = all.filter((p) => p.name === name);
      if (matching.length > 1) fail(`Ambiguous parameter ${shortened(name)} in ${matching.map((p) => p.in).join(', ')}. Group params by location, for example ${JSON.stringify(grouped(matching, () => 'example'))}`);
      if (!matching.length) unknown.push(name);
      else bindings.set(keyOf(matching[0]), value);
    }
  }
  if (unknown.length) fail(`This parameter is not in the spec: ${unknown.map(shortened).join(', ')}.${available.length ? ` Available parameters: ${available.join(', ')}` : ' This API takes no parameters'}`);
  const missing = all.filter((p) => (p.required || p.in === 'path') && !bindings.has(keyOf(p)));
  if (missing.length) {
    const examples = new Map(withExamples(doc, policy.contractTest.values).paths[path][method.toLowerCase()].parameters.map((p) => [keyOf(p), String(Object.values(p.examples ?? {})[0]?.value ?? '')]));
    const useLocations = located || missing.some((p) => collides(p.name));
    const sample = (p) => examples.get(keyOf(p)) ?? '';
    const samples = useLocations ? grouped(missing, sample) : Object.fromEntries(missing.map((p) => [p.name, sample(p)]));
    fail(`params needs a value for ${missing.map(label).join(', ')}. The mock server gives the same answer for any value, such as ${JSON.stringify(samples)}`);
  }
  const url = new URL(mockUrl(doc) + path.replace(/\{([^}]+)\}/g, (_, k) => {
    const value = bindings.get(keyOf({ in: 'path', name: k }));
    return ['.', '..'].includes(value) ? fail(`${k} cannot be . or ..`) : encodeURIComponent(value);
  }));
  const headers = {};
  for (const p of all) {
    if (!bindings.has(keyOf(p))) continue;
    const value = bindings.get(keyOf(p));
    if (p.in === 'query') url.searchParams.set(p.name, value);
    if (p.in === 'header') headers[p.name] = /^[\t\x20-\x7e\x80-\xff]*$/.test(value) ? value : fail(`The header ${p.name} takes printable ASCII characters only`);
  }
  return { url, headers };
}

export async function callMock(catalog, { id, operation, params = {}, body, proposal, status }) {
  if (need(catalog, id).type !== 'OPENAPI') fail(`Mock calls work for REST APIs only.${catalog.topics.has(id) ? ` To try code that receives ${id}, run ojak send-event ${id} in a terminal` : ''}`);
  if (proposal && !catalog.proposed?.has(id)) fail(`The proposal ${proposal} does not change ${id}. See list_proposals`);
  // 제안의 모의 서버는 버전 뒤에 제안 이름을 붙인 주소에 있다. ojak mock --proposal과 같은 규칙이다.
  const spec = catalog.docs.get(id), doc = proposal ? { ...spec, info: { ...spec.info, version: `${spec.info.version}-${proposal}` } } : spec, item = restItems(doc).find((o) => o.name === operation) ?? unknownApi(id, operation, restItems(doc).map((o) => o.name));
  const [method, path] = item.address.split(' ');
  if (body !== undefined && ['GET', 'HEAD'].includes(method)) fail(`${operation} is a ${method} request and takes no body. Leave out body`);
  const { url, headers } = mockRequest(doc, method, path, params), op = doc.paths[path][method.toLowerCase()];
  if (status !== undefined) {
    const codes = Object.keys(op.responses ?? {});
    if (!codes.some((c) => [String(status), `${String(status)[0]}xx`, 'default'].includes(c.toLowerCase()))) fail(`The spec of ${operation} has no ${status} response. Responses in the spec: ${codes.join(', ')}`);
    headers.prefer = `code=${status}`;
  }
  const wrong = (await import('./contracts/requestbody.js')).bodyProblems(doc, op, body);
  if (wrong.length) {
    const sample = op.requestBody && Object.values(withExamples(doc).paths[path][method.toLowerCase()].requestBody.content)[0]?.examples?.default?.value;
    fail(`body differs from the spec: ${wrong.slice(0, 10).join('; ')}${sample === undefined ? '' : `. A body with the examples in the spec: ${JSON.stringify(sample).slice(0, 2000)}`}`);
  }
  const response = await request('mock server', url, { method, headers: { ...headers, ...(body !== undefined && { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const { text } = response;
  const applied = response.headers.get('preference-applied');
  if (response.status === 404 && !applied) fail(`The mock server does not have this API: ${url}. CI registers it with ojak mock${proposal ? ` --proposal ${proposal} from the proposal branch` : ' after a merge'}`);
  if (status !== undefined && !applied) fail(`The mock server answered ${response.status} instead of ${status}. It is older than this ojak and cannot choose a response. Leave out status, or ask the ojak owners to update the mock server`);
  return { request: `${method} ${url}`, status: response.status, body: response.headers.get('content-type')?.includes('json') ? jsonOr(text) : text };
}
