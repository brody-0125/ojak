// 포털 API. 요청의 경로와 조건을 읽어 메모리의 사본에서 답을 찾는다. 명세는 platform/portal/openapi.yaml이다.
import { FilterError, fitsFilter, readFilter } from './filter.js';
import { entry, matchedFields, matching } from './match.js';
import { fetchContract } from './registry.js';

const refuse = (status, title, detail) => { throw Object.assign(new Error(title), { answer: { status, title, detail } }); };
const json = (body) => ({ status: 200, type: 'application/json; charset=utf-8', body: JSON.stringify(body) });
const list = (items) => json({ items });
const one = (items, id, what) => items.find((x) => x.id === id) ?? refuse(404, `There is no ${what} with this ID`);

/** 조건을 읽는다. 받지 않는 값이면 빈 목록 대신 이유를 알린다. */
function conditions(query) {
  const text = (name) => query.get(name) || undefined;
  return {
    text,
    oneOf(name, allowed) { const value = text(name); if (value && !allowed.includes(value)) refuse(400, `${name} is one of these: ${allowed.join(', ')}`); return value; },
    filter(name) {
      const value = text(name);
      try { return value ? fitsFilter(readFilter(value)) : () => true; }
      catch (e) { if (e instanceof FilterError) return refuse(400, e.message); throw e; }
    },
    count(name, most, fallback) { const value = text(name); if (value && !(/^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= most)) refuse(400, `${name} is a number from 1 to ${most}`); return Number(value ?? fallback); },
  };
}

const users = (all) => all.map(({ service, purpose, fields }) => ({ service, purpose, fields }));
const changes = (all) => all.map(({ version, at, kind, breaking, details }) => ({ version, createdAt: at, kind: kind.toLowerCase(), breaking, details: details.map((d) => ({ ...d, kind: d.kind.toLowerCase() })) }));
const service = ({ id, title, description, team, domain, language, recorded }) => ({ id, title, description, team, domain, language, recorded });
const rest = (a) => ({ kind: 'rest', id: a.id, service: a.service, name: a.operation, summary: a.summary, team: a.team, address: `${a.method} ${a.path}`, deprecated: a.deprecated, personal: a.personal });
const graphql = (q) => ({ kind: 'graphql', id: q.id, service: q.service, name: q.operation, summary: q.description ?? q.operation, team: q.team, address: q.type, deprecated: q.deprecated });
const event = ({ id, owner, team, purpose, format, version, privacy }) => ({ id, owner, team, purpose, format, version, privacy });

/** 소유한 서비스, 팀, 서비스의 도메인으로 고른다. */
function within(data, ask, owner) {
  const [name, team, domain] = ['service', 'team', 'domain'].map(ask.text), domains = new Map(data.services.map((s) => [s.id, s.domain]));
  return (x) => (!name || x[owner] === name) && (!team || x.team === team) && (!domain || domains.get(x[owner]) === domain);
}

const TYPES = { service: ['Service'], operation: ['API', 'GraphQL'], event: ['Event'], team: ['Team'] };
const typeOf = (item) => Object.keys(TYPES).find((type) => TYPES[type].includes(item.type));
const CONTENT = { OPENAPI: 'application/yaml', ASYNCAPI: 'application/yaml', JSON: 'application/json', GRAPHQL: 'application/graphql', PROTOBUF: 'application/x-protobuf' };

/** constructor처럼 객체에 원래 있는 이름은 계약의 ID로 보지 않는다. */
const versionsOf = (data, id) => (Object.hasOwn(data.versions, id) ? data.versions[id] : undefined);

