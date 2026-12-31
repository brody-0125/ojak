// 등록된 계약에서 연동 코드를 만든다. 결과는 generated 영역에만 쓰고, 어떤 버전과 파일로 만들었는지 ojak.lock.json에 남긴다.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, readdirSync, globSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix, resolve } from 'node:path';
import { promisify } from 'node:util';
import { parseDocument } from 'yaml';
import { CALL, fieldsOf, teamOf, usedContracts } from '../catalog.js';
import { eventSchema, responseSchema } from '../compatibility/compat.js';
import { credentialsOf, needsServiceKey } from '../credentials.js';
import { fail, naming, shortened, unknownApi } from '../fail.js';
import { ALL, declared, keep, narrowEvent, narrowOpenapi } from '../contracts/fields.js';
import { LANGUAGES } from '../languages/index.js';
import { deprecatedIn, deprecatedNote } from '../compatibility/meaning.js';
import { didYouMean } from '../discovery/near.js';
import { pointed, refKeys } from '../contracts/openapi.js';
import { CACHE } from '../cache.js';
import { load, save } from '../cachestore.js';
import { escapes, escaping } from '../paths.js';
import { readText } from '../text.js';
import { deadLetterOf, isDeadLetter, isTopic, ownerOf, protoFile, typeName } from '../names.js';
import { canonical, fetchContract, latest } from '../registry.js';
import { requireAllowedHeaders } from '../headers.js';
import { callPolicies, deliveryAttempts, deliveryProblems, policy } from '../policy.js';
import { generateOrval, ownedFile as orvalFile, usesOrval } from '../orval.js';
import { clashes, ownedFiles, placeProblems, ignoredSettings } from '../places.js';
import { forGenerator, requireKotlinSafe, requireSafe } from '../safety.js';
import { exclusive } from '../exclusive.js';
import { updateHint } from '../workspace.js';
import { ignoredByGit, ignoredOutput } from '../gitignore.js';
import { restoring } from '../lock.js';
import { requireJava } from '../tools.js';
import { parameters } from '../parameters.js';
import { forLanguage } from '../contracts/shapes.js';
import { branches, objectFields } from '../contracts/unions.js';
import { codeFirstComparable, sameContent, serverUrl } from '../specs.js';
import { newer, VERSION } from '../version.js';
import { parsed as parse } from '../yamldoc.js';

const run = promisify(execFile);
const GENERATOR = '7.28.0';
/** 위 버전 jar의 SHA-256. 버전을 올릴 때 함께 바꾼다. */
const GENERATOR_SHA256 = '5790e99b92fb0d3c423aebe524222fbb7b835e7088bafcc4f241f93f73845b00';
const sha = (text) => createHash('sha256').update(text).digest('hex');
/** 생성한 파일의 해시. 줄바꿈만 CRLF로 바뀐 파일은 같은 것으로 본다. */
const shaOf = (path) => sha(readText(path));

const operationIds = (doc) => Object.values(doc.paths).flatMap((methods) => Object.values(methods)).map((op) => op?.operationId).filter(Boolean);

/** components의 항목 하나가 아니라 그 안쪽이나 paths를 가리키는 $ref는 내용으로 바꾼다. 안 쓰는 항목을 지우면 가리키는 곳이 없어지고, 생성기도 이런 참조를 읽지 못한다. */
function whole(spec) {
  const inner = (ref) => { const keys = refKeys(ref); return keys[0] !== 'components' || keys.length !== 3; };
  if (![...JSON.stringify(spec).matchAll(/"\$ref":"([^"]+)"/g)].some(([, ref]) => ref.startsWith('#/') && inner(ref))) return spec;
  const copy = (node, open) => {
    if (Array.isArray(node)) return node.map((one) => copy(one, open));
    if (!node || typeof node !== 'object') return node;
    const { $ref, ...beside } = node;
    if (typeof $ref !== 'string' || !$ref.startsWith('#/') || !inner($ref)) return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, copy(value, open)]));
    if (open.includes($ref)) fail(`${$ref} contains itself. Give the schema a name in components.schemas and refer to that`);
    return { ...copy(pointed(spec, $ref), [...open, $ref]), ...copy(beside, open) };
  };
  return copy(spec, []);
}

/** 쓰는 API와 필드만 남긴다. 안 쓰는 것이 바뀌어도 생성 코드는 그대로다. */
export function subset(spec, wanted, fields, id = 'The spec') {
  const doc = naming(id, () => narrowOpenapi(whole(spec), fields)), left = new Set(wanted);
  for (const [path, methods] of Object.entries(doc.paths)) {
    for (const [method, op] of Object.entries(methods)) if (op.operationId && !left.delete(op.operationId)) delete methods[method];
    if (!Object.values(methods).some((op) => op.operationId)) delete doc.paths[path];
  }
  if (left.size) unknownApi(id, [...left], operationIds(spec));
  const reached = new Set();
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (typeof node.$ref === 'string' && !reached.has(node.$ref)) {
      reached.add(node.$ref).add(`#/${refKeys(node.$ref).join('/')}`);
      const found = pointed(doc, node.$ref);
      walk(found);
      // discriminator의 대상은 $ref가 아니라 mapping이나 이름으로만 이어진다.
      for (const [, ref] of branches(doc, found, node.$ref)) walk({ $ref: ref });
    }
    Object.values(node).forEach(walk);
  };
  walk(doc.paths);
  for (const [kind, items] of Object.entries(doc.components ?? {})) {
    if (kind === 'securitySchemes') continue;
    for (const name of Object.keys(items)) if (!reached.has(`#/components/${kind}/${name}`)) delete items[name];
  }
  return doc;
}

const KEYWORDS = new Set(['title', 'description', 'type', 'format', 'properties', 'required', 'items', 'enum', 'default', 'example', 'allOf', 'oneOf', 'anyOf', 'additionalProperties', 'pattern', 'multipleOf', 'uniqueItems', 'deprecated', ...['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minLength', 'maxLength', 'minItems', 'maxItems', 'minProperties', 'maxProperties']]);
const isNull = (s) => s?.type === 'null';
/** JSON Schema를 OpenAPI 3.0의 스키마로 바꾼다. 생성기는 3.0에 없는 낱말이 있으면 멈춘다. */
export function plain(schema) {
  if (!schema || typeof schema !== 'object') return {};
  if (schema.$ref) return { $ref: schema.$ref };
  const out = Object.fromEntries(Object.entries(schema).filter(([key]) => KEYWORDS.has(key))), types = [schema.type ?? []].flat().filter((t) => t !== 'null');
  let nullable = [schema.type].flat().includes('null');
  if (types.length === 1) [out.type] = types; else delete out.type;
  if (schema.const !== undefined) { out.enum = [schema.const]; out.type ??= { string: 'string', number: 'number', boolean: 'boolean' }[typeof schema.const]; }
  if (out.enum?.includes(null)) { nullable = true; out.enum = out.enum.filter((v) => v !== null); }
  for (const [exclusive, limit] of [['exclusiveMinimum', 'minimum'], ['exclusiveMaximum', 'maximum']]) if (typeof out[exclusive] === 'number') { out[limit] = out[exclusive]; out[exclusive] = true; }
  if (out.properties) out.properties = Object.fromEntries(Object.entries(out.properties).map(([name, child]) => [name, plain(child)]));
  if (typeof out.additionalProperties === 'object') out.additionalProperties = plain(out.additionalProperties);
  if (out.type === 'array') out.items = Array.isArray(schema.items) ? {} : plain(schema.items);
  for (const key of ['allOf', 'oneOf', 'anyOf']) if (out[key]) {
    nullable ||= key !== 'allOf' && out[key].some(isNull);
    out[key] = out[key].filter((s) => !isNull(s)).map(plain);
  }
  // anyOf: [값, null]에서 null을 빼면 값 하나만 남는다. 그대로 두면 Kotlin은 배열 안의 값을 빈 객체로 읽는다.
  for (const key of ['oneOf', 'anyOf']) if (out[key]?.length === 1 && !out[key][0].$ref && !out.type && !out.properties) { const { [key]: [only], ...rest } = out; return plainNull({ ...only, ...rest }, nullable); }
  return plainNull(out, nullable);
}
const plainNull = (schema, nullable) => (nullable ? { ...schema, nullable: true } : schema);

