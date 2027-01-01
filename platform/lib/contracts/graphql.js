// GraphQL은 쿼리가 새 스키마에서 유효해도 고른 필드의 타입이 바뀌면 생성 코드가 값을 읽지 못한다.
// 그래서 쿼리 검증에 더해, 쿼리가 고른 필드와 보내는 입력의 타입을 두 스키마에서 비교한다.
import { createRequire } from 'node:module';
import { load, save } from '../cachestore.js';
import { fail } from '../fail.js';
import { markerLine, MARKERS, unreadable } from '../text.js';

const VERSION = createRequire(import.meta.url)('graphql/package.json').version;
let mod; const g = () => (mod ??= createRequire(import.meta.url)('graphql'));
const buildSchema = (...a) => g().buildSchema(...a);
const getNamedType = (...a) => g().getNamedType(...a);
const isEnumType = (...a) => g().isEnumType(...a);
const isInputObjectType = (...a) => g().isInputObjectType(...a);
const isInterfaceType = (...a) => g().isInterfaceType(...a);
const isListType = (...a) => g().isListType(...a);
const isNonNullType = (...a) => g().isNonNullType(...a);
const isObjectType = (...a) => g().isObjectType(...a);
const parse = (...a) => g().parse(...a);
const validate = (...a) => g().validate(...a);

const block = (path, message) => ({ path, message, level: 'block' });
const warn = (path, message) => ({ path, message, level: 'warn' });
const values = (type) => type.getValues().map((v) => v.name);
const kinds = (schema, type) => schema.getPossibleTypes(type).map((t) => t.name);
const sameKind = (a, b) => a.name === b.name && a.constructor === b.constructor;

/** 응답: 새 타입의 값을 이전 타입으로 읽을 수 있는지. null이 없어지는 것은 괜찮다. */
function readable(before, after) {
  if (isNonNullType(before)) return isNonNullType(after) && readable(before.ofType, after.ofType);
  if (isNonNullType(after)) return readable(before, after.ofType);
  if (isListType(before) || isListType(after)) return isListType(before) && isListType(after) && readable(before.ofType, after.ofType);
  // Int는 Float으로 읽을 수 있고, ID와 String은 모두 문자열로 온다.
  return sameKind(before, after) || (before.name === 'Float' && after.name === 'Int') || ['ID', 'String'].filter((name) => [before.name, after.name].includes(name)).length === 2;
}

/** 목록 안에 보낼 수 있던 null을 새 타입이 받지 않는지 */
function itemsRequired(before, after) {
  const [was, is] = [before, after].map((t) => (isNonNullType(t) ? t.ofType : t));
  if (!isListType(was) || !isListType(is)) return false;
  return (isNonNullType(is.ofType) && !isNonNullType(was.ofType)) || itemsRequired(was.ofType, is.ofType);
}

/** 입력: 이전 타입으로 보낸 값을 새 타입이 받는지. 필수가 되었는지는 따로 본다. */
function accepted(before, after) {
  if (isNonNullType(after)) return accepted(before, after.ofType);
  if (isNonNullType(before)) return accepted(before.ofType, after);
  // 값 하나는 목록 자리에도 보낼 수 있다.
  if (isListType(after)) return accepted(isListType(before) ? before.ofType : before, after.ofType);
  if (isListType(before)) return false;
  return sameKind(before, after) || (before.name === 'Int' && after.name === 'Float') || (['Int', 'String'].includes(before.name) && after.name === 'ID');
}

const required = (field) => isNonNullType(field.type) && field.defaultValue === undefined;

/**
 * 쿼리가 변수로 보내는 enum과 input 타입. 검색 조건처럼 서로를 참조하는 입력은 경로가 끝없이 늘어나므로,
 * 바뀐 곳은 그 타입을 쓰는 필드마다 알리되 타입의 안쪽은 가장 짧은 경로에서 한 번만 따라간다.
 */
