import { didYouMean } from './discovery/near.js';

// 오류의 형식을 여기서 정한다. message는 사용자에게 보일 문구이고, kind는 아래 코드 가운데 하나다. 제품의 응답 본문처럼 내부 정보가 든 원문은 detail에 두고 서버 기록에만 남긴다.
export const CODES = ['INVALID_INPUT', 'NOT_FOUND', 'AUTH_REQUIRED', 'FORBIDDEN', 'CONFLICT', 'BUSY', 'UPSTREAM_UNAVAILABLE', 'UPSTREAM_ERROR', 'INTERNAL'];

/** 사용자가 고칠 수 있는 오류. contract는 찾지 못한 계약이고, 검토 중인 제안에 있는지 보는 데 쓴다. 명령은 이 오류의 메시지만 출력한다. 다음에 할 일이 명령과 MCP에서 다르면 hint에 따로 적는다. */
export function fail(message, hint, kind, contract) { throw Object.assign(new Error(message), { expected: true, ...(hint && { hint }), ...(kind && { kind }), ...(contract && { contract }) }); }

const BY_STATUS = { 401: 'AUTH_REQUIRED', 403: 'FORBIDDEN', 404: 'NOT_FOUND', 409: 'CONFLICT' };
/** 오류의 코드와, 같은 요청을 다시 보내면 성공할 수 있는지. BUSY에는 기다릴 시간(초)이 있다. */
export function classify(e) {
  const code = e.kind ?? (e.denied ? 'AUTH_REQUIRED' : e.status >= 400 ? BY_STATUS[e.status] ?? 'UPSTREAM_ERROR' : e.expected ? 'INVALID_INPUT' : 'INTERNAL');
  return { code, ...(e.retryAfter && { retryAfter: e.retryAfter }), retryable: code === 'BUSY' || code === 'UPSTREAM_UNAVAILABLE' || (code === 'UPSTREAM_ERROR' && e.status >= 500) };
}

/** 제품이 요청을 거절했을 때의 문구. 제품이 정리해 준 한 줄 제목만 보이고, 5xx와 HTML 같은 본문은 보이지 않는다. */
export const reasonOf = (status, data, fallback) => (status < 500 && typeof data === 'object' && (data?.title ?? data?.message) ? String(data.title ?? data.message).split('\n')[0].slice(0, 300) : fallback);
/** 오류 문구에 그대로 옮기기에는 긴 값을 줄인다. */
export const shortened = (value) => (String(value).length > 100 ? `${String(value).slice(0, 100)}…` : String(value));
/** 이름으로 찾지 못한 오류. 가까운 이름과 있는 이름을 함께 알린다. */
const notFound = (text, word, label, known, contract) => fail(`${text}.${didYouMean(word, known)}${known.length ? ` ${label}: ${known.join(', ')}` : ''}`, undefined, 'NOT_FOUND', contract);
export const unknownApi = (id, names, known) => notFound(`${id} has no such API: ${[names].flat().map(shortened).join(', ')}`, [names].flat()[0], 'Available APIs', known, id);
export const unknownParameter = (id, names, known) => notFound(`The tested APIs have no such parameter: ${names.map(shortened).join(', ')}`, names[0], 'Parameters', known, id);
/** 이 저장소에 ojak.yaml이 없는 서비스 */
export const unknownService = (name, known) => (known.length ? notFound(`This repository has no service named ${shortened(name)}`, name, 'Services', known) : fail(`This repository has no ojak.yaml, so there is no service named ${shortened(name)}. To set it up, run ojak init${/^[a-z][a-z0-9-]{0,99}$/.test(name) ? ` --service ${name}` : ''} in the folder of the service`, undefined, 'NOT_FOUND'));
/** 계약이 하나도 없는 서비스 */
export const unknownOwner = (name, known) => notFound(`No service named ${shortened(name)} owns a contract`, name, 'Owners', known);
/** 포털의 주소와 검색 결과는 API를 order.getOrder처럼 적는다. */
const splitApi = (id, known) => { const [service, operation, ...rest] = id.split('.'); return operation && !rest.length && known.includes(`${service}-openapi`) ? ` Write the service and the API separately: ${service}-api ${operation}.` : ''; };
/** 없는 계약 이름을 적었을 때. more는 부른 쪽에서만 알리는 다음 할 일이다. */
export const unknownContract = (id, known = [], more = '') => known.includes(id) ? fail(`This contract is not published yet: ${id}`, undefined, 'NOT_FOUND') : fail(`No such contract: ${shortened(id)}.${splitApi(id, known) || didYouMean(id, known)}${more && ` ${more}`}`, { cli: 'Find the name with ojak search.', mcp: 'Use an id found with search_contracts.' }, 'NOT_FOUND', id);

/** run이 알리는 문제 앞에 고칠 곳을 붙인다. */
export function naming(where, run) {
  try { return run(); } catch (e) { if (e.expected) e.message = `${where}: ${e.message}`; throw e; }
}