/** JSON 이벤트도 같은 생성기로 만들도록 모델만 있는 OpenAPI로 바꾼다. */
const modelsOnly = (events) => ({ openapi: '3.0.3', info: { title: 'events', version: '1' }, paths: {},
  components: { schemas: Object.fromEntries(events.flatMap((e) => {
    // 자기 자신을 참조하는 타입은 이벤트 이름을 붙여 따로 만든다.
    const { $defs = {}, ...schema } = JSON.parse(e.content, (key, value) => (key !== '$ref' || typeof value !== 'string' ? value : `#/components/schemas/${e.name}${value === '#' ? '' : value.split('/').pop()}`));
    return [[e.name, plain(schema)], ...Object.entries($defs).map(([name, def]) => [`${e.name}${name}`, plain(def)])];
  })) } });

/** proxy, mirror, 캐시에서 바뀐 jar를 실행하지 않는다. 다르면 지우고 멈춘다. */
export function verifyGenerator(path, shown = path) {
  const actual = createHash('sha256').update(readFileSync(path)).digest('hex');
  if (actual === GENERATOR_SHA256) return path;
  try { rmSync(path, { force: true }); } catch { /* 읽기 전용이면 남는다 */ }
  return fail(`The SHA-256 of the code generator differs: ${shown}\nExpected ${GENERATOR_SHA256}\nActual ${actual}\n${existsSync(path) ? 'The file could not be deleted. Delete it yourself and' : 'The file was deleted.'} Run again. If it still differs, check the proxy or mirror you download through`);
}

/** 1~2초만 도는 JVM이라 오래 걸리는 최적화를 하지 않는 편이 빠르다. */
const QUICK_JVM = ['-XX:TieredStopAtLevel=1', '-XX:+UseSerialGC'];

async function generatorJar() {
  const file = `openapi-generator-cli-${GENERATOR}.jar`, jar = `${CACHE}/${file}`, part = `${jar}.${process.pid}.part`;
  if (existsSync(jar)) return verifyGenerator(jar);
  mkdirSync(CACHE, { recursive: true });
  const url = `https://repo1.maven.org/maven2/org/openapitools/openapi-generator-cli/${GENERATOR}/${file}`;
  await run('curl', ['-fsSL', '-o', part, url]).catch((e) => {
    rmSync(part, { force: true });
    fail(`Could not download the code generator: ${url}\n${(e.stderr || e.message).trim().split('\n')[0]}\nIf you need a proxy, set the https_proxy environment variable. If you got the file another way, put it at ${jar}`);
  });
  verifyGenerator(part, url);
  renameSync(part, jar);
  return jar;
}

/** 이 저장소의 스펙에는 더했지만 아직 등록되지 않은 API나 필드를 쓰면, 없다고 하지 않고 할 일을 알린다. */
function requirePublished(catalog, p, id, published) {
  const here = catalog.own.find((c) => c.artifactId === id), api = p.apis.find((a) => a.id === id);
  if (!here || here.content === published.content) return;
  const doc = api && parse(published.content), mine = api && catalog.docs.get(id);
  const has = (d) => { const ids = new Set(operationIds(d)); return (name) => ids.has(name); };
  const lacks = (contract, schemaOf, fields) => { try { keep(schemaOf(contract), [fields]); return false; } catch { return true; } };
  const added = (fields, schemaOf) => (Array.isArray(fields) ? fields.filter((f) => lacks(published, schemaOf, f) && !lacks(here, schemaOf, f)) : []);
  const waiting = api
    ? api.operations.flatMap((name) => (has(doc)(name) ? added(api.fields?.[name], (c) => responseSchema(c, name)).map((f) => `${name} ${f}`) : has(mine)(name) ? [name] : []))
    : isTopic(id) ? added(p.events[id], eventSchema) : [];
  if (waiting.length) fail(`${waiting.join(', ')} of ${id} ${waiting.length > 1 ? 'are' : 'is'} in specs/${here.file} but not published yet.`, { cli: 'To generate code before it is published, run again with --local.', mcp: `Run ojak update ${p.name} --local in a terminal` }, 'NOT_FOUND');
}

const contractIds = (p) => [...new Set([...usedContracts(p), ...p.produces])].filter((id) => !(isTopic(id) && isDeadLetter(id))).sort();
/** 이제 없는 계약을 어디에서 뺄지. 발행하는 이벤트면 이 저장소의 스키마 파일이 없는 것이다. */
function notProvided(p, id) {
  if (p.produces.includes(id)) return `${p.name} publishes ${id}, but its schema file is not in specs/. Restore the file, or remove the event from specs/asyncapi/${p.name}.yaml`;
  const at = p.queries.find((q) => q.id === id)?.service ?? p.apis.find((a) => a.id === id)?.service, used = p.lock?.contracts?.[id]?.version;
  return `${id} is no longer provided. Remove ${at ? `uses.${at} from ${p.file}` : `the subscription from specs/asyncapi/${p.name}.yaml and events in ${p.file}`} and the code that uses it, and run ${updateHint(p.name)}.${used ? ` To read the version it used, run ojak show ${id} --version ${used}` : ''}`;
}

/** 한 서비스가 쓰는 계약을 읽는다. source가 local이면 아직 등록하지 않은 specs/를 쓴다. */
async function inputs(catalog, p, source) {
  const ids = contractIds(p);
  const contracts = Object.fromEntries(await Promise.all(ids.map(async (id) => {
    const draft = catalog.proposed?.get(id);
    const version = source === 'local' ? null : draft?.version ?? (await latest(id)) ?? (catalog.byId.has(id) ? fail(`This contract is not published yet: ${id}.`, { cli: 'To generate code before it is published, run again with --local', mcp: `Run ojak update ${p.name} --local in a terminal` }, 'NOT_FOUND') : fail(`This contract is not published: ${id}`, undefined, 'NOT_FOUND'));
    const c = draft ?? (version ? await fetchContract(id, version) : catalog.byId.get(id) ?? fail(notProvided(p, id), undefined, 'NOT_FOUND'));
    if (version && !draft) requirePublished(catalog, p, id, c);
    if (c.type === 'OPENAPI' || c.type === 'JSON') requireSafe(id, parse(c.content));
    const hash = sha(canonical(c)), before = p.lock?.contracts?.[id];
    // --local로 만들어도 내용이 잠금 파일과 같은 계약은 버전을 남긴다. 지우면 바꾸지 않은 계약까지 바뀐 것처럼 보인다.
    return [id, { id, type: c.type, content: c.content, version: version ?? (before?.sha256 === hash ? before.version ?? null : null), sha256: hash }];
  })));
  const events = ids.some(isTopic) ? settings(catalog, p, contracts) : null;
  return { contracts, events };
}

/** 생성기와 필드 고르기는 JSON 스키마 안의 $ref를 읽지 못하므로 먼저 푼다. $ref가 없는 스키마는 글자 그대로 둔다. */
function flatRefs(c) {
  if (c.type !== 'JSON' || !c.content.includes('"$ref"')) return c.content;
  const root = JSON.parse(c.content), repeated = {};
  const inline = (node, seen) => {
    if (Array.isArray(node)) return node.map((n) => inline(n, seen));
    if (!node || typeof node !== 'object') return node;
    if (typeof node.$ref === 'string' && node.$ref.startsWith('#/')) {
      const name = node.$ref.split('/').pop(), again = seen.includes(node.$ref);
      if (again && Object.hasOwn(repeated, name)) return { $ref: `#/$defs/${name}` };
      const target = pointed(root, node.$ref) ?? fail(`${c.id} refers to a schema that does not exist: ${node.$ref}`);
      const { $ref, ...beside } = node;
      // 끝없이 펼쳐지는 자리는 이름으로 남긴다.
      if (again) { repeated[name] = {}; repeated[name] = inline(target, [$ref]); return { $ref: `#/$defs/${name}` }; }
      return { ...inline(target, [...seen, $ref]), ...inline(beside, seen) };
    }
    return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, inline(v, seen)]));
  };
  const { definitions, $defs, ...schema } = root;
  const whole = inline(schema, []);
  return JSON.stringify(Object.keys(repeated).length ? { ...whole, $defs: repeated } : whole, null, 2);
}

