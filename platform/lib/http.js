// ojak이 부르는 서버가 답하지 않으면 기다리지 않고, 어느 서버인지 알린다.
import { sourceOf } from './addresses.js';
import { httpTimeout } from './settings.js';

const LIMIT = httpTimeout();

/** 잠시 뒤에 다시 물으면 성공할 수 있는 상태. 500은 요청이나 서버의 결함일 수 있어 넣지 않는다. */
const BUSY = [429, 502, 503, 504];
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });

/** 읽기는 연결이 도중에 끊기거나 서버가 바쁘다고 하면 한 번 더 시도한다. 주소가 틀렸거나 서버가 꺼져 있으면 바로 알린다. */
export async function request(server, url, init = {}, limit = LIMIT) {
  if (init.method && init.method !== 'GET') return once(server, url, init, limit);
  const first = await once(server, url, init, limit).catch((e) => (e.dropped ? e : Promise.reject(e)));
  if (!(first instanceof Error) && !BUSY.includes(first.status)) return first;
  const asked = first instanceof Error ? 0 : Number(first.headers.get('retry-after')) * 1000 || 0;
  if (asked > 2000) return first; // 오래 기다리라고 하면 명령을 붙잡지 않는다.
  await wait(Math.max(asked, 200));
  return once(server, url, init, limit);
}

/** 본문까지 제한 시간 안에 읽는다. */
async function once(server, url, init, limit) {
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(limit) });
    return { ok: response.ok, status: response.status, headers: response.headers, text: await response.text() };
  } catch (cause) {
    if (cause.name === 'TimeoutError') throw Object.assign(new Error(`No response from ${server} within ${limit / 1000} seconds: ${new URL(url).origin}`), { expected: true, kind: 'UPSTREAM_UNAVAILABLE' });
    throw Object.assign(new Error(`Cannot connect to ${server}: ${new URL(url).origin} (${cause.cause?.code ?? cause.message}). ${sourceOf(server) ? `If the address is wrong, ${sourceOf(server)}. If it is right, check that your network can reach it` : 'Check that your network can reach it'}`, { cause }), { expected: true, kind: 'UPSTREAM_UNAVAILABLE', dropped: ['ECONNRESET', 'UND_ERR_SOCKET', 'EPIPE'].includes(cause.cause?.code) });
  }
}

/** JSON이라고 알린 본문을 읽는다. 오류 응답의 본문이 JSON이 아니면 글자로 두고 상태에 따라 처리하게 한다. */
export function bodyOf(what, { ok, status, headers, text }) {
  if (!headers.get('content-type')?.includes('json') || !text) return text;
  try { return JSON.parse(text); } catch {
    if (!ok) return text;
    throw Object.assign(new Error(`Cannot read the response of ${what}. Check the address setting`), { status, kind: 'UPSTREAM_ERROR', expected: true, detail: text.slice(0, 2000) });
  }
}
