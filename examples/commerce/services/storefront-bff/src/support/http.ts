import type { IncomingMessage, ServerResponse } from 'node:http';
import { log } from '@commerce/gateway';
import { requireGateway } from './auth.ts';

/** RFC 9457 형식으로 나가는 오류 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, detail: string) {
    super(detail);
    this.status = status;
    this.code = code;
  }
}

export type Request = { method: string; path: string; query: string; headers: IncomingMessage['headers']; params: string[]; body: unknown };
export type Reply = { status: number; body?: unknown };
export type Route = { method: string; pattern: RegExp; handle: (req: Request) => Promise<Reply> };

/** '/orders/{orderId}'를 경로와 값으로 나눈다. */
export function route(method: string, template: string, handle: Route['handle']): Route {
  return { method, pattern: new RegExp(`^/api/v1${template.replace(/\{\w+\}/g, '([^/]+)')}$`), handle };
}

export function idempotencyKey(req: Request): string {
  const key = req.headers['idempotency-key'];
  if (typeof key !== 'string' || !key) throw new ApiError(400, 'INVALID_REQUEST', 'Idempotency-Key가 필요합니다.');
  return key;
}

export function createHandler(routes: Route[]) {
  return async (raw: IncomingMessage, res: ServerResponse) => {
    const send = (status: number, body: unknown, type = 'application/json') => {
      if (body === undefined) return res.writeHead(status).end();
      res.writeHead(status, { 'content-type': `${type}; charset=utf-8` }).end(JSON.stringify(body));
    };
    try {
      const url = new URL(raw.url ?? '/', 'http://bff');
      if (url.pathname === '/health') return send(200, { status: 'UP' });
      requireGateway(raw);
      for (const r of routes) {
        const match = r.method === raw.method ? r.pattern.exec(url.pathname) : null;
        if (!match) continue;
        const reply = await r.handle({
          method: r.method, path: url.pathname, query: url.search, headers: raw.headers, params: match.slice(1).map(decode), body: await readBody(raw),
        });
        return send(reply.status, reply.body, reply.status >= 400 ? 'application/problem+json' : undefined);
      }
      throw new ApiError(404, 'NOT_FOUND', '없는 경로입니다.');
    } catch (e) {
      const error = e instanceof ApiError ? e : new ApiError(500, 'INTERNAL', '처리하지 못했습니다.');
      if (error !== e) log('error', '요청 처리 실패', { error: e });
      send(error.status, { type: 'about:blank', title: error.code, status: error.status, code: error.code, detail: error.message }, 'application/problem+json');
    }
  };
}

function decode(value: string): string {
  try { return decodeURIComponent(value); } catch { throw new ApiError(400, 'INVALID_REQUEST', '경로를 읽을 수 없습니다.'); }
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  // 한글은 여러 바이트라 조각마다 문자열로 바꾸면 깨질 수 있다. 다 받은 뒤 한 번에 바꾼다.
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    chunks.push(chunk);
    size += chunk.length;
    if (size > 1_000_000) throw new ApiError(413, 'PAYLOAD_TOO_LARGE', '요청이 너무 큽니다.');
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) return undefined;
  try { return JSON.parse(text); } catch { throw new ApiError(400, 'INVALID_REQUEST', 'JSON 형식이 아닙니다.'); }
}
