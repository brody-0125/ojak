import assert from 'node:assert/strict';
import test from 'node:test';
import { parseSections, type SectionConfig } from '../src/domain/model/layout.ts';
import type { Client, Product } from '../src/domain/model/page.ts';
import { DisplayService } from '../src/domain/service/display-service.ts';

const mouse: Product = { productId: 'P1', name: '마우스', description: '', imageUrl: 'i', price: 100, soldOut: false, skuIds: ['S1'] };
const web: Client = { platform: 'WEB', appVersion: '1.0.0' };

function service(sections: SectionConfig[], over: { products?: () => Promise<Product[]>; reviews?: () => Promise<any> } = {}) {
  const dropped: string[] = [];
  const svc = new DisplayService(
    { findPublished: async (slug) => ({ slug, title: 't', version: 1, sections }), saveDraft: async () => 1, publishDraft: async () => null },
    { load: over.products ?? (async () => [mouse]), forget: async () => {}, find: async () => mouse },
    { summary: over.reviews ?? (async () => ({ reviewCount: 3 })) },
    { sectionDropped: (id) => dropped.push(id) });
  return { svc, dropped };
}
const banner: SectionConfig = { id: 'b', type: 'HERO_BANNER', imageUrl: 'i', altText: 'a' };
const carousel: SectionConfig = { id: 'c', type: 'PRODUCT_CAROUSEL', heading: 'h', source: { productIds: ['P1'] } };

test('실패한 섹션만 빼고 나머지를 보낸다', async () => {
  const { svc, dropped } = service([banner, carousel], { products: async () => { throw new Error('timeout'); } });
  assert.deepEqual((await svc.page('home', web))?.sections.map((s) => s.id), ['b']);
  assert.deepEqual(dropped, ['c']);
});

test('옛 앱에는 그릴 수 없는 섹션을 보내지 않는다', async () => {
  const { svc } = service([{ id: 'd', type: 'PRODUCT_DETAIL' }, { id: 'r', type: 'REVIEW_SUMMARY' }]);
  const ids = async (platform: Client['platform'], appVersion: string) => (await svc.productPage('P1', { platform, appVersion }))?.sections.map((s) => s.id);
  assert.deepEqual(await ids('IOS', '1.9.9'), ['d']);
  assert.deepEqual(await ids('IOS', '2.0.0'), ['d', 'r']);
  assert.deepEqual(await ids('IOS', '10.0.0'), ['d', 'r']);
  assert.deepEqual(await ids('WEB', '1.0.0'), ['d', 'r']);
});

test('옵션이 여러 개면 상세 화면으로 보낸다', async () => {
  const { svc } = service([carousel], { products: async () => [mouse, { ...mouse, skuIds: ['S1', 'S2'] }] });
  const section = (await svc.page('home', web))!.sections[0];
  assert.ok(section.kind === 'ProductCarousel');
  assert.deepEqual(section.products.map((p) => p.action.kind), ['AddToCart', 'Navigate']);
});

test('잘못된 구성은 저장하지 않는다', () => {
  for (const bad of ['{', '{}', '[{"id":"a","type":"X"}]', '[{"id":"a","type":"PRODUCT_CAROUSEL","heading":"h"}]', JSON.stringify([banner, banner])]) {
    assert.throws(() => parseSections(bad), { code: 'INVALID_SECTIONS' });
  }
  assert.equal(parseSections(JSON.stringify([banner, carousel])).length, 2);
});
