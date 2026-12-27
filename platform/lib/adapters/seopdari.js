// 모의 서버(platform/seopdari, 섶다리) 호출. 이 서버의 경로와 상태 코드는 이 파일 밖에서 알지 않는다.
import { addressOf, sourceOf } from '../addresses.js';
import { signedRequest } from '../auth.js';
import { bodyOf, request } from '../http.js';

export const URL_BASE = addressOf('mock server');

let checked;
/** 다른 서버에 토큰과 스펙을 보내지 않도록, 처음 부르기 전에 섶다리인지 확인한다. */
async function probe() {
  const response = await request('mock server', `${URL_BASE}/-/info`);
  if (!response.ok || !response.text.includes('"seopdari"')) throw Object.assign(new Error(`${URL_BASE} did not identify itself as Seopdari. To use another address, ${sourceOf('mock server')}. To start Seopdari for the commerce example, run examples/commerce/tools/run-mock.sh from the repository root.`), { expected: true });
}
export const ready = () => (checked ??= probe().catch((e) => { checked = undefined; throw e; }));

const READ_ONLY = 'This account cannot update the mock server. CI runs ojak mock after a merge. To see its addresses, run ojak mock --list. To try a change that is not merged, open a proposal MR';

async function api(method, path, body, type = 'application/json') {
  const response = await signedRequest('mock server', URL_BASE, `${URL_BASE}/api${path}`, { method, body, headers: { ...(body && { 'content-type': type }) } });
  const parsed = bodyOf('mock server', response);
  if (response.status === 403 && method !== 'GET') throw Object.assign(new Error(READ_ONLY), { expected: true, status: 403, detail: response.text.slice(0, 2000) });
  if (!response.ok) throw Object.assign(new Error(`The mock server refused the request (${method} ${path} ${response.status})${parsed?.title ? `: ${parsed.title.replaceAll('testEndpoint', 'the endpoint')}` : ''}`), { expected: true, status: response.status, detail: response.text.slice(0, 2000) });
  return parsed;
}

/** gRPC, GraphQL, 이벤트의 스키마(main)나 예시를 올린다. */
async function upload(content, main) {
  const form = new FormData();
  form.set('file', new Blob([content]), 'artifact');
  const response = await signedRequest('mock server', URL_BASE, `${URL_BASE}/api/artifact/upload?mainArtifact=${main}`, { method: 'POST', body: form });
  if (response.status === 403) throw Object.assign(new Error(READ_ONLY), { expected: true, status: 403 });
  if (!response.ok) throw Object.assign(new Error(`The mock server refused the artifact (${response.status}): ${response.text.slice(0, 300)}`), { expected: true, status: response.status });
}

export const mockUrl = (doc, base = URL_BASE) => `${base}/rest/${encodeURIComponent(doc.info.title)}/${encodeURIComponent(doc.info.version)}`;
export const graphqlUrl = (title, version) => `${URL_BASE}/graphql/${encodeURIComponent(title)}/${encodeURIComponent(version)}`;

/** 이 주소의 모의가 등록됐는지 본다. 모의 응답은 로그인하지 않아도 받는다. */
export async function serves(url) {
  const { status, text } = await request('mock server', url);
  return !(status === 404 && text.includes('does not exist!'));
}

/** 스펙을 올리는 함수를 돌려준다. 부르면 (이름, 스펙 내용)의 REST 모의를 만든다. */
export async function importer() {
  await ready();
  return Object.assign(async (name, content) => { await api('PUT', `/mocks/${encodeURIComponent(name)}`, content, 'application/yaml'); }, { upload, graphqlUrl });
}

/** 섶다리가 서비스에 연결하지 못했을 때 남기는 말. 연결한 뒤에 끊은 것은 서비스의 문제이므로 실패한 시험으로 본다. */
export const NO_ANSWER = /^Could not get a response \((?!UND_ERR_SOCKET|ECONNRESET|HPE_)/;
const LOCAL = ['localhost', '127.0.0.1', '[::1]'];
/** 시험 요청은 섶다리가 보낸다. 이 컴퓨터의 컨테이너로 띄운 섶다리는 localhost 대신 host.docker.internal로 이 컴퓨터를 부른다. */
function reachable(endpoint) {
  const { hostname } = new URL(endpoint);
  if (!LOCAL.includes(hostname)) return endpoint;
  if (!LOCAL.includes(new URL(URL_BASE).hostname)) throw Object.assign(new Error(`The mock server at ${URL_BASE} sends the test requests and cannot reach ${hostname} on this computer. Give an address it can reach with --endpoint`), { expected: true });
  return endpoint.replace(`//${hostname}`, '//host.docker.internal');
}

const casesOf = (result) => result.testCaseResults.map((c) => ({ operation: c.operationName, success: c.success, messages: c.testStepResults.filter((s) => !s.success).map((s) => s.message) }));

/** 실행 중인 서버가 스펙대로 답하는지 시험한다. operations는 API마다 보낼 헤더, values는 파라미터에 넣을 값이다. 필요 없는 API에는 자격 증명을 보내지 않는다. */
export async function runTest({ title, version, endpoint, operations, values = {} }) {
  const target = reachable(endpoint);
  await ready();
  const started = await api('POST', '/tests', JSON.stringify({
    serviceId: `${title}:${version}`, testEndpoint: target, timeout: 10_000, filteredOperations: Object.keys(operations), parameterValues: values,
    operationsHeaders: Object.fromEntries(Object.entries(operations).map(([name, headers]) => [name, Object.entries(headers).map(([header, values]) => ({ name: header, values }))])),
  }));
  let result = started;
  // API마다 10초까지 기다린다.
  const tries = 20 * (Object.keys(operations).length + 1);
  for (let i = 0; i < tries && result.inProgress; i++) { await new Promise((r) => setTimeout(r, 500)); result = await api('GET', `/tests/${started.id}`); }
  return { id: started.id, success: result.success && !result.inProgress, cases: casesOf(result) };
}

/** 섶다리를 거치지 않고 이 컴퓨터에서 같은 시험을 한다. 등록하지 않은 스펙도 시험할 수 있고, 결과는 저장하지 않는다. doc은 예시를 채운 스펙이다. */
export async function runLocally({ doc, endpoint, operations, values = {} }) {
  const { runTest: run } = await import('../../seopdari/tester.js');
  const result = await run(doc, { endpoint, operations: Object.keys(operations), headers: operations, values });
  return { success: result.success, cases: casesOf(result) };
}
