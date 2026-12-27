import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, test } from 'node:test';
import { parse } from 'yaml';
import { workspace } from './support.js';
import { carryExtensions } from '../lib/overlay.js';
import { lint } from '../lib/lint.js';

let w;
beforeEach(() => { w = workspace(); });
afterEach(() => w.remove());
const SPEC = 'specs/openapi/catalog.yaml', OVERLAY = 'specs/openapi/catalog.overlay.yaml';

test('원본에는 표준 문법만 있고, 등록하는 내용에는 확장 필드가 합쳐진다', () => {
  const c = w.catalog().byId.get('catalog-openapi');
  assert.doesNotMatch(c.source, /x-/);
  assert.deepEqual(parse(c.content).paths['/products'].post['x-allowed-callers'], ['backoffice']);
});
test('경로 이름을 바꾸고 Overlay를 고치지 않으면 줄 번호와 함께 막는다', () => {
  w.edit(SPEC, '/skus/batch-get:', '/skus/batch:');
  assert.throws(() => w.catalog(), /catalog\.overlay\.yaml:7 This item is not in the original: \$\.paths\['\/skus\/batch-get'\]\.post/);
});
test('원본에 적은 확장 필드, 여러 항목을 고르는 경로, 확장 필드가 아닌 값, extends 오류를 막는다', () => {
  const fails = (file, from, to, message) => { const own = workspace(); try { own.edit(file, from, to); assert.throws(() => own.catalog(), message); } finally { own.remove(); } };
  fails(SPEC, 'operationId: getProduct\n', 'operationId: getProduct\n      x-draft: [web]\n', /Write x-draft in catalog\.overlay\.yaml/);
  fails(OVERLAY, "$.paths['/products'].post", '$.paths.*.post', /path that points to one item/);
  fails(OVERLAY, 'update: {x-client-policy: {idempotent: true}}', 'update: {summary: 이름}', /Only extension fields can be written: summary/);
  fails(OVERLAY, 'extends: ./catalog.yaml', 'extends: ./order.yaml', /extends must be/);
});
test('빈 호출자 목록을 막고 Overlay 파일의 위치를 알려 준다', async () => {
  w.edit(OVERLAY, "$.paths['/products'].post\n    update: {x-allowed-callers: [backoffice]}", "$.paths['/products'].post\n    update: {x-allowed-callers: []}");
  const [p] = await lint(w.catalog());
  assert.deepEqual([p.rule, p.file], ['operation-access', OVERLAY]);
});

test('응답의 상태 코드를 따옴표 없이 적은 원본에도 확장 필드를 합치고 초안에 옮긴다', () => {
  w.edit(SPEC, "'200'", '200');
  w.edit(OVERLAY, 'actions:\n', "actions:\n  - target: $.paths['/products/{productId}'].get.responses['200']\n    update: {x-privacy: none}\n");
  const c = w.catalog().byId.get('catalog-openapi'), marked = (text) => parse(text).paths['/products/{productId}'].get.responses[200]['x-privacy'];
  assert.equal(marked(c.content), 'none');
  assert.equal(marked(carryExtensions(c.content, c.source)), 'none');
});
