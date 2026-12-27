// 계약 시험이 보내는 요청이 스펙에 적은 형식인지 본다.
import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { operationNames, runTest } from './tester.js';

const EX = (value) => ({ examples: { default: { value } } });
/** operation 하나를 시험하고, 서비스가 받은 요청을 돌려준다. */
async function sent(op, components = {}, method = 'post') {
  let seen;
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const type = req.headers['content-type'], body = Buffer.concat(chunks);
    seen = { url: req.url, type, body: body.toString(), form: type?.startsWith('multipart/') ? await new Response(body, { headers: { 'content-type': type } }).formData() : undefined };
    res.writeHead(204).end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const doc = { openapi: '3.0.3', components, paths: { '/files': { [method]: { operationId: 'send', responses: { 204: { description: 'done' } }, ...op } } } };
  try { await runTest(doc, { endpoint: `http://127.0.0.1:${server.address().port}`, operations: operationNames(doc).map((o) => o.name) }); } finally { server.close(); }
  return seen;
}

test('multipart: 경계 문자열이 있는 요청에 파일, 배열, 객체를 따로 넣는다', async () => {
  const schema = { $ref: '#/components/schemas/Upload' }, properties = { file: { type: 'string', format: 'binary' }, pages: { type: 'array', items: { type: 'string', format: 'binary' } }, note: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } }, meta: { type: 'object' } };
  const { form } = await sent({ requestBody: { content: { 'multipart/form-data': { schema, ...EX({ file: 'data', pages: ['1', '2'], note: 'n', tags: ['a', 'b'], meta: { k: 1 } }) } } } }, { schemas: { Upload: { type: 'object', properties } } });
  assert.deepEqual([form.get('file').name, await form.get('file').text(), form.getAll('pages').length, form.get('note'), form.getAll('tags')], ['file.bin', 'data', 2, 'n', ['a', 'b']]);
  assert.deepEqual([form.get('meta').type, await form.get('meta').text()], ['application/json', '{"k":1}']);
});
test('본문의 형식이 여럿이면 JSON으로 보낸다', async () => {
  const { type, body } = await sent({ requestBody: { content: { 'application/x-www-form-urlencoded': EX({ a: '1' }), 'application/json': EX({ a: '1' }) } } });
  assert.deepEqual([type, body], ['application/json', '{"a":"1"}']);
});
test('배열 파라미터의 구분자는 style을 따른다', async () => {
  const p = (name, more) => ({ name, in: 'query', schema: { type: 'array' }, ...EX(['a', 'b']), ...more });
  const { url } = await sent({ parameters: [p('f'), p('c', { explode: false }), p('s', { style: 'spaceDelimited' }), p('p', { style: 'pipeDelimited' })] }, {}, 'get');
  assert.equal(url, '/files?f=a&f=b&c=a%2Cb&s=a+b&p=a%7Cb');
});
