import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { test } from 'node:test';

test('종료 신호를 받으면 답하던 요청과 돌고 있는 시험을 마치고 끝낸다', async () => {
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import http from 'node:http'; import { stopOnSignal } from '${new URL('./shutdown.js', import.meta.url)}';
    let running = 0;
    const server = http.createServer((req, res) => {
      running = 1; setTimeout(() => { console.log('test finished'); running = 0; }, 600);
      setTimeout(() => res.end('done'), 200);
    });
    server.busy = () => running;
    server.listen(0, '127.0.0.1', () => { stopOnSignal(server); console.log(server.address().port); });`]);
  let output = '';
  child.stdout.on('data', (text) => { output += text; });
  await once(child.stdout, 'data');
  const answer = fetch(`http://127.0.0.1:${output.trim()}`);
  await new Promise((done) => setTimeout(done, 100));
  const ended = once(child, 'exit');
  child.kill('SIGTERM');
  assert.equal(await (await answer).text(), 'done');
  const [code] = await ended;
  assert.deepEqual([code, output.includes('test finished')], [0, true]);
});
