// 타입은 그대로인데 뜻이 바뀌었을 수 있는 곳: 설명, 예시, 기본값, 사용 중단 표시(deprecated). 깨지는지는 판정하지 않고, 어느 서비스가 그 자리를 쓰는지만 찾는다.
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import protobuf from 'protobufjs';
import { mainMessage } from './compat.js';
import { effectiveParameters, ignoredHeaderParameter, jsonMedia, pointed, successAt, successes } from '../contracts/openapi.js';
import { parsed as parse } from '../yamldoc.js';

const KINDS = ['description', 'default', 'example', 'deprecated'];
const DEPTH = 8;
const MAX_POSITIONS = 5000;
/** 공백과 줄바꿈만 다른 글은 같은 글로 본다. */
const tidy = (value) => (value === undefined || value === null ? undefined : typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() || undefined : JSON.stringify(value));
const graphql = () => createRequire(import.meta.url)('graphql');

/** 위치마다 { operation, path, values: {종류: 글} }. 위치가 있는지와 글이 있는지를 따로 알아야 새 필드를 변경으로 세지 않는다. */
function positions() {
  const all = new Map();
  return {
    all,
    add(label, leaf, source) {
      if (all.size >= MAX_POSITIONS && !all.has(label)) return;
      const found = all.get(label) ?? all.set(label, { leaf, values: {} }).get(label);
      for (const kind of KINDS) { const value = tidy(kind === 'deprecated' ? source?.deprecated || undefined : source?.[kind]); if (value !== undefined) found.values[kind] ??= value; }
    },
  };
}

const at = (doc, node) => { let n = node; for (let i = 0; typeof n?.$ref === 'string' && i < DEPTH; i += 1) n = pointed(doc, n.$ref); return n; };

/** JSON Schema를 필드 경로마다 적는다. fields를 주면 그 필드만 남긴 스키마를 만든 뒤에 부른다. 지금 경로에서 이미 펼친 $ref는 다시 펼치지 않는다. */
function walk(doc, schema, prefix, path, out, seen = new Set(), depth = 0) {
  const ref = schema?.$ref, s = at(doc, schema);
  if (!s || typeof s !== 'object' || depth > DEPTH || (ref && seen.has(ref)) || out.all.size >= MAX_POSITIONS) return;
  if (ref) seen.add(ref);
  out.add(`${prefix}${path}`, path.split(/\[\]|\./).filter(Boolean).at(-1) ?? '', ref ? { ...s, ...schema } : s);
  const down = (child, next) => walk(doc, child, prefix, next, out, seen, depth + 1);
  for (const [name, child] of Object.entries(s.properties ?? {})) down(child, path ? `${path}.${name}` : name);
  if (s.items) down(s.items, `${path}[]`);
  if (typeof s.additionalProperties === 'object') down(s.additionalProperties, `${path}{}`);
  for (const part of [...(s.allOf ?? []), ...(s.oneOf ?? []), ...(s.anyOf ?? [])]) down(part, path);
  if (ref) seen.delete(ref);
}

/** 서비스가 적은 필드와 같거나 그 위나 아래인 자리만 그 서비스의 것이다. 적지 않았거나 all이면 모두다. */
function reader(fields) {
  if (!Array.isArray(fields) || !fields.length) return () => true;
  const wanted = fields.map((f) => f.replaceAll('[]', '').replaceAll('{}', ''));
  return (path) => {
    const at = path.replaceAll('[]', '').replaceAll('{}', '');
    return !at || wanted.some((w) => w === at || w.startsWith(`${at}.`) || at.startsWith(`${w}.`));
  };
}
/** walk가 만든 자리 가운데 읽는 필드만 남긴다. */
function readOnly(out, prefix, fields) {
  const reads = reader(fields);
  for (const [label, entry] of out.all) {
    if (!label.startsWith(prefix)) continue;
    const path = label.slice(prefix.length);
    if (!reads(path)) out.all.delete(label);
    else if (Array.isArray(fields) && fields.length) entry.read = { ...entry.values, ...(entry.values.example && { example: project(entry.values.example, path, reads) }) };
  }
}
/** 객체로 적은 예시에서 읽는 필드의 값만 남긴다. 읽지 않는 필드의 값만 바뀌면 그 서비스의 변경이 아니다. */
function project(text, path, reads) {
  const cut = (value, at) => {
    if (Array.isArray(value)) return value.map((v) => cut(v, `${at}[]`));
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).flatMap(([name, v]) => { const next = at ? `${at}.${name}` : name; return reads(next) ? [[name, cut(v, next)]] : []; }));
  };
  try { return JSON.stringify(cut(JSON.parse(text), path)); } catch { return text; }
}

