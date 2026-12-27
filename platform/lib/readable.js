// 규칙 검사와 영향 확인이 읽다가 내부 오류를 내는 형태의 스펙을 먼저 찾아, 파일과 위치를 알린다.
import protobuf from 'protobufjs';
import { parseDocument } from 'yaml';
import { fail } from './fail.js';
import { pointed, refKeys, target } from './contracts/openapi.js';
import { unreadable } from './text.js';
import { lineReader } from './overlay.js';

export const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];
const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const isText = (v) => typeof v === 'string' && v !== '';
const missing = (at, what) => ({ at, message: `${at.join('.')} ${what}` });

/** ojak이 읽는 AsyncAPI의 항목. 토픽과 구독은 다른 명령도 모두 읽으므로 빠진 것이 있으면 어떤 명령도 실행할 수 없다. */
function wrongAsyncapi(doc) {
  if (!/^3\./.test(String(doc.asyncapi))) return { at: ['asyncapi'], message: `ojak reads AsyncAPI 3, but this document is ${doc.asyncapi === undefined ? 'not marked with a version. Write asyncapi: 3.0.0 at the top' : doc.asyncapi}` };
  if (!isMap(doc.info)) return missing(['info'], 'is missing. Write title, version and contact.name under it');
  if (doc.info.contact !== undefined && !isMap(doc.info.contact)) return missing(['info', 'contact'], 'must have a name under it');
  for (const kind of ['channels', 'operations', 'components']) if (doc[kind] !== undefined && doc[kind] !== null && !isMap(doc[kind])) return missing([kind], 'must be a list of names and values');
  const addresses = new Map();
  for (const [name, channel] of Object.entries(doc.channels ?? {})) {
    if (!isMap(channel)) return missing(['channels', name], 'is not a channel. Write its address under it or remove the line');
    if (!isText(channel.address)) return missing(['channels', name, 'address'], 'is missing. Write the topic name');
    if (addresses.has(channel.address)) return missing(['channels', name, 'address'], `is ${channel.address}, which channels.${addresses.get(channel.address)} already uses. Write each topic once`);
    addresses.set(channel.address, name);
    if (channel.messages === undefined) continue;
    const refs = isMap(channel.messages) ? Object.values(channel.messages) : [];
    if (!refs.length || !refs.every((m) => isText(m?.$ref) && m.$ref.startsWith('#/components/messages/'))) return missing(['channels', name, 'messages'], "must name messages with $ref: '#/components/messages/<name>'");
  }
  for (const [name, operation] of Object.entries(doc.operations ?? {})) {
    if (!isMap(operation)) return missing(['operations', name], 'is not an operation. Write its action and channel under it or remove the line');
    if (!['send', 'receive'].includes(operation.action)) return missing(['operations', name, 'action'], 'must be send or receive');
    if (!isText(operation.channel?.$ref) || !operation.channel.$ref.startsWith('#/channels/')) return missing(['operations', name, 'channel'], "must name a channel with $ref: '#/channels/<name>'");
  }
  for (const [name, message] of Object.entries(doc.components?.messages ?? {})) {
    const at = ['components', 'messages', name], kafka = message?.bindings?.kafka;
    if (!isMap(message)) return missing(at, 'is not a message. Write its name and payload under it or remove the line');
    if (!isText(message.name)) return missing([...at, 'name'], 'is missing. Write the topic name');
    if (kafka?.key !== undefined && !isText(kafka.key?.description)) return missing([...at, 'bindings', 'kafka', 'key'], 'needs the name of the key field in description');
  }
  return undefined;
}