const ROUTES = {
  '/services': (data, ask) => list(data.services.filter(within(data, { text: (name) => (name === 'service' ? undefined : ask.text(name)) }, 'id')).map(service)),
  '/services/*': (data, ask, id) => {
    const s = one(data.services, id, 'service'), own = [...data.apis, ...data.graphql].filter((a) => a.service === id);
    return json({ ...service(s), links: s.links, contacts: s.contacts, operations: own.map((a) => a.id), events: data.events.filter((e) => e.owner === id).map((e) => e.id), calls: [...s.calls, ...data.graphql.filter((q) => q.users.some((u) => u.service === id)).map((q) => q.id)], subscribes: data.events.filter((e) => e.subscribers.some((u) => u.service === id)).map((e) => e.id), contracts: s.specs.map((x) => `${id}-${x.type}`) });
  },
  '/operations': (data, ask) => {
    const kind = ask.oneOf('kind', ['rest', 'graphql']), fits = within(data, ask, 'service');
    return list([...(kind === 'graphql' ? [] : data.apis.filter(fits).map(rest)), ...(kind === 'rest' ? [] : data.graphql.filter(fits).map(graphql))].sort((a, b) => (a.id < b.id ? -1 : 1)));
  },
  '/operations/*': (data, ask, id) => {
    const a = data.apis.find((x) => x.id === id);
    if (a) return json({ ...rest(a), method: a.method, path: a.path, description: a.description, callers: a.callers, parameters: a.parameters, request: a.request, responses: a.responses, users: users(a.users), changes: changes(a.changes) });
    const q = one(data.graphql, id, 'API');
    return json({ ...graphql(q), type: q.type, description: q.description, returns: q.returns, args: q.args, users: users(q.users) });
  },
  '/events': (data, ask) => list(data.events.filter(within(data, ask, 'owner')).map(event)),
  '/events/*': (data, ask, id) => {
    const e = one(data.events, id, 'event');
    return json({ ...event(e), key: e.key, partitions: e.partitions, retentionDays: e.days, compression: e.compression, personalFields: e.personal, schema: e.schema, subscribers: users(e.subscribers), changes: changes(e.changes) });
  },
  '/relations': (data, ask) => {
    const kind = ask.oneOf('kind', ['rest', 'graphql', 'event']), name = ask.text('service');
    const pairs = (type, all, owner, by, personal) => (kind && kind !== type ? [] : all.filter((x) => !name || x[owner] === name).flatMap((x) => x[by].map((u) => ({ kind: type, id: x.id, provider: x[owner], consumer: u.service, personal: personal(x) }))));
    return list([...pairs('rest', data.apis, 'service', 'users', (a) => a.personal), ...pairs('graphql', data.graphql, 'service', 'users', () => undefined), ...pairs('event', data.events, 'owner', 'subscribers', (e) => e.privacy !== 'none')]);
  },
  '/search': (data, ask) => {
    const query = ask.text('q')?.trim(), type = ask.oneOf('type', Object.keys(TYPES)), limit = ask.count('limit', 100, 20), [team, domain] = ['team', 'domain'].map(ask.text), chosen = ask.filter('filter');
    if (!query || query.length > 200) refuse(400, 'q needs 1 to 200 characters');
    const fits = (x) => (!type || TYPES[type].includes(x.type)) && (!team || x.team === team) && (!domain || x.domain === domain) && chosen(x);
    const all = data.search.items.filter(fits).map((item) => entry(item, () => `${item.fields.flat().join(' ').toLowerCase()} ${item.text}`)), { used, found } = matching(all, query, data.search.synonyms);
    return json({ total: found.length, items: found.slice(0, limit).map(({ item }) => ({ type: typeOf(item), id: item.ref, name: item.name, summary: item.summary, service: item.service, team: item.team, matchedFields: matchedFields(item.fields, used) })) });
  },
  '/contracts/*/versions': (data, ask, id) => list((versionsOf(data, id) ?? refuse(404, 'There is no contract with this ID')).map((v) => ({ version: v.version, state: v.state, createdAt: v.createdOn }))),
  // 본문은 사본에 없으므로 레지스트리에서 읽는다. 목록에 있는 버전만 읽어, 아무 주소나 레지스트리로 넘기지 않는다.
  '/contracts/*/versions/*/content': async (data, ask, id, version) => {
    if (!versionsOf(data, id)?.some((v) => v.version === version)) refuse(404, 'There is no such version among the newest 20');
    const { type, content } = await fetchContract(id, version).catch((e) => refuse(503, 'The registry cannot be read now', e.message));
    return { status: 200, type: `${CONTENT[type]}; charset=utf-8`, body: content, forever: true };
  },
  '/proposals': (data, ask) => list(data.proposals.filter((p) => !ask.text('service') || p.service === ask.text('service')).map((p) => ({ name: p.name, contractId: p.contract, service: p.service, revision: p.revision, merged: p.merged, reviewUrl: p.url, updatedAt: p.at, readable: !p.broken, changes: p.changes.map((c) => ({ ...c, kind: c.kind.toLowerCase() })), mockUrl: p.mock }))),
  '/gaps': (data) => list(data.gaps),
  '/sync': (data, ask, ...rest) => json(rest.at(-1)),
};
const routes = Object.entries(ROUTES).map(([path, run]) => [new RegExp(`^${path.replaceAll('*', '([^/]+)')}$`), run]);

/** path는 /api/v1 뒤의 경로다. 언제나 답을 돌려주며, 거절도 problem+json으로 답한다. */
export async function answer(data, sync, path, query) {
  try {
    for (const [pattern, run] of routes) {
      const found = pattern.exec(path);
      if (found) return await run(data, conditions(query), ...found.slice(1).map(decode), sync);
    }
    return refuse(404, 'There is no such address in this API');
  } catch (e) {
    if (!e.answer) throw e;
    return problem(e.answer);
  }
}
const decode = (part) => { try { return decodeURIComponent(part); } catch { return refuse(400, 'The address is not encoded correctly'); } };
export const problem = (body) => ({ status: body.status, type: 'application/problem+json; charset=utf-8', body: JSON.stringify(body) });
