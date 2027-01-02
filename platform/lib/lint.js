// 구조가 맞아도 메시지를 읽지 못하거나 규정에 어긋나는 계약을 찾는다. 규칙의 값은 policy.yaml에 있다.
import { existsSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { eventSchema, protoSchema, resolve } from './compatibility/compat.js';
import { ownerOf, TOPIC, TOPIC_FORM } from './names.js';
import { parseDocument } from 'yaml';
import { didYouMean } from './discovery/near.js';
import { locator, overlayOf, starter } from './overlay.js';
import { topFields } from './contracts/fields.js';
import { topicCountProblems } from './events/topicmodel.js';
import { mistakes } from './mistakes.js';
import { deliveryProblems, policy } from './policy.js';
import { METHODS, requireReadable } from './readable.js';
import { successes, target } from './contracts/openapi.js';
import { messageFormat } from './contracts/asyncapi.js';
import { unsafe } from './safety.js';
import { LEVELS, privacyFields, unmarked, unmarkedMessage } from './privacy.js';
import { parsed } from './yamldoc.js';

const DAY = 86_400_000;
const say = (message, path, add) => ({ message, path, ...(add && { add }) });

/** 객체와 배열의 항목. 배열의 자리는 숫자로 적는다. */
const items = (node) => (!node || typeof node !== 'object' ? [] : Array.isArray(node) ? node.map((v, i) => [i, v]) : Object.entries(node));
/** node 아래의 모든 항목에 visit(이름, 값, 위치)를 부른다. visit이 true를 돌려주면 그 아래는 보지 않는다. */
function each(node, visit, path = []) {
  for (const [key, value] of items(node)) if (!visit(key, value, [...path, key])) each(value, visit, [...path, key]);
}
/** 문서의 한 자리에 있는 항목마다 check를 부르고 찾은 것을 모은다. */
const at = (path, check) => (context) => items(path.reduce((node, key) => node?.[key], context.doc)).flatMap(([key, value]) => check(value, { ...context, path: [...path, key] }));

const ownerTeam = ({ doc }) => (doc.info && !doc.info.contact?.name ? [say('Name the owning team in info.contact.name', ['info', 'contact', 'name'])] : []);

const usedChannel = (doc, name) => Object.values(doc.operations ?? {}).some((o) => o.channel.$ref.split('/').pop() === name);
/** 문서에 적은 Protobuf 사본이 계약과 같은 뜻인가. 읽을 수 없는 사본은 다른 것으로 본다. */
function sameProtobuf(copy, contract) {
  try { return JSON.stringify(protoSchema(copy)) === JSON.stringify(eventSchema(contract)); } catch { return false; }
}

/** 규칙마다 문서를 받아 어긋나는 곳의 문구와 위치를 돌려준다. */
const asyncapiRules = {
  // 담당 팀, 목적, 메시지 키는 표준 필드에 적고 토픽 설정의 기본값은 policy.yaml에서 채우므로, AsyncAPI에는 확장 필드가 필요 없다.
  extensions: ({ doc }) => {
    const found = [];
    each(doc, (key, _, path) => {
      const extension = String(key).startsWith('x-');
      if (extension) found.push(say(`Extension fields are not used in event specs: ${key}`, path));
      return extension;
    });
    return found;
  },
  'topic-name': at(['channels'], (channel, { path }) => (typeof channel?.address === 'string' && !TOPIC.test(channel.address) ? [say(`The topic name is ${TOPIC_FORM}`, [...path, 'address'])] : [])),
  'owner-team': ownerTeam,
  'topic-config': at(['channels'], (channel, { doc, path, catalog, service }) => {
    const topic = catalog.topics.get(channel.address);
    if (!usedChannel(doc, path.at(-1))) return [say('No operation in this document uses this channel. Add an operation or remove the channel', path)];
    if (ownerOf(channel.address) !== service) return ['bindings', 'messages'].filter((k) => channel[k]).map((k) => say(`Only the service that owns the topic writes ${k}`, [...path, k]));
    if (!channel.messages) return [say('An event that this service publishes needs messages with the message name', path)];
    const [first, ...more] = Object.values(channel.messages).map((ref) => target(ref, doc));
    if (more.length) return [say('A topic carries one kind of message. ojak reads only the first one, so give the others their own topics', [...path, 'messages'])];
    if (first && first.name !== channel.address) return [say(`The message in this topic is named ${first.name}. Write the topic name ${channel.address} in name of the message`, [...path, 'messages'])];
    const { partitions, config } = topic.kafka, limit = policy.retention.max[topic.privacy], found = [];
    const { min } = policy.delivery.partitions, kafka = [...path, 'bindings', 'kafka'];
    for (const { key, message } of topicCountProblems(topic.kafka)) found.push(say(message, [...kafka, key]));
    if (partitions < min) found.push(say(`There must be at least ${min} partitions`, [...kafka, 'partitions']));
    // Keep legacy comma-separated strings, but never split or coerce an AsyncAPI array entry.
    const cleanup = config['cleanup.policy'];
    const validCleanup = Array.isArray(cleanup)
      ? cleanup.length > 0 && cleanup.every((mode) => mode === 'delete' || mode === 'compact')
      : typeof cleanup === 'string' && cleanup.split(',').every((mode) => /^[\t-\r ]*(?:delete|compact)[\t-\r ]*$/.test(mode));
    if (!validCleanup) found.push(say('cleanup.policy must list delete, compact or both, for example [delete, compact]', [...kafka, 'topicConfiguration', 'cleanup.policy']));
    const retention = config['retention.ms'], field = [...kafka, 'topicConfiguration', 'retention.ms'];
    // Kafka parses the planned string as a decimal long, not a JavaScript number.
    const ms = typeof retention === 'string' && /^[\t-\r ]*[+-]?\d+[\t-\r ]*$/.test(retention) ? Number(retention) : retention;
    if (!Number.isSafeInteger(ms)) {
      const detail = typeof retention === 'string' && retention.trim() ? `: ${retention}` : '. Use a whole number, for example 86400000';
      found.push(say(`retention.ms must be a number of milliseconds${detail}`, field));
    } else if (ms < 0 || ms > limit * DAY) {
      found.push(say(`Privacy level ${topic.privacy} allows retention of up to ${limit} days. It is ${Math.round(ms / DAY * 10) / 10} days now (${ms} ms)`, field));
    }
    if (!policy.delivery.compression.includes(config['compression.type'])) found.push(say(`Compression ${config['compression.type']}: some languages cannot read it. Use only ${policy.delivery.compression.join(' or ')}`, [...kafka, 'topicConfiguration', 'compression.type']));
    if (!topic.purpose) found.push(say('Write the purpose of the event in description', path));
    return found;
  }),
  delivery: at(['components', 'messages'], (message, { doc, path, catalog }) => {
    const found = [], { key: { description: key } = {}, schemaIdLocation } = message.bindings?.kafka ?? {}, contract = catalog.byId.get(message.name);
    if (schemaIdLocation === 'payload') found.push(say('Some languages cannot read a message with a schema ID in front of the body. Put only the message in the body', [...path, 'bindings', 'kafka', 'schemaIdLocation']));
    if (!contract) return [...found, say(`There is no schema for ${message.name}. Add it to specs/json-schema or specs/proto`, [...path, 'name'])];
    const names = Object.keys(topFields(eventSchema(contract))).map((n) => n.replaceAll('_', '').toLowerCase());
    if (!key) found.push(say('Name the field used as the message key. Ordering holds only within one key', path));
    else if (!names.includes(key.replaceAll('_', '').toLowerCase())) found.push(say(`The message key ${key} is not in the body`, [...path, 'bindings', 'kafka', 'key']));
    const inline = message.payload?.schema, wanted = contract.type === 'PROTOBUF' ? 'protobuf' : 'json', file = `../${contract.file}`;
    const format = messageFormat(doc, message);
    if (format !== undefined && format !== wanted) {
      const inherited = message.contentType === undefined;
      const field = inherited ? 'defaultContentType' : 'contentType';
      const value = inherited ? doc.defaultContentType : message.contentType;
      const fix = inherited ? `Set contentType to application/${wanted} for ${message.name}` : `Write application/${wanted}`;
      const detail = typeof value === 'string' ? value : 'not a string';
      found.push(say(`${field} is ${detail}, but the schema specs/${contract.file} is ${wanted === 'json' ? 'JSON' : 'Protobuf'}. ${fix}`, inherited ? [field] : [...path, field]));
    }
    // 생성 코드와 레지스트리는 이름으로 찾은 파일을 쓴다. 문서가 다른 스키마를 가리키면 읽는 사람이 다른 내용을 본다.
    if (contract.type === 'JSON' && message.payload?.$ref !== file) found.push(say(`The payload must be $ref: ${file}, the schema of ${message.name}${message.payload?.$ref ? `. It is ${message.payload.$ref}` : ''}`, [...path, 'payload']));
    if (contract.type === 'PROTOBUF' && !sameProtobuf(inline, contract)) found.push(say(`The Protobuf in the document differs from specs/${contract.file}. Run ojak sync`, [...path, 'payload']));
    return found;
  }),
  subscription: at(['operations'], (operation, { doc, path, catalog }) => {
    if (operation?.action !== 'receive') return [];
    const channel = doc.channels[operation.channel.$ref.split('/').pop()], topic = catalog.topics.get(channel.address), found = [];
    if (!topic.owner) found.push(say(`No service publishes this topic: ${channel.address}`, path));
    if (topic.privacy !== 'none' && !operation.description) found.push(say(`Write in description why you receive an event with personal data (${topic.privacy})`, path));
    return found;
  }),
  'one-publisher': at(['channels'], (channel, { path, catalog }) => {
    const publishers = [...new Set(catalog.topics.get(channel.address)?.publishers ?? [])];
    return publishers.length > 1 ? [say(`A topic must have one publisher: ${publishers.join(', ')}`, path)] : [];
  }),
};

const wrongLevel = (level) => `No such privacy level: ${level}. Use one of ${LEVELS.join(', ')}`;
/** 성공 응답 본문에서 필드 자리에 놓이는 스키마. draftFields(compat.js)가 읽는 범위와 같다. $ref는 따라간다. */
function responseFields(doc) {
  const read = new Set(), seen = [new Set(), new Set()];
  const visit = (s, field) => {
    if (!s || typeof s !== 'object' || seen[+field].has(s)) return;
    seen[+field].add(s);
    if (field) read.add(s);
    if (typeof s.$ref === 'string') visit(target(s, doc), field);
    for (const child of Object.values(s.properties ?? {})) visit(child, true);
    visit(s.items, true);
    for (const part of [...(s.allOf ?? []), ...(s.oneOf ?? []), ...(s.anyOf ?? [])]) visit(part, field);
  };
  for (const item of Object.values(doc?.paths ?? {})) for (const op of Object.values(item ?? {})) {
    for (const [, response] of successes(op?.responses)) {
      const content = target(response, doc)?.content;
      for (const media of Object.values(content ?? {})) visit(media.schema, false);
    }
  }
  return read;
}

/** OpenAPI 3.0 문서에 적은 3.1의 표기. 레지스트리가 거절하고 코드도 만들 수 없다. */
function newerSyntax({ doc }) {
  if (!/^3\.0(\.|$)/.test(String(doc.openapi))) return [];
  const found = [], add = (path, what, instead) => found.push(say(`${what} is OpenAPI 3.1 syntax, but this document says ${doc.openapi}. ${instead}, or set openapi: 3.1.0`, path));
  const walk = (node, path, named) => {
    for (const [key, value] of items(node)) {
      const at = [...path, key];
      if (!named && ['example', 'examples', 'default', 'enum'].includes(key)) continue;
      if (!named && key === 'type' && (Array.isArray(value) || value === 'null')) add(at, `type: ${JSON.stringify(value)}`, 'Write one type, and nullable: true if it can be null');
      else if (!named && key === 'const') add(at, 'const', 'Write enum with one value');
      else if (!named && ['exclusiveMinimum', 'exclusiveMaximum'].includes(key) && typeof value === 'number') add(at, `${key}: ${value}`, `Write ${key === 'exclusiveMinimum' ? 'minimum' : 'maximum'}: ${value} and ${key}: true`);
      else walk(value, at, !named && ['properties', 'schemas', 'variables', 'mapping'].includes(key));
    }
  };
  walk(doc.paths, ['paths'], true); walk(doc.components, ['components'], false);
  return found;
}

const openapiRules = {
  'openapi-version': newerSyntax,
  'schema-mistake': ({ doc }) => mistakes(doc),
  // 쓰는 서비스의 코드로 옮겨지는 값이므로 등록하기 전에 막는다.
  'code-safe': ({ doc }) => unsafe(doc),
  'owner-team': ownerTeam,
  'privacy-marked': ({ doc, file }) => {
    const found = [], check = (schema, path) => found.push(...unmarked(schema).map((f) => say(unmarkedMessage(f, `in specs/${overlayOf(file)}`), path, { at: [...path, ...fieldPath(f)], update: '{ x-privacy: direct }' })));
    for (const [name, schema] of items(doc.components?.schemas)) check(schema, ['components', 'schemas', name]);
    // 이름을 붙이지 않고 API의 본문에 바로 적은 스키마
    const inline = (node, path) => each(node, (key, value, at) => { if (key === 'schema') check(value, at); return key === 'schema'; }, path);
    inline(doc.paths, ['paths']); inline(doc.components?.responses, ['components', 'responses']); inline(doc.components?.requestBodies, ['components', 'requestBodies']);
    return found;
  },
  'privacy-level': ({ doc }) => {
    const found = [];
    each(doc, (key, level, path) => { if (key === 'x-privacy' && !LEVELS.includes(level)) found.push(say(wrongLevel(level), path)); });
    return found;
  },
  // 응답 필드의 x-draft는 요청한 서비스를 적는다. 비어 있으면 누가 확인할지 알 수 없다.
  'draft-field': ({ doc }) => {
    const found = [], read = responseFields(doc);
    const check = (schema, path) => {
      const mark = schema?.['x-draft'];
      if (mark === undefined) return;
      if (!(Array.isArray(mark) && mark.length)) found.push(say('x-draft takes a list of service names', [...path, 'x-draft']));
      else if (!read.has(schema)) found.push(say('x-draft on a field works only inside the body of a successful (2xx) response. Approval and the deployment check do not read it here', [...path, 'x-draft']));
    };
    const walk = (node, path, depth) => {
      if (!node || typeof node !== 'object' || depth > 40) return;
      for (const [name, schema] of Object.entries(node.properties ?? {})) check(schema, [...path, 'properties', name]);
      check(node.additionalProperties, [...path, 'additionalProperties']);
      for (const [key, value] of Object.entries(node)) walk(value, [...path, key], depth + 1);
    };
    walk(doc, [], 0);
    return found;
  },
  // 섶다리는 제목과 버전으로 스펙을 구분한다. 코드에서 만든 스펙은 제목이 모두 OpenAPI definition이기 쉽다.
  'same-title': ({ doc, catalog, service }) => {
    const same = [...catalog.docs].find(([id, other]) => id.endsWith('-openapi') && id !== `${service}-openapi` && other?.info?.title === doc.info?.title && String(other.info.version) === String(doc.info.version));
    return same ? [say(`${same[0]} has the same title and version (${doc.info.title} ${doc.info.version}). The mock server tells specs apart by these, so one would replace the other. Write the name of the service in info.title`, ['info', 'title'])] : [];
  },
  // 경로에 함께 적은 parameters나 summary는 API가 아니다.
  'operation-access': ({ doc, ...context }) => items(doc.paths).flatMap(([path, item]) => METHODS.filter((m) => item[m]).flatMap((m) => operationAccess(item[m], { ...context, doc, shared: item.parameters ?? [], path: ['paths', path, m] }))),
};

function operationAccess(op, { doc, path, shared }) {
  const found = [];
  if (!op.operationId) found.push(say('operationId is required', path));
  for (const k of ['x-allowed-callers', 'x-draft']) if (op[k] && !(Array.isArray(op[k]) && op[k].length)) found.push(say(`${k} takes a list of service names`, [...path, k]));
  const body = successes(op.responses).flatMap(([, r]) => Object.values(target(r, doc)?.content ?? {})).map((c) => resolve(c.schema, doc));
  // 요청으로 보낸 값을 그대로 돌려주는 것은 새로 알려 주는 정보가 아니다.
  const sent = Object.values(target(op.requestBody, doc)?.content ?? {}).flatMap((c) => privacyFields(resolve(c.schema, doc))).map((f) => f.path);
  const direct = body.flatMap((b) => privacyFields(b)).filter((f) => f.level === 'direct' && !sent.includes(f.path));
  // 본인의 토큰만 받는 API는 게이트웨이가 토큰에서 누구인지 확인해 헤더로 넘기므로, 헤더를 필수로 받는 것과 같은 확인으로 본다.
  const { header, tokens } = policy.identity, accepted = op.security ?? doc.security ?? [], schemes = doc.components?.securitySchemes;
  const personal = (name) => tokens.includes(name) && schemes?.[name]?.type === 'http' && schemes[name].scheme === 'bearer';
  const self = (header && [...shared, ...(op.parameters ?? [])].map((p) => target(p, doc)).some((p) => p?.in === 'header' && p.name.toLowerCase() === header.toLowerCase() && p.required))
    || (accepted.length > 0 && accepted.every((one) => Object.keys(one).some(personal)));
  if (direct.length && !op['x-allowed-callers'] && !self) found.push(say(`An API that returns personal data needs callers set with x-allowed-callers, or a check of whose data is asked for (${[header && `a required ${header} header`, tokens.length && `only ${tokens.join(' or ')}`].filter(Boolean).join(', or ') || 'identity in platform/policy.yaml'}): ${direct.map((f) => f.path).join(', ')}`, path, { at: path, update: '{ x-allowed-callers: [<service that may call it>] }' }));
  return found;
}

/** ownerEmail, items[].email처럼 적은 필드의 스키마 안 위치 */
const fieldPath = (field) => field.split('.').flatMap((part) => {
  const [, name, rest] = /^(.*?)((?:\[\]|\{\})*)$/.exec(part);
  return [...(name ? ['properties', name] : []), ...(rest.match(/\[\]|\{\}/g) ?? []).map((mark) => (mark === '[]' ? 'items' : 'additionalProperties'))];
});

/** 확장 필드에 적은 서비스 이름. 이름이 틀리면 부르려던 서비스가 막히거나, 승인할 사람을 찾지 못한다. */
function unknownNames(c, services) {
  const found = [], known = [...services], locate = locator(c);
  each(parsed(c.content), (key, names, path) => {
    if (!['x-allowed-callers', 'x-draft'].includes(key) || !Array.isArray(names)) return false;
    for (const name of names) if (typeof name === 'string' && !services.has(name)) found.push({ ...locate(path), rule: 'unknown-service', message: `${key} names ${name}, but there is no such service.${didYouMean(name, known)} If the name is right, add the service under repositories in platform/policy.yaml` });
    return true;
  });
  return found;
}

/** 계약 하나의 위반. 스펙이 너무 커서 규칙이 끝까지 읽지 못하면 그것만 알린다. */
function violations(catalog, c) {
  const rules = c.type === 'ASYNCAPI' ? asyncapiRules : openapiRules, context = { doc: parsed(c.content), catalog, service: c.owner, file: c.file }, locate = locator(c);
  try {
    return Object.entries(rules).flatMap(([rule, check]) => check(context).map(({ message, path, add }) => ({ ...locate(path), rule, message, ...(add && c.overlay === null && { add }) })));
  } catch (e) {
    if (!e.expected) throw e;
    return [{ file: c.file, line: 1, rule: 'schema-size', message: e.message }];
  }
}

/** 계약으로 적었다고 볼 확장자. 설명 문서와 메모, patch나 병합 도구가 남기는 파일은 검사하지 않는다. */
const CONTRACT = /\.(ya?ml|json|graphqls?|gql|proto)$/i;
/** specs/에 있지만 ojak이 계약으로 읽지 않는 파일. 하위 폴더나 다른 확장자에 두면 등록도 검사도 되지 않는다. */
function unread(root, own) {
  const specs = `${root.replace(/\/$/, '')}/specs`;
  if (!existsSync(specs)) return [];
  const read = new Set(own.flatMap((c) => [c.file, ...(c.type === 'OPENAPI' ? [c.file.replace(/\.yaml$/, '.overlay.yaml')] : [])]));
  return readdirSync(specs, { recursive: true, withFileTypes: true }).filter((e) => !e.isDirectory() && !e.name.startsWith('.') && CONTRACT.test(e.name))
    .map((e) => relative(specs, join(e.parentPath, e.name)).replaceAll(sep, '/')).filter((file) => !read.has(file)).sort();
}

/** 자리는 맞지만 확장자가 다른 OpenAPI와 AsyncAPI */
const RENAMED = /^(openapi|asyncapi)\/(?!.*\.overlay\.)[^/]+\.(?:yml|json)$/;
/** 파일 이름이 가리키는 서비스. policy.yaml에 저장소별 서비스를 적지 않았으면 확인할 목록이 없다. */
function knownServices(catalog) {
  const listed = Object.values(policy.repositories).flat();
  return listed.length ? new Set([...listed, ...Object.keys(policy.approval.services), ...catalog.projects.map((p) => p.name)]) : null;
}

/** only를 주면 그 계약만 검사한다. 저장소 전체를 보는 검사(읽지 않는 파일, ojak.yaml)는 빼고 초안 검사에 쓴다. */
export async function lint(catalog, only) {
  const checked = (c) => !only || c.artifactId === only;
  requireReadable(catalog.contracts.filter(checked), catalog.draft ? undefined : catalog.docs);
  const problems = [], add = (file, line, rule, message) => problems.push({ file: `specs/${file}`, line, rule, message });
  for (const file of only ? [] : unread(catalog.root, catalog.own)) add(file, 1, 'unread-file', RENAMED.exec(file) ? `ojak reads ${RENAMED.exec(file)[1]} files only with the name <service>.yaml, so this file is neither checked nor published. Save it as YAML with that name` : 'ojak does not read this file, so it is neither checked nor published. Put contracts directly in specs/openapi, specs/asyncapi, specs/graphql or specs/json-schema, or in specs/proto/<prefix>/<service>/v<version>/, and name an overlay after its OpenAPI file');
  const services = knownServices(catalog);
  for (const c of services ? catalog.own.filter(checked) : []) if (!services.has(c.owner)) add(c.file, 1, 'unknown-service', `The file name says the owner is ${c.owner}, but there is no such service. Rename the file after the owning service, or add the service under repositories in platform/policy.yaml`);
  for (const c of catalog.contracts.filter((x) => checked(x) && (x.type === 'ASYNCAPI' || x.type === 'OPENAPI'))) {
    const found = [...violations(catalog, c), ...(services && c.type === 'OPENAPI' && catalog.own.includes(c) ? unknownNames(c, services) : [])].sort((a, b) => a.line - b.line);
    for (const v of found) add(v.file, v.line, v.rule, v.message);
    // 확장 필드를 적을 파일이 아직 없으면 그대로 저장할 수 있는 내용을 함께 준다.
    const text = starter(c, found.flatMap((v) => v.add ?? []));
    if (text) problems.at(-1).create = { file: `specs/${overlayOf(c.file)}`, text };
  }
  for (const c of catalog.contracts.filter((x) => checked(x) && (x.type === 'JSON' || x.type === 'PROTOBUF'))) {
    const schema = eventSchema(c);
    if (c.type === 'JSON') {
      const doc = JSON.parse(c.content), locate = locator(c);
      // JSON은 같은 이름을 두 번 적으면 앞의 것을 말없이 버린다.
      for (const e of parseDocument(c.content).errors) if (e.code === 'DUPLICATE_KEY') add(c.file, e.linePos[0].line, 'schema-mistake', 'This name is written twice in the same object, and only the last one is read. Keep one');
      for (const m of mistakes(doc, 'JSON')) add(c.file, locate(m.path).line, 'schema-mistake', m.message);
      for (const u of unsafe(doc)) add(c.file, locate(u.path).line, 'code-safe', `${u.path.join('.')} ${u.message}`);
    }
    for (const f of unmarked(schema)) add(c.file, 1, 'privacy-marked', unmarkedMessage(f, c.type === 'PROTOBUF' ? 'in an @privacy comment on the field' : 'next to its type'));
    for (const f of privacyFields(schema)) if (!LEVELS.includes(f.level)) add(c.file, 1, 'privacy-level', `${f.path}: ${wrongLevel(f.level)}`);
  }
  for (const p of only ? [] : catalog.projects) {
    for (const message of deliveryProblems(p)) problems.push({ file: p.file, line: 1, rule: 'subscription', message });
  }
  return problems;
}
