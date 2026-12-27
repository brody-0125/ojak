// 응답 필드의 x-draft(인수 조건 A-10, A-11)와 초안 검사의 규칙(A-12).
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { parse, stringify } from 'yaml';
import { workspace } from './support.js';
import { findProposal } from '../lib/approval.js';
import { draftFields, pairProblems } from '../lib/compatibility/compat.js';
import { lint } from '../lib/lint.js';

let w, catalog;
before(() => { w = workspace(); catalog = w.catalog(); });
after(() => w.remove());

const spec = (mark) => ({ type: 'OPENAPI', artifactId: 'x-openapi', content: stringify({ openapi: '3.0.3', info: { title: 'x', version: '1' }, components: { schemas: { Item: { type: 'object', properties: { id: { type: 'string' }, sellerName: { type: 'string', ...(mark && { 'x-draft': mark }) } } } } }, paths: { '/a': { get: { operationId: 'list', responses: { 200: { description: 'ok', content: { 'application/json': { schema: { type: 'object', properties: { items: { type: 'array', items: { $ref: '#/components/schemas/Item' } } } } } } } } } } } }) });
const blocked = (problems) => problems.filter((p) => p.level === 'block').map((p) => p.path);

test('A-10, A-11: 구현 전인 필드를 읽는 서비스만 배포를 막고, 표시를 지우면 막지 않는다', () => {
  const marked = spec(['order']);
  assert.deepEqual([...draftFields(parse(marked.content), parse(marked.content).paths['/a'].get)], [['items[].sellerName', ['order']]]);
  const use = (caller, fields) => ({ caller, operations: ['list'], ...(fields && { fields: { list: fields } }) });
  assert.deepEqual(blocked(pairProblems(marked, marked, use('order', ['items[].sellerName']))), ['list response items[].sellerName']);
  assert.deepEqual(blocked(pairProblems(marked, marked, use('order'))), ['list response items[].sellerName']);
  assert.deepEqual(blocked(pairProblems(marked, marked, use('cart', ['items[].id']))), []);
  assert.deepEqual(blocked(pairProblems(marked, marked, use('cart'))), []);
  assert.deepEqual(blocked(pairProblems(spec(), marked, use('order', ['items[].sellerName']))), []);
});

test('A-10: 필드에 표시를 더한 MR은 요청한 팀의 승인이 필요한 제안이다', async () => {
  const c = catalog.byId.get('catalog-openapi'), doc = parse(c.content);
  doc.components.schemas.SkuDetail.properties.sellerName = { type: 'string', 'x-draft': ['order'] };
  const content = stringify(doc), own = { ...c, content };
  const found = await findProposal({ ...catalog, own: [own], docs: new Map([...catalog.docs, ['catalog-openapi', parse(content)]]) });
  assert.deepEqual([found.providers, found.consumers], [['catalog'], ['order']]);
});

test('A-12: 필드의 x-draft가 목록이 아니면 규칙 위반이다', async () => {
  const c = catalog.byId.get('catalog-openapi'), doc = parse(c.content);
  doc.components.schemas.SkuDetail.properties.name['x-draft'] = [];
  const draft = { ...c, content: stringify(doc), source: undefined };
  const found = await lint({ ...catalog, contracts: [draft], own: [draft] }, 'catalog-openapi');
  assert.deepEqual(found.map((p) => p.rule), ['draft-field']);

  // 요청 본문이나 additionalProperties의 표시는 승인과 배포 검사가 읽지 않으므로 거절한다.
  const sent = parse(c.content);
  const schema = { type: 'object', properties: { memo: { type: 'string', 'x-draft': ['cart'] } } };
  Object.values(sent.paths)[0].post = { operationId: 'addMemo', requestBody: { content: { 'application/json': { schema } } }, responses: { 204: { description: 'ok' } } };
  const posted = { ...c, content: stringify(sent), source: undefined };
  const rules = await lint({ ...catalog, contracts: [posted], own: [posted] }, 'catalog-openapi');
  assert.ok(rules.some((p) => p.rule === 'draft-field' && p.message.includes('2xx')));
});
