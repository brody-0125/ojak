// 등록된 스펙의 예시로 답한다. 스펙은 ojak이 예시를 채워 보낸 것이며, 여기서는 읽기만 하고 실행하지 않는다.
import { render, renderText } from './template.js';

export const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 값에 든 /(주소에서는 %2F). 경로를 나누는 /와 섞이지 않게 다른 글자로 두고, 값을 읽을 때 되돌린다. */
const SLASH = '\u0000', whole = (text) => text.replaceAll(SLASH, '/');
export const pathOf = (segments) => `/${segments.map((s) => s.replaceAll('/', SLASH)).join('/')}`;

/** 요청한 경로에 맞는 API를 찾는다. 글자 그대로인 경로가 {이름}이 있는 경로보다 앞선다. */
export function find(doc, method, path) {
  const wanted = path.length > 1 ? path.replace(/\/$/, '') : path;
  const paths = Object.keys(doc.paths ?? {}).sort((a, b) => a.split('{').length - b.split('{').length);
  for (const template of paths) {
    const names = [], pattern = template.split(/\{([^}]+)\}/).map((part, i) => (i % 2 ? (names.push(part), '([^/]+)') : escape(part))).join('');
    const match = wanted.match(new RegExp(`^${pattern}$`));
    const op = match && Object.hasOwn(doc.paths[template], method) && METHODS.includes(method) && doc.paths[template][method];
    if (op) return { op, template, params: Object.fromEntries(names.map((n, i) => [n, whole(match[i + 1])])) };
  }
  return undefined;
}

/** 모의 응답으로 쓸 응답. 성공이 없으면 리다이렉트, default 순서로 고른다. 2XX와 default는 200으로 답한다. */
export function mainResponse(responses) {
  const names = Object.keys(responses), pick = (pattern) => names.find((n) => pattern.test(n));
  const name = pick(/^2\d\d$/) ?? pick(/^2xx$/i) ?? pick(/^3\d\d$/) ?? pick(/^default$/) ?? names[0];
  return { status: /^\d{3}$/.test(name) ? Number(name) : /^[1-5]xx$/i.test(name) ? Number(name[0]) * 100 : 200, response: responses[name] ?? {} };
}

/** Prefer: code=409처럼 요청한 상태 코드(RFC 7240). 화면의 오류 처리를 시험할 때 쓴다. 적지 않았으면 비어 있다. */
const askedCode = (headers) => /(?:^|[,;\s])code\s*=\s*"?([1-5]\d\d)"?(?=$|[,;\s])/i.exec(headers.prefer ?? '')?.[1];
/** 그 상태 코드의 응답. 코드가 따로 없으면 4XX 같은 범위, default 순서로 찾는다. */
function askedResponse(responses, code) {
  const name = [code, `${code[0]}xx`, 'default'].map((wanted) => Object.keys(responses).find((n) => n.toLowerCase() === wanted)).find(Boolean);
  return name && { status: Number(code), response: responses[name] ?? {} };
}

export const example = (holder) => holder?.examples?.default?.value;

/** 필드마다 인자 하나로 보내는 객체 인자 */
const isObjectParameter = (p) => p.style !== 'deepObject' && (p.explode ?? true) && (p.schema?.type === 'object' || (example(p) !== null && typeof example(p) === 'object' && !Array.isArray(example(p))));

/** 상태 코드, 헤더, 본문. 필수 인자가 빠지면 400이고, 요청 본문은 검사하지 않는다. */
export function answer(doc, method, path, query, headers, body) {
  const found = find(doc, method, path);
  if (!found) return { status: 404 };
  const code = askedCode(headers), asked = code && askedResponse(found.op.responses, code);
  if (code && !asked) return { status: 400, type: 'text/plain;charset=UTF-8', body: `The spec of this API has no ${code} response. Responses in the spec: ${Object.keys(found.op.responses).join(', ')}` };
  // 객체 인자는 name[key]나 key로 오므로 이름만으로 찾지 않는다.
  const sent = (p) => query.has(p.name) || isObjectParameter(p) || [...query.keys()].some((key) => key.startsWith(`${p.name}[`));
  const missing = (found.op.parameters ?? []).find((p) => p.required && (p.in === 'query' ? !sent(p) : p.in === 'header' && headers[p.name.toLowerCase()] === undefined));
  if (missing && !asked) return { status: 400, type: 'text/plain;charset=UTF-8', body: `Parameter ${missing.name} is required. Check parameter constraints.` };
  const { status, response } = asked || mainResponse(found.op.responses);
  const bodies = Object.entries(response.content ?? {}), [declared, content] = bodies.find(([name]) => /json/i.test(name)) ?? bodies[0] ?? [];
  if (!content) return { status, ...(asked && { asked: true }) };
  const type = declared.split(';')[0].trim().toLowerCase();
  // 요청의 값은 JSON과 일반 글에만 넣는다. HTML 같은 형식에 넣으면 스크립트를 심을 수 있다.
  const request = type.includes('json') || type === 'text/plain' ? { path: path.split('/').slice(1).map(whole), query, headers, body } : undefined;
  const given = example(content), value = typeof given === 'string' ? renderText(given, request) : render(given, request);
  return { status, ...(asked && { asked: true }), type: `${type};charset=UTF-8`, body: typeof value === 'string' && !type.includes('json') ? value : JSON.stringify(value) };
}
