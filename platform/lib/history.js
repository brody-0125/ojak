// 등록된 버전을 바로 앞 버전과 견주어, API와 이벤트마다 언제 무엇이 바뀌었는지 찾는다. GraphQL과 AsyncAPI 문서는 보지 않는다.
import { apiChanges, eventSchema, operationSchemas, pairProblems } from './compatibility/compat.js';
import { blocking } from './deployment/impact.js';
import { operationChanges } from './proposals.js';
import { fetchContract } from './registry.js';

const isMap = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/** 스키마의 필드마다 경로와 그 자리의 내용. 예시는 계약이 아니므로 뺀다. */
function fields(schema, at = '', required = false, found = new Map()) {
  if (!isMap(schema)) return found;
  const { properties, items, allOf, oneOf, anyOf, example, examples, required: names = [], ...own } = schema;
  if (at) found.set(at, [...(found.get(at) ?? []), { ...own, required }]);
  for (const [name, child] of Object.entries(properties ?? {})) fields(child, at ? `${at}.${name}` : name, names.includes(name), found);
  if (items) fields(items, `${at}[]`, false, found);
  for (const part of [...(allOf ?? []), ...(oneOf ?? []), ...(anyOf ?? [])]) fields(part, at, required, found);
  return found;
}

/** 객체를 통째로 더하거나 없앴으면 그 안의 필드는 따로 적지 않는다. */
const outermost = (paths) => paths.filter((path) => !paths.some((p) => path !== p && (path.startsWith(`${p}.`) || path.startsWith(`${p}[]`))));

const LONGEST = 200;
const text = (value) => { const all = value === undefined ? undefined : typeof value === 'string' ? value : Array.isArray(value) && value.every((v) => typeof v === 'string') ? value.join(', ') : JSON.stringify(value); return all?.length > LONGEST ? `${all.slice(0, LONGEST)}...` : all; };
/** 바뀐 항목마다 이전 값과 새 값. 여러 모양을 합친 필드는 어느 모양이 바뀌었는지 짝지을 수 없어 적지 않는다. */
function values(before, after) {
  if (before.length !== 1 || after.length !== 1) return [];
  const [old] = before, [now] = after;
  return [...new Set([...Object.keys(old), ...Object.keys(now)])].filter((name) => JSON.stringify(old[name]) !== JSON.stringify(now[name])).map((name) => ({ name, ...(old[name] !== undefined && { before: text(old[name]) }), ...(now[name] !== undefined && { after: text(now[name]) }) }));
}

function difference(before, after, part) {
  const old = fields(before), now = fields(after), of = (kind, paths) => paths.map((path) => { const changed = kind === 'Changed' ? values(old.get(path), now.get(path)) : []; return { part, kind, path, ...(changed.length && { values: changed }) }; });
  return [
    ...of('Added', outermost([...now.keys()].filter((p) => !old.has(p)))), ...of('Changed', [...now.keys()].filter((p) => old.has(p) && JSON.stringify(old.get(p)) !== JSON.stringify(now.get(p)))),
    ...of('Removed', outermost([...old.keys()].filter((p) => !now.has(p)))),
  ];
}

// Share keys across versions. Qualify a label only after seeing both lists:
// adding a header named like an existing query must not rename the query.
function operationDetails(before, after, id) {
  const names = new Map();
  let next = 0;
  const parameterKey = ({ name, in: location }) => {
    if (!names.has(name)) names.set(name, new Map());
    const locations = names.get(name);
    if (!locations.has(location)) {
      // Keep punctuation in real names out of the nested field path syntax.
      locations.set(location, `p${next++}`);
    }
    return locations.get(location);
  };
  const [old, now] = [before, after].map((c) => operationSchemas(c, id, parameterKey));
  const labels = new Map(), used = new Set(names.keys());
  for (const [name, locations] of names) {
    for (const [location, key] of locations) {
      let label = name;
      if (locations.size > 1) {
        // A literal parameter may itself be named "query:ref".
        do { label = `${location}:${label}`; } while (used.has(label));
        used.add(label);
      }
      labels.set(key, label);
    }
  }
  const parameters = difference(old.parameter, now.parameter, 'parameter');
  for (const detail of parameters) detail.path = detail.path.replace(/^p\d+/, (key) => labels.get(key));
  return [...parameters, ...difference(old.request, now.request, 'request'), ...difference(old.response, now.response, 'response')];
}

/** 계약 하나의 두 버전에서 바뀐 것. API는 이름마다, 이벤트는 빈 이름 하나로 담는다. */
export function changesBetween(before, after) {
  if (after.type !== 'OPENAPI') {
    const details = difference(eventSchema(before), eventSchema(after), 'body');
    return details.length || before.content !== after.content ? { '': { kind: 'Changed', breaking: blocking(pairProblems(after, before)), details } } : {};
  }
  const problems = apiChanges(after, before);
  return Object.fromEntries(operationChanges(before.content, after.content).filter((c) => c.kind !== 'Removed').map(({ id, kind }) => {
    if (kind === 'Added') return [id, { kind, breaking: false, details: [] }];
    return [id, { kind, breaking: blocking(problems.filter((p) => p.path === id || p.path.startsWith(`${id} `))), details: operationDetails(before, after, id) }];
  }));
}

// 등록된 버전의 내용은 바뀌지 않으므로 한 번 견준 결과를 다시 쓴다.
const kept = new Map();
async function compared(id, from, to) {
  const key = `${id} ${from} ${to}`;
  if (!kept.has(key)) {
    const [before, after] = await Promise.all([fetchContract(id, from), fetchContract(id, to)]);
    // 읽을 수 없는 옛 버전 하나가 포털 전체를 막지 않는다. 그 버전의 변경만 비워 둔다.
    try { kept.set(key, changesBetween(before, after)); } catch { kept.set(key, {}); }
  }
  return kept.get(key);
}

/** versions는 versionLists()의 결과다. 계약 ID마다 { 이름: [{ version, at, kind, breaking, details }] }를 새 버전부터 담는다. */
export async function histories(versions) {
  const found = await Promise.all([...versions].filter(([id]) => !/-(asyncapi|graphql)$/.test(id)).map(async ([id, all]) => {
    const list = all.filter((v) => v.state !== 'DISABLED'), changes = {};
    const pairs = await Promise.all(list.slice(0, -1).map((v, i) => compared(id, list[i + 1].version, v.version)));
    pairs.forEach((pair, i) => { for (const [name, change] of Object.entries(pair)) (changes[name] ??= []).push({ version: list[i].version, at: list[i].createdOn, ...change }); });
    return [id, changes];
  }));
  return new Map(found);
}
