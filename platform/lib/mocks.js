// 등록된 OpenAPI로 모의 서버를 띄우고, 실행 중인 서비스가 스펙대로 답하는지 모의 서버(platform/seopdari)로 시험한다.
// 다른 모듈은 여기에 있는 기능만 쓰고, 어떤 제품을 부르는지는 adapters/ 안에서 정한다.
import { parse, stringify } from 'yaml';
import { graphqlUrl, importer, mockUrl, NO_ANSWER, ready, runLocally, runTest, serves, URL_BASE } from './adapters/seopdari.js';
import { addressOf } from './addresses.js';
import { eventMock, graphqlMock, withExamples } from './mockexamples.js';
import { credentialsOf } from './credentials.js';
import { fail, unknownContract, unknownParameter } from './fail.js';
import { variableOf } from './names.js';
import { fetchContract, latest, sameContent } from './registry.js';

export { mockUrl, ready, URL_BASE } from './adapters/seopdari.js';
export { withExamples } from './mockexamples.js';
export { variableOf } from './names.js';

const PORTAL_URL = addressOf('portal');
const METHODS = ['get', 'post', 'put', 'patch', 'delete'];

/** 레지스트리의 최신 스펙에 예시를 채워 모의 서버에 올린다. 제안 이름이 있으면 그 제안의 스펙만 띄운다. */
export async function importSpecs(catalog, values, proposal) {
  const wanted = [...catalog.docs].filter(([key]) => key.endsWith('-openapi') && (proposal ? catalog.proposed.has(key) : true));
  // 이벤트만 바꾸는 제안은 띄울 REST API가 없다. 제안을 확인하는 CI 작업이 실패하지 않게 넘어간다.
  if (!wanted.length && proposal) return {};
  const load = await importer();
  const urls = {};
  if (!wanted.length) throw Object.assign(new Error('There is no REST API to serve from the mock server.'), { expected: true });
  await Promise.all(wanted.map(async ([contract, local]) => {
    const id = proposal ? `${contract}.${proposal}` : contract, version = proposal ? catalog.proposed.get(contract).version : await latest(id);
    const doc = version && !proposal ? parse((await fetchContract(id, version)).content) : structuredClone(local);
    if (proposal) doc.info.version += `-${proposal}`;
    const content = stringify(withExamples(doc, values), { aliasDuplicateObjects: false });
    await load(id, content);
    urls[contract.slice(0, -8)] = mockUrl(doc);
  }));
  return Object.fromEntries(Object.entries(urls).sort());
}

/**
 * 등록하지 않고 모의 서버의 주소만 찾는다. project를 주면 그 서비스가 호출하는 것만 찾는다.
 * missing은 모의 서버에 아직 없는 것이다.
 */
export async function mockAddresses(catalog, project, proposal) {
  await ready();
  const ids = project ? [...project.apis, ...project.queries].map((x) => x.id) : catalog.contracts.filter((c) => c.type === 'OPENAPI' || c.type === 'GRAPHQL').map((c) => c.artifactId);
  const found = await Promise.all([...new Set(ids)].sort().map(async (id) => {
    const contract = catalog.byId.get(id) ?? unknownContract(id), service = contract.owner;
    if (contract.type === 'GRAPHQL') { const { title, version } = graphqlMock(contract), url = graphqlUrl(title, version); return { id, name: variableOf(service, 'GRAPHQL_URL'), url, ok: await serves(url) }; }
    const draft = proposal && catalog.proposed?.get(id), version = !draft && await latest(id);
    const doc = version ? parse((await fetchContract(id, version)).content) : structuredClone(catalog.docs.get(id));
    if (draft) doc.info.version += `-${proposal}`;
    const url = mockUrl(doc);
    return { id, name: variableOf(service), url, rest: true, ok: await serves(url) };
  }));
  return { found, missing: found.filter((x) => !x.ok).map((x) => x.id) };
}

/**
 * GraphQL과 이벤트 모의를 등록한다.
 * 이름은 <서비스>-graphql, <서비스>-events이고 값은 GraphQL의 주소나 발행하는 토픽이다.
 */
export async function importExtras(catalog) {
  const load = await importer(), out = {};
  for (const contract of catalog.contracts) {
    if (contract.type === 'GRAPHQL') {
      const mock = graphqlMock(contract);
      await load.upload(mock.schema, true);
      await load.upload(mock.examples, false);
      out[`${mock.service}-graphql`] = load.graphqlUrl(mock.title, mock.version);
    }
    const events = contract.type === 'ASYNCAPI' && eventMock(contract, catalog.contracts);
    if (events) {
      await load.upload(events.schema, true);
      out[`${events.service}-events`] = events.topics.join(',');
    }
  }
  return out;
}

const WITH_LOCAL = 'To test with the spec in this folder, add --local';
/** 모의 서버는 등록된 스펙으로 시험한다. 이 폴더에서 고친 스펙이 있으면 다른 스펙으로 시험하게 되므로 알린다. 레지스트리에 연결하지 못하면 비교하지 않는다. */
async function registeredSpec(contract) {
  try {
    const version = contract && await latest(contract.artifactId), before = version && await fetchContract(contract.artifactId, version);
    if (before) return { version, changed: !sameContent(before, contract), operations: Object.values(parse(before.content).paths).flatMap((item) => METHODS.map((m) => item[m]?.operationId)) };
  } catch (e) { if (!e.expected) throw e; }
  return undefined;
}