/** 코드를 만들 API. 생성기는 태그마다 클래스를 하나씩 만들므로, 연결 코드가 쓰는 이름의 클래스 하나에 모이게 태그를 서비스 이름으로 맞춘다. */
function used(p, a, contracts) {
  const doc = naming(p.file, () => subset(parse(contracts[a.id].content), a.operations, a.fields, a.id));
  for (const methods of Object.values(doc.paths)) for (const op of Object.values(methods)) if (op.operationId) op.tags = [a.service];
  return doc;
}

/** 토픽, 소비자 그룹, 재시도, 실패 토픽, 압축 방식. 서비스는 이 값을 직접 정하지 않는다. */
function settings(catalog, p, contracts) {
  const topics = Object.values(contracts).filter((c) => isTopic(c.id)).map((c) => ({ id: c.id, name: typeName(c.id), type: c.type, key: catalog.topics.get(c.id)?.key, content: p.produces.includes(c.id) ? flatRefs(c) : naming(`${p.file}: ${c.id}`, () => narrowEvent({ ...c, content: flatRefs(c) }, p.events[c.id])) }));
  return { group: p.name, topics, consumes: p.consumes, produces: p.produces, attempts: deliveryAttempts(p), deadLetter: p.consumes.length ? deadLetterOf(p.name) : '',
    compression: catalog.topics.get(p.produces.find((id) => catalog.byId.has(id)))?.kafka.config['compression.type'] ?? 'none' };
}

/** 프로젝트가 소유하는 연결 설정 파일과, 파일마다 설정하는 서비스 */
function connections(p) {
  const lang = LANGUAGES[p.language], services = p.apis.map((a) => a.service);
  if (!services.length) return [];
  if (usesOrval(p)) return [{ path: orvalFile(p).path, services, text: () => orvalFile(p).text }];
  return lang.ownedPath ? [...ownedFiles(p, lang.ownedPath)].map(([path, of]) => ({ path, services: of, text: (urls, base, root) => lang.ownedText(p, path, of, urls, base, root) })) : [];
}
/** 이 프로젝트의 설정만 본 문제가 없을 때 다른 프로젝트와 겹치는지 본다. */
function problemsOfPlaces(catalog, p) {
  const own = placeProblems(p, LANGUAGES[p.language], usesOrval(p));
  return own.length ? own : clashes(p, catalog.projects, { languages: LANGUAGES, usesOrval, root: resolve(catalog.root) });
}

/** 생성할 때 지우거나 쓰는 경로 가운데 저장소 밖을 가리키는 것 */
function outside(root, p) {
  const at = LANGUAGES[p.language].layout(p), own = connections(p).map((c) => c.path);
  const paths = [...Object.keys(p.lock?.files ?? {}), p.output, p.config.owned, p.config.eventsOutput, ...own, at.events, ...p.apis.map((a) => at.api(a.service))];
  return escaping(root, `${root}/${p.dir}`, [...new Set(paths.filter(Boolean))]);
}
function requireInside(root, p) {
  const found = outside(root, p);
  if (found.length) fail(`${p.name}: some paths point outside the repository: ${found.join(', ')}\nCheck every output, owned and eventsOutput in ${p.file} and files in ${p.dir}/ojak.lock.json. No file was changed`);
}

/** ojak.yaml에 등록되지 않은 서비스를 적었으면 알린다. */
// 전에 코드를 만든 계약이면 이름을 잘못 적은 것이 아니라 제공 서비스가 없앤 것이다.
const notRegistered = (catalog, p) => p.apis.filter((a) => !catalog.docs.has(a.id) && !p.lock?.contracts?.[a.id]).map((a) => unknownService(catalog, a.service));
/** GraphQL을 쓰기 시작하는 방법. 호출 코드는 만들지 않으므로 쿼리 파일만 알려 준다. */
export const queryGuide = (owner) => `Write the query in a file such as queries/Home.graphql and list it in ojak.yaml (uses: { ${owner}: { graphql: queries/*.graphql } }). ojak checks the queries against the schema but does not generate code that calls it. To save the schema for your own generator, run ojak pull ${owner}-graphql schema.graphql`;
function unknownService(catalog, name, project) {
  const known = catalog.byId.get(name) ?? catalog.byId.get(`${name.replace(/-api$/, '')}-graphql`);
  if (known?.type === 'GRAPHQL') return `${known.artifactId} is a GraphQL contract. ${queryGuide(known.owner)}`;
  if (known && known.type !== 'OPENAPI') return `${name} is an event. To receive it, run ojak request subscribe ${name}${project ? ` --service ${project}, then ojak update ${project}` : ''}`;
  const names = [...catalog.docs.keys()].filter((id) => id.endsWith('-openapi')).map((id) => id.slice(0, -8));
  // 명령에는 catalog-api로 적으므로 ojak.yaml에도 그렇게 적기 쉽다.
  const service = name.replace(/-(api|openapi)$/, '');
  if (service !== name && names.includes(service)) return `Write the name of the service, ${service}, instead of ${name}`;
  return `No service named ${shortened(name)} owns a contract.${didYouMean(name, names)} Owners: ${names.join(', ')}`;
}

/** 언어나 생성 코드가 이미 쓰는 이름의 스키마는 뒤에 Model을 붙인 타입으로 만든다. 그대로 두면 컴파일되지 않는다. */
export function renamedTypes(lang, doc) {
  const names = Object.keys(doc.components?.schemas ?? {}), taken = new Set(names);
  return Object.fromEntries(names.filter((name) => lang.taken?.(name, taken)).map((name) => {
    let free = `${name}Model`;
    while (taken.has(free)) free += 'Model';
    taken.add(free);
    return [name, free];
  }));
}

/**
 * 한 객체의 두 필드가 생성 코드에서 같은 이름이 되면(예: type과 @type, a.b와 aB) 뒤의 필드에 번호를 붙인다.
 * 그대로 두면 컴파일되지 않고, TypeScript에서는 한 필드의 값이 다른 필드의 값을 덮는다.
 */
export function renamedFields(language, doc) {
  const found = {}, same = (name) => name.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
  const styled = (name, n) => {
    const words = name.split(/[^\p{L}\p{N}]+|(?<=[\p{Ll}\p{N}])(?=\p{Lu})/u).filter(Boolean).map((w) => w.toLowerCase()), upper = (w) => w[0].toUpperCase() + w.slice(1);
    const text = language === 'rust' ? `${words.join('_')}_${n}` : `${language === 'go' ? words.map(upper).join('') : [words[0], ...words.slice(1).map(upper)].join('')}${n}`;
    return /^\d/.test(text) ? `_${text}` : text;
  };
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    const names = Object.keys((!Array.isArray(node) && (node.allOf || node.properties) && objectFields(doc, node)?.properties) || {}), groups = Map.groupBy(names, same);
    // 이름은 스펙 전체에서 한 번만 바꾼다. 다른 객체에서 이미 바꾼 이름이 있으면 그 이름은 겹치지 않는다.
    for (const [key, list] of groups) if (key && list.length > 1) for (const name of list.filter((one) => !Object.hasOwn(found, one)).slice(1)) {
      let n = 2;
      while (Object.entries(found).some(([other, to]) => same(other) === key && to === styled(name, n))) n++;
      found[name] = styled(name, n);
    }
    for (const name of names) {
      const key = same(name);
      // Go, Rust, TypeScript의 생성기는 한글을 지워 이름이 비어 버린다. Go는 대문자로 시작해야 밖에서 읽는다.
      if (['go', 'rust', 'typescript'].includes(language) && /[^\p{ASCII}]/u.test(name) && key) found[name] ??= `${language === 'go' ? 'X' : ''}${name.replace(/[^\p{L}\p{N}]+/gu, '_')}`;
      // 생성기는 Java의 예약어 가운데 이 셋과, 그 밖의 필드를 담는 이름을 피하지 않는다.
      else if (language === 'java' && (['true', 'false', 'null'].includes(name) || (name === 'additionalProperties' && node.additionalProperties))) found[name] ??= name === 'additionalProperties' ? 'additionalPropertiesField' : `_${name}`;
    }
    Object.values(node).forEach(visit);
  };
  visit(doc);
  return found;
}

