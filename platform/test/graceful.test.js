// 컨테이너로 띄우는 서버가 종료 신호를 받고 바로 끝나는지 확인한다. 인프라가 필요 없다.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const url = new URL('../lib/graceful.js', import.meta.url);
const start = async (graceMs) => {
  const server = spawn(process.execPath, ['--input-type=module', '-e', `
    import { createServer } from 'node:http'; import { stopOnSignal } from '${url}';
    const http = createServer((q, r) => { if (q.url === '/slow') { r.write('first '); setTimeout(() => r.end('last'), 300); } else if (q.url === '/open') r.write('open'); else r.end('ok'); });
    http.listen(0, '127.0.0.1', () => { stopOnSignal(http, { graceMs: ${graceMs} }); console.log(http.address().port); });`]);
  const [port] = await once(server.stdout, 'data');
  return { base: `http://127.0.0.1:${String(port).trim()}`, stop: async (signal) => { const from = Date.now(), end = once(server, 'exit'); server.kill(signal); const [code] = await end; return { code, ms: Date.now() - from }; } };
};

test('종료 신호를 받으면 답하던 요청을 마치고 0으로 끝난다', async () => {
  for (const signal of ['SIGTERM', 'SIGINT']) {
    const { base, stop } = await start(5000);
    await (await fetch(base)).text(); // 쉬는 연결은 기다리지 않는다.
    const slow = await fetch(`${base}/slow`), end = stop(signal);
    assert.equal(await slow.text(), 'first last');
    const { code, ms } = await end;
    assert.equal(code, 0);
    assert.ok(ms < 3000, `${ms} ms`);
  }
});

test('끝나지 않는 응답이 있어도 정한 시간 뒤에는 끝난다', async () => {
  const { base, stop } = await start(200), open = await fetch(`${base}/open`), end = stop('SIGTERM');
  await assert.rejects(open.text());
  assert.equal((await end).code, 0);
});

test('ojak mcp --http는 종료 신호에 바로 끝난다', async () => {
  const free = createServer().listen(0, '127.0.0.1');
  await once(free, 'listening');
  const { port } = free.address();
  await new Promise((done) => free.close(done));
  const mcp = spawn(process.execPath, [fileURLToPath(new URL('../ojak.js', import.meta.url)), 'mcp', '--http', '--port', String(port)], { cwd: fileURLToPath(new URL('../../examples/commerce/', import.meta.url)) });
  await once(mcp.stdout, 'data');
  const end = once(mcp, 'exit');
  mcp.kill('SIGTERM');
  assert.deepEqual(await end, [0, null]);
});