function inputProblems(before, after, path) {
  const found = [], opened = new Set(), queue = [[before, after, path]];
  for (const [was, is, at] of queue) {
    if (!was || !is) continue;
    if (isEnumType(was) && isEnumType(is)) {
      const removed = values(was).filter((v) => !values(is).includes(v));
      if (removed.length) found.push(block(at, `values no longer accepted: ${removed.join(', ')}`));
    }
    if (!isInputObjectType(was) || !isInputObjectType(is)) continue;
    const fields = was.getFields(), previous = Object.values(fields);
    // Runtime variable values are unknown. A single required field already
    // enforces exactly one non-null entry; otherwise ask the consumer to check.
    if (!was.isOneOf && is.isOneOf && !(previous.length === 1 && required(previous[0]))) {
      found.push(warn(at, 'input now requires exactly one non-null field. Check the values you send'));
    }
    const { problems, inside } = fieldProblems(fields, is.getFields(), at, was.isOneOf);
    found.push(...problems);
    if (!opened.has(was)) queue.push(...inside);
    opened.add(was);
  }
  return found;
}
function fieldProblems(old, now, path, wasOneOf) {
  const problems = [], inside = [];
  for (const [name, field] of Object.entries(now)) {
    if (required(field) && !(old[name] && required(old[name]))) problems.push(block(`${path}.${name}`, 'the input became required'));
  }
  for (const [name, field] of Object.entries(old)) {
    const at = `${path}.${name}`;
    if (!now[name]) problems.push(warn(at, 'this input is no longer accepted. Check whether you send it'));
    else if (!accepted(field.type, now[name].type)) (required(field) ? problems.push(block(at, `the input type changed from ${field.type} to ${now[name].type}`)) : problems.push(warn(at, `the input type changed from ${field.type} to ${now[name].type}. Check whether you send it`)));
    else {
      // A default covers omission, not an explicit null. OneOf already ruled out null.
      const losesNull = !wasOneOf && !isNonNullType(field.type) && isNonNullType(now[name].type) && now[name].defaultValue !== undefined;
      const losesNullItems = itemsRequired(field.type, now[name].type);
      if (losesNull) {
        const extra = losesNullItems ? ' or null in the list' : '';
        problems.push(warn(at, 'this input still allows omission but no longer accepts explicit null' + extra));
      } else if (losesNullItems) problems.push(warn(at, `the input type changed from ${field.type} to ${now[name].type}. Check whether you send null in the list`));
      inside.push([getNamedType(field.type), getNamedType(now[name].type), at]);
    }
  }
  return { problems, inside };
}

// Follow supplied values, not every field in the schema. Defaults cover omission, not explicit null.
function variableWarnings(value, before, after, path, variables, kind = 'argument') {
  if (!before || !after || !variables.size) return [];
  if (value.kind === g().Kind.VARIABLE) {
    const source = variables.get(value.name.value);
    return source && !isNonNullType(before) && isNonNullType(after)
      ? [warn(path, `this ${kind} no longer accepts explicit null from ${source}`)] : [];
  }
  if (value.kind === g().Kind.LIST) {
    const was = g().getNullableType(before), is = g().getNullableType(after);
    if (!isListType(was) || !isListType(is)) return [];
    return value.values.flatMap((item, i) => variableWarnings(item, was.ofType, is.ofType, `${path}[${i}]`, variables, 'input'));
  }
  if (value.kind !== g().Kind.OBJECT) return [];
  // A single object literal is also valid in a list position.
  const was = getNamedType(before), is = getNamedType(after);
  if (!isInputObjectType(was) || !isInputObjectType(is)) return [];
  return value.fields.flatMap((field) => {
    const key = field.name.value;
    return variableWarnings(field.value, was.getFields()[key]?.type, is.getFields()[key]?.type, `${path}.${key}`, variables, 'input');
  });
}

