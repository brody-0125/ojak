// 포털이 그리고 포털 API가 답할 데이터를 만든다. 레지스트리와 platform/catalog.yaml에 있는 정보만 쓰므로 언제든 버리고 다시 만들 수 있다.
// 다른 팀이 쓴 글도 그대로 담는다. 화면(portal/src)은 Astro가 이스케이프하는 자리에만 값을 넣는다.
import { readFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { REALM_URL } from './auth.js';
import { owningTeam, teamOf } from './catalog.js';
import { credentialsOf, needsServiceKey } from './credentials.js';
import { eventSchema, parameterSchema, responseSchema } from './compatibility/compat.js';
import { entries } from './explore.js';
import { leaves } from './contracts/fields.js';
import { rootFields, selections } from './contracts/graphql.js';
import { mockUrl, URL_BASE, withExamples } from './mocks.js';
import { effectiveParameters, ignoredHeaderParameter, jsonMedia, pointed } from './contracts/openapi.js';
import { privacyFields, privacyLevel } from './privacy.js';
import { serverUrl } from './specs.js';
import { fillAsyncapi } from './events/topicmodel.js';

const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const SPECS = { openapi: ['REST API', 'yaml'], asyncapi: ['Events', 'yaml'], graphql: ['GraphQL', 'graphql'] };
const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// Keep the numeric API field separate: a compact-only topic can still have retention.ms.
function segmentRetention(config) {
  const policy = config['cleanup.policy'];
  const modes = typeof policy === 'string' ? policy.split(',').map((mode) => mode.replace(/^[\t-\r ]+|[\t-\r ]+$/g, '')) : policy;
  if (!Array.isArray(modes) || !modes.length || modes.some((mode) => mode !== 'delete' && mode !== 'compact')) return undefined;
  if (!modes.includes('delete')) return 'compact-only';
  const value = config['retention.ms'];
  const ms = typeof value === 'string' && /^[\t-\r ]*[+-]?\d+[\t-\r ]*$/.test(value) ? Number(value) : value;
  return Number.isSafeInteger(ms) && ms >= 0 ? ms : undefined;
}

/** 브라우저가 직접 여는 주소. 서버가 부르는 주소와 다를 수 있다. */
export const ADDRESSES = { realmUrl: process.env.PORTAL_REALM_URL ?? REALM_URL, mocks: process.env.PORTAL_MOCK_URL ?? URL_BASE };
const NOTHING = { teams: {}, domains: {}, services: {}, synonyms: [] };

/**
 * versions는 계약마다 새 버전부터 담은 목록, histories는 lib/history.js가 찾은 버전별 변경, proposals는 lib/proposals.js가 읽은 제안이다.
 * approval은 policy.yaml의 승인자다. 팀의 담당자를 따로 적지 않았으면 승인자를 담당자로 보여 준다.
 */
export function portalData(catalog, { versions = new Map(), histories = new Map(), values = {}, approval = {}, about: given = NOTHING, proposals = [], addresses = ADDRESSES } = {}) {
  const about = { ...NOTHING, ...given }, { contactsOf, teamContacts } = contactBook(about, approval);
  const changes = (id, name = '') => { const all = histories.get(id); return all && Object.hasOwn(all, name) ? all[name] : []; };
  const latest = (id) => versions.get(id)?.find((v) => v.state !== 'DISABLED');
  const info = (service) => (catalog.docs.get(`${service}-openapi`) ?? catalog.docs.get(`${service}-asyncapi`))?.info ?? {};
  const team = (name) => owningTeam(catalog, name, approval.services);
  const project = (name) => catalog.projects.find((p) => p.name === name);
  const samples = new Map([...catalog.docs].filter(([id]) => id.endsWith('-openapi')).map(([id, doc]) => [id.slice(0, -8), withExamples(doc, values)]));

  const events = [...catalog.topics.values()].filter((t) => catalog.byId.has(t.address)).map((t) => {
    const contract = catalog.byId.get(t.address), schema = eventSchema(contract);
    return {
      id: t.address, owner: t.owner, team: t.team, purpose: t.purpose, key: t.key, privacy: t.privacy, format: contract.type, version: latest(t.address)?.version ?? null,
      segmentRetention: segmentRetention(t.kafka.config),
      partitions: t.kafka.partitions, days: t.kafka.config['retention.ms'] / 86_400_000, compression: t.kafka.config['compression.type'],
      personal: privacyFields(schema).filter((f) => f.level !== 'none').map((f) => f.path), schema, source: contract.content,
      subscribers: t.subscribers.map((s) => ({ service: s.service, purpose: s.purpose, fields: project(s.service)?.events[t.address] ?? null })),
      fields: leaves(schema), changes: changes(t.address),
    };
  }).sort(byId);

  const apis = [...samples.keys()].flatMap((service) => {
    const doc = catalog.docs.get(`${service}-openapi`);
    return Object.entries(doc.paths).flatMap(([path, item]) => METHODS.filter((m) => item[m]?.operationId).map((method) => {
      const op = item[method], json = (node) => plain(doc, jsonMedia(node?.content)?.[1]?.schema);
      return {
        id: `${service}.${op.operationId}`, service, operation: op.operationId, method: method.toUpperCase(), path, summary: op.summary ?? op.operationId, description: op.description, team: teamOf({ info: doc.info }),
        callers: op['x-allowed-callers'] ?? null, deprecated: Boolean(op.deprecated), draft: Boolean(op['x-draft']), serverOnly: needsServiceKey(doc, op), fields: selectable(catalog.byId.get(`${service}-openapi`), op.operationId), mock: mockProps(samples.get(service), method, path, addresses.mocks),
        parameters: plain(doc, effectiveParameters(doc, item.parameters, op.parameters))
          .filter((p) => !ignoredHeaderParameter(p))
          .map((p) => ({ name: p.name, in: p.in, required: Boolean(p.required), description: p.description, schema: parameterSchema(p) })),
        request: json(plain(doc, op.requestBody)), responses: Object.entries(op.responses).map(([status, r]) => { const response = plain(doc, r); return { status, description: response.description, schema: json(response) }; }),
        users: catalog.projects.flatMap((p) => p.apis.filter((a) => a.service === service && a.operations.includes(op.operationId)).map((a) => ({ service: p.name, fields: a.fields[op.operationId] ?? null }))),
        changes: changes(`${service}-openapi`, op.operationId),
      };
    }));
  }).map((a) => ({ ...a, personal: [a.request, ...a.responses.map((r) => r.schema)].some((schema) => privacyLevel(schema) !== 'none') })).sort(byId);

  // GraphQL은 스펙에 호출하는 서비스를 적는 곳이 없어, 서비스마다 가진 쿼리 파일에서 찾는다.
  const graphql = catalog.contracts.filter((c) => c.type === 'GRAPHQL').flatMap((c) => {
    const users = catalog.projects.map((p) => ({ service: p.name, uses: selections(c.content, queriesOf(catalog, p, c.artifactId), true) }));
    const roots = rootFields(c.content), byName = Map.groupBy(roots, (f) => f.name);
    return roots.map(({ name, ...f }) => {
      const key = `${f.type}.${name}`, operationId = byName.get(name).length > 1 ? key : name;
      return {
        id: `${c.owner}.${operationId}`, service: c.owner, operation: name, ...f, team: teamOf({ info: info(c.owner) }),
        users: users.filter((u) => u.uses.has(key)).map((u) => ({ service: u.service, fields: u.uses.get(key) })),
      };
    });
  }).sort(byId);

  const services = catalog.projects.map((p) => ({
    id: p.name, title: info(p.name).title ?? `${p.name} project`, team: team(p.name), language: p.language, recorded: p.recorded !== false,
    calls: p.apis.flatMap((a) => a.operations.map((id) => `${a.service}.${id}`)), test: contractTest(catalog.docs.get(`${p.name}-openapi`), samples.get(p.name), latest(`${p.name}-openapi`), addresses), offers: p.provides.length + p.produces.length > 0,
    domain: about.services[p.name]?.domain ?? null, description: about.services[p.name]?.description ?? null, links: about.services[p.name]?.links ?? [],
    contacts: about.services[p.name]?.contacts ? contactsOf(about.services[p.name].contacts) : teamContacts(team(p.name)),
    specs: Object.entries(SPECS).flatMap(([type, [name, extension]]) => {
      const contract = catalog.byId.get(`${p.name}-${type}`);
      return contract ? [{ type, name, file: `${p.name}-${type}.${extension}`, content: type === 'asyncapi' ? stringify(inline(catalog, contract)) : contract.content }] : [];
    }),
  })).sort(byId);

  const teams = [...new Set([...services, ...events].map((x) => x.team).filter(Boolean))].sort();
  const data = { addresses, services, apis, graphql, events, teams, teamInfo: Object.fromEntries(teams.map((t) => [t, { contacts: teamContacts(t), links: about.teams[t]?.links ?? [] }])), domains: about.domains, editUrl: about.editUrl ?? null, install: about.install ?? null, proposals: proposals.map(({ mock, ...p }) => ({ ...p, mock: mock && `${addresses.mocks}${mock}` })), versions: Object.fromEntries(versions) };
  return { ...data, gaps: gaps(data), search: { items: searchItems(catalog, data), synonyms: about.synonyms }, unknown: [...Object.keys(about.services).filter((id) => !services.some((s) => s.id === id)), ...Object.keys(about.teams).filter((id) => !teams.includes(id))] };
}

/** 담당자는 CODEOWNERS처럼 사용자 이름이나 이메일이다. 사용자 이름에는 GitLab 프로필의 주소를 붙인다. */
function contactBook({ teams, gitlabUrl }, { teams: approvers = {}, bots = [] }) {
  const profile = (user) => (gitlabUrl ? `${gitlabUrl.replace(/\/+$/, '')}/${encodeURIComponent(user)}` : null);
  const contactsOf = (list) => list.map((id) => (id.includes('@') ? { email: id } : { user: id, url: profile(id) }));
  const own = (map, team) => (team !== undefined && Object.hasOwn(map, team) ? map[team] : undefined);
  return { contactsOf, teamContacts: (team) => contactsOf(own(teams, team)?.contacts ?? (own(approvers, team) ?? []).filter((user) => !bots.includes(user))) };
}

/** 빠졌거나 오래됐을 수 있는 정보. 도메인과 설명을 하나도 적지 않았으면 쓰지 않는 것으로 보고, 도메인이 없는 서비스를 알리지 않는다. */
function gaps({ services, apis, graphql, events, domains }) {
  const described = Object.keys(domains).length > 0 || services.some((s) => s.description), of = (kind, list) => list.map(({ id, team }) => ({ kind, id, team }));
  return [
    ...of('serviceWithoutTeam', services.filter((s) => !s.team)), ...of('serviceWithoutDescription', services.filter((s) => !s.description)), ...of('serviceWithoutDomain', described ? services.filter((s) => !s.domain) : []),
    ...of('serviceWithoutDeployment', services.filter((s) => !s.recorded)), ...of('operationWithoutCaller', [...apis, ...graphql].filter((a) => !a.users.length)), ...of('eventWithoutSubscriber', events.filter((e) => !e.subscribers.length)),
  ];
}

/** 검색할 항목. CLI, MCP 서버와 같은 항목에 서비스와 팀을 더한다. ref는 포털과 포털 API에서 쓰는 ID다. */
function searchItems(catalog, { services, apis, graphql, events, teams, domains }) {
  const places = new Map(services.map((s) => [s.id, { team: s.team, domain: s.domain ?? undefined }])), found = { rest: new Map(apis.map((a) => [a.id, a])), graphql: new Map(graphql.map((q) => [`${q.service}.${q.type}.${q.operation}`, q])), event: new Map(events.map((e) => [e.id, e])) };
  const TYPE = { rest: 'API', graphql: 'GraphQL', event: 'Event' };
  return [
    ...entries(catalog, { portal: true }).flatMap((x) => {
      const { item } = x, key = item.kind === 'event' ? item.id : item.kind === 'graphql' ? `${item.owner}.${item.rootKind}.${item.name}` : `${item.owner}.${item.name}`, one = found[item.kind]?.get(key);
      if (!one) return [];
      const { fields, request, text } = x.shape();
      return [{ type: TYPE[item.kind], ref: one.id, id: item.id, name: item.name, address: item.address, summary: item.summary, service: item.owner, ...places.get(item.owner), team: one.team ?? places.get(item.owner)?.team, approval: Boolean(one.callers), ...(one.draft && { draft: true }), personal: item.kind === 'event' ? one.personal.length > 0 : Boolean(one.personal), fields: [...fields, ...request], text }];
    }),
    ...services.map((s) => ({ type: 'Service', ref: s.id, id: s.id, name: s.id, address: '', summary: s.description ?? s.title, service: s.id, ...places.get(s.id), fields: [], text: `${s.title} ${s.domain ? domains[s.domain].title : ''}`.toLowerCase() })),
    ...teams.map((t) => ({ type: 'Team', ref: t, id: t, name: t, address: '', summary: t, team: t, fields: [], text: '' })),
  ];
}

/** 이 저장소의 프로젝트는 쿼리 파일의 경로를, 다른 저장소의 프로젝트는 배포 기록에 남긴 쿼리의 내용을 가진다. */
const queriesOf = (catalog, project, id) => project.queries.filter((q) => q.id === id).flatMap((q) => q.files.map((file) => (typeof file === 'string' ? { text: readFileSync(`${catalog.root}/${file}`, 'utf8') } : file)));

const example = (node) => Object.values(node?.examples ?? {})[0]?.value;
/** 화면에서 값을 받을 파라미터. 스펙의 예시를 채운다. */
const inputs = (op) => (op.parameters ?? []).filter((p) => p.in !== 'cookie' && !ignoredHeaderParameter(p)).map((p) => ({ name: p.name, in: p.in, required: Boolean(p.required) || p.in === 'path', value: String(example(p) ?? '') }));
/** 모의 서버에서 골라 받을 수 있는 응답. 고르지 않았을 때의 응답을 앞에 둔다. 순서는 seopdari/mock.js의 mainResponse와 같다. */
function mockResponses(doc, op) {
  const order = [/^2\d\d$/, /^2xx$/i, /^3\d\d$/, /^default$/], rank = (name) => { const i = order.findIndex((o) => o.test(name)); return i < 0 ? order.length : i; };
  const code = (name) => (/^\d{3}$/.test(name) ? Number(name) : /^[1-5]xx$/i.test(name) ? Number(name[0]) * 100 : 200);
  const sorted = Object.entries(op.responses ?? {}).sort(([a], [b]) => rank(a) - rank(b));
  const found = Map.groupBy(sorted, ([name]) => code(name));
  return [...found].map(([status, [[, response]]]) => ({ status, description: (response?.$ref ? pointed(doc, response.$ref) : response)?.description?.trim().split('\n')[0].slice(0, 80) || undefined }));
}
/** 모의 서버를 부르는 화면에 채울 값 */
function mockProps(doc, method, path, mocks) {
  const op = doc.paths[path][method], body = example(jsonMedia(op.requestBody?.content)?.[1]);
  return { base: mockUrl(doc, mocks), method: method.toUpperCase(), path, params: inputs(op), responses: mockResponses(doc, op), body: body && JSON.stringify(body, null, 2) };
}

/** ojak.yaml에 적을 수 있는 응답 필드. 본문이 없으면 비어 있다. */
const selectable = (contract, operation) => { const schema = responseSchema(contract, operation); return schema ? leaves(schema) : []; };

const accepts = ({ keyHeaders, tokens }) => ({ keyHeaders, token: tokens.length > 0 });

/** samples는 예시를 채운 같은 문서다. 여러 API가 같은 이름의 파라미터를 받으면 한 번만 묻는다. */
function contractTest(doc, samples, latest, { realmUrl, mocks }) {
  const reads = Object.entries(doc?.paths ?? {}).filter(([, item]) => item.get?.operationId);
  const asked = new Map(reads.flatMap(([path, { get }]) => inputs(samples.paths[path].get).filter((p) => p.required && !credentialsOf(doc, get).keyHeaders.includes(p.name)).map((p) => [p.name, { name: p.name, value: p.value }])));
  return reads.length ? { params: [...asked.values()], base: mocks, latest: latest && { version: latest.version, at: latest.createdOn }, realmUrl, title: doc.info.title, version: doc.info.version, endpoint: serverUrl(doc.servers?.[0]) ?? '', operations: reads.map(([path, { get }]) => ({ name: `GET ${path}`, label: get.summary ?? get.operationId, ...accepts(credentialsOf(doc, get)) })) } : null;
}

/** 문서 안의 참조를 풀어 화면이 문서 전체를 몰라도 되게 한다. 자기 자신을 다시 참조하는 곳은 이름만 남긴다. */
function plain(doc, node, seen = []) {
  if (Array.isArray(node)) return node.map((x) => plain(doc, x, seen));
  if (!node || typeof node !== 'object') return node;
  if (typeof node.$ref === 'string' && node.$ref.startsWith('#/')) {
    if (seen.includes(node.$ref)) return { type: 'object', title: node.$ref.split('/').pop() };
    return plain(doc, pointed(doc, node.$ref), [...seen, node.$ref]);
  }
  // properties 아래의 이름은 필드 이름이므로 example이라는 필드도 남긴다.
  const fields = (map) => Object.fromEntries(Object.entries(map).map(([name, value]) => [name, plain(doc, value, seen)]));
  return Object.fromEntries(Object.entries(node).filter(([key]) => key !== 'example' && key !== 'examples').map(([key, value]) => [key, key === 'properties' ? fields(value ?? {}) : plain(doc, value, seen)]));
}

/** 포털은 문서를 하나씩 보여 주므로 참조한 스키마와 스펙에 적지 않은 공통값까지 안에 넣는다. */
function inline(catalog, contract) {
  const byFile = new Map(catalog.contracts.map((c) => [c.file, c]));
  const walk = (node) => {
    if (Array.isArray(node)) return node.map(walk);
    if (!node || typeof node !== 'object') return node;
    if (typeof node.$ref === 'string' && node.$ref.startsWith('../')) return eventSchema(byFile.get(node.$ref.slice(3)));
    return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, walk(v)]));
  };
  return walk(fillAsyncapi(catalog, catalog.docs.get(contract.artifactId)));
}
