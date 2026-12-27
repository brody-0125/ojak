// 상품을 등록하고 재고를 입고한 뒤 홈과 상품 상세 화면을 게시하고, 예시 회원에게 쿠폰과 적립금을 준다. 여러 번 실행해도 된다.
import { randomUUID } from 'node:crypto';
import { call, eventually, graphql, login, publish, terminal } from './support.js';

const image = (id) => `https://img.example.com/${id}.jpg`;
const PRODUCTS = [
  { productId: 'PRD-1002', name: '무선 마우스', categoryId: 'CAT-10', imageUrl: image(10023), skus: [
    { skuId: 'SKU-10023', barcode: '8801234567890', name: '무선 마우스 블랙', price: 15900 },
    { skuId: 'SKU-10024', barcode: '8801234567891', name: '무선 마우스 화이트', price: 17900 }] },
  { productId: 'PRD-2001', name: '기계식 키보드', categoryId: 'CAT-20', imageUrl: image(20001), skus: [
    { skuId: 'SKU-20001', barcode: '8809876543210', name: '기계식 키보드', price: 39000 }] },
  { productId: 'PRD-3001', name: '장패드', categoryId: 'CAT-20', imageUrl: image(30001), skus: [
    { skuId: 'SKU-30001', barcode: '8805555555550', name: '장패드', price: 12000 }] },
];
const STOCK = [{ skuId: 'SKU-10023', quantity: 50 }, { skuId: 'SKU-10024', quantity: 30 }, { skuId: 'SKU-20001', quantity: 20 }, { skuId: 'SKU-30001', quantity: 20 }];

export async function seed() {
  for (const p of PRODUCTS) await publish('commerce.catalog.product-changed.v1', p.productId, { ...p, changedAt: new Date().toISOString() });

  // 상품 이벤트를 WMS가 받을 때까지 입고 등록은 422로 거절된다.
  const before = await stock();
  await eventually('입고 등록', async () =>
    (await call('wms', 'POST', '/inbound-orders', { caller: 'backoffice', body: { lines: STOCK, expectedAt: new Date().toISOString() } })).status === 201);
  await terminal(['auto', '--idle', '1', '--types', 'RECEIVE,PUTAWAY']);
  await eventually('재고 반영', async () => (await stock()) >= before + STOCK.reduce((sum, s) => sum + s.quantity, 0));

  const pages = {
    home: ['홈', [
      { id: 'hero', type: 'HERO_BANNER', imageUrl: image('winter'), altText: '겨울 기획전', url: '/events/winter' },
      { id: 'picks', type: 'PRODUCT_CAROUSEL', heading: '추천 상품', source: { productIds: ['PRD-1002', 'PRD-2001'] } }]],
    'product-detail': ['상품 상세', [{ id: 'detail', type: 'PRODUCT_DETAIL' }, { id: 'reviews', type: 'REVIEW_SUMMARY' }]],
  };
  for (const [slug, [title, sections]] of Object.entries(pages)) {
    for (const [id, variables] of [['SavePageDraft', { input: { slug, title, sectionsJson: JSON.stringify(sections) } }], ['PublishPage', { slug }]]) {
      const { errors } = await graphql(id, variables, 'backoffice');
      if (errors) throw new Error(JSON.stringify(errors));
    }
  }

  await join('a@example.com');
}

/** 가입하고 로그인한 뒤 가입 쿠폰과 적립금 5,000원을 받는다. member가 모의 서버라 가입 이벤트를 대신 발행하고, 적립금은 지난 구매로 쌓은 것처럼 만든다. */
export async function join(email) {
  // 예시 회원은 인증 서버에 이미 있어 409로 답한다.
  const joined = await call('storefront-bff', 'POST', '/members', { as: 'member', body: { email, password: 'temp-password', name: '예시 회원' } });
  if (![201, 409].includes(joined.status)) throw new Error(`가입하지 못했습니다: ${JSON.stringify(joined.body)}`);
  const token = await login(email, 'temp-password');
  const memberId = JSON.parse(Buffer.from(token.split('.')[1], 'base64url')).member_id;
  if (!(await call('storefront-bff', 'GET', '/points/transactions', { as: 'point', token })).body.items.length) {
    const now = new Date().toISOString();
    await publish('commerce.member.registered.v1', memberId, { memberId, email, registeredAt: now });
    await publish('commerce.order.completed.v1', `ord_past_${memberId}`, { orderId: `ord_past_${memberId}`, memberId, paid: 500_000, lines: [], completedAt: now });
    await eventually('쿠폰과 적립금', async () => (await coupons(token)).length === 1 && (await points(token)) === 5000);
  }
  return { token, memberId, couponId: (await coupons(token))[0]?.couponId };
}
export const newMember = () => join(`${randomUUID()}@example.com`);
export const coupons = async (token) => (await call('storefront-bff', 'GET', '/coupons', { as: 'promotion', token })).body.items;
export const points = async (token) => (await call('storefront-bff', 'GET', '/points/balance', { as: 'point', token })).body.balance;

export async function stock() {
  const { body } = await call('inventory', 'GET', `/availability?skuIds=${STOCK.map((s) => s.skuId).join(',')}`, { caller: 'storefront-bff' });
  return body.items.reduce((sum, i) => sum + i.available, 0);
}

if (import.meta.filename === process.argv[1]) {
  await seed();
  console.log('Seed data is ready');
}
