// specs/의 계약을 읽고 견주는 일. 계약을 어디에 저장하는지는 모른다.
import { existsSync, globSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { isScalar, parseDocument, visit } from 'yaml';
import { parsed as parse, readYaml } from './yamldoc.js';
import { jsonFile, ownerOf, PROTO_FILES, protoFile, topicOfJson, topicOfProto } from './names.js';
import { readText } from './text.js';
import { overlayOf, readOpenapi } from './overlay.js';
import { capture, declarations, verifySources } from './contract-sources.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
// 분리된 프로젝트의 specs를 우선하고 Ojak 저장소에서는 커머스 예시의 명세를 읽는다.
const defaultSpecs = () => existsSync(`${ROOT}specs`) || !existsSync(`${ROOT}platform/policy.yaml`) ? `${ROOT}specs` : `${ROOT}examples/commerce/specs`;
export const CONTENT_TYPE = { JSON: 'application/json', PROTOBUF: 'application/x-protobuf', OPENAPI: 'application/x-yaml', ASYNCAPI: 'application/x-yaml', GRAPHQL: 'application/graphql' };

/** 이 저장소의 specs/에 있는 계약. AsyncAPI가 스키마를 참조하므로 스키마가 먼저 온다. */
function gather(specs) {
  const sources = declarations(specs), hashes = new Map();
  const text = (file) => capture(sources, hashes, file, () => readText(`${specs}/${file}`));
  const list = (dir, suffix) => (existsSync(`${specs}/${dir}`) ? readdirSync(`${specs}/${dir}`) : []).filter((f) => f.endsWith(suffix)).sort();
  const read = (type, file, artifactId, owner) => ({
    type, file, artifactId, owner, content: text(file),
    contentType: CONTENT_TYPE[type],
  });
  const event = (type, file, id) => read(type, file, id, ownerOf(id));
  const found = [
    ...list('json-schema', '.schema.json').map((f) => event('JSON', `json-schema/${f}`, topicOfJson(f))),
    ...globSync(PROTO_FILES, { cwd: specs }).sort().map((f) => event('PROTOBUF', f, topicOfProto(f))),
    ...list('openapi', '.yaml').filter((f) => !f.endsWith('.overlay.yaml')).map((f) => {
      const c = read('OPENAPI', `openapi/${f}`, `${f.replace('.yaml', '')}-openapi`, f.replace('.yaml', ''));
      const overlay = overlayOf(c.file), overlaid = existsSync(`${specs}/${overlay}`) ? text(overlay) : null;
      return { ...c, ...readOpenapi(specs, c.file, { source: c.content, overlaid }) };
    }),
    ...list('graphql', '.graphql').map((f) => read('GRAPHQL', `graphql/${f}`, `${f.replace('.graphql', '')}-graphql`, f.replace('.graphql', ''))),
    ...list('asyncapi', '.yaml').map((f) => {
      const c = read('ASYNCAPI', `asyncapi/${f}`, `${f.replace('.yaml', '')}-asyncapi`, f.replace('.yaml', ''));
      return { ...c, refs: schemaRefs(c.content, `specs/${c.file}`) };
    }),
  ];
  return { sources, found, hashes };
}

export function contracts(specs = defaultSpecs()) {
  const { sources, found, hashes } = gather(specs);
  verifySources(sources, found, hashes);
  return found;
}

export function sealContracts(specs = defaultSpecs()) {
  const { sources, found, hashes } = gather(specs);
  return verifySources(sources, found, hashes, { seal: true });
}

// Compare decimal values, not their binary64 approximations. Keep exponents
// compact even when the value is outside the range of a JavaScript number.
function decimal(source) {
  const [mantissa, exponent = '0'] = source.toLowerCase().split('e');
  const [whole, fraction = ''] = mantissa.replace(/^-/, '').split('.');
  const digits = (whole + fraction).replace(/^0+/, '');
  if (!digits) return '0';
  let end = digits.length;
  while (digits[end - 1] === '0') end--;
  const power = BigInt(exponent) + BigInt(digits.length - end - fraction.length);
  return (source.startsWith('-') ? '-' : '') + digits.slice(0, end) + (power ? 'e' + power : '');
}

function numberToken(_, value, context) {
  if (typeof value !== 'number' || context.source === String(value)) return value;
  const exact = decimal(context.source);
  // Preserve existing lock digests whenever JSON.stringify can round-trip the number.
  if (Number.isFinite(value) && decimal(String(value)) === exact) return value;
  return JSON.rawJSON(exact);
}

// Ajv validates ordinary numbers, not JSON.rawJSON objects. Flag literals that
// would change value using the same decimal comparison as the contract digest.
export function parseJsonNumbers(text, literals) {
  let rounded = false;
  const value = JSON.parse(text, function (key, v, context) {
    if (typeof v === 'number') {
      rounded ||= numberToken(key, v, context) !== v;
      if (literals && /[.eE]/.test(context.source)) {
        if (!literals.has(this)) literals.set(this, new Map());
        literals.get(this).set(key, context.source);
      }
    }
    return v;
  });
  return { value, rounded };
}

/** 비교할 때 쓰는 본문. JSON은 들여쓰기만 달라도 같은 계약이고, 레지스트리도 들여쓰기를 보존하지 않는다. */
export const canonical = (c) => (c.type === 'JSON' ? JSON.stringify(JSON.parse(c.content, numberToken), null, 2) : c.content.trim());
export const codeFirstComparable = (c) => ['OPENAPI', 'GRAPHQL'].includes(c?.type) && c.authored?.source === 'code-first';
function comparableOpenapi(text) {
  const doc = parseDocument(text, { intAsBigInt: true });
  if (doc.errors.length || doc.warnings.length) return undefined;
  let safe = true;
  visit(doc, {
    // Do not collapse distinct decimal literals through JavaScript rounding.
    Scalar(_, node) { if (typeof node.value === 'number') safe = false; },
    Map(_, node) {
      const names = node.items.map(({ key }) => isScalar(key) && String(key.value));
      if (names.includes(false) || new Set(names).size !== names.length) safe = false;
    },
  });
  return safe ? doc.toJS() : undefined;
}
export function sameContent(a, b) {
  if (a.type !== b.type) return false;
  if (canonical(a) === canonical(b)) return true;
  // The receipt still checks the raw staged bytes. Compare only the parsed
  // representation, preserving fields, definitions, directives and order.
  if (!codeFirstComparable(a) && !codeFirstComparable(b)) return false;
  try {
    if (a.type === 'GRAPHQL') {
      const { parse } = createRequire(import.meta.url)('graphql');
      return isDeepStrictEqual(parse(a.content, { noLocation: true }), parse(b.content, { noLocation: true }));
    }
    const left = comparableOpenapi(a.content), right = comparableOpenapi(b.content);
    return left !== undefined && right !== undefined && isDeepStrictEqual(left, right);
  } catch { return false; }
}

// AsyncAPI Reference Objects contain a string $ref. Examples and schema
// literal values are data, not reference objects. Named maps may have keys
// like "examples" or "default"; their values are still definitions.
const definitionMaps = new Set([
  'channels', 'messages', 'operations', 'servers', 'schemas', 'parameters', 'serverVariables',
  'correlationIds', 'replies', 'replyAddresses', 'securitySchemes', 'externalDocs', 'tags',
  'operationTraits', 'messageTraits', 'serverBindings', 'channelBindings', 'operationBindings',
  'messageBindings', 'properties', 'patternProperties', 'dependentSchemas', '$defs', 'definitions',
]);
const literalFields = new Set(['example', 'examples', 'default', 'enum', 'const']);

export function schemaRefs(text, file) {
  const doc = file ? readYaml(text, file) : parse(text), found = new Set(), seen = [new Set(), new Set()];
  const walk = (node, named = false) => {
    if (!node || typeof node !== 'object' || seen[+named].has(node)) return;
    seen[+named].add(node);
    if (Array.isArray(node)) { for (const item of node) walk(item); return; }
    if (Object.hasOwn(node, '$ref') && typeof node.$ref === 'string' && node.$ref.startsWith('../')) found.add(node.$ref);
    for (const [key, value] of Object.entries(node)) {
      if (!named && (literalFields.has(key) || key.startsWith('x-'))) continue;
      walk(value, !named && definitionMaps.has(key));
    }
  };
  walk(doc);
  return [...found];
}

/** 스펙에 적힌, 계약을 써도 되는 서비스. Apicurio는 누가 계약을 쓰는지 모른다. AsyncAPI의 구독과 OpenAPI의 x-allowed-callers에서 찾는다. GraphQL은 스펙에 적는 곳이 없어 impact가 ojak.yaml과 배포 기록에서 찾는다. */
export function consumers(contract, all) {
  if (contract.type === 'OPENAPI') {
    const callers = Object.values(parse(contract.content).paths).flatMap((p) => Object.values(p)).flatMap((op) => op['x-allowed-callers'] ?? []);
    return [...new Set(callers)].sort();
  }
  return all.filter((c) => c.type === 'ASYNCAPI' && subscribes(parse(c.content), contract.artifactId)).map((c) => c.owner);
}

function subscribes(doc, topic) {
  const channels = Object.entries(doc.channels ?? {}).filter(([, ch]) => ch.address === topic).map(([name]) => `#/channels/${name}`);
  return Object.values(doc.operations ?? {}).some((op) => op.action === 'receive' && channels.includes(op.channel.$ref));
}

/** 계약 ID에서 specs/ 안의 파일 이름을 만든다. */
export const FILE = {
  JSON: jsonFile,
  PROTOBUF: protoFile,
  OPENAPI: (id) => `openapi/${id.replace(/-openapi$/, '')}.yaml`,
  GRAPHQL: (id) => `graphql/${id.replace(/-graphql$/, '')}.graphql`,
  ASYNCAPI: (id) => `asyncapi/${id.replace(/-asyncapi$/, '')}.yaml`,
};

/** 서버 주소의 {변수}를 기본값으로 바꾼다. 기본값이 없는 변수는 그대로 둔다. */
export const serverUrl = (server) => server?.url?.replace(/\{([^}]+)\}/g, (whole, name) => server.variables?.[name]?.default ?? whole);
