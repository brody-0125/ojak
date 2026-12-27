// 규칙 위반과 잘못 쓴 스펙을 파일과 줄 번호로 알리는지 본다.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { after, before, mock, test } from 'node:test';
import { workspace } from './support.js';
import { checkDraft } from '../lib/explore.js';
import { lint } from '../lib/lint.js';
import { escaping } from '../lib/paths.js';
import { requireSafe } from '../lib/safety.js';

let w;
before(() => {
  w = workspace();
  // 초안 규칙만 비교하도록 계약과 배포 이력이 없는 레지스트리로 응답한다.
  mock.method(globalThis, 'fetch', async (url, { method = 'GET' } = {}) => {
    const { pathname, searchParams } = new URL(url);
    if (method === 'GET' && pathname.endsWith('/.well-known/openid-configuration')) return Response.json({});
    if (method === 'POST' && pathname.endsWith('/protocol/openid-connect/token')) return Response.json({ access_token: 'fixture', expires_in: 300 });
    if (method === 'GET' && pathname.endsWith('/search/versions')) return Response.json({ versions: [], count: 0 });
    if (method === 'GET' && pathname.endsWith('/search/artifacts')) return Response.json({ artifacts: [], count: 0 });
    if (method === 'GET' && pathname.endsWith('/versions/branch=latest')) return Response.json({ name: 'ArtifactNotFoundException' }, { status: 404 });
    if (method === 'POST' && pathname.endsWith('/artifacts') && searchParams.get('dryRun') === 'true') return Response.json({});
    assert.fail(`Unexpected request: ${method} ${pathname}`);
  });
});
after(() => { mock.restoreAll(); w.remove(); });

const SHIPPING = 'specs/asyncapi/shipping.yaml';
const read = (file) => readFileSync(`${w.root}/${file}`, 'utf8');
const lineOf = (text, part) => text.slice(0, text.indexOf(part)).split('\n').length;
const channel = (text, body) => text.replace('channels:\n', `channels:\n  extra:\n${body}\n`);
const receive = (text) => text.replace('operations:\n', "operations:\n  onExtra:\n    action: receive\n    channel:\n      $ref: '#/channels/extra'\n");
const draft = async (content, id = 'shipping-asyncapi') => (await checkDraft(w.catalog(), { id, content })).contracts.flatMap((c) => c.ruleViolations ?? []);
async function edited(file, change, run) {
  const original = read(file);
  try { writeFileSync(`${w.root}/${file}`, change(original)); return await run(); } finally { writeFileSync(`${w.root}/${file}`, original); }
}