/** Kotlin의 enum이 이미 갖고 있는 이름과, Rust의 생성기가 한글을 지워 비어 버리는 이름을 바꾼다. 보내고 받는 값은 그대로다. */
export function renamedValues(language, doc) {
  const found = {}, name = {
    kotlin: (v) => (['name', 'value', 'ordinal', 'entries', 'values', 'valueOf', 'declaringClass', 'declaringJavaClass', 'hashCode', 'toString', 'compareTo', 'equals', 'describeConstable'].includes(v) ? `${v}Value` : undefined),
    rust: (v) => (/[^\p{ASCII}]/u.test(v) && /\p{L}/u.test(v) ? v.replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^(?=\p{N})/u, '_') : undefined),
  }[language];
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node.enum)) for (const v of node.enum) { const to = typeof v === 'string' && name(v); if (to) found[v] = to; }
    Object.values(node).forEach(visit);
  };
  if (name) visit(doc);
  return found;
}

/** 생성기가 읽지 못한 스펙이면 계약과 위치를 알린다. 생성기의 출력에는 파일 이름이 없어 위치로 찾는다. */
export function generatorFailure(output, given) {
  const reasons = [...new Set([...output.matchAll(/^\s*-(?:attribute )?(\S+) (is .+|.*unexpected.*)$/gm)].map(([, at, what]) => `${at} ${what.replaceAll('`', '')}`))];
  if (!reasons.length) return new Error(`Code generation failed\n${output.split('\n').filter((l) => /ERROR|Exception/.test(l)).slice(0, 20).join('\n')}`);
  const has = (doc, path) => path.split('.').slice(0, 3).reduce((node, key) => node?.[key], doc) !== undefined;
  const named = reasons.map((reason) => { const found = given.find(({ doc }) => has(doc, reason.split(' ')[0])); return `- ${found ? `${found.name === 'events' ? 'events' : `${found.name}-openapi`}: ` : ''}${reason}`; });
  return Object.assign(new Error(`The code generator cannot read a contract. Fix it, or tell the service that published it\n${named.join('\n')}`), { expected: true });
}

/** 여러 서비스를 한 번에 만든다. 생성기는 JVM 하나에서 돌린다. */
export async function generate(catalog, projects, { source = 'registry' } = {}) {
  projects.forEach((p) => problemsOfPlaces(catalog, p).forEach((problem) => fail(`${p.file}: ${problem}`)));
  projects.forEach((p) => notRegistered(catalog, p).forEach((problem) => fail(`${p.file}: ${problem}`, undefined, 'NOT_FOUND')));
  projects.forEach((p) => requireInside(catalog.root, p)); // 하나라도 저장소 밖을 가리키면 아무것도 지우거나 쓰지 않는다.
  projects.forEach((p) => [...headerProblems(p), ...deliveryProblems(p)].forEach((problem) => fail(`${p.file}: ${problem}`)));
  const work = mkdtempSync(join(tmpdir(), 'ojak-')), clean = () => rmSync(work, { recursive: true, force: true });
  try { return await restoring(clean, () => generateIn(work, catalog, projects, source)); } finally { clean(); }
}
async function generateIn(work, catalog, projects, source) {
  const tasks = [], jobs = [], orval = [];
  for (const p of projects) {
    const lang = LANGUAGES[p.language], at = lang.layout(p), { contracts, events } = await inputs(catalog, p, source);
    const task = (name, doc, options) => {
      if (p.language === 'kotlin') requireKotlinSafe(`${p.name} ${name}`, doc);
      const dir = `${work}/${p.name}/${name}`;
      mkdirSync(dir, { recursive: true });
      // 생성기는 YAML 1.1로 읽어 따옴표 없는 no, on, 012를 문자열로 보지 않으므로 JSON으로 적는다. JSON은 YAML이기도 하다.
      const { doc: shaped, names } = parameters(forLanguage(forGenerator(doc), p.language), p.language, {
        onRecursiveResponse: ({ operation, status, mediaType, ref }) => fail(`Cannot generate TypeScript for ${name}-openapi ${operation} response ${status} (${mediaType}): recursive collection schema${ref ? ` ${ref}` : ''}. The default OpenAPI generator cannot preserve this type. Use client: fetch if the Orval client fits your project, or discuss a supported contract with the provider.`),
      }), renamed = renamedFields(p.language, shaped), values = renamedValues(p.language, shaped), spec = JSON.stringify(shaped);
      const settings = { modelNameMappings: renamedTypes(lang, doc), ...(Object.keys(renamed).length && { nameMappings: renamed }), ...(Object.keys(names).length && { parameterNameMappings: names }), ...options, ...(Object.keys(values).length && { enumNameMappings: { ...options.enumNameMappings, ...values } }) };
      // 생성기의 결과는 생성기, 스펙, 설정으로만 정해지므로, 바뀌지 않은 API는 전에 만든 것을 다시 쓴다.
      const key = `${GENERATOR_SHA256}\n${JSON.stringify(settings)}\n${spec}`, kept = load('generated', key)?.files;
      if (kept) { for (const [file, text] of Object.entries(kept)) { mkdirSync(dirname(`${dir}/out/${file}`), { recursive: true }); writeFileSync(`${dir}/out/${file}`, text); } return `${dir}/out`; }
      writeFileSync(`${dir}/spec.yaml`, spec);
      writeFileSync(`${dir}/config.yaml`, JSON.stringify({ inputSpec: `${dir}/spec.yaml`, outputDir: `${dir}/out`, ...settings }));
      tasks.push({ name, doc, dir, key });
      return `${dir}/out`;
    };
    if (usesOrval(p)) {
      const denied = p.apis.flatMap((a) => serverOnly(parse(contracts[a.id].content), p, a.operations).map((id) => `${id} of ${a.service}`));
      if (denied.length) fail(needsKey(denied));
      const apis = p.apis.map((a) => ({ ...a, doc: parameters(forLanguage(forGenerator(used(p, a, contracts)))).doc, out: `${work}/${p.name}/app/${p.dir}/${at.api(a.service)}` }));
      orval.push({ p, apis, app: `${work}/${p.name}/app/${p.dir}`, base: `${catalog.root.replace(/\/$/, '')}/${p.dir}` });
      jobs.push({ p, at, contracts, events, apis, models: null });
      continue;
    }
    const apis = p.apis.map((a) => { const doc = used(p, a, contracts); return { ...a, doc, out: task(a.service, doc, lang.api(p, a.service)) }; });
    const json = events?.topics.filter((t) => t.type === 'JSON') ?? [];
    const models = json.length ? task('events', modelsOnly(json), lang.models(p)) : null;
    jobs.push({ p, at, contracts, events, apis, models });
  }
  if (tasks.length) {
    await requireJava();
    const { stdout, stderr } = await run('java', [...QUICK_JVM, '-jar', await generatorJar(), 'batch', '--threads', '4', ...tasks.map(({ dir }) => `${dir}/config.yaml`)], { maxBuffer: 1 << 26 })
      .catch((e) => { throw generatorFailure(`${e.stdout}${e.stderr}`, tasks); });
    if (/Generation failed|\bERROR\b.*Exception/.test(stdout + stderr)) throw generatorFailure(stdout + stderr, tasks);
    for (const { dir, key } of tasks) save('generated', key, { files: Object.fromEntries(globSync('**/*', { cwd: `${dir}/out`, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name)).map((f) => [f.slice(`${dir}/out/`.length), readFileSync(f, 'utf8')])) });
  }
  await generateOrval(orval);
  const written = [];
  for (const job of jobs) written.push(await install(catalog.root.replace(/\/$/, ''), job, `${work}/${job.p.name}`));
  return written;
}

/** 시간 제한과 재시도 표. 언어별 공통 코드가 이 표대로 요청을 보낸다. */
const policyFile = (p, at, a, doc) => {
  const rules = p.headers[a.service] ?? [];
  requireAllowedHeaders(a.service, doc, rules);
  return LANGUAGES[p.language].policyFile(p, at.api(a.service), a.service, callPolicies(a.service, doc, a.operations, p.http[a.service], policy.http, rules), rules);
};

/** 값을 브라우저에 두면 사용자에게 보이고, 쓰지 않는 서비스의 헤더는 붙일 곳이 없다. */
function headerProblems(p) {
  const named = Object.keys(p.headers);
  if (!named.length) return [];
  if (usesOrval(p)) return ['headers in ojak.yaml cannot be used in a browser app, because users could read the values'];
  return named.filter((service) => !p.apis.some((a) => a.service === service)).map((service) => `headers in ojak.yaml names a service whose APIs are not used: ${service}`);
}

/** 필드 목록을 적은 것만 잠금 파일에 남긴다. all과 적지 않은 것은 생성 코드가 같다. */
function lockedFields(p, id) {
  const fields = fieldsOf(p, id);
  if (Array.isArray(fields)) return { fields };
  const lists = Object.entries(fields && fields !== ALL ? fields : {}).filter(([, f]) => Array.isArray(f));
  return lists.length ? { fields: Object.fromEntries(lists) } : {};
}

/** 프로젝트 폴더부터 저장소의 맨 위 폴더까지 */
function upward(from, root) {
  const found = [from];
  while (found.at(-1).startsWith(`${root}/`)) found.push(dirname(found.at(-1)));
  return found;
}

/** 공통 패키지가 없는 곳. 따로 만든 모듈은 서비스의 다른 모듈에 있는 것을 쓰지 못하므로 그 모듈부터 다시 본다. */
function missingPackage(p, root, base, apis) {
  const lang = LANGUAGES[p.language], whole = lang.missing({ p, root, folders: upward(base, root), apis });
  if (whole) return whole;
  const own = [...new Set(p.apis.map((a) => p.places[a.service]?.output).filter(Boolean))];
  return own.map((output) => [output, lang.missing({ p, root, folders: upward(posix.join(base, output), root), apis, own: true })]).filter(([, text]) => text).map(([output, text]) => `For ${output}: ${text}`).join('\n') || undefined;
}

/** 승인되지 않은 API와 승인을 요청하는 방법. command는 승인을 받은 뒤 실행할 명령이다. */
export function approvalGuide(caller, target, doc, denied, command) {
  return `These APIs need approval: ${denied.join(', ')}\nOpen an MR that adds ${caller} to x-allowed-callers of the APIs in specs/openapi/${target}.overlay.yaml. After ${teamOf(doc) ?? `the team that owns ${target}`} approves it, run ${command} again.`;
}
/** ojak.yaml에 직접 적은 API 가운데 승인되지 않은 것 */
const unapproved = (p, api, doc) => { const { denied } = callable(doc, p.name, api.operations, api.id); return denied.length ? [approvalGuide(p.name, api.service, doc, denied, updateHint(p.name))] : []; };

async function install(root, { p, at, contracts, events, apis, models }, work) {
  const base = `${root}/${p.dir}`;
  const old = existsSync(`${base}/ojak.lock.json`) ? JSON.parse(readFileSync(`${base}/ojak.lock.json`, 'utf8')) : { files: {} };

  // 임시 폴더에 모두 만든 뒤 옮긴다. 중간에 실패하면 프로젝트의 파일은 그대로다.
  const files = [], stage = `${work}/install`;
  const guard = (file) => { if (escapes(root, base, file)) fail(`${p.name}: nothing is written to a path outside the repository: ${file}`); };
  const put = (file, text) => { guard(file); mkdirSync(dirname(`${stage}/${file}`), { recursive: true }); writeFileSync(`${stage}/${file}`, text); files.push(file); };
  const copy = (from, to, pattern = '**/*') => {
    for (const f of [...new Set(globSync(pattern, { cwd: from }))].filter((x) => statSync(`${from}/${x}`).isFile()).sort()) {
      guard(`${to}/${f}`);
      mkdirSync(dirname(`${stage}/${to}/${f}`), { recursive: true });
      cpSync(`${from}/${f}`, `${stage}/${to}/${f}`);
      files.push(`${to}/${f}`);
    }
  };
  const edit = (file, change) => put(file, change(readFileSync(`${stage}/${file}`, 'utf8')));
  const lang = LANGUAGES[p.language], tools = { p, root, put, copy, edit };
  for (const a of apis) {
    const to = at.api(a.service);
    if (usesOrval(p)) { copy(a.out, to, '**/*.ts'); continue; } // 브라우저의 시간 제한은 프로젝트가 소유한 http.ts에서 정한다.
    lang.installApi(tools, a, to);
    const file = policyFile(p, at, a, parse(contracts[a.id].content));
    put(file.path, file.text);
    lang.finishApi?.(tools, to);
  }
  if (events) {
    const protos = events.topics.filter((t) => t.type === 'PROTOBUF').map((t) => ({ ...t, file: protoFile(t.id).slice('proto/'.length), module: `${ownerOf(t.id)}/${ownerOf(t.id)}${t.id.split('.').at(-1)}` }));
    const compile = async (run, name) => {
      for (const t of protos) { mkdirSync(dirname(`${work}/proto/${t.file}`), { recursive: true }); writeFileSync(`${work}/proto/${t.file}`, t.content); }
      mkdirSync(`${work}/${name}`, { recursive: true });
      await run(`${work}/proto`, `${work}/${name}`, protos);
      return `${work}/${name}`;
    };
    await lang.installEvents({ ...tools, compile }, at.events, { events, models, protos });
  }
  const connection = connect(p, base, contracts, root);
  requireNotOverwritten(p, base, stage, files, old.files);
  // 잠금 파일에 적힌, 우리가 만든 파일만 지운다.
  for (const file of Object.keys(old.files)) rmSync(`${base}/${file}`, { force: true });
  for (const file of new Set(files)) { mkdirSync(dirname(`${base}/${file}`), { recursive: true }); cpSync(`${stage}/${file}`, `${base}/${file}`); }
  const lock = { ojak: VERSION, ...(p.consumes.length && { delivery: { attempts: deliveryAttempts(p) } }), contracts: Object.fromEntries(Object.values(contracts).map((c) => [c.id, { ...(c.version && { version: c.version }), sha256: c.sha256, operations: p.apis.find((a) => a.id === c.id)?.operations, ...lockedFields(p, c.id), http: p.http[p.apis.find((a) => a.id === c.id)?.service], headers: p.headers[p.apis.find((a) => a.id === c.id)?.service] }])),
    files: Object.fromEntries([...new Set(files)].sort().map((f) => [f, shaOf(`${base}/${f}`)])) };
  writeFileSync(`${base}/ojak.lock.json`, `${JSON.stringify(lock, null, 2)}\n`);
  const { created, moved } = connection.write();
  const changed = Object.keys(lock.contracts).filter((id) => old.contracts?.[id]?.sha256 !== lock.contracts[id].sha256);
  // 잠금 파일을 다시 쓰면 이전 버전을 알 수 없으므로, 무엇이 바뀌었는지 보는 명령을 지금 알려 준다.
  const compare = changed.filter((id) => !id.endsWith('-asyncapi') && old.contracts?.[id]?.version && lock.contracts[id].version && old.contracts[id].version !== lock.contracts[id].version)
    .map((id) => `ojak diff ${id} --from ${old.contracts[id].version} --caller ${p.name}`);
  const missing = usesOrval(p) || !(apis.length || events) ? undefined : missingPackage(p, root, base, apis.length > 0);
  const denied = p.apis.flatMap((a) => unapproved(p, a, parse(contracts[a.id].content)));
  const rewritten = Object.keys(lock.files).filter((f) => old.files?.[f] !== lock.files[f]).length;
  moved.push(...dropped(p, base, old, lock));
  // 새로 구독하거나 발행하는 이벤트는 처리하는 코드를 직접 써야 한다. 어디에서 시작할지 보여 준다.
  const received = p.consumes.filter((id) => old.contracts?.[id]), added = events?.topics.filter((t) => p.consumes.includes(t.id) && !received.includes(t.id)) ?? [];
  const receive = added.length ? lang.receive?.(p, { topics: added, first: !received.length, events: at.events, root, base }) : undefined;
  const trying = receive && `To try the code that receives events without the service that publishes them, run ojak send-event ${added[0].id}. "Trying code that receives events" in the ojak README explains the Kafka account`;
  // 처음 쓰는 서비스인데 프로젝트가 소유한 연결 파일이 이미 있으면 ojak은 그 파일을 고치지 않는다. 더할 코드를 보여 준다.
  const connected = created.flatMap((c) => c.services), wired = (service) => { const file = lang.ownedPath && `${base}/${lang.ownedPath(p, service)}`; return file && existsSync(file) && readFileSync(file, 'utf8').includes(lang.ownedMark(service)); };
  const snippets = p.apis.filter((a) => !old.contracts?.[a.id] && !connected.includes(a.service) && !wired(a.service)).map(({ id, service }) => {
    if (usesOrval(p)) return `Code for your screens: ${at.api(service)}/index.ts`;
    const doc = parse(contracts[id].content);
    return lang.addSnippet(p, service, serverUrl(doc.servers?.[0]), root, doc);
  });
  const tokens = usesOrval(p) || !lang.ownedPath || p.config.configuration === 'none' ? [] : p.apis.filter((a) => !old.contracts?.[a.id]).flatMap((a) => tokenNeeded(p, a, parse(contracts[a.id].content), lang.ownedPath(p, a.service)));
  const published = events?.topics.filter((t) => p.produces.includes(t.id) && !old.contracts?.[t.id]) ?? [];
  const send = published.length ? lang.send?.(p, { topics: published, connected: p.consumes.length > 0, events: at.events, root, base }) : undefined;
  return { name: p.name, replaced: old.ojak && newer(old.ojak, VERSION) ? old.ojak : undefined, changed, rewritten, trying, ignoredByGit: await ignoredByGit(root, p, ['ojak.lock.json', ...new Set(files), ...created.map((c) => c.path)]), files: new Set(files).size, tokens, created: created.map((c) => c.path).join(', ') || undefined, snippets, moved, unsubscribed: unsubscribed(p), requires: usesOrval(p) ? [] : lang.requires?.(p.config.configuration === 'none' ? { ...p, apis: [] } : p, root, base, events) ?? [], missing, denied, compare, receive, send };
}

/** 생성 표시가 없고 잠금 파일에도 없는 파일은 사람이 쓴 것으로 보고 덮어쓰지 않는다. */
const MARK = /generated|do not edit/i;
function requireNotOverwritten(p, base, stage, files, old) {
  const kept = [...new Set(files)].filter((f) => !old[f] && existsSync(`${base}/${f}`)).filter((f) => {
    const now = readFileSync(`${base}/${f}`, 'utf8'), next = readFileSync(`${stage}/${f}`, 'utf8');
    return now !== next && (!MARK.test(now.slice(0, 2000)) || !MARK.test(next.slice(0, 2000)));
  });
  if (kept.length) fail(`${p.name}: these files are not in ojak.lock.json, and generating would overwrite them: ${kept.slice(0, 5).join(', ')}${kept.length > 5 ? ` and ${kept.length - 5} more` : ''}\nChange output or eventsOutput in ${p.file}. If ojak generated them earlier, delete them and run again. No file was changed`);
}

/** 코드를 만든 뒤 사용자가 알아야 할 것. CLI와 MCP가 같은 문장을 쓴다. */
/** 연결 설정 파일은 서비스 키만 보낸다. 토큰만 받는 API는 모의 서버에서 성공하고 실제 서비스에서 거절되므로, 직접 넣을 곳을 알린다. */
function tokenNeeded(p, { service, operations }, doc, file) {
  const asked = Object.values(doc.paths ?? {}).flatMap(Object.values).filter((op) => operations.includes(op?.operationId)).map((op) => ({ id: op.operationId, ...credentialsOf(doc, op) })).filter((c) => c.tokenOnly);
  return asked.length ? [`${service} accepts ${asked.map((c) => c.id).join(', ')} only with a token in the Authorization header (${[...new Set(asked.flatMap((c) => c.tokens))].join(', ')} in the spec). ${file} sends only the service key, so add the token there. The mock server answers without it, but the real service does not`] : [];
}
export const guidance = (r) => [r.replaced && `ojak ${r.replaced} generated this code before, and ojak ${VERSION} is older. Discard these changes with git, update ojak, and run this again`, ...(r.compare?.length ? [`To see what changed, including changes in meaning that still compile: ${r.compare.slice(0, 5).join(', ')}${r.compare.length > 5 ? ` and ${r.compare.length - 5} more` : ''}`] : []), r.missing, r.created && `created ${r.created}. Set the address and authentication there`, ...r.moved, ...(r.ignoredByGit ?? []), ...(r.unsubscribed ?? []), ...r.requires, ...(r.snippets ?? []), ...(r.tokens ?? []), r.trying, ...r.denied].filter(Boolean);

/** 더는 쓰지 않는 서비스가 있으면, 지운 파일 수와 프로젝트가 소유한 파일에서 뺄 곳을 알린다. 그 파일은 고치지 않는다. */
function dropped(p, base, old, lock) {
  const gone = Object.keys(old.contracts ?? {}).filter((id) => id.endsWith('-openapi') && !lock.contracts[id]).map((id) => id.slice(0, -8));
  if (!gone.length) return [];
  const count = Object.keys(old.files).filter((f) => !lock.files[f]).length;
  const found = [`Removed ${count} generated file(s) of ${gone.join(', ')}`];
  const lang = LANGUAGES[p.language];
  if (usesOrval(p) || !lang.ownedPath) return found;
  for (const service of gone) {
    const file = posix.normalize(lang.ownedPath({ ...p, places: {} }, service));
    if (existsSync(`${base}/${file}`) && new RegExp(`\\b${lang.ownedMark(service)}\\b`).test(readFileSync(`${base}/${file}`, 'utf8'))) found.push(`${file} still connects ${service}. Remove ${service} from that file`);
  }
  return found;
}

/** Go는 한 폴더가 한 package라, 연결 설정 파일이 같은 폴더에 둘 이상이면 Clients와 New가 두 번 정해져 컴파일되지 않는다. */
function goClashes(p, base) {
  if (p.language !== 'go' || p.config.configuration === 'none') return [];
  const paths = connections(p).map((c) => c.path), found = [];
  for (const [i, path] of paths.entries()) {
    const dir = posix.dirname(path), same = (other) => posix.normalize(other) !== posix.normalize(path);
    const others = [...paths.slice(0, i).filter((other) => posix.dirname(other) === dir && same(other)),
      ...(existsSync(`${base}/${dir}`) ? readdirSync(`${base}/${dir}`).filter((f) => f.endsWith('.go') && !f.endsWith('_test.go')).map((f) => posix.join(dir, f)).filter((f) => same(f) && /^type Clients\b/m.test(readFileSync(`${base}/${f}`, 'utf8'))) : [])];
    if (others.length) found.push(`${path} and ${others[0]} would both define Clients and New in the same Go package. Put the connection file in another folder, or move the code of one into the other and delete it`);
  }
  return [...new Set(found)];
}

/** 없는 연결 설정 파일만 만든다. 다른 파일로 옮긴 서비스가 이전 파일에 남아 있으면 알린다. 같은 bean이나 변수를 두 번 정하게 되기 때문이다. */
function connect(p, base, contracts, root) {
  if (p.config.configuration === 'none') return { write: () => ({ created: [], moved: [] }) };
  goClashes(p, base).forEach((problem) => fail(`${p.name}: ${problem}. No file was changed`));
  const urls = Object.fromEntries(p.apis.map((a) => [a.service, serverUrl(parse(contracts[a.id].content).servers?.[0])]));
  const created = connections(p).filter((c) => !existsSync(`${base}/${c.path}`)).map((c) => ({ ...c, content: c.text(urls, base, root) }));
  return { write: () => {
    for (const c of created) {
      mkdirSync(dirname(`${base}/${c.path}`), { recursive: true });
      writeFileSync(`${base}/${c.path}`, c.content);
    }
    return { created, moved: movedServices(p, base, created) };
  } };
}
function movedServices(p, base, created) {
  const moved = [], lang = LANGUAGES[p.language];
  if (usesOrval(p) || !p.output) return moved;
  for (const c of created) for (const service of c.services.filter((s) => p.places[s])) {
    const before = lang.ownedPath({ ...p, places: {} }, service);
    if (created.some((x) => x.path === before) || !existsSync(`${base}/${before}`)) continue;
    if (new RegExp(`\\b${lang.ownedMark(service)}\\b`).test(readFileSync(`${base}/${before}`, 'utf8'))) moved.push(`${c.path} now connects ${service}. Move your changes there and remove ${service} from ${before}`);
  }
  return moved;
}

/** 쿼리 파일은 생성하지 않으므로 스키마에 맞는지 여기서 본다. 쿼리를 한 개도 찾지 못하면 스키마가 바뀌어도 알릴 수 없다. */
async function queriesRefused(catalog, p) {
  if (!p.queries.length) return [];
  const [{ queryProblems }, { useOf }] = await Promise.all([import('../contracts/graphql.js'), import('../deployment/impact.js')]);
  return p.queries.flatMap(({ service, id, pattern, files }) => {
    if (!files.length) return [`${p.file}: no query file matches ${pattern}, so changes of the ${service} schema cannot be checked`];
    const { content } = catalog.byId.get(id) ?? {};
    return content ? queryProblems(content, content, useOf(catalog, p, id).queries).map(({ path, message }) => `${path}: ${message}`) : [];
  });
}

/** 구독하지 않는 이벤트에 적은 필드. 이름을 잘못 적은 것이면 그 이벤트는 모든 필드를 쓰는 코드가 된다. */
const unsubscribed = (p) => Object.keys(p.events).filter((id) => !p.consumes.includes(id)).map((id) => {
  const near = didYouMean(id, p.consumes);
  return `Fields are declared for an event that is not subscribed: ${id}.${near ? `${near} Correct or remove it in ${p.file}` : ` To receive it, run ojak request subscribe ${id} --service ${p.name}. If you do not need it, remove it from ${p.file}`}`;
});

/** 생성 영역을 손으로 고쳤는지, ojak.yaml을 바꾸고 다시 만들지 않았는지 본다. 스펙의 새 버전은 막지 않고 알려만 준다. 언제 올릴지는 쓰는 쪽이 정한다. */
export async function checkGenerated(catalog, p) {
  const base = `${catalog.root.replace(/\/$/, '')}/${p.dir}`, problems = [], updates = [], undeclared = [], denied = await queriesRefused(catalog, p);
  if (!p.lock) return { undeclared, denied, problems: p.language && (usedContracts(p).length || p.produces.length) ? ['ojak.lock.json is missing'] : [], updates };
  const misplaced = p.language ? problemsOfPlaces(catalog, p) : [];
  if (misplaced.length) return { undeclared, denied, updates, problems: misplaced, madeBy: p.lock.ojak };
  const escaped = outside(catalog.root.replace(/\/$/, ''), p);
  if (escaped.length) return { undeclared, denied, updates, problems: escaped.map((path) => `This path points outside the repository: ${path}`), madeBy: p.lock.ojak };
  const hidden = await ignoredOutput(catalog, p);
  for (const [file, hash] of Object.entries(p.lock.files)) {
    if (hidden.files.has(file) && !existsSync(`${base}/${file}`)) continue; // hidden에 원인을 적었다.
    if (!existsSync(`${base}/${file}`)) problems.push(`A generated file is missing: ${file}`);
    else if (shaOf(`${base}/${file}`) !== hash) problems.push(`A generated file was edited by hand: ${file}`);
  }
  problems.push(...notRegistered(catalog, p).map((problem) => `${p.file}: ${problem}`));
  const gone = new Set(contractIds(p).filter((id) => !catalog.byId.has(id)));
  for (const id of gone) if (!p.apis.some((a) => a.id === id) || p.lock.contracts[id]) problems.push(notProvided(p, id));
  problems.push(...goClashes(p, base));
  for (const api of p.apis) {
    const doc = catalog.docs.get(api.id);
    if (!doc) continue;
    if (p.lock.contracts[api.id] && `${p.lock.contracts[api.id].operations}` !== `${api.operations}`) problems.push(`The API list of ${api.service} in ojak.yaml changed but the code was not regenerated`);
    problems.push(...serverOnly(doc, p, api.operations).map((id) => needsKey([`${id} of ${api.service}`])));
    // 스펙에서 지운 API를 쓰는 서비스가 하나 있어도 다른 서비스의 확인을 이어 간다.
    try { denied.push(...unapproved(p, api, doc)); } catch (e) { if (e.kind !== 'NOT_FOUND') throw e; denied.push(`${p.file}: ${e.message}`); }
  }
  for (const id of Object.keys(p.lock.contracts)) if (JSON.stringify(p.lock.contracts[id].fields) !== JSON.stringify(lockedFields(p, id).fields)) problems.push(`The used fields of ${id} in ojak.yaml changed but the code was not regenerated`);
  const lang = LANGUAGES[p.language], at = lang.layout(p);
  problems.push(...headerProblems(p), ...deliveryProblems(p));
  // 처리 횟수를 적지 않은 이전 잠금 파일은 다음에 생성할 때부터 비교한다.
  if (p.consumes.length && p.lock.delivery && p.lock.delivery.attempts !== deliveryAttempts(p)) {
    if (p.config.delivery?.attempts !== undefined) problems.push('delivery.attempts in ojak.yaml changed but the code was not regenerated');
    else updates.push(`delivery attempts (${p.lock.delivery.attempts} to ${deliveryAttempts(p)})`);
  }
  // crate 이름은 경로에 없으므로 Cargo.toml에서 읽는다.
  for (const [folder, name] of lang.crates?.(p, false) ?? []) if (existsSync(`${base}/${folder}/Cargo.toml`) && !readFileSync(`${base}/${folder}/Cargo.toml`, 'utf8').includes(`name = "${name}"`)) problems.push(`The crate name of ${folder} in ojak.yaml changed but the code was not regenerated`);
  // 위치만 바꾼 설정은 계약이나 필드를 비교해서는 드러나지 않는다.
  const inLock = (folder) => Object.keys(p.lock.files).some((f) => posix.normalize(f).startsWith(`${posix.normalize(folder)}/`));
  for (const a of p.apis) if (p.lock.contracts[a.id] && !inLock(at.api(a.service))) problems.push(`The output or package of ${a.service} in ojak.yaml changed but the code was not regenerated`);
  if (Object.keys(p.lock.contracts).some(isTopic) && p.consumes.length + p.produces.length && !inLock(at.eventCode ?? at.events)) problems.push('The output or package of events in ojak.yaml changed but the code was not regenerated');
  for (const a of usesOrval(p) ? [] : p.apis) {
    const locked = p.lock.contracts[a.id], doc = catalog.docs.get(a.id);
    if (!locked || !doc) continue;
    if (JSON.stringify(locked.http) !== JSON.stringify(p.http[a.service])) problems.push(`The timeouts and retries of ${a.service} in ojak.yaml changed but the code was not regenerated`);
    else if (JSON.stringify(locked.headers) !== JSON.stringify(p.headers[a.service])) problems.push(`The headers of ${a.service} in ojak.yaml changed but the code was not regenerated`);
    // 공통값이 바뀌면 막지 않고 알려 준다. 언제 올릴지는 쓰는 쪽이 정한다.
    else if (`${locked.operations}` === `${a.operations}` && locked.sha256 === sha(canonical(catalog.byId.get(a.id)))) {
      const file = policyFile(p, at, a, doc);
      if (p.lock.files[file.path] && p.lock.files[file.path] !== sha(file.text)) updates.push(`common call options of ${a.service}`);
    }
  }
  if (usesOrval(p) && Object.keys(p.http).length) problems.push('Set timeouts of a browser app in http.ts, not in ojak.yaml');
  problems.push(...unsubscribed(p));
  undeclared.push(...p.apis.flatMap((a) => a.operations.filter((id) => !a.fields[id]).map((id) => `${id} of ${a.service}`)), ...p.consumes.filter((id) => !p.events[id]));
  const { contracts } = await inputs(catalog, { ...p, apis: p.apis.filter((a) => catalog.docs.has(a.id)), queries: p.queries.filter((q) => !gone.has(q.id)), consumes: p.consumes.filter((id) => !gone.has(id)), produces: p.produces.filter((id) => !gone.has(id)) }, 'local');
  for (const id of new Set([...Object.keys(contracts), ...Object.keys(p.lock.contracts)])) {
    if (gone.has(id)) continue;
    if (!contracts[id]) problems.push(`This contract is no longer used: ${id}`);
    else if (!p.lock.contracts[id]) problems.push(`Generated code is missing: ${id}`);
    else if (p.lock.contracts[id].sha256 !== contracts[id].sha256) {
      const localContract = catalog.byId.get(id), locked = p.lock.contracts[id];
      if (codeFirstComparable(localContract) && locked.version) {
        try {
          const published = await fetchContract(id, locked.version);
          if (locked.sha256 === sha(canonical(published)) && sameContent(published, localContract)) continue;
        } catch { /* Without the locked content, retain the update notice. */ }
      }
      updates.push(id);
    }
  }
  // 등록되지 않은 로컬 스펙과 다른 것은 ojak update만으로는 반영되지 않는다.
  const local = [];
  for (const id of updates.filter((u) => contracts[u])) {
    // 레지스트리에 연결할 수 없으면 구분하지 않고 지금까지의 안내를 보여 준다.
    try {
      const version = catalog.proposed?.get(id)?.version ?? await latest(id);
      if (!version) local.push(id);
      else {
        const published = await fetchContract(id, version), localContract = catalog.byId.get(id);
        if (sha(canonical(published)) !== contracts[id].sha256 &&
            !(codeFirstComparable(localContract) && sameContent(published, localContract))) local.push(id);
      }
    } catch { /* 위의 설명 */ }
  }
  const ignored = ignoredSettings(p, LANGUAGES[p.language], usesOrval(p));
  return { problems, updates, ...(hidden.messages.length && { hidden: hidden.messages }), ...(local.length && { local }), ...(ignored.length && { ignored }), undeclared, denied, madeBy: p.lock.ojak };
}

/** 호출자 목록이 있으면 그 서비스만 쓴다. 목록이 없으면 누구나 쓴다. 구현 전 API는 검토하는 서비스가 쓴다. */
export const restricted = (op, caller) => Boolean(op['x-allowed-callers']) && !op['x-allowed-callers'].includes(caller);

/** 스펙에 있는 API를 호출할 수 있는 것과 승인이 필요한 것으로 나눈다. */
export function callable(doc, caller, wanted, id = 'The spec') {
  const all = Object.values(doc.paths).flatMap((methods) => Object.values(methods)).filter((op) => op.operationId);
  const missing = (wanted ?? []).filter((id) => !all.some((op) => op.operationId === id));
  if (missing.length) unknownApi(id, missing, all.map((op) => op.operationId));
  const picked = all.filter((op) => !wanted || wanted.includes(op.operationId));
  const denied = picked.filter((op) => restricted(op, caller)).map((op) => op.operationId);
  return { allowed: picked.map((op) => op.operationId).filter((id) => !denied.includes(id)), denied };
}

const needsKey = (names) => `${names.join(', ')} needs a service key, so browser code cannot call it. Use an API of the BFF instead`;
/** 브라우저에 서비스 키를 둘 수 없으므로, 프론트 프로젝트는 서비스 키로 호출하는 API를 쓰지 못한다. */
export function serverOnly(doc, p, wanted) {
  if (!usesOrval(p)) return [];
  const picked = Object.values(doc.paths).flatMap((methods) => Object.values(methods)).filter((op) => op.operationId && (!wanted || wanted.includes(op.operationId)));
  return picked.filter((op) => needsServiceKey(doc, op)).map((op) => op.operationId);
}

/** ojak.yaml을 고치고 코드를 만든다. 코드를 만들지 못하면 ojak.yaml을 이전 내용으로 되돌려, 다음 명령이 같은 오류로 실패하지 않게 한다. */
export const declareAndGenerate = (open, name, change, options) => exclusive(async () => {
  const catalog = await open(), file = `${catalog.root}/${catalog.project(name).file}`, before = readFileSync(file, 'utf8');
  const restore = () => { if (readFileSync(file, 'utf8') !== before) writeFileSync(file, before); };
  return restoring(restore, async () => {
    try {
      const declared = change(catalog), next = await open(), project = next.project(name);
      const [result] = project.external || !project.language ? [] : await generate(next, [project], options);
      return { declared, project, result, catalog: next };
    } catch (e) {
      restore();
      throw e;
    }
  });
});

/** order, order-api, order-openapi를 모두 같은 서비스로 받는다. 적은 이름 그대로인 서비스가 있으면 그것을 쓴다. */
export const serviceNamed = (catalog, name) => (catalog.docs.has(`${name}-openapi`) || !catalog.docs.has(`${name.replace(/-(api|openapi)$/, '')}-openapi`) ? name : name.replace(/-(api|openapi)$/, ''));

/** ojak.yaml에 연동할 서비스를 적는다. 주석과 순서는 그대로 둔다. */
export function declare(catalog, name, asked, wanted, fields) {
  const target = serviceNamed(catalog, asked), p = catalog.project(name), doc = catalog.docs.get(`${target}-openapi`) ?? fail(unknownService(catalog, target, name), undefined, 'NOT_FOUND', `${target}-openapi`);
  if (p.external) {
    const repository = Object.entries(policy.repositories).find(([, services]) => services.includes(name))?.[0];
    fail(`The code of ${name} is not in this repository. Run this command in ${repository ? `the repository ${repository}` : 'the repository of the service'}`);
  }
  const { allowed, denied } = callable(doc, name, wanted, `${target}-openapi`);
  if (wanted && denied.length) fail(approvalGuide(name, target, doc, denied, 'this command'));
  if (serverOnly(doc, p, allowed).length) fail(needsKey(serverOnly(doc, p, allowed)));
  if (Array.isArray(fields)) narrowOpenapi(doc, Object.fromEntries(allowed.map((id) => [id, fields]))); // 없는 필드면 파일을 고치기 전에 멈춘다.
  const file = `${catalog.root}/${p.file}`, config = parseDocument(readFileSync(file, 'utf8'));
  const before = p.apis.find((a) => a.service === target)?.operations ?? [];
  const at = apisPath(target);
  expandList(config, at, before);
  const removed = {};
  if (Array.isArray(fields)) for (const id of allowed) {
    const old = p.apis.find((a) => a.service === target)?.fields[id];
    const lost = Array.isArray(old) ? old.filter((f) => !fields.some((n) => f === n || f.startsWith(`${n}.`) || f.startsWith(`${n}[]`))) : [];
    if (lost.length) removed[id] = lost;
  }
  for (const id of allowed) if (fields || !before.includes(id)) setFields(config, [...at, id], fields ?? ALL);
  writeFileSync(file, config.toString({ lineWidth: 0, flowCollectionPadding: false }));
  const old = deprecatedIn(catalog.byId.get(`${target}-openapi`), { operations: allowed, fields: Array.isArray(fields) ? Object.fromEntries(allowed.map((id) => [id, fields])) : undefined });
  return { added: allowed.filter((id) => !before.includes(id)), denied, removed, ...(old.length && { deprecated: deprecatedNote(old) }) };
}

const apisPath = (service) => ['uses', service, 'apis'];
/** API 이름만 나열한 형식은 전체를 쓰는 것으로 옮긴다. */
function expandList(config, at, operations) {
  if (Array.isArray(at.reduce((node, key) => node?.[key], config.toJS()))) config.setIn(at, config.createNode(Object.fromEntries(operations.map((id) => [id, ALL]))));
}

function setFields(config, path, fields) {
  const value = config.createNode(declared(fields, path.join(' ')));
  if (fields !== ALL) value.flow = true;
  // 시간 제한을 함께 적은 API는 필드만 바꾼다.
  const written = path.reduce((node, key) => node?.[key], config.toJS());
  const options = path[0] === 'uses' && written && typeof written === 'object' && !Array.isArray(written) && Object.keys(written).some((k) => CALL.includes(k));
  config.setIn(options ? [...path, 'fields'] : path, value);
}

/** 이미 쓰는 API나 이벤트에서 쓰는 필드를 바꿔 적는다. 코드는 ojak update로 다시 만든다. */
export function declareFields(catalog, name, id, operation, fields) {
  const p = catalog.project(name), file = `${catalog.root}/${p.file}`, config = parseDocument(readFileSync(file, 'utf8')), api = p.apis.find((a) => a.id === id);
  if (operation ? !api?.operations.includes(operation) : !p.consumes.includes(id)) fail(`${name} does not use it: ${operation ? `${operation} of ${id}` : id}`);
  const at = api && apisPath(api.service);
  if (api) expandList(config, at, api.operations);
  setFields(config, operation ? [...at, operation] : ['events', id], fields);
  writeFileSync(file, config.toString({ lineWidth: 0, flowCollectionPadding: false }));
  return p.file;
}