// Both versions need the same slots: each override, then the unclaimed part of the range.
function responseSlots(after, before) {
  const slots = new Map();
  for (const text of [after, before]) {
    for (const item of Object.values(parse(text).paths ?? {})) for (const op of Object.values(item)) {
      const id = op?.operationId;
      if (!id) continue;
      const codes = slots.get(id) ?? new Set();
      for (const [status] of successes(op.responses)) codes.add(status === 'default' ? '2XX' : status);
      slots.set(id, codes);
    }
  }
  // All 100 success codes have a specific response on at least one side.
  for (const codes of slots.values()) if (codes.size === 101) codes.delete('2XX');
  return slots;
}

// Match HTTP names across versions, but never collapse two declarations in one operation.
function uniqueHeaderNames(parameters) {
  const names = new Map();
  for (const p of parameters) {
    if (p.in !== 'header' || ignoredHeaderParameter(p)) continue;
    const key = p.name.toLowerCase();
    names.set(key, names.has(key) ? null : p.name);
  }
  return names;
}

function restPositions(text, use, { slots, saveHeaders, currentHeaders } = {}) {
  const doc = parse(text), out = positions();
  const media = (content) => jsonMedia(content)?.[1];
  for (const item of Object.values(doc.paths ?? {})) for (const op of Object.values(item)) {
    const id = op?.operationId;
    if (!id || (use?.operations && !use.operations.includes(id))) continue;
    out.add(id, '', { description: op.description, deprecated: op.deprecated });
    const parameters = effectiveParameters(doc, item.parameters, op.parameters);
    const names = uniqueHeaderNames(parameters);
    if (names.size) saveHeaders?.set(id, names);
    for (const p of parameters) {
      if (ignoredHeaderParameter(p)) continue;
      const key = p.in === 'header' ? p.name.toLowerCase() : null;
      const alias = names.get(key) ? currentHeaders?.get(id)?.get(key) : null;
      const label = `${id} ${p.in} ${alias ?? p.name}`, entry = Object.values(p.content ?? {})[0];
      const schema = at(doc, p.schema ?? entry?.schema);
      // A named example set or an explicit null also masks the schema example.
      const exampleSource = [p, entry].find(source => source && (Object.hasOwn(source, 'example') || Object.hasOwn(source, 'examples'))) ?? schema;
      out.add(label, p.name, { description: p.description ?? schema?.description, default: schema?.default, example: exampleSource?.example, deprecated: p.deprecated ?? schema?.deprecated });
      walk(doc, schema?.items, `${label}[]`, '', out);
    }
    walk(doc, media(at(doc, op.requestBody)?.content)?.schema, `${id} request `, '', out);
    const codes = slots?.get(id);
    const responses = codes ? [...codes].map(code => [code, successAt(op.responses, code)]) : successes(op.responses);
    for (const [code, response] of responses) {
      if (!response) continue;
      const prefix = codes?.size > 1 ? `${id} response ${code} ` : `${id} response `;
      walk(doc, media(at(doc, response)?.content)?.schema, prefix, '', out);
      readOnly(out, prefix, use?.fields?.[id]);
    }
  }
  return out.all;
}

function jsonPositions(text, use) {
  const doc = JSON.parse(text), out = positions();
  walk(doc, doc, '', '', out);
  readOnly(out, '', use?.fields);
  return out.all;
}

/** Protobuf는 주석이 설명이다. */
function protoPositions(text, use) {
  const root = new protobuf.Root(), { package: name } = protobuf.parse(text, root, { keepCase: true, alternateCommentMode: true }), out = positions();
  const reads = reader(use?.fields);
  const visit = (type, path, seen) => {
    out.add(path, path.split('.').at(-1), { description: type.comment, deprecated: type.options?.deprecated });
    for (const field of type.fieldsArray) {
      const next = path ? `${path}.${field.name}` : field.name;
      if (!reads(next)) continue;
      out.add(next, field.name, { description: field.comment, deprecated: field.options?.deprecated });
      let inner;
      try { inner = field.resolve().resolvedType; } catch { inner = undefined; }
      if (inner instanceof protobuf.Enum) out.add(next, field.name, { description: inner.comment });
      else if (inner && !seen.includes(inner) && seen.length < DEPTH) visit(inner, next, [...seen, inner]);
    }
  };
  visit(mainMessage(root, name), '', []);
  return out.all;
}