function wrongParameters(node, at) {
  if (node.parameters === undefined) return undefined;
  if (!(Array.isArray(node.parameters) && node.parameters.every(isMap))) return missing([...at, 'parameters'], 'must be a list of parameters');
  const i = node.parameters.findIndex((p) => p.$ref === undefined && !(isText(p.name) && ['path', 'query', 'header', 'cookie'].includes(p.in)));
  return i < 0 ? undefined : missing([...at, 'parameters', i], 'needs a name, and in as path, query, header or cookie');
}
/** 문서 전체나 operation에 적은 인증. 없는 방식을 적으면 레지스트리와 생성기가 스펙을 읽지 못한다. */
function wrongSecurity(node, at, schemes) {
  if (node.security === undefined) return undefined;
  if (!(Array.isArray(node.security) && node.security.every((one) => isMap(one) && Object.values(one).every((scopes) => isList(scopes) && scopes.every(isText))))) return missing([...at, 'security'], 'must be a list of security requirements, such as - serviceKey: []');
  const unknown = node.security.flatMap(Object.keys).find((name) => !Object.hasOwn(schemes, name));
  return unknown === undefined ? undefined : missing([...at, 'security'], `names ${unknown}, which is not in components.securitySchemes`);
}
function wrongSchemes(schemes) {
  if (schemes !== undefined && !isMap(schemes)) return missing(['components', 'securitySchemes'], 'must be a list of names, each with its type');
  for (const [name, scheme] of Object.entries(schemes ?? {})) {
    const at = ['components', 'securitySchemes', name];
    if (!isMap(scheme)) return missing(at, 'must have a type under it');
    if (scheme.$ref !== undefined) continue;
    if (!isText(scheme.type)) return missing([...at, 'type'], 'is missing. Write apiKey, http, oauth2 or openIdConnect');
    for (const key of scheme.type === 'apiKey' ? ['name', 'in'] : scheme.type === 'http' ? ['scheme'] : []) if (!isText(scheme[key])) return missing([...at, key], 'is missing');
  }
  return undefined;
}

/** 규칙과 영향 확인이 읽는 OpenAPI operation의 항목 */
function wrongOperation(op, at, schemes) {
  if (op.operationId !== undefined && !isText(op.operationId)) return missing([...at, 'operationId'], 'must be a name');
  const parameters = wrongParameters(op, at);
  if (parameters) return parameters;
  const callers = op['x-allowed-callers'];
  if (callers !== undefined && !(Array.isArray(callers) && callers.every(isText))) return missing([...at, 'x-allowed-callers'], 'must be a list of service names, such as [order, claim]');
  const security = wrongSecurity(op, at, schemes);
  if (security) return security;
  if (!isMap(op.responses) || !Object.keys(op.responses).length) return missing([...at, 'responses'], 'is missing. Write at least one response');
  for (const [status, response] of Object.entries(op.responses)) {
    if (!isMap(response)) return missing([...at, 'responses', status], 'is not a response. Write its description under it');
    for (const [type, media] of Object.entries(response.content ?? {})) if (!isMap(media)) return missing([...at, 'responses', status, 'content', type], 'must have a schema under it');
  }
  for (const [type, media] of Object.entries(op.requestBody?.content ?? {})) if (!isMap(media)) return missing([...at, 'requestBody', 'content', type], 'must have a schema under it');
  return undefined;
}

const isList = (v) => Array.isArray(v), isSchema = (v) => isMap(v) || typeof v === 'boolean';
/** 스키마의 낱말마다 있어야 하는 형태. 형태가 다르면 비교와 코드 생성이 읽지 못한다. */
const SCHEMA = {
  type: [(v) => isText(v) || (isList(v) && v.length > 0 && v.every(isText)), 'must be a type name such as string'],
  properties: [(v) => isMap(v) && Object.values(v).every(isSchema), 'must be a list of field names, each with its schema'],
  required: [(v) => isList(v) && v.every(isText), 'must be a list of field names, such as [id, name]'],
  enum: [isList, 'must be a list of values'],
  items: [(v) => isSchema(v) || (isList(v) && v.every(isSchema)), 'must be a schema'],
  additionalProperties: [isSchema, 'must be true, false or a schema'],
  ...Object.fromEntries(['allOf', 'oneOf', 'anyOf'].map((key) => [key, [(v) => isList(v) && v.length > 0 && v.every(isSchema), 'must be a list of schemas']])),
};
/** 스키마가 놓이는 자리의 이름. 그 안의 낱말만 위의 형태를 확인한다. */
export const HOLDS_ONE = ['schema', 'items', 'additionalProperties', 'payload'], HOLDS_LIST = ['allOf', 'oneOf', 'anyOf'], HOLDS_NAMED = ['properties', 'schemas', '$defs', 'definitions'];

