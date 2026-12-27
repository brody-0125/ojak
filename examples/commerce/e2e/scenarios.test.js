// 사양서의 흐름을 실제 서비스로 끝까지 실행한다. 먼저 tools/run-local.sh로 서비스를 띄운다.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { promisify } from 'node:util';
import { call, deviceToken, eventually, graphql, newTrace, pg, publish, recordEvents, ROOT, terminal } from './support.js';
import { coupons, newMember, points, seed, stock } from './seed.js';

let token, couponId, events;
const expectedDeadLetters = new Set();
before(async () => {
  events = await recordEvents();
  await seed();
  ({ token, couponId } = await newMember());
});
after(async () => {
  await events.stop();
  assert.deepEqual(events.problems, [], '스키마나 공통 헤더와 다른 이벤트가 없어야 한다');
  assert.deepEqual(events.deadLetters.filter((d) => !expectedDeadLetters.has(d.id)), [], '처리에 실패한 이벤트가 없어야 한다');
});

const bff = { caller: 'storefront-bff' };
const order = async (id) => (await call('order', 'GET', `/orders/${id}`, bff)).body;
const payment = async (id) => (await call('payment', 'GET', `/payments/${id}`, bff)).body;
const orderIs = (id, status) => eventually(`주문 ${status}`, async () => ((await order(id)).status === status ? true : (await order(id)).status) === true);