test('초안에 새로 넣은 토픽도 규칙으로 검사한다', async () => {
  const text = read(SHIPPING);
  assert.deepEqual(await draft(text), []);
  for (const [content, expected] of [
    [receive(channel(text, '    address: commerce.order.nope.v1')), /No service publishes this topic: commerce\.order\.nope\.v1/],
    [receive(channel(text, '    address: commerce.order.completed.v1')), /why you receive an event with personal data/],
    [channel(text, '    address: commerce.shipping.extra.v1'), /No operation in this document uses this channel/],
    [text.replace('description: 배송 완료를 알린다', "description: 배송 완료를 알린다\n    bindings: { kafka: { topicConfiguration: { 'retention.ms': 999999999999 } } }"), /allows retention of up to 30 days\. It is 11574\.1 days now/],
  ]) {
    const found = await draft(content);
    assert.equal(found.length, 1, JSON.stringify(found));
    assert.match(found[0].message, expected);
    assert.ok(found[0].line > 1);
  }
});
test('발행하는 이벤트에 메시지나 스키마가 없으면 추가할 곳을 알린다', async () => {
  const send = (text) => text.replace('operations:\n', "operations:\n  publishExtra:\n    action: send\n    channel:\n      $ref: '#/channels/extra'\n");
  const text = read(SHIPPING), body = '    address: commerce.shipping.extra.v1\n    description: 새 이벤트';
  assert.match((await draft(send(channel(text, body))))[0].message, /needs messages with the message name/);
  const named = send(channel(text, `${body}\n    messages:\n      Extra:\n        $ref: '#/components/messages/Extra'`)).replace('  messages:\n    Ship', "  messages:\n    Extra:\n      name: commerce.shipping.extra.v1\n      contentType: application/json\n      payload: { $ref: ../json-schema/shipping.extra.v1.schema.json }\n    Ship");
  assert.match((await draft(named)).map((v) => v.message).join('\n'), /There is no schema for commerce\.shipping\.extra\.v1\. Add it to specs\/json-schema or specs\/proto/);
});
test('형식이 틀린 AsyncAPI는 파일과 줄을 알린다', async () => {
  for (const [change, line, message] of [
    [(t) => channel(t, '    description: 주소가 없다'), 'extra:', 'channels.extra.address is missing'],
    [(t) => t.replace('action: send', 'action: publish'), 'action: publish', 'must be send or receive'],
  ]) {
    await edited(SHIPPING, change, () => {
      const at = lineOf(read(SHIPPING), line);
      assert.throws(() => w.catalog(), (e) => e.expected && e.message.includes(message) && [at, at - 1].some((n) => e.message.startsWith(`${SHIPPING}:${n} `)), `${message} ${at}`);
    });
  }
});
test('형식이 틀린 OpenAPI는 내부 오류가 아니라 파일과 줄을 알린다', async () => {
  const file = 'specs/openapi/point.yaml';
  for (const change of [(t) => t.replace(/\$ref: .*/, '$ref: 5'), (t) => t.replace(/^( +)operationId: .*\n/m, '$&$1parameters: 5\n')]) {
    await edited(file, change, () => assert.rejects(async () => lint(w.catalog()), (e) => e.expected && /^specs\/openapi\/point\.yaml:\d+ /.test(e.message)));
  }
});
test('스키마의 낱말이 틀린 형태면 어느 명령에서나 고칠 곳을 알린다', async () => {
  const balance = (key, value) => (t) => t.replace('    Balance:\n', `    Balance:\n      ${key}: ${value}\n      x-old:\n`).replace(/(x-old:\n)[^]*?(\n {4}\w)/, '$1$2');
  for (const [key, value, message] of [['required', 'balance', 'must be a list of field names'], ['enum', '5', 'must be a list of values'], ['allOf', '[]', 'must be a list of schemas'], ['oneOf', '{}', 'must be a list of schemas'], ['properties', '[a]', 'must be a list of field names'], ['type', '5', 'must be a type name'], ['items', 'text', 'must be a schema']]) {
    const content = balance(key, value)(read('specs/openapi/point.yaml'));
    await assert.rejects(draft(content, 'point-openapi'), (e) => e.expected && e.message.includes(`components.schemas.Balance.${key} ${message}`), key);
  }
  const event = 'specs/json-schema/shipping.delivered.v1.schema.json', id = 'commerce.shipping.delivered.v1', wrong = (t) => JSON.stringify({ ...JSON.parse(t), required: 'orderId' });
  await assert.rejects(draft(wrong(read(event)), id), (e) => e.expected && /required must be a list of field names/.test(e.message));
  await edited(event, wrong, () => assert.throws(() => w.catalog(), (e) => e.expected && e.message.startsWith(`${event}:1 required must be`)));
  await edited('specs/openapi/point.overlay.yaml', (t) => t.replace('update: {x-allowed-callers: [order]}', 'update: order'), () => assert.throws(() => w.catalog(), (e) => e.expected && /point\.overlay\.yaml:5 Each action needs target and update/.test(e.message)));
  await edited('specs/openapi/point.overlay.yaml', (t) => t.replace('[order]', 'order'), () => assert.rejects(async () => lint(w.catalog()), (e) => e.expected && /x-allowed-callers must be a list of service names/.test(e.message)));
});
test('Overlay에 적은 확장 필드의 위반은 Overlay의 그 줄을 가리킨다', async () => {
  const file = 'specs/openapi/member.overlay.yaml';
  await edited(file, (t) => t.replace(/x-privacy: \w+/, 'x-privacy: secret'), async () => {
    const found = (await lint(w.catalog())).filter((p) => p.file === file);
    assert.deepEqual([...new Set(found.map((p) => p.line))], [lineOf(read(file), 'x-privacy: secret')], JSON.stringify(found));
  });
});
test('저장소 밖을 가리키는 파일과 폴더를 찾고, 같은 폴더의 다른 파일은 통과시킨다', () => {
  mkdirSync(`${w.root}/links/in`, { recursive: true });
  symlinkSync('/tmp', `${w.root}/links/out`); symlinkSync('/etc/hosts', `${w.root}/links/in/hosts`);
  assert.deepEqual(escaping(w.root, `${w.root}/links`, ['in/a.ts', 'in/hosts', 'out/a.ts', 'out/deep/b.ts', 'new/c.ts', '../../x.ts']), ['in/hosts', 'out/a.ts', 'out/deep/b.ts', '../../x.ts']);
});
test('안전하지 않은 문서는 다시 물어도 거절한다', () => {
  const doc = { openapi: '3.0.3', info: { title: 'x', version: '1' }, paths: { '/a': { get: { operationId: 'a"; evil()', responses: {} } } } };
  for (let i = 0; i < 2; i += 1) assert.throws(() => requireSafe('x-openapi', doc), (e) => e.expected);
});