function wrongSchema(doc, type) {
  const seen = new Set();
  const schema = (node, at) => {
    if (!isMap(node) || seen.has(node)) return undefined;
    seen.add(node);
    for (const [key, [fits, message]] of Object.entries(SCHEMA)) if (Object.hasOwn(node, key) && !fits(node[key])) return missing([...at, key], message);
    return below(node, at);
  };
  const first = (list) => { for (const run of list) { const wrong = run(); if (wrong) return wrong; } return undefined; };
  const below = (node, at) => first(Object.entries(node ?? {}).filter(([key, value]) => value !== null && typeof value === 'object' && !key.startsWith('x-') && !['example', 'examples', 'default', 'enum', 'const'].includes(key)).map(([key, value]) => () => {
    const next = [...at, isList(node) ? Number(key) : key];
    if (HOLDS_ONE.includes(key)) return schema(value, next);
    if (HOLDS_LIST.includes(key) && isList(value)) return first(value.map((v, i) => () => schema(v, [...next, i])));
    if (HOLDS_NAMED.includes(key)) return first(Object.entries(value).map(([name, v]) => () => schema(v, [...next, name])));
    return below(value, next);
  }));
  return type === 'JSON' ? schema(doc, []) : below(doc, []);
}

function found(doc, type) {
  if (type === 'JSON') return wrongSchema(doc, type) ?? wrongRef(doc, type);
  if (type === 'ASYNCAPI') { const wrong = wrongAsyncapi(doc); if (wrong) return wrong; }
  if (type === 'OPENAPI') {
    if (!/^3\.[01](\.|$)/.test(String(doc.openapi))) return { at: [doc.swagger === undefined ? 'openapi' : 'swagger'], message: `ojak reads OpenAPI 3.0 and 3.1, but this document is ${doc.openapi === undefined ? `${doc.swagger === undefined ? 'not marked with a version. Write openapi: 3.0.3 at the top' : `Swagger ${doc.swagger}. Convert it to OpenAPI 3.0`}` : `${doc.openapi}`}` };
    if (doc.components !== undefined && !isMap(doc.components)) return missing(['components'], 'must be a list of names and values');
    const schemes = doc.components?.securitySchemes, first = wrongSchemes(schemes) ?? wrongSecurity(doc, [], schemes ?? {});
    if (first) return first;
    for (const [path, item] of Object.entries(isMap(doc.paths) ? doc.paths : {})) {
      if (path.startsWith('x-')) continue;
      if (!isMap(item)) return { at: ['paths', path], message: item === null ? `paths.${path} is empty. Write the operation or remove the line` : `paths.${path} is not a path item. Write its operations under it or remove the line` };
      const shared = wrongParameters(item, ['paths', path]);
      if (shared) return shared;
      for (const method of METHODS) if (Object.hasOwn(item, method) && !isMap(item[method])) return { at: ['paths', path, method], message: item[method] === null ? `paths.${path}.${method} is empty. Write the operation or remove the line` : `paths.${path}.${method} is not an operation. Write operationId and responses under it` };
      for (const method of METHODS) if (Object.hasOwn(item, method)) { const wrong = wrongOperation(item[method], ['paths', path, method], schemes ?? {}); if (wrong) return wrong; }
    }
  }
  return wrongSchema(doc, type) ?? wrongRef(doc, type) ?? (type === 'OPENAPI' ? wrongOperations(doc) : undefined);
}

