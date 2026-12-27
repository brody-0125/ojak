// 포털 서버 까마귀(kkamagwi). 레지스트리의 사본을 메모리에 두고 화면과 포털 API를 내보낸다. 사본은 portal-worker.js가 만든다.
// 로그인은 앞에 있는 까치(인증 프록시)가 확인하므로 기본으로 127.0.0.1에서만 듣는다.
import { createHash } from 'node:crypto';
import { existsSync, globSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { fail } from './fail.js';
import { answer, problem } from './portal-api.js';

const TYPE = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.json': 'application/json; charset=utf-8' };
// 로그인한 사람만 볼 수 있으므로 중간 서버가 저장하지 못하게 한다. _astro의 파일과 버전의 본문은 같은 주소에서 바뀌지 않는다.
const FRESH = 'private, no-cache', FOREVER = 'private, max-age=31536000, immutable';
const HEADERS = { 'x-content-type-options': 'nosniff', 'content-security-policy': "frame-ancestors 'self'", 'referrer-policy': 'same-origin' };
/** 화면의 언어를 정하는 데 쓰는 헤더만 화면에 넘긴다(portal/src/middleware.ts). */
const languageOf = (headers) => Object.fromEntries(['accept-language', 'cookie'].filter((name) => headers[name]).map((name) => [name, headers[name]]));
const tagged = (page) => ({ ...page, etag: `"${createHash('sha256').update(page.body).digest('base64url').slice(0, 22)}"` });

/** 빌드한 파일은 시작할 때 모두 읽는다. 요청의 경로로 파일을 열지 않으므로 폴더 밖의 파일이 나갈 수 없다. */
const filesOf = (dir) => new Map(globSync('**/*.*', { cwd: dir }).map((name) => [`/${name}`, tagged({ status: 200, type: TYPE[extname(name)] ?? 'application/octet-stream', body: readFileSync(`${dir}/${name}`), forever: name.startsWith('_astro/') })]));

export async function servePortal({ port = 3100, host = '127.0.0.1', dist, about, every = 30_000, allowedHosts = ['localhost', '127.0.0.1'], log = (line) => console.log(JSON.stringify({ time: new Date().toISOString(), ...line })) }) {
  const entry = `${dist}/server/entry.mjs`;
  if (!existsSync(entry)) fail('The portal is not built yet. Run this first: cd platform/portal && npm ci && npm run build');
  const files = filesOf(`${dist}/client`), { render } = await import(pathToFileURL(entry));
  let copy, sync, broken = false;

  const worker = new Worker(new URL('portal-worker.js', import.meta.url), { workerData: { entry: pathToFileURL(entry).href, about, every } });
  worker.on('message', ({ checkedAt, copy: next, failed }) => {
    if (failed) {
      // 같은 문제를 확인할 때마다 되풀이해 적지 않는다.
      if (!broken) log({ level: 'error', message: copy ? 'could not refresh, so the older copy is used' : 'could not read the registry', reason: failed });
      broken = true;
      if (sync) sync = { ...sync, stale: true };
      return;
    }
    if (broken) log({ level: 'info', message: 'the registry can be read again' });
    broken = false;
    // 데이터와 배치를 한꺼번에 바꿔, 한 화면에 서로 다른 시점의 내용이 섞이지 않게 한다.
    if (next) {
      copy = { data: next.data, prepared: new Map(next.prepared.map(([path, page]) => [path, tagged({ ...page, type: TYPE[extname(path)] })])) };
      log({ level: 'info', message: 'copied the registry', services: next.data.services.length, apis: next.data.apis.length, graphql: next.data.graphql.length, events: next.data.events.length, ...(next.data.unknown.length && { notRegistered: next.data.unknown }) });
    }
    sync = { checkedAt, changedAt: next ? checkedAt : sync.changedAt, stale: false };
  });

  async function respond({ method, url, headers }) {
    if (method !== 'GET' && method !== 'HEAD') return { ...problem({ status: 405, title: 'Only GET and HEAD are allowed' }), headers: { allow: 'GET, HEAD' } };
    const { hostname } = new URL(`http://${headers.host}`);
    // 다른 사이트가 자기 이름을 이 컴퓨터의 주소로 바꿔 개발자의 브라우저로 읽어 가지 못하게 한다.
    if (!allowedHosts.includes(hostname)) return problem({ status: 403, title: 'This host name is not allowed' });
    const { pathname, search, searchParams } = new URL(url, 'http://localhost'), api = pathname.startsWith('/api/v1/');
    if (pathname === '/healthz') return { status: copy ? 200 : 503, type: TYPE['.txt'], body: copy ? 'ok' : 'reading the registry' };
    if (files.has(pathname)) return files.get(pathname);
    if (!copy) {
      const title = 'The portal is still reading the registry. Try again in a moment';
      return { ...(api ? problem({ status: 503, title }) : { status: 503, type: TYPE['.txt'], body: `${title}.\n` }), headers: { 'retry-after': '3' } };
    }
    if (api) return answer(copy.data, sync, pathname.slice('/api/v1'.length), searchParams);
    if (copy.prepared.has(pathname)) return copy.prepared.get(pathname);
    // Astro가 스스로 여는 주소(/_image 등)는 쓰지 않으므로 화면을 찾을 수 없다고 답한다.
    const path = pathname.startsWith('/_') ? '/404/' : pathname;
    const page = await render(new Request(`http://localhost${path}${search}`, { headers: languageOf(headers) }), { ...copy.data, sync });
    return { ...page, type: page.type?.startsWith('text/html') ? TYPE['.html'] : TYPE['.txt'] };
  }

  const http = createServer((request, response) => {
    const send = ({ status, type, body = '', etag, forever, headers }) => {
      const kept = etag && request.headers['if-none-match'] === etag;
      response.writeHead(kept ? 304 : status, { ...HEADERS, 'cache-control': forever && status === 200 ? FOREVER : FRESH, ...(type && { 'content-type': type }), ...(etag && { etag }), ...headers });
      response.end(kept || request.method === 'HEAD' ? undefined : body);
    };
    respond(request).then(send, (e) => {
      if (e.code === 'ERR_INVALID_URL') return send(problem({ status: 400, title: 'The address is not valid' }));
      log({ level: 'error', message: 'could not answer', path: request.url.split('?')[0], reason: e.stack });
      send(problem({ status: 500, title: 'The portal could not answer' }));
    });
  });
  await new Promise((done, stop) => http.once('error', stop).listen(port, host, done));
  // 사본을 만드는 스레드가 죽으면 화면이 조용히 낡아 가므로 서버도 끝낸다. 실행한 쪽이 다시 시작한다.
  const died = new Promise((_, stop) => worker.once('error', stop).once('exit', (code) => stop(new Error(`The thread that copies the registry stopped (${code})`))));
  died.catch(() => {});
  return { http, died, port: http.address().port, async close() { http.close(); http.closeAllConnections(); await worker.terminate(); } };
}
