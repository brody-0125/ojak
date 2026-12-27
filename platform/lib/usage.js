// 선언한 사용 관계를 실제 호출과 구독에 견준다. 호출은 추적 서버에서, 구독은 Kafka 소비자 그룹에서 읽는다.
import { addressOf, sourceOf } from './addresses.js';
import { bodyOf, request } from './http.js';
import { withAdmin } from './kafka.js';
import { isTopic } from './names.js';
import { serverUrl } from './specs.js';

const TEMPO = addressOf('Tempo');
const LIMIT = 5000;
const METHOD = /^(?:http )?(get|post|put|patch|delete) (\/\S*)$/i;

/** 서비스가 받은 요청의 구간을 모두 읽는다. */
async function serverSpans(service, seconds) {
  const end = Math.floor(Date.now() / 1000) + 1;
  const query = `{resource.service.name="${service}" && kind=server} | select(name, span.ojak.caller, span.http.response.status_code, span.status)`;
  const response = await request('Tempo', `${TEMPO}/api/search?${new URLSearchParams({ q: query, limit: LIMIT, spss: 100, start: end - seconds, end })}`);
  if (!response.ok) throw Object.assign(new Error(`Tempo refused the request (${response.status})`), { expected: true, status: response.status, detail: response.text.slice(0, 2000) });
  const { traces } = bodyOf('Tempo', response);
  if (!Array.isArray(traces)) throw Object.assign(new Error(`${TEMPO} is not Tempo. If the address is wrong, ${sourceOf('Tempo')}`), { expected: true, kind: 'UPSTREAM_ERROR' });
  if (traces.length === LIMIT) console.warn(`${service}: there are more than ${LIMIT} traces, so only the recent ones were read. Use a shorter --lookback.`);
  return traces.flatMap((t) => t.spanSets ?? [t.spanSet]).flatMap((set) => set.spans).map((s) => ({
    name: s.name, tags: Object.fromEntries((s.attributes ?? []).map((a) => [a.key, Object.values(a.value)[0]])),
  }));
}
/** Tempo는 구간에 없는 값을 "nil"로 돌려준다. Java 구간에는 상태 코드가 status에 있다. */
const statusOf = (tags) => String([tags['http.response.status_code'], tags.status].find((v) => v !== undefined && v !== 'nil'));
const seconds = (text) => { const [, n, unit] = /^(\d+)([mhd])$/.exec(text) ?? []; if (!n) throw Object.assign(new Error('Write --lookback like 30m, 1h or 1d'), { expected: true }); return n * { m: 60, h: 3600, d: 86400 }[unit]; };

/** 서버 구간의 경로를 OpenAPI의 operationId로 바꾼다. */
export function operationsOf(doc) {
  // 게이트웨이의 주소를 함께 적은 스펙은 서버마다 앞부분이 다르다. 구간에는 서비스가 받은 경로가 남는다.
  const bases = new Set((doc.servers?.length ? doc.servers : [{ url: 'http://local/' }]).map((server) => new URL(serverUrl(server), 'http://local/').pathname.replace(/\/$/, '')));
  const all = [...bases].flatMap((base) => Object.entries(doc.paths).flatMap(([path, methods]) => Object.entries(methods).filter(([, op]) => op.operationId).map(([method, op]) => ({
    method, id: op.operationId, holes: path.split('{').length, pattern: new RegExp(`^${(base + path).split(/\{[^}]+\}/).map((text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^/]+')}$`),
  })))).sort((a, b) => a.holes - b.holes);
  return (method, path) => all.find((o) => o.method === method.toLowerCase() && o.pattern.test(path))?.id;
}

/** gateways가 넘긴 호출은 뒤에 있는 고객이나 단말의 호출이므로 호출자를 밝히지 않은 것으로 센다. */
export async function observedCalls(catalog, lookback, gateways = []) {
  const calls = new Map(); // 제공 서비스 -> 호출자 -> 작업 -> 횟수
  const refused = [];
  await Promise.all([...catalog.docs].filter(([id]) => id.endsWith('-openapi')).map(async ([id, doc]) => {
    const service = id.slice(0, -8), find = operationsOf(doc), callers = new Map();
    const spans = await serverSpans(service, seconds(lookback));
    if (!spans.length) return;
    for (const { name, tags } of spans) {
      const match = METHOD.exec(name), operation = match && find(match[1], match[2]);
      if (!operation) continue;
      const caller = gateways.includes(tags['ojak.caller']) ? '' : tags['ojak.caller'] ?? '';
      // 권한이 없어 막힌 호출은 사용이 아니라 시도다.
      if (['401', '403'].includes(statusOf(tags))) { refused.push({ who: caller || 'unknown', what: `${operation} of ${service}` }); continue; }
      const ops = callers.get(caller) ?? new Map();
      callers.set(caller, ops.set(operation, (ops.get(operation) ?? 0) + 1));
    }
    calls.set(service, callers);
  }));
  return { calls, refused };
}

export async function observedSubscriptions(ignored = []) {
  return withAdmin(async (admin) => {
    const { groups } = await admin.listGroups(), found = new Map();
    await Promise.all(groups.filter((g) => g.protocolType === 'consumer' && !ignored.some((p) => g.groupId.startsWith(p))).map(async ({ groupId }) => {
      const offsets = await admin.fetchOffsets({ groupId });
      found.set(groupId, offsets.filter((o) => isTopic(o.topic) && o.partitions.some((p) => p.offset !== '-1')).map((o) => o.topic));
    }));
    return found;
  });
}

/** 선언하지 않은 사용은 고쳐야 할 문제이고, 관측되지 않은 선언은 정리할 후보다. */
export function compare(catalog, calls, subscriptions) {
  const undeclared = [], idle = [], anonymous = [];
  const declares = (project, service, operation) => project?.apis.some((a) => a.service === service && a.operations.includes(operation));
  for (const [service, callers] of calls) {
    for (const [caller, operations] of callers) {
      const project = catalog.projects.find((p) => p.name === caller);
      for (const [operation, count] of operations) {
        if (!caller) anonymous.push({ service, operation, count });
        else if (!declares(project, service, operation)) undeclared.push({ who: caller, what: `${operation} of ${service}`, count });
      }
    }
  }
  for (const p of catalog.projects) for (const a of p.apis) {
    const seen = calls.get(a.service);
    for (const operation of a.operations) {
      // 서비스 키를 쓰지 않는 단말과 브라우저는 누구인지 밝히지 않으므로 호출이 있었는지만 본다.
      if (seen && !seen.get(p.name)?.has(operation) && !seen.get('')?.has(operation)) idle.push({ who: p.name, what: `${operation} of ${a.service}` });
    }
  }
  for (const [group, topics] of subscriptions) for (const topic of topics) {
    if (!catalog.topics.get(topic)?.subscribers.some((s) => s.service === group)) undeclared.push({ who: group, what: `subscription to ${topic}` });
  }
  for (const [topic, t] of catalog.topics) for (const s of t.subscribers) {
    if (subscriptions.has(s.service) && !subscriptions.get(s.service).includes(topic)) idle.push({ who: s.service, what: `subscription to ${topic}` });
  }
  return { undeclared, idle, anonymous };
}
