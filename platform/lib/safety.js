// 다른 저장소가 등록한 스펙으로 코드를 만들기 전에, 스펙의 값이 코드로 실행될 수 있는지 본다.
// 생성 코드에 안전하지 않은 값이 든 스펙은 거절한다.
import { fail } from './fail.js';
import { pointed } from './contracts/openapi.js';

/** 문자열 밖으로 나오거나 주석을 끝낼 수 있는 문자 */
const UNSAFE = /["'`\\<>{}\u0000-\u001f\u007f\u2028\u2029]|\*\//;
const PATH = /^\/(?:[A-Za-z0-9_.~:@+,=%/-]|\{[A-Za-z0-9_.-]+\})*$/;
const SERVER = /^(?:https?:\/\/|\/|(?=\{))(?:[^\s"'`\\<>{}$]|\{[A-Za-z0-9_.-]+\})*$/;
const ID = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
/** 키가 문법의 낱말이 아니라 스펙 작성자가 정한 이름인 자리 */
const NAMED = new Set(['properties', 'definitions', '$defs', 'schemas', 'responses', 'parameters', 'headers', 'requestBodies', 'securitySchemes', 'links', 'content', 'encoding', 'mapping', 'variables', 'scopes', 'dependentRequired']);
/** 자유로운 값. 이름 검사는 하지 않는다. */
const DATA = new Set(['example', 'examples', 'default', 'enum', 'const']);
/** 생성 코드에 쓰지 않는 자리. 생성기에 넘기지 않는다. */
const UNUSED = new Set(['callbacks', 'webhooks', 'patternProperties', 'contact', 'license', 'externalDocs']);
const TEXT = new Set(['title', 'summary', 'description']);
/** 홀수 개의 백슬래시로 끝나는 값 */
const DANGLING = /(?<!\\)(?:\\\\)*\\$/;
/** 설명과 예시는 뜻이 거의 같게 고칠 수 있어 거절하지 않고 뒤에 글자를 붙인다. */
const PADDED = new Set([...TEXT, 'example', 'examples']);
const pad = (value) => {
  if (typeof value === 'string') return value.replace(DANGLING, '$& .');
  if (Array.isArray(value)) return value.map(pad);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, pad(v)]));
};

/** 설명과 예시를 뺀 모든 키와 문자열에서 백슬래시로 끝나는 값을 찾는다. */
function dangling(node, path, add, named = false) {
  if (typeof node === 'string') { if (DANGLING.test(node)) add(path, 'A value cannot end with a backslash', node); return; }
  if (!node || typeof node !== 'object') return;
  for (const [key, value] of Object.entries(node)) {
    const at = [...path, Array.isArray(node) ? Number(key) : key];
    const word = !named && !Array.isArray(node);
    if (word && (key.startsWith('x-') || UNUSED.has(key) || PADDED.has(key))) continue;
    if (DANGLING.test(key)) add(at, 'A name cannot end with a backslash', key);
    dangling(value, at, add, word && NAMED.has(key) && !Array.isArray(value));
  }
}

/**
 * 기본값이 선언한 타입과 맞는지 본다. 타입이 하나로 정해지지 않는 스키마의 문자열 기본값은 맞지 않는 것으로 본다.
 */
function fits(value, schema, doc, depth = 0) {
  if (value === null) return true;
  if (!schema || typeof schema !== 'object' || depth > 20) return typeof value === 'number' || typeof value === 'boolean';
  if (typeof schema.$ref === 'string') return fits(value, pointed(doc, schema.$ref), doc, depth + 1);
  if (Array.isArray(schema.enum)) return schema.enum.includes(value);
  const types = [schema.type ?? []].flat().filter((t) => t !== 'null');
  if (types.length > 1) return typeof value === 'number' || typeof value === 'boolean';
  switch (types[0]) {
    case 'string': return typeof value === 'string';
    case 'integer': case 'number': return typeof value === 'number';
    case 'boolean': return typeof value === 'boolean';
    case 'array': return Array.isArray(value) && value.every((v) => fits(v, schema.items, doc, depth + 1));
    case 'object': return typeof value === 'object' && !Array.isArray(value);
  }
  const branches = [schema.allOf, schema.oneOf, schema.anyOf].flatMap((list) => list ?? []).filter((s) => s?.type !== 'null');
  return fits(value, branches.length === 1 ? branches[0] : null, doc, depth + 1);
}

/** enum의 값은 문자열 타입이거나 타입을 적지 않았을 때만 문자열일 수 있다. */
export const enumFits = ({ type, enum: values }) => [type ?? 'string'].flat().includes('string') || values.every((v) => ['number', 'boolean'].includes(typeof v) || v === null);

/** 코드로 만들면 안 되는 값과 그 자리 */
export function unsafe(doc) {
  const found = [], add = (path, what, value) => found.push({ path, message: `This value cannot be put into generated code. ${what}: ${JSON.stringify(value)}` });
  const name = (value, path, what) => { if (typeof value === 'string' && UNSAFE.test(value)) add(path, what, value); };
  const walk = (node, path, named, media) => {
    if (!node || typeof node !== 'object') return;
    if (!named && !Array.isArray(node)) {
      if (node.default !== undefined && !fits(node.default, node, doc)) add([...path, 'default'], 'The default differs from the declared type or enum', node.default);
      if (Array.isArray(node.enum) && !enumFits(node)) add([...path, 'enum'], 'An enum value differs from the declared type', node.enum);
    }
    for (const [key, value] of Object.entries(node)) {
      const at = [...path, Array.isArray(node) ? Number(key) : key];
      if (!named && UNUSED.has(key)) continue;
      name(media ? key.replace('*/', '') : key, at, 'Name');
      if (named) { typeof value === 'string' ? name(value, at, 'Name') : walk(value, at, false); continue; }
      if (key.startsWith('x-') || DATA.has(key)) continue;
      // 이벤트 스키마에서 #은 이벤트 자신이다. OpenAPI에서는 스키마가 아니라 문서 전체다.
      if (key === '$ref' && !(value === '#' && !doc.openapi) && (typeof value !== 'string' || !value.startsWith('#/') || UNSAFE.test(value))) add(at, 'A reference can only point inside this document', value);
      else if (key === 'operationId' && !ID.test(value)) add(at, 'operationId starts with a letter or _ and uses only letters, digits, _, . and -', value);
      else if (['name', 'propertyName', 'format', 'type', 'in', 'version'].includes(key)) name(value, at, key);
      else if (key === 'tags' || key === 'required') [value].flat().forEach((v) => name(v, at, key));
      walk(value, at, NAMED.has(key) && !Array.isArray(value), key === 'content');
    }
  };
  const { paths = {}, servers = [], ...rest } = doc;
  const serverUrls = (list, path) => list?.forEach?.((s, i) => {
    if (!SERVER.test(s?.url ?? '')) add([...path, i, 'url'], 'A server address starts with http://, https://, / or {name} and has no quotes or spaces', s?.url);
    for (const [key, v] of Object.entries(s?.variables ?? {})) for (const value of [key, v?.default, ...[v?.enum ?? []].flat()]) name(value, [...path, i, 'variables', key], 'Server variable');
  });
  serverUrls(servers, ['servers']);
  walk(rest, [], false);
  for (const [path, item] of Object.entries(paths)) {
    if (!PATH.test(path)) add(['paths', path], 'A path uses only letters, digits, _.~:@+,=%- and {name}', path);
    walk(item, ['paths', path], false);
    for (const [key, at] of [[item, []], ...Object.entries(item ?? {}).map(([method, op]) => [op, [method]])]) serverUrls(key?.servers, ['paths', path, ...at, 'servers']);
  }
  const seen = new Set(found.map((f) => f.path.join('\0')));
  dangling(doc, [], (path, what, value) => { if (!seen.has(path.join('\0'))) add(path, what, value); });
  return found;
}

/** 같은 문서는 한 번만 본다. 여러 서비스가 같은 계약을 쓴다. */
const checked = new WeakSet();
export function requireSafe(id, doc) {
  if (checked.has(doc)) return doc;
  const [first, ...others] = unsafe(doc);
  if (first) fail(`${id}: ${first.message}${others.length ? ` and ${others.length} more` : ''}. Tell the service that published this contract`);
  checked.add(doc);
  return doc;
}

/** Kotlin 문자열은 $name과 ${식}을 실행한다. */
const TEMPLATE = /\$(?=[\p{L}_{`])/u;

/** default, enum, const에 $ 표현이 있는지 본다. Kotlin 코드를 만들 때만 본다. */
export function requireKotlinSafe(id, doc) {
  const find = (node, named, data) => {
    if (typeof node === 'string') return data && TEMPLATE.test(node) ? node : undefined;
    if (!node || typeof node !== 'object') return undefined;
    for (const [key, value] of Object.entries(node)) {
      const word = !named && !Array.isArray(node);
      if (word && !data && (key.startsWith('x-') || UNUSED.has(key) || key === 'example' || key === 'examples')) continue;
      const bad = find(value, word && !data && NAMED.has(key) && !Array.isArray(value), data || (word && (key === 'default' || key === 'enum' || key === 'const')));
      if (bad !== undefined) return bad;
    }
    return undefined;
  };
  const bad = find(doc, false, false);
  if (bad !== undefined) fail(`${id}: This value cannot be put into generated Kotlin code. A default, enum or const value cannot contain a $ followed by a name or {: ${JSON.stringify(bad)}. Tell the service that published this contract`);
}

/** 생성기에 넘길 문서. 확장 필드는 모두 빼고, 설명문은 주석을 끝내지 못하게 한다. */
export function forGenerator(node, named = false) {
  if (Array.isArray(node)) return node.map((v) => forGenerator(v));
  if (!node || typeof node !== 'object') return node;
  return Object.fromEntries(Object.entries(node).filter(([key]) => named || !(key.startsWith('x-') || UNUSED.has(key)))
    .map(([key, value]) => [key, !named && DATA.has(key) ? (PADDED.has(key) ? pad(value) : value)
      : !named && TEXT.has(key) && typeof value === 'string' ? pad(value.replaceAll('*/', '* /'))
        : forGenerator(value, !named && NAMED.has(key) && !Array.isArray(value))]));
}