/** 쿼리를 주면 그 쿼리가 고른 필드와 인자만, 주지 않으면 전체 */
function graphqlPositions(text, use) {
  const { buildSchema, getNamedType, isInputObjectType, parse: parseQuery, TypeInfo, visit, visitWithTypeInfo } = graphql();
  const schema = buildSchema(text), out = positions();
  const value = (x) => ({ description: x.description, default: x.defaultValue, deprecated: x.deprecationReason });
  const input = (type, seen = []) => {
    const t = getNamedType(type);
    if (!isInputObjectType(t) || seen.includes(t) || seen.length > DEPTH) return;
    for (const field of Object.values(t.getFields())) { out.add(`${t.name}.${field.name}`, field.name, value(field)); input(field.type, [...seen, t]); }
  };
  const field = (parent, f) => {
    const label = `${parent.name}.${f.name}`;
    out.add(label, f.name, { description: f.description, deprecated: f.deprecationReason });
    for (const a of f.args) { out.add(`${label}(${a.name})`, a.name, value(a)); input(a.type); }
  };
  if (use?.queries) {
    const types = new TypeInfo(schema);
    for (const query of use.queries) {
      let document;
      try { document = parseQuery(query.text); } catch { continue; }
      visit(document, visitWithTypeInfo(types, { Field() { const parent = types.getParentType(), f = types.getFieldDef(); if (parent && f && !f.name.startsWith('__')) field(parent, f); } }));
    }
  } else {
    for (const t of Object.values(schema.getTypeMap())) if (!t.name.startsWith('__') && t.getFields && !isInputObjectType(t)) for (const f of Object.values(t.getFields())) field(t, f);
  }
  return out.all;
}

const READERS = { OPENAPI: restPositions, JSON: jsonPositions, PROTOBUF: protoPositions, GRAPHQL: graphqlPositions };

/** use가 부르는 API와 읽는 필드 가운데 deprecated인 자리. 보내는 값은 실제로 보내는지 알 수 없어 넣지 않는다. 읽지 못하는 본문이면 비어 있다. */
export function deprecatedIn(contract, use) {
  if (!READERS[contract.type] || !/deprecated/.test(contract.content)) return [];
  let all;
  try { all = READERS[contract.type](contract.content, use); } catch { return []; }
  return [...all].filter(([label, { values }]) => values.deprecated && (contract.type !== 'OPENAPI' || /^\S+( response .*)?$/.test(label))).map(([label]) => label.replace(' response ', ' ') || '(message)');
}

export const deprecatedNote = (places) => `The provider marked these as deprecated and plans to remove them: ${places.slice(0, 5).join(', ')}${places.length > 5 ? ` and ${places.length - 5} more` : ''}. Their descriptions in the spec may name a replacement.`;

/**
 * 두 버전에서 글이 달라진 곳. 같은 스키마를 여러 API가 쓰면 같은 변경이 반복되므로 이름, 종류, 이전 글, 새 글이 같으면 하나로 묶는다.
 * use를 주면 그 서비스가 쓰는 API와 필드만 본다. 본문을 읽지 못하면 null이다. 변경이 없는 것과 구분한다.
 */
export function meaningChanges(after, before, use) {
  const read = READERS[after.type];
  if (!read || !before) return [];
  let now, was;
  try {
    const slots = after.type === 'OPENAPI' ? responseSlots(after.content, before.content) : undefined;
    // Align only the old labels. The current spelling still supplies the display text and key.
    const headers = new Map();
    now = read(after.content, use, { slots, saveHeaders: headers });
    was = read(before.content, use, { slots, currentHeaders: headers });
  } catch { return null; }
  const found = new Map();
  for (const [label, { leaf, values, read: mine }] of now) {
    const old = was.get(label);
    if (!old) continue;
    for (const kind of KINDS) {
      const [a, b] = [old.values[kind], values[kind]];
      // 표시와 key에는 적힌 글 전체를 쓰고, 달라졌는지는 그 서비스가 읽는 부분으로 본다.
      if (a === b || (mine && old.read && old.read[kind] === mine[kind])) continue;
      const key = `m-${createHash('sha256').update(JSON.stringify([after.artifactId, leaf, kind, a ?? null, b ?? null])).digest('hex').slice(0, 12)}`;
      const change = found.get(key) ?? found.set(key, { key, kind, at: [], ...(a !== undefined && { before: a }), ...(b !== undefined && { after: b }) }).get(key);
      change.at.push(label || '(message)');
    }
  }
  return [...found.values()];
}