/** 쿼리가 고른 필드마다 이전 타입과 새 타입을 비교한다. */
function selectionProblems(old, now, document, file, valid) {
  const fragments = new Map(document.definitions.filter((d) => d.kind === g().Kind.FRAGMENT_DEFINITION).map((d) => [d.name.value, d]));
  const found = [];
  const walk = (set, type, current, path, nullableVariables) => {
    for (const node of set.selections) {
      if (node.kind !== g().Kind.FIELD) {
        const part = node.kind === g().Kind.FRAGMENT_SPREAD ? fragments.get(node.name.value) : node;
        if (part) {
          const condition = part.typeCondition?.name.value;
          walk(part.selectionSet, condition ? old.getType(condition) : type, condition ? now.getType(condition) : current, path, nullableVariables);
        }
        continue;
      }
      const name = node.name.value;
      if (name.startsWith('__') || !(isObjectType(type) || isInterfaceType(type))) continue;
      const before = type.getFields()[name], after = (isObjectType(current) || isInterfaceType(current)) ? current.getFields()[name] : undefined;
      // 없어진 필드는 쿼리 검증이 알려 준다.
      if (!before || !after) continue;
      const at = [...path, node.alias?.value ?? name], label = `${file} ${at.join('.')}`;
      if (!readable(before.type, after.type)) { found.push(block(label, `type ${after.type} is read as ${before.type}`)); continue; }
      for (const arg of node.arguments ?? []) {
        const key = arg.name.value;
        const from = before.args.find((a) => a.name === key), to = after.args.find((a) => a.name === key);
        found.push(...variableWarnings(arg.value, from?.type, to?.type, `${label}(${key})`, nullableVariables));
      }
      const [was, is] = [getNamedType(before.type), getNamedType(after.type)];
      if (isEnumType(was)) {
        const added = values(is).filter((v) => !values(was).includes(v));
        if (added.length) found.push(block(label, `unknown value: ${added.join(', ')}`));
      }
      // 종류마다 다르게 다루는 화면은 새 종류를 모른다. 넘기도록 만든 화면도 많으므로 막지 않고 알린다.
      if (g().isAbstractType(was) && g().isAbstractType(is) && node.selectionSet.selections.some((s) => s.kind !== g().Kind.FIELD || s.name.value === '__typename')) {
        const added = kinds(now, is).filter((kind) => !kinds(old, was).includes(kind));
        if (added.length) found.push(warn(label, `new types can be returned: ${added.join(', ')}. Check that unknown types are ignored`));
      }
      if (node.selectionSet) walk(node.selectionSet, was, is, at, nullableVariables);
    }
  };
  for (const operation of document.definitions.filter((d) => d.kind === g().Kind.OPERATION_DEFINITION)) {
    const nullableVariables = new Map();
    for (const { variable, type } of operation.variableDefinitions ?? []) {
      if (valid && type.kind !== g().Kind.NON_NULL_TYPE) {
        nullableVariables.set(variable.name.value, `$${variable.name.value}` + (operation.name ? ` in ${operation.name.value}` : ''));
      }
    }
    walk(operation.selectionSet, old.getRootType(operation.operation), now.getRootType(operation.operation), [], nullableVariables);
    for (const { variable, type } of operation.variableDefinitions ?? []) {
      let named = type;
      while (named.type) named = named.type;
      const name = named.name.value;
      found.push(...inputProblems(old.getType(name), now.getType(name), `${file} $${variable.name.value}`));
    }
  }
  return found;
}

/** 이 저장소의 스키마를 읽을 수 없으면 고칠 줄을 알리고 멈춘다. 확인한 스키마는 다시 읽지 않는다. */
export function requireSchema(file, content) {
  const key = `${VERSION}\n${content}`;
  if (load('graphql-read', key)) return;
  try { buildSchema(content); } catch (e) { fail(unreadable(file, content, e.locations?.[0].line, `Cannot read the GraphQL schema: ${e.message.split('\n')[0]}`)); }
  save('graphql-read', key, true);
}

/** 쿼리 파일마다 검사할 문서. 다른 파일에 적은 조각도 함께 넣는다. 조각만 적은 파일은 그것을 쓰는 쿼리에서 읽는다. */
export function documents(queries) {
  const { FRAGMENT_DEFINITION, FRAGMENT_SPREAD, OPERATION_DEFINITION } = g().Kind;
  const read = queries.map(({ file = '', text }) => {
    const name = file;
    try { return { name, definitions: parse(text).definitions }; } catch (e) { const at = markerLine(text); return { name, error: at ? `line ${at}: ${MARKERS}` : `cannot read the query: ${e.message.replace(/\.$/, '')}${e.locations ? ` (line ${e.locations[0].line})` : ''}` }; }
  });
  const shared = new Map(read.flatMap((q) => q.definitions ?? []).filter((d) => d.kind === FRAGMENT_DEFINITION).map((d) => [d.name.value, d]));
  const used = new Set(), found = read.map((q) => {
    if (!q.definitions?.some((d) => d.kind === OPERATION_DEFINITION)) return q;
    const all = [...q.definitions], names = new Set(all.map((d) => d.kind === FRAGMENT_DEFINITION && d.name.value));
    for (const definition of all) g().visit(definition, { [FRAGMENT_SPREAD]: ({ name: { value } }) => {
      if (names.has(value) || !shared.has(value)) return;
      names.add(value); used.add(shared.get(value)); all.push(shared.get(value));
    } });
    return { ...q, definitions: all };
  });
  return found.filter((q) => q.error || !q.definitions.every((d) => used.has(d))).map(({ definitions, ...q }) => ({ ...q, ...(definitions && { document: { kind: g().Kind.DOCUMENT, definitions } }) }));
}