/** 읽을 수 없는 $ref. 문서 안에 없거나, 다른 파일에 있거나, 서로를 가리키기만 해서 내용이 없다. AsyncAPI는 이벤트 스키마 파일을 가리킬 수 있다. */
function wrongRef(doc, type) {
  const problem = (ref) => {
    if (!ref.startsWith('#')) return type === 'ASYNCAPI' ? undefined : `refers to another file: ${ref}. ojak reads one file for each contract, so write the schema in this document`;
    const passed = [];
    for (let next = ref; typeof next === 'string' && next !== '#'; next = pointed(doc, next)?.$ref) {
      if (passed.includes(next)) return `only refers back to itself: ${ref}`;
      passed.push(next);
      if (refKeys(next).length < 2 || pointed(doc, next) === undefined) return `refers to a schema that does not exist: ${next}`;
    }
    return undefined;
  };
  const seen = new Set();
  const walk = (node, at, named) => {
    if (!node || typeof node !== 'object' || seen.has(node)) return undefined;
    seen.add(node);
    for (const [key, value] of Object.entries(node)) {
      // 예시와 확장 필드의 값은 스펙의 참조가 아니다. 필드 이름이 example일 수는 있다.
      if (!named && (['example', 'examples', 'default', 'enum', 'const'].includes(key) || key.startsWith('x-'))) continue;
      if (key === '<<') return missing(at, 'uses << to merge a mapping, which YAML 1.2 does not have. Write the values here, or combine schemas with allOf');
      if (key === '$ref' && !named) {
        const message = typeof value === 'string' ? problem(value) : 'must be a reference such as #/components/schemas/Name';
        if (message) return typeof value === 'string' ? { at: [...at, key], message: `${at.join('.')} ${message}` } : missing([...at, key], message);
      }
      const inner = walk(value, [...at, Array.isArray(node) ? Number(key) : key], !named && !Array.isArray(node) && HOLDS_NAMED.includes(key));
      if (inner) return inner;
    }
    return undefined;
  };
  return walk(doc, []);
}

/** 같은 이름이나 주소의 API가 둘이면 어느 것을 쓰는지 정할 수 없고, 설명하지 않은 경로 변수가 있으면 코드를 만들 수 없다. */
function wrongOperations(doc) {
  const ids = new Map(), addresses = new Map();
  for (const [path, item] of Object.entries(isMap(doc.paths) ? doc.paths : {}).filter(([p]) => !p.startsWith('x-'))) {
    if (item.$ref !== undefined) return missing(['paths', path], 'uses $ref. ojak does not read it, so write the operations here');
    for (const method of METHODS.filter((m) => item[m])) {
      const op = item[method], at = ['paths', path, method], address = `${method} ${path.replace(/\{[^}]*\}/g, '{}')}`;
      if (op.operationId && ids.has(op.operationId)) return missing([...at, 'operationId'], `is ${op.operationId}, which ${ids.get(op.operationId)} already uses. Give each operation its own name`);
      if (addresses.has(address)) return missing(at, `has the same address as ${addresses.get(address)}. Only the names of the path variables differ`);
      if (op.operationId) ids.set(op.operationId, `${method.toUpperCase()} ${path}`);
      addresses.set(address, `${method.toUpperCase()} ${path}`);
      const described = [...(item.parameters ?? []), ...(op.parameters ?? [])].map((p) => target(p, doc)).filter((p) => p?.in === 'path').map((p) => p.name);
      const lost = [...path.matchAll(/\{([^}]*)\}/g)].map(([, name]) => name).find((name) => !described.includes(name));
      if (lost !== undefined) return missing([...at], `does not describe the path variable ${lost}. Add it to parameters with in: path`);
    }
  }
  return undefined;
}

function fromJson(c, text) {
  try { return JSON.parse(text); } catch (e) { return fail(unreadable(`specs/${c.file}`, text, undefined, `Cannot read the JSON: ${e.message.split('\n')[0]}`)); }
}

/** 읽을 수 없는 OpenAPI, AsyncAPI나 JSON Schema면 고칠 곳을 한 줄로 알리고 멈춘다. */
/** 빈 파일이나 글, 목록만 있는 파일은 계약이 아니다. */
export function requireMap(c, doc) {
  if (!isMap(doc)) fail(`specs/${c.file}:1 ${doc === null || doc === undefined ? 'This file is empty. Write the contract or delete the file' : 'This file is not a contract. It must be a list of names and values'}`);
}

