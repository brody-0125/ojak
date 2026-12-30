// 프론트 프로젝트의 API 코드를 orval로 만든다. 앱마다 ojak.yaml의 client로 React Query 훅이나 fetch 함수를 고른다.
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { fail } from './fail.js';

const run = promisify(execFile);
const ORVAL = createRequire(import.meta.url).resolve('orval/bin/orval');
export const CLIENTS = { 'react-query': { client: 'react-query', httpClient: 'fetch' }, fetch: { client: 'fetch' } };

export const usesOrval = (p) => Boolean(p.config.client);

/** 생성된 코드가 요청을 보낼 때 부르는 파일 */
const httpFile = (p) => p.config.owned ?? `${p.output}/http.ts`;
/** 주소와 인증은 프로젝트가 정한다. 이 파일은 없을 때만 만들고 다시 덮어쓰지 않는다. */
export const ownedFile = (p) => ({ path: httpFile(p), text: `// This file is owned by this project. Regeneration does not change it. The generated code uses this function for every request.
export class ApiError<T = unknown> extends Error {
  readonly status: number;
  readonly problem: T;
  constructor(status: number, problem: T) {
    super(\`HTTP \${status}\`);
    this.status = status;
    this.problem = problem;
  }
}
export type ErrorType<T> = ApiError<T>;

/** Set the address and login token when the app starts. */
export const settings = { baseUrl: '', timeoutMs: 10_000, token: async (): Promise<string | undefined> => undefined };

export async function http<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers), token = await settings.token(), timeout = AbortSignal.timeout(settings.timeoutMs);
  if (token) headers.set('authorization', \`Bearer \${token}\`);
  const response = await fetch(settings.baseUrl + path, { ...init, headers, signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout });
  const body = await read(response);
  if (!response.ok) throw new ApiError(response.status, body);
  return body as T;
}
/** The generated types give JSON as objects, text as strings, and files as Blobs. */
async function read(response: Response): Promise<unknown> {
  const type = response.headers.get('content-type') ?? '';
  if (/json|^text\\//.test(type)) { const text = await response.text(); return text && type.includes('json') ? JSON.parse(text) : text || undefined; }
  const file = await response.blob();
  return file.size ? file : undefined;
}
` });

/** multipart의 객체는 JSON이라고 적어 보낸다. 형식이 없으면 Spring 같은 서버가 글로 읽어 거절한다. */
const jsonParts = (text) => text.replace(/(ormData\.append\(`(?:[^`\\]|\\.)*`, )(JSON\.stringify\(.*\))\)/g, "$1new Blob([$2], { type: 'application/json' }))");

/** 임시 폴더에 앱과 같은 구조로 만들어, 생성된 import 경로가 옮긴 뒤에도 맞게 한다. */
export async function generateOrval(jobs) {
  if (!jobs.length) return;
  for (const { p, apis, app, base } of jobs) {
    const client = CLIENTS[p.config.client] ?? fail(`Set client in ojak.yaml of ${p.name}: ${Object.keys(CLIENTS).join(', ')}`);
    const mutator = `${app}/${httpFile(p)}`, own = `${base}/${httpFile(p)}`, config = {};
    mkdirSync(dirname(mutator), { recursive: true });
    writeFileSync(mutator, existsSync(own) ? readFileSync(own, 'utf8') : ownedFile(p).text);
    for (const a of apis) {
      writeFileSync(`${app}/${a.service}.yaml`, JSON.stringify(a.doc));
      config[a.service] = { input: `${app}/${a.service}.yaml`, output: { target: `${a.out}/index.ts`, schemas: `${a.out}/model`, mode: 'split', ...client,
        // 기본값은 스펙의 필수 헤더(Idempotency-Key 등)를 조용히 뺀다. 켜면 빠뜨렸을 때 타입 검사에서 걸린다.
        headers: true, override: { mutator: { path: mutator, name: 'http' }, fetch: { includeHttpResponseReturnType: false } } } };
    }
    writeFileSync(`${app}/orval.config.mjs`, `export default ${JSON.stringify(config)};\n`);
    await run(process.execPath, [ORVAL, '--config', `${app}/orval.config.mjs`], { cwd: app, maxBuffer: 1 << 26 }).catch((e) => { throw new Error(`orval code generation failed (${p.name})\n${`${e.stdout}${e.stderr}`.slice(0, 2000)}`); });
    for (const a of apis) {
      const file = `${a.out}/index.ts`;
      if (!existsSync(file)) throw new Error(`orval did not create the files: ${a.service} of ${p.name}`);
      writeFileSync(file, jsonParts(readFileSync(file, 'utf8')));
    }
  }
}

/**
 * Vite의 개발 서버가 모의 서버로 넘길 경로. 화면의 요청은 모두 /api로 시작하지만 모의 서버의 주소는 서비스마다 다르다.
 * 여러 서비스를 부르면 API의 경로에서 변수가 나오기 전까지로 나눈다. Vite는 먼저 적은 것부터 견주므로 긴 경로를 앞에 둔다.
 */
export function devProxy(project, docs, mocks) {
  const entry = (path, url) => `'/api${path}': { target: '${url}', changeOrigin: true, rewrite: (path) => path.replace(/^\\/api/, '') }`;
  if (mocks.length === 1) return entry('', mocks[0].url);
  const found = new Map();
  for (const { id, url } of mocks) {
    const wanted = new Set(project.apis.find((a) => a.id === id)?.operations);
    for (const [path, methods] of Object.entries(docs.get(id)?.paths ?? {})) if (Object.values(methods).some((op) => wanted.has(op?.operationId))) found.set(path.split('{')[0].replace(/\/$/, ''), url);
  }
  // 바로 위의 경로가 같은 주소로 넘기면 따로 적지 않는다.
  const above = (path) => [...found.keys()].filter((other) => path.startsWith(`${other}/`)).sort((a, b) => b.length - a.length)[0];
  const paths = [...found].filter(([path, url]) => found.get(above(path)) !== url);
  return `\n${paths.sort((a, b) => b[0].length - a[0].length || a[0].localeCompare(b[0])).map(([path, url]) => `     ${entry(path, url)},`).join('\n')}\n  `;
}