/** after는 제공자의 스키마, before는 사용자가 코드를 만들 때 쓴 스키마다. */
export function queryProblems(after, before, queries) {
  const now = buildSchema(after), old = before === after ? now : buildSchema(before);
  return documents(queries).flatMap(({ name, document, error }) => {
    if (error) return [block(name, error)];
    const invalid = validate(now, document).map((e) => block(name, e.message));
    // 이전 스키마에서도 맞지 않는 쿼리는 비교할 타입이 없다.
    const changed = before === after || validate(old, document).length ? [] : selectionProblems(old, now, document, name, invalid.length === 0);
    return [...new Map([...invalid, ...changed].map((p) => [`${p.path}\n${p.message}`, p])).values()];
  });
}

/** 두 스키마에서 타입이 바뀐 필드와 인자. 쓰는 서비스가 없어도 모두 적는다. */
export function schemaTypeChanges(after, before) {
  const now = buildSchema(after), old = buildSchema(before), found = [];
  const compare = (path, was, is) => { if (is && String(was.type) !== String(is.type)) found.push({ path, before: String(was.type), after: String(is.type) }); };
  for (const [name, type] of Object.entries(old.getTypeMap())) {
    const current = now.getType(name);
    if (name.startsWith('__') || !current || !(isObjectType(type) || isInterfaceType(type) || isInputObjectType(type)) || !current.getFields) continue;
    for (const [field, was] of Object.entries(type.getFields())) {
      const is = current.getFields()[field];
      compare(`${name}.${field}`, was, is);
      for (const arg of was.args ?? []) compare(`${name}.${field}(${arg.name})`, arg, is?.args.find((a) => a.name === arg.name));
    }
  }
  return found;
}

/** 스키마의 조회와 변경 항목. 포털이 API 하나처럼 보여 준다. */
export function rootFields(content) {
  const schema = buildSchema(content);
  return ['query', 'mutation', 'subscription'].flatMap((type) => Object.values(schema.getRootType(type)?.getFields() ?? {}).map((f) => ({
    type, name: f.name, description: f.description ?? undefined, deprecated: f.deprecationReason != null, returns: String(f.type),
    args: f.args.map((a) => ({ name: a.name, type: String(a.type), required: required(a), description: a.description ?? undefined })),
  })));
}

/** 쿼리 파일이 부르는 항목과, 항목마다 고른 필드의 경로. 별칭이 아니라 스키마의 이름으로 적고, 목록 안의 필드는 items[].id로 적는다. */
export function selectedFields(content, document, qualified = false) {
  const schema = buildSchema(content), found = new Map();
  const fragments = new Map(document.definitions.filter((d) => d.kind === g().Kind.FRAGMENT_DEFINITION).map((d) => [d.name.value, d]));
  const walk = (set, type, at, out, open, kind) => {
    for (const node of set.selections) {
      if (node.kind !== g().Kind.FIELD) {
        const spread = node.kind === g().Kind.FRAGMENT_SPREAD, part = spread ? fragments.get(node.name.value) : node;
        // 자기 자신을 부르는 조각은 잘못된 쿼리지만, 여기서 끝없이 돌면 안 된다.
        if (part && !open.includes(part)) walk(part.selectionSet, part.typeCondition ? schema.getType(part.typeCondition.name.value) : type, at, out, [...open, part], kind);
        continue;
      }
      const name = node.name.value, field = type?.getFields?.()[name];
      // 없어진 필드는 이름만 안다.
      if (name.startsWith('__')) continue;
      let list = '';
      for (let t = field?.type; t?.ofType; t = t.ofType) if (isListType(t)) list += '[]';
      const path = at === null ? '' : `${at}${name}`, root = at === null ? (qualified ? `${kind}.${name}` : name) : null;
      const into = root === null ? out : found.get(root) ?? found.set(root, new Set()).get(root);
      if (node.selectionSet) walk(node.selectionSet, field && getNamedType(field.type), root === null ? `${path}${list}.` : '', into, open, kind); else if (path) into.add(path);
    }
  };
  for (const operation of document.definitions.filter((d) => d.kind === g().Kind.OPERATION_DEFINITION)) walk(operation.selectionSet, schema.getRootType(operation.operation), null, null, [], operation.operation);
  return new Map([...found].map(([name, fields]) => [name, [...fields]]));
}

/** 쿼리 파일들이 부르는 조회마다 고른 필드. 읽을 수 없는 쿼리는 건너뛴다. */
export function selections(content, queries, qualified = false) {
  const found = new Map();
  for (const { document } of documents(queries)) for (const [name, fields] of document ? selectedFields(content, document, qualified) : []) found.set(name, [...new Set([...(found.get(name) ?? []), ...fields])]);
  return found;
}
