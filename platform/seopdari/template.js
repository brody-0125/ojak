// 예시의 {{ 함수() }}를 값으로 바꾼다. 모르는 표현은 그대로 둔다. 식을 실행하지 않는다.
import { randomInt, randomUUID } from 'node:crypto';

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const pad = (n, size = 2) => String(n).padStart(size, '0');
const between = (min, max) => (Number.isSafeInteger(min) && Number.isSafeInteger(max) && max >= min && max - min < 2 ** 47 ? randomInt(min, max + 1) : undefined);

/** now(dd/MM/yyyy, 1d): Java 날짜 형식 가운데 yyyy MM dd HH mm ss SSS, 더하는 값은 y M d h m s 하나 */
function now(pattern, offset) {
  const date = new Date();
  const [, amount, unit] = offset?.match(/^([+-]?\d{1,6})([yMdhms])$/) ?? [];
  if (unit) {
    const [get, set] = { y: ['getFullYear', 'setFullYear'], M: ['getMonth', 'setMonth'], d: ['getDate', 'setDate'], h: ['getHours', 'setHours'], m: ['getMinutes', 'setMinutes'], s: ['getSeconds', 'setSeconds'] }[unit];
    date[set](date[get]() + Number(amount));
  }
  if (!pattern) return String(date.getTime());
  const part = { yyyy: date.getFullYear(), MM: pad(date.getMonth() + 1), dd: pad(date.getDate()), HH: pad(date.getHours()), mm: pad(date.getMinutes()), ss: pad(date.getSeconds()), SSS: pad(date.getMilliseconds(), 3) };
  return pattern.replace(/'([^']*)'|yyyy|MM|dd|HH|mm|ss|SSS/g, (found, quoted) => quoted ?? String(part[found]));
}

const FUNCTIONS = {
  uuid: () => randomUUID(), guid: () => randomUUID(), randomUUID: () => randomUUID(),
  now, timestamp: now,
  randomInt: (a, b) => (a === undefined ? between(-65635, 65635) : b === undefined ? between(0, Number(a)) : between(Number(a), Number(b))),
  randomString: (length = '32') => Array.from({ length: Math.min(Math.max(Number(length) || 0, 0), 1000) }, () => LETTERS[randomInt(LETTERS.length)]).join(''),
  randomBoolean: () => String(randomInt(2) === 1),
  randomValue: (...values) => (values.length ? values[randomInt(values.length)] : undefined),
};

/** 모의 호출에서 온 값. path[n]은 서비스 이름과 버전 뒤의 n번째 조각이다. */
function fromRequest(expression, request) {
  const named = expression.match(/^request\.(path|params|headers)\[([^\]]+)\]$/);
  if (named) {
    const [, kind, name] = named;
    if (kind === 'path') return request.path[Number(name)];
    if (kind === 'params') return request.query.get(name) ?? undefined;
    return Object.hasOwn(request.headers, name.toLowerCase()) ? String(request.headers[name.toLowerCase()]) : undefined;
  }
  if (expression === 'request.body') return request.body;
  if (!expression.startsWith('request.body/')) return undefined;
  let node;
  try { node = JSON.parse(request.body); } catch { return undefined; }
  for (const key of expression.slice('request.body/'.length).split('/')) node = node && Object.hasOwn(node, key) ? node[key] : undefined;
  return node === undefined ? undefined : typeof node === 'object' ? JSON.stringify(node) : String(node);
}

function value(expression, request) {
  const call = expression.match(/^\$?(\w+)(?:\((.*)\))?$/);
  if (call && Object.hasOwn(FUNCTIONS, call[1]) && (call[2] !== undefined || expression.startsWith('$'))) {
    return FUNCTIONS[call[1]](...(call[2]?.trim() ? call[2].split(',').map((a) => a.trim()) : []));
  }
  return request && expression.startsWith('request.') ? fromRequest(expression, request) : undefined;
}

export const renderText = (text, request) => text.replace(/\{\{([^{}]{1,200})\}\}/g, (whole, expression) => value(expression.trim(), request) ?? whole);

/** 문자열 값만 바꾼다. JSON으로 만들기 전에 바꿔야 따옴표가 있는 값이 본문을 깨지 않는다. */
export function render(node, request) {
  if (typeof node === 'string') return renderText(node, request);
  if (Array.isArray(node)) return node.map((n) => render(n, request));
  if (node && typeof node === 'object') return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, render(v, request)]));
  return node;
}
