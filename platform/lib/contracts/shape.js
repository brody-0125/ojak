// 검색에 쓰는 API, 이벤트, 조회 항목의 모양: 응답 필드, 필수 입력, 이름 밖의 설명.
// 문서는 parsed()가 함께 쓰는 것이므로 만든 결과를 문서 객체에 붙여 기억한다.
import { createRequire } from 'node:module';
import { eventSchema } from '../compatibility/compat.js';
import { effectiveParameters, ignoredHeaderParameter, pointed, successes } from './openapi.js';

const graphql = () => createRequire(import.meta.url)('graphql');
/** 자기 자신을 참조하는 타입이 있어 깊이를 제한한다. */
const DEPTH = 8;
const MAX_FIELDS = 500;
/** 필드 없이 조합만 이어지는 스키마도 멈추게 한다. */
const MAX_STEPS = 20_000;
const known = new WeakMap();
const remember = (key, make) => known.get(key) ?? known.set(key, make()).get(key);
const at = (doc, node) => { let n = node; for (let i = 0; n?.$ref && i < DEPTH; i += 1) n = pointed(doc, n.$ref); return n; };

/** 필드 경로 -> 설명. 배열은 items[].name처럼 적는다. 지금 경로에서 이미 펼친 $ref는 다시 펼치지 않는다. */
function walk(doc, schema, path, out, budget = start(), seen = new Set(), depth = 0) {
  if (depth > DEPTH || (budget.steps -= 1) < 0) return out;
  const ref = schema?.$ref;
  if (ref && seen.has(ref)) return out;
  const s = at(doc, schema);
  if (!s) return out;
  if (ref) seen.add(ref);
  const down = (child, next) => walk(doc, child, next, out, budget, seen, depth + 1);
  for (const part of [...(s.allOf ?? []), ...(s.oneOf ?? []), ...(s.anyOf ?? [])]) down(part, path);
  if (s.items) down(s.items, `${path}[]`);
  for (const [name, child] of Object.entries(s.properties ?? {})) {
    const next = path ? `${path}.${name}` : name;
    if (!add(out, next, at(doc, child)?.description)) break;
    down(child, next);
  }
  if (ref) seen.delete(ref);
  return out;
}
/** 필드는 500개까지만 적는다. 넘치면 잘렸다고 표시한다. */
function add(out, path, description) {
  if (!out.has(path) && out.size >= MAX_FIELDS) { out.truncated = true; return false; }
  out.set(path, [out.get(path), description].filter(Boolean).join(' '));
  return true;
}
const start = () => ({ steps: MAX_STEPS });
/** 안쪽 필드가 없는 경로만 */
const leaves = (fields) => {
  const all = [...fields.keys()], parents = new Set();
  for (const path of all) for (const found of path.matchAll(/\[\]|\./g)) parents.add(path.slice(0, found.index));
  return all.filter((p) => !parents.has(p));
};
const shape = (response, request = new Map(), inputs = [], text = []) => ({ fields: response, leaves: leaves(response), request, inputs, text: text.filter(Boolean).join(' ').toLowerCase(), ...((response.truncated || request.truncated) && { truncated: true }) });

/** 본문에 꼭 넣어야 하는 필드. allOf로 나누어 적은 것도 모은다. readOnly 필드는 응답에만 있다. */
function requiredOf(doc, schema, open = []) {
  if (!schema || open.includes(schema)) return [];
  const parts = [schema, ...(schema.allOf ?? []).map((part) => at(doc, part))], ignored = (name) => parts.some((s) => at(doc, s?.properties?.[name])?.readOnly || s?.properties?.[name]?.readOnly);
  return [...(schema.required ?? []), ...parts.slice(1).flatMap((part) => requiredOf(doc, part, [...open, schema]))].filter((name) => !ignored(name));
}

/** Only a required body has unconditional inputs; media types are alternatives. */
function bodyInputs(doc, body, schemas) {
  if (body?.required !== true) return [];
  const [first = [], ...alternatives] = schemas.map((schema) => requiredOf(doc, schema));
  const fields = [...new Set(first)].filter((name) => alternatives.every((names) => names.includes(name)));
  return fields.length ? fields.map((name) => `body ${name}`) : ['body'];
}

export function restShape(doc, path, method) {
  const item = doc.paths[path], op = item[method];
  return remember(op, () => {
    const response = new Map(), request = new Map();
    for (const [, r] of successes(op.responses)) for (const media of Object.values(at(doc, r)?.content ?? {})) walk(doc, media.schema, '', response);
    const body = at(doc, op.requestBody), schemas = Object.values(body?.content ?? {}).map((media) => at(doc, media.schema));
    for (const schema of schemas) walk(doc, schema, '', request);
    const parameters = effectiveParameters(doc, item.parameters, op.parameters);
    const inputs = [...parameters.filter((p) => p.required && !ignoredHeaderParameter(p)).map((p) => `${p.in} ${p.name}`), ...bodyInputs(doc, body, schemas)];
    return shape(response, request, inputs, [doc.info?.title, op.description, ...parameters.flatMap((p) => [p.name, p.description])]);
  });
}

export function eventShape(contract) {
  return remember(contract, () => {
    let schema;
    // 펼칠 수 없을 만큼 큰 스키마 하나가 모든 검색을 실패시키지 않는다. lint가 따로 알린다.
    try { schema = eventSchema(contract); } catch (error) {
      if (!error.expected) throw error;
      return { ...shape(new Map()), truncated: true };
    }
    return shape(walk(schema, schema, '', new Map()), new Map(), [], [schema?.title, schema?.description]);
  });
}

export function graphqlShape(contract, name, kind) {
  const found = remember(contract, () => new Map());
  const key = kind ? `${kind}.${name}` : name;
  if (found.has(key)) return found.get(key);
  const schema = graphql().buildSchema(contract.content);
  for (const operation of ['query', 'mutation', 'subscription']) for (const field of Object.values(schema.getRootType(operation)?.getFields() ?? {})) {
    const out = new Map(), budget = start();
    const visit = (type, path, seen) => {
      if ((budget.steps -= 1) < 0) return;
      let t = type, list = '';
      while (t.ofType) { if (graphql().isListType(t)) list += '[]'; t = t.ofType; }
      if (seen.includes(t.name) || seen.length > DEPTH) return;
      // interface와 union은 실제로 올 수 있는 타입의 필드도 응답에 있다.
      if (graphql().isAbstractType(t)) for (const possible of schema.getPossibleTypes(t)) visit(possible, path && `${path}${list}`, [...seen, t.name]);
      if (!t.getFields) return;
      for (const child of Object.values(t.getFields())) {
        const next = path ? `${path}${list}.${child.name}` : child.name;
        if (!add(out, next, child.description)) break;
        visit(child.type, next, [...seen, t.name]);
      }
    };
    visit(field.type, '', []);
    const result = shape(out, new Map(), field.args.filter((a) => graphql().isNonNullType(a.type) && a.defaultValue === undefined).map((a) => `argument ${a.name}`), field.args.flatMap((a) => [a.name, a.description]));
    found.set(`${operation}.${field.name}`, result);
    if (operation !== "subscription") found.set(field.name, result);
  }
  return found.get(key) ?? shape(new Map());
}