/**
 * 파일 하나의 메시지들이 reserved로 막을 수 있는 번호의 수. Apicurio(3.4.1 확인)는 등록하고 비교할 때 범위를 번호 하나하나로 펼쳐,
 * reserved 100 to max 한 줄이면 메모리를 다 쓰고 멈춘다. 등록된 버전도 함께 펼쳐 비교하므로 여유를 두었다. enum의 reserved와 extensions는 펼치지 않는다.
 */
const RESERVED_LIMIT = 10_000;
/** 레지스트리가 감당하지 못할 만큼 넓은 reserved와 줄 */
function wideReserved(types, lineOf) {
  const ranges = types.flatMap((t) => (t.reserved ?? []).filter(Array.isArray)), size = ([from, to]) => to - from + 1;
  const total = ranges.reduce((sum, r) => sum + size(r), 0);
  if (total <= RESERVED_LIMIT) return undefined;
  const [from] = ranges.reduce((a, b) => (size(b) > size(a) ? b : a));
  return { line: lineOf(new RegExp(`\\breserved\\b.*\\b${from}\\s+to\\b`)) || lineOf(/^\s*reserved\b.*\bto\b/) || 1, message: `reserves ${total.toLocaleString('en-US')} field numbers. ojak allows ${RESERVED_LIMIT.toLocaleString('en-US')} in one file, because the registry stores every number of a range and can run out of memory. Reserve only the numbers of the fields you removed, such as reserved 4, 7 to 9;` };
}

/** Protobuf 파일을 읽을 수 없는 이유와 줄. 이벤트의 본문이 될 메시지와 타입까지 본다. */
function wrongProto(text) {
  const root = new protobuf.Root(), lineOf = (pattern) => text.split('\n').findIndex((l) => pattern.test(l)) + 1;
  let name;
  try { ({ package: name } = protobuf.parse(text, root, { keepCase: true })); } catch (e) {
    const [, message, line] = /^(.*?)(?: \(line (\d+)\))?$/s.exec(e.message);
    return { line: Number(line) || 1, message: `Cannot read the Protobuf: ${message}` };
  }
  if (!name) return { line: 1, message: 'has no package. Write package <name>; under the syntax line' };
  const types = root.lookup(name).nestedArray.filter((n) => n instanceof protobuf.Type);
  if (!types.length) return { line: lineOf(/^\s*package\s/), message: 'has no message. Write the event as a message' };
  const each = (type) => [type, ...type.nestedArray.filter((n) => n instanceof protobuf.Type).flatMap(each)];
  const all = types.flatMap(each), wide = wideReserved(all, lineOf);
  if (wide) return wide;
  for (const type of all) for (const field of type.fieldsArray) {
    if (protobuf.types.basic[field.type] !== undefined || field.type === 'bytes' || field.type === 'google.protobuf.Timestamp' || type.lookup(field.type)) continue;
    return { line: lineOf(new RegExp(`\\b${field.name}\\s*=\\s*${field.id}\\b`)) || 1, message: field.type.startsWith('google.protobuf.')
      ? `ojak cannot read the type of ${type.name}.${field.name}: ${field.type}. The only Google type it reads is google.protobuf.Timestamp. Use a scalar type, or a message in this file`
      : `The type of ${type.name}.${field.name} is not in this file: ${field.type}. ojak reads one file for each contract, so write the message here` };
  }
  return undefined;
}

export function requireReadable(contracts, docs = new Map()) {
  for (const c of contracts) {
    if (c.type === 'PROTOBUF') { const wrong = wrongProto(c.content); if (wrong) fail(unreadable(`specs/${c.file}`, c.content, wrong.line, wrong.message)); }
    if (!['OPENAPI', 'ASYNCAPI', 'JSON'].includes(c.type)) continue;
    const text = c.source ?? c.content, doc = docs.get(c.artifactId) ?? (c.type === 'JSON' ? fromJson(c, text) : parseDocument(text).toJS());
    requireMap(c, doc);
    const wrong = found(doc, c.type);
    if (wrong) fail(`specs/${c.file}:${lineReader(text)(wrong.at)} ${wrong.message}`);
  }
}