/** 읽기 요청만 기본으로 보낸다. local이면 이 폴더의 스펙으로 이 컴퓨터에서 시험한다. 데이터를 바꾸는 API는 이름을 적어야 시험한다. tokenOf는 토큰의 이름을 받아 값을 돌려주고, 받을 방법이 없으면 undefined다. secretEnvOf는 그 토큰을 받을 때 쓰는 환경 변수 이름이다. values는 파라미터에 넣을 값이고, 없는 것은 모의 서버에 올린 예시를 쓴다. */
export async function contractTest(catalog, service, { endpoint, key, operations, local = false, examples, values = {}, tokenOf = () => undefined, secretEnvOf = () => undefined }) {
  const doc = catalog.docs.get(`${service}-openapi`);
  const all = Object.entries(doc.paths).flatMap(([path, item]) => METHODS.filter((m) => item[m]).map((m) => ({ id: item[m].operationId, name: `${m.toUpperCase()} ${path}`, get: m === 'get', op: item[m] })));
  const wanted = all.filter((o) => (operations ? operations.includes(o.id) : o.get));
  if (!key && wanted.some(({ op }) => credentialsOf(doc, op).keyHeaders.length)) fail('These APIs take a service key. Set it in OJAK_SERVICE_KEY, or a development key in contractTest.serviceKey of platform/policy.yaml');
  if (!wanted.length) fail(`${service} has no GET API to test. Name the APIs with --operations. The test sends real requests, so data at ${endpoint} may change`);
  if (Object.keys(values).length) {
    const items = Object.values(withExamples(doc).paths), ids = new Set(wanted.map((o) => o.id));
    const names = [...new Set(items.flatMap((item) => METHODS.filter((m) => ids.has(item[m]?.operationId)).flatMap((m) => item[m].parameters.map((p) => p.name))))];
    const unknown = Object.keys(values).filter((name) => !names.includes(name));
    if (unknown.length) unknownParameter(`${service}-openapi`, unknown, names);
  }
  const headers = {}, missing = [], secrets = new Set();
  for (const { id, name, op } of wanted) {
    const accepted = credentialsOf(doc, op);
    let token;
    for (const scheme of accepted.tokens) token ??= await tokenOf(scheme);
    if (accepted.tokenOnly && !token) {
      missing.push(id);
      for (const scheme of accepted.tokens) if (secretEnvOf(scheme)) secrets.add(secretEnvOf(scheme));
    }
    headers[name] = { ...Object.fromEntries(accepted.keyHeaders.map((h) => [h, key])), ...(token && { Authorization: `Bearer ${token}` }) };
  }
  // 401만 가득한 결과를 보여 주기 전에 멈춘다.
  const login = secrets.size ? `, set ${[...secrets].join(' or ')} to the client secret of the test account` : '';
  if (missing.length) throw Object.assign(new Error(`These APIs need a token: ${missing.join(', ')}. Set OJAK_BEARER_TOKEN to a token of a test account${login}, or name other APIs with --operations`), { expected: true, kind: 'AUTH_REQUIRED' });
  const registered = local ? undefined : await registeredSpec(catalog.byId?.get(`${service}-openapi`));
  const fresh = registered?.changed ? wanted.filter((o) => !registered.operations.includes(o.id)).map((o) => o.id) : [];
  if (fresh.length) fail(`The registered spec of ${service}-openapi does not have these APIs yet: ${fresh.join(', ')}. ${WITH_LOCAL}`);
  const result = local ? await runLocally({ doc: parse(stringify(withExamples(doc, examples), { aliasDuplicateObjects: false })), endpoint, operations: headers, values })
    : await runTest({ title: doc.info.title, version: doc.info.version, endpoint, operations: headers, values })
      .catch((e) => (e.status === 404 ? fail(`The mock server does not have ${service}-openapi ${doc.info.version}. It is registered after a merge. ${WITH_LOCAL}`) : Promise.reject(e)));
  const unreachable = result.cases.length > 0 && result.cases.every((c) => c.messages.some((m) => NO_ANSWER.test(m)));
  if (unreachable) throw Object.assign(new Error(`${local ? 'There was' : 'The mock server got'} no response from ${endpoint}. ${result.cases[0].messages[0]}. ${local ? 'Check that the service is running' : `The mock server sends the test requests, so check that the service is running and that ${URL_BASE} can reach it`}`), { expected: true, kind: 'UPSTREAM_UNAVAILABLE' });
  return {
    success: result.success, ...(result.id && { url: `${PORTAL_URL}/services/${service}/?test=${result.id}` }),
    ...(registered?.changed && { note: `The spec in this folder differs from version ${registered.version} in the registry, and the test used the registered one. ${WITH_LOCAL}` }),
    cases: result.cases.map((c) => ({ ...c, operation: all.find((o) => o.name === c.operation)?.id ?? c.operation })),
  };
}
