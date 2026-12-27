// 레지스트리가 바쁘거나, 연결이 끊기거나, 다른 서버를 가리킬 때의 답
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer, request as forward } from 'node:http';
import { after, before, test } from 'node:test';
import { dropGroups, ojak, registry, SOURCE } from './support.js';

const target = new URL(registry.REGISTRY_URL);
let server, address, answer, asked;
/** 진짜 레지스트리 앞에서 요청의 일부에만 다르게 답한다. answer가 true를 돌려주면 이미 답한 것이다. */
before(async () => {
  const { status, stderr } = ojak('publish'); assert.equal(status, 0, stderr);
  server = createServer((req, res) => {
    asked += 1;
    if (answer(asked, res, req)) return;
    const to = forward({ host: target.hostname, port: target.port, path: req.url, method: req.method, headers: { ...req.headers, host: target.host } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    to.on('error', () => res.destroy()); req.pipe(to);
  });
  await new Promise((done) => { server.listen(0, done); });
  address = `http://localhost:${server.address().port}`;
});
after(async () => { server.close(); await dropGroups(); });

async function run(respond, ...args) {
  answer = respond; asked = 0;
  const child = spawn('node', [`${SOURCE}platform/ojak.js`, ...args], { env: { ...process.env, REGISTRY_URL: address, CI: '1' } });
  let text = ''; for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => { text += d; });
  const code = await new Promise((done) => { child.on('close', done); });
  assert.doesNotMatch(text, /^ {4}at /m);
  return { code, text };
}

test('읽는 도중에 한 번 끊기거나 바쁘다고 하면 다시 물어 끝까지 답한다', async () => {
  const busy = (n, res) => n === 2 && Boolean(res.writeHead(503).end('busy'));
  const dropped = (n, res) => n === 2 && Boolean(res.socket.destroy());
  for (const respond of [busy, dropped]) {
    const { code, text } = await run(respond, 'show', 'order-api', '--versions');
    assert.equal(code, 0, text);
  }
  const all = await run(busy, 'users', 'order-api', '--json');
  assert.equal(all.code, 0, all.text);
});
test('계속 바쁘거나 오래 기다리라고 하면 명령을 붙잡지 않고 멈춘다', async () => {
  const always = await run((n, res) => Boolean(res.writeHead(503).end()), 'users', 'order-api');
  assert.equal(always.code, 2); assert.match(always.text, /\(503\)/);
  const started = Date.now(), later = await run((n, res) => Boolean(res.writeHead(429, { 'retry-after': '60' }).end()), 'users', 'order-api');
  assert.equal(later.code, 2); assert.ok(Date.now() - started < 5000);
});
test('로그인 화면이나 빈 본문이 200으로 오면 레지스트리가 아니라고 알린다', async () => {
  const page = (n, res) => Boolean(res.writeHead(200, { 'content-type': 'text/html' }).end('<html>login</html>'));
  const empty = (n, res) => Boolean(res.writeHead(200, { 'content-type': 'application/json' }).end());
  for (const respond of [page, empty]) {
    for (const line of [['users', 'order-api'], ['impact'], ['can-i-deploy', 'order', '--env', 'prod'], ['publish']]) {
      const { code, text } = await run(respond, ...line);
      assert.equal(code, 2, `${line.join(' ')}\n${text}`); assert.match(text, /is not the registry\. If the address is wrong/);
    }
  }
});
test('로그인이 거절되면 토큰을 새로 받아 한 번만 다시 보내고, 그래도 거절되면 할 일을 알린다', async () => {
  const seen = new Set(), no = (res) => Boolean(res.writeHead(401, { 'content-type': 'application/problem+json' }).end('{"status":401,"title":"could not verify the token"}'));
  const old = (n, res, req) => { seen.add(req.headers.authorization); return seen.size === 1 && no(res); };
  for (const line of [['users', 'order-api'], ['publish']]) {
    seen.clear();
    const { code, text } = await run(old, ...line);
    assert.equal(code, 0, text); assert.equal(seen.size, 2);
  }
  const never = await run((n, res) => no(res), 'users', 'order-api');
  assert.equal(never.code, 2); assert.match(never.text, /The registry did not accept the login/);
});
