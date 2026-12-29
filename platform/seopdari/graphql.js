// GraphQL 모의 응답. 예시의 data에서 요청한 필드만 남긴다.
import { buildSchema, execute, getNamedType, isScalarType, Kind, MaxIntrospectionDepthRule, parse, specifiedRules, specifiedScalarTypes, validate } from 'graphql';

const MAX_TOKENS = 5000;
/** introspection은 실제로 실행하므로 더 작게 받는다. 널리 쓰는 도구의 query는 이 안에 든다. */
const MAX_INTROSPECTION_TOKENS = 1000;
/** fragment를 펼치는 횟수의 상한. 서로를 여러 번 부르는 fragment는 펼친 크기가 지수로 는다. */
const MAX_STEPS = 20_000;
const BUILT_IN = new Set(specifiedScalarTypes.map((t) => t.name));

const text = (status, body) => ({ status, type: 'text/plain;charset=UTF-8', body });
const json = (value) => ({ status: 200, type: 'application/json', body: JSON.stringify(value) });
const stop = (status, body) => Object.assign(new Error(body), { out: text(status, body) });

/** 인자가 모두 기본 scalar인 필드만 인자 값으로 예시를 고른다. */
const ruleOf = (field) => (field.args.length && field.args.every((a) => { const t = String(a.type).replace(/!$/, ''); return isScalarType(getNamedType(a.type)) && BUILT_IN.has(t); }) ? field.args.map((a) => a.name) : undefined);
const criteria = (rule, values) => [...rule].sort().filter((name) => values?.[name] !== undefined && values[name] !== null).map((name) => `?${name}=${values[name]}`).join('');

function literal(node, variables) {
  if (node.kind === Kind.VARIABLE) return variables?.[node.name.value];
  return node.kind === Kind.STRING || node.kind === Kind.INT || node.kind === Kind.FLOAT || node.kind === Kind.BOOLEAN || node.kind === Kind.ENUM ? node.value : undefined;
}

function selector(fragments) {
  let steps = 0;
  /** 선택한 필드를 펼친다. type은 데이터의 타입과 그 타입이 속한 interface, union의 이름이고, 모르면 모든 조건의 필드를 남긴다. */
  function fields(set, type, open = new Set()) {
    const out = [];
    for (const node of set.selections) {
      if (++steps > MAX_STEPS) throw stop(400, 'The query is too large');
      if (node.kind === Kind.FIELD) { out.push(node); continue; }
      const fragment = node.kind === Kind.FRAGMENT_SPREAD ? fragments.get(node.name.value) : node;
      if (!fragment || open.has(fragment)) continue;
      const condition = fragment.typeCondition?.name.value;
      if (condition && type && !type.includes(condition)) continue;
      out.push(...fields(fragment.selectionSet, type, new Set(open).add(fragment)));
    }
    return out;
  }
  function pick(value, set, schema) {
    if (!set) return value;
    if (Array.isArray(value)) return value.map((v) => pick(v, set, schema));
    if (!value || typeof value !== 'object') return value;
    const named = value.__typename && schema.getType(value.__typename);
    // interface나 union 조건은 데이터의 타입이 그것에 속할 때 남긴다.
    const applies = named && [named.name, ...(named.getInterfaces?.() ?? []).map((i) => i.name), ...Object.values(schema.getTypeMap()).filter((t) => t.getTypes?.().includes(named)).map((t) => t.name)];
    const out = {};
    for (const field of fields(set, applies || undefined)) {
      if (++steps > MAX_STEPS) throw stop(400, 'The query is too large');
      const name = field.name.value, key = field.alias?.value ?? name;
      if (Object.hasOwn(value, name)) out[key] = pick(value[name], field.selectionSet, schema);
    }
    return out;
  }
  return { fields, pick };
}

export function answerGraphql({ content, examples }, input) {
  let document;
  try { document = parse(String(input?.query ?? ''), { maxTokens: MAX_TOKENS }); } catch (e) { return text(400, `Error parsing GraphQL request: ${e.message}`); }
  const operations = document.definitions.filter((d) => d.kind === Kind.OPERATION_DEFINITION);
  const operation = operations.find((o) => !input.operationName || o.name?.value === input.operationName);
  if (!operation) return text(400, 'No matching operation definition found in GraphQL request');
  const schema = buildSchema(content);
  if (operation.selectionSet.selections[0]?.name?.value === '__schema') {
    try {
      // 중첩이 깊은 introspection은 응답이 지수로 커져 서버가 멈춘다.
      parse(String(input.query), { maxTokens: MAX_INTROSPECTION_TOKENS });
      const [problem] = validate(schema, document, [...specifiedRules, MaxIntrospectionDepthRule]);
      if (problem) return text(400, problem.message);
      const out = execute({ schema, document, operationName: input.operationName || undefined, variableValues: input.variables ?? undefined });
      return json({ data: out.data, ...(out.errors && { errors: out.errors }) });
    } catch (e) { return text(400, e.message); }
  }
  const fragments = new Map(document.definitions.filter((d) => d.kind === Kind.FRAGMENT_DEFINITION).map((f) => [f.name.value, f]));
  const { fields, pick } = selector(fragments);
  const root = operation.operation === 'mutation' ? schema.getMutationType() : schema.getQueryType();
  try {
    const data = {}, errors = [], extensions = {};
    let nothing = false;
    const wanted = fields(operation.selectionSet);
    for (const field of wanted) {
      const name = field.name.value, key = field.alias?.value ?? name;
      if (name === '__typename') { data[key] = root?.name; continue; }
      const definition = root && Object.hasOwn(root.getFields(), name) ? root.getFields()[name] : undefined;
      if (!definition) throw stop(404, `No '${name}' operation found`);
      const qualified = `${root.name}.${name}`;
      const otherRoot = root === schema.getQueryType() ? schema.getMutationType() : schema.getQueryType();
      const ambiguous = otherRoot && Object.hasOwn(otherRoot.getFields(), name);
      if (!Object.hasOwn(examples, qualified) && ambiguous && Object.hasOwn(examples, name)) throw stop(400, `Ambiguous mock example '${name}'; use '${qualified}'`);
      const exampleKey = Object.hasOwn(examples, qualified) ? qualified : name;
      const list = Object.values(Object.hasOwn(examples, exampleKey) ? examples[exampleKey] : {});
      const rule = ruleOf(definition);
      let example = list[0];
      if (rule) {
        const asked = criteria(rule, Object.fromEntries((field.arguments ?? []).map((a) => [a.name.value, literal(a.value, input.variables)])));
        // request가 없는 예시는 어떤 인자에도 답한다. ojak mock이 만든 예시가 그렇다.
        example = list.find((e) => e.request && criteria(rule, e.request.body?.variables) === asked) ?? list.find((e) => !e.request);
      }
      if (!example) throw stop(400, 'No matching response found');
      const response = example.response?.body ?? {};
      if (response.data === null && wanted.length === 1) nothing = true;
      data[key] = pick(response.data?.[name] ?? null, field.selectionSet, schema);
      errors.push(...(response.errors ?? []));
      Object.assign(extensions, response.extensions);
    }
    return json({ data: nothing ? null : data, ...(errors.length && { errors }), ...(Object.keys(extensions).length && { extensions }) });
  } catch (e) {
    if (e.out) return e.out;
    throw e;
  }
}
