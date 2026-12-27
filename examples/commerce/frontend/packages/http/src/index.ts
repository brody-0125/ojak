// 프론트 팀이 소유한 파일. 주소, 로그인 토큰, 시간 제한, 오류 처리를 앱들이 함께 쓴다.
export class ApiError<T = unknown> extends Error {
  readonly status: number;
  readonly problem: T;
  constructor(status: number, problem: T) { super(`HTTP ${status}`); this.name = 'ApiError'; this.status = status; this.problem = problem; }
}
export const settings = { baseUrl: '', timeoutMs: 10_000, token: async (): Promise<string | undefined> => undefined };

export async function http<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers), token = await settings.token();
  if (token) headers.set('authorization', `Bearer ${token}`);
  const timeout = AbortSignal.timeout(settings.timeoutMs);
  const response = await fetch(settings.baseUrl + path, { ...init, headers, signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout });
  const body = await read(response);
  if (!response.ok) throw new ApiError(response.status, body);
  return body as T;
}
/** 생성된 타입대로 JSON은 객체, 글은 문자열, 파일은 Blob으로 준다. */
async function read(response: Response): Promise<unknown> {
  const type = response.headers.get('content-type') ?? '';
  if (/json|^text\//.test(type)) { const text = await response.text(); return text && type.includes('json') ? JSON.parse(text) : text || undefined; }
  const file = await response.blob();
  return file.size ? file : undefined;
}