async function checkout(items, extra = {}, key, as = token) {
  const r = await call('storefront-bff', 'POST', '/checkout', { token: as, key, body: { items, addressId: 'adr_1', pointAmount: 0, paymentMethod: 'CARD', ...extra } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}
const confirm = (c, pgToken = 'pg_ok', as = token) =>
  call('storefront-bff', 'POST', `/checkout/${c.orderId}/confirm`, { token: as, body: { paymentId: c.paymentId, pgToken } }).then((r) => r.body.paymentStatus);
async function paidOrder(items, extra, as) {
  const c = await checkout(items, extra, undefined, as);
  assert.equal(await confirm(c, 'pg_ok', as), 'CAPTURED');
  await orderIs(c.orderId, 'PAID');
  return c;
}
/** 고객이 취소나 반품을 신청한다. lines가 없으면 전체다. */
const claim = (orderId, type, lines, options) => call('storefront-bff', 'POST', '/claims', { as: 'claim', token, ...options, body: { orderId, type, lines, reason: '단순 변심' } });
async function cancel(orderId) {
  const r = await claim(orderId, 'CANCEL');
  assert.deepEqual([r.status, r.body.status], [201, 'COMPLETED'], JSON.stringify(r.body));
  return r.body;
}
const claimIs = (claimId, status, as = token) => eventually(`신청 ${status}`, async () => {
  const { body } = await call('storefront-bff', 'GET', `/claims/${claimId}`, { as: 'claim', token: as });
  return body.status === status && body;
});
async function deliver(orderId) {
  await terminal(['auto', '--idle', '2', '--types', 'PICK,PACK']);
  await orderIs(orderId, 'DELIVERED');
}
/** 반품을 신청하고, 회수한 상품을 단말이 검수하고, 환불이 끝날 때까지 기다린다. */
async function returned(orderId, lines, as = token) {
  const r = await claim(orderId, 'RETURN', lines, { token: as });
  assert.deepEqual([r.status, r.body.status], [201, 'APPROVED'], JSON.stringify(r.body));
  await eventually('반품 검수', async () => /ReturnInspect/.test(await terminal(['auto', '--idle', '1', '--types', 'RETURN_INSPECT'])));
  return claimIs(r.body.claimId, 'COMPLETED', as);
}
/** 이 주문의 피킹 작업을 받는다. */
async function claimPick(device) {
  const r = await eventually('피킹 작업', async () => (await call('wms', 'POST', '/tasks/claim-next', { device, key: null, body: { types: ['PICK'] } })).body.task);
  return r;
}
const mouse = (quantity = 1) => [{ skuId: 'SKU-10023', quantity }];

test('전시: 홈과 상품 상세를 조회하고, 등록하지 않은 쿼리와 권한 없는 편집을 거절한다', async () => {
  const client = { platform: 'IOS', appVersion: '2.1.0' };
  const home = await graphql('Home', { client });
  assert.equal(home.errors, undefined, JSON.stringify(home.errors));
  assert.deepEqual(home.data.page.sections.map((s) => s.__typename), ['HeroBannerSection', 'ProductCarouselSection']);
  const [multi, single] = home.data.page.sections[1].products;
  assert.equal(multi.action.__typename, 'NavigateAction');
  assert.deepEqual(single.action, { __typename: 'AddToCartAction', skuId: 'SKU-20001' });
  assert.equal(single.soldOut, false);

  const types = async (appVersion) => (await graphql('ProductPage', { productId: 'PRD-1002', client: { platform: 'IOS', appVersion } })).data.productPage.sections.map((s) => s.__typename);
  assert.deepEqual(await types('2.0.0'), ['ProductDetailSection', 'ReviewSummarySection']);
  assert.deepEqual(await types('1.0.0'), ['ProductDetailSection']);
  assert.equal((await graphql('Everything', {})).errors[0].extensions.code, 'QUERY_NOT_REGISTERED');
  assert.equal((await graphql('PublishPage', { slug: 'home' })).errors[0].extensions.code, 'CALLER_NOT_ALLOWED');
});

test('주문부터 구매 확정까지: 쿠폰과 적립금을 쓰고 러스트 단말이 출고한다', async () => {
  const before = await stock();
  const key = randomUUID();
  const items = [{ skuId: 'SKU-10023', quantity: 2 }, { skuId: 'SKU-20001', quantity: 1 }];
  const c = await checkout(items, { couponId, pointAmount: 800 }, key);
  assert.equal(c.amount, 15900 * 2 + 39000 - 3000 - 800);
  assert.equal((await checkout(items, { couponId, pointAmount: 800 }, key)).orderId, c.orderId, '같은 멱등 키는 같은 주문');
  assert.equal(await stock(), before - 3, '재고를 한 번만 예약');

  assert.equal(await confirm(c), 'CAPTURED');
  await orderIs(c.orderId, 'PAID');
  const output = await terminal(['auto', '--idle', '2', '--types', 'PICK,PACK']);
  assert.match(output, /상차 완료/);
  await orderIs(c.orderId, 'DELIVERED');
  const tracking = await call('storefront-bff', 'GET', `/orders/${c.orderId}/tracking`, { token });
  assert.equal(tracking.body.shipment.status, 'DELIVERED');
  assert.equal((await call('storefront-bff', 'POST', `/orders/${c.orderId}/complete`, { as: 'order', token })).body.status, 'COMPLETED');

  const names = () => [...new Set(events.events.filter((e) => e.key === c.orderId).map((e) => e.name))];
  await eventually('이벤트', () => names().includes('order.completed'));
  assert.deepEqual(names().sort(), ['order.completed', 'order.confirmed', 'payment.captured', 'shipping.delivered', 'shipping.status-changed',
    'wms.outbound-shipped', 'wms.outbound-status-changed']);
  assert.equal(events.of('order.confirmed', c.orderId).length, 1);
  assert.equal(await stock(), before - 3, '출고해도 판매 가능 수량은 그대로');
  // 결제한 금액의 1%를 적립한다.
  await eventually('구매 적립', async () => (await points(token)) === 5000 - 800 + Math.floor(c.amount / 100));
  const page = await call('storefront-bff', 'GET', '/my-page', { token });
  assert.deepEqual([page.body.couponCount, page.body.pointBalance], [0, await points(token)]);
  assert.ok(page.body.orders.some((o) => o.orderId === c.orderId));
});

test('카드 거절 뒤 다시 결제하고, 피킹 전에 취소하면 환불되고 재고가 돌아온다', async () => {
  const before = await stock();
  const c = await checkout(mouse());
  assert.equal(await confirm(c, 'pg_fail_1'), 'FAILED');
  assert.equal((await order(c.orderId)).status, 'PENDING_PAYMENT');
  assert.equal(await confirm(c), 'CAPTURED');
  await orderIs(c.orderId, 'PAID');
  assert.equal((await cancel(c.orderId)).refundAmount, c.amount);
  assert.equal((await order(c.orderId)).status, 'CANCELLED');
  await eventually('환불', async () => (await payment(c.paymentId)).status === 'REFUNDED');
  await eventually('재고 복구', async () => (await stock()) === before);
  assert.match(await terminal(['auto', '--idle', '1', '--types', 'PICK']), /^$/, '취소된 출고는 작업으로 나오지 않는다');
});

test('출고 취소가 주문 확정보다 먼저 오면 출고를 만들지 않는다', async () => {
  const c = await checkout(mouse());
  await call('wms', 'PUT', `/outbound-orders/by-order/${c.orderId}/cancellation`, { caller: 'claim' });
  assert.equal(await confirm(c), 'CAPTURED');
  await eventually('주문 확정 이벤트', () => events.of('order.confirmed', c.orderId)[0]);
  assert.match(await terminal(['auto', '--idle', '2', '--types', 'PICK']), /^$/);
  await cancel(c.orderId);
  await eventually('환불', async () => (await payment(c.paymentId)).status === 'REFUNDED');
});

test('결품이면 주문을 취소하고 환불한다. 실사 작업이 재고를 맞춘다', async () => {
  const c = await paidOrder(mouse(2));
  await eventually('피킹 작업', async () => /결품 신고/.test(await terminal(['shortage'])));
  await orderIs(c.orderId, 'CANCELLED');
  await eventually('환불', async () => (await payment(c.paymentId)).status === 'REFUNDED');
  assert.deepEqual((await eventually('결품 이벤트', () => events.of('wms.outbound-shortage', c.orderId)[0])).body.missingLines, [{ skuId: 'SKU-10023', quantity: 2 }]);
  assert.ok(events.of('wms.stock-adjusted', 'SKU-10023').some((e) => e.body.reason === 'REASON_PICK_SHORTAGE' && e.body.quantityDelta === -2));
  assert.equal(events.of('order.cancelled', c.orderId)[0].body.reason, 'SHORTAGE');
  const v2 = await eventually('v2 취소 이벤트', () => events.of('order.cancelled.v2', c.orderId)[0]);
  assert.deepEqual([v2.body.fullyCancelled, v2.body.refund], [true, { payment: 31800, point: 0 }], 'v1과 v2를 함께 보낸다');
  assert.match(await terminal(['--worker', 'W-COUNT', 'auto', '--idle', '1', '--types', 'COUNT']), /완료/);
});

test('일부만 결품이면 그만큼만 취소해 환불하고 나머지는 출고한다', async () => {
  const before = await stock();
  const member = await newMember(), { token } = member;
  const c = await paidOrder([...mouse(2), { skuId: 'SKU-10024', quantity: 1 }], { couponId: member.couponId }, token);
  assert.equal(c.amount, 15900 * 2 + 17900 - 3000);
  await eventually('피킹 작업', async () => /SKU-10023|블랙 x2/.test(await terminal(['shortage'])));

  // 할인 3,000원 가운데 취소한 금액의 비율인 1,919원을 빼고 돌려준다.
  const refund = 15900 * 2 - Math.floor(3000 * 31800 / 49700);
  const cancelled = await eventually('부분 취소 이벤트', () => events.of('order.cancelled.v2', c.orderId)[0]);
  assert.equal(cancelled.body.fullyCancelled, false);
  assert.deepEqual(cancelled.body.lines.map((l) => [l.skuId, l.quantity]), [['SKU-10023', 2]]);
  assert.deepEqual(cancelled.body.refund, { payment: refund, point: 0 });
  await eventually('일부 환불', async () => (await payment(c.paymentId)).refundedAmount === refund);
  const current = await order(c.orderId);
  assert.equal(current.status, 'PREPARING');
  assert.deepEqual(current.lines.map((l) => l.cancelledQuantity), [2, 0]);
  assert.deepEqual(current.refunded, { payment: refund, point: 0 });

  assert.match(await terminal(['auto', '--idle', '2', '--types', 'PICK,PACK']), /상차 완료/);
  await orderIs(c.orderId, 'DELIVERED');
  assert.deepEqual((await eventually('출고 이벤트', () => events.of('wms.outbound-shipped', c.orderId)[0])).body.packages.flatMap((p) => p.lines), [{ skuId: 'SKU-10024', quantity: 1 }]);
  await call('storefront-bff', 'POST', `/orders/${c.orderId}/complete`, { as: 'order', token });
  assert.equal((await eventually('구매 확정', () => events.of('order.completed', c.orderId)[0])).body.paid, c.amount - refund);
  assert.equal(events.of('order.cancelled', c.orderId).length, 0, 'v1은 전체 취소만 알린다');
  await eventually('재고', async () => (await stock()) === before - 3);
  await terminal(['--worker', 'W-COUNT', 'auto', '--idle', '1', '--types', 'COUNT']);
});

test('적립금이 부족해 실패한 주문을 같은 멱등 키로 다시 보내면 처리한다', async () => {
  const before = await stock();
  const key = randomUUID();
  const send = (pointAmount) => call('storefront-bff', 'POST', '/checkout', { token, key, body: { items: mouse(), addressId: 'adr_1', pointAmount, paymentMethod: 'CARD' } });
  for (let i = 0; i < 2; i++) assert.equal((await send(6000)).body.code, 'INSUFFICIENT_POINTS');
  await eventually('재고 복구', async () => (await stock()) === before);
  const c = await send(1000);
  assert.equal(c.status, 201, JSON.stringify(c.body));
  assert.equal(await stock(), before - 1);
  await cancel(c.body.orderId);
  await eventually('재고 복구', async () => (await stock()) === before);
});

test('같은 멱등 키로 다른 내용을 주문하거나 같은 주문을 다른 금액으로 결제하려 하면 거절한다', async () => {
  const key = randomUUID(), body = (quantity) => ({ items: mouse(quantity), addressId: 'adr_1', pointAmount: 0, paymentMethod: 'CARD' });
  const first = await call('storefront-bff', 'POST', '/checkout', { token, key, body: body(1) });
  assert.equal((await call('storefront-bff', 'POST', '/checkout', { token, key, body: body(1) })).body.orderId, first.body.orderId);
  const changed = await call('storefront-bff', 'POST', '/checkout', { token, key, body: body(2) });
  assert.deepEqual([changed.status, changed.body.code], [409, 'IDEMPOTENCY_KEY_REUSED']);

  const { memberId } = await order(first.body.orderId);
  const again = (amount) => call('payment', 'POST', '/payments', { caller: 'order', body: { orderId: first.body.orderId, memberId, amount, method: 'CARD', expiresAt: first.body.expiresAt } });
  assert.equal((await again(first.body.amount)).body.paymentId, first.body.paymentId);
  assert.deepEqual([(await again(first.body.amount + 1000)).status, (await payment(first.body.paymentId)).amount], [409, first.body.amount]);
  // 결제하지 않은 주문이 재고를 잡고 있으면 뒤의 시나리오가 기다린다.
  await cancel(first.body.orderId);
});

test('지원하지 않는 메서드와 본문 형식, 빠진 조건도 스펙의 오류 형식으로 답한다', async () => {
  const problem = async (url, options) => {
    const r = await fetch(url, options);
    assert.match(r.headers.get('content-type'), /problem\+json/);
    return [r.status, (await r.json()).code];
  };
  const headers = (caller) => ({ 'x-service-key': `temp-${caller}-key`, 'x-member-id': 'mem_1', 'idempotency-key': randomUUID() });
  for (const port of [8082, 8083]) {
    const url = `http://localhost:${port}/api/v1/${port === 8082 ? 'orders' : 'payments'}`;
    assert.deepEqual(await problem(url, { method: 'PATCH', headers: headers('order') }), [405, 'METHOD_NOT_ALLOWED']);
    assert.deepEqual(await problem(url, { method: 'POST', headers: { ...headers('order'), 'content-type': 'text/plain' }, body: 'x' }), [415, 'UNSUPPORTED_MEDIA_TYPE']);
  }
  assert.deepEqual(await problem('http://localhost:8085/api/v1/availability', { headers: headers('display') }), [400, 'INVALID_REQUEST']);
});

test('PG 승인 응답을 받지 못하면 결과를 다시 확인해 결제하거나 돌려준다', async () => {
  const paid = await checkout(mouse()), dropped = await checkout(mouse());
  assert.equal(await confirm(paid, 'pg_lost_1'), 'CONFIRMING');
  assert.equal(await confirm(dropped, 'pg_lost_2'), 'CONFIRMING');
  await cancel(dropped.orderId);
  await orderIs(paid.orderId, 'PAID');
  assert.equal((await payment(paid.paymentId)).status, 'CAPTURED');
  await eventually('결제 이벤트', () => events.of('payment.captured', paid.orderId).length > 0);
  assert.equal(events.of('payment.captured', paid.orderId).length, 1);
  // 승인되기 전에 취소한 주문은 PG에서 받은 돈만 돌려준다.
  await eventually('늦은 승인 환불', () => sql('payment', `SELECT count(*) FROM refund WHERE payment_id = '${dropped.paymentId}' AND late AND done_at IS NOT NULL`) === '1');
  assert.equal((await payment(dropped.paymentId)).status, 'CANCELLED');
  await terminal(['auto', '--idle', '2', '--types', 'PICK,PACK']);
  await orderIs(paid.orderId, 'DELIVERED');
});

test('PG가 환불에 실패하면 성공할 때까지 다시 보내고 한 번만 환불한다', async () => {
  const c = await paidOrder(mouse());
  await pg('/faults', { refundFailures: 2 });
  await cancel(c.orderId);
  await eventually('환불', async () => (await payment(c.paymentId)).status === 'REFUNDED', 60);
  assert.ok(Number(sql('payment', `SELECT attempts FROM refund WHERE payment_id = '${c.paymentId}'`)) >= 2);
  await eventually('환불 이벤트', () => events.of('payment.refunded', c.orderId).length > 0);
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal(events.of('payment.refunded', c.orderId).length, 1);
});

test('PG 거래 내역에만 있는 승인을 대사로 찾는다', async () => {
  const { transactionId } = await pg('/approve', { amount: 1000, pgToken: 'pg_ok' }, 'apr_unknown');
  await eventually('대사 결과', () => /PG에만 있는 승인/.test(sql('payment', `SELECT detail FROM pg_mismatch WHERE pg_transaction_id = '${transactionId}'`)));
});

test('스캔: 잘못된 스캔을 거절하고, 같은 scanId는 한 번만 반영하고, 피킹을 시작하면 취소를 막는다', async () => {
  const c = await paidOrder(mouse(2));
  const device = await deviceToken('W-SCAN');
  const task = await claimPick(device);
  const [line] = task.lines;
  const scan = (over = {}, as = device) => call('wms', 'POST', `/tasks/${task.taskId}/scans`, { device: as, body: {
    scanId: randomUUID(), locationBarcode: line.locationBarcode, skuBarcode: line.skuBarcode, quantity: 1, scannedAt: new Date().toISOString(), ...over } });
  assert.equal((await scan({ locationBarcode: 'Z-99-99' })).body.code, 'LOCATION_MISMATCH');
  assert.equal((await scan({ skuBarcode: '0000000000000' })).body.code, 'SKU_MISMATCH');
  assert.equal((await scan({ quantity: 3 })).body.code, 'QUANTITY_EXCEEDED');
  assert.equal((await scan({}, await deviceToken('W-OTHER', 'pda-98'))).body.code, 'TASK_ALREADY_ASSIGNED');
  assert.equal((await scan({}, 'wrong')).body.code, 'SESSION_EXPIRED');

  const scanId = randomUUID();
  const replies = await Promise.all(Array.from({ length: 5 }, () => scan({ scanId })));
  assert.deepEqual(replies.map((r) => r.body.remainingQuantity), [1, 1, 1, 1, 1]);
  assert.equal((await call('wms', 'GET', `/tasks/${task.taskId}`, { device })).body.lines[0].scannedQuantity, 1);
  assert.equal((await call('wms', 'POST', `/tasks/${task.taskId}/complete`, { device })).body.code, 'TASK_INCOMPLETE');

  const refused = await claim(c.orderId, 'CANCEL');
  assert.deepEqual([refused.status, refused.body.code], [409, 'PICKING_STARTED']);
  await orderIs(c.orderId, 'PREPARING');
  assert.match(await terminal(['--worker', 'W-SCAN', 'auto', '--idle', '2', '--types', 'PICK,PACK']), /상차 완료/);
  await orderIs(c.orderId, 'DELIVERED');
});

test('오프라인: 단말이 보관한 스캔을 한꺼번에 보내고, 끝난 작업의 스캔은 관리자 확인으로 남긴다', async () => {
  const c = await paidOrder([...mouse(), { skuId: 'SKU-10024', quantity: 1 }]);
  await eventually('피킹 작업', async () => /보관한 스캔 2건 전송/.test(await terminal(['--worker', 'W-OFF', 'auto', '--offline', '--idle', '2', '--types', 'PICK,PACK'])));
  await orderIs(c.orderId, 'DELIVERED');

  const next = await paidOrder(mouse());
  const device = await deviceToken('W-LATE');
  const task = await claimPick(device);
  await call('wms', 'POST', `/tasks/${task.taskId}/release`, { device });
  const late = { taskId: task.taskId, scanId: randomUUID(), locationBarcode: task.lines[0].locationBarcode, skuBarcode: task.lines[0].skuBarcode, quantity: 1, scannedAt: new Date().toISOString() };
  const send = () => call('wms', 'POST', '/scan-batches', { device, body: { scans: [late] } });
  assert.equal((await send()).body.results[0].status, 'NEEDS_REVIEW');
  assert.equal((await send()).body.results[0].status, 'NEEDS_REVIEW', '다시 보내도 같은 결과');
  await terminal(['auto', '--idle', '2', '--types', 'PICK,PACK']);
  await orderIs(next.orderId, 'DELIVERED');
});

test('반품: 검수 결과를 발행하고, 다시 팔 수 있으면 재고를 늘리고, 일부 환불한다', async () => {
  const c = await paidOrder(mouse(2));
  await deliver(c.orderId);
  const before = await stock();
  // 반품을 승인한 응답을 받은 직후에 구매를 확정해도 거절한다.
  const requested = await claim(c.orderId, 'RETURN', [{ orderLineId: 1, quantity: 1 }]);
  assert.equal(requested.body.status, 'APPROVED', JSON.stringify(requested.body));
  const early = await call('storefront-bff', 'POST', `/orders/${c.orderId}/complete`, { as: 'order', token });
  assert.deepEqual([early.status, early.body.code], [409, 'CLAIM_IN_PROGRESS']);
  await eventually('반품 검수', async () => /ReturnInspect/.test(await terminal(['auto', '--idle', '1', '--types', 'RETURN_INSPECT'])));
  const { claimId, refundAmount } = await claimIs(requested.body.claimId, 'COMPLETED');
  assert.equal(refundAmount, 15900);
  // 회수를 신청하려면 shipping이 order에서 고객 주소를 읽어야 한다.
  assert.equal(sql('shipping', `SELECT count(*) FROM return_pickup WHERE claim_id = '${claimId}'`), '1');
  assert.deepEqual(events.of('wms.return-inspected', c.orderId)[0].body.lines, [{ skuId: 'SKU-10023', quantity: 1, grade: 'GRADE_RESTOCK' }]);
  await eventually('재고 증가', async () => (await stock()) === before + 1);
  assert.equal((await payment(c.paymentId)).status, 'PARTIALLY_REFUNDED');
  const completed = await eventually('반품 완료 이벤트', () => events.of('claim.completed', c.orderId)[0]);
  assert.equal(completed.body.allLinesReturned, false);
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal((await order(c.orderId)).status, 'DELIVERED');
});

test('취소하면 카드와 함께 쿠폰과 적립금도 돌아오고, 물류센터가 응답하지 않으면 나중에 이어서 취소한다', async () => {
  const { token, couponId } = await newMember();
  const c = await paidOrder(mouse(2), { couponId, pointAmount: 1000 }, token);
  await eventually('적립금 사용', async () => (await points(token)) === 4000);
  assert.deepEqual(await coupons(token), []);
  const again = await call('storefront-bff', 'POST', '/checkout', { token, body: { items: mouse(), addressId: 'adr_1', couponId, pointAmount: 0, paymentMethod: 'CARD' } });
  assert.deepEqual([again.status, again.body.code], [409, 'COUPON_UNAVAILABLE'], '쓴 쿠폰은 다시 쓸 수 없다');

  // 출고 행을 잠가 물류센터의 응답을 늦춘다. 신청은 접수해 두고, 풀린 뒤에 끝난다.
  await eventually('출고 생성', () => sql('wms', `SELECT count(*) FROM outbound WHERE order_id = '${c.orderId}'`) === '1');
  const lock = holdLock('wms', 'LOCK TABLE outbound IN ACCESS EXCLUSIVE MODE', 8);
  await eventually('잠금', () => sql('wms', `SELECT count(*) FROM pg_locks WHERE mode = 'AccessExclusiveLock' AND relation = 'outbound'::regclass`) === '1');
  const key = randomUUID(), r = await claim(c.orderId, 'CANCEL', undefined, { token, key });
  assert.deepEqual([r.status, r.body.status], [201, 'REQUESTED']);
  await lock;
  assert.equal((await claimIs(r.body.claimId, 'COMPLETED', token)).refundAmount, c.amount);
  assert.equal((await claim(c.orderId, 'CANCEL', undefined, { token, key })).body.claimId, r.body.claimId, '같은 멱등 키는 같은 신청');
  await eventually('환불', async () => (await payment(c.paymentId)).status === 'REFUNDED');
  await eventually('적립금 복구', async () => (await points(token)) === 5000);
  assert.equal((await coupons(token))[0].couponId, couponId);
});

test('나누어 반품하면 할인을 뺀 금액을 카드로 먼저 돌려주고, 모자라면 적립금으로 돌려준다', async () => {
  const { token, couponId } = await newMember();
  const c = await paidOrder([...mouse(2), { skuId: 'SKU-10024', quantity: 1 }], { couponId, pointAmount: 1000 }, token);
  await deliver(c.orderId);
  const excess = await claim(c.orderId, 'RETURN', [{ orderLineId: 1, quantity: 3 }], { token });
  assert.deepEqual([excess.status, excess.body.code], [409, 'RETURN_QUANTITY_EXCEEDED']);

  // 할인 3,000원 가운데 15,900원의 비율인 959원을 빼고 돌려준다.
  const first = await returned(c.orderId, [{ orderLineId: 1, quantity: 1 }], token);
  assert.equal(first.refundAmount, 15900 - Math.floor(3000 * 15900 / 49700));
  await eventually('첫 반품 완료', () => events.of('claim.completed', c.orderId).length === 1);
  assert.equal(await points(token), 4000);
  const rest = await returned(c.orderId, undefined, token);
  assert.equal(first.refundAmount + rest.refundAmount, c.amount, '카드로 받은 돈을 모두 돌려준다');
  await orderIs(c.orderId, 'RETURNED');
  assert.equal((await payment(c.paymentId)).status, 'REFUNDED');
  await eventually('적립금 복구', async () => (await points(token)) === 5000);
  assert.deepEqual(await coupons(token), [], '반품해도 쿠폰은 돌려주지 않는다');
  assert.equal((await claim(c.orderId, 'RETURN', undefined, { token })).body.code, 'NOT_RETURNABLE');
});

test('주문이 중간에 끊겨도 쿠폰과 적립금의 예약이 기한 뒤에 풀린다', async () => {
  const { token, memberId, couponId } = await newMember();
  // order가 쿠폰과 적립금을 예약한 직후에 멈춘 상황을 만든다.
  const orderId = `ord_${randomUUID()}`, as = { caller: 'order' };
  const hold = async (service, path, body) => {
    const send = () => call(service, 'POST', path, { ...as, body: { orderId, memberId, ...body } });
    const [first, second] = [await send(), await send()];
    assert.deepEqual([first.status, second.body.holdId], [201, first.body.holdId], '같은 주문은 한 번만 예약한다');
    return first.body.holdId;
  };
  const couponHold = await hold('promotion', '/coupon-holds', { couponId }), pointHold = await hold('point', '/point-holds', { amount: 4500 });
  const buy = (extra) => call('storefront-bff', 'POST', '/checkout', { token, body: { items: mouse(), addressId: 'adr_1', pointAmount: 0, paymentMethod: 'CARD', ...extra } });
  assert.equal((await buy({ couponId })).body.code, 'COUPON_UNAVAILABLE');
  assert.equal((await buy({ pointAmount: 1000 })).body.code, 'INSUFFICIENT_POINTS');
  // 20분을 기다리지 않도록 저장된 기한을 앞당긴다.
  sql('promotion', `UPDATE coupon_hold SET expires_at = now() WHERE id = '${couponHold}'`);
  sql('point', `UPDATE point_hold SET expires_at = now() WHERE id = '${pointHold}'`);
  assert.deepEqual([(await coupons(token)).length, await points(token)], [1, 5000]);
  const c = await buy({ couponId, pointAmount: 5000 });
  assert.deepEqual([c.status, c.body.amount], [201, 15900 - 3000 - 5000 + 3000], JSON.stringify(c.body));
  await claim(c.body.orderId, 'CANCEL', undefined, { token });
  await eventually('예약 반환', async () => (await coupons(token)).length === 1 && (await points(token)) === 5000);
});

test('1차와 2차 쿠폰을 합산하고, 반품을 뺀 판매를 비용 분담률에 따라 셀러마다 한 주씩 정산한다', async () => {
  const { token, memberId, couponId: welcome } = await newMember();
  const run = randomUUID().slice(0, 8), office = (service, method, path, body) => call(service, method, path, { caller: 'backoffice', body });
  /** 쿠폰의 발행 조건을 등록하고 회원에게 발급한다. */
  async function issue(name, tier, discount, target, seller) {
    const path = `/campaigns/${name}-${run}`, campaign = { name, tier, combinable: true, discount, minAmount: 0, target, costShare: { platform: 100 - seller, seller }, validDays: 7 };
    for (let i = 0; i < 2; i++) assert.equal((await office('promotion', 'PUT', path, campaign)).status, 200, '같은 내용은 다시 등록할 수 있다');
    assert.equal((await office('promotion', 'PUT', path, { ...campaign, minAmount: 1 })).status, 409, '발행 조건은 바꿀 수 없다');
    return (await office('promotion', 'POST', `${path}/coupons`, { memberId })).body.couponId;
  }
  const group = `sellers-${run}`;
  await office('promotion', 'PUT', `/target-groups/${group}`, { type: 'SELLER', name: '입점 셀러', memberIds: ['SEL-100', 'SEL-200'] });
  const product = await issue('keyboard', 'FIRST', { type: 'RATE', rate: 10, maxAmount: 5000 }, { type: 'PRODUCT', id: 'PRD-2001' }, 40);
  const seller = await issue('pad', 'FIRST', { type: 'AMOUNT', amount: 1000 }, { type: 'SELLER', id: 'SEL-200' }, 100);
  const sellers = await issue('sellers', 'FIRST', { type: 'AMOUNT', amount: 2000 }, { type: 'SELLER_GROUP', id: group }, 50);
  const mine = (await coupons(token)).map((c) => c.couponId).sort();
  assert.deepEqual(mine, [welcome, product, seller, sellers].sort());

  const items = [{ skuId: 'SKU-20001', quantity: 1 }, { skuId: 'SKU-30001', quantity: 2 }, ...mouse()];
  const rejected = async (items, couponIds) => {
    const r = await call('storefront-bff', 'POST', '/checkout', { token, body: { items, addressId: 'adr_1', couponIds, pointAmount: 0, paymentMethod: 'CARD' } });
    return [r.status, r.body.code];
  };
  assert.deepEqual(await rejected(items, [product, sellers]), [422, 'COUPON_NOT_COMBINABLE'], '1차 쿠폰은 상품마다 한 장이다');
  assert.deepEqual(await rejected(mouse(), [seller]), [422, 'COUPON_NOT_APPLICABLE'], '대상 상품이 없는 쿠폰은 쓰지 않는다');
  assert.deepEqual((await coupons(token)).map((c) => c.couponId).sort(), mine);

  // 1차로 키보드 3,900원과 장패드 1,000원을 할인하고, 남은 74,000원에 2차 3,000원을 나눈다.
  const c = await paidOrder(items, { couponIds: [welcome, product, seller] }, token);
  assert.equal(c.amount, 39000 + 24000 + 15900 - 3900 - 1000 - 3000);
  const seen = await call('storefront-bff', 'GET', `/orders/${c.orderId}`, { as: 'order', token });
  assert.deepEqual(seen.body.lines.map((l) => l.discount), [3900 + 1422, 1000 + 933, 645]);
  assert.doesNotMatch(JSON.stringify([seen.body, await coupons(token)]), /sellerDiscount|costShare|sellerRate/, '셀러의 부담은 고객에게 보이지 않는다');
  assert.deepEqual((await coupons(token)).map((c) => c.couponId), [sellers]);

  // 장패드 하나를 반품하고 구매 확정한다.
  sql('settlement', 'TRUNCATE sale, statement, seller_terms');
  await deliver(c.orderId);
  assert.equal((await returned(c.orderId, [{ orderLineId: 2, quantity: 1 }], token)).refundAmount, 12000 - 966);
  await eventually('반품 반영', async () => (await order(c.orderId)).lines[1].returnedQuantity === 1);
  await eventually('구매 확정', async () => (await call('storefront-bff', 'POST', `/orders/${c.orderId}/complete`, { as: 'order', token })).body.status === 'COMPLETED');
  const rows = (id) => sql('settlement', `SELECT count(*) FROM sale WHERE order_id = '${id}'`);
  await eventually('정산할 판매', () => rows(c.orderId) === '2'); // 직매입인 마우스는 정산하지 않는다.

  // 일주일을 기다리지 않도록 구매 확정한 시각을 한 주 앞당긴다. 지난주에 정산하지 못한 2주 전 판매도 하나 만든다.
  sql('settlement', `UPDATE sale SET completed_at = completed_at - interval '7 days' WHERE order_id = '${c.orderId}'`);
  const DAY = 86_400_000, today = new Date(Date.now() + 9 * 3_600_000), weekday = (today.getUTCDay() + 6) % 7;
  const date = (days) => new Date(today.getTime() + days * DAY).toISOString().slice(0, 10), monday = date(-weekday - 7);
  const late = `ord_late_${run}`;
  await publish('commerce.order.completed.v1', late, { orderId: late, memberId, paid: 10000, completedAt: `${date(-weekday - 10)}T03:00:00Z`,
    lines: [{ orderLineId: 1, skuId: 'SKU-20001', productId: 'PRD-2001', sellerId: 'SEL-100', quantity: 1, unitPrice: 10000, discount: 0, sellerDiscount: 0 }] });
  await eventually('2주 전 판매', () => rows(late) === '1');

  const settle = (periodStart = monday) => office('settlement', 'POST', '/settlement-runs', { periodStart });
  const terms = (id, commissionBasisPoints) => office('settlement', 'PUT', `/sellers/${id}/terms/2026-01-01`, { commissionBasisPoints });
  assert.equal((await settle(date(-weekday))).body.code, 'PERIOD_NOT_CLOSED');
  assert.equal((await settle(date(-weekday - 6))).status, 400, '월요일이 아니면 거절한다');
  assert.equal((await terms('SEL-100', 1000)).status, 200);
  assert.deepEqual((await settle()).body, { periodStart: monday, created: 1, waitingForTerms: ['SEL-200'], failed: [] });
  await terms('SEL-200', 1500);
  assert.deepEqual((await settle()).body, { periodStart: monday, created: 1, waitingForTerms: [], failed: [] });
  assert.equal((await settle()).body.created, 0, '다시 실행해도 정산서가 늘지 않는다');
  assert.equal((await terms('SEL-100', 900)).body.code, 'TERMS_SETTLED');

  const { items: statements } = (await office('settlement', 'GET', `/statements?periodStart=${monday}`)).body;
  const amounts = ({ sellerId, sales, platformDiscount, sellerDiscount, commission, payout }) => [sellerId, sales, platformDiscount, sellerDiscount, commission, payout];
  // 키보드는 1차 할인의 40%인 1,560원을, 남은 장패드 하나는 1차 할인의 절반인 500원을 셀러가 부담한다.
  assert.deepEqual(statements.map(amounts), [
    ['SEL-100', 49000, 3762, 1560, 4744, 42696],
    ['SEL-200', 12000, 467, 500, 1725, 9775],
  ]);
  const detail = (await office('settlement', 'GET', `/statements/${statements[0].statementId}`)).body;
  assert.deepEqual(detail.lines.map((l) => [l.orderId, l.payout, l.carriedOver]), [[late, 9000, true], [c.orderId, 33696, false]]);
  assert.equal((await call('settlement', 'GET', '/statements', bff)).status, 403);
});

test('재고보다 많은 예약이 동시에 와도 초과 판매하지 않는다', async () => {
  const availability = async () => (await call('inventory', 'GET', '/availability?skuIds=SKU-20001', bff)).body.items[0].available;
  const available = await availability();
  const attempts = await Promise.all(Array.from({ length: available + 10 }, (_, i) => call('inventory', 'POST', '/reservations', {
    caller: 'order', body: { orderId: `ord_race_${randomUUID()}_${i}`, lines: [{ skuId: 'SKU-20001', quantity: 1 }] } })));
  const reserved = attempts.filter((r) => r.status === 201);
  assert.equal(reserved.length, available);
  assert.ok(attempts.every((r) => [201, 409].includes(r.status)));
  assert.equal(await availability(), 0);
  await Promise.all(reserved.map((r) => call('inventory', 'DELETE', `/reservations/${r.body.reservationId}`, { caller: 'order' })));
  assert.equal(await availability(), available);
});

test('권한: 승인되지 않은 서비스, 로그인하지 않은 고객, 남의 주문을 막는다', async () => {
  const denied = [
    ['order', 'GET', '/orders/ord_1/shipping-address', 'storefront-bff'], ['payment', 'POST', '/payments', 'storefront-bff'],
    ['inventory', 'POST', '/reservations', 'display'], ['shipping', 'POST', '/shipments', 'order'], ['wms', 'PUT', '/outbound-orders/by-order/ord_1/cancellation', 'order'],
  ];
  for (const [service, method, path, caller] of denied) {
    const r = await call(service, method, path, { caller, body: method === 'POST' ? {} : undefined });
    assert.equal(r.status, 403, `${service} ${path} ${JSON.stringify(r.body)}`);
  }
  assert.equal((await call('storefront-bff', 'GET', '/my-page')).status, 401);
  const others = await call('order', 'POST', '/orders', { ...bff, member: 'mem_other', body: { items: mouse(), addressId: 'adr_1', pointAmount: 0, paymentMethod: 'CARD' } });
  assert.equal(others.status, 201);
  assert.equal((await call('storefront-bff', 'GET', `/orders/${others.body.orderId}`, { as: 'order', token })).status, 404);
  assert.equal((await call('storefront-bff', 'GET', `/orders/${others.body.orderId}/tracking`, { token })).status, 404);
  assert.equal((await call('storefront-bff', 'POST', '/checkout', { token, key: null, body: {} })).status, 400);
  const theirs = await claim(others.body.orderId, 'CANCEL');
  assert.deepEqual([theirs.status, theirs.body.code], [409, 'ORDER_NOT_CLAIMABLE']);
  await call('claim', 'POST', '/claims', { ...bff, member: 'mem_other', body: { orderId: others.body.orderId, type: 'CANCEL', reason: '단순 변심' } });
});

const docker = (...args) => execFileSync('docker', ['compose', '-f', `${ROOT}docker-compose.infra.yml`, ...args], { stdio: 'pipe' }).toString();
const sql = (service, statement) => docker('exec', '-T', `${service}-db`, 'psql', '-U', 'app', '-tAc', statement).trim();
/** 정한 시간 동안 잠금을 잡아 서비스의 응답을 늦춘다. 잠금이 풀리면 끝난다. */
const holdLock = (service, lock, seconds) => promisify(execFile)('docker', ['compose', '-f', `${ROOT}docker-compose.infra.yml`, 'exec', '-T', `${service}-db`, 'psql', '-U', 'app', '-c', `BEGIN; ${lock}; SELECT pg_sleep(${seconds}); COMMIT;`]);

test('게이트웨이: 고객과 단말의 토큰을 확인하고, 거치지 않은 요청은 서비스가 거절한다', async () => {
  const status = async (service, path, options) => (await call(service, 'GET', path, { unchecked: true, ...options })).status;
  const device = await deviceToken('W-EDGE');
  assert.equal(await status('storefront-bff', '/my-page', { token }), 200);
  assert.equal(await status('storefront-bff', '/my-page', { token: device }), 401, '단말의 토큰');
  assert.equal(await status('storefront-bff', '/my-page', { token: `${token.slice(0, -8)}AAAAAAAA` }), 401, '서명이 다른 토큰');
  assert.equal(await status('wms', '/tasks', { device: token }), 401, '고객의 토큰');
  // 게이트웨이를 거치지 않으면 올바른 토큰도, 회원 ID를 적은 요청도 받지 않는다.
  const member = 'mem_01JABC4T7K';
  assert.equal(await status('storefront-bff', '/my-page', { token, member, direct: true }), 401);
  assert.equal(await status('storefront-bff', '/my-page', { member, caller: 'order' }), 401);
  assert.equal(await status('wms', '/tasks', { device, direct: true }), 401);
  assert.equal(await status('wms', '/tasks', { caller: 'claim' }), 403);
  // 단말의 토큰으로는 서비스끼리 쓰는 API를 부르지 못한다.
  assert.equal(await status('wms', '/outbound-orders/out_1', { device }), 403);
  // 고객이 적어 보낸 회원 ID는 버린다. 토큰의 회원이 보인다.
  const mine = (await call('storefront-bff', 'GET', '/orders', { as: 'order', token })).body.items.map((o) => o.orderId);
  assert.deepEqual((await call('storefront-bff', 'GET', '/orders', { as: 'order', token, member: 'mem_other' })).body.items.map((o) => o.orderId), mine);
});

test('분산 추적: 같은 추적 번호가 REST와 Kafka를 건너 네 언어의 서비스로 이어진다', async () => {
  const c = await checkout(mouse());
  const paying = newTrace();
  await call('storefront-bff', 'POST', `/checkout/${c.orderId}/confirm`, { token, trace: paying, body: { paymentId: c.paymentId, pgToken: 'pg_ok' } });
  // Node(bff) -> Spring(payment) -> Kafka -> Spring(order) -> Kafka
  const traceOf = async (name) => (await eventually(name, () => events.of(name, c.orderId)[0])).trace;
  assert.equal(await traceOf('payment.captured'), paying);
  assert.equal(await traceOf('order.confirmed'), paying);

  const device = await deviceToken('W-TRACE');
  const work = async (types, trace) => {
    const task = await eventually(types[0], async () => (await call('wms', 'POST', '/tasks/claim-next', { device, key: null, trace, body: { types } })).body.task);
    for (const l of task.lines) {
      await call('wms', 'POST', `/tasks/${task.taskId}/scans`, { device, body: { scanId: randomUUID(), locationBarcode: l.locationBarcode, skuBarcode: l.skuBarcode, quantity: l.expectedQuantity, scannedAt: new Date().toISOString() } });
    }
    return task;
  };
  const picking = newTrace(), shipping = newTrace();
  const pick = await work(['PICK'], picking);
  await call('wms', 'POST', `/tasks/${pick.taskId}/complete`, { device });
  const pack = await work(['PACK']);
  const parcel = await call('wms', 'POST', `/outbound-orders/${pack.outboundOrderId}/packages`, { device, body: { lines: mouse() } });
  await call('wms', 'POST', `/tasks/${pack.taskId}/complete`, { device });
  await call('wms', 'POST', `/packages/${parcel.body.packageId}/ship`, { device, trace: shipping });
  assert.equal(await traceOf('wms.outbound-status-changed'), picking);
  assert.equal(await traceOf('wms.outbound-shipped'), shipping);
  // Spring(wms) -> Kafka -> Go(shipping) -> Kafka
  assert.equal(await traceOf('shipping.status-changed'), shipping);

  // Spring(order) -> REST -> Rust(inventory) -> Kafka. 남은 재고를 모두 예약해 품절 이벤트를 만든다.
  const available = (await call('inventory', 'GET', '/availability?skuIds=SKU-20001', bff)).body.items[0].available;
  const buying = newTrace();
  const all = await call('storefront-bff', 'POST', '/checkout', { token, trace: buying, body: { items: [{ skuId: 'SKU-20001', quantity: available }], addressId: 'adr_1', pointAmount: 0, paymentMethod: 'CARD' } });
  assert.equal(all.status, 201);
  assert.ok(await eventually('품절 이벤트', () => events.of('inventory.availability-changed', 'SKU-20001').some((e) => e.trace === buying && e.body.soldOut)));
  await cancel(all.body.orderId);
});

test('결제 기한이 지나면 주문을 취소하고 재고를 돌려주며, 늦은 결제를 막는다', async () => {
  // 앞 시나리오가 취소한 주문의 재고가 돌아온 뒤에 기준 수량을 읽는다.
  await eventually('앞선 예약 정리', () => sql('inventory', `SELECT count(*) FROM reservation WHERE status = 'HELD'`) === '0');
  const before = await stock();
  const c = await checkout(mouse());
  // 15분을 기다리지 않도록 저장된 기한을 앞당긴다.
  const past = new Date(Date.now() - 60_000).toISOString();
  sql('order', `UPDATE orders SET expires_at = '${past}', doc = jsonb_set(doc, '{expiresAt}', '"${past}"') WHERE order_id = '${c.orderId}'`);
  await orderIs(c.orderId, 'CANCELLED');
  assert.equal((await eventually('취소 이벤트', () => events.of('order.cancelled', c.orderId)[0])).body.reason, 'PAYMENT_EXPIRED');
  await eventually('재고 복구', async () => (await stock()) === before);
  await eventually('결제 취소', async () => (await payment(c.paymentId)).status === 'CANCELLED');
  const late = await call('storefront-bff', 'POST', `/checkout/${c.orderId}/confirm`, { token, body: { paymentId: c.paymentId, pgToken: 'pg_ok' } });
  assert.equal(late.body.code, 'PAYMENT_CLOSED');
});

test('결제 버튼을 여러 번 눌러도 한 번만 결제하고 한 번만 출고한다', async () => {
  const c = await checkout(mouse());
  const results = await Promise.all(Array.from({ length: 5 }, () => confirm(c)));
  assert.deepEqual(results, Array(5).fill('CAPTURED'));
  await orderIs(c.orderId, 'PAID');
  await eventually('출고 생성', () => sql('wms', `SELECT count(*) FROM outbound WHERE order_id = '${c.orderId}'`) === '1');
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(events.of('payment.captured', c.orderId).length, 1);
  assert.equal(events.of('order.confirmed', c.orderId).length, 1);
  await terminal(['auto', '--idle', '1', '--types', 'PICK,PACK']);
  await orderIs(c.orderId, 'DELIVERED');
});

test('같은 이벤트가 두 번 와도 한 번만 처리한다', async () => {
  const c = await paidOrder(mouse());
  await deliver(c.orderId);
  await returned(c.orderId);
  const { id, body } = events.of('claim.refund-requested', c.orderId)[0], refunded = (await payment(c.paymentId)).refundedAmount;
  for (let i = 0; i < 2; i++) await publish('commerce.claim.refund-requested.v1', c.orderId, body, id);
  await new Promise((r) => setTimeout(r, 2000));
  assert.deepEqual([refunded, (await payment(c.paymentId)).refundedAmount], [15900, 15900]);
  assert.equal(events.of('payment.refunded', c.orderId).length, 1);
});

test('취소와 피킹 시작이 동시에 오면 둘 중 하나만 성공한다', async () => {
  const device = await deviceToken('W-RACE');
  const outcomes = [];
  for (let i = 0; i < 5; i++) {
    const c = await paidOrder(mouse());
    await eventually('출고 생성', () => sql('wms', `SELECT count(*) FROM outbound WHERE order_id = '${c.orderId}'`) === '1');
    const [cancelled, claimed] = await Promise.all([
      claim(c.orderId, 'CANCEL'),
      call('wms', 'POST', '/tasks/claim-next', { device, key: null, body: { types: ['PICK'] } }),
    ]);
    outcomes.push(cancelled.status);
    assert.equal(cancelled.status === 201, claimed.body.task === undefined, JSON.stringify([cancelled.body, claimed.body]));
    if (cancelled.status === 201) await orderIs(c.orderId, 'CANCELLED');
    else await terminal(['--worker', 'W-RACE', 'auto', '--idle', '1', '--types', 'PICK,PACK']);
  }
  assert.ok(outcomes.every((s) => [201, 409].includes(s)), String(outcomes));
});

test('상품이 바뀌면 전시가 이벤트를 받아 보관한 상품 정보를 버리고 새로 읽는다', async () => {
  const name = async () => (await graphql('ProductPage', { productId: 'PRD-1002', client: { platform: 'WEB', appVersion: '1.0.0' } })).data.productPage.title;
  const current = await name(), key = 'product:PRD-1002', redis = (...args) => docker('exec', '-T', 'display-redis', 'redis-cli', '--raw', ...args).trim();
  // 모의 catalog의 상품은 바뀌지 않으므로, 보관한 값을 옛 이름으로 바꿔 둔다.
  redis('SET', key, JSON.stringify({ ...JSON.parse(redis('GET', key)), name: '옛 이름' }), 'EX', '600');
  assert.equal(await name(), '옛 이름');
  await publish('commerce.catalog.product-changed.v1', 'PRD-1002', { productId: 'PRD-1002', name: current, categoryId: 'CAT-10', imageUrl: 'https://img.example.com/10023.jpg', skus: [], changedAt: new Date().toISOString() });
  await eventually('새 상품 정보', async () => (await name()) === current);
});

test('처리할 수 없는 이벤트는 실패 토픽으로 보내고 다음 이벤트를 계속 처리한다', async () => {
  const c = await paidOrder(mouse());
  await deliver(c.orderId);
  // 메시지 키가 같으면 같은 파티션이므로 앞의 이벤트가 막히면 뒤의 이벤트도 처리되지 않는다.
  const bad = await publish('commerce.claim.completed.v1', c.orderId, { claimId: 'clm_bad', orderId: 'ord_none', allLinesReturned: true, lines: [], completedAt: new Date().toISOString() });
  expectedDeadLetters.add(bad);
  await returned(c.orderId);
  await orderIs(c.orderId, 'RETURNED');
  assert.equal((await eventually('실패 토픽', () => events.deadLetters.find((d) => d.id === bad))).topic, 'commerce.order.dead-letter.v1');
});

test('레지스트리가 멈춰도 주문과 출고는 계속된다', async () => {
  docker('stop', 'registry');
  try {
    const c = await paidOrder(mouse());
    await terminal(['auto', '--idle', '2', '--types', 'PICK,PACK']);
    await orderIs(c.orderId, 'DELIVERED');
  } finally {
    docker('start', 'registry');
  }
});
